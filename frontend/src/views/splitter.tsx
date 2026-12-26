import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import type { DevicePreference } from "../preferences";
import "./splitter.css";

/** The least and most of the width the side pane can take, so neither pane is lost. */
const LEAST = 0.2;
const MOST = 0.65;
/** How far an arrow key moves the divider. */
const NUDGE = 0.02;

const clamp = (share: number) => Math.min(MOST, Math.max(LEAST, share));

/**
 * A divider between a side pane and the rest of `panes`, to drag, or move with the arrow keys;
 * double-clicking it puts it back. The share of the width the side pane takes is kept on the
 * device, and given to the styles as `--side-share`.
 */
export function useSplit(kept: DevicePreference<number>, label: string) {
  const panes = useRef<HTMLDivElement>(null);
  const [share, setShare] = useState(() => clamp(kept.get()));
  const [dragging, setDragging] = useState(false);
  const keep = (next: number) => {
    const clamped = clamp(next);
    setShare(clamped);
    kept.set(clamped);
  };
  const divider = (
    // biome-ignore lint/a11y/useSemanticElements: an <hr> can't be focused and moved.
    <div
      class={`split-divider ${dragging ? "dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={`${label} width`}
      aria-valuemin={LEAST * 100}
      aria-valuemax={MOST * 100}
      aria-valuenow={Math.round(share * 100)}
      tabIndex={0}
      title="Drag to resize; double-click to reset"
      onPointerDown={(event) => {
        // The code beside it would otherwise take the drag as selecting text.
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
      }}
      onPointerMove={(event) => {
        const box = panes.current?.getBoundingClientRect();
        if (dragging && box) setShare(clamp((event.clientX - box.left) / box.width));
      }}
      onLostPointerCapture={() => {
        setDragging(false);
        kept.set(share);
      }}
      onDblClick={() => keep(kept.fallback)}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") keep(share - NUDGE);
        else if (event.key === "ArrowRight") keep(share + NUDGE);
        else return;
        event.preventDefault();
      }}
    />
  );
  return { panes, style: { "--side-share": String(share) }, divider };
}

/** Two panes side by side, with a divider between them. */
export function SplitPanes({
  share,
  side,
  sideLabel,
  children,
}: {
  share: DevicePreference<number>;
  side: ComponentChildren;
  /** What the side pane is, such as "Problem". */
  sideLabel: string;
  children: ComponentChildren;
}) {
  const { panes, style, divider } = useSplit(share, sideLabel);
  return (
    <div ref={panes} class="split-panes" style={style}>
      <aside class="split-side" aria-label={sideLabel}>
        {side}
      </aside>
      {divider}
      <div class="split-main">{children}</div>
    </div>
  );
}
