import { request } from "../api";
import type { AuthorStatus, Draft, PackShown, RunRecord } from "./types";

export const packApi = {
  author: () => request<AuthorStatus>("GET", "/author"),
  topUp: () => request<AuthorStatus>("POST", "/author/run"),
  pause: () => request<AuthorStatus>("POST", "/author/pause"),
  resume: () => request<AuthorStatus>("POST", "/author/resume"),
  history: () => request<{ history: RunRecord[] }>("GET", "/author/history").then((r) => r.history),
  setNotes: (pack: string, notes: string) =>
    request<AuthorStatus>("PUT", `/author/notes/${encodeURIComponent(pack)}`, { notes }),
  decide: (id: string, approve: boolean) =>
    request<{ commit: string | null; status: AuthorStatus }>(
      "POST",
      `/author/queue/${encodeURIComponent(id)}`,
      { approve },
    ),
  answer: (id: string, answer: string) =>
    request<AuthorStatus>("POST", `/author/questions/${encodeURIComponent(id)}`, { answer }),
  dismissQuestion: (id: string) =>
    request<AuthorStatus>("POST", `/author/questions/${encodeURIComponent(id)}/dismiss`),
  dismissAllQuestions: () => request<AuthorStatus>("POST", "/author/questions/dismiss-all"),
  packs: () => request<{ packs: PackShown[] }>("GET", "/packs").then((r) => r.packs),
  import: (body: {
    pack: string;
    text: string;
    source: string | null;
    skills: string[];
    kind: string | null;
  }) => request<{ draft: Draft; commit: string | null }>("POST", "/packs/import", body),
};
