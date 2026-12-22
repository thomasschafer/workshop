// Accessible, phone-first chess board component with tap-to-move, drag-and-drop (piece lifted
// above touch finger, target square highlighted), keyboard navigation, promotion picker,
// arrows/marked squares, flip control, and 150ms move animations respecting prefers-reduced-motion.

import { Chess, type Move as ChessJsMove, type Square } from "chess.js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { PIECE_SRC, type PieceCode, pieceCode, pieceName } from "./pieces";
import type { Side } from "./types";
import "./chess.css";

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
const RANKS = ["8", "7", "6", "5", "4", "3", "2", "1"] as const;

export interface BoardArrow {
  from: string;
  to: string;
  tone?: "accent" | "ok" | "warn";
}

export interface BoardProps {
  /** Current position FEN. */
  fen: string;
  /** Default board orientation (the learner's side). Can be flipped locally with the Flip button. */
  orientation?: Side;
  /** Whether the user can move pieces (restricted to `movableColor` when set). */
  interactive?: boolean;
  /** Restricts moves to this side when interactive; omit to allow whoever is to move. */
  movableColor?: Side | "both";
  /** Last move played, to highlight its origin and target squares and animate the piece slide. */
  lastMove?: { from: string; to: string } | null;
  /** Arrows to draw over the board, either `"e2e4"` strings or `{ from, to, tone }` objects. */
  arrows?: readonly (string | BoardArrow)[];
  /** Highlighted squares, e.g. `"d5"` (for diagrams or hints). */
  markedSquares?: readonly string[];
  /** Called when the user makes a legal move (after promotion choice if needed). */
  onMove?: (move: {
    from: string;
    to: string;
    promotion?: "q" | "r" | "b" | "n";
    san: string;
    uci: string;
  }) => void;
  /** Optional announcement override (e.g. engine reply) spoken politely by the live region. */
  announcement?: string | null;
  /** Whether to show the Flip board control. Defaults to true. */
  showFlip?: boolean;
  /** Compact size for inline diagrams inside Markdown. */
  compact?: boolean;
  /** Accessible label for the board region. */
  label?: string;
}

interface DragState {
  from: Square;
  piece: PieceCode;
  pointerId: number;
  isTouch: boolean;
  startX: number;
  startY: number;
  clientX: number;
  clientY: number;
  dragging: boolean;
  wasSelectedBefore: boolean;
  overSquare: Square | null;
}

interface PendingPromotion {
  from: Square;
  to: Square;
  color: "w" | "b";
}

function squareCoords(square: string, flipped: boolean): { col: number; row: number } {
  const file = square.charCodeAt(0) - 97; // a=0..h=7
  const rank = Number(square[1]) - 1; // 1=0..8=7
  if (flipped) {
    return { col: 7 - file, row: rank };
  }
  return { col: file, row: 7 - rank };
}

function squareAtCoords(col: number, row: number, flipped: boolean): Square | null {
  if (col < 0 || col > 7 || row < 0 || row > 7) return null;
  const file = flipped ? 7 - col : col;
  const rank = flipped ? row : 7 - row;
  const f = FILES[file];
  const r = String(rank + 1);
  if (!f) return null;
  return `${f}${r}` as Square;
}

