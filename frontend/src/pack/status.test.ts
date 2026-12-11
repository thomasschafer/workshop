import { describe, expect, it } from "vitest";
import {
  authorHeadline,
  authorHomeSummary,
  formatNextCheck,
  formatRunDuration,
  formatRunOutcome,
  formatRunTrigger,
  formatRunWhen,
  packPacingText,
} from "./status";
import type { AuthorStatus, PackAuthorState, RunRecord } from "./types";

function baseStatus(overrides: Partial<AuthorStatus> = {}): AuthorStatus {
  return {
    running: false,
    scheduled: true,
    paused: false,
    pace_weeks: 2,
    schedule: {
      every: "every day",
      after: "02:00",
      next_at: new Date(2026, 11, 8, 2, 0).getTime(),
    },
    unavailable: null,
    writer: "opus with Claude Code",
    reviewer: "sol with Codex",
    reviewer_reason: "Chosen automatically.",
    reviewer_shares_provider: false,
    max_items: 5,
    packs: [],
    history: [],
    queue: [],
    questions: [],
    lesson_requests: [],
    ...overrides,
  };
}

function pack(overrides: Partial<PackAuthorState> = {}): PackAuthorState {
  return {
    id: "main",
    name: "Main",
    notes: "",
    pacing: {
      untried: 81,
      total: 120,
      started_last_28_days: 36,
      pace: 9,
      threshold: 18,
      pace_weeks: 2,
      weeks_left: 9,
      running_low: false,
    },
    ...overrides,
  };
}

describe("formatNextCheck", () => {
  const now = new Date(2026, 11, 7, 20, 0).getTime();

  it("says due now when the check time has passed", () => {
    expect(formatNextCheck(now - 1000, now)).toBe("due now");
  });

  it("says tonight for an overnight check early next morning", () => {
    const twoAm = new Date(2026, 11, 8, 2, 0).getTime();
    expect(formatNextCheck(twoAm, now)).toBe("tonight at 02:00");
  });

  it("says today or tomorrow for daytime checks", () => {
    const laterToday = new Date(2026, 11, 7, 22, 30).getTime();
    const tomorrowAfternoon = new Date(2026, 11, 8, 14, 0).getTime();
    expect(formatNextCheck(laterToday, now)).toBe("today at 22:30");
    expect(formatNextCheck(tomorrowAfternoon, now)).toBe("tomorrow at 14:00");
  });

  it("includes the date for checks further out", () => {
    const nextWeek = new Date(2026, 11, 14, 2, 0).getTime();
    expect(formatNextCheck(nextWeek, now)).toContain("at 02:00");
    expect(formatNextCheck(nextWeek, now)).not.toContain("tomorrow");
  });
});

describe("packPacingText", () => {
  const now = new Date(2026, 11, 7, 20, 0).getTime();

  it("describes waiting with weeks left at the learner's pace", () => {
    const text = packPacingText(pack(), baseStatus(), now);
    expect(text).toBe(
      "Waiting: 81 items you haven't tried, about 9 weeks at the pace you've been starting new ones. It writes more once fewer than 2 weeks' worth are left.",
    );
  });

  it("describes waiting when no new items were started in the last 4 weeks", () => {
    const p = pack({
      pacing: {
        untried: 12,
        total: 20,
        started_last_28_days: 0,
        pace: 0,
        threshold: 5,
        pace_weeks: 2,
        weeks_left: null,
        running_low: false,
      },
    });
    expect(packPacingText(p, baseStatus(), now)).toBe(
      "Waiting: 12 items you haven't tried, and you haven't started any new ones in the last 4 weeks. It writes more once fewer than 5 are left.",
    );
  });

  it("describes running low with the next scheduled check time", () => {
    const p = pack({
      pacing: {
        untried: 3,
        total: 20,
        started_last_28_days: 8,
        pace: 2,
        threshold: 5,
        pace_weeks: 2,
        weeks_left: 1.5,
        running_low: true,
      },
    });
    expect(packPacingText(p, baseStatus(), now)).toBe(
      "Running low: 3 items you haven't tried. It'll write more at its next check, tonight at 02:00.",
    );
  });

  it("mentions paused when running low while paused", () => {
    const p = pack({
      pacing: {
        untried: 2,
        total: 20,
        started_last_28_days: 0,
        pace: 0,
        threshold: 5,
        pace_weeks: 2,
        weeks_left: null,
        running_low: true,
      },
    });
    expect(packPacingText(p, baseStatus({ paused: true }), now)).toContain(
      "Scheduled runs are paused",
    );
  });

  it("states untried count simply when pacing is off", () => {
    const p = pack({
      pacing: {
        untried: 1,
        total: 10,
        started_last_28_days: 0,
        pace: 0,
        threshold: 0,
        pace_weeks: 0,
        weeks_left: null,
        running_low: true,
      },
    });
    expect(packPacingText(p, baseStatus({ pace_weeks: 0 }), now)).toBe("1 item you haven't tried.");
  });
});

