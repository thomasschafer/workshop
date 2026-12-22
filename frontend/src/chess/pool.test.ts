import { describe, expect, it } from "vitest";
import type { Attempt, DeckChessMix } from "../learning/types";
import { isTodayDone, nextMixPosition, nextPoolPosition, type PoolPosition } from "./pool";

const POSITIONS: PoolPosition[] = [
  { seed: 1, id: "p1", fen: "fen1", moves: ["e7e5", "d2d4"], rating: 900 },
  { seed: 2, id: "p2", fen: "fen2", moves: ["e7e5", "d2d4"], rating: 1000 },
  { seed: 3, id: "p3", fen: "fen3", moves: ["e7e5", "d2d4"], rating: 1100 },
];

describe("nextPoolPosition", () => {
  it("picks the first position when nothing has been attempted locally", () => {
    expect(nextPoolPosition(POSITIONS, [], "p/pool").seed).toBe(1);
  });

  it("advances to the next unattempted position after solving one offline", () => {
    const attempts: Attempt[] = [
      { id: "a1", item: "p/pool", answered_at: 1000, duration_ms: 500, rating: "good", seed: 1 },
    ];
    expect(nextPoolPosition(POSITIONS, attempts, "p/pool").seed).toBe(2);
  });

  it("puts a locally failed position first, matching the server", () => {
    const attempts: Attempt[] = [
      { id: "a1", item: "p/pool", answered_at: 1000, duration_ms: 500, rating: "good", seed: 1 },
      { id: "a2", item: "p/pool", answered_at: 2000, duration_ms: 500, rating: "again", seed: 2 },
    ];
    expect(nextPoolPosition(POSITIONS, attempts, "p/pool").seed).toBe(2);
  });

  it("moves past a failed position once solved later", () => {
    const attempts: Attempt[] = [
      { id: "a1", item: "p/pool", answered_at: 1000, duration_ms: 500, rating: "again", seed: 1 },
      { id: "a2", item: "p/pool", answered_at: 2000, duration_ms: 500, rating: "good", seed: 1 },
    ];
    expect(nextPoolPosition(POSITIONS, attempts, "p/pool").seed).toBe(2);
  });
});

describe("nextMixPosition and isTodayDone", () => {
  const mix: DeckChessMix = {
    key: "p/mix",
    track: "pack:chess",
    title: "Mix",
    prompt: "",
    minutes: 5,
    level: 1000,
    rated_attempts: 0,
    positions: [
      {
        seed: 10,
        id: "a1",
        fen: "",
        moves: [],
        rating: 900,
        pool_key: "p/pool-a",
        pool_title: "Back rank",
        explanation: "",
        skills: [],
      },
      {
        seed: 20,
        id: "a2",
        fen: "",
        moves: [],
        rating: 910,
        pool_key: "p/pool-a",
        pool_title: "Back rank",
        explanation: "",
        skills: [],
      },
      {
        seed: 30,
        id: "b1",
        fen: "",
        moves: [],
        rating: 950,
        pool_key: "p/pool-b",
        pool_title: "Forks",
        explanation: "",
        skills: [],
      },
    ],
    today: {
      date: "2026-12-22",
      position: {
        seed: 30,
        id: "b1",
        fen: "",
        moves: [],
        rating: 950,
        pool_key: "p/pool-b",
        pool_title: "Forks",
        explanation: "",
        skills: [],
      },
      done: false,
      seen_before: false,
    },
    evaluations: {},
  };

  it("interleaves pools and skips positions already seen in the run", () => {
    const first = nextMixPosition(mix, [], 1000, new Set(), null);
    expect(first?.seed).toBe(10);
    // Target is 900; a2 (910) is closer than b1 (950), but b1 is a different pool.
    const second = nextMixPosition(mix, [], 1000, new Set([10]), "p/pool-a");
    expect(second?.seed).toBe(30);
  });

  it("detects today's position as done from local attempts", () => {
    expect(isTodayDone(mix, [], 5000, 5000)).toBe(false);
    const attempts: Attempt[] = [
      { id: "t1", item: "p/mix", answered_at: 6000, duration_ms: 500, rating: "good", seed: 30 },
    ];
    expect(isTodayDone(mix, attempts, 5000, 5000)).toBe(true);
  });
  it("doesn't take an earlier day's position being done as today's", () => {
    const today = mix.today && { ...mix.today, done: true };
    expect(isTodayDone({ ...mix, today }, [], 5000, 5000)).toBe(true);
    expect(isTodayDone({ ...mix, today }, [], 5000, 1000)).toBe(false);
  });
});
