// Live play against the external UCI chess engine:
// 1. `ChessPlayScreen`: structured `kind = "chess-play"` items with aim, strength, moves left,
//    last move judgement, up to 3 take-backs on Mistake/Blunder, hint, resign, on-device
//    persistence, post-game mistake review, and FSRS rating.
// 2. `ChessPlayOnScreen`: free "Play on from here" continuation after a line item ends,
//    against 1200 by default with strength persisted, never recorded as an attempt.

import { Chess } from "chess.js";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { errorMessage } from "../errors";
import { useConnection } from "../hooks/useConnection";
import { newId } from "../learning/local";
import { Markdown, SyncChip, useLearning } from "../learning/practice";
import { learning } from "../learning/sync";
import type { DeckChessPlay } from "../learning/types";
import { HomeButton } from "../progress/page";
import { TrackIcon } from "../tracks/icons";
import type { TrackId } from "../tracks/types";
import { chessApi } from "./api";
import { Board, type BoardArrow } from "./Board";
import { describeBadMove, formatScore, playUci } from "./judge";
import {
  aimLabel,
  evaluatePlayOutcome,
  MAX_TAKEBACKS,
  type PlayedMoveRecord,
  resumable,
  strengthLabel,
} from "./playLogic";
import type { GameState, MoveJudgement, Side, Strength } from "./types";

const STORAGE_PREFIX = "workshop:chess-play:";
const PLAY_ON_STRENGTH_KEY = "workshop:chess:play-on-strength";

interface SavedPlayGame {
  fen: string;
  moves: string[];
  learnerMoves: PlayedMoveRecord[];
  takebacksUsed: number;
  hintUsed: boolean;
  resigned: boolean;
  state: GameState;
  recordedAttemptId: string | null;
  startedAt: number;
}

function loadSavedGame(itemKey: string, initialFen: string, side: Side): SavedPlayGame {
  const empty: SavedPlayGame = {
    fen: initialFen,
    moves: [],
    learnerMoves: [],
    takebacksUsed: 0,
    hintUsed: false,
    resigned: false,
    state: { status: "ongoing" },
    recordedAttemptId: null,
    startedAt: Date.now(),
  };
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${itemKey}`);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<SavedPlayGame>;
    if (!parsed || parsed.fen !== initialFen || !Array.isArray(parsed.moves)) return empty;
    const saved: SavedPlayGame = {
      ...empty,
      ...parsed,
      moves: parsed.moves,
      learnerMoves: Array.isArray(parsed.learnerMoves) ? parsed.learnerMoves : [],
    };
    const over = saved.resigned || saved.recordedAttemptId !== null;
    return over || saved.state.status !== "ongoing" ? saved : resumable(saved, initialFen, side);
  } catch {
    return empty;
  }
}

function saveGame(itemKey: string, game: SavedPlayGame): void {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${itemKey}`, JSON.stringify(game));
  } catch {
    // Ignore storage failures.
  }
}

