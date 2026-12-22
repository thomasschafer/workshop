// The Chess track hub:
// 1. Today's position (done or not)
// 2. Learn (next lesson or due and new items, with counts)
// 3. Puzzles (the mix, with level or "Finding your level" until 12 attempts)
// 4. Play it out (the chess-play list, done or not)
// 5. Your games (Lichess import or PGN paste with player chooser, job progress, moments count)

import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { errorMessage } from "../errors";
import { useConnection } from "../hooks/useConnection";
import { TrackLessons } from "../learning/lesson";
import { dayStart, queue, retired, utcOffset } from "../learning/local";
import { useLearning } from "../learning/practice";
import { RetiredList } from "../learning/retired";
import { learning } from "../learning/sync";
import type { Deck, DeckChessPlay } from "../learning/types";
import type { TrackId } from "../tracks/types";
import { chessApi } from "./api";
import { hasChessBlocks } from "./block";
import { FINDING_LEVEL_ATTEMPTS, localChessLevel } from "./level";
import { aimLabel, strengthLabel } from "./playLogic";
import { isTodayDone } from "./pool";
import type { GamesStatus } from "./types";
import "./chess.css";

/** Whether a track contains any chess items, plays, mixes, or chess lessons. */
export function isChessTrack(deck: Deck, track: TrackId): boolean {
  if (deck.items.some((item) => item.track === track && item.kind === "chess")) return true;
  if ((deck.chess_plays ?? []).some((play) => play.track === track)) return true;
  if ((deck.chess_mixes ?? []).some((mix) => mix.track === track)) return true;
  if (
    (deck.lessons ?? []).some(
      (lesson) =>
        lesson.track === track &&
        lesson.segments.some(
          (seg) => (seg.check !== null && "play" in seg.check) || hasChessBlocks(seg.body),
        ),
    )
  ) {
    return true;
  }
  return false;
}

/** Extracts distinct White/Black player names from pasted PGN text so the user can tap theirs. */
export function extractPgnPlayers(pgn: string): string[] {
  const names = new Set<string>();
  const re = /^\s*\[(?:White|Black)\s+"([^"]+)"\]\s*$/gm;
  for (const match of pgn.matchAll(re)) {
    const name = (match[1] ?? "").trim();
    if (name && name !== "?") names.add(name);
    if (names.size >= 12) break;
  }
  return [...names];
}

/** How many positions to play out are listed before the rest are folded away. */
const PLAYS_SHOWN = 3;

