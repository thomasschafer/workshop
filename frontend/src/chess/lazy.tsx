// Tiny lazy wrappers around `./bundle` so importing these in practice.tsx, lesson.tsx or shell.tsx
// keeps `chess.js` and the 12 piece SVGs completely out of the main bundle until first shown.

import { useEffect, useState } from "preact/hooks";
import type { DeckLessonCheck } from "../learning/types";
import type { TrackId } from "../tracks/types";
import type { ChessItemViewProps } from "./ChessItemView";
import type { Side, Strength } from "./types";

type ChessBundle = typeof import("./bundle");

let loadedBundle: ChessBundle | null = null;

function useChessBundle(): { bundle: ChessBundle | null; failed: boolean } {
  const [bundle, setBundle] = useState<ChessBundle | null>(() => loadedBundle);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (bundle) return;
    let cancelled = false;
    import("./bundle").then(
      (mod) => {
        loadedBundle = mod;
        if (!cancelled) setBundle(mod);
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [bundle]);

  return { bundle, failed };
}

export function LazyChessDiagram({ body }: { body: string }) {
  const { bundle, failed } = useChessBundle();
  if (failed) return <p class="error-text">Couldn't load the chess board.</p>;
  if (!bundle) return <p class="muted">Loading board…</p>;
  return <bundle.ChessDiagram body={body} />;
}

export function LazyChessItemView(props: ChessItemViewProps) {
  const { bundle, failed } = useChessBundle();
  if (failed) return <p class="error-text">Couldn't load the chess board.</p>;
  if (!bundle) return <p class="muted">Loading board…</p>;
  return <bundle.ChessItemView {...props} />;
}

export function LazyChessMoveCheck(props: {
  check: Extract<DeckLessonCheck, { play: string[] }>;
  answered: "right" | "wrong" | undefined;
  explain?: boolean;
  onComplete: (outcome: "right" | "wrong") => void;
}) {
  const { bundle, failed } = useChessBundle();
  if (failed) return <p class="error-text">Couldn't load the chess board.</p>;
  if (!bundle) return <p class="muted">Loading board…</p>;
  return <bundle.ChessMoveCheck {...props} />;
}

export function LazyChessTodayScreen(props: {
  itemKey: string;
  onHome: () => void;
  onTrack: (track: TrackId) => void;
}) {
  const { bundle, failed } = useChessBundle();
  if (failed) return <p class="error-text">Couldn't load today's position.</p>;
  if (!bundle) return <p class="muted">Loading…</p>;
  return <bundle.ChessTodayScreen {...props} />;
}

export function LazyChessPuzzlesScreen(props: {
  itemKey: string;
  onHome: () => void;
  onTrack: (track: TrackId) => void;
}) {
  const { bundle, failed } = useChessBundle();
  if (failed) return <p class="error-text">Couldn't load puzzles.</p>;
  if (!bundle) return <p class="muted">Loading…</p>;
  return <bundle.ChessPuzzlesScreen {...props} />;
}

export function LazyChessPlayScreen(props: {
  itemKey: string;
  hasChessEngine: boolean;
  onHome: () => void;
  onTrack: (track: TrackId) => void;
}) {
  const { bundle, failed } = useChessBundle();
  if (failed) return <p class="error-text">Couldn't load play screen.</p>;
  if (!bundle) return <p class="muted">Loading…</p>;
  return <bundle.ChessPlayScreen {...props} />;
}

export function LazyChessPlayOnScreen(props: {
  fen: string;
  side: Side;
  initialStrength: Strength;
  hasChessEngine: boolean;
  onHome: () => void;
  onBack: () => void;
}) {
  const { bundle, failed } = useChessBundle();
  if (failed) return <p class="error-text">Couldn't load play screen.</p>;
  if (!bundle) return <p class="muted">Loading…</p>;
  return <bundle.ChessPlayOnScreen {...props} />;
}
