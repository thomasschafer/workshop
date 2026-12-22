// Lesson move check: works as a line one move long (in a lesson segment or in "I know this").

import { Chess } from "chess.js";
import { useMemo } from "preact/hooks";
import { Markdown } from "../learning/practice";
import type { DeckLessonCheck } from "../learning/types";
import { Board } from "./Board";
import { ChessLinePlayer } from "./ChessLinePlayer";
import type { Side } from "./types";

type MoveCheck = Extract<DeckLessonCheck, { play: string[] }>;

export function ChessMoveCheck({
  check,
  answered,
  explain = true,
  onComplete,
}: {
  check: MoveCheck;
  /** Already answered (saved in lesson progress or "I know this"): "right" or "wrong". */
  answered: "right" | "wrong" | undefined;
  /** Show full explanation after answering (true in lesson, false in "I know this"). */
  explain?: boolean;
  onComplete: (outcome: "right" | "wrong") => void;
}) {
  const side = useMemo<Side>(() => {
    try {
      const chess = new Chess(check.position_fen);
      return chess.turn() === "w" ? "white" : "black";
    } catch {
      return "white";
    }
  }, [check.position_fen]);

  if (answered !== undefined) {
    const right = answered === "right";
    return (
      <div class="chess-item">
        <Board fen={check.position_fen} orientation={side} interactive={false} compact={true} />
        {explain ? (
          <section class={`learn-answer ${right ? "right" : "wrong"}`} aria-label="Explanation">
            <p class="learn-verdict">
              {right ? "✓ Right" : `✗ Best move: ${check.play.join(" / ")}`}
            </p>
            <Markdown text={check.explanation} class="muted" />
          </section>
        ) : (
          <p class={`learn-verdict lesson-know-verdict ${right ? "right" : "wrong"}`} role="status">
            {right ? "✓ Right" : "✗ Not right"}
          </p>
        )}
      </div>
    );
  }

  const primary = check.play_uci[0] ?? "";
  const accepted = check.play_uci.slice(1);

  return (
    <ChessLinePlayer
      fen={check.fen}
      setupUci={check.setup_uci}
      movesUci={[primary]}
      acceptUci={[accepted]}
      goal={check.goal}
      side={side}
      evaluations={check.evaluations}
      singleChance={!explain}
      allowHelp={explain}
      allowReview={false}
      onComplete={(result) => {
        onComplete(result.solvedFirstTry ? "right" : "wrong");
      }}
      renderDone={(result) =>
        explain ? (
          <section
            class={`learn-answer ${result.solvedFirstTry ? "right" : "wrong"}`}
            aria-label="Explanation"
          >
            <p class="learn-verdict">
              {result.solvedFirstTry ? "✓ Right" : `✗ Solution: ${check.play.join(" / ")}`}
            </p>
            <Markdown text={check.explanation} class="muted" />
          </section>
        ) : (
          <p
            class={`learn-verdict lesson-know-verdict ${result.solvedFirstTry ? "right" : "wrong"}`}
            role="status"
          >
            {result.solvedFirstTry ? "✓ Right" : "✗ Not right"}
          </p>
        )
      }
    />
  );
}
