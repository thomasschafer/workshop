import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Turn } from "../api";
import { useMarkdown } from "../hooks/useMarkdown";
import type { SavedQuestions } from "../hooks/useSavedQuestions";
import { Modal } from "./modal";

/** A coach's reply, formatted. Links open in a new tab, so following one keeps Workshop open. */
function Reply({ text, writing = false }: { text: string; writing?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const render = useMarkdown();
  const html = render === null ? null : render(text);
  useEffect(() => {
    for (const link of ref.current?.querySelectorAll("a[href]") ?? []) {
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
    }
  }, [html]);
  const classes = `turn coach ${writing ? "writing" : ""}`;
  if (html === null) return <div class={classes}>{text}</div>;
  // Rendered from markdown with raw HTML escaped and unsafe links dropped.
  return <div ref={ref} class={`${classes} markdown`} dangerouslySetInnerHTML={{ __html: html }} />;
}

interface Props {
  turns: Turn[];
  models: string[];
  model: string;
  thinking: boolean;
  /** The reply so far, while it's being written. */
  partial: string;
  error: string | null;
  /** Whether the last message has no reply, and none is coming, so it can be asked again. */
  unanswered: boolean;
  draft: string;
  onDraft: (draft: string) => void;
  onModel: (model: string) => void;
  onSend: (text: string) => void;
  onCancel: () => void;
  onRetry: () => void;
  onClear: () => void;
  saved: SavedQuestions;
  /** What's said before the conversation starts, about what the coach can help with. */
  intro?: string;
}

export function DiscussView({
  turns,
  models,
  model,
  thinking,
  partial,
  error,
  unanswered,
  draft,
  onDraft,
  onModel,
  onSend,
  onCancel,
  onRetry,
  onClear,
  saved,
  intro = "Stuck? Ask about the puzzle, your code or your notes. The coach can see them all, won't edit anything, and won't give the answer away unless you ask.",
}: Props) {
  const end = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [showSaved, setShowSaved] = useState(false);
  const typed = draft.trim();
  const canSave = typed !== "" && !saved.questions.includes(typed);

  /** Puts a saved question in the field, after whatever's already there, to send or add to. */
  const use = (question: string) => {
    onDraft(typed ? `${draft.trimEnd()}\n\n${question}` : question);
    setShowSaved(false);
    field.current?.focus();
  };

  // Grows with what's written, up to the CSS max-height, beyond which it scrolls. Measuring
  // collapses the field for a moment, which can pull up anything scrolled to below it (WebKit
  // and Chrome on Android do), so their scroll positions are put back afterwards.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    const scrolled: [Element, number][] = [];
    for (let a = el.parentElement; a; a = a.parentElement) {
      if (a.scrollTop > 0) scrolled.push([a, a.scrollTop]);
    }
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
    for (const [a, top] of scrolled) a.scrollTop = top;
  }, [draft]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [turns.length, thinking, partial, error]);

  const send = (event?: Event) => {
    event?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    onDraft("");
    onSend(text);
  };

  return (
    <div class="pane discuss">
      <div class="discuss-header">
        <div class="segmented">
          {models.map((m) => (
            <button
              type="button"
              key={m}
              class={m === model ? "selected" : ""}
              onClick={() => onModel(m)}
            >
              {m}
            </button>
          ))}
        </div>
        {turns.length > 0 ? (
          <button type="button" class="text-button" onClick={onClear}>
            Clear
          </button>
        ) : null}
      </div>
      {turns.length === 0 ? <p class="muted">{intro}</p> : null}
      <div class="turns">
        {turns.map((t, i) =>
          t.speaker === "coach" ? (
            <Reply key={i} text={t.text} />
          ) : (
            <div key={i} class="turn user">
              {t.text}
            </div>
          ),
        )}
        {thinking ? (
          <div class="turn-thinking">
            {partial ? (
              <Reply text={partial} writing />
            ) : (
              <div class="turn coach muted">Thinking…</div>
            )}
            <button type="button" class="text-button turn-cancel" onClick={onCancel}>
              Cancel
            </button>
          </div>
        ) : null}
        {unanswered ? (
          <button type="button" class="text-button turn-retry" onClick={onRetry}>
            Retry
          </button>
        ) : null}
        {error ? <div class="error-text">{error}</div> : null}
        <div ref={end} />
      </div>
      <form class="discuss-input" onSubmit={send}>
        <textarea
          ref={field}
          value={draft}
          rows={1}
          onInput={(e) => onDraft((e.target as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          placeholder="Or type a question"
          enterkeyhint="send"
        />
        {turns.length === 0 ? (
          <div class="saved-questions-bar">
            {saved.questions.length > 0 ? (
              <button type="button" class="text-button" onClick={() => setShowSaved(true)}>
                Saved questions ({saved.questions.length})
              </button>
            ) : null}
            {canSave ? (
              <button type="button" class="text-button" onClick={() => saved.save(typed)}>
                Save question
              </button>
            ) : null}
          </div>
        ) : null}
        {showSaved && saved.questions.length > 0 ? (
          <Modal title="Saved questions" shape="sheet" onClose={() => setShowSaved(false)}>
            <ul class="saved-questions">
              {saved.questions.map((q) => (
                <li key={q}>
                  <button type="button" class="saved-question" onClick={() => use(q)}>
                    {q}
                  </button>
                  <button
                    type="button"
                    class="text-button forget"
                    aria-label={`Forget "${q}"`}
                    onClick={() => saved.forget(q)}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          </Modal>
        ) : null}
        {saved.error ? <div class="error-text">{saved.error}</div> : null}
      </form>
    </div>
  );
}
