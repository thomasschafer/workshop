// Offline selection of the next position from a chess pool or chess-mix, matching the server's
// rules in src/learning.rs: failing positions first for pools, and interleaved unseen positions
// nearest the learner's target rating for mixes.

import type { Attempt, DeckChessMix, DeckItem, DeckMixPosition } from "../learning/types";
import { targetRating } from "./level";

export type PoolPosition = Extract<DeckItem, { kind: "chess"; shape: "pool" }>["positions"][number];

function packOf(key: string): string {
  const slash = key.indexOf("/");
  return slash === -1 ? key : key.slice(0, slash);
}

/**
 * Picks the next position from a pool offline:
 * 1. A position failed locally (latest local attempt is "again"), most recently failed first,
 *    matching `select_pool_positions` on the server.
 * 2. Otherwise the first position in the deck's order not yet attempted locally (the server
 *    already ordered these with any server-failed position first, then unseen nearest target).
 * 3. If every position in the batch was solved locally, the least-recently-solved one.
 */
export function nextPoolPosition(
  positions: readonly PoolPosition[],
  attempts: readonly Attempt[],
  itemKey: string,
): PoolPosition {
  if (positions.length === 0) {
    throw new Error(`${itemKey} has no positions in the deck`);
  }
  const latest = new Map<number, { at: number; failed: boolean }>();
  const ordered = [...attempts]
    .filter((a) => a.item === itemKey && a.seed !== undefined)
    .sort((a, b) => a.answered_at - b.answered_at || a.id.localeCompare(b.id));
  for (const a of ordered) {
    if (a.seed === undefined) continue;
    latest.set(a.seed, { at: a.answered_at, failed: a.rating === "again" });
  }

  const failed: { pos: PoolPosition; at: number; index: number }[] = [];
  const unattempted: PoolPosition[] = [];
  const solved: { pos: PoolPosition; at: number; index: number }[] = [];

  for (let i = 0; i < positions.length; i++) {
    const pos = positions[i];
    if (!pos) continue;
    const entry = latest.get(pos.seed);
    if (!entry) {
      unattempted.push(pos);
    } else if (entry.failed) {
      failed.push({ pos, at: entry.at, index: i });
    } else {
      solved.push({ pos, at: entry.at, index: i });
    }
  }

  if (failed.length > 0) {
    failed.sort((a, b) => b.at - a.at || a.index - b.index);
    const first = failed[0];
    if (first) return first.pos;
  }
  if (unattempted.length > 0) {
    const first = unattempted[0];
    if (first) return first;
  }
  solved.sort((a, b) => a.at - b.at || a.index - b.index);
  const fallback = solved[0]?.pos ?? positions[0];
  if (!fallback) {
    throw new Error(`${itemKey} has no positions in the deck`);
  }
  return fallback;
}

/**
 * Picks the next puzzle in a mixed puzzle run: unseen positions first, preferring a different pool
 * than `lastPoolKey` and nearest `targetRating(level)`. Falls back to least-recently-seen when
 * the local batch is exhausted.
 */
export function nextMixPosition(
  mix: DeckChessMix,
  attempts: readonly Attempt[],
  level: number,
  seenInRun: ReadonlySet<number>,
  lastPoolKey: string | null,
): DeckMixPosition | null {
  if (mix.positions.length === 0) return null;
  const packId = packOf(mix.key);
  const localSeen = new Map<number, number>();
  for (const a of attempts) {
    if (packOf(a.item) !== packId || a.seed === undefined) continue;
    const prev = localSeen.get(a.seed);
    if (prev === undefined || a.answered_at > prev) {
      localSeen.set(a.seed, a.answered_at);
    }
  }

  const target = targetRating(level);
  const unseen = mix.positions.filter((p) => !seenInRun.has(p.seed) && !localSeen.has(p.seed));
  const pickFrom = (bucket: DeckMixPosition[], byAge: boolean): DeckMixPosition | null => {
    if (bucket.length === 0) return null;
    const sorted = [...bucket].sort((a, b) => {
      if (byAge) {
        const aa = localSeen.get(a.seed) ?? Number.MIN_SAFE_INTEGER;
        const bb = localSeen.get(b.seed) ?? Number.MIN_SAFE_INTEGER;
        if (aa !== bb) return aa - bb;
      }
      const da = Math.abs(a.rating - target);
      const db = Math.abs(b.rating - target);
      if (da !== db) return da - db;
      return a.seed - b.seed;
    });
    if (lastPoolKey !== null) {
      const other = sorted.find((p) => p.pool_key !== lastPoolKey);
      if (other) return other;
    }
    return sorted[0] ?? null;
  };

  const fromUnseen = pickFrom(unseen, false);
  if (fromUnseen) return fromUnseen;

  const notInRun = mix.positions.filter((p) => !seenInRun.has(p.seed));
  const fromNotInRun = pickFrom(notInRun, true);
  if (fromNotInRun) return fromNotInRun;

  return pickFrom(mix.positions, true);
}

/**
 * Whether today's puzzle for `mix` has been tried today, as the deck or this device knows. A deck
 * made on an earlier day (`deckDayStartMs`) only knows about that day's.
 */
export function isTodayDone(
  mix: DeckChessMix,
  attempts: readonly Attempt[],
  todayStartMs: number,
  deckDayStartMs: number,
): boolean {
  if (!mix.today) return false;
  if (mix.today.done && deckDayStartMs >= todayStartMs) return true;
  const packId = packOf(mix.key);
  const seed = mix.today.position.seed;
  return attempts.some(
    (a) => packOf(a.item) === packId && a.seed === seed && a.answered_at >= todayStartMs,
  );
}
