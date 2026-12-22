// Interactive line player shared by chess line items, pool puzzles, mixed puzzles and lesson
// move checks: setup move after a beat, move evaluation, sound-move take-back, punishing line
// playback, hints, show solution, post-line stepping and Explore mode.

import { Chess } from "chess.js";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Rating } from "../learning/types";
import { Board, type BoardArrow } from "./Board";
import {
  describeBadMove,
  evaluateLineMove,
  formatScore,
  judgeMoveFromEvaluations,
  playUci,
  positionKey,
  uciLineToSan,
} from "./judge";
import type { ChessGoal, EvaluationsMap, Side } from "./types";

export interface LineSnapshot {
  fen: string;
  lastMove: { from: string; to: string } | null;
  san: string | null;
  uci: string | null;
}

export interface LineResult {
  rating: Rating;
  solvedFirstTry: boolean;
  hintUsed: boolean;
  gaveUp: boolean;
  finalFen: string;
  /** UCI moves played from the start FEN (including setup). */
  playedUcis: string[];
}

export interface ChessLinePlayerProps {
  /** Starting FEN before `setupUci` (if any). */
  fen: string;
  /** Optional opponent setup move in UCI, played after a beat before the learner moves. */
  setupUci: string | null;
  /** Mainline UCI moves starting with the learner's first move, alternating replies, ending on learner's. */
  movesUci: readonly string[];
  /** Additional accepted UCI moves for each learner ply (0-indexed by learner move number). */
  acceptUci?: readonly (readonly string[])[];
  goal: ChessGoal;
  side: Side;
  evaluations: EvaluationsMap;
  hintText?: string | null;
  /** If true (e.g. "I know this" check), a wrong move ends the check immediately as missed. */
  singleChance?: boolean;
  /** Whether to show Hint / Show solution controls while solving. Defaults to true. */
  allowHelp?: boolean;
  /** Whether to allow stepping and Explore mode once finished. Defaults to true. */
  allowReview?: boolean;
  /** Called once when the line ends (solved, solution shown, or singleChance missed). */
  onComplete: (result: LineResult) => void;
  /** Rendered below the board while still active (e.g. Teach me / This is wrong links). */
  activeFooter?: ComponentChildren;
  /** Rendered after the line finishes (explanation, Next, Play on, etc.), receiving the result. */
  renderDone?: (result: LineResult) => ComponentChildren;
}

type StatusTone = "neutral" | "ok" | "warn" | "error";

interface StatusMessage {
  tone: StatusTone;
  text: string;
}

/** How long each move of a punishing line or a solution is shown for, long enough to follow. These
 * are for reading rather than decoration, so they're the same with reduced motion, which only
 * stops the pieces sliding. */
const STEP_MS = 1000;

function computePositionAfterSetup(fen: string, setupUci: string | null): LineSnapshot[] {
  const chess = new Chess(fen);
  const start: LineSnapshot = { fen: chess.fen(), lastMove: null, san: null, uci: null };
  if (!setupUci) return [start];
  const mv = playUci(chess, setupUci);
  if (!mv) return [start];
  return [
    start,
    {
      fen: chess.fen(),
      lastMove: { from: mv.from, to: mv.to },
      san: mv.san,
      uci: setupUci,
    },
  ];
}

