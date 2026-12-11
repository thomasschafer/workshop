import type { AuthorStatus, PackAuthorState, RunRecord, RunTrigger } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function clockTime(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Formats when the next scheduled check is due in plain words relative to `now`. */
export function formatNextCheck(nextAt: number, now: number): string {
  if (nextAt <= now) return "due now";
  const next = new Date(nextAt);
  const today = new Date(now);
  const time = clockTime(next);
  const diffDays = Math.round((startOfDay(next) - startOfDay(today)) / DAY_MS);
  if (diffDays === 0) {
    return next.getHours() < 5 ? `tonight at ${time}` : `today at ${time}`;
  }
  if (diffDays === 1) {
    return next.getHours() < 5 ? `tonight at ${time}` : `tomorrow at ${time}`;
  }
  const day = next.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  return `${day} at ${time}`;
}

/** Puts a pack's pacing numbers into plain words for the Author screen. */
export function packPacingText(
  pack: PackAuthorState,
  status: Pick<AuthorStatus, "running" | "scheduled" | "paused" | "pace_weeks" | "schedule">,
  now: number,
): string {
  if (pack.error) return `Couldn't read this pack: ${pack.error}`;
  const p = pack.pacing;
  if (!p) return "";
  const untried =
    p.untried === 1 ? "1 item you haven't tried" : `${p.untried} items you haven't tried`;
  if (status.pace_weeks === 0) {
    return `${untried}.`;
  }
  if (p.running_low) {
    if (status.running) {
      return `Running low: ${untried}.`;
    }
    if (status.paused) {
      return `Running low: ${untried} (fewer than ${p.threshold}). Scheduled runs are paused.`;
    }
    if (!status.scheduled) {
      return `Running low: ${untried} (fewer than ${p.threshold}).`;
    }
    const next = status.schedule ? formatNextCheck(status.schedule.next_at, now) : null;
    return next
      ? `Running low: ${untried}. It'll write more at its next check, ${next}.`
      : `Running low: ${untried}.`;
  }
  if (p.weeks_left !== null) {
    const weeks = Math.round(p.weeks_left);
    const weeksText = weeks <= 1 ? "about 1 week" : `about ${weeks} weeks`;
    const limitText = p.pace_weeks === 1 ? "1 week's worth" : `${p.pace_weeks} weeks' worth`;
    return `Waiting: ${untried}, ${weeksText} at the pace you've been starting new ones. It writes more once fewer than ${limitText} are left.`;
  }
  return `Waiting: ${untried}, and you haven't started any new ones in the last 4 weeks. It writes more once fewer than ${p.threshold} are left.`;
}

/** Top-level status line when the author is running, paused, unscheduled, or unpaced. */
export function authorHeadline(status: AuthorStatus, now: number): string | null {
  if (status.unavailable) return status.unavailable;
  if (status.running) return "Running: writing new items now…";
  if (status.paused) {
    return "Paused: scheduled runs won't happen until you resume them. Top up now still works.";
  }
  if (!status.scheduled) {
    return "Scheduled runs are off in your config. Use Top up now whenever you want more items.";
  }
  if (status.pace_weeks === 0) {
    const cadence = status.schedule
      ? `${status.schedule.every}${status.schedule.after ? `, after ${status.schedule.after}` : ""}`
      : "on its schedule";
    const next = status.schedule ? formatNextCheck(status.schedule.next_at, now) : null;
    return next
      ? `Pacing is off: it writes more ${cadence}. Next run: ${next}.`
      : `Pacing is off: it writes more ${cadence}.`;
  }
  return null;
}

/** Short summary shown on the home screen's Author row and on the Packs screen's link. */
export function authorHomeSummary(status: AuthorStatus): string {
  if (status.running) return "Writing new items…";
  if (status.unavailable) return "Needs a pack of your own";
  const unanswered = status.questions.filter((q) => q.answer === null).length;
  const queued = status.queue.length;
  const parts: string[] = [];
  if (status.paused) parts.push("Paused");
  if (unanswered > 0) parts.push(unanswered === 1 ? "1 question" : `${unanswered} questions`);
  if (queued > 0) {
    parts.push(queued === 1 ? "1 waiting for approval" : `${queued} waiting for approval`);
  }
  if (parts.length > 0) return parts.join(" · ");
  if (!status.scheduled) return "Scheduled runs off";
  if (status.pace_weeks === 0) {
    return status.schedule ? `Pacing off · runs ${status.schedule.every}` : "Pacing off";
  }
  const paced = status.packs.filter((p) => p.pacing !== null);
  if (paced.some((p) => p.pacing?.running_low)) {
    return "Running low: will write at next check";
  }
  if (paced.length > 0) return "Waiting: plenty to practise";
  return "Writes new items for your packs";
}

/** Short timestamp for a run in history. */
export function formatRunWhen(startedAt: number, now: number): string {
  const date = new Date(startedAt);
  const today = new Date(now);
  const time = clockTime(date);
  const diffDays = Math.round((startOfDay(today) - startOfDay(date)) / DAY_MS);
  if (diffDays === 0) return `Today, ${time}`;
  if (diffDays === 1) return `Yesterday, ${time}`;
  const sameYear = date.getFullYear() === today.getFullYear();
  const day = date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  return `${day}, ${time}`;
}

/** One-line outcome of a past run for its collapsed summary row. */
export function formatRunOutcome(run: RunRecord): { text: string; isError: boolean } {
  if (run.error) {
    const first = run.error.split("\n")[0]?.trim() || run.error;
    return { text: `Failed: ${first}`, isError: true };
  }
  const parts: string[] = [run.added.length === 1 ? "1 added" : `${run.added.length} added`];
  if (run.linked.length > 0) parts.push(`${run.linked.length} linked`);
  if (run.queued.length > 0) parts.push(`${run.queued.length} waiting`);
  return { text: parts.join(", "), isError: false };
}

export function formatRunTrigger(trigger: RunTrigger | null | undefined): string | null {
  switch (trigger) {
    case "scheduled":
      return "Scheduled";
    case "app":
      return "From the app";
    case "command":
      return "From the command";
    default:
      return null;
  }
}

export function formatRunDuration(startedAt: number, finishedAt: number): string | null {
  if (finishedAt <= startedAt) return null;
  const seconds = Math.round((finishedAt - startedAt) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem > 0 ? `${minutes}m ${rem}s` : `${minutes}m`;
}
