// Move verdicts, position keys, and goal evaluation matching crates/chess/src/score.rs and
// crates/chess/src/position.rs. Tested against crates/chess/tests/verdicts.json.

import { Chess, type Move as ChessJsMove, type Square } from "chess.js";
import type { ChessGoal, EvaluationsMap, MoveEval, PositionEval, Score, Verdict } from "./types";

const WIN_CHANCE_K = 0.003_682_08;
const EASY_WIN_CP = 300;

/**
 * Position key matching `Position::key` in `crates/chess/src/position.rs`: the first four FEN
 * fields, with the en passant target square normalised to `-` when no legal en passant capture
 * exists.
 */
export function positionKey(position: string | Chess): string {
  const chess = typeof position === "string" ? new Chess(position) : position;
  const parts = chess.fen().split(" ");
  const pieces = parts[0] ?? "";
  const side = parts[1] ?? "w";
  const castling = parts[2] ?? "-";
  const ep = parts[3] ?? "-";
  let normEp = "-";
  if (ep !== "-") {
    const legal = chess.moves({ verbose: true });
    if (legal.some((m) => m.isEnPassant())) {
      normEp = ep;
    }
  }
  return `${pieces} ${side} ${castling} ${normEp}`;
}

/** Expected win chance from 0 to 1 for the side to move, matching `workshop_chess::win_chance`. */
export function winChance(score: Score): number {
  if ("cp" in score) {
    return 1 / (1 + Math.exp(-WIN_CHANCE_K * score.cp));
  }
  return score.mate > 0 ? 1 : 0;
}

function scoreRankKey(score: Score): [number, number] {
  if ("mate" in score) {
    if (score.mate > 0) return [1, -score.mate];
    if (score.mate < 0) return [-1, -score.mate];
    return [-2, 0];
  }
  return [0, score.cp];
}

export function compareScores(a: Score, b: Score): number {
  const [ak0, ak1] = scoreRankKey(a);
  const [bk0, bk1] = scoreRankKey(b);
  if (ak0 !== bk0) return ak0 - bk0;
  return ak1 - bk1;
}

function fromLoss(loss: number): Verdict {
  if (loss < 0.02) return "best";
  if (loss < 0.05) return "good";
  if (loss < 0.1) return "inaccuracy";
  if (loss < 0.2) return "mistake";
  return "blunder";
}

/**
 * Classifies `played` against `best`, both from the side to move's perspective.
 * Exact port of `workshop_chess::verdict`.
 */
export function verdict(best: Score, played: Score): Verdict {
  if ("mate" in best && best.mate > 0) {
    if ("mate" in played && played.mate > 0) {
      return played.mate <= best.mate ? "best" : "good";
    }
    if ("cp" in played) {
      const raw = fromLoss(1 - winChance(played));
      if (raw === "best") return "good";
      if (raw === "blunder" && played.cp >= EASY_WIN_CP) return "mistake";
      return raw;
    }
    return "blunder";
  }

  const loss = Math.max(0, winChance(best) - winChance(played));
  return fromLoss(loss);
}

/** Formats a score from the side to move's perspective, e.g. `+1.45` or `#+2`. */
export function formatScore(score: Score): string {
  if ("cp" in score) {
    const val = (score.cp / 100).toFixed(2);
    return score.cp >= 0 ? `+${val}` : val;
  }
  return score.mate > 0 ? `#+${score.mate}` : `#${score.mate}`;
}

export function bestEvalOf(posEval: PositionEval): { uci: string; eval: MoveEval } | null {
  let best: { uci: string; eval: MoveEval } | null = null;
  for (const [uci, ev] of Object.entries(posEval)) {
    if (!best || compareScores(ev.score, best.eval.score) > 0) {
      best = { uci, eval: ev };
    }
  }
  return best;
}

export interface MoveJudgeResult {
  verdict: Verdict;
  bestUci: string;
  bestScore: Score;
  playedScore: Score;
  punishingLine: string[];
}

/** Looks up `moveUci` in `evaluations` for `position` and computes its verdict and punishing line. */
export function judgeMoveFromEvaluations(
  evaluations: EvaluationsMap,
  position: string | Chess,
  moveUci: string,
): MoveJudgeResult | null {
  const key = positionKey(position);
  const posEval = evaluations[key];
  if (!posEval) return null;
  const best = bestEvalOf(posEval);
  const played = posEval[moveUci];
  if (!best || !played) return null;
  return {
    verdict: verdict(best.eval.score, played.score),
    bestUci: best.uci,
    bestScore: best.eval.score,
    playedScore: played.score,
    punishingLine: played.line ?? [],
  };
}

