// Chess practice items (`kind = "chess"`): lines, multiple-choice questions, and rated pools.

import { Chess } from "chess.js";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Markdown } from "../learning/practice";
import { learning } from "../learning/sync";
import type { DeckItem, Rating } from "../learning/types";
import { Board } from "./Board";
import { ChessLinePlayer, type LineResult } from "./ChessLinePlayer";
import { playUci } from "./judge";
import { nextPoolPosition } from "./pool";
import type { Side, Strength } from "./types";

type ChessDeckItem = Extract<DeckItem, { kind: "chess" }>;
type Choice = "got-it" | "retire";

const PLAY_ON_STRENGTH_KEY = "workshop:chess:play-on-strength";

function loadPlayOnStrength(): Strength {
  try {
    const raw = localStorage.getItem(PLAY_ON_STRENGTH_KEY);
    if (raw === "full") return "full";
    const num = Number(raw);
    if (Number.isInteger(num) && num >= 600 && num <= 3190) return num;
  } catch {
    // Ignore storage failures.
  }
  return 1200;
}

function savePlayOnStrength(strength: Strength): void {
  try {
    localStorage.setItem(PLAY_ON_STRENGTH_KEY, String(strength));
  } catch {
    // Ignore storage failures.
  }
}

export interface ChessItemViewProps {
  item: ChessDeckItem;
  canRevisit: boolean;
  onRecord: (rating: Rating, extra?: { response?: string; seed?: number }) => void;
  onAnswerFixed: (response: string | null, right: boolean) => void;
  onChoose: (choice: Choice) => void;
  onNext: (right: boolean | null) => void;
  onTeachMe?: ((extra?: { seed?: number }) => void) | undefined;
  onRequestLesson?: ((extra?: { seed?: number }) => void) | undefined;
  onRevisit?: (() => void) | undefined;
  onFlag: (note: string) => void;
  onPlayOn?: (fen: string, side: Side, strength: Strength) => void;
}

export function ChessItemView({
  item,
  canRevisit,
  onRecord,
  onAnswerFixed,
  onChoose,
  onNext,
  onTeachMe,
  onRequestLesson,
  onRevisit,
  onFlag,
  onPlayOn,
}: ChessItemViewProps) {
  if (item.shape === "choice") {
    return (
      <ChessChoiceView
        item={item}
        canRevisit={canRevisit}
        onAnswerFixed={onAnswerFixed}
        onChoose={onChoose}
        onNext={onNext}
        onTeachMe={onTeachMe ? () => onTeachMe() : undefined}
        onRequestLesson={onRequestLesson ? () => onRequestLesson() : undefined}
        onRevisit={onRevisit}
        onFlag={onFlag}
      />
    );
  }

  return (
    <ChessPlayableView
      item={item}
      canRevisit={canRevisit}
      onRecord={onRecord}
      onNext={onNext}
      onTeachMe={onTeachMe}
      onRequestLesson={onRequestLesson}
      onRevisit={onRevisit}
      onFlag={onFlag}
      onPlayOn={onPlayOn}
    />
  );
}

function FlagControl({ onFlag }: { onFlag: (note: string) => void }) {
  const [flagging, setFlagging] = useState(false);
  const [note, setNote] = useState("");
  if (!flagging) {
    return (
      <button type="button" class="learn-link" onClick={() => setFlagging(true)}>
        This is wrong
      </button>
    );
  }
  return (
    <form
      class="learn-flag"
      onSubmit={(e) => {
        e.preventDefault();
        onFlag(note.trim());
      }}
    >
      <label>
        What's wrong? (optional)
        <input type="text" value={note} onInput={(e) => setNote(e.currentTarget.value)} />
      </label>
      <span class="learn-actions">
        <button type="button" class="pill" onClick={() => setFlagging(false)}>
          Cancel
        </button>
        <button type="submit" class="pill primary">
          Flag it
        </button>
      </span>
    </form>
  );
}

