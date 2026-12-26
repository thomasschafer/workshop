import { useEffect, useRef, useState } from "preact/hooks";
import { api, type Bootstrap, bootstrapWasStale, connection, onNetworkOnline } from "../api";
import { App } from "../app";
import {
  LazyChessPlayOnScreen,
  LazyChessPlayScreen,
  LazyChessPuzzlesScreen,
  LazyChessTodayScreen,
} from "../chess/lazy";
import { CodingScreen } from "../coding/screen";
import { errorMessage } from "../errors";
import { DesignScreen } from "../grading/design";
import { LabScreen } from "../grading/lab";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { usePageKeys } from "../hooks/usePageKeys";
import { ROOMY, WIDE } from "../layout";
import { LessonScreen } from "../learning/lesson";
import { type OpenLessonOptions, Practice, type PracticeFlow } from "../learning/practice";
import { learning } from "../learning/sync";
import { onNotificationUrl, puzzleToOpen } from "../notifications";
import { writeCachedBootstrap } from "../offline/bootstrap";
import { AuthorScreen } from "../pack/author";
import { PackScreen } from "../pack/screen";
import { GoalsScreen } from "../progress/goals";
import { MistakesScreen } from "../progress/mistakes";
import { RoundsScreen } from "../rounds/screen";
import { UpdateCard } from "../views/update";
import { Home } from "./home";
import { pathOf, type Route, routeFor, routeOf } from "./routes";
import { Sidebar } from "./sidebar";
import { watchActivity } from "./sitting";
import type { Destination, TrackId } from "./types";
// Last, as it lays out for a wide screen what the screens above style for a phone.
import "../desktop.css";

/**
 * The screens the app moves between: the home screen, and each track's own. The address says
 * which is shown, so reloading, and the browser's back and forward, keep to it.
 */