/** Human-readable explanation of how bad a move was (never just the verdict's label). */
export function describeBadMove(v: Verdict, bestScore: Score, playedScore: Score): string {
  const missedMate = "mate" in bestScore && bestScore.mate > 0;
  const walkedIntoMate = "mate" in playedScore && playedScore.mate < 0;
  if (walkedIntoMate) {
    return "That walks into a forced checkmate.";
  }
  if (missedMate) {
    if (v === "blunder") return "That throws away a forced checkmate and loses the advantage.";
    if (v === "mistake")
      return "That misses a forced checkmate and gives up most of the advantage.";
    return "That misses a forced checkmate — there's a forcing win.";
  }
  switch (v) {
    case "inaccuracy":
      return "That slips a little — there's a stronger move here.";
    case "mistake":
      return "That's a serious slip that gives away the advantage.";
    case "blunder":
      return "That drops the position badly.";
    case "good":
      return "That's a good move, but there's a better one.";
    case "best":
      return "That's the best move.";
  }
}

export type LineMoveOutcome =
  | {
      kind: "right";
      /** Whether this matched the mainline move (so the opponent's scripted reply can follow). */
      onMainline: boolean;
      verdict: Verdict;
      message: string;
    }
  | {
      kind: "retry-sound";
      verdict: Verdict;
      message: string;
    }
  | {
      kind: "wrong";
      verdict: Verdict;
      message: string;
      punishingLine: string[];
    };

/**
 * Evaluates a learner's move against a line item's (or lesson move check's) goal and evaluations:
 * - Right for the goal:
 *   - `best`: verdict is `best`
 *   - `idea`: move is the mainline move or in `acceptedUcis`
 *   - `sound`: verdict is `best` or `good`
 * - Sound but not what's asked (taken back, no penalty):
 *   - `best`: verdict is `good` (including a slower mate)
 *   - `idea`: verdict is `best` or `good`, not in `acceptedUcis`
 * - Otherwise: wrong (penalty `"again"`, play punishing line if available).
 */
export function evaluateLineMove(params: {
  evaluations: EvaluationsMap;
  positionFen: string;
  playedUci: string;
  mainlineUci: string;
  acceptedUcis: readonly string[];
  goal: ChessGoal;
}): LineMoveOutcome {
  const { evaluations, positionFen, playedUci, mainlineUci, acceptedUcis, goal } = params;
  const judged = judgeMoveFromEvaluations(evaluations, positionFen, playedUci);
  const isAccepted = playedUci === mainlineUci || acceptedUcis.includes(playedUci);
  const onMainline = playedUci === mainlineUci;

  if (!judged) {
    // Fallback when evaluations aren't available for this position: match accepted moves directly.
    if (isAccepted) {
      return { kind: "right", onMainline, verdict: "best", message: "Right move." };
    }
    return {
      kind: "wrong",
      verdict: "mistake",
      message: "That isn't the move here.",
      punishingLine: [],
    };
  }

  if (goal === "best") {
    if (judged.verdict === "best") {
      return {
        kind: "right",
        onMainline,
        verdict: "best",
        message: onMainline ? "Right." : "Equally best.",
      };
    }
    if (judged.verdict === "good") {
      return {
        kind: "retry-sound",
        verdict: "good",
        message: "That's a good move, but there's a better one.",
      };
    }
    return {
      kind: "wrong",
      verdict: judged.verdict,
      message: describeBadMove(judged.verdict, judged.bestScore, judged.playedScore),
      punishingLine: judged.punishingLine,
    };
  }

  if (goal === "idea") {
    if (isAccepted) {
      return {
        kind: "right",
        onMainline,
        verdict: judged.verdict,
        message: "Right.",
      };
    }
    if (judged.verdict === "best" || judged.verdict === "good") {
      return {
        kind: "retry-sound",
        verdict: judged.verdict,
        message: "Sound, but it isn't the idea here.",
      };
    }
    return {
      kind: "wrong",
      verdict: judged.verdict,
      message: describeBadMove(judged.verdict, judged.bestScore, judged.playedScore),
      punishingLine: judged.punishingLine,
    };
  }

  // goal === "sound"
  if (judged.verdict === "best" || judged.verdict === "good") {
    return {
      kind: "right",
      onMainline,
      verdict: judged.verdict,
      message: judged.verdict === "best" ? "Best move." : "Sound move.",
    };
  }
  return {
    kind: "wrong",
    verdict: judged.verdict,
    message: describeBadMove(judged.verdict, judged.bestScore, judged.playedScore),
    punishingLine: judged.punishingLine,
  };
}

/** Applies a UCI move (e.g. `e2e4`, `e7e8q`) to a `Chess` instance, returning the move or null. */
export function playUci(chess: Chess, uci: string): ChessJsMove | null {
  if (uci.length < 4 || uci.length > 5) return null;
  const from = uci.slice(0, 2) as Square;
  const to = uci.slice(2, 4) as Square;
  const promotion = uci.length === 5 ? (uci[4] as "q" | "r" | "b" | "n") : undefined;
  try {
    return chess.move(promotion ? { from, to, promotion } : { from, to });
  } catch {
    return null;
  }
}

export function moveToUci(move: { from: string; to: string; promotion?: string }): string {
  return `${move.from}${move.to}${move.promotion ?? ""}`;
}

/** Converts a UCI move sequence starting from `fen` to SAN strings. */
export function uciLineToSan(fen: string, uciMoves: readonly string[]): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const uci of uciMoves) {
    const mv = playUci(chess, uci);
    if (!mv) break;
    out.push(mv.san);
  }
  return out;
}
