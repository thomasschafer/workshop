// Builds a self-contained Workshop home for end-to-end tests: Python, a stand-in model, and an
// invented puzzle already in the cache, so tests need no network, toolchain or model access.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Chess } from "chess.js";

// Each checkout has its own block of ports, one for each server, and its own homes, so the tests
// can run in several worktrees at once.
const checkout = createHash("sha256")
  .update(resolve(import.meta.dirname))
  .digest();
const SERVERS = 12;
const FIRST_PORT = 20_000 + (checkout.readUInt16BE(0) % Math.floor(10_000 / SERVERS)) * SERVERS;
const CHECKOUT_HOME = join(tmpdir(), `workshop-e2e-${checkout.toString("hex").slice(0, 12)}`);

/** The port of this checkout's `index`th server, in a block no other checkout's overlaps. */
function port(index: number): number {
  if (!Number.isInteger(index) || index < 0 || index >= SERVERS) {
    throw new Error(`Each checkout has ports for ${SERVERS} servers, not server ${index}.`);
  }
  return FIRST_PORT + index;
}

export const PORT = port(0);
export const HOME = CHECKOUT_HOME;

/** A second server, for learning from the sample pack, so its tests start with nothing done. */
export const LEARNING_PORT = port(1);
export const LEARNING_HOME = `${CHECKOUT_HOME}-learning`;

/** A third, for the Coding track, whose problems' steps and attempts are its own. */
export const CODING_PORT = port(2);
export const CODING_HOME = `${CHECKOUT_HOME}-coding`;

/** A fourth, with a pack of its own in a git repo, for the author, importing and fixing cards. */
export const AUTHOR_PORT = port(3);
export const AUTHOR_HOME = `${CHECKOUT_HOME}-author`;

/** A fifth, for work in a codebase from the sample pack, whose files and reviews are its own. */
export const CODEBASE_PORT = port(4);
export const CODEBASE_HOME = `${CHECKOUT_HOME}-codebase`;

/** A sixth, for lessons: the sample pack plus a small pack with prerequisites and a PNG diagram. */
export const LESSONS_PORT = port(5);
export const LESSONS_HOME = `${CHECKOUT_HOME}-lessons`;

/** A seventh, for goals: a pack whose skills are outlined in topics that lessons teach. */
export const GOALS_PORT = port(6);
export const GOALS_HOME = `${CHECKOUT_HOME}-goals`;

/** An eighth, for skipping lessons with "I know this", each in a track of its own. */
export const SKIP_PORT = port(7);
export const SKIP_HOME = `${CHECKOUT_HOME}-skip`;

/** A ninth, for labs: a pack with a lab of its own track, whose lesson is in another. */
export const LABS_PORT = port(8);
export const LABS_HOME = `${CHECKOUT_HOME}-labs`;

/** A tenth, for a track kept out of Continue, with a home like the Coding track's. */
export const TRACKS_PORT = port(9);
export const TRACKS_HOME = `${CHECKOUT_HOME}-tracks`;

/** An eleventh, for chess items, lessons, puzzles, play-it-out and PGN import. */
export const CHESS_PORT = port(10);
export const CHESS_HOME = `${CHECKOUT_HOME}-chess`;
/** A twelfth, for the layout on a computer, with a home like the Coding track's. */
export const DESKTOP_PORT = port(11);
export const DESKTOP_HOME = `${CHECKOUT_HOME}-desktop`;

const PUZZLE = `<html><body><main>
<article class="day-desc"><h2>--- Day 4: Counting Lines ---</h2>
<p>The elves keep a list. How long is it?</p>
<p>For example:</p>
<pre><code>apple
pear
plum
</code></pre>
<p>This list has <code><em>3</em></code> items.</p>
</article>
</main></body></html>`;

