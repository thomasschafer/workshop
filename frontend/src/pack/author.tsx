import { useEffect, useState } from "preact/hooks";
import { errorMessage } from "../errors";
import { notificationsOn, notificationsUnavailable, turnNotificationsOn } from "../notifications";
import { Loading, Page } from "../progress/page";
import { packApi } from "./api";
import "./pack.css";
import {
  authorHeadline,
  formatNextCheck,
  formatRunDuration,
  formatRunOutcome,
  formatRunTrigger,
  formatRunWhen,
  packPacingText,
} from "./status";
import type { AuthorQuestion, AuthorStatus, PackAuthorState, RunRecord, Written } from "./types";

/** How often to ask how a run is going while it's running. */
const POLL_MS = 2000;

/**
 * The author's own screen: pacing status, pause/resume and top up, questions, standing notes per
 * pack, items waiting for approval, lesson requests, run history, and a prompt for notifications.
 */
export function AuthorScreen({ onHome }: { onHome: () => void }) {
  const [status, setStatus] = useState<AuthorStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    packApi.author().then(
      (next) => {
        if (!cancelled) setStatus(next);
      },
      (e: unknown) => {
        if (!cancelled) setError(errorMessage(e));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  // Refresh quietly when returning to the tab (for example after tapping a notification).
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        packApi.author().then(setStatus, () => {});
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  const running = status?.running ?? false;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      packApi.author().then(setStatus, (e: unknown) => setError(errorMessage(e)));
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [running]);

  const act = (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setSaid(null);
    action()
      .catch((e: unknown) => setError(errorMessage(e)))
      .finally(() => setBusy(false));
  };

  if (status === null) {
    return (
      <Page title="Author" onHome={onHome} roomy>
        <Loading error={error} onRetry={() => setAttempt((n) => n + 1)} />
      </Page>
    );
  }

  const now = Date.now();
  const headline = authorHeadline(status, now);
  const unansweredCount = status.questions.filter((q) => q.answer === null).length;
  const editablePacks = status.packs.filter((p) => !p.error);
  const showQuestionPack = status.packs.length > 1;
  const packNames = new Map(status.packs.map((p) => [p.id, p.name]));

  return (
    <Page title="Author" onHome={onHome} roomy>
      <section aria-labelledby="author-status-heading" class="pack-section">
        <h2 id="author-status-heading" class="tracks-heading">
          Status
        </h2>
        {headline ? (
          <p class={status.unavailable ? "muted" : "author-headline"}>{headline}</p>
        ) : null}
        {!status.unavailable && status.packs.length > 0 ? (
          <ul class="progress-list" aria-label="Pack pacing">
            {status.packs.map((pack) => (
              <li key={pack.id} class="progress-row">
                <span class="progress-row-title">{pack.name}</span>
                <span>{packPacingText(pack, status, now)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {!status.unavailable &&
        status.scheduled &&
        !status.paused &&
        status.pace_weeks > 0 &&
        status.schedule ? (
          <p class="muted">
            Checks {status.schedule.every}
            {status.schedule.after ? `, after ${status.schedule.after}` : ""}. Next check:{" "}
            {formatNextCheck(status.schedule.next_at, now)}.
          </p>
        ) : null}
        <p class="muted">
          {status.writer} writes up to {status.max_items} items for what you're weakest in, and{" "}
          {status.reviewer} solves each blind and reviews it. Each must pass its check.
        </p>
        <p class="muted">{status.reviewer_reason}</p>
      </section>

      {!status.unavailable ? (
        <div class="author-actions">
          <button
            type="button"
            class="pill primary"
            disabled={busy || running}
            onClick={() => act(() => packApi.topUp().then(setStatus))}
          >
            {running ? "Writing…" : "Top up now"}
          </button>
          {status.scheduled || status.paused ? (
            <button
              type="button"
              class="pill"
              disabled={busy}
              onClick={() =>
                act(() =>
                  (status.paused ? packApi.resume() : packApi.pause()).then((next) => {
                    setStatus(next);
                    setSaid(next.paused ? "Scheduled runs paused." : "Scheduled runs resumed.");
                  }),
                )
              }
            >
              {status.paused ? "Resume" : "Pause"}
            </button>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p class="error-text" role="alert">
          {error}
        </p>
      ) : null}
      {said ? (
        <p class="muted" role="status">
          {said}
        </p>
      ) : null}

      {status.questions.length > 0 ? (
        <section aria-labelledby="questions-heading" class="pack-section">
          <div class="author-section-header">
            <h2 id="questions-heading" class="tracks-heading">
              Questions
            </h2>
            {unansweredCount > 0 ? (
              <button
                type="button"
                class="text-button"
                disabled={busy}
                onClick={() =>
                  act(() =>
                    packApi.dismissAllQuestions().then((next) => {
                      setStatus(next);
                      setSaid("Dismissed unanswered questions.");
                    }),
                  )
                }
              >
                Dismiss all
              </button>
            ) : null}
          </div>
          <ul class="progress-list" aria-label="Questions">
            {status.questions.map((question) => (
              <QuestionRow
                key={question.id}
                question={question}
                packName={
                  showQuestionPack && question.pack
                    ? (packNames.get(question.pack) ?? question.pack)
                    : null
                }
                busy={busy}
                onAnswer={(answer) =>
                  act(() =>
                    packApi.answer(question.id, answer).then((next) => {
                      setStatus(next);
                      setSaid("Thanks: the next run will see your answer.");
                    }),
                  )
                }
                onDismiss={() =>
                  act(() =>
                    packApi.dismissQuestion(question.id).then((next) => {
                      setStatus(next);
                      setSaid("Question dismissed.");
                    }),
                  )
                }
              />
            ))}
          </ul>
        </section>
      ) : null}

      {editablePacks.length > 0 ? (
        <section aria-labelledby="notes-heading" class="pack-section">
          <h2 id="notes-heading" class="tracks-heading">
            Notes for the author
          </h2>
          <p class="muted">
            Standing guidance given to every run for that pack until you change it.
          </p>
          {editablePacks.map((pack) => (
            <PackNotes
              key={pack.id}
              pack={pack}
              busy={busy}
              onSave={(notes) =>
                act(() =>
                  packApi.setNotes(pack.id, notes).then((next) => {
                    setStatus(next);
                    setSaid(
                      notes.trim()
                        ? `Notes saved for ${pack.name}.`
                        : `Notes cleared for ${pack.name}.`,
                    );
                  }),
                )
              }
            />
          ))}
        </section>
      ) : null}

      <section aria-labelledby="queue-heading" class="pack-section">
        <h2 id="queue-heading" class="tracks-heading">
          Waiting for approval
        </h2>
        {status.queue.length === 0 ? (
          <p class="empty">Nothing is waiting.</p>
        ) : (
          <ul class="progress-list" aria-label="Waiting for approval">
            {status.queue.map(({ id, item }) => (
              <QueuedRow
                key={id}
                item={item}
                busy={busy}
                onDecide={(approve) =>
                  act(() =>
                    packApi.decide(id, approve).then(({ commit, status: next }) => {
                      setStatus(next);
                      setSaid(
                        approve
                          ? `Added to your pack${commit ? ` in commit ${commit}` : ""}.`
                          : "Turned down.",
                      );
                    }),
                  )
                }
              />
            ))}
          </ul>
        )}
      </section>

      {status.lesson_requests?.length ? (
        <section aria-labelledby="lesson-requests-heading" class="pack-section">
          <h2 id="lesson-requests-heading" class="tracks-heading">
            Lesson requests
          </h2>
          <ul class="progress-list" aria-label="Lesson requests">
            {status.lesson_requests.map((req) => (
              <li key={req.item} class="progress-row">
                <span class="progress-row-title">{req.label}</span>
                {req.skills.length > 0 ? <span class="muted">{req.skills.join(", ")}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="history-heading" class="pack-section">
        <h2 id="history-heading" class="tracks-heading">
          Run history
        </h2>
        {status.history.length === 0 ? (
          <p class="empty">No runs yet.</p>
        ) : (
          <ul class="progress-list" aria-label="Run history">
            {status.history.map((run, index) => (
              <RunHistoryRow
                key={`${run.started_at}-${run.pack ?? "none"}-${index}`}
                run={run}
                now={now}
              />
            ))}
          </ul>
        )}
      </section>

      <AuthorNotifications />
    </Page>
  );
}

function QuestionRow({
  question,
  packName,
  busy,
  onAnswer,
  onDismiss,
}: {
  question: AuthorQuestion;
  packName: string | null;
  busy: boolean;
  onAnswer: (answer: string) => void;
  onDismiss: () => void;
}) {
  const [draft, setDraft] = useState(question.answer ?? "");
  useEffect(() => {
    setDraft(question.answer ?? "");
  }, [question.answer]);

  const inputId = `answer-${question.id}`;
  const choices = question.choices ?? [];

  return (
    <li class="progress-row author-question">
      {packName ? <span class="progress-row-title">{packName}</span> : null}
      <span>{question.text}</span>
      {choices.length > 0 ? (
        <div class="author-choices">
          {choices.map((choice) => {
            const selected = question.answer === choice;
            return (
              <button
                key={choice}
                type="button"
                class={selected ? "pill primary" : "pill"}
                aria-pressed={selected}
                disabled={busy}
                onClick={() => onAnswer(choice)}
              >
                {choice}
              </button>
            );
          })}
        </div>
      ) : null}
      <form
        class="pack-answer"
        onSubmit={(event) => {
          event.preventDefault();
          onAnswer(draft);
        }}
      >
        <label class="visually-hidden" for={inputId}>
          Your answer
        </label>
        <input
          id={inputId}
          type="text"
          placeholder={choices.length > 0 ? "Or write your own…" : "Your answer"}
          value={draft}
          onInput={(event) => setDraft(event.currentTarget.value)}
        />
        <button type="submit" class="pill" disabled={busy || !draft.trim()}>
          {question.answer === null ? "Answer" : "Change"}
        </button>
      </form>
      <div class="author-question-footer">
        {question.answer !== null ? (
          <span class="muted">Answered: {question.answer}</span>
        ) : (
          <span />
        )}
        <button type="button" class="text-button" disabled={busy} onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    </li>
  );
}

function PackNotes({
  pack,
  busy,
  onSave,
}: {
  pack: PackAuthorState;
  busy: boolean;
  onSave: (notes: string) => void;
}) {
  const [draft, setDraft] = useState(pack.notes);
  useEffect(() => {
    setDraft(pack.notes);
  }, [pack.notes]);

  const dirty = draft.trim() !== pack.notes.trim();
  const inputId = `notes-${pack.id}`;

  return (
    <form
      class="progress-row author-notes-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(draft);
      }}
    >
      <label class="progress-row-title" for={inputId}>
        {pack.name}
      </label>
      <textarea
        id={inputId}
        rows={3}
        placeholder="For example: short items only for now, or more on graphs"
        value={draft}
        onInput={(event) => setDraft(event.currentTarget.value)}
      />
      <div class="author-notes-actions">
        <button type="submit" class="pill" disabled={busy || !dirty}>
          Save notes
        </button>
      </div>
    </form>
  );
}

function QueuedRow({
  item,
  busy,
  onDecide,
}: {
  item: Written;
  busy: boolean;
  onDecide: (approve: boolean) => void;
}) {
  const bundled = item.items ?? [];
  const linked = item.linked ?? [];
  return (
    <li class="progress-row">
      <span class="progress-row-title">{item.label}</span>
      <span class="muted">
        {item.path}
        {bundled.length > 0 ? ` · with ${bundled.length} items` : ""}
        {linked.length > 0 ? ` · links ${linked.length} existing` : ""}
      </span>
      {item.reason ? <span>{item.reason}</span> : null}
      <details>
        <summary class="muted">The item, and what they said</summary>
        {Object.entries(item.files).map(([path, text]) => (
          <pre key={path} class="pack-file">
            {text}
          </pre>
        ))}
        {bundled.map((child) => (
          <div key={child.path}>
            <p class="muted">{child.path}</p>
            {Object.entries(child.files).map(([path, text]) => (
              <pre key={path} class="pack-file">
                {text}
              </pre>
            ))}
          </div>
        ))}
        <ol class="pack-transcript">
          {item.transcript.map((turn, index) => (
            <li key={`${turn.who}-${index}`}>
              <span class="progress-row-title">
                {turn.who === "writer" ? "Writer" : "Reviewer"}
              </span>{" "}
              {turn.text}
            </li>
          ))}
        </ol>
      </details>
      <span class="learn-actions">
        <button type="button" class="pill" disabled={busy} onClick={() => onDecide(false)}>
          Turn down
        </button>
        <button type="button" class="pill primary" disabled={busy} onClick={() => onDecide(true)}>
          Approve
        </button>
      </span>
    </li>
  );
}

function RunHistoryRow({ run, now }: { run: RunRecord; now: number }) {
  const when = formatRunWhen(run.started_at, now);
  const packLabel = run.pack_name ?? run.pack;
  const outcome = formatRunOutcome(run);
  const trigger = formatRunTrigger(run.trigger);
  const duration = formatRunDuration(run.started_at, run.finished_at);
  const putBack = run.put_back ?? [];
  const meta = [trigger, duration ? `took ${duration}` : null].filter(Boolean).join(" · ");
  const hasItems =
    run.added.length > 0 ||
    run.linked.length > 0 ||
    run.queued.length > 0 ||
    run.dropped.length > 0 ||
    putBack.length > 0 ||
    run.questions.length > 0;

  return (
    <li class="progress-row author-run-row">
      <details class="author-run">
        <summary class="author-run-summary">
          <span class="author-run-when">{when}</span>
          {packLabel ? <span class="author-run-pack">{packLabel}</span> : null}
          <span
            class={outcome.isError ? "author-run-outcome error-text" : "author-run-outcome muted"}
          >
            {outcome.text}
          </span>
        </summary>
        <div class="author-run-details">
          {meta || run.commit ? (
            <p class="muted">
              {meta}
              {meta && run.commit ? " · " : ""}
              {run.commit ? (
                <>
                  commit <code>{run.commit}</code>
                </>
              ) : null}
            </p>
          ) : null}
          {run.error ? <p class="error-text">{run.error}</p> : null}
          {run.added.length > 0 ? (
            <div class="author-run-group">
              <span class="progress-row-title">Added</span>
              <ul>
                {run.added.map((item) => (
                  <li key={item.path}>
                    {item.label} <span class="muted">({item.path})</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {run.linked.length > 0 ? (
            <div class="author-run-group">
              <span class="progress-row-title">Linked</span>
              <ul>
                {run.linked.map((link) => (
                  <li key={link.path}>
                    {link.label} → {link.lesson}
                    {link.segment ? ` (segment ${link.segment})` : ""}{" "}
                    <span class="muted">({link.path})</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {run.queued.length > 0 ? (
            <div class="author-run-group">
              <span class="progress-row-title">Waiting for approval</span>
              <ul>
                {run.queued.map((item) => (
                  <li key={item.path}>
                    {item.label} <span class="muted">({item.path})</span>
                    {item.reason ? `: ${item.reason}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {run.dropped.length > 0 ? (
            <div class="author-run-group">
              <span class="progress-row-title">Left out</span>
              <ul>
                {run.dropped.map((item) => (
                  <li key={item.path}>
                    {item.label} <span class="muted">({item.path})</span>
                    {item.reason ? `: ${item.reason}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {putBack.length > 0 ? (
            <div class="author-run-group">
              <span class="progress-row-title">Put back</span>
              <ul>
                {putBack.map((path) => (
                  <li key={path}>
                    <code>{path}</code>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {run.questions.length > 0 ? (
            <div class="author-run-group">
              <span class="progress-row-title">Questions asked</span>
              <ul>
                {run.questions.map((q) => (
                  <li key={q.text}>
                    {q.text}
                    {q.choices?.length ? (
                      <span class="muted"> ({q.choices.join(" / ")})</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {!run.error && !hasItems ? <p class="muted">Nothing new this time.</p> : null}
        </div>
      </details>
    </li>
  );
}

/** Offers to turn notifications on when this device doesn't get them yet. */
function AuthorNotifications() {
  const unavailable = notificationsUnavailable();
  const [on, setOn] = useState<boolean | null>(unavailable === null ? null : false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (unavailable !== null) return;
    let cancelled = false;
    notificationsOn()
      .then((enabled) => {
        if (!cancelled) setOn(enabled);
      })
      .catch(() => {
        if (!cancelled) setOn(false);
      });
    return () => {
      cancelled = true;
    };
  }, [unavailable]);

  if (on === null || on === true) return null;

  if (unavailable !== null) {
    return (
      <section aria-label="Notifications" class="pack-section">
        <p class="muted">The author's questions arrive as notifications. {unavailable}</p>
      </section>
    );
  }

  const turnOn = async () => {
    setBusy(true);
    setError(null);
    try {
      await turnNotificationsOn();
      setOn(await notificationsOn().catch(() => true));
    } catch (e: unknown) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Notifications" class="pack-section author-notifications">
      <p class="muted">
        The author's questions arrive as notifications on devices that turn them on.
      </p>
      <div>
        <button type="button" class="pill" disabled={busy} onClick={() => void turnOn()}>
          {busy ? "Turning on…" : "Turn notifications on"}
        </button>
      </div>
      {error ? (
        <p class="error-text" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