function ChessPlayableView({
  item,
  canRevisit,
  onRecord,
  onNext,
  onTeachMe,
  onRequestLesson,
  onRevisit,
  onFlag,
  onPlayOn,
}: {
  item: Extract<ChessDeckItem, { shape: "line" | "pool" }>;
  canRevisit: boolean;
  onRecord: (rating: Rating, extra?: { response?: string; seed?: number }) => void;
  onNext: (right: boolean | null) => void;
  onTeachMe?: ((extra?: { seed?: number }) => void) | undefined;
  onRequestLesson?: ((extra?: { seed?: number }) => void) | undefined;
  onRevisit?: (() => void) | undefined;
  onFlag: (note: string) => void;
  onPlayOn?: ((fen: string, side: Side, strength: Strength) => void) | undefined;
}) {
  // Freeze the drawn pool position on mount so syncing mid-puzzle doesn't swap it out.
  // A sync can replace the deck part-way, with evaluations for other positions than these.
  const [evaluations] = useState(item.evaluations);
  const [drawnPool] = useState(() =>
    item.shape === "pool" ? nextPoolPosition(item.positions, learning().attempts, item.key) : null,
  );
  const [requestedLesson, setRequestedLesson] = useState(false);
  const [playOnStrength, setPlayOnStrength] = useState<Strength>(loadPlayOnStrength);
  const recordedRef = useRef(false);
  const nextBtnRef = useRef<HTMLButtonElement>(null);

  const lineConfig = useMemo(() => {
    if (item.shape === "line") {
      return {
        fen: item.fen,
        setupUci: item.setup_uci,
        movesUci: item.moves_uci,
        acceptUci: item.accept_uci,
        goal: item.goal,
        side: item.side,
        seed: undefined as number | undefined,
      };
    }
    if (!drawnPool) {
      throw new Error(`${item.key} has no drawn pool position`);
    }
    const pos = drawnPool;
    const chess = new Chess(pos.fen);
    const setupUci = pos.moves[0] ?? null;
    if (setupUci) playUci(chess, setupUci);
    const side: Side = chess.turn() === "w" ? "white" : "black";
    return {
      fen: pos.fen,
      setupUci,
      movesUci: pos.moves.slice(1),
      acceptUci: [] as string[][],
      goal: "best" as const,
      side,
      seed: pos.seed,
    };
  }, [item, drawnPool]);

  const handleComplete = (result: LineResult) => {
    if (recordedRef.current) return;
    recordedRef.current = true;
    onRecord(result.rating, lineConfig.seed !== undefined ? { seed: lineConfig.seed } : {});
  };

  const triggerTeachMe = () => {
    if (recordedRef.current) return;
    const extra = lineConfig.seed !== undefined ? { seed: lineConfig.seed } : {};
    if (onTeachMe) {
      recordedRef.current = true;
      onTeachMe(extra);
    } else if (onRequestLesson) {
      recordedRef.current = true;
      onRequestLesson(extra);
      setRequestedLesson(true);
    }
  };

  return (
    <>
      <Markdown text={item.prompt} class="learn-prompt" />
      {requestedLesson ? (
        <section class="learn-answer wrong" aria-label="Answer">
          <p class="learn-verdict">Lesson requested</p>
          <Markdown text={item.explanation} class="muted" />
          <p class="muted" role="status">
            Lesson requested for the author's next run.
          </p>
          <button type="button" class="pill primary wide" onClick={() => onNext(false)}>
            Next
          </button>
        </section>
      ) : (
        <ChessLinePlayer
          fen={lineConfig.fen}
          setupUci={lineConfig.setupUci}
          movesUci={lineConfig.movesUci}
          acceptUci={lineConfig.acceptUci}
          goal={lineConfig.goal}
          side={lineConfig.side}
          evaluations={evaluations}
          hintText={item.hint}
          onComplete={handleComplete}
          activeFooter={
            <span class="learn-links">
              {onTeachMe || onRequestLesson ? (
                <button type="button" class="learn-link" onClick={triggerTeachMe}>
                  Teach me
                </button>
              ) : null}
              <FlagControl onFlag={onFlag} />
            </span>
          }
          renderDone={(result) => {
            const right = result.rating !== "again";
            const heading = result.gaveUp
              ? "✗ Solution shown"
              : result.rating === "good"
                ? "✓ Solved"
                : result.rating === "hard"
                  ? "✓ Solved (with a hint)"
                  : "✗ Solved after a miss";
            const showPlayOn = item.shape === "line" && onPlayOn !== undefined;
            return (
              <section class={`learn-answer ${right ? "right" : "wrong"}`} aria-label="Explanation">
                <p class="learn-verdict">{heading}</p>
                <Markdown text={item.explanation} class="muted" />
                {showPlayOn ? (
                  <div class="chess-controls">
                    <button
                      type="button"
                      class="pill"
                      onClick={() => onPlayOn(result.finalFen, lineConfig.side, playOnStrength)}
                    >
                      Play on from here
                    </button>
                    <label class="chess-play-strength muted">
                      <span>vs</span>
                      <select
                        aria-label="Engine strength for Play on from here"
                        value={String(playOnStrength)}
                        onChange={(e) => {
                          const v = e.currentTarget.value;
                          const next: Strength = v === "full" ? "full" : Number(v);
                          setPlayOnStrength(next);
                          savePlayOnStrength(next);
                        }}
                      >
                        <option value="800">800</option>
                        <option value="1000">1000</option>
                        <option value="1200">1200</option>
                        <option value="1500">1500</option>
                        <option value="1800">1800</option>
                        <option value="2200">2200</option>
                        <option value="full">Full</option>
                      </select>
                    </label>
                  </div>
                ) : null}
                {!right && canRevisit && onRevisit ? (
                  <div class="learn-choice-after">
                    <button
                      ref={nextBtnRef}
                      type="button"
                      class="pill primary"
                      onClick={() => onNext(false)}
                    >
                      Next
                    </button>
                    <button type="button" class="pill" onClick={onRevisit}>
                      Revisit the lesson
                    </button>
                  </div>
                ) : (
                  <button
                    ref={nextBtnRef}
                    type="button"
                    class="pill primary wide"
                    onClick={() => onNext(right)}
                  >
                    Next
                  </button>
                )}
                <FlagControl onFlag={onFlag} />
              </section>
            );
          }}
        />
      )}
    </>
  );
}

