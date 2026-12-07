import { useEffect, useState } from "preact/hooks";
import { errorMessage } from "../errors";
import { loadMarkdown } from "../hooks/useMarkdown";
import { utcOffset } from "../learning/local";
import { learning } from "../learning/sync";
import { notificationsStopped, turnNotificationsOn } from "../notifications";
import { getSnapshot, putSnapshot } from "../offline/db";
import { outbox } from "../offline/outbox";
import { packApi } from "../pack/api";
import { authorHomeSummary } from "../pack/status";
import type { AuthorStatus } from "../pack/types";
import { notificationsStoppedDismissed } from "../preferences";
import { useReloadSafety } from "../update";
import { tracksApi } from "./api";
import "./home.css";
import { homeSnapshotKey, patchHome } from "./homeLocal";
import { TrackIcon } from "./icons";
import type { Route } from "./routes";
import { aWhile as hasAWhile, setAWhile } from "./sitting";
import type { Destination, Home as HomeState, Track } from "./types";

/**
 * The home screen: one button that continues with the next best step, the tracks, and the
 * screens about how it's going. Renders immediately from the cached IndexedDB snapshot patched
 * with local offline state, then refreshes quietly from the server.
 */
export function Home({
  onGo,
  onOpen,
}: {
  onGo: (destination: Destination) => void;
  onOpen: (route: Route) => void;
}) {
  // Nothing's under way at home, so a new release can be picked up by reloading.
  useReloadSafety(true);
  const [snapshot, setSnapshot] = useState<HomeState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const [learningVersion, setLearningVersion] = useState(0);
  const [outboxPending, setOutboxPending] = useState(() => outbox().pending);
  const [aWhile, setAWhileShown] = useState(() => hasAWhile());
  const [authorStatus, setAuthorStatus] = useState<AuthorStatus | null>(null);
  const [notifStopped, setNotifStopped] = useState(false);
  const [notifBusy, setNotifBusy] = useState(false);
  const [notifError, setNotifError] = useState<string | null>(null);

  const state = learning();
  const pending = state.syncStatus.pending + outboxPending;

  useEffect(() => {
    let cancelled = false;
    let fetchedFresh = false;
    setError(null);
    setStale(false);
    const key = homeSnapshotKey(aWhile, utcOffset());
    const altKey = homeSnapshotKey(!aWhile, utcOffset());

    const cacheReady = getSnapshot<HomeState>(key)
      .then((cached) => cached ?? getSnapshot<HomeState>(altKey))
      .then((cached) => {
        if (cancelled || !cached || fetchedFresh) return Boolean(cached);
        setSnapshot(cached.value);
        return true;
      });

    // What was done offline is sent first, so what's suggested takes it into account.
    // `learning().sync()` already piggybacks pending outbox events in one `/api/sync` request;
    // flush any leftover outbox events once it finishes.
    learning()
      .sync()
      .then(() => outbox().flush())
      .catch(() => {})
      .then(() => tracksApi.home(aWhile))
      .then((loaded) => {
        if (cancelled) return;
        fetchedFresh = true;
        setSnapshot(loaded);
        setStale(false);
        setError(null);
        void putSnapshot(key, loaded);
      })
      .catch(async (e: unknown) => {
        const hasCached = await cacheReady;
        if (cancelled) return;
        if (hasCached) {
          setStale(true);
        } else {
          setError(errorMessage(e));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [attempt, aWhile]);

  // It can turn itself off while the home screen's open, if the learner leaves it there.
  useEffect(() => {
    if (!aWhile) return;
    const check = () => {
      if (!hasAWhile()) setAWhileShown(false);
    };
    const timer = setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [aWhile]);

  useEffect(() => {
    const unsubLearning = learning().subscribe(() => setLearningVersion((v) => v + 1));
    const unsubOutbox = outbox().subscribe(() => setOutboxPending(outbox().pending));
    return () => {
      unsubLearning();
      unsubOutbox();
    };
  }, []);

  // So formatted items can be shown offline later, the renderer is fetched while online.
  useEffect(() => {
    loadMarkdown().catch(() => {});
  }, []);

  // Load the author's summary for the Progress row without blocking or breaking offline use.
  useEffect(() => {
    let cancelled = false;
    packApi.author().then(
      (loaded) => {
        if (!cancelled) setAuthorStatus(loaded);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  // Warn once on this device if notifications were allowed but the server no longer has a
  // subscription for it (for example after the push service ended it or the app's address moved).
  useEffect(() => {
    if (notificationsStoppedDismissed.get()) return;
    let cancelled = false;
    notificationsStopped()
      .then((stopped) => {
        if (!cancelled) setNotifStopped(stopped);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const turnNotificationsBackOn = async () => {
    setNotifBusy(true);
    setNotifError(null);
    try {
      await turnNotificationsOn();
      setNotifStopped(false);
    } catch (e: unknown) {
      setNotifError(errorMessage(e));
    } finally {
      setNotifBusy(false);
    }
  };

  // Re-patch whenever local learning state changes (e.g. offline attempts just recorded).
  void learningVersion;
  const home = snapshot
    ? patchHome(
        snapshot,
        state.deck,
        state.attempts,
        state.flagChanges,
        state.retirementChanges,
        Date.now(),
        utcOffset(),
        state.lessonCompletions,
        state.lessonSkips,
      )
    : null;

  const next = home?.continue ?? null;
  return (
    <div class="home">
      <header class="top">
        <h1 class="app-title">Workshop</h1>
      </header>
      <main class="home-content">
        {pending > 0 ? (
          <p class="home-pending muted" role="status">
            {pending === 1 ? "1 change" : `${pending} changes`} saved on this device, to sync when
            the server can be reached
          </p>
        ) : stale ? (
          <p class="home-pending muted" role="status">
            Showing what this device last saw; couldn't reach the server just now.{" "}
            <button type="button" class="text-button" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
          </p>
        ) : null}
        {notifStopped ? (
          <section class="home-notice" role="status" aria-label="Notifications">
            <p>Notifications have stopped on this device.</p>
            {notifError ? (
              <p class="error-text" role="alert">
                {notifError}
              </p>
            ) : null}
            <div class="home-notice-actions">
              <button
                type="button"
                class="pill primary"
                disabled={notifBusy}
                onClick={() => void turnNotificationsBackOn()}
              >
                {notifBusy ? "Turning on…" : "Turn back on"}
              </button>
              <button
                type="button"
                class="pill"
                disabled={notifBusy}
                onClick={() => {
                  notificationsStoppedDismissed.set(true);
                  setNotifStopped(false);
                  setNotifError(null);
                }}
              >
                Dismiss
              </button>
            </div>
          </section>
        ) : null}
        {error && home === null ? (
          <div class="home-error">
            <p class="error-text">Couldn't load your tracks: {error}</p>
            <div class="banner-actions">
              <button type="button" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </button>
              <button type="button" onClick={() => onGo({ kind: "puzzle_list" })}>
                Open Advent of Code
              </button>
              <button type="button" onClick={() => onGo({ kind: "coding", item: null })}>
                Open Coding
              </button>
            </div>
          </div>
        ) : home === null ? (
          <p class="muted">Loading…</p>
        ) : (
          <>
            {next ? (
              <button type="button" class="continue" onClick={() => onGo(next.destination)}>
                <span class="continue-label">{next.long ? "Continue · long" : "Continue"}</span>
                <span class="continue-title">{next.title}</span>
                <span class="continue-reason">
                  {trackName(home.tracks, next.track)} · {next.reason}
                </span>
              </button>
            ) : null}
            <label class="a-while">
              <input
                type="checkbox"
                role="switch"
                aria-checked={aWhile}
                checked={aWhile}
                onChange={(event) => {
                  const on = event.currentTarget.checked;
                  setAWhile(on);
                  setAWhileShown(on);
                }}
              />
              <span class="a-while-text">
                <span class="a-while-name">I've got a while</span>
                <span class="a-while-summary">
                  {aWhile
                    ? "Continue can offer timed rounds and design sessions. Turns off once you've been away for half an hour."
                    : "For timed rounds and design sessions. Otherwise, everything takes a few minutes."}
                </span>
              </span>
            </label>
            {home.week ? <WeekProgress {...home.week} /> : null}
            <section aria-labelledby="tracks-heading">
              <h2 id="tracks-heading" class="tracks-heading">
                Tracks
              </h2>
              <ul class="tracks">
                {home.tracks.map((track) => (
                  <li key={track.id}>
                    <button type="button" class="track" onClick={() => onGo(track.destination)}>
                      <span class="track-icon-box">
                        <TrackIcon icon={track.icon} />
                      </span>
                      <span class="track-text">
                        <span class="track-name">{track.name}</span>
                        <span class="track-summary">{track.summary}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
            <section aria-labelledby="progress-heading">
              <h2 id="progress-heading" class="tracks-heading">
                Progress
              </h2>
              <ul class="tracks">
                {(
                  [
                    [{ screen: "goals", goal: null }, "Goals", "How close each goal is"],
                    [{ screen: "mistakes" }, "Mistakes", "What's gone wrong, by kind"],
                    [
                      { screen: "author" },
                      "Author",
                      authorStatus
                        ? authorHomeSummary(authorStatus)
                        : "Writes new items for your packs",
                    ],
                    [{ screen: "pack" }, "Packs", "Flagged cards, drafts and adding questions"],
                  ] as const
                ).map(([route, name, summary]) => (
                  <li key={name}>
                    <button type="button" class="home-link" onClick={() => onOpen(route)}>
                      <span class="home-link-name">{name}</span>
                      <span class="home-link-summary">{summary}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
            {home.problems.length > 0 ? (
              <section class="home-problems" aria-labelledby="problems-heading">
                <h2 id="problems-heading" class="tracks-heading">
                  Left out of your packs
                </h2>
                <ul>
                  {home.problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
                <p class="muted">
                  <code>workshop pack check</code> lists these too.
                </p>
              </section>
            ) : null}
          </>
        )}
      </main>
    </div>
  );
}

/** The week's practice so far, towards its target: a target to work towards, not a streak. */
function WeekProgress({ minutes, target }: { minutes: number; target: number }) {
  const share = target > 0 ? Math.min(1, minutes / target) : 1;
  return (
    <section class="week" aria-label="This week">
      <span class="week-label">
        {minutes >= target
          ? `This week's ${target} minutes are done`
          : `${minutes} of ${target} minutes this week`}
      </span>
      <meter class="meter" aria-label="This week's practice" min={0} max={1} value={share} />
    </section>
  );
}

function trackName(tracks: Track[], id: Track["id"]): string {
  return tracks.find((track) => track.id === id)?.name ?? id;
}
