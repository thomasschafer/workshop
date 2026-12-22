// Renders a fenced ```chess block as a compact board with optional move stepping and caption.

import { Chess } from "chess.js";
import { useMemo, useState } from "preact/hooks";
import { Board } from "./Board";
import { parseChessBlock } from "./block";
import type { Side } from "./types";

interface StepSnapshot {
  fen: string;
  lastMove: { from: string; to: string } | null;
  san: string | null;
}

export function ChessDiagram({ body }: { body: string }) {
  const parsed = useMemo(() => {
    const spec = parseChessBlock(body);
    if (!spec) return null;
    let chess: Chess;
    try {
      chess = new Chess(spec.fen);
    } catch {
      return null;
    }
    const orientation: Side = spec.view ?? (chess.turn() === "w" ? "white" : "black");
    const steps: StepSnapshot[] = [{ fen: chess.fen(), lastMove: null, san: null }];
    for (const san of spec.moves) {
      try {
        const mv = chess.move(san);
        if (!mv) break;
        steps.push({
          fen: chess.fen(),
          lastMove: { from: mv.from, to: mv.to },
          san: mv.san,
        });
      } catch {
        break;
      }
    }
    return { spec, orientation, steps };
  }, [body]);

  const [stepIndex, setStepIndex] = useState(0);

  if (!parsed) {
    return (
      <pre>
        <code>{body}</code>
      </pre>
    );
  }

  const current = parsed.steps[Math.min(stepIndex, parsed.steps.length - 1)] ?? parsed.steps[0];
  if (!current) return null;
  const hasMoves = parsed.steps.length > 1;
  const maxStep = parsed.steps.length - 1;

  return (
    <figure class="chess-diagram" aria-label={parsed.spec.caption ?? "Chess position"}>
      <Board
        fen={current.fen}
        orientation={parsed.orientation}
        interactive={false}
        lastMove={current.lastMove}
        arrows={stepIndex === 0 ? parsed.spec.arrows : []}
        markedSquares={stepIndex === 0 ? parsed.spec.squares : []}
        showFlip={true}
        compact={true}
        label={parsed.spec.caption ?? "Chess diagram"}
      />
      {hasMoves ? (
        <nav class="chess-stepper" aria-label="Move navigation">
          <button
            type="button"
            class="pill"
            disabled={stepIndex === 0}
            onClick={() => setStepIndex(0)}
          >
            Start
          </button>
          <button
            type="button"
            class="pill"
            disabled={stepIndex === 0}
            onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
          >
            Back
          </button>
          <span class="chess-move-counter muted">
            {stepIndex === 0 ? `0 / ${maxStep}` : `${stepIndex} / ${maxStep} (${current.san})`}
          </span>
          <button
            type="button"
            class="pill"
            disabled={stepIndex >= maxStep}
            onClick={() => setStepIndex((i) => Math.min(maxStep, i + 1))}
          >
            Forward
          </button>
        </nav>
      ) : null}
      {parsed.spec.caption ? (
        <figcaption class="chess-diagram-caption muted">{parsed.spec.caption}</figcaption>
      ) : null}
    </figure>
  );
}
