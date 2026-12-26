import { useEffect, useState } from "preact/hooks";
import { errorMessage } from "../errors";
import { Loading, Page } from "../progress/page";
import { packApi } from "./api";
import { FlaggedCards } from "./flagged";
import { ImportForm } from "./import";
import "./pack.css";
import { authorHomeSummary } from "./status";
import type { AuthorStatus, PackShown } from "./types";

/**
 * The packs: link to the author screen, items flagged as wrong, questions waiting as drafts, and
 * adding more.
 */
export function PackScreen({
  onHome,
  onOpenAuthor,
}: {
  onHome: () => void;
  onOpenAuthor: () => void;
}) {
  const [packs, setPacks] = useState<PackShown[] | null>(null);
  const [author, setAuthor] = useState<AuthorStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setError(null);
    packApi.packs().then(
      (loaded) => {
        if (!cancelled) setPacks(loaded);
      },
      (e: unknown) => {
        if (!cancelled) setError(errorMessage(e));
      },
    );
    packApi.author().then(
      (status) => {
        if (!cancelled) setAuthor(status);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);
  const drafts = packs?.flatMap((pack) => pack.drafts) ?? [];
  return (
    <Page title="Packs" onHome={onHome} roomy>
      <section aria-labelledby="author-heading" class="pack-section">
        <h2 id="author-heading" class="tracks-heading">
          Author
        </h2>
        <button type="button" class="home-link" onClick={onOpenAuthor}>
          <span class="home-link-name">Author</span>
          <span class="home-link-summary">
            {author ? authorHomeSummary(author) : "Status, questions, notes and run history"}
          </span>
        </button>
      </section>
      <FlaggedCards />
      {packs === null ? (
        <Loading error={error} onRetry={() => setAttempt((n) => n + 1)} />
      ) : (
        <>
          <section aria-labelledby="drafts-heading" class="pack-section">
            <h2 id="drafts-heading" class="tracks-heading">
              Drafts
            </h2>
            {drafts.length === 0 ? (
              <p class="empty">No drafts. Questions you add wait here for the author.</p>
            ) : (
              <ul class="progress-list" aria-label="Drafts">
                {drafts.map((draft) => (
                  <li key={draft.path} class="progress-row">
                    <span>{draft.text}</span>
                    <span class="muted">
                      {draft.source ? `${draft.source} · ` : ""}
                      {draft.added ?? ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="import-heading" class="pack-section">
            <h2 id="import-heading" class="tracks-heading">
              Add a question
            </h2>
            <ImportForm packs={packs} onImported={() => setAttempt((n) => n + 1)} />
          </section>
        </>
      )}
    </Page>
  );
}