function clearSavedGame(itemKey: string): void {
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${itemKey}`);
  } catch {
    // Ignore storage failures.
  }
}

function replayMoves(
  initialFen: string,
  ucis: readonly string[],
): {
  fen: string;
  turn: Side;
  lastMove: { from: string; to: string } | null;
} {
  const chess = new Chess(initialFen);
  let lastMove: { from: string; to: string } | null = null;
  for (const uci of ucis) {
    const mv = playUci(chess, uci);
    if (!mv) break;
    lastMove = { from: mv.from, to: mv.to };
  }
  return {
    fen: chess.fen(),
    turn: chess.turn() === "w" ? "white" : "black",
    lastMove,
  };
}

function judgementLine(j: MoveJudgement): { tone: "ok" | "warn" | "error"; text: string } {
  const score = formatScore(j.played_score);
  if (j.verdict === "best") {
    return { tone: "ok", text: `✓ ${j.played_san} (${score}): Best move.` };
  }
  if (j.verdict === "good") {
    return {
      tone: "ok",
      text: `✓ ${j.played_san} (${score}): Good move (best was ${j.best_san}).`,
    };
  }
  const desc = describeBadMove(j.verdict, j.best_score, j.played_score);
  const tone = j.verdict === "inaccuracy" ? "warn" : "error";
  return {
    tone,
    text: `✗ ${j.played_san} (${score}): ${desc} Best was ${j.best_san}.`,
  };
}

export function ChessPlayScreen({
  itemKey,
  hasChessEngine,
  onHome,
  onTrack,
}: {
  itemKey: string;
  hasChessEngine: boolean;
  onHome: () => void;
  onTrack: (track: TrackId) => void;
}) {
  const state = useLearning();
  const deck = state.deck;
  const [tried, setTried] = useState(false);

  useEffect(() => {
    void state.sync().finally(() => setTried(true));
  }, []);

  const play = deck?.chess_plays?.find((p) => p.key === itemKey) ?? null;
  const trackInfo = play ? deck?.tracks.find((t) => t.id === play.track) : undefined;

  const header = (
    <header class="top">
      <span class="header-start">
        <HomeButton onHome={onHome} />
        {play ? (
          <button type="button" class="text-button track-link" onClick={() => onTrack(play.track)}>
            {trackInfo?.icon ? <TrackIcon icon={trackInfo.icon} size={16} /> : null}
            {trackInfo?.name ?? "Chess"}
          </button>
        ) : (
          <span class="track-title">Play it out</span>
        )}
      </span>
      <SyncChip status={state.syncStatus} />
    </header>
  );

  if (!deck) {
    return (
      <div class="learn">
        {header}
        <main class="learn-content">
          <p class="muted">{tried ? "Couldn't load this position." : "Loading…"}</p>
        </main>
      </div>
    );
  }

  if (!play) {
    return (
      <div class="learn">
        {header}
        <main class="learn-content">
          <p class="error-text">There's no play-it-out position called {itemKey}.</p>
          <button type="button" class="pill" onClick={onHome}>
            Home
          </button>
        </main>
      </div>
    );
  }

  return (
    <div class="learn">
      {header}
      <main class="learn-content">
        <PlaySession
          key={play.key}
          play={play}
          hasChessEngine={hasChessEngine}
          onDone={() => onTrack(play.track)}
        />
      </main>
    </div>
  );
}

function PlaySession({
  play,
  hasChessEngine,
  onDone,
}: {
  play: DeckChessPlay;
  hasChessEngine: boolean;
  onDone: () => void;
}) {
  const online = useConnection();
  const [game, setGame] = useState<SavedPlayGame>(() =>
    loadSavedGame(play.key, play.fen, play.side),
  );
  const [thinking, setThinking] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const [hintVisible, setHintVisible] = useState(() => game.hintUsed);
  // Index into `badMoments` when stepping through mistakes at the end of the game.
  const [reviewMomentIdx, setReviewMomentIdx] = useState<number | null>(null);
  const [reviewShowPlayed, setReviewShowPlayed] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const replyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const replayed = useMemo(() => replayMoves(play.fen, game.moves), [play.fen, game.moves]);
  const outcome = useMemo(
    () =>
      evaluatePlayOutcome({
        aim: play.aim,
        side: play.side,
        maxMoves: play.moves,
        state: game.state,
        resigned: game.resigned,
        learnerMoves: game.learnerMoves,
        takebacksUsed: game.takebacksUsed,
        hintUsed: game.hintUsed,
      }),
    [play, game],
  );

  // Persist game on device as it goes.
  useEffect(() => {
    saveGame(play.key, game);
  }, [play.key, game]);

  // Cancel any in-flight engine call on unmount.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (replyTimerRef.current) clearTimeout(replyTimerRef.current);
    };
  }, []);

  // Record attempt once when finished.
  useEffect(() => {
    if (!outcome.finished || game.recordedAttemptId !== null) return;
    const id = newId();
    setGame((prev) => (prev.recordedAttemptId ? prev : { ...prev, recordedAttemptId: id }));
    learning().record({
      id,
      item: play.key,
      answered_at: Date.now(),
      duration_ms: Date.now() - game.startedAt,
      rating: outcome.rating,
    });
  }, [outcome.finished, outcome.rating, game.recordedAttemptId, game.startedAt, play.key]);

  // Request engine's first move if it is the engine's turn at the start.
  useEffect(() => {
    if (outcome.finished || thinking || !online || !hasChessEngine) return;
    if (replayed.turn === play.side) return;
    if (game.moves.length > 0) return;
    void requestEngineTurn(game, null);
  }, [online, hasChessEngine, replayed.turn, game.moves.length, outcome.finished]);

  const requestEngineTurn = async (
    currentGame: SavedPlayGame,
    pendingLearnerMove: { fenBefore: string; uci: string; san: string } | null,
  ) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setThinking(true);
    setEngineError(null);
    try {
      const resp = await chessApi.playMove(
        {
          fen: play.fen,
          moves: currentGame.moves,
          side: play.side,
          strength: play.strength,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;

      const updatedLearnerMoves = pendingLearnerMove
        ? [
            ...currentGame.learnerMoves,
            {
              fenBefore: pendingLearnerMove.fenBefore,
              uci: pendingLearnerMove.uci,
              san: pendingLearnerMove.san,
              judgement: resp.judgement,
            },
          ]
        : currentGame.learnerMoves;

      if (resp.reply) {
        const reply = resp.reply;
        // Apply learner's judgement immediately, then slide the engine's reply after a beat.
        setGame((prev) => ({
          ...prev,
          learnerMoves: updatedLearnerMoves,
        }));
        replyTimerRef.current = setTimeout(() => {
          setGame((prev) => ({
            ...prev,
            moves: [...prev.moves, reply.uci],
            learnerMoves: updatedLearnerMoves,
            state: resp.state,
          }));
          const opp = play.side === "white" ? "Black" : "White";
          setAnnouncement(`${opp} played ${reply.san}`);
          setThinking(false);
        }, 320);
      } else {
        setGame((prev) => ({
          ...prev,
          learnerMoves: updatedLearnerMoves,
          state: resp.state,
        }));
        setThinking(false);
      }
    } catch (e: unknown) {
      if (controller.signal.aborted) return;
      // Roll back the unsubmitted move so the learner can retry once connected.
      if (pendingLearnerMove) {
        setGame((prev) => ({
          ...prev,
          moves: prev.moves.slice(0, -1),
        }));
      }
      setEngineError(errorMessage(e));
      setThinking(false);
    }
  };

  const handleMove = (move: {
    from: string;
    to: string;
    promotion?: "q" | "r" | "b" | "n";
    san: string;
    uci: string;
  }) => {
    if (outcome.finished || thinking || !online || !hasChessEngine) return;
    if (replayed.turn !== play.side) return;
    const fenBefore = replayed.fen;
    const nextGame: SavedPlayGame = {
      ...game,
      moves: [...game.moves, move.uci],
    };
    setGame(nextGame);
    void requestEngineTurn(nextGame, { fenBefore, uci: move.uci, san: move.san });
  };

  const lastLearnerMove = game.learnerMoves[game.learnerMoves.length - 1] ?? null;
  const lastVerdict = lastLearnerMove?.judgement?.verdict ?? null;
  const canTakeBack =
    !outcome.finished &&
    !thinking &&
    game.takebacksUsed < MAX_TAKEBACKS &&
    (lastVerdict === "mistake" || lastVerdict === "blunder") &&
    game.learnerMoves.length > 0;

  const handleTakeBack = () => {
    if (!canTakeBack || !lastLearnerMove) return;
    // Remove the learner's move (and engine's reply after it, if any).
    const idx = game.moves.lastIndexOf(lastLearnerMove.uci);
    if (idx === -1) return;
    setGame((prev) => ({
      ...prev,
      moves: prev.moves.slice(0, idx),
      learnerMoves: prev.learnerMoves.slice(0, -1),
      takebacksUsed: prev.takebacksUsed + 1,
      state: { status: "ongoing" },
    }));
    setAnnouncement("Move taken back. Try another move.");
  };

  const handleHint = () => {
    setHintVisible(true);
    setGame((prev) => ({ ...prev, hintUsed: true }));
  };

  const handleResign = () => {
    abortRef.current?.abort();
    setThinking(false);
    setGame((prev) => ({ ...prev, resigned: true }));
  };

  const handleTryAgain = () => {
    abortRef.current?.abort();
    if (replyTimerRef.current) clearTimeout(replyTimerRef.current);
    clearSavedGame(play.key);
    setThinking(false);
    setEngineError(null);
    setHintVisible(false);
    setReviewMomentIdx(null);
    setGame({
      fen: play.fen,
      moves: [],
      learnerMoves: [],
      takebacksUsed: 0,
      hintUsed: false,
      resigned: false,
      state: { status: "ongoing" },
      recordedAttemptId: null,
      startedAt: Date.now(),
    });
  };

  const handleDone = () => {
    clearSavedGame(play.key);
    onDone();
  };

  const badMoments = useMemo(
    () =>
      game.learnerMoves
        .map((m, idx) => ({ moveNum: idx + 1, record: m }))
        .filter(
          ({ record }) =>
            record.judgement &&
            (record.judgement.verdict === "inaccuracy" ||
              record.judgement.verdict === "mistake" ||
              record.judgement.verdict === "blunder"),
        ),
    [game.learnerMoves],
  );

  // Determine board display: either live game or a selected mistake moment at the end.
  let displayedFen = replayed.fen;
  let displayedLastMove = replayed.lastMove;
  let reviewArrows: BoardArrow[] = [];
  if (outcome.finished && reviewMomentIdx !== null) {
    const moment = badMoments[reviewMomentIdx];
    if (moment?.record.judgement) {
      const j = moment.record.judgement;
      if (reviewShowPlayed) {
        const c = new Chess(moment.record.fenBefore);
        const mv = playUci(c, moment.record.uci);
        displayedFen = c.fen();
        displayedLastMove = mv ? { from: mv.from, to: mv.to } : null;
      } else {
        displayedFen = moment.record.fenBefore;
        displayedLastMove = null;
        if (j.best_uci.length >= 4) {
          reviewArrows = [{ from: j.best_uci.slice(0, 2), to: j.best_uci.slice(2, 4), tone: "ok" }];
        }
      }
    }
  }

  const movesLeft = Math.max(0, play.moves - game.learnerMoves.length);
  const lastJudgementInfo = lastLearnerMove?.judgement
    ? judgementLine(lastLearnerMove.judgement)
    : null;

  return (
    <div class="chess-item">
      <h2 class="lesson-title">{play.title}</h2>
      <p class="chess-play-meta muted">
        <span>{aimLabel(play.aim, play.moves)}</span>
        <span>· {strengthLabel(play.strength)}</span>
        <span>
          · {movesLeft} {movesLeft === 1 ? "move" : "moves"} left
        </span>
        {game.takebacksUsed > 0 ? (
          <span>
            · {game.takebacksUsed}/{MAX_TAKEBACKS} take-backs used
          </span>
        ) : null}
      </p>
      {play.prompt ? <Markdown text={play.prompt} class="learn-prompt" /> : null}

      {!online ? (
        <p class="chess-status warn" role="status">
          Playing against the engine needs the server, which can't be reached.
        </p>
      ) : !hasChessEngine ? (
        <p class="chess-status warn" role="status">
          Playing against the engine needs Stockfish installed on the server.
        </p>
      ) : null}

      <Board
        fen={displayedFen}
        orientation={play.side}
        interactive={
          !outcome.finished && !thinking && online && hasChessEngine && replayed.turn === play.side
        }
        movableColor={play.side}
        lastMove={displayedLastMove}
        arrows={reviewArrows}
        onMove={handleMove}
        announcement={announcement}
      />

      {engineError ? (
        <p class="chess-status error" role="alert">
          {engineError}
        </p>
      ) : null}

      {!outcome.finished ? (
        <>
          {thinking ? (
            <p class="chess-status" role="status">
              Engine thinking…
            </p>
          ) : lastJudgementInfo ? (
            <p class={`chess-status ${lastJudgementInfo.tone}`} role="status">
              {lastJudgementInfo.text}
            </p>
          ) : (
            <p class="chess-status" role="status">
              Your move.
            </p>
          )}

          {hintVisible ? (
            <p class="chess-hint-box" role="status">
              <strong>Hint:</strong>{" "}
              {play.hint ??
                "Look for forcing moves (checks, captures and threats) that keep your pieces safe."}
            </p>
          ) : null}

          <div class="chess-controls">
            {canTakeBack ? (
              <button type="button" class="pill primary" onClick={handleTakeBack}>
                Take back ({MAX_TAKEBACKS - game.takebacksUsed} left)
              </button>
            ) : null}
            <button type="button" class="pill" disabled={thinking} onClick={handleHint}>
              Hint
            </button>
            <button type="button" class="pill" onClick={handleResign}>
              Resign
            </button>
          </div>
        </>
      ) : (
        <section
          class={`learn-answer ${outcome.met ? "right" : "wrong"}`}
          aria-label="Game summary"
        >
          <p class="learn-verdict">
            {outcome.met ? "✓ Aim met" : "✗ Aim not met"}
            {outcome.met && (game.takebacksUsed > 0 || game.hintUsed) ? " (with help)" : ""}
          </p>
          <p>{outcome.summary}</p>
          <Markdown text={play.explanation} class="muted" />

          {badMoments.length > 0 ? (
            <div class="chess-hub-section">
              <h3 class="tracks-heading">Moments that went wrong</h3>
              <ul class="chess-mistakes-list">
                {badMoments.map(({ moveNum, record }, idx) => {
                  const j = record.judgement;
                  if (!j) return null;
                  const active = reviewMomentIdx === idx;
                  return (
                    <li key={`${moveNum}-${record.uci}`}>
                      <button
                        type="button"
                        class={`chess-mistake-btn ${active ? "active" : ""}`}
                        onClick={() => {
                          setReviewMomentIdx(idx);
                          setReviewShowPlayed(false);
                        }}
                      >
                        <strong>
                          Move {moveNum}: {record.san}
                        </strong>{" "}
                        — {describeBadMove(j.verdict, j.best_score, j.played_score)} Best was{" "}
                        <code>{j.best_san}</code>
                        {j.line_san && j.line_san.length > 0
                          ? ` (allowed ${j.line_san.join(" ")})`
                          : ""}
                        .
                      </button>
                    </li>
                  );
                })}
              </ul>
              {reviewMomentIdx !== null ? (
                <div class="chess-controls">
                  <button type="button" class="pill" onClick={() => setReviewShowPlayed((v) => !v)}>
                    {reviewShowPlayed ? "Show best move arrow" : "Show what you played"}
                  </button>
                  <button type="button" class="pill" onClick={() => setReviewMomentIdx(null)}>
                    Final position
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          <div class="learn-choice-after">
            <button type="button" class="pill primary" onClick={handleDone}>
              Done
            </button>
            <button type="button" class="pill" onClick={handleTryAgain}>
              Try again
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

/** Free continuation ("Play on from here") after a line item ends; never recorded as an attempt. */
export function ChessPlayOnScreen({
  fen,
  side,
  initialStrength,
  hasChessEngine,
  onHome,
  onBack,
}: {
  fen: string;
  side: Side;
  initialStrength: Strength;
  hasChessEngine: boolean;
  onHome: () => void;
  onBack: () => void;
}) {
  const online = useConnection();
  const [strength, setStrength] = useState<Strength>(initialStrength);
  const [moves, setMoves] = useState<string[]>([]);
  const [lastJudgement, setLastJudgement] = useState<MoveJudgement | null>(null);
  const [gameState, setGameState] = useState<GameState>({ status: "ongoing" });
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const replayed = useMemo(() => replayMoves(fen, moves), [fen, moves]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const requestTurn = async (nextMoves: string[], activeStrength: Strength) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setThinking(true);
    setError(null);
    try {
      const resp = await chessApi.playMove(
        { fen, moves: nextMoves, side, strength: activeStrength },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setLastJudgement(resp.judgement);
      if (resp.reply) {
        const reply = resp.reply;
        setTimeout(() => {
          setMoves((prev) => [...prev, reply.uci]);
          setGameState(resp.state);
          setAnnouncement(`Engine played ${reply.san}`);
          setThinking(false);
        }, 300);
      } else {
        setGameState(resp.state);
        setThinking(false);
      }
    } catch (e: unknown) {
      if (controller.signal.aborted) return;
      // Back to the learner's turn, to play the move again.
      setMoves((prev) => prev.slice(0, -1));
      setError(errorMessage(e));
      setThinking(false);
    }
  };

  useEffect(() => {
    if (gameState.status !== "ongoing" || thinking || !online || !hasChessEngine) return;
    if (replayed.turn !== side && moves.length === 0) {
      void requestTurn([], strength);
    }
  }, [online, hasChessEngine, replayed.turn, moves.length, gameState.status]);

  const handleMove = (move: {
    from: string;
    to: string;
    promotion?: "q" | "r" | "b" | "n";
    san: string;
    uci: string;
  }) => {
    if (gameState.status !== "ongoing" || thinking || !online || !hasChessEngine) return;
    const next = [...moves, move.uci];
    setMoves(next);
    void requestTurn(next, strength);
  };

  const judgementInfo = lastJudgement ? judgementLine(lastJudgement) : null;

  return (
    <div class="learn">
      <header class="top">
        <span class="header-start">
          <HomeButton onHome={onHome} />
          <button type="button" class="text-button track-link" onClick={onBack}>
            Back
          </button>
        </span>
      </header>
      <main class="learn-content">
        <div class="chess-item">
          <div class="chess-board-bar">
            <h2 class="lesson-title">Play on from here</h2>
            <label class="chess-play-strength">
              <span>Strength</span>
              <select
                aria-label="Engine strength"
                value={String(strength)}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  const next: Strength = v === "full" ? "full" : Number(v);
                  setStrength(next);
                  try {
                    localStorage.setItem(PLAY_ON_STRENGTH_KEY, String(next));
                  } catch {
                    // Ignore.
                  }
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
          <p class="muted chess-hub-detail">
            Free play against the engine — not recorded as an attempt.
          </p>
          {!online ? (
            <p class="chess-status warn" role="status">
              Playing against the engine needs the server, which can't be reached.
            </p>
          ) : !hasChessEngine ? (
            <p class="chess-status warn" role="status">
              Playing against the engine needs Stockfish installed on the server.
            </p>
          ) : null}

          <Board
            fen={replayed.fen}
            orientation={side}
            interactive={
              gameState.status === "ongoing" &&
              !thinking &&
              online &&
              hasChessEngine &&
              replayed.turn === side
            }
            movableColor={side}
            lastMove={replayed.lastMove}
            onMove={handleMove}
            announcement={announcement}
          />

          {error ? (
            <p class="chess-status error" role="alert">
              {error}
            </p>
          ) : null}

          {gameState.status === "over" ? (
            <p class="chess-status ok" role="status">
              Game over ({gameState.reason.replace(/-/g, " ")})
              {gameState.winner ? ` — ${gameState.winner} wins.` : " — draw."}
            </p>
          ) : thinking ? (
            <p class="chess-status" role="status">
              Engine thinking…
            </p>
          ) : judgementInfo ? (
            <p class={`chess-status ${judgementInfo.tone}`} role="status">
              {judgementInfo.text}
            </p>
          ) : (
            <p class="chess-status" role="status">
              Your move.
            </p>
          )}

          <div class="chess-controls">
            <button
              type="button"
              class="pill"
              disabled={thinking || moves.length === 0}
              onClick={() => {
                setMoves([]);
                setLastJudgement(null);
                setGameState({ status: "ongoing" });
              }}
            >
              Reset position
            </button>
            <button type="button" class="pill primary" onClick={onBack}>
              Done
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
