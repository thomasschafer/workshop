import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { evaluateLineMove, judgeMoveFromEvaluations, positionKey, verdict } from "./judge";
import type { EvaluationsMap, Score, Verdict } from "./types";

interface VerdictCase {
  best: Score;
  played: Score;
  verdict: Verdict;
}

const CASES: VerdictCase[] = JSON.parse(
  readFileSync(
    resolve(import.meta.dirname, "../../..", "crates/chess/tests/verdicts.json"),
    "utf8",
  ),
);

describe("verdict", () => {
  it("matches every shared case in crates/chess/tests/verdicts.json", () => {
    expect(CASES.length).toBeGreaterThan(0);
    for (const c of CASES) {
      expect(verdict(c.best, c.played), JSON.stringify(c)).toBe(c.verdict);
    }
  });
});

describe("positionKey", () => {
  it("strips move counters and keeps castling rights", () => {
    const key = positionKey("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
    expect(key).toBe("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -");
  });

  it("drops pseudo en passant target when no legal en passant capture exists", () => {
    // After 1. e4, Black has no pawn on d4 or f4, so e3 is not a legal en passant capture.
    const chess = new Chess();
    chess.move("e4");
    expect(positionKey(chess)).toBe("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -");
    // Even if passed an explicit e3 ep square in FEN, it normalises to `-`.
    expect(positionKey("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1")).toBe(
      "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -",
    );
  });

  it("keeps en passant target when a legal en passant capture exists", () => {
    // 1. e4 a6 2. e5 d5 -> White pawn on e5 can legally capture dxe6/exd6 en passant.
    const chess = new Chess();
    chess.move("e4");
    chess.move("a6");
    chess.move("e5");
    chess.move("d5");
    expect(positionKey(chess)).toBe("rnbqkbnr/1pp1pppp/p7/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6");
  });

  it("drops en passant target when the capturing pawn is horizontally pinned to its king", () => {
    // White king a5, white pawn e5, black pawn d5 (just pushed), black rook h5: exd6 exposes king!
    const fen = "4k3/8/8/K2pP2r/8/8/8/8 w - d6 0 1";
    expect(positionKey(fen)).toBe("4k3/8/8/K2pP2r/8/8/8/8 w - -");
  });

  it("preserves partial castling rights after king or rook moves", () => {
    const chess = new Chess("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
    chess.move("Ra2");
    // Queenside castling lost for White, kingside and Black's both remain.
    expect(positionKey(chess)).toBe("r3k2r/8/8/8/8/8/R7/4K2R b Kkq -");
  });
});

describe("evaluateLineMove", () => {
  const fen = "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1";
  const key = positionKey(fen);
  const evaluations: EvaluationsMap = {
    [key]: {
      e1e8: { score: { mate: 1 } },
      e1e7: { score: { mate: 3 } }, // slower mate -> verdict Good
      e1e2: { score: { cp: 0 }, line: ["g8f8", "e2e8"] }, // blunder
    },
  };

  it("judges best, slower mate retry-sound, and blunder with punishing line", () => {
    const j = judgeMoveFromEvaluations(evaluations, fen, "e1e8");
    expect(j?.verdict).toBe("best");

    const right = evaluateLineMove({
      evaluations,
      positionFen: fen,
      playedUci: "e1e8",
      mainlineUci: "e1e8",
      acceptedUcis: [],
      goal: "best",
    });
    expect(right.kind).toBe("right");

    const slowerMate = evaluateLineMove({
      evaluations,
      positionFen: fen,
      playedUci: "e1e7",
      mainlineUci: "e1e8",
      acceptedUcis: [],
      goal: "best",
    });
    expect(slowerMate.kind).toBe("retry-sound");
    expect(slowerMate.message).toContain("good move");

    const bad = evaluateLineMove({
      evaluations,
      positionFen: fen,
      playedUci: "e1e2",
      mainlineUci: "e1e8",
      acceptedUcis: [],
      goal: "best",
    });
    expect(bad.kind).toBe("wrong");
    if (bad.kind === "wrong") {
      expect(bad.punishingLine).toEqual(["g8f8", "e2e8"]);
    }
  });

  it("treats non-accepted sound moves as retry-sound under idea goal", () => {
    const otherBest = evaluateLineMove({
      evaluations,
      positionFen: fen,
      playedUci: "e1e8",
      mainlineUci: "e1e7",
      acceptedUcis: [],
      goal: "idea",
    });
    expect(otherBest.kind).toBe("retry-sound");
    expect(otherBest.message).toContain("idea");
  });
});
