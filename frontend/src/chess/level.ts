// Learner chess level estimation, matching crates/chess/src/level.rs.
// Tested against crates/chess/tests/level.json so offline updates between syncs agree with the server.

import type { Attempt, Deck, DeckChessMix } from "../learning/types";

export const INITIAL_LEVEL = 1000;
export const MIN_LEVEL = 400;
export const MAX_LEVEL = 2800;
export const TARGET_OFFSET = 100;

/** Attempts needed before showing an estimated Elo instead of "Finding your level". */
export const FINDING_LEVEL_ATTEMPTS = 12;

const K_START = 80;
const K_FLOOR = 24;
const K_DECAY_ATTEMPTS = 20;

export interface RatedAttempt {
  rating: number;
  solved: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** One Elo update step, given the current level and how many prior rated attempts it rests on. */
export function stepLevel(
  level: number,
  priorAttempts: number,
  rating: number,
  solved: boolean,
): number {
  const progress = Math.min(priorAttempts, K_DECAY_ATTEMPTS) / K_DECAY_ATTEMPTS;
  const k = K_START - (K_START - K_FLOOR) * progress;
  const expected = 1 / (1 + 10 ** ((rating - level) / 400));
  const score = solved ? 1 : 0;
  return clamp(level + k * (score - expected), MIN_LEVEL, MAX_LEVEL);
}

/** Estimates the learner's Elo level by replaying rated attempts in order. */
export function estimateLevel(attempts: readonly RatedAttempt[]): number {
  let level = INITIAL_LEVEL;
  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    if (!attempt) continue;
    level = stepLevel(level, i, attempt.rating, attempt.solved);
  }
  return level;
}

/** Target puzzle difficulty: about 100 below the learner's level, clamped to MIN..=MAX. */
export function targetRating(level: number): number {
  return Math.round(clamp(level - TARGET_OFFSET, MIN_LEVEL, MAX_LEVEL));
}

function packOf(key: string): string {
  const slash = key.indexOf("/");
  return slash === -1 ? key : key.slice(0, slash);
}

/**
 * Estimates the learner's current level and rated attempt count between syncs by folding local
 * unsynced attempts on top of the server's `mix.level` and `mix.rated_attempts`, counting only
 * the first attempt per distinct position seed.
 */
export function localChessLevel(
  deck: Deck,
  mix: DeckChessMix,
  attempts: readonly Attempt[],
): { level: number; ratedAttempts: number } {
  const packId = packOf(mix.key);
  const ratings = new Map<number, number>();
  const ratedItems = new Set<string>([mix.key]);

  for (const pos of mix.positions) {
    ratings.set(pos.seed, pos.rating);
    ratedItems.add(pos.pool_key);
  }
  if (mix.today) {
    ratings.set(mix.today.position.seed, mix.today.position.rating);
    ratedItems.add(mix.today.position.pool_key);
  }
  for (const item of deck.items) {
    if (packOf(item.key) !== packId) continue;
    if (item.kind === "chess" && item.shape === "pool") {
      ratedItems.add(item.key);
      for (const pos of item.positions) {
        if (!ratings.has(pos.seed)) ratings.set(pos.seed, pos.rating);
      }
    }
  }

  const ordered = [...attempts]
    .filter((a) => ratedItems.has(a.item) && a.seed !== undefined && ratings.has(a.seed))
    .sort((a, b) => a.answered_at - b.answered_at || a.id.localeCompare(b.id));

  const seenSeeds = new Set<number>();
  if (mix.today?.done) {
    seenSeeds.add(mix.today.position.seed);
  }

  let level = mix.level;
  let ratedAttempts = mix.rated_attempts;
  for (const attempt of ordered) {
    const seed = attempt.seed;
    if (seed === undefined || seenSeeds.has(seed)) continue;
    const rating = ratings.get(seed);
    if (rating === undefined) continue;
    seenSeeds.add(seed);
    level = stepLevel(level, ratedAttempts, rating, attempt.rating !== "again");
    ratedAttempts += 1;
  }

  return { level, ratedAttempts };
}