export function ChessHub({
  deck,
  track,
  hasChessEngine,
  onStartLearn,
  onOpenToday,
  onOpenPuzzles,
  onOpenPlay,
  onOpenLesson,
  onBringBack,
}: {
  deck: Deck;
  track: TrackId;
  hasChessEngine: boolean;
  onStartLearn: () => void;
  onOpenToday: (mixKey: string) => void;
  onOpenPuzzles: (mixKey: string) => void;
  onOpenPlay: (playKey: string) => void;
  onOpenLesson: (lessonKey: string) => void;
  onBringBack: (key: string) => void;
}) {
  const state = useLearning();
  const online = useConnection();
  const now = Date.now();
  const offset = utcOffset();
  const today = dayStart(now, offset);

  const mix = (deck.chess_mixes ?? []).find((m) => m.track === track) ?? null;
  const plays = (deck.chess_plays ?? []).filter((p) => p.track === track);
  const q = queue(
    deck,
    track,
    state.attempts,
    state.flagChanges,
    state.retirementChanges,
    now,
    offset,
    state.lessonCompletions,
    state.lessonSkips,
  );

  const todayDone = mix ? isTodayDone(mix, state.attempts, today, deck.day_start) : false;
  const levelInfo = mix ? localChessLevel(deck, mix, state.attempts) : null;

  const learnParts: string[] = [];
  if (q.due.length > 0) learnParts.push(`${q.due.length} due`);
  if (q.lesson) learnParts.push(`Next lesson: ${q.lesson.title}`);
  if (q.fresh.length > 0) learnParts.push(`${q.fresh.length} new`);
  if (q.waiting > 0) learnParts.push(`${q.waiting} due tomorrow`);
  if (q.freshWaiting > 0) learnParts.push(`${q.freshWaiting} new tomorrow`);
  const hasLearnWork =
    q.followUps.length > 0 || q.due.length > 0 || q.lesson !== null || q.fresh.length > 0;

  const isPlayDone = (play: DeckChessPlay) =>
    play.done || state.attempts.some((attempt) => attempt.item === play.key);
  // The next few to try, in the pack's order, with the rest folded away.
  const nextPlays = plays.filter((play) => !isPlayDone(play)).slice(0, PLAYS_SHOWN);
  const otherPlays = plays.filter((play) => !nextPlays.includes(play));
  const playEntry = (play: DeckChessPlay) => (
    <li key={play.key}>
      <button type="button" class="lesson-item" onClick={() => onOpenPlay(play.key)}>
        <span class="lesson-item-name">{play.title}</span>
        <span class="lesson-item-detail muted">
          {isPlayDone(play) ? "✓ Done" : "Not done"} · {aimLabel(play.aim, play.moves)} ·{" "}
          {strengthLabel(play.strength)} · ~{play.minutes} min
        </span>
      </button>
    </li>
  );

  return (
    <div class="chess-hub">
      {/* 1. Today's position */}
      {mix?.today ? (
        <section class="chess-hub-section" aria-labelledby="chess-today-heading">
          <h2 id="chess-today-heading" class="tracks-heading">
            Today's position
          </h2>
          <button type="button" class="chess-hub-card" onClick={() => onOpenToday(mix.key)}>
            <span class="chess-hub-card-head">
              <span class="chess-hub-card-title">Daily puzzle</span>
              <span class={`chess-hub-badge ${todayDone ? "done" : ""}`}>
                {todayDone ? "✓ Done" : "Not done"}
              </span>
            </span>
            <p class="chess-hub-detail muted">
              {todayDone
                ? "You've had today's. Tap to see it again."
                : "One position picked for today at your level."}
            </p>
          </button>
        </section>
      ) : null}

      {/* 2. Learn */}
      <section class="chess-hub-section" aria-labelledby="chess-learn-heading">
        <h2 id="chess-learn-heading" class="tracks-heading">
          Learn
        </h2>
        <div class="chess-hub-card">
          <div class="chess-hub-card-head">
            <span class="chess-hub-card-title">
              {q.lesson ? q.lesson.title : hasLearnWork ? "Practice" : "All caught up for now"}
            </span>
          </div>
          <p class="chess-hub-detail muted">
            {learnParts.length > 0 ? learnParts.join(" · ") : "No items due or new right now."}
          </p>
          {hasLearnWork ? (
            <div>
              <button type="button" class="pill primary" onClick={onStartLearn}>
                {q.due.length > 0
                  ? "Start practice"
                  : q.lesson
                    ? "Start next lesson"
                    : "Start practice"}
              </button>
            </div>
          ) : null}
        </div>
        {(deck.lessons ?? []).some((l) => l.track === track) ? (
          <details class="chess-lessons-details">
            <summary class="muted">
              All lessons ({(deck.lessons ?? []).filter((l) => l.track === track).length})
            </summary>
            <TrackLessons deck={deck} track={track} onOpen={onOpenLesson} />
          </details>
        ) : null}
        <RetiredList
          items={retired(deck, track, state.retirementChanges)}
          onBringBack={onBringBack}
        />
      </section>

      {/* 3. Puzzles */}
      {mix && levelInfo ? (
        <section class="chess-hub-section" aria-labelledby="chess-puzzles-heading">
          <h2 id="chess-puzzles-heading" class="tracks-heading">
            Puzzles
          </h2>
          <button type="button" class="chess-hub-card" onClick={() => onOpenPuzzles(mix.key)}>
            <span class="chess-hub-card-head">
              <span class="chess-hub-card-title">{mix.title}</span>
              <span class="chess-hub-badge">
                {levelInfo.ratedAttempts < FINDING_LEVEL_ATTEMPTS
                  ? "Finding your level"
                  : `Level ${Math.round(levelInfo.level)}`}
              </span>
            </span>
            <p class="chess-hub-detail muted">
              {levelInfo.ratedAttempts < FINDING_LEVEL_ATTEMPTS
                ? `Unlabelled puzzles across patterns (${levelInfo.ratedAttempts} of ${FINDING_LEVEL_ATTEMPTS} rated attempts).`
                : "Unlabelled puzzles across patterns, adapted to your level."}
            </p>
          </button>
        </section>
      ) : null}

      {/* 4. Play it out */}
      <section class="chess-hub-section" aria-labelledby="chess-play-heading">
        <h2 id="chess-play-heading" class="tracks-heading">
          Play it out
        </h2>
        {!online ? (
          <p class="muted chess-hub-detail" role="status">
            Playing against the engine needs the server, which can't be reached.
          </p>
        ) : !hasChessEngine ? (
          <p class="muted chess-hub-detail" role="status">
            Playing against the engine needs Stockfish installed on the server.
          </p>
        ) : null}
        {plays.length === 0 ? (
          <p class="empty">No play-it-out positions in this track yet.</p>
        ) : (
          <>
            <ul class="lesson-list">{nextPlays.map(playEntry)}</ul>
            {otherPlays.length > 0 ? (
              <details class="chess-lessons-details">
                <summary class="muted">More positions ({otherPlays.length})</summary>
                <ul class="lesson-list">{otherPlays.map(playEntry)}</ul>
              </details>
            ) : null}
          </>
        )}
      </section>

      {/* 5. Your games */}
      <YourGamesSection online={online} hasChessEngine={hasChessEngine} />
    </div>
  );
}