describe("authorHeadline", () => {
  const now = new Date(2026, 11, 7, 20, 0).getTime();

  it("says plainly when running, paused, unscheduled, or pacing is off", () => {
    expect(authorHeadline(baseStatus({ running: true }), now)).toContain("Running");
    expect(authorHeadline(baseStatus({ paused: true }), now)).toContain("Paused");
    expect(authorHeadline(baseStatus({ scheduled: false, schedule: null }), now)).toContain(
      "Scheduled runs are off",
    );
    expect(authorHeadline(baseStatus({ pace_weeks: 0 }), now)).toContain(
      "Pacing is off: it writes more every day, after 02:00. Next run: tonight at 02:00.",
    );
    expect(authorHeadline(baseStatus(), now)).toBeNull();
  });
});

describe("authorHomeSummary", () => {
  it("reports running, paused, questions, approval queue, and pacing state", () => {
    expect(authorHomeSummary(baseStatus({ running: true }))).toBe("Writing new items…");
    expect(authorHomeSummary(baseStatus({ paused: true }))).toBe("Paused");
    expect(
      authorHomeSummary(
        baseStatus({
          questions: [
            { id: "q1", text: "A?", choices: [], asked_at: 1, answer: null },
            { id: "q2", text: "B?", choices: [], asked_at: 2, answer: null },
          ],
        }),
      ),
    ).toBe("2 questions");
    expect(
      authorHomeSummary(
        baseStatus({
          paused: true,
          questions: [{ id: "q1", text: "A?", choices: [], asked_at: 1, answer: null }],
        }),
      ),
    ).toBe("Paused · 1 question");
    expect(authorHomeSummary(baseStatus({ packs: [pack()] }))).toBe("Waiting: plenty to practise");
    expect(
      authorHomeSummary(
        baseStatus({
          packs: [
            pack({
              pacing: {
                untried: 2,
                total: 10,
                started_last_28_days: 4,
                pace: 1,
                threshold: 5,
                pace_weeks: 2,
                weeks_left: 2,
                running_low: true,
              },
            }),
          ],
        }),
      ),
    ).toBe("Running low: will write at next check");
    expect(authorHomeSummary(baseStatus({ scheduled: false, schedule: null }))).toBe(
      "Scheduled runs off",
    );
  });
});

describe("run history formatting", () => {
  const now = new Date(2026, 11, 7, 20, 0).getTime();

  it("formats timestamps, triggers, durations, and outcomes", () => {
    expect(formatRunWhen(new Date(2026, 11, 7, 19, 30).getTime(), now)).toBe("Today, 19:30");
    expect(formatRunWhen(new Date(2026, 11, 6, 2, 0).getTime(), now)).toBe("Yesterday, 02:00");
    expect(formatRunTrigger("scheduled")).toBe("Scheduled");
    expect(formatRunTrigger("app")).toBe("From the app");
    expect(formatRunTrigger("command")).toBe("From the command");
    expect(formatRunTrigger(null)).toBeNull();
    expect(formatRunDuration(1000, 13_000)).toBe("12s");
    expect(formatRunDuration(0, 125_000)).toBe("2m 5s");

    const ok: RunRecord = {
      pack: "main",
      pack_name: "Main",
      started_at: 1000,
      finished_at: 2000,
      trigger: "app",
      added: [{ path: "items/a.md", label: "A" }],
      linked: [{ path: "items/b.md", label: "B", lesson: "l1" }],
      queued: [],
      dropped: [],
      questions: [],
      commit: "abc1234",
      error: null,
    };
    expect(formatRunOutcome(ok)).toEqual({ text: "1 added, 1 linked", isError: false });

    const err: RunRecord = {
      ...ok,
      added: [],
      linked: [],
      error: "writer timed out\ndetails",
    };
    expect(formatRunOutcome(err)).toEqual({ text: "Failed: writer timed out", isError: true });
  });
});
