// What the home screen last loaded, which the sidebar shows too, brought up to date with what's
// been done on this device since.

import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { utcOffset } from "../learning/local";
import { learning } from "../learning/sync";
import { getSnapshot } from "../offline/db";
import { tracksApi } from "./api";
import { homeSnapshotKey, patchHome } from "./homeLocal";
import { aWhile } from "./sitting";
import type { Home } from "./types";

/** As the server last sent it, from whichever screen asked. */
export const loadedHome = signal<Home | null>(null);

/** The home screen's state with what's been done on this device since it was loaded applied. */
export function useUpToDate(loaded: Home | null): Home | null {
  const [, setVersion] = useState(0);
  useEffect(() => learning().subscribe(() => setVersion((v) => v + 1)), []);
  if (loaded === null) return null;
  const state = learning();
  return patchHome(
    loaded,
    state.deck,
    state.attempts,
    state.flagChanges,
    state.retirementChanges,
    Date.now(),
    utcOffset(),
    state.lessonCompletions,
    state.lessonSkips,
  );
}

/**
 * The tracks and the week so far, for beside every screen: from the device straight away, then
 * from the server each time `path` changes, except to the home screen, which loads them itself.
 */
export function useHomeBeside(path: string): Home | null {
  const [loaded, setLoaded] = useState(loadedHome.value);
  useEffect(() => loadedHome.subscribe(setLoaded), []);
  useEffect(() => {
    if (loadedHome.value !== null) return;
    getSnapshot<Home>(homeSnapshotKey(aWhile(), utcOffset())).then(
      (kept) => {
        if (kept && loadedHome.value === null) loadedHome.value = kept.value;
      },
      () => {},
    );
  }, []);
  useEffect(() => {
    if (path === "/") return;
    let cancelled = false;
    // Without the server, the sidebar keeps what it has: the screen itself says it's offline.
    tracksApi.home(aWhile()).then(
      (fresh) => {
        if (!cancelled) loadedHome.value = fresh;
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [path]);
  return useUpToDate(loaded);
}
