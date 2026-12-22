import { describe, expect, it } from "vitest";
import { evaluatePlayOutcome, type PlayedMoveRecord, resumable } from "./playLogic";

const goodMove: PlayedMoveRecord = {
  fenBefore: "start",
  uci: "e2e4",
  san: "e4",
  judgement: {
    played_uci: "e2e4",
    played_san: "e4",
    best_uci: "e2e4",
    best_san: "e4",
    best_score: { cp: 20 },
    played_score: { cp: 20 },
    verdict: "best",
  },
};

const blunderMove: PlayedMoveRecord = {
  fenBefore: "start",
  uci: "f2f3",
  san: "f3",
  judgement: {
    played_uci: "f2f3",
    played_san: "f3",
    best_uci: "e2e4",
    best_san: "e4",
    best_score: { cp: 20 },
    played_score: { cp: -300 },
    verdict: "blunder",
  },
};

describe("evaluatePlayOutcome", () => {
  it("requires checkmate for win and rates hard when a take-back or hint was used", () => {
    const wonClean = evaluatePlayOutcome({
      aim: "win",
      side: "white",
      maxMoves: 10,
      state: { status: "over", winner: "white", reason: "checkmate" },
      resigned: false,
      learnerMoves: [goodMove],
      takebacksUsed: 0,
      hintUsed: false,
    });
    expect(wonClean.finished).toBe(true);
    expect(wonClean.met).toBe(true);
    expect(wonClean.rating).toBe("good");

    const wonWithTakeback = evaluatePlayOutcome({
      aim: "win",
      side: "white",
      maxMoves: 10,
      state: { status: "over", winner: "white", reason: "checkmate" },
      resigned: false,
      learnerMoves: [goodMove],
      takebacksUsed: 1,
      hintUsed: false,
    });
    expect(wonWithTakeback.met).toBe(true);
    expect(wonWithTakeback.rating).toBe("hard");

    const ranOut = evaluatePlayOutcome({
      aim: "win",
      side: "white",
      maxMoves: 2,
      state: { status: "ongoing" },
      resigned: false,
      learnerMoves: [goodMove, goodMove],
      takebacksUsed: 0,
      hintUsed: false,
    });
    expect(ranOut.finished).toBe(true);
    expect(ranOut.met).toBe(false);
    expect(ranOut.rating).toBe("again");
  });

  it("meets draw on stalemate or lasting all moves", () => {
    const lasted = evaluatePlayOutcome({
      aim: "draw",
      side: "black",
      maxMoves: 2,
      state: { status: "ongoing" },
      resigned: false,
      learnerMoves: [goodMove, goodMove],
      takebacksUsed: 0,
      hintUsed: true,
    });
    expect(lasted.finished).toBe(true);
    expect(lasted.met).toBe(true);
    expect(lasted.rating).toBe("hard");
  });

  it("fails sound aim if any mistake or blunder remains", () => {
    const soundBad = evaluatePlayOutcome({
      aim: "sound",
      side: "white",
      maxMoves: 2,
      state: { status: "ongoing" },
      resigned: false,
      learnerMoves: [goodMove, blunderMove],
      takebacksUsed: 0,
      hintUsed: false,
    });
    expect(soundBad.finished).toBe(true);
    expect(soundBad.met).toBe(false);
    expect(soundBad.rating).toBe("again");
  });
});

describe("resumable", () => {
  const white = "4k3/8/8/8/8/8/8/R3K3 w - - 0 1";
  const move = (uci: string): PlayedMoveRecord => ({ ...goodMove, uci });

  it("drops a move the engine never answered, judged or not", () => {
    const waiting = { moves: ["a1a7", "e8d8", "e1e2"], learnerMoves: [move("a1a7")] };
    expect(resumable(waiting, white, "white")).toEqual({
      moves: ["a1a7", "e8d8"],
      learnerMoves: [move("a1a7")],
    });
    const judged = { ...waiting, learnerMoves: [move("a1a7"), move("e1e2")] };
    expect(resumable(judged, white, "white").learnerMoves).toEqual([move("a1a7")]);
  });

  it("leaves a game alone when it's the learner's turn", () => {
    const game = { moves: ["a1a7", "e8d8"], learnerMoves: [move("a1a7")] };
    expect(resumable(game, white, "white")).toBe(game);
  });

  it("knows whose turn it is when the engine starts", () => {
    const game = { moves: ["a1a7", "e8d8"], learnerMoves: [move("e8d8")] };
    expect(resumable(game, white, "black")).toEqual({ moves: ["a1a7"], learnerMoves: [] });
    const opening = { moves: [], learnerMoves: [] };
    expect(resumable(opening, white, "black")).toBe(opening);
  });
});
