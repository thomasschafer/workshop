import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { Attempt, Deck, DeckChessMix } from "../learning/types";
import {
  estimateLevel,
  localChessLevel,
  type RatedAttempt,
  stepLevel,
  targetRating,
} from "./level";

interface LevelCase {
  name: string;
  attempts: RatedAttempt[];
  level: number;
  target: number;
}

const CASES: LevelCase[] = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../..", "crates/chess/tests/level.json"), "utf8"),
);

describe("chess level estimation", () => {
  it("matches every shared case in crates/chess/tests/level.json", () => {
    expect(CASES.length).toBeGreaterThan(0);
    for (const c of CASES) {
      const got = estimateLevel(c.attempts);
      expect(got, c.name).toBeCloseTo(c.level, 6);
      expect(targetRating(got), c.name).toBe(c.target);
    }
  });

  it("updates locally between syncs and ignores duplicate attempts on the same seed", () => {
    const mix: DeckChessMix = {
      key: "p/mix",
      track: "pack:chess",
      title: "Mixed tactics",
      prompt: "",
      minutes: 5,
      level: 1000,
      rated_attempts: 0,
      positions: [
        {
          seed: 101,
          id: "a1",
          fen: "",
          moves: [],
          rating: 1000,
          pool_key: "p/pool-a",
          pool_title: "Pool A",
          explanation: "",
          skills: [],
        },
        {
          seed: 202,
          id: "b1",
          fen: "",
          moves: [],
          rating: 1100,
          pool_key: "p/pool-b",
          pool_title: "Pool B",
          explanation: "",
          skills: [],
        },
      ],
      today: null,
      evaluations: {},
    };
    const deck = {
      items: [],
      chess_mixes: [mix],
    } as unknown as Deck;
    const attempts: Attempt[] = [
      { id: "1", item: "p/mix", answered_at: 100, duration_ms: 1000, rating: "good", seed: 101 },
      // Second attempt at seed 101 must not affect level.
      {
        id: "2",
        item: "p/pool-a",
        answered_at: 200,
        duration_ms: 1000,
        rating: "again",
        seed: 101,
      },
      { id: "3", item: "p/mix", answered_at: 300, duration_ms: 1000, rating: "again", seed: 202 },
    ];
    const result = localChessLevel(deck, mix, attempts);
    expect(result.ratedAttempts).toBe(2);
    const expected = stepLevel(stepLevel(1000, 0, 1000, true), 1, 1100, false);
    expect(result.level).toBeCloseTo(expected, 9);
  });
});