function YourGamesSection({
  online,
  hasChessEngine,
}: {
  online: boolean;
  hasChessEngine: boolean;
}) {
  const [status, setStatus] = useState<GamesStatus | null>(null);
  const [mode, setMode] = useState<"lichess" | "pgn">("lichess");
  const [username, setUsername] = useState("");
  const [pgn, setPgn] = useState("");
  const [player, setPlayer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const syncedAfterJobRef = useRef(false);

  const detectedPlayers = useMemo(() => extractPgnPlayers(pgn), [pgn]);

  useEffect(() => {
    if (!online) return;
    let cancelled = false;
    chessApi.gamesStatus().then(
      (s) => {
        if (cancelled) return;
        setStatus(s);
        if (s.username && !username) setUsername(s.username);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [online]);

  // Poll job progress while running, and refresh the deck when done.
  useEffect(() => {
    if (!online || status?.job.status !== "running") return;
    syncedAfterJobRef.current = false;
    const timer = setInterval(() => {
      chessApi.gamesStatus().then(
        (s) => {
          setStatus(s);
          if (s.job.status === "done" && !syncedAfterJobRef.current) {
            syncedAfterJobRef.current = true;
            void learning().sync();
          }
        },
        () => {},
      );
    }, 800);
    return () => clearInterval(timer);
  }, [online, status?.job.status]);

  const submitLichess = async (e: Event) => {
    e.preventDefault();
    if (!username.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const next = await chessApi.importLichess(username.trim());
      setStatus(next);
      if (next.job.status === "done") void learning().sync();
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submitPgn = async (e: Event) => {
    e.preventDefault();
    if (!pgn.trim() || !player.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const next = await chessApi.importPgn(pgn, player.trim());
      setStatus(next);
      if (next.job.status === "done") void learning().sync();
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const canImport = online && hasChessEngine && !busy && status?.job.status !== "running";

  return (
    <section class="chess-hub-section" aria-labelledby="chess-games-heading">
      <h2 id="chess-games-heading" class="tracks-heading">
        Your games
      </h2>
      <div class="chess-games-box">
        <p class="chess-hub-detail muted">
          {status
            ? `${status.moments} ${status.moments === 1 ? "moment" : "moments"} from ${status.games_seen} ${status.games_seen === 1 ? "game" : "games"} imported.`
            : "Turn key mistakes from your own games into sound-move drills."}
        </p>

        {!online ? (
          <p class="chess-status warn" role="status">
            Importing and analysing games needs the server, which can't be reached.
          </p>
        ) : !hasChessEngine ? (
          <p class="chess-status warn" role="status">
            Analysing games needs Stockfish installed on the server.
          </p>
        ) : null}

        {status?.job.status === "running" ? (
          <p class="chess-status" role="status">
            Analysing games: {status.job.games_done} of {status.job.games_total}
            {status.job.moments_added > 0 ? ` · ${status.job.moments_added} moments added` : ""}
            {status.job.games_skipped > 0 ? ` · ${status.job.games_skipped} skipped` : ""}…
          </p>
        ) : status?.job.status === "done" ? (
          <p class="chess-status ok" role="status">
            ✓ Analysed {status.job.games_analysed}{" "}
            {status.job.games_analysed === 1 ? "game" : "games"}
            {status.job.games_skipped > 0 ? `, skipped ${status.job.games_skipped}` : ""}, added{" "}
            {status.job.moments_added} {status.job.moments_added === 1 ? "moment" : "moments"}.
          </p>
        ) : status?.job.status === "failed" ? (
          <p class="chess-status error" role="alert">
            ✗ Analysis failed: {status.job.error}
          </p>
        ) : null}

        {error ? (
          <p class="chess-status error" role="alert">
            ✗ {error}
          </p>
        ) : null}

        <div class="chess-games-tabs" role="tablist" aria-label="Import source">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "lichess"}
            class={`pill ${mode === "lichess" ? "primary" : ""}`}
            onClick={() => {
              setMode("lichess");
              setError(null);
            }}
          >
            Lichess
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "pgn"}
            class={`pill ${mode === "pgn" ? "primary" : ""}`}
            onClick={() => {
              setMode("pgn");
              setError(null);
            }}
          >
            Paste PGN
          </button>
        </div>

        {mode === "lichess" ? (
          <form class="chess-games-form" onSubmit={submitLichess}>
            <label>
              Lichess username
              <input
                type="text"
                value={username}
                autoComplete="off"
                autoCorrect="off"
                spellcheck={false}
                placeholder="e.g. your_lichess_name"
                onInput={(e) => setUsername(e.currentTarget.value)}
              />
            </label>
            <p class="chess-hub-detail muted">
              Your username is sent to Lichess to fetch your recent public games.
            </p>
            <div>
              <button type="submit" class="pill primary" disabled={!canImport || !username.trim()}>
                {busy ? "Fetching…" : "Import from Lichess"}
              </button>
            </div>
          </form>
        ) : (
          <form class="chess-games-form" onSubmit={submitPgn}>
            <label>
              PGN
              <textarea
                rows={5}
                value={pgn}
                spellcheck={false}
                placeholder="Paste one or more games in PGN format…"
                onInput={(e) => setPgn(e.currentTarget.value)}
              />
            </label>
            {detectedPlayers.length > 0 ? (
              <div class="chess-controls">
                <span class="muted chess-hub-detail">You played as:</span>
                {detectedPlayers.map((name) => (
                  <button
                    key={name}
                    type="button"
                    class={`pill ${player.trim().toLowerCase() === name.toLowerCase() ? "primary" : ""}`}
                    onClick={() => setPlayer(name)}
                  >
                    {name}
                  </button>
                ))}
              </div>
            ) : null}
            <label>
              Your player name
              <input
                type="text"
                value={player}
                autoComplete="off"
                autoCorrect="off"
                spellcheck={false}
                placeholder="Exact White or Black name from the PGN"
                onInput={(e) => setPlayer(e.currentTarget.value)}
              />
            </label>
            <div>
              <button
                type="submit"
                class="pill primary"
                disabled={!canImport || !pgn.trim() || !player.trim()}
              >
                {busy ? "Starting…" : "Import PGN"}
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