/** A built-in language profile, changed by `replacements`, as config of its own. */
function profile(id: string, replacements: [RegExp, string][]): string {
  const builtin = readFileSync(resolve(import.meta.dirname, `../../languages/${id}.toml`), "utf8");
  let changed = builtin;
  for (const [pattern, replacement] of [
    ...replacements,
    [/^\[(packages|helpers|toolchain)/gm, `[languages.${id}.$1`] as [RegExp, string],
  ]) {
    if (!pattern.test(changed)) throw new Error(`${id}.toml no longer matches ${pattern}`);
    changed = changed.replace(pattern, replacement);
  }
  return `[languages.${id}]\n${changed}`;
}

const fakeLsp = resolve(import.meta.dirname, "fake-lsp.mjs");
/** A stand-in for the language server, so its errors and answers are the tests' own. */
const FAKE_LSP: [RegExp, string] = [/^lsp = .*$/m, `lsp = ["node", ${JSON.stringify(fakeLsp)}]`];

/**
 * The built-in Python profile, with packages installed by a stand-in for pip, no lookups on
 * PyPI and a stand-in for the language server, so nothing needs the network or Pyright.
 * Everything else, such as how missing modules are
 * recognised, is as built.
 */
function pythonProfile(): string {
  const fakeInstall = resolve(import.meta.dirname, "fake-install.mjs");
  return profile("python", [
    [
      /^install = \[\n[\s\S]*?^\]\n/m,
      `install = [["node", ${JSON.stringify(fakeInstall)}, "{env}", "{packages}"]]\n`,
    ],
    [/^environment = \{ PATH = .*$/m, 'environment = { PYTHONPATH = "{env}/site" }'],
    [/^lookup = .*\n/m, ""],
    FAKE_LSP,
    // Formatting is the stand-in language server's, rather than Ruff's.
    [/^formatter = .*\n/m, ""],
  ]);
}

/**
 * The built-in Haskell profile with a stand-in for its language server, for coding problems in
 * Haskell, so nothing needs haskell-language-server.
 */
function haskellProfile(): string {
  return profile("haskell", [FAKE_LSP]);
}

/**
 * A file that has the stand-in language server fail as it starts, saying why, when it's in the
 * directory the server's started in.
 */
export const FAKE_LSP_FAILS = "fake-lsp-fails";

export interface HomeOptions {
  home: string;
  port: number;
  year: number;
  day: number;
  /** The puzzle page, as Advent of Code would serve it. Never a real puzzle. */
  puzzle: string;
  input: string;
  /** Stars per day for the year's calendar. */
  stars: Record<number, 0 | 1 | 2>;
  /** The stand-in model, or the default model provider for real model calls. */
  model: "fake" | "default";
  /** More config, appended. */
  extra?: string;
  /** Whether to give Helix's keybindings the tests' own options and keys, rather than its defaults. */
  helix?: boolean;
  /**
   * The author's settings. Its reviewer is set, so the server never checks whether a real
   * model CLI is installed and logged in to choose one.
   */
  author?: string;
}

/** Options and keys of one's own for Helix's keybindings, which the tests check are followed. */
const HELIX_CONFIG = `# Off until a device turns them on, with keys of one's own.
[editor.helix]
line-number = "relative"
color-modes = true

[editor.helix.keys.normal]
X = "extend_line_above"
A-up = [
  "ensure_selections_forward",
  "extend_to_line_bounds",
  "extend_char_right",
  "extend_char_left",
  "delete_selection",
  "move_line_up",
  "add_newline_above",
  "move_line_up",
  "replace_with_yanked",
]

[editor.helix.keys.normal.space]
x = ["yank_to_clipboard", "delete_selection"]
`;

/** Writes a Workshop home for Python, with the puzzle and input already in the cache. */
export function writeHome(options: HomeOptions): void {
  const {
    home,
    port,
    year,
    day,
    puzzle,
    input,
    stars,
    model,
    extra = "",
    helix = true,
    author = model === "fake" ? '[author]\nreviewer = { provider = "fake", model = "fake" }\n' : "",
  } = options;
  rmSync(home, { recursive: true, force: true });
  mkdirSync(join(home, "config"), { recursive: true });
  const fakeModel = resolve(import.meta.dirname, "fake-model.mjs");
  const models =
    model === "fake"
      ? `
[providers.fake]
command = ["node", ${JSON.stringify(fakeModel)}, "{system_prompt}"]
input = "stdin"
output = "claude-stream-json"
edit_models = ["fake"]
discuss_models = ["fake"]

[models.edit]
provider = "fake"
model = "fake"

[models.discuss]
provider = "fake"
models = ["fake"]
`
      : "";
  writeFileSync(
    join(home, "config", "config.toml"),
    `[server]
bind = "127.0.0.1:${port}"

[solutions]
# Quoted as JSON quotes strings, which TOML reads the same, so Windows' backslashes survive.
dir = ${JSON.stringify(join(home, "solutions"))}
language = "python"

# Nothing listens here, so no request ever reaches Advent of Code.
[aoc]
base_url = "http://127.0.0.1:9"

${helix ? HELIX_CONFIG : ""}${models}
${author}
${extra}
${pythonProfile()}
${haskellProfile()}`,
  );
  writeFileSync(join(home, "config", "aoc-session"), "not-a-real-session");
  // A newer release, as if just checked for, so the server doesn't ask GitHub during the tests.
  mkdirSync(join(home, "data"), { recursive: true });
  writeFileSync(
    join(home, "data", "latest-release.json"),
    JSON.stringify({ latest: "999.0.0", checked_at: Math.floor(Date.now() / 1000) }),
  );
  const cached = join(home, "cache", "aoc", String(year), String(day).padStart(2, "0"));
  mkdirSync(cached, { recursive: true });
  writeFileSync(join(cached, "problem.html"), puzzle);
  writeFileSync(join(cached, "input.txt"), input);
  writeFileSync(join(home, "cache", "aoc", String(year), "calendar.html"), calendar(year, stars));
  // Invented times, laid out as Advent of Code lays out personal stats.
  writeFileSync(
    join(home, "cache", "aoc", String(year), "times.html"),
    "<main><pre>Day   -Part 1-   -Part 2-\n  1   01:02:03   01:30:00\n</pre></main>",
  );
  // An invented private leaderboard, as fresh as if just fetched.
  writeFileSync(
    join(home, "cache", "aoc", String(year), "leaderboard-123456.json"),
    JSON.stringify({
      members: {
        "1": { id: 1, name: "Ada", local_score: 40, stars: 6 },
        "2": { id: 2, name: null, local_score: 52, stars: 7 },
      },
    }),
  );
}

/** A calendar page in the form Advent of Code uses, for the stars in the picker. */
function calendar(year: number, stars: Record<number, 0 | 1 | 2>): string {
  const days = Object.entries(stars).map(([day, count]) => {
    const label = ["", ", one star", ", two stars"][count];
    return `<a aria-label="Day ${day}${label}" href="/${year}/day/${day}">${day}</a>`;
  });
  return `<html><body><main><pre class="calendar">\n${days.join("\n")}\n</pre></main></body></html>`;
}

export function createHome(): void {
  writeHome({
    home: HOME,
    port: PORT,
    year: 2017,
    day: 4,
    puzzle: PUZZLE,
    input: "a\nb\nc\nd\ne\n",
    stars: { 1: 2, 2: 2, 3: 1, 4: 0 },
    model: "fake",
  });
}

/** A home for learning from the sample pack, as when no pack is configured. */
export function createLearningHome(): void {
  writeHome({
    home: LEARNING_HOME,
    port: LEARNING_PORT,
    year: 2017,
    day: 4,
    puzzle: PUZZLE,
    input: "a\n",
    stars: {},
    model: "fake",
    // The tests start more new items than a day's default allows.
    extra: "[learning]\ndaily_new = 100\n",
  });
}

/** A home for work in a codebase, with the sample pack. */
export function createCodebaseHome(): void {
  writeHome({
    home: CODEBASE_HOME,
    port: CODEBASE_PORT,
    year: 2017,
    day: 4,
    puzzle: PUZZLE,
    input: "a\n",
    stars: {},
    model: "fake",
  });
}

/** A 1x1 solid blue PNG, for testing embedded PNG data URLs offline in lesson segments. */
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * A home for lessons: the sample pack (with daily_new = 1 so answering one card in Review lands
 * straight on the Lessons list) plus a tiny pack with a prerequisite lesson and a PNG image.
 */
export function createLessonsHome(): void {
  const study = join(LESSONS_HOME, "study");
  writeHome({
    home: LESSONS_HOME,
    port: LESSONS_PORT,
    year: 2017,
    day: 4,
    puzzle: PUZZLE,
    input: "a\n",
    stars: {},
    model: "fake",
    extra: `[learning]\ndaily_new = 1\npacks = [${JSON.stringify(study)}]\nsample_pack = true\n`,
  });
  const textFiles: Record<string, string> = {
    "pack.toml": `id = "study"
name = "Study"

[[skills]]
id = "arrays"
name = "Arrays"

[[skills]]
id = "hashing"
name = "Hashing"

[[tracks]]
id = "notes"
name = "Notes"
summary = "Short notes kept apart"
icon = "book"
continue = false
`,
    "items/lessons/stack-frames/item.md": `+++
kind = "lesson"
title = "How call stacks work"
track = "coding"
skills = ["arrays"]
minutes = 3

[[sources]]
title = "Call stack overview"
url = "https://example.com/call-stacks"
+++
How each function call gets its own frame on the stack and frees it on return.

## Frames on the stack

Each call pushes a frame holding its parameters, local variables and return address; returning pops that frame in O(1).

## Explain

Why does returning from a function free its local variables without searching memory?

## Explain answer

Because frames are pushed and popped in last-in, first-out order, moving the stack pointer back releases the whole frame in constant time.
`,
    "items/lessons/notes-lesson/item.md": `+++
kind = "lesson"
title = "How hash tables probe"
track = "notes"
skills = ["hashing"]
minutes = 2

[[sources]]
title = "Open addressing notes"
url = "https://example.com/probing"

[[checks]]
segment = 1
prompt = "What happens when the home slot is already taken in linear probing?"
choices = ["The table throws away the old key", "It checks the next slot in order", "It doubles the table immediately"]
answer = 2
explanation = "Linear probing steps forward slot by slot until it finds an empty slot."
+++
How open addressing resolves collisions inside a single array.

## Linear probing

When a key hashes to an occupied slot, linear probing checks the next slot, wrapping around the end of the array until it finds an empty slot.

## Explain

Why does linear probing stay cache-friendly at low load factors?

## Explain answer

Checking adjacent slots keeps lookups in nearby cache lines instead of chasing pointers across memory.
`,
    "items/cards/notes-plain.md": `+++
kind = "card"
track = "notes"
skills = ["hashing"]
+++
What load factor range keeps open addressing fast?

## Answer

Below about 0.7, so probe sequences stay short.
`,
    "items/cards/notes-linked.md": `+++
kind = "card"
track = "notes"
skills = ["hashing"]
lesson = "notes-lesson"
segment = 1
+++
In linear probing, where do you look when slot h is occupied?

## Answer

Slot (h + 1) mod m, then (h + 2) mod m, until an empty slot is found.
`,
    "items/lessons/arrays-intro/item.md": `+++
kind = "lesson"
title = "Contiguous memory in arrays"
track = "mental-maths"
skills = ["arrays"]
minutes = 2

[[sources]]
title = "Array data structure overview"
url = "https://example.com/arrays"
+++
Why indexing an array by position takes constant time.

## Direct indexing

Elements sit side by side in memory, so element \`i\` is at \`base + i * size\`.

![A small diagram of contiguous memory cells](cells.png)

## Explain

Why does looking up element \`i\` take O(1) time regardless of array length?

## Explain answer

Because elements are stored contiguously with fixed width, the address is computed directly with one addition and multiplication rather than walking from the start.
`,
    "items/lessons/arrays-growth/item.md": `+++
kind = "lesson"
title = "Resizing a dynamic array"
track = "mental-maths"
skills = ["arrays"]
requires = ["arrays-intro"]
minutes = 3

[[sources]]
title = "Dynamic array notes"
url = "https://example.com/dynamic-arrays"
+++
How doubling capacity keeps appends fast on average.

## Doubling capacity

When a dynamic array runs out of space, it allocates twice as much memory and copies existing elements over.

## Explain

Why is doubling capacity better than adding one slot at a time?

## Explain answer

Doubling spaces out copies exponentially so each element is copied only a constant number of times on average, giving O(1) amortised append instead of O(n).
`,
  };
  for (const [path, text] of Object.entries(textFiles)) {
    const file = join(study, path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  }
  writeFileSync(join(study, "items/lessons/arrays-intro/cells.png"), TINY_PNG);
}

/** The pack of the Coding track's home that keeps its own track, Drills, out of Continue. */
export const DRILLS_PACK = "drills";

/**
 * A home for the Coding track, with the sample pack's problems and code to read, and a pack
 * whose items are all in a track kept out of Continue: cards, code to read and a problem.
 */
export function createCodingHome(home: string, port: number): void {
  const drills = join(home, DRILLS_PACK);
  writeHome({
    home,
    port,
    year: 2017,
    day: 4,
    puzzle: PUZZLE,
    input: "a\n",
    stars: {},
    model: "fake",
    extra: `[learning]\npacks = [${JSON.stringify(drills)}]\nsample_pack = true\n`,
  });
  const files: Record<string, string> = {
    "pack.toml": `id = "drills"
name = "Drills"
track = "drills"

[[skills]]
id = "drills.sums"
name = "Drilled sums"

[[tracks]]
id = "drills"
name = "Drills"
summary = "Practised only when opened"
icon = "puzzle"
continue = false

[[goals]]
id = "drilled-sums"
name = "Drilled sums"
skills = ["drills.sums"]
`,
    "items/cards/seven-eights.md":
      '+++\nkind = "card"\nskills = ["drills.sums"]\n+++\nWhat are seven eights?\n\n## Answer\n\n56\n',
    "items/cards/nine-sixes.md":
      '+++\nkind = "card"\nskills = ["drills.sums"]\n+++\nWhat are nine sixes?\n\n## Answer\n\n54\n',
    "items/reading/doubled.md":
      '+++\nkind = "reading"\nskills = ["drills.sums"]\nprints = "14"\n+++\nWhat does this print?\n\n```python\nprint(sum(x * 2 for x in [3, 4]))\n```\n\n## Explanation\n\nEach doubled, then added.\n',
    "items/add-them-up/item.md":
      '+++\nkind = "coding"\ntitle = "Add them up"\nskills = ["drills.sums"]\nlanguages = ["python"]\nreference = ["reference.py"]\nstarter = ["starter.py"]\nbrute_force = "reference.py"\ninputs = "inputs.py"\ntests = "tests.toml"\n+++\nPrint the sum of the numbers on the line.\n\n## Approach\n\nAdd them up.\n',
    "items/add-them-up/reference.py": "print(sum(map(int, input().split())))\n",
    "items/add-them-up/starter.py": "numbers = list(map(int, input().split()))\n",
    "items/add-them-up/inputs.py":
      "import random, sys\nrng = random.Random(int(sys.argv[1]))\nprint(*[rng.randint(-9, 9) for _ in range(int(sys.argv[2]))])\n",
    "items/add-them-up/tests.toml":
      '[[example]]\ninput = "1 2"\noutput = "3"\n[[test]]\ninput = "4"\noutput = "4"\n',
  };
  for (const [path, text] of Object.entries(files)) {
    const file = join(drills, path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  }
}

/**
 * Waits for a server started on `home` to answer, then returns its login token. A freshly built
 * server can take a while to start, such as while macOS checks it the first time.
 */
export async function serverToken(home: string, port: number, timeoutMs = 60_000): Promise<string> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    try {
      await fetch(`http://127.0.0.1:${port}/`);
      return readFileSync(join(home, "config", "token"), "utf8").trim();
    } catch (err) {
      if (Date.now() > until) {
        throw new Error(`The server on port ${port} didn't start within ${timeoutMs / 1000}s.`, {
          cause: err,
        });
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

/** A design prompt in the author's pack whose brief is left out, for the coach to make one up. */
export const UNBRIEFED_DESIGN = "rate-limiter";

/**
 * A home whose pack is a copy of the sample pack in a git repo of its own, with stand-ins for
 * the author's writer and reviewer, so the author runs without calling any model. One of its
 * design prompts has no brief of its own.
 */
export function createAuthorHome(): void {
  const pack = join(AUTHOR_HOME, "pack");
  const writer = resolve(import.meta.dirname, "fake-author.mjs");
  const reviewer = resolve(import.meta.dirname, "fake-reviewer.mjs");
  const fakeModel = resolve(import.meta.dirname, "fake-model.mjs");
  writeHome({
    home: AUTHOR_HOME,
    port: AUTHOR_PORT,
    year: 2017,
    day: 4,
    puzzle: PUZZLE,
    input: "a\n",
    stars: {},
    model: "fake",
    author: `[author]
writer = { provider = "fakewriter", model = "writer" }
reviewer = { provider = "fakereviewer", model = "reviewer" }
max_items = 3
every = "7d"
`,
    extra: `
[providers.fakewriter]
command = ["node", ${JSON.stringify(fakeModel)}]
input = "stdin"
output = "claude-stream-json"

[providers.fakewriter.agent]
command = ["node", ${JSON.stringify(writer)}, "{dir}"]
output = "text"

[providers.fakereviewer]
command = ["node", ${JSON.stringify(reviewer)}]
input = "stdin"
output = "text"


[learning]
packs = [${JSON.stringify(pack)}]
`,
  });
  // Scheduled weekly, and run just now, so the server shows when it's next due without running
  // it during the tests.
  mkdirSync(join(AUTHOR_HOME, "data", "author"), { recursive: true });
  writeFileSync(
    join(AUTHOR_HOME, "data", "author", "schedule.json"),
    JSON.stringify({ last_started_at: Date.now() }),
  );
  cpSync(resolve(import.meta.dirname, "../../packs/sample"), pack, { recursive: true });
  const unbriefed = join(pack, "items", "design", `${UNBRIEFED_DESIGN}.md`);
  const text = readFileSync(unbriefed, "utf8");
  const brief = text.indexOf("\n## Brief\n");
  if (brief === -1) throw new Error(`${unbriefed} has no brief to leave out`);
  writeFileSync(unbriefed, `${text.slice(0, brief).trimEnd()}\n`);
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: pack,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Workshop tests",
        GIT_AUTHOR_EMAIL: "tests@example.com",
        GIT_COMMITTER_NAME: "Workshop tests",
        GIT_COMMITTER_EMAIL: "tests@example.com",
      },
    });
  git("init", "--quiet", "--initial-branch", "main");
  git("add", ".");
  git("commit", "--quiet", "-m", "Start");
}

/**
 * A home for goals, with a pack whose operating systems skill is outlined in topics taught by
 * lessons, a skill without topics, and one with topics nothing teaches yet.
 */
export function createGoalsHome(): void {
  const outline = join(GOALS_HOME, "outline");
  writeHome({
    home: GOALS_HOME,
    port: GOALS_PORT,
    year: 2017,
    day: 4,
    puzzle: PUZZLE,
    input: "a\n",
    stars: {},
    model: "fake",
    extra: `[learning]\npacks = [${JSON.stringify(outline)}]\nsample_pack = false\n`,
  });
  const files: Record<string, string> = {
    "pack.toml": `id = "outline"
name = "Outline"

[[skills]]
id = "systems.os"
name = "Operating systems"
topics = [
  { id = "processes", name = "Processes, fork and exec" },
  { id = "virtual-memory", name = "Virtual memory and page faults" },
  { id = "scheduling", name = "Scheduling" },
]

[[skills]]
id = "systems.files"
name = "File systems"

[[skills]]
id = "systems.networks"
name = "Networks"
topics = [
  { id = "routing", name = "Routing" },
  { id = "congestion", name = "Congestion control" },
]

[[goals]]
id = "systems-basics"
name = "Systems basics"
skills = ["systems.os", "systems.files", "systems.networks"]
mastery = 0.8
coverage = 0.6
`,
    "items/lessons/processes.md": `+++
kind = "lesson"
title = "Processes, fork and exec"
skills = ["systems.os"]
topic = "systems.os/processes"

[[sources]]
title = "Operating systems notes"
url = "https://example.com/processes"
+++
A short lesson on processes, fork and exec.

## The idea

A few sentences of teaching.

## Explain

Why does it work?

## Explain answer

Because of the idea above.
`,
    "items/lessons/virtual-memory.md": `+++
kind = "lesson"
title = "Virtual memory"
skills = ["systems.os"]
topic = "systems.os/virtual-memory"

[[sources]]
title = "Operating systems notes"
url = "https://example.com/virtual-memory"
+++
A short lesson on virtual memory.

## The idea

A few sentences of teaching.

## Explain

Why does it work?

## Explain answer

Because of the idea above.
`,
    "items/cards/fork.md": `+++
kind = "card"
skills = ["systems.os"]
lesson = "processes"\n+++
What does fork return in the child?

## Answer

An answer.
`,
    "items/cards/paging.md": `+++
kind = "card"
skills = ["systems.os"]
lesson = "virtual-memory"\n+++
What happens on a page fault?

## Answer

An answer.
`,
    "items/cards/inodes.md": `+++
kind = "card"
skills = ["systems.files"]
+++
What does an inode hold?

## Answer

An answer.
`,
    "items/cards/journaling.md": `+++
kind = "card"
skills = ["systems.files"]
+++
Why journal a file system?

## Answer

An answer.
`,
    "items/cards/routing.md": `+++
kind = "card"
skills = ["systems.networks"]
+++
What does a router look up?

## Answer

An answer.
`,
  };
  for (const [path, text] of Object.entries(files)) {
    const file = join(outline, path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  }
}

/** A lesson with `checks` (as segments' checks), in a track of its own kept out of Continue. */
function skipLesson(id: string, title: string, checks: string[]): string {
  const segments =
    checks.length === 1 ? ["Only part"] : ["First part", "Second part", "Third part"];
  return `+++
kind = "lesson"
title = "${title}"
track = "${id}"
skills = ["algorithms"]
minutes = 3

[[sources]]
title = "Algorithms notes"
url = "https://example.com/${id}"
${checks.join("")}+++
A short lesson on ${title.toLowerCase()}.

${segments.map((segment, i) => `## ${segment}\n\nThe ${segment.toLowerCase()} of ${title.toLowerCase()}: teaching step ${i + 1}.\n`).join("\n")}
## Explain

Why does it work?

## Explain answer

Because the structure stays complete, which keeps its height logarithmic.
`;
}

/** A check after `segment` (counting from 1), whose right answer is "Right ${segment}". */
function skipCheck(segment: number): string {
  return `
[[checks]]
segment = ${segment}
prompt = "Check on part ${segment}?"
choices = ["Wrong ${segment}", "Right ${segment}", "Also wrong ${segment}"]
answer = 2
explanation = "Explanation for part ${segment}."
`;
}

/**
 * A home for "I know this", with a pack of lessons each in a track of its own, so each test
 * starts from its own lesson card: most with two checks, one with only one.
 */
export function createSkipHome(): void {
  const skim = join(SKIP_HOME, "skim");
  writeHome({
    home: SKIP_HOME,
    port: SKIP_PORT,
    year: 2017,
    day: 4,
    puzzle: PUZZLE,
    input: "a\n",
    stars: {},
    model: "fake",
    extra: `[learning]\ndaily_new = 10\ndaily_lessons = 10\npacks = [${JSON.stringify(skim)}]\nsample_pack = false\n`,
  });
  const tracks = ["passing", "missing", "explaining", "offline", "resuming", "single"];
  const files: Record<string, string> = {
    "pack.toml": `id = "skim"
name = "Skim"

[[skills]]
id = "algorithms"
name = "Algorithms"
${tracks.map((id) => `\n[[tracks]]\nid = "${id}"\nname = "${id[0]?.toUpperCase()}${id.slice(1)}"\nsummary = "Lessons to skip"\ncontinue = false\n`).join("")}`,
    "items/lessons/passing.md": skipLesson("passing", "Merging sorted runs", [
      skipCheck(1),
      skipCheck(2),
    ]),
    "items/lessons/missing.md": skipLesson("missing", "Searching by levels", [
      skipCheck(1),
      skipCheck(2),
    ]),
    "items/lessons/explaining.md": skipLesson("explaining", "Searching in depth", [
      skipCheck(1),
      skipCheck(3),
    ]),
    "items/lessons/offline.md": skipLesson("offline", "Queues on a ring", [
      skipCheck(1),
      skipCheck(2),
    ]),
    "items/lessons/resuming.md": skipLesson("resuming", "Prefix trees", [
      skipCheck(1),
      skipCheck(2),
    ]),
    "items/lessons/single.md": skipLesson("single", "Counting sort", [skipCheck(1)]),
    "items/cards/passing-linked.md": `+++
kind = "card"
track = "passing"
skills = ["algorithms"]
lesson = "passing"
segment = 1
+++
What does merging two sorted runs of lengths m and n cost?

## Answer

O(m + n).
`,
    "items/cards/passing-plain.md": `+++
kind = "card"
track = "passing"
skills = ["algorithms"]
+++
Is merge sort stable?

## Answer

Yes, when ties take from the left run first.
`,
  };
  for (const [path, text] of Object.entries(files)) {
    const file = join(skim, path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  }
}

/** The lab in the labs home, as `pack/item`, and the lesson it asks to be done first. */
export const LAB = "bench/page-faults";
export const LAB_LESSON = "bench/memory-pages";

/**
 * A home for labs, with a pack whose lab of three steps is in a track of its own, Systems, and
 * whose lesson, to be done first, is in another, Memory.
 */
export function createLabsHome(): void {
  const bench = join(LABS_HOME, "bench");
  writeHome({
    home: LABS_HOME,
    port: LABS_PORT,
    year: 2017,
    day: 4,
    puzzle: PUZZLE,
    input: "a\n",
    stars: {},
    model: "fake",
    extra: `[learning]\ndaily_new = 10\ndaily_lessons = 10\npacks = [${JSON.stringify(bench)}]\nsample_pack = false\n`,
  });
  const files: Record<string, string> = {
    "pack.toml": `id = "bench"
name = "Bench"

[[skills]]
id = "os.memory"
name = "Memory"

[[tracks]]
id = "systems"
name = "Systems"
summary = "Hands on a running system"

[[tracks]]
id = "memory"
name = "Memory"
summary = "How memory is managed"
`,
    "items/lessons/memory-pages.md": `+++
kind = "lesson"
title = "How memory is paged"
skills = ["os.memory"]
track = "memory"

[[sources]]
title = "Operating systems notes"
url = "https://example.com/paging"
+++
How a process's memory is mapped a page at a time.

## Pages

Memory is mapped in pages, each touched for the first time with a fault.

## Explain

Why does touching new memory fault?

## Explain answer

Its page isn't mapped until it's first touched.
`,
    "items/labs/page-faults.md": `+++
kind = "lab"
title = "Watching page faults happen"
skills = ["os.memory"]
track = "systems"
lesson = "memory-pages"
minutes = 30

[[sources]]
title = "perf-stat(1)"
url = "https://man7.org/linux/man-pages/man1/perf-stat.1.html"
+++
Count a program's page faults, and make each kind happen on purpose.

## Setup

A Linux machine where you can run \`perf\`, such as a virtual machine.

## Count the faults of a fresh allocation

Run a program that touches 100 MB it has just allocated, and count its faults:

\`\`\`sh
perf stat -e minor-faults,major-faults ./touch 100
\`\`\`

Record both counts.

### Expected

About 25,600 minor faults, one for each 4 KB page touched, and no major ones.

## Run it again

Run the same command again, and record both counts.

### Expected

About as many minor faults again, as each run maps its memory afresh.

## Make a major fault

Drop the page cache, then run a program whose file isn't in memory:

\`\`\`sh
sync; echo 3 | sudo tee /proc/sys/vm/drop_caches
perf stat -e major-faults ./read-file big.dat
\`\`\`

Record the count.

### Expected

Some major faults, as the file's pages are read from disk.

## Explain

Why are the first run's faults minor rather than major?

## Explain answer

The memory is new, so its pages are filled with zeros without reading the disk.
`,
  };
  for (const [path, text] of Object.entries(files)) {
    const file = join(bench, path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  }
}

export const CHESS_TRACK = "pack:chess";
export const CHESS_MIX = "chess/mix";
export const CHESS_PLAY = "chess/play-win";
export const CHESS_LESSON = "chess/back-rank-basics";

/**
 * A home for chess end-to-end tests: a chess pack with lessons (with ```chess diagrams and move
 * checks, without `explain`), line items, a choice item, two pools, a chess-mix (today + puzzles),
 * a play-it-out position, and a deterministic stand-in UCI engine.
 */
export function createChessHome(): void {
  const packDir = join(CHESS_HOME, "chess");
  const fakeEngine = resolve(import.meta.dirname, "fake-uci.mjs");
  try {
    chmodSync(fakeEngine, 0o755);
  } catch {
    // Ignore on filesystems where chmod isn't supported.
  }

  writeHome({
    home: CHESS_HOME,
    port: CHESS_PORT,
    year: 2017,
    day: 4,
    puzzle: PUZZLE,
    input: "a\n",
    stars: {},
    model: "fake",
    extra: `[chess]
engine = ${JSON.stringify(fakeEngine)}

[learning]
daily_new = 20
daily_lessons = 10
packs = [${JSON.stringify(packDir)}]
sample_pack = false
`,
  });

  // Build complete MoveEval maps for every legal move in each learner position.
  const evalPositions: Record<
    string,
    Record<string, { score: { cp: number } | { mate: number }; line?: string[] }>
  > = {};

  const addEval = (
    fen: string,
    bestUci: string,
    options: {
      goodUci?: string;
      blunderUci?: string;
      blunderLine?: string[];
    } = {},
  ) => {
    const chess = new Chess(fen);
    const key = chess.fen().split(" ").slice(0, 4).join(" ");
    const map: Record<string, { score: { cp: number } | { mate: number }; line?: string[] }> = {};
    for (const m of chess.moves({ verbose: true })) {
      const uci = `${m.from}${m.to}${m.promotion ?? ""}`;
      if (uci === bestUci) {
        map[uci] = { score: { mate: 1 } };
      } else if (options.goodUci && uci === options.goodUci) {
        map[uci] = { score: { mate: 3 } };
      } else if (options.blunderUci && uci === options.blunderUci) {
        map[uci] = {
          score: { cp: -200 },
          ...(options.blunderLine ? { line: options.blunderLine } : {}),
        };
      } else {
        // Pick one legal reply for punishing line if needed.
        const after = new Chess(fen);
        after.move(m);
        const reply = after.moves({ verbose: true })[0];
        const replyUci = reply ? `${reply.from}${reply.to}${reply.promotion ?? ""}` : null;
        map[uci] = {
          score: { cp: -100 },
          ...(replyUci ? { line: [replyUci] } : {}),
        };
      }
    }
    evalPositions[key] = map;
  };

  // Line & lesson positions
  addEval("6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1", "e1e8", {
    goodUci: "e1e7",
    blunderUci: "e1e2",
    blunderLine: ["g8f8", "e2e1"],
  });
  addEval("6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1", "d1d8", {
    blunderUci: "d1d2",
    blunderLine: ["g8f8"],
  });
  addEval("6k1/5ppp/8/8/8/8/5PPP/2R3K1 w - - 0 1", "c1c8");

  // Pool A: 5 back-rank rook mates (setup move by Black, then White mates on rank 8).
  const poolARows: [string, string, string, number][] = [
    ["pa-1", "5k2/5ppp/8/8/8/P7/5PPP/4R1K1 b - - 0 1", "f8g8 e1e8", 900],
    ["pa-2", "5k2/5ppp/8/8/8/1P6/5PPP/4R1K1 b - - 0 1", "f8g8 e1e8", 920],
    ["pa-3", "5k2/5ppp/8/8/8/2P5/5PPP/4R1K1 b - - 0 1", "f8g8 e1e8", 940],
    ["pa-4", "5k2/5ppp/8/8/P7/8/5PPP/4R1K1 b - - 0 1", "f8g8 e1e8", 960],
    ["pa-5", "5k2/5ppp/8/8/1P6/8/5PPP/4R1K1 b - - 0 1", "f8g8 e1e8", 980],
  ];
  for (const [, fen, moves] of poolARows) {
    const [setup, best] = moves.split(" ");
    const c = new Chess(fen);
    if (setup) c.move({ from: setup.slice(0, 2), to: setup.slice(2, 4) });
    if (best) addEval(c.fen(), best);
  }

  // Pool B: 5 back-rank queen mates.
  const poolBRows: [string, string, string, number][] = [
    ["pb-1", "5k2/5ppp/8/8/8/P7/5PPP/3Q2K1 b - - 0 1", "f8g8 d1d8", 910],
    ["pb-2", "5k2/5ppp/8/8/8/1P6/5PPP/3Q2K1 b - - 0 1", "f8g8 d1d8", 930],
    ["pb-3", "5k2/5ppp/8/8/8/2P5/5PPP/3Q2K1 b - - 0 1", "f8g8 d1d8", 950],
    ["pb-4", "5k2/5ppp/8/8/P7/8/5PPP/3Q2K1 b - - 0 1", "f8g8 d1d8", 970],
    ["pb-5", "5k2/5ppp/8/8/1P6/8/5PPP/3Q2K1 b - - 0 1", "f8g8 d1d8", 990],
  ];
  for (const [, fen, moves] of poolBRows) {
    const [setup, best] = moves.split(" ");
    const c = new Chess(fen);
    if (setup) c.move({ from: setup.slice(0, 2), to: setup.slice(2, 4) });
    if (best) addEval(c.fen(), best);
  }

  const csvOf = (rows: [string, string, string, number][]) =>
    `id,fen,moves,rating\n${rows.map((r) => r.join(",")).join("\n")}\n`;

  const files: Record<string, string> = {
    "pack.toml": `id = "chess"
name = "Chess"
track = "chess"

[[skills]]
id = "chess.back-rank"
name = "Back-rank tactics"

[[skills]]
id = "chess.queen-mates"
name = "Queen mates"

[[tracks]]
id = "chess"
name = "Chess"
summary = "Tactics, endgames and games"
icon = "puzzle"
`,
    "chess-evaluations.json": JSON.stringify(
      { engine: "FakeChessEngine", depth: 14, positions: evalPositions },
      null,
      2,
    ),
    "items/lessons/back-rank-basics.md": `+++
kind = "lesson"
title = "Back-rank basics"
skills = ["chess.back-rank"]

[[sources]]
title = "Chess tactics notes"
url = "https://example.com/back-rank"

[[checks]]
segment = 1
prompt = "Deliver back-rank checkmate with the rook."
fen = "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1"
play = ["Re8#"]
goal = "best"
explanation = "Re8# is checkmate because the pawns trap the king on g8."

[[checks]]
segment = 2
prompt = "Find the winning checkmate on the d-file."
fen = "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"
play = ["Rd8#"]
goal = "best"
explanation = "Rd8# delivers the same back-rank checkmate."
+++
Spot when a king is boxed in behind its own pawns.

## The trapped king

When a castled king has no escape square on the seventh rank, a rook reaching the eighth rank ends the game.

\`\`\`chess
fen = "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1"
moves = ["Re8#"]
arrows = ["e1e8"]
squares = ["g8"]
caption = "The rook delivers checkmate on e8."
\`\`\`

## Open files

Keep an eye on any open file leading straight to the back rank.
`,
    "items/01-line-right.md": `+++
kind = "chess"
title = "Back-rank mate on the e-file"
skills = ["chess.back-rank"]
fen = "5k2/5ppp/8/8/8/8/5PPP/4R1K1 b - - 0 1"
setup = "Kg8"
moves = ["Re8#"]
goal = "best"
+++
Black's king just stepped back to g8. Find the fastest win for White.

## Explanation

\`Re8#\` delivers immediate checkmate on the back rank.

## Hint

Look all the way down the open e-file.
`,
    "items/02-line-punish.md": `+++
kind = "chess"
title = "Back-rank mate on the d-file"
skills = ["chess.back-rank"]
fen = "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"
moves = ["Rd8#"]
goal = "best"
+++
White to move. Deliver mate in one.

## Explanation

\`Rd8#\` is checkmate because Black's pawns block every escape square.
`,
    "items/03-line-keyboard.md": `+++
kind = "chess"
title = "Back-rank mate on the c-file"
skills = ["chess.back-rank"]
fen = "6k1/5ppp/8/8/8/8/5PPP/2R3K1 w - - 0 1"
moves = ["Rc8#"]
goal = "best"
+++
White to move on the c-file.

## Explanation

\`Rc8#\` ends the game immediately.
`,
    "items/04-choice-q.md": `+++
kind = "chess"
title = "Name the motif"
skills = ["chess.back-rank"]
fen = "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1"
choices = ["Back-rank checkmate", "Stalemate", "Perpetual check"]
answer = 1
+++
What tactical motif does \`Re8#\` illustrate here?

## Explanation

Black's own pawns on f7, g7 and h7 trap the king on the back rank.
`,
    "items/05-pool-a/positions.csv": csvOf(poolARows),
    "items/05-pool-a/item.md": `+++
kind = "chess"
title = "Back-rank rook pool"
skills = ["chess.back-rank"]
pool = "positions.csv"
+++
Find the back-rank mate with the rook.

## Explanation

Use the open e-file to deliver checkmate on the eighth rank.
`,
    "items/06-pool-b/positions.csv": csvOf(poolBRows),
    "items/06-pool-b/item.md": `+++
kind = "chess"
title = "Queen mate pool"
skills = ["chess.queen-mates"]
pool = "positions.csv"
+++
Find the back-rank mate with the queen.

## Explanation

The queen controls the entire back rank when the king is trapped.
`,
    "items/mix.md": `+++
kind = "chess-mix"
title = "Mixed tactics"
skills = ["chess.back-rank", "chess.queen-mates"]
+++
Unlabelled tactics drawn from your pools.
`,
    "items/play-win.md": `+++
kind = "chess-play"
title = "Doubled rooks on the e-file"
skills = ["chess.back-rank"]
fen = "r5k1/5ppp/8/8/8/8/4RPPP/4R1K1 w - - 0 1"
side = "white"
aim = "win"
strength = 1200
moves = 5
+++
Convert your doubled rooks into checkmate against the engine.

## Explanation

\`1. Re8+\` deflects or removes Black's defending rook on a8, and \`2. Rxe8#\` delivers checkmate.

## Hint

Both rooks point straight at e8.
`,
  };

  for (const [path, text] of Object.entries(files)) {
    const file = join(packDir, path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  }
}
