// Rules and persistence for "Play it out" (`kind = "chess-play"`) games against the engine.

import type { Rating } from "../learning/types";
import type { GameState, MoveJudgement, PlayAim, Side } from "./types";

export const MAX_TAKEBACKS = 3;

export interface PlayedMoveRecord {
  /** Position FEN before the learner's move. */
  fenBefore: string;
  uci: string;
  san: string;
  judgement: MoveJudgement | null;
}

export interface PlayOutcome {
  finished: boolean;
  met: boolean;
  rating: Rating;
  summary: string;
}

/**
 * Evaluates whether a `chess-play` game is over, whether the aim was met, and its rating:
 * - `win`: needs checkmate by the learner within `maxMoves` learner moves.
 * - `draw`: needs a draw (or winning checkmate) or lasting all `maxMoves` learner moves.
 * - `sound`: no Mistake or Blunder over the learner's moves (reaching `maxMoves` or ending without
 *   losing).
 * Rated `good` when met, `hard` when met with a take-back or hint, `again` when not.
 */
export function evaluatePlayOutcome(params: {
  aim: PlayAim;
  side: Side;
  maxMoves: number;
  state: GameState;
  resigned: boolean;
  learnerMoves: readonly PlayedMoveRecord[];
  takebacksUsed: number;
  hintUsed: boolean;
}): PlayOutcome {
  const { aim, side, maxMoves, state, resigned, learnerMoves, takebacksUsed, hintUsed } = params;
  const helped = takebacksUsed > 0 || hintUsed;
  const ratingFor = (met: boolean): Rating => (met ? (helped ? "hard" : "good") : "again");

  if (resigned) {
    return {
      finished: true,
      met: false,
      rating: "again",
      summary: "You resigned before reaching the aim.",
    };
  }

  const moveLimitReached = learnerMoves.length >= maxMoves;
  const badMoves = learnerMoves.filter(
    (m) => m.judgement?.verdict === "mistake" || m.judgement?.verdict === "blunder",
  );

  if (state.status === "over") {
    if (state.winner === side && state.reason === "checkmate") {
      if (aim === "sound" && badMoves.length > 0) {
        return {
          finished: true,
          met: false,
          rating: "again",
          summary: `Checkmate, though ${badMoves.length === 1 ? "one move was" : `${badMoves.length} moves were`} a mistake or blunder.`,
        };
      }
      return {
        finished: true,
        met: true,
        rating: ratingFor(true),
        summary: "Checkmate — aim met.",
      };
    }

    if (state.winner === null) {
      const reasonLabel =
        state.reason === "stalemate"
          ? "stalemate"
          : state.reason === "repetition"
            ? "repetition"
            : state.reason === "insufficient-material"
              ? "insufficient material"
              : "the fifty-move rule";
      if (aim === "win") {
        return {
          finished: true,
          met: false,
          rating: "again",
          summary: `Drawn by ${reasonLabel}, so the win wasn't achieved.`,
        };
      }
      if (aim === "sound" && badMoves.length > 0) {
        return {
          finished: true,
          met: false,
          rating: "again",
          summary: `Drawn by ${reasonLabel}, with ${badMoves.length} mistake${badMoves.length === 1 ? "" : "s"} or blunder${badMoves.length === 1 ? "" : "s"}.`,
        };
      }
      return {
        finished: true,
        met: true,
        rating: ratingFor(true),
        summary: `Drawn by ${reasonLabel} — aim met.`,
      };
    }

    return {
      finished: true,
      met: false,
      rating: "again",
      summary: "Checkmated — aim not met.",
    };
  }

  if (moveLimitReached) {
    if (aim === "win") {
      return {
        finished: true,
        met: false,
        rating: "again",
        summary: `Ran out of moves (${maxMoves}) without delivering checkmate.`,
      };
    }
    if (aim === "draw") {
      return {
        finished: true,
        met: true,
        rating: ratingFor(true),
        summary: `Held the position for all ${maxMoves} moves — aim met.`,
      };
    }
    const met = badMoves.length === 0;
    return {
      finished: true,
      met,
      rating: ratingFor(met),
      summary: met
        ? `Played ${maxMoves} sound moves without a mistake or blunder — aim met.`
        : `Finished ${maxMoves} moves, with ${badMoves.length} mistake${badMoves.length === 1 ? "" : "s"} or blunder${badMoves.length === 1 ? "" : "s"}.`,
    };
  }

  return { finished: false, met: false, rating: "again", summary: "" };
}

export function aimLabel(aim: PlayAim, moves: number): string {
  switch (aim) {
    case "win":
      return `Win by checkmate within ${moves} moves`;
    case "draw":
      return `Hold a draw (or last ${moves} moves)`;
    case "sound":
      return `Play ${moves} sound moves without a mistake or blunder`;
  }
}

export function strengthLabel(strength: number | "full"): string {
  return strength === "full" ? "Full strength" : `Elo ${strength}`;
}

/**
 * A game kept on the device, ready to carry on: if the app was closed after the learner's move but
 * before the engine's reply was kept, that move is dropped, so it's their turn to play it again
 * rather than the engine's for ever.
 */
export function resumable<T extends { moves: string[]; learnerMoves: PlayedMoveRecord[] }>(
  game: T,
  fen: string,
  side: Side,
): T {
  const starts: Side = fen.split(" ")[1] === "b" ? "black" : "white";
  const learnerStarts = starts === side;
  const learnersTurn = game.moves.length % 2 === (learnerStarts ? 0 : 1);
  if (learnersTurn || game.moves.length === 0) return game;
  const moves = game.moves.slice(0, -1);
  const played = learnerStarts ? moves.length / 2 : (moves.length - 1) / 2;
  return { ...game, moves, learnerMoves: game.learnerMoves.slice(0, played) };
}