export function Shell({ boot: initialBoot }: { boot: Bootstrap }) {
  // What Advent of Code starts with, read again on leaving it, as its settings may have changed.
  const [boot, setBoot] = useState(initialBoot);
  const rebooting = useRef<Promise<void> | null>(null);
  const [route, setRoute] = useState<Route>(() => routeOf(location.pathname, location.search));
  const routeRef = useRef(route);
  routeRef.current = route;
  // Where Advent of Code opens: at a step or track chosen at home, or where it was left when
  // going back to it; null until either, when it opens as the server saved it.
  const [entry, setEntry] = useState<Destination | null>(null);
  // Suspended practice flow per track when opening a lesson mid-flow so finishing or going back
  // carries on without losing progress in the sitting.
  const suspendedFlow = useRef<Partial<Record<TrackId, PracticeFlow>>>({});
  const lessonLaunch = useRef<{
    item: string;
    autoStart: boolean;
    knowCheck: boolean;
    returnToTrack: TrackId | null;
  } | null>(null);

  // Doing anything in the app keeps "I've got a while" on for the sitting.
  useEffect(() => watchActivity(), []);
  usePageKeys();
  const wide = useMediaQuery(WIDE);
  const roomy = useMediaQuery(ROOMY);

  // If the app started from a service-worker-cached bootstrap (offline or slow-link 1.5s fallback),
  // refresh it quietly with backoff and whenever connectivity returns. Pauses while inside Advent
  // of Code (which would reset its active state) and resumes once leaving it.
  const needsBootstrapRefresh = useRef(bootstrapWasStale);
  useEffect(() => {
    if (!needsBootstrapRefresh.current || route.screen === "advent-of-code") return;
    let cancelled = false;
    let inFlight = false;
    let delayMs = 2_000;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const schedule = () => {
      if (cancelled || !needsBootstrapRefresh.current || timer !== null) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      timer = setTimeout(() => {
        timer = null;
        refresh();
      }, delayMs);
      delayMs = Math.min(30_000, delayMs * 2);
    };

    const refresh = () => {
      if (cancelled || inFlight || !needsBootstrapRefresh.current) return;
      if (routeRef.current.screen === "advent-of-code") return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      inFlight = true;
      api
        .bootstrap()
        .then(
          (fresh) => {
            if (cancelled) return;
            if (!bootstrapWasStale) {
              needsBootstrapRefresh.current = false;
              writeCachedBootstrap(fresh);
              if (routeRef.current.screen !== "advent-of-code") setBoot(fresh);
            } else {
              schedule();
            }
          },
          () => {
            if (!cancelled) schedule();
          },
        )
        .finally(() => {
          inFlight = false;
        });
    };

    schedule();
    const unsub = connection.subscribe((online) => {
      if (online) {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        refresh();
      }
    });
    const unsubOnline = onNetworkOnline(() => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      refresh();
    });
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      unsub();
      unsubOnline();
    };
  }, [route.screen]);

  useEffect(() => {
    // An old address for a screen, such as a notification's, becomes the screen's own, keeping
    // what it asks to open for that screen to read.
    const path = pathOf(route);
    const currentUrl = `${location.pathname}${location.search}`;
    if (currentUrl !== path && (route.screen !== "advent-of-code" || location.pathname !== path)) {
      history.replaceState(history.state, "", path);
    }
    // Dialogs close with the back button too, which leaves the screen as it is.
    const onPop = () => {
      const next = routeOf(location.pathname, location.search);
      if (next.screen !== "lesson" && next.screen !== "practice") {
        suspendedFlow.current = {};
        lessonLaunch.current = null;
      }
      setRoute((shown) => (pathOf(shown) === pathOf(next) ? shown : next));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const go = async (destination: Destination) => {
    await rebooting.current;
    const next = routeFor(destination);
    if (next.screen !== "lesson" && next.screen !== "practice") {
      suspendedFlow.current = {};
      lessonLaunch.current = null;
    }
    history.pushState(null, "", pathOf(next));
    if (next.screen === "advent-of-code") setEntry(destination);
    setRoute(next);
  };

  // Back at home, or gone from Advent of Code to another screen, by a button or the browser's
  // back.
  const shownBefore = useRef(route.screen);
  useEffect(() => {
    const left =
      shownBefore.current !== route.screen &&
      (route.screen === "home" || shownBefore.current === "advent-of-code");
    shownBefore.current = route.screen;
    if (!left || !connection.isOnline) return;
    rebooting.current = api.bootstrap().then(
      // Not taken in Advent of Code, which would start over with it.
      (fresh) => {
        writeCachedBootstrap(fresh);
        if (routeRef.current.screen !== "advent-of-code") setBoot(fresh);
      },
      (e: unknown) => {
        // What it started with still works; only changes made since are missed.
        api.log("error", `couldn't reload the app's state: ${errorMessage(e)}`);
      },
    );
  }, [route.screen]);

  // A tapped notification opens its destination even when Workshop is already open;
  // Advent of Code handles puzzle notifications itself while it's showing.
  useEffect(() => {
    return onNotificationUrl((url) => {
      if (url.origin !== location.origin) return;
      const puzzle = puzzleToOpen(url.search);
      if (puzzle) {
        if (routeRef.current.screen !== "advent-of-code") {
          void go({ kind: "puzzle", puzzle });
        }
        return;
      }
      const next = routeOf(url.pathname, url.search);
      if (pathOf(next) !== pathOf(routeRef.current)) {
        open(next);
      }
    });
  }, []);

  const open = (next: Route) => {
    if (next.screen !== "lesson" && next.screen !== "practice") {
      suspendedFlow.current = {};
      lessonLaunch.current = null;
    }
    history.pushState(null, "", pathOf(next));
    setRoute(next);
  };
  const openLesson = (item: string, options?: OpenLessonOptions) => {
    lessonLaunch.current = {
      item,
      autoStart: options?.autoStart ?? false,
      knowCheck: options?.knowCheck ?? false,
      returnToTrack: options?.returnToTrack ?? null,
    };
    const next: Route =
      options?.segmentIndex != null
        ? { screen: "lesson", item, segment: options.segmentIndex }
        : { screen: "lesson", item };
    open(next);
  };
  const goHome = () => open({ screen: "home" });

  const screen = (() => {
    switch (route.screen) {
      case "home":
        return <Home onGo={(destination) => void go(destination)} onOpen={open} />;
      case "mistakes":
        return <MistakesScreen onHome={goHome} />;
      case "author":
        return <AuthorScreen onHome={goHome} />;
      case "pack":
        return <PackScreen onHome={goHome} onOpenAuthor={() => open({ screen: "author" })} />;
      case "design":
        return (
          <DesignScreen
            item={route.item}
            serverDictation={boot.server_dictation}
            onHome={goHome}
            onOpen={(item) => open({ screen: "design", item })}
          />
        );
      case "lab":
        return (
          <LabScreen
            key={route.item}
            itemKey={route.item}
            serverDictation={boot.server_dictation}
            onHome={goHome}
            onBack={() => {
              // Back to the lab's track, which lists it, if the deck says which that is.
              const track = learning().deck?.labs?.find((lab) => lab.key === route.item)?.track;
              if (track) void go({ kind: "practice", track });
              else goHome();
            }}
            onOpenLesson={(item) => openLesson(item)}
          />
        );
      case "rounds":
        return (
          <RoundsScreen
            item={route.item}
            serverDictation={boot.server_dictation}
            onHome={goHome}
            onOpen={(item) => open({ screen: "rounds", item })}
          />
        );
      case "goals":
        return (
          <GoalsScreen
            goal={route.goal}
            onHome={goHome}
            onOpen={(goal) => open({ screen: "goals", goal })}
          />
        );
      case "practice": {
        const flow = suspendedFlow.current[route.track] ?? null;
        delete suspendedFlow.current[route.track];
        return (
          <Practice
            key={route.track}
            track={route.track}
            serverDictation={boot.server_dictation}
            hasChessEngine={boot.has_chess_engine ?? false}
            initialFlow={flow}
            onSaveFlow={(saved) => {
              suspendedFlow.current[route.track] = saved;
            }}
            onHome={goHome}
            onOpenProblem={(item) => void go({ kind: "coding", item })}
            onOpenLesson={openLesson}
            onOpenLab={(item) => void go({ kind: "lab", item })}
            onOpenToday={(item) => open({ screen: "chess-today", item })}
            onOpenPuzzles={(item) => open({ screen: "chess-puzzles", item })}
            onOpenChessPlay={(item) => open({ screen: "chess-play", item })}
            onPlayOn={(fen, side, strength) =>
              open({
                screen: "chess-play-on",
                fen,
                side,
                strength,
                returnTrack: route.track,
              })
            }
          />
        );
      }
      case "chess-today":
        return (
          <LazyChessTodayScreen
            key={route.item}
            itemKey={route.item}
            onHome={goHome}
            onTrack={(track) => void go({ kind: "practice", track })}
          />
        );
      case "chess-puzzles":
        return (
          <LazyChessPuzzlesScreen
            key={route.item}
            itemKey={route.item}
            onHome={goHome}
            onTrack={(track) => void go({ kind: "practice", track })}
          />
        );
      case "chess-play":
        return (
          <LazyChessPlayScreen
            key={route.item}
            itemKey={route.item}
            hasChessEngine={boot.has_chess_engine ?? false}
            onHome={goHome}
            onTrack={(track) => void go({ kind: "practice", track })}
          />
        );
      case "chess-play-on":
        return (
          <LazyChessPlayOnScreen
            key={`${route.fen}:${route.side}`}
            fen={route.fen}
            side={route.side}
            initialStrength={route.strength}
            hasChessEngine={boot.has_chess_engine ?? false}
            onHome={goHome}
            onBack={() => {
              if (route.returnTrack) void go({ kind: "practice", track: route.returnTrack });
              else history.back();
            }}
          />
        );
      case "lesson": {
        const launch = lessonLaunch.current?.item === route.item ? lessonLaunch.current : null;
        return (
          <LessonScreen
            key={`${route.item}:${route.segment ?? "full"}`}
            itemKey={route.item}
            segmentIndex={route.segment ?? null}
            autoStart={launch?.autoStart ?? false}
            knowCheck={launch?.knowCheck ?? false}
            returnToTrack={launch?.returnToTrack ?? null}
            serverDictation={boot.server_dictation}
            onHome={goHome}
            onTrack={(track) => {
              lessonLaunch.current = null;
              void go(
                track === "coding" ? { kind: "coding", item: null } : { kind: "practice", track },
              );
            }}
          />
        );
      }
      case "coding":
        return (
          <CodingScreen
            boot={boot}
            item={route.item}
            onHome={goHome}
            onOpen={(item) => void go({ kind: "coding", item })}
            onOpenLesson={(item, options) =>
              openLesson(item, { returnToTrack: "coding", ...options })
            }
            onTrack={(track) => void go({ kind: "practice", track })}
          />
        );
      case "advent-of-code":
        return (
          <App
            boot={boot}
            entry={entry}
            onHome={(left) => {
              history.pushState(null, "", pathOf({ screen: "home" }));
              setEntry(left);
              setRoute({ screen: "home" });
            }}
          />
        );
    }
  })();
  // Writing code takes the room the sidebar's names would.
  const atCode =
    route.screen === "advent-of-code" || (route.screen === "coding" && route.item !== null);
  return (
    <div class={`shell ${wide ? "wide" : ""}`}>
      {wide ? (
        <Sidebar
          route={route}
          narrow={!roomy || atCode}
          onGo={(destination) => {
            if (pathOf(routeFor(destination)) !== pathOf(routeRef.current)) void go(destination);
          }}
          onOpen={(next) => {
            if (pathOf(next) !== pathOf(routeRef.current)) open(next);
          }}
        />
      ) : null}
      <div class="shell-screen">{screen}</div>
      <UpdateCard />
    </div>
  );
}