function isDarkSquare(square: string): boolean {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  return (file + rank) % 2 === 0;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function parseArrow(raw: string | BoardArrow): BoardArrow | null {
  if (typeof raw !== "string") return raw;
  const s = raw.trim().toLowerCase();
  if (!/^[a-h][1-8][a-h][1-8]$/.test(s)) return null;
  return { from: s.slice(0, 2), to: s.slice(2, 4), tone: "accent" };
}

export function Board({
  fen,
  orientation = "white",
  interactive = false,
  movableColor,
  lastMove = null,
  arrows = [],
  markedSquares = [],
  onMove,
  announcement = null,
  showFlip = true,
  compact = false,
  label = "Chess board",
}: BoardProps) {
  const [flipped, setFlipped] = useState(orientation === "black");
  useEffect(() => {
    setFlipped(orientation === "black");
  }, [orientation]);

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);

  const turnColor = chess.turn(); // "w" | "b"
  const canMoveSide = (color: "w" | "b"): boolean => {
    if (!interactive) return false;
    if (color !== turnColor) return false;
    if (!movableColor || movableColor === "both") return true;
    return (
      (movableColor === "white" && color === "w") || (movableColor === "black" && color === "b")
    );
  };

  const [selected, setSelected] = useState<Square | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;
  const [promotion, setPromotion] = useState<PendingPromotion | null>(null);
  const [liveMessage, setLiveMessage] = useState("");
  const [focusedSquare, setFocusedSquare] = useState<Square>(() =>
    orientation === "black" ? "e5" : "e4",
  );

  const boardRef = useRef<HTMLDivElement>(null);
  const squareRefs = useRef<Partial<Record<Square, HTMLButtonElement | null>>>({});
  const promoFirstRef = useRef<HTMLButtonElement>(null);
  const justDraggedRef = useRef(false);
  const skipClickSquareRef = useRef<Square | null>(null);
  const detachWindowDragRef = useRef<(() => void) | null>(null);
  const prevFenRef = useRef(fen);

  // Clear selection/drag/promotion when position or interactivity changes.
  useEffect(() => {
    detachWindowDragRef.current?.();
    setSelected(null);
    dragRef.current = null;
    setDrag(null);
    setPromotion(null);
  }, [fen, interactive]);

  useEffect(() => () => detachWindowDragRef.current?.(), []);

  // Announce external move updates politely.
  useEffect(() => {
    if (announcement) setLiveMessage(announcement);
  }, [announcement]);

  // Focus first promotion option when promotion picker opens.
  useEffect(() => {
    if (promotion) promoFirstRef.current?.focus();
  }, [promotion]);

  // Compute legal moves for selected square (or dragged square).
  const activeFrom = drag?.from ?? selected;
  const legalMovesFromActive = useMemo<ChessJsMove[]>(() => {
    if (!activeFrom || !interactive) return [];
    const piece = chess.get(activeFrom);
    if (!piece || !canMoveSide(piece.color)) return [];
    return chess.moves({ square: activeFrom, verbose: true });
  }, [chess, activeFrom, interactive, movableColor]);

  const legalTargets = useMemo(() => {
    const map = new Map<Square, ChessJsMove[]>();
    for (const mv of legalMovesFromActive) {
      const list = map.get(mv.to) ?? [];
      list.push(mv);
      map.set(mv.to, list);
    }
    return map;
  }, [legalMovesFromActive]);

  // Find checked king square, if any.
  const checkedKingSquare = useMemo<Square | null>(() => {
    if (!chess.inCheck()) return null;
    const grid = chess.board();
    for (const row of grid) {
      for (const cell of row) {
        if (cell && cell.type === "k" && cell.color === turnColor) {
          return cell.square;
        }
      }
    }
    return null;
  }, [chess, turnColor]);

  // Slide animation for non-dragged moves (150 ms, disabled when prefers-reduced-motion).
  const [animating, setAnimating] = useState<{
    to: Square;
    dxPct: number;
    dyPct: number;
    active: boolean;
  } | null>(null);

  useLayoutEffect(() => {
    const prev = prevFenRef.current;
    prevFenRef.current = fen;
    if (prev === fen) return;
    if (justDraggedRef.current) {
      justDraggedRef.current = false;
      setAnimating(null);
      return;
    }
    if (!lastMove || prefersReducedMotion()) {
      setAnimating(null);
      return;
    }
    const fromC = squareCoords(lastMove.from, flipped);
    const toC = squareCoords(lastMove.to, flipped);
    const dxPct = (fromC.col - toC.col) * 100;
    const dyPct = (fromC.row - toC.row) * 100;
    if (dxPct === 0 && dyPct === 0) return;

    setAnimating({ to: lastMove.to as Square, dxPct, dyPct, active: false });
    const raf = requestAnimationFrame(() => {
      setAnimating((cur) => (cur ? { ...cur, active: true } : null));
    });
    const timer = setTimeout(() => setAnimating(null), 180);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [fen, lastMove?.from, lastMove?.to, flipped]);

  const commitMove = (from: Square, to: Square, promo?: "q" | "r" | "b" | "n", viaDrag = false) => {
    const clone = new Chess(fen);
    const mv = clone.move(promo ? { from, to, promotion: promo } : { from, to });
    if (!mv) return;
    if (viaDrag) justDraggedRef.current = true;
    const sideWord = mv.color === "w" ? "White" : "Black";
    const checkSuffix = clone.isCheckmate() ? ", checkmate" : clone.inCheck() ? ", check" : "";
    setLiveMessage(`${sideWord} played ${mv.san}${checkSuffix}`);
    setSelected(null);
    setPromotion(null);
    onMove?.({
      from: mv.from,
      to: mv.to,
      ...(mv.promotion ? { promotion: mv.promotion as "q" | "r" | "b" | "n" } : {}),
      san: mv.san,
      uci: `${mv.from}${mv.to}${mv.promotion ?? ""}`,
    });
  };

  const attemptMove = (from: Square, to: Square, viaDrag = false) => {
    const candidates = chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
    if (candidates.length === 0) return false;
    if (candidates.some((m) => m.promotion)) {
      const piece = chess.get(from);
      if (piece) {
        if (viaDrag) justDraggedRef.current = true;
        setPromotion({ from, to, color: piece.color });
        return true;
      }
    }
    commitMove(from, to, undefined, viaDrag);
    return true;
  };

  const handleSquareActivate = (sq: Square) => {
    if (!interactive) return;
    if (promotion) return;

    if (selected) {
      if (sq === selected) {
        setSelected(null);
        return;
      }
      if (legalTargets.has(sq)) {
        attemptMove(selected, sq, false);
        return;
      }
    }

    const piece = chess.get(sq);
    if (piece && canMoveSide(piece.color)) {
      setSelected(sq);
      const count = chess.moves({ square: sq, verbose: true }).length;
      setLiveMessage(
        `Selected ${pieceName(piece.color, piece.type)} on ${sq}, ${count} legal ${count === 1 ? "move" : "moves"}`,
      );
    } else {
      setSelected(null);
    }
  };

  const squareFromClientPoint = (clientX: number, clientY: number): Square | null => {
    const el = boardRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return null;
    }
    const col = Math.floor(((clientX - rect.left) / rect.width) * 8);
    const row = Math.floor(((clientY - rect.top) / rect.height) * 8);
    return squareAtCoords(col, row, flipped);
  };

  const handlePointerDown = (sq: Square, e: PointerEvent) => {
    if (!interactive || promotion) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const piece = chess.get(sq);
    if (!piece || !canMoveSide(piece.color)) return;

    const wasSelectedBefore = selected === sq;
    setFocusedSquare(sq);
    if (!wasSelectedBefore) {
      setSelected(sq);
      const count = chess.moves({ square: sq, verbose: true }).length;
      setLiveMessage(
        `Selected ${pieceName(piece.color, piece.type)} on ${sq}, ${count} legal ${count === 1 ? "move" : "moves"}`,
      );
    }
    const initialDrag: DragState = {
      from: sq,
      piece: pieceCode(piece.color, piece.type),
      pointerId: e.pointerId,
      isTouch: e.pointerType === "touch",
      startX: e.clientX,
      startY: e.clientY,
      clientX: e.clientX,
      clientY: e.clientY,
      dragging: false,
      wasSelectedBefore,
      overSquare: sq,
    };
    dragRef.current = initialDrag;
    setDrag(initialDrag);

    // Attach window listeners synchronously so even same-tick taps and cross-browser drags
    // always see pointermove/pointerup without relying on ancestor `setPointerCapture`.
    detachWindowDragRef.current?.();
    const onMove = (ev: PointerEvent) => handleBoardPointerMove(ev);
    const onUp = (ev: PointerEvent) => finishDrag(ev, false);
    const onCancel = (ev: PointerEvent) => finishDrag(ev, true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    detachWindowDragRef.current = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      detachWindowDragRef.current = null;
    };
  };

  const handleBoardPointerMove = (e: PointerEvent) => {
    const current = dragRef.current;
    if (!current || e.pointerId !== current.pointerId) return;
    const dist = Math.hypot(e.clientX - current.startX, e.clientY - current.startY);
    const dragging = current.dragging || dist >= 6;
    const overSquare = dragging ? squareFromClientPoint(e.clientX, e.clientY) : current.overSquare;
    const next: DragState = {
      ...current,
      clientX: e.clientX,
      clientY: e.clientY,
      dragging,
      overSquare,
    };
    dragRef.current = next;
    setDrag(next);
  };

  const finishDrag = (e: PointerEvent, cancelled: boolean) => {
    const current = dragRef.current;
    if (!current || e.pointerId !== current.pointerId) return;
    detachWindowDragRef.current?.();
    dragRef.current = null;
    setDrag(null);
    if (cancelled) return;
    if (!current.dragging) {
      // Short tap on own piece: already handled selection in pointerdown; suppress only the
      // trailing click on this exact square so tapping a target square next always fires.
      if (current.wasSelectedBefore) {
        setSelected(null);
      }
      skipClickSquareRef.current = current.from;
      return;
    }
    skipClickSquareRef.current = current.from;
    const dropSq = squareFromClientPoint(e.clientX, e.clientY);
    if (dropSq && dropSq !== current.from) {
      const moved = attemptMove(current.from, dropSq, true);
      if (!moved) {
        setSelected(null);
      }
    }
  };

  const handleSquareKeyDown = (sq: Square, e: KeyboardEvent) => {
    const { col, row } = squareCoords(sq, flipped);
    let nextCol = col;
    let nextRow = row;
    switch (e.key) {
      case "ArrowUp":
        nextRow = Math.max(0, row - 1);
        break;
      case "ArrowDown":
        nextRow = Math.min(7, row + 1);
        break;
      case "ArrowLeft":
        nextCol = Math.max(0, col - 1);
        break;
      case "ArrowRight":
        nextCol = Math.min(7, col + 1);
        break;
      case "Home":
        nextCol = 0;
        break;
      case "End":
        nextCol = 7;
        break;
      case "Escape":
        if (promotion) {
          e.preventDefault();
          setPromotion(null);
        } else if (selected) {
          e.preventDefault();
          setSelected(null);
        }
        return;
      default:
        return;
    }
    e.preventDefault();
    const target = squareAtCoords(nextCol, nextRow, flipped);
    if (target) {
      setFocusedSquare(target);
      squareRefs.current[target]?.focus();
    }
  };

  const orderedFiles = flipped ? [...FILES].reverse() : [...FILES];
  const orderedRanks = flipped ? [...RANKS].reverse() : [...RANKS];
  const markedSet = useMemo(
    () => new Set(markedSquares.map((s) => s.toLowerCase())),
    [markedSquares],
  );
  const parsedArrows = useMemo(
    () => arrows.map(parseArrow).filter((a): a is BoardArrow => a !== null),
    [arrows],
  );

  // Compute drag ghost position relative to the board element.
  let dragGhostStyle: Record<string, string> | null = null;
  if (drag?.dragging && boardRef.current) {
    const rect = boardRef.current.getBoundingClientRect();
    const sqSize = rect.width / 8;
    const x = drag.clientX - rect.left;
    // Lift piece clearly above the finger on touch screens so the target square stays visible.
    const y = drag.clientY - rect.top - (drag.isTouch ? sqSize * 0.85 : 0);
    dragGhostStyle = {
      width: `${sqSize * 1.1}px`,
      height: `${sqSize * 1.1}px`,
      transform: `translate(${x}px, ${y}px) translate(-50%, -50%)`,
    };
  }

  return (
    <div class={`chess-board-wrap ${compact ? "compact" : ""}`}>
      <section
        ref={boardRef}
        class={`chess-board ${interactive ? "interactive" : ""}`}
        aria-label={label}
      >
        {orderedRanks.map((rank, rowIndex) =>
          orderedFiles.map((file, colIndex) => {
            const sq = `${file}${rank}` as Square;
            const piece = chess.get(sq);
            const dark = isDarkSquare(sq);
            const isLastMove = lastMove !== null && (lastMove.from === sq || lastMove.to === sq);
            const isSelected = selected === sq;
            const isCheck = checkedKingSquare === sq;
            const isMarked = markedSet.has(sq);
            const isLegal = legalTargets.has(sq);
            const isCapture =
              isLegal &&
              (piece !== undefined ||
                (legalTargets.get(sq)?.some((m) => m.isEnPassant()) ?? false));
            const isDragOver = drag?.dragging && drag.overSquare === sq;
            const isDraggingOrigin = drag?.dragging && drag.from === sq;
            const isMovablePiece = piece !== undefined && canMoveSide(piece.color);

            const code = piece ? pieceCode(piece.color, piece.type) : null;
            const nameParts = [sq, piece ? pieceName(piece.color, piece.type) : "empty"];
            if (isCheck) nameParts.push("in check");
            if (isSelected) nameParts.push("selected");
            if (isCapture) nameParts.push("legal capture");
            else if (isLegal) nameParts.push("legal move");

            const isAnimTarget = animating?.to === sq;
            const pieceStyle = isAnimTarget
              ? {
                  transform: animating.active
                    ? "translate(0%, 0%)"
                    : `translate(${animating.dxPct}%, ${animating.dyPct}%)`,
                }
              : undefined;

            return (
              <button
                key={sq}
                ref={(el) => {
                  squareRefs.current[sq] = el;
                }}
                type="button"
                class={[
                  "chess-sq",
                  dark ? "dark" : "light",
                  isLastMove ? "last-move" : "",
                  isSelected ? "selected" : "",
                  isCheck ? "check" : "",
                  isMarked ? "marked" : "",
                  isLegal ? (isCapture ? "legal-capture" : "legal-move") : "",
                  isDragOver ? "drag-over" : "",
                  isMovablePiece ? "movable" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                data-square={sq}
                aria-label={nameParts.join(", ")}
                aria-pressed={isSelected || undefined}
                tabIndex={sq === focusedSquare ? 0 : -1}
                onFocus={() => setFocusedSquare(sq)}
                onKeyDown={(e) => handleSquareKeyDown(sq, e)}
                onPointerDown={(e) => handlePointerDown(sq, e)}
                onClick={() => {
                  if (skipClickSquareRef.current === sq) {
                    skipClickSquareRef.current = null;
                    return;
                  }
                  skipClickSquareRef.current = null;
                  handleSquareActivate(sq);
                }}
              >
                {colIndex === 0 ? (
                  <span class="chess-coord chess-coord-rank" aria-hidden="true">
                    {rank}
                  </span>
                ) : null}
                {rowIndex === 7 ? (
                  <span class="chess-coord chess-coord-file" aria-hidden="true">
                    {file}
                  </span>
                ) : null}
                {code ? (
                  <img
                    src={PIECE_SRC[code]}
                    alt=""
                    aria-hidden="true"
                    draggable={false}
                    class={[
                      "chess-piece",
                      isDraggingOrigin ? "dragging-origin" : "",
                      isAnimTarget && animating.active ? "chess-piece-animating" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    style={pieceStyle}
                  />
                ) : null}
                {isLegal ? (
                  <span
                    class={isCapture ? "chess-target-ring" : "chess-target-dot"}
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            );
          }),
        )}

        {parsedArrows.length > 0 ? (
          <svg class="chess-arrows" viewBox="0 0 800 800" aria-hidden="true">
            <defs>
              {(["accent", "ok", "warn"] as const).map((tone) => (
                <marker
                  key={tone}
                  id={`chess-arrow-${tone}`}
                  viewBox="0 0 10 10"
                  refX="6"
                  refY="5"
                  markerWidth="4.2"
                  markerHeight="4.2"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" class={`chess-arrow-head ${tone}`} />
                </marker>
              ))}
            </defs>
            {parsedArrows.map((arrow) => {
              const a = squareCoords(arrow.from, flipped);
              const b = squareCoords(arrow.to, flipped);
              const x1 = a.col * 100 + 50;
              const y1 = a.row * 100 + 50;
              const x2 = b.col * 100 + 50;
              const y2 = b.row * 100 + 50;
              const dx = x2 - x1;
              const dy = y2 - y1;
              const len = Math.hypot(dx, dy);
              if (len < 1) return null;
              const shorten = 22;
              const ex = x2 - (dx / len) * shorten;
              const ey = y2 - (dy / len) * shorten;
              const tone = arrow.tone ?? "accent";
              return (
                <line
                  key={`${arrow.from}${arrow.to}${tone}`}
                  x1={x1}
                  y1={y1}
                  x2={ex}
                  y2={ey}
                  class={`chess-arrow-line ${tone}`}
                  marker-end={`url(#chess-arrow-${tone})`}
                />
              );
            })}
          </svg>
        ) : null}

        {dragGhostStyle && drag ? (
          <img
            src={PIECE_SRC[drag.piece]}
            alt=""
            aria-hidden="true"
            draggable={false}
            class="chess-drag-ghost"
            style={dragGhostStyle}
          />
        ) : null}

        {promotion ? (
          <div
            class="chess-promo-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Choose promotion piece"
            onClick={(e) => {
              if (e.target === e.currentTarget) setPromotion(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") setPromotion(null);
            }}
          >
            <div class="chess-promo-picker">
              {(
                [
                  ["q", "Queen"],
                  ["r", "Rook"],
                  ["b", "Bishop"],
                  ["n", "Knight"],
                ] as const
              ).map(([type, labelText], idx) => (
                <button
                  key={type}
                  {...(idx === 0 ? { ref: promoFirstRef } : {})}
                  type="button"
                  class="chess-promo-btn"
                  aria-label={`Promote to ${labelText.toLowerCase()}`}
                  onClick={() => commitMove(promotion.from, promotion.to, type, false)}
                >
                  <img
                    src={PIECE_SRC[pieceCode(promotion.color, type)]}
                    alt=""
                    aria-hidden="true"
                    draggable={false}
                  />
                  <span>{labelText}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {showFlip ? (
        <div class="chess-board-bar">
          <span class="chess-turn-badge muted">
            {turnColor === "w" ? "White to move" : "Black to move"}
          </span>
          <button
            type="button"
            class="chess-flip-btn"
            aria-pressed={flipped}
            onClick={() => setFlipped((f) => !f)}
          >
            Flip board
          </button>
        </div>
      ) : null}

      <div class="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </div>
    </div>
  );
}