export function ChessLinePlayer({
  fen,
  setupUci,
  movesUci,
  acceptUci = [],
  goal,
  side,
  evaluations,
  hintText = null,
  singleChance = false,
  allowHelp = true,
  allowReview = true,
  onComplete,
  activeFooter,
  renderDone,
}: ChessLinePlayerProps) {
  const initialSnapshots = useMemo(() => computePositionAfterSetup(fen, setupUci), [fen, setupUci]);
  const startSnap: LineSnapshot = initialSnapshots[0] ?? {
    fen,
    lastMove: null,
    san: null,
    uci: null,
  };
  const [boardFen, setBoardFen] = useState<string>(startSnap.fen);
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  // Index into `movesUci` of the next expected learner move (0, 2, 4, ...).
  const [ply, setPly] = useState(0);
  const [phase, setPhase] = useState<"setup" | "playing" | "animating" | "punished" | "done">(
    setupUci ? "setup" : "playing",
  );
  const [status, setStatus] = useState<StatusMessage>(
    setupUci
      ? { tone: "neutral", text: "Watch the setup move…" }
      : { tone: "neutral", text: "Your move." },
  );
  const [hintShown, setHintShown] = useState(false);
  const [hintSquare, setHintSquare] = useState<string | null>(null);
  const [arrows, setArrows] = useState<BoardArrow[]>([]);

  // History of snapshots along the completed/played line (index 0 = start before setup).
  const historyRef = useRef<LineSnapshot[]>([startSnap]);
  const [history, setHistory] = useState<LineSnapshot[]>([startSnap]);
  const [reviewIndex, setReviewIndex] = useState<number>(0);

  // Explore state (after completion).
  const [exploring, setExploring] = useState(false);
  const [exploreStack, setExploreStack] = useState<LineSnapshot[]>([]);
  const [exploreStatus, setExploreStatus] = useState<string | null>(null);

  const failedRef = useRef(false);
  const hintUsedRef = useRef(false);
  const gaveUpRef = useRef(false);
  const completedRef = useRef(false);
  const [doneResult, setDoneResult] = useState<LineResult | null>(null);

  // Manage async playback timers cleanly so unmount cancels everything.
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const mountedRef = useRef(true);
  const clearTimers = () => {
    for (const t of timersRef.current) clearTimeout(t);
    timersRef.current = [];
  };
  const later = (fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      if (mountedRef.current) fn();
    }, ms);
    timersRef.current.push(id);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimers();
    };
  }, []);

  // Play setup move after a short beat when present.
  useEffect(() => {
    const afterSetup = initialSnapshots[1];
    if (!setupUci || !afterSetup) return;
    later(() => {
      historyRef.current = [startSnap, afterSetup];
      setHistory(historyRef.current);
      setBoardFen(afterSetup.fen);
      setLastMove(afterSetup.lastMove);
      setPhase("playing");
      setStatus({ tone: "neutral", text: "Your move." });
      if (afterSetup.san) {
        const opp = side === "white" ? "Black" : "White";
        setAnnouncement(`${opp} played ${afterSetup.san}. Your move.`);
      }
    }, 400);
    return clearTimers;
  }, [fen, setupUci]);

  const finishLine = (finalSnapshots: LineSnapshot[]) => {
    if (completedRef.current) return;
    completedRef.current = true;
    historyRef.current = finalSnapshots;
    setHistory(finalSnapshots);
    setReviewIndex(finalSnapshots.length - 1);
    setPhase("done");
    setHintSquare(null);
    setArrows([]);

    const rating: Rating = failedRef.current ? "again" : hintUsedRef.current ? "hard" : "good";
    const last = finalSnapshots[finalSnapshots.length - 1] ?? startSnap;
    const result: LineResult = {
      rating,
      solvedFirstTry: !failedRef.current,
      hintUsed: hintUsedRef.current,
      gaveUp: gaveUpRef.current,
      finalFen: last.fen,
      playedUcis: finalSnapshots.map((s) => s.uci).filter((u): u is string => u !== null),
    };
    setDoneResult(result);
    onComplete(result);
  };

  const handleMove = (move: {
    from: string;
    to: string;
    promotion?: "q" | "r" | "b" | "n";
    san: string;
    uci: string;
  }) => {
    if (phase === "done" && exploring) {
      handleExploreMove(move);
      return;
    }
    if (phase !== "playing") return;

    const currentSnap = historyRef.current[historyRef.current.length - 1] ?? startSnap;
    const mainlineUci = movesUci[ply] ?? "";
    const learnerPlyIndex = Math.floor(ply / 2);
    const accepted = acceptUci[learnerPlyIndex] ?? [];

    const outcome = evaluateLineMove({
      evaluations,
      positionFen: currentSnap.fen,
      playedUci: move.uci,
      mainlineUci,
      acceptedUcis: accepted,
      goal,
    });

    const afterLearnerChess = new Chess(currentSnap.fen);
    const played = playUci(afterLearnerChess, move.uci);
    if (!played) return;
    const afterLearnerSnap: LineSnapshot = {
      fen: afterLearnerChess.fen(),
      lastMove: { from: played.from, to: played.to },
      san: played.san,
      uci: move.uci,
    };

    setHintSquare(null);
    setArrows([]);

    if (outcome.kind === "right") {
      const nextHistory = [...historyRef.current, afterLearnerSnap];
      historyRef.current = nextHistory;
      setHistory(nextHistory);
      setBoardFen(afterLearnerSnap.fen);
      setLastMove(afterLearnerSnap.lastMove);
      setStatus({ tone: "ok", text: `✓ ${outcome.message}` });

      const replyUci = outcome.onMainline ? movesUci[ply + 1] : undefined;
      if (replyUci) {
        setPhase("animating");
        later(() => {
          const replyChess = new Chess(afterLearnerSnap.fen);
          const replyMv = playUci(replyChess, replyUci);
          if (!replyMv) {
            finishLine(nextHistory);
            return;
          }
          const replySnap: LineSnapshot = {
            fen: replyChess.fen(),
            lastMove: { from: replyMv.from, to: replyMv.to },
            san: replyMv.san,
            uci: replyUci,
          };
          const withReply = [...nextHistory, replySnap];
          historyRef.current = withReply;
          setHistory(withReply);
          setBoardFen(replySnap.fen);
          setLastMove(replySnap.lastMove);
          setPly((p) => p + 2);
          setPhase("playing");
          setStatus({ tone: "neutral", text: "Your move." });
          const opp = side === "white" ? "Black" : "White";
          setAnnouncement(`${opp} replied ${replyMv.san}. Your move.`);
        }, 500);
      } else {
        finishLine(nextHistory);
      }
      return;
    }

    if (outcome.kind === "retry-sound") {
      // Show the move briefly, explain why it isn't what's asked, then take it back with no penalty.
      setBoardFen(afterLearnerSnap.fen);
      setLastMove(afterLearnerSnap.lastMove);
      setPhase("animating");
      setStatus({ tone: "warn", text: `↺ ${outcome.message}` });
      setAnnouncement(`${outcome.message} Try again.`);
      later(() => {
        setBoardFen(currentSnap.fen);
        setLastMove(currentSnap.lastMove);
        setPhase("playing");
      }, 1200);
      return;
    }

    // Wrong move: penalty ("again"), describe how bad it was, play punishing line, then revert.
    failedRef.current = true;
    setBoardFen(afterLearnerSnap.fen);
    setLastMove(afterLearnerSnap.lastMove);
    setStatus({ tone: "error", text: `✗ ${outcome.message}` });
    setAnnouncement(outcome.message);

    if (singleChance) {
      finishLine([...historyRef.current, afterLearnerSnap]);
      return;
    }

    setPhase("animating");
    const refutation = outcome.punishingLine;
    const stepMs = STEP_MS;
    const punishChess = new Chess(afterLearnerSnap.fen);
    const punishSteps: { fen: string; lastMove: { from: string; to: string }; san: string }[] = [];
    for (const uci of refutation) {
      const mv = playUci(punishChess, uci);
      if (!mv) break;
      punishSteps.push({
        fen: punishChess.fen(),
        lastMove: { from: mv.from, to: mv.to },
        san: mv.san,
      });
    }

    if (punishSteps.length > 0) {
      const sanSummary = punishSteps.map((s) => s.san).join(" ");
      setStatus({
        tone: "error",
        text: `✗ ${outcome.message} Allows ${sanSummary}.`,
      });
    }

    punishSteps.forEach((step, idx) => {
      later(
        () => {
          setBoardFen(step.fen);
          setLastMove(step.lastMove);
          setAnnouncement(`Punishing reply: ${step.san}`);
        },
        stepMs * (idx + 1),
      );
    });

    later(() => setPhase("punished"), stepMs * punishSteps.length);
  };

  /** Goes back to the position the wrong move was made in, once the learner's seen why. */
  const tryAgain = () => {
    if (phase !== "punished") return;
    const current = historyRef.current[historyRef.current.length - 1] ?? startSnap;
    setBoardFen(current.fen);
    setLastMove(current.lastMove);
    setPhase("playing");
    setStatus({ tone: "neutral", text: "Your move. Try again." });
    setAnnouncement("Back to your turn. Try again.");
  };

  const handleHint = () => {
    if (phase !== "playing") return;
    hintUsedRef.current = true;
    const mainlineUci = movesUci[ply] ?? "";
    const fromSq = mainlineUci.slice(0, 2);
    if (hintText && !hintShown) {
      setHintShown(true);
    } else if (fromSq) {
      setHintSquare(fromSq);
      setStatus({ tone: "neutral", text: `Look at the piece on ${fromSq}.` });
      setAnnouncement(`Hint: look at the piece on ${fromSq}.`);
    }
  };

  const handleShowSolution = () => {
    if (phase !== "playing") return;
    clearTimers();
    failedRef.current = true;
    gaveUpRef.current = true;
    setPhase("animating");
    setHintSquare(null);
    setStatus({ tone: "warn", text: "Showing the solution…" });

    const remaining = movesUci.slice(ply);
    const baseHistory = [...historyRef.current];
    const baseLast = baseHistory[baseHistory.length - 1] ?? startSnap;
    const chess = new Chess(baseLast.fen);
    const added: LineSnapshot[] = [];
    for (const uci of remaining) {
      const mv = playUci(chess, uci);
      if (!mv) break;
      added.push({
        fen: chess.fen(),
        lastMove: { from: mv.from, to: mv.to },
        san: mv.san,
        uci,
      });
    }

    if (added.length === 0) {
      finishLine(baseHistory);
      return;
    }

    const stepMs = STEP_MS;
    added.forEach((snap, idx) => {
      later(() => {
        setBoardFen(snap.fen);
        setLastMove(snap.lastMove);
        if (snap.san) setAnnouncement(`Solution: ${snap.san}`);
        if (idx === added.length - 1) {
          setStatus({ tone: "warn", text: "Solution shown." });
          finishLine([...baseHistory, ...added]);
        }
      }, stepMs * idx);
    });
  };

  // Explore mode after the line ends.
  const startExplore = () => {
    const base = history[reviewIndex] ?? history[history.length - 1] ?? startSnap;
    setExploring(true);
    setExploreStack([base]);
    setExploreStatus(
      evaluations[positionKey(base.fen)]
        ? "Try any move on the board to see how the engine rates it."
        : "Try any move on the board (this position has no stored evaluations).",
    );
  };

  const handleExploreMove = (move: {
    from: string;
    to: string;
    promotion?: "q" | "r" | "b" | "n";
    san: string;
    uci: string;
  }) => {
    const current = exploreStack[exploreStack.length - 1];
    if (!current) return;
    const judged = judgeMoveFromEvaluations(evaluations, current.fen, move.uci);
    const nextChess = new Chess(current.fen);
    const played = playUci(nextChess, move.uci);
    if (!played) return;
    const nextSnap: LineSnapshot = {
      fen: nextChess.fen(),
      lastMove: { from: played.from, to: played.to },
      san: played.san,
      uci: move.uci,
    };
    setExploreStack((stack) => [...stack, nextSnap]);

    if (judged) {
      const bestSan = uciLineToSan(current.fen, [judged.bestUci])[0] ?? judged.bestUci;
      const verdictText = describeBadMove(judged.verdict, judged.bestScore, judged.playedScore);
      const scoreText = formatScore(judged.playedScore);
      const bestNote =
        judged.bestUci !== move.uci
          ? ` Best was ${bestSan} (${formatScore(judged.bestScore)}).`
          : "";
      setExploreStatus(`${played.san} (${scoreText}): ${verdictText}${bestNote}`);
    } else {
      setExploreStatus(`${played.san} — no stored evaluations for this position.`);
    }
  };

  const displayedSnap =
    phase === "done"
      ? exploring
        ? (exploreStack[exploreStack.length - 1] ?? history[reviewIndex] ?? startSnap)
        : (history[reviewIndex] ?? history[history.length - 1] ?? startSnap)
      : { fen: boardFen, lastMove, san: null, uci: null };

  const currentEvalAvailable =
    phase === "done" && !exploring && evaluations[positionKey(displayedSnap.fen)] !== undefined;

  return (
    <div class="chess-item">
      <Board
        fen={displayedSnap.fen}
        orientation={side}
        interactive={phase === "playing" || (phase === "done" && exploring)}
        movableColor={phase === "done" && exploring ? "both" : side}
        lastMove={displayedSnap.lastMove}
        arrows={arrows}
        markedSquares={hintSquare ? [hintSquare] : []}
        onMove={handleMove}
        announcement={announcement}
      />

      {phase !== "done" ? (
        <>
          <p class={`chess-status ${status.tone === "neutral" ? "" : status.tone}`} role="status">
            {status.text}
          </p>
          {hintShown && hintText ? (
            <p class="chess-hint-box" role="status">
              <strong>Hint:</strong> {hintText}
            </p>
          ) : null}
          {phase === "punished" ? (
            <button type="button" class="pill primary wide" onClick={tryAgain}>
              Try again
            </button>
          ) : allowHelp ? (
            <div class="chess-controls">
              <button
                type="button"
                class="pill"
                disabled={phase !== "playing"}
                onClick={handleHint}
              >
                Hint
              </button>
              <button
                type="button"
                class="pill"
                disabled={phase !== "playing"}
                onClick={handleShowSolution}
              >
                Show the solution
              </button>
            </div>
          ) : null}
          {activeFooter}
        </>
      ) : (
        <>
          {allowReview ? (
            exploring ? (
              <div class="chess-explore-bar">
                <p class="chess-status" role="status">
                  {exploreStatus}
                </p>
                <div class="chess-controls">
                  <button
                    type="button"
                    class="pill"
                    disabled={exploreStack.length <= 1}
                    onClick={() => {
                      setExploreStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
                      setExploreStatus("Try any move on the board.");
                    }}
                  >
                    Undo move
                  </button>
                  <button
                    type="button"
                    class="pill"
                    onClick={() => {
                      setExploring(false);
                      setExploreStack([]);
                      setExploreStatus(null);
                    }}
                  >
                    Exit explore
                  </button>
                </div>
              </div>
            ) : (
              <nav class="chess-stepper" aria-label="Review line">
                <button
                  type="button"
                  class="pill"
                  disabled={reviewIndex === 0}
                  onClick={() => setReviewIndex(0)}
                >
                  Start
                </button>
                <button
                  type="button"
                  class="pill"
                  disabled={reviewIndex === 0}
                  onClick={() => setReviewIndex((i) => Math.max(0, i - 1))}
                >
                  Back
                </button>
                <span class="chess-move-counter muted">
                  {reviewIndex === 0
                    ? `0 / ${history.length - 1}`
                    : `${reviewIndex} / ${history.length - 1} (${history[reviewIndex]?.san ?? ""})`}
                </span>
                <button
                  type="button"
                  class="pill"
                  disabled={reviewIndex >= history.length - 1}
                  onClick={() => setReviewIndex((i) => Math.min(history.length - 1, i + 1))}
                >
                  Forward
                </button>
                {currentEvalAvailable || Object.keys(evaluations).length > 0 ? (
                  <button type="button" class="pill" onClick={startExplore}>
                    Explore
                  </button>
                ) : null}
              </nav>
            )
          ) : null}
          {doneResult && renderDone ? renderDone(doneResult) : null}
        </>
      )}
    </div>
  );
}
