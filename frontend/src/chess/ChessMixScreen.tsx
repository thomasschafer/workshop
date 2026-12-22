// Screens for Today's position (`/chess/today/<pack>/<item>`) and Mixed Puzzles
// (`/chess/puzzles/<pack>/<item>`). Works offline, updates local Elo level between syncs,
// and reveals each puzzle's pattern and explanation after solving.

import { Chess } from "chess.js";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { newId } from "../learning/local";
import { Markdown, SyncChip, useLearning } from "../learning/practice";
import { learning } from "../learning/sync";
import type { DeckChessMix, DeckMixPosition } from "../learning/types";
import { HomeButton } from "../progress/page";
import { TrackIcon } from "../tracks/icons";
import type { TrackId } from "../tracks/types";
import { ChessLinePlayer, type LineResult } from "./ChessLinePlayer";
import { playUci } from "./judge";
import { FINDING_LEVEL_ATTEMPTS, localChessLevel, stepLevel } from "./level";
import { nextMixPosition } from "./pool";
import type { Side } from "./types";

function positionSide(pos: DeckMixPosition): Side {
  const chess = new Chess(pos.fen);
  const setup = pos.moves[0];
  if (setup) playUci(chess, setup);
  return chess.turn() === "w" ? "white" : "black";
}

function levelLabel(level: number, ratedAttempts: number): string {
  if (ratedAttempts < FINDING_LEVEL_ATTEMPTS) {
    return `Finding your level (${ratedAttempts}/${FINDING_LEVEL_ATTEMPTS})`;
  }
  return `Level ${Math.round(level)}`;
}

