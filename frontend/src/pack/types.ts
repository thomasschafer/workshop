// Types mirror the packs' and author's routes in src/server/packs.rs and src/server/author.rs.

export interface Draft {
  id: string;
  path: string;
  source: string | null;
  skills: string[];
  kind: string | null;
  added: string | null;
  text: string;
}

export interface PackShown {
  id: string;
  name: string;
  /** Whether it can be changed: the sample pack is built in. */
  editable: boolean;
  skills: { id: string; name: string }[];
  drafts: Draft[];
}

export interface Turn {
  who: "writer" | "reviewer";
  text: string;
}

export interface Linked {
  path: string;
  id: string;
  label: string;
  lesson: string;
  segment: number | null;
  content: string;
}

export interface Written {
  path: string;
  id: string;
  label: string;
  skills: string[];
  /** Its files, by path in the pack. */
  files: Record<string, string>;
  from_draft: string | null;
  transcript: Turn[];
  reason: string | null;
  /** For a queued lesson, its accompanying items held with it until it's approved. */
  items?: Written[];
  /** For a queued lesson, existing items to link to it when it's approved. */
  linked?: Linked[];
}

export interface PackPacing {
  untried: number;
  total: number;
  started_last_28_days: number;
  pace: number;
  threshold: number;
  pace_weeks: number;
  weeks_left: number | null;
  running_low: boolean;
}

export interface PackAuthorState {
  id: string;
  name: string;
  notes: string;
  pacing: PackPacing | null;
  error?: string;
}

export type RunTrigger = "scheduled" | "app" | "command";

export interface RunItem {
  path: string;
  label: string;
  reason?: string | null;
}

export interface RunLink {
  path: string;
  label: string;
  lesson: string;
  segment?: number | null;
}

export interface AskedQuestion {
  text: string;
  choices?: string[];
}

export interface RunRecord {
  pack: string | null;
  pack_name?: string | null;
  started_at: number;
  finished_at: number;
  trigger?: RunTrigger | null;
  added: RunItem[];
  linked: RunLink[];
  queued: RunItem[];
  dropped: RunItem[];
  questions: AskedQuestion[];
  put_back?: string[];
  commit: string | null;
  error: string | null;
}

export interface AuthorQuestion {
  id: string;
  /** The pack the run that asked this question was for, if recorded. */
  pack?: string | null;
  text: string;
  choices: string[];
  asked_at: number;
  answer: string | null;
  told?: boolean;
  dismissed?: boolean;
}

export interface WaitingLessonRequest {
  item: string;
  label: string;
  skills: string[];
  requested_at: number;
}

export interface AuthorSchedule {
  /** Such as "every day" or "every 7 days". */
  every: string;
  /** The time of day it waits for, such as "02:00", on the server's clock. */
  after: string | null;
  /** When the next check is due, in milliseconds since 1970. */
  next_at: number;
}

export interface AuthorStatus {
  running: boolean;
  /** Whether scheduled runs are turned on in config. */
  scheduled: boolean;
  /** Whether scheduled runs are paused by the learner. */
  paused: boolean;
  /** Configured `pace_weeks` (0 means pacing is off). */
  pace_weeks: number;
  /** When the server runs the author by itself, if it's scheduled to. */
  schedule: AuthorSchedule | null;
  /** Why the author can't run, if it can't. */
  unavailable: string | null;
  writer: string;
  reviewer: string;
  /** Why the reviewer is the one it is, such as there being no other provider to use. */
  reviewer_reason: string;
  /** Whether the reviewer uses the writer's own provider. */
  reviewer_shares_provider: boolean;
  max_items: number;
  /** Each of the learner's packs, with its standing notes and pacing state. */
  packs: PackAuthorState[];
  /** Recent runs, newest first (at most 50). */
  history: RunRecord[];
  queue: { id: string; pack: string; at: number; item: Written }[];
  questions: AuthorQuestion[];
  lesson_requests?: WaitingLessonRequest[];
}