function ChessChoiceView({
  item,
  canRevisit,
  onAnswerFixed,
  onChoose,
  onNext,
  onTeachMe,
  onRequestLesson,
  onRevisit,
  onFlag,
}: {
  item: Extract<ChessDeckItem, { shape: "choice" }>;
  canRevisit: boolean;
  onAnswerFixed: (response: string | null, right: boolean) => void;
  onChoose: (choice: Choice) => void;
  onNext: (right: boolean) => void;
  onTeachMe?: (() => void) | undefined;
  onRequestLesson?: (() => void) | undefined;
  onRevisit?: (() => void) | undefined;
  onFlag: (note: string) => void;
}) {
  const [boardFen, setBoardFen] = useState(item.fen);
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(null);
  const [right, setRight] = useState<boolean | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [requestedLesson, setRequestedLesson] = useState(false);
  const gotItRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const setupUci = item.setup_uci;
    if (!setupUci) return;
    const timer = setTimeout(() => {
      const chess = new Chess(item.fen);
      const mv = playUci(chess, setupUci);
      if (mv) {
        setBoardFen(chess.fen());
        setLastMove({ from: mv.from, to: mv.to });
      }
    }, 280);
    return () => clearTimeout(timer);
  }, [item.fen, item.setup_uci]);

  useEffect(() => {
    if (right === true) gotItRef.current?.focus();
    else if (right === false) nextRef.current?.focus();
  }, [right]);

  const answer = (given: string | null, correct: boolean) => {
    if (right !== null) return;
    setRight(correct);
    onAnswerFixed(given, correct);
  };

  return (
    <div class="chess-item">
      <Markdown text={item.prompt} class="learn-prompt" />
      <Board fen={boardFen} orientation={item.side} interactive={false} lastMove={lastMove} />
      <ol class="learn-choices">
        {item.choices.map((choice, index) => (
          <li key={choice}>
            <button
              type="button"
              data-key={index + 1}
              class={`pill learn-choice ${
                right === null
                  ? ""
                  : index === item.answer
                    ? "right"
                    : index === chosen
                      ? "wrong"
                      : ""
              }`}
              aria-pressed={chosen === index}
              disabled={right !== null}
              onClick={() => {
                setChosen(index);
                answer(String(index + 1), index === item.answer);
              }}
            >
              {choice}
            </button>
          </li>
        ))}
      </ol>
      {right === null ? (
        <span class="learn-links">
          {onTeachMe || onRequestLesson ? (
            <button
              type="button"
              class="learn-link"
              onClick={() => {
                if (onTeachMe) {
                  onTeachMe();
                } else if (onRequestLesson) {
                  setRight(false);
                  setRequestedLesson(true);
                  onRequestLesson();
                }
              }}
            >
              Teach me
            </button>
          ) : null}
          <FlagControl onFlag={onFlag} />
        </span>
      ) : (
        <section class={`learn-answer ${right ? "right" : "wrong"}`} aria-label="Answer">
          <p class="learn-verdict">{right ? "✓ Right" : `✗ It's: ${item.choices[item.answer]}`}</p>
          <Markdown text={item.explanation} class="muted" />
          {requestedLesson ? (
            <p class="muted" role="status">
              Lesson requested for the author's next run.
            </p>
          ) : null}
          {right ? (
            <div class="learn-choice-after">
              <button
                ref={gotItRef}
                type="button"
                class="pill primary"
                onClick={() => onChoose("got-it")}
              >
                Got it
              </button>
              <button type="button" class="pill" onClick={() => onChoose("retire")}>
                Too easy: retire it
              </button>
            </div>
          ) : canRevisit && onRevisit ? (
            <div class="learn-choice-after">
              <button
                ref={nextRef}
                type="button"
                class="pill primary"
                onClick={() => onNext(false)}
              >
                Next
              </button>
              <button type="button" class="pill" onClick={onRevisit}>
                Revisit the lesson
              </button>
            </div>
          ) : (
            <button
              ref={nextRef}
              type="button"
              class="pill primary wide"
              onClick={() => onNext(false)}
            >
              Next
            </button>
          )}
          <FlagControl onFlag={onFlag} />
        </section>
      )}
    </div>
  );
}