/** Today's fixed daily position for a chess-mix. */
export function ChessTodayScreen({
  itemKey,
  onHome,
  onTrack,
}: {
  itemKey: string;
  onHome: () => void;
  onTrack: (track: TrackId) => void;
}) {
  const state = useLearning();
  const deck = state.deck;
  const [tried, setTried] = useState(false);

  useEffect(() => {
    void state.sync().finally(() => setTried(true));
  }, []);

  const mix = deck?.chess_mixes?.find((m) => m.key === itemKey) ?? null;
  const trackInfo = mix ? deck?.tracks.find((t) => t.id === mix.track) : undefined;
  const shownAt = useRef(Date.now());
  const recordedRef = useRef(false);

  const header = (
    <header class="top">
      <span class="header-start">
        <HomeButton onHome={onHome} />
        {mix ? (
          <button type="button" class="text-button track-link" onClick={() => onTrack(mix.track)}>
            {trackInfo?.icon ? <TrackIcon icon={trackInfo.icon} size={16} /> : null}
            {trackInfo?.name ?? "Chess"}
          </button>
        ) : (
          <span class="track-title">Today's position</span>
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
          <p class="muted">{tried ? "Couldn't load today's position." : "Loading…"}</p>
        </main>
      </div>
    );
  }

  if (!mix?.today) {
    return (
      <div class="learn">
        {header}
        <main class="learn-content">
          <p class="muted">There is no position of the day available right now.</p>
          <button type="button" class="pill" onClick={mix ? () => onTrack(mix.track) : onHome}>
            Back
          </button>
        </main>
      </div>
    );
  }

  const today = mix.today;
  const pos = today.position;
  const side = useMemo(() => positionSide(pos), [pos.fen, pos.moves]);
  const [levelBefore] = useState(() => localChessLevel(deck, mix, state.attempts));

  const handleComplete = (result: LineResult) => {
    if (recordedRef.current) return;
    recordedRef.current = true;
    learning().record({
      id: newId(),
      item: mix.key,
      answered_at: Date.now(),
      duration_ms: Date.now() - shownAt.current,
      rating: result.rating,
      seed: pos.seed,
    });
  };

  return (
    <div class="learn">
      {header}
      <main class="learn-content">
        <p class="learn-count muted">
          Today's position
          {today.done ? " · Done earlier today" : ""}
        </p>
        <ChessLinePlayer
          key={`today:${today.date}:${pos.seed}`}
          fen={pos.fen}
          setupUci={pos.moves[0] ?? null}
          movesUci={pos.moves.slice(1)}
          goal="best"
          side={side}
          evaluations={mix.evaluations}
          onComplete={handleComplete}
          renderDone={(result) => {
            const solved = result.rating !== "again";
            const countsForLevel = !today.done && !today.seen_before;
            const nextLevel = !countsForLevel
              ? levelBefore.level
              : stepLevel(levelBefore.level, levelBefore.ratedAttempts, pos.rating, solved);
            const delta = Math.round(nextLevel) - Math.round(levelBefore.level);
            const levelNote =
              levelBefore.ratedAttempts + (countsForLevel ? 1 : 0) < FINDING_LEVEL_ATTEMPTS
                ? `Finding your level (${levelBefore.ratedAttempts + (countsForLevel ? 1 : 0)}/${FINDING_LEVEL_ATTEMPTS})`
                : delta === 0
                  ? `Level ${Math.round(nextLevel)} (unchanged)`
                  : `Level ${Math.round(nextLevel)} (${delta > 0 ? `+${delta}` : delta})`;
            return (
              <section class={`learn-answer ${solved ? "right" : "wrong"}`} aria-label="Result">
                <p class="learn-verdict">
                  {solved ? "✓ Solved" : "✗ Missed"} · Pattern: {pos.pool_title}
                </p>
                <p class="muted">{levelNote}</p>
                <Markdown text={pos.explanation} class="muted" />
                <button type="button" class="pill primary wide" onClick={() => onTrack(mix.track)}>
                  Done
                </button>
              </section>
            );
          }}
        />
      </main>
    </div>
  );
}

/** Endless mixed puzzles run for a chess-mix item. */
export function ChessPuzzlesScreen({
  itemKey,
  onHome,
  onTrack,
}: {
  itemKey: string;
  onHome: () => void;
  onTrack: (track: TrackId) => void;
}) {
  const state = useLearning();
  const deck = state.deck;
  const [tried, setTried] = useState(false);

  useEffect(() => {
    void state.sync().finally(() => setTried(true));
  }, []);

  const mix = deck?.chess_mixes?.find((m) => m.key === itemKey) ?? null;
  const trackInfo = mix ? deck?.tracks.find((t) => t.id === mix.track) : undefined;

  const header = (
    <header class="top">
      <span class="header-start">
        <HomeButton onHome={onHome} />
        {mix ? (
          <button type="button" class="text-button track-link" onClick={() => onTrack(mix.track)}>
            {trackInfo?.icon ? <TrackIcon icon={trackInfo.icon} size={16} /> : null}
            {trackInfo?.name ?? "Chess"}
          </button>
        ) : (
          <span class="track-title">Puzzles</span>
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
          <p class="muted">{tried ? "Couldn't load puzzles." : "Loading…"}</p>
        </main>
      </div>
    );
  }

  if (!mix || mix.positions.length === 0) {
    return (
      <div class="learn">
        {header}
        <main class="learn-content">
          <p class="muted">No puzzles available in this mix.</p>
          <button type="button" class="pill" onClick={mix ? () => onTrack(mix.track) : onHome}>
            Back
          </button>
        </main>
      </div>
    );
  }

  return (
    <div class="learn">
      {header}
      <main class="learn-content">
        <MixRun deck={deck} mix={mix} onStop={() => onTrack(mix.track)} />
      </main>
    </div>
  );
}

function MixRun({
  deck,
  mix,
  onStop,
}: {
  deck: NonNullable<ReturnType<typeof useLearning>["deck"]>;
  mix: DeckChessMix;
  onStop: () => void;
}) {
  const state = useLearning();
  const initialLevel = localChessLevel(deck, mix, state.attempts);
  const seenInRunRef = useRef<Set<number>>(new Set());
  const lastPoolRef = useRef<string | null>(null);
  const [solvedCount, setSolvedCount] = useState(0);
  const [doneCount, setDoneCount] = useState(0);
  const [runIndex, setRunIndex] = useState(0);
  const [current, setCurrent] = useState<DeckMixPosition | null>(() =>
    nextMixPosition(mix, state.attempts, initialLevel.level, seenInRunRef.current, null),
  );
  // Those drawn with the puzzle on screen: a sync can replace the deck part-way, with evaluations
  // for other puzzles than this one.
  const [evaluations, setEvaluations] = useState(mix.evaluations);
  const [beforeLevel, setBeforeLevel] = useState(initialLevel);
  const [afterLevel, setAfterLevel] = useState<{ level: number; ratedAttempts: number } | null>(
    null,
  );
  const shownAt = useRef(Date.now());
  const recordedKeyRef = useRef<string | null>(null);

  const side = useMemo(
    () => (current ? positionSide(current) : "white"),
    [current?.fen, current?.moves],
  );

  if (!current) {
    return (
      <section class="learn-done">
        <h2>No more puzzles right now</h2>
        <button type="button" class="pill primary" onClick={onStop}>
          Back
        </button>
      </section>
    );
  }

  const puzzleInstanceKey = `${runIndex}:${current.seed}`;

  const handleComplete = (result: LineResult) => {
    if (recordedKeyRef.current === puzzleInstanceKey) return;
    recordedKeyRef.current = puzzleInstanceKey;

    const solved = result.rating !== "again";
    const before = localChessLevel(deck, mix, learning().attempts);
    setBeforeLevel(before);

    learning().record({
      id: newId(),
      item: mix.key,
      answered_at: Date.now(),
      duration_ms: Date.now() - shownAt.current,
      rating: result.rating,
      seed: current.seed,
    });

    const after = localChessLevel(deck, mix, learning().attempts);
    setAfterLevel(after);
    seenInRunRef.current.add(current.seed);
    lastPoolRef.current = current.pool_key;
    setDoneCount((n) => n + 1);
    if (solved) setSolvedCount((n) => n + 1);
  };

  const handleNext = () => {
    const latestDeck = learning().deck ?? deck;
    const latestMix = latestDeck.chess_mixes?.find((m) => m.key === mix.key) ?? mix;
    const liveLevel = localChessLevel(latestDeck, latestMix, learning().attempts);
    const next = nextMixPosition(
      latestMix,
      learning().attempts,
      liveLevel.level,
      seenInRunRef.current,
      lastPoolRef.current,
    );
    setBeforeLevel(liveLevel);
    setAfterLevel(null);
    shownAt.current = Date.now();
    setRunIndex((i) => i + 1);
    setCurrent(next);
    setEvaluations(latestMix.evaluations);
  };

  const displayedLevel = afterLevel ?? localChessLevel(deck, mix, state.attempts);

  return (
    <>
      <div class="chess-board-bar">
        <p class="learn-count muted">
          {levelLabel(displayedLevel.level, displayedLevel.ratedAttempts)}
          {doneCount > 0 ? ` · ${solvedCount}/${doneCount} solved` : ""}
        </p>
        <button type="button" class="chess-flip-btn" onClick={onStop}>
          Stop
        </button>
      </div>

      <ChessLinePlayer
        key={puzzleInstanceKey}
        fen={current.fen}
        setupUci={current.moves[0] ?? null}
        movesUci={current.moves.slice(1)}
        goal="best"
        side={side}
        evaluations={evaluations}
        onComplete={handleComplete}
        renderDone={(result) => {
          const solved = result.rating !== "again";
          const after = afterLevel ?? displayedLevel;
          const delta = Math.round(after.level) - Math.round(beforeLevel.level);
          const movedText =
            after.ratedAttempts < FINDING_LEVEL_ATTEMPTS
              ? `Finding your level (${after.ratedAttempts}/${FINDING_LEVEL_ATTEMPTS})`
              : delta > 0
                ? `Level moved up to ${Math.round(after.level)} (+${delta})`
                : delta < 0
                  ? `Level moved down to ${Math.round(after.level)} (${delta})`
                  : `Level stayed at ${Math.round(after.level)}`;
          return (
            <section
              class={`learn-answer ${solved ? "right" : "wrong"}`}
              aria-label="Puzzle result"
            >
              <p class="learn-verdict">
                {solved ? "✓ Solved" : "✗ Missed"} · Pattern: {current.pool_title}
              </p>
              <p class="muted">{movedText}</p>
              <Markdown text={current.explanation} class="muted" />
              <div class="learn-choice-after">
                <button type="button" class="pill primary" onClick={handleNext}>
                  Next
                </button>
                <button type="button" class="pill" onClick={onStop}>
                  Stop
                </button>
              </div>
            </section>
          );
        }}
      />
    </>
  );
}
