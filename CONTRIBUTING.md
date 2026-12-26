# Contributing

Thanks for helping. Bug reports, language profiles and model providers are all especially welcome.

## Development setup

Install [mise](https://mise.jdx.dev), then:

```sh
mise run dev         # rebuild and restart on every change; refresh the page to see it
mise run serve       # an optimised build, for when you're just using Workshop
mise run check-fast  # formatting, lints, types and unit tests, in seconds
mise run check       # all of that and the browser tests, as CI does
mise run build       # a release binary with the frontend embedded
```

`serve` serves to your phone over Tailscale when it's installed, and takes `--https-port` as `workshop serve` does. `dev` runs alongside any Workshop you already use: on port 7879, with its own settings and history in `.dev`, starting from a copy of your config and Advent of Code cookie. `mise run dev --tailscale` serves it to your phone too, on its own HTTPS port. Both keep macOS awake while they run.

CI runs the Rust tests on Linux and macOS, and the browser tests in Chromium and WebKit on Linux and in WebKit on macOS. Running the CI workflow by hand, from the Actions tab or with `gh workflow run ci.yml`, adds Windows and Chromium on macOS. Each file of browser tests has a server of its own, started from a fresh home, and the tests in it run in order, sharing what they've done. On CI, a browser test that fails gets one retry, for which its file starts again with a fresh server; `mise run ci-flakes` lists the tests that failed or only passed on a retry across recent runs, so they can be steadied rather than left to retry.

A development build won't touch your real config and data: run without `WORKSHOP_HOME`, it refuses to start, so set it to a directory of its own, as `mise run dev`, the tests and the browser tests do. `mise run eval` and `mise run doctor` use a release build, as they're for your own setup.

The Rust server is in `src/`, and what it shares between tracks is in crates of its own under `crates/`: the model providers, building and running code, toolchains and packages, the language server relay, Tailscale serving, the token that guards the server, Web Push notifications, and the tracks themselves. Packs and their checks are in `crates/pack`, chess positions, UCI engine analysis, move verdicts, PGN reading and learner level estimation in `crates/chess`, building and running coding problems' and reading items' programs, in a sandbox where there is one, in `crates/coding`, the log of attempts and mistakes, scheduling and mastery in `crates/learning`, long items done in a sitting, design sessions, labs and timed rounds with their clock, in `crates/sessions`, and the author's runs in `crates/author`. They're parts of the one binary, never published on their own. The TypeScript frontend, built with Vite and CodeMirror 6, is in `frontend/`, with the home screen and its tracks in `frontend/src/tracks/`, practising short items in `frontend/src/learning/`, the chess board, items, puzzles, play-it-out and game import in `frontend/src/chess/`, the Coding track in `frontend/src/coding/`, the grader's screens, design sessions and labs in `frontend/src/grading/`, timed rounds in `frontend/src/rounds/`, the mistake log and goals in `frontend/src/progress/`, and the Packs screen, with the author, in `frontend/src/pack/`. Screens are styled for a phone first; what a wide screen adds, the sidebar and panes side by side, is in `frontend/src/desktop.css`, from the widths in `frontend/src/layout.ts`. Advent of Code and the Coding track share the editor's settings through `useEditorSettings`, the keyboard for the code through `useCodeKeyboard`, zen mode through `useZen`, the language server through `useLanguageServer`, and the coaches' conversations through `useConversation`.

The app schedules and grades answers given offline itself, until they reach the server, so its scheduling and grading must agree with the server's. Both are tested against the same cases, in `crates/learning/tests/fsrs.json`, `crates/pack/tests/grading.json`, `crates/pack/tests/output.json`, `crates/chess/tests/verdicts.json` and `crates/chess/tests/level.json`; after a deliberate change to scheduling, run `UPDATE_FIXTURES=1 cargo test -p workshop-learning` and check what changed.

The sample pack in `packs/sample` must pass `workshop pack check`, which a test and CI both run. Checking its coding problems and its code to read needs Python and Rust; its C++ and Haskell items are skipped where there's no C++ compiler or no GHC, and the test only allows that when there isn't one. CI installs GHC on Linux, so its Haskell items are checked there. Its items are original; never add copyrighted problems. The built frontend is embedded in the binary, so users only ever need the one file.

Tests must never use real Advent of Code puzzle text or inputs; invent your own.

Tests don't call model CLIs: they use stand-ins, such as `frontend/e2e/fake-model.mjs` and the author's `fake-author.mjs` and `fake-reviewer.mjs`, or scripts that the Rust tests write. `fake-model.mjs` is given the system prompt as its argument, so a test can check what reaches a coach, such as the examiner's style. If you change the edit prompt (`prompts/edit.md`) or a language's dictation hints, run the edit evals before and after, and include the summaries in your pull request:

```sh
mise run eval                             # every case in evals/
cargo run --release -- eval --filter before-that    # just the cases whose names match
```

Each case is one call to your edit model, so the evals aren't part of CI. When you find an utterance that goes wrong, add it as a new case to the file for its language in `evals/`. A new language profile should come with its own eval file.

When a change alters what the README's screenshots show, take them again with `mise run screenshots`, which drives the app on an emulated phone and computer, with the sample pack, an invented puzzle and the browser tests' stand-in model, so it makes no model calls. The dictation demo, `docs/demo.gif`, is re-recorded with `mise run demo`. It plays an invented puzzle on an emulated phone, with simulated speech, and makes a few calls to your edit model.

## Checking the Helix keybindings against Helix

Workshop's Helix keybindings, in `frontend/src/helix/`, are ported from Helix, and its syntax highlighting uses the grammars and queries Helix pins, built into `frontend/vendor/tree-sitter` by `mise run grammars`. To check a change against Helix itself, `scripts/helix-oracle/oracle.sh` runs cases (text with a selection, and keys) through a Helix checkout's own test harness and records the text and selections it ends with. `frontend/src/helix/oracleCases.json` holds cases with Helix's results, which the unit tests check Workshop against; when you add a case, generate its result with the script rather than writing it by hand.

## A local content check

`scripts/content-check` refuses a commit that adds a phrase from a denylist of your own, in its changes or its message, such as names or details that shouldn't go into a public repo. To use it, install it as both of the repo's pre-commit and commit-msg hooks, from the repo's root:

```sh
hooks=$(git rev-parse --git-path hooks)
ln -s "$PWD/scripts/content-check" "$hooks/pre-commit"
ln -s "$PWD/scripts/content-check" "$hooks/commit-msg"
```

Then set `CONTENT_CHECK_DENYLIST` to your denylist's path, such as in your shell's profile; the check does nothing while it's unset. The denylist has one phrase per line, matched as whole words, ignoring case. Keep it outside the repo.

## Adding a language profile

A language profile tells Workshop how to lay out, build and run solutions, which language server to start, and how the language is spoken. Built-in profiles live in `languages/` and are registered in `src/language.rs`. You can also add one in your own config file under `[languages.<id>]` without changing Workshop.

Here is a Python profile as a worked example. As a built-in, it would be `languages/python.toml`:

```toml
name = "Python"
# Syntax highlighting mode, registered in frontend/src/editor.ts.
editor_mode = "python"
lsp_language_id = "python"

# Relative to the solutions directory.
file = "{year}/day{day:02}.py"

# No build step. The puzzle input arrives on stdin; print the part 1 answer on the first line
# and the part 2 answer on the second.
run = ["python3", "{file}"]

lsp = ["pyright-langserver", "--stdio"]

template = '''
import sys


def part1(data: str) -> int:
    raise NotImplementedError


def part2(data: str) -> int:
    raise NotImplementedError


data = sys.stdin.read()
print(part1(data))
print(part2(data))
'''

dictation_hints = '''
- "dot" between names is attribute access `.`; "call" or "of" means call: "len of lines" is `len(lines)`.
- "for x in y colon" starts a loop; "new line" continues at the current indentation, "dedent" goes out one level.
- "list comp x for x in y" is `[x for x in y]`.
- Common mishearings: "in put" is `input`, "split lines" is `splitlines`.
'''
```

Then:

1. Register the file in `BUILTIN` in `src/language.rs`.
2. Add the syntax mode to `LANGUAGES` in `frontend/src/editor.ts`. CodeMirror's `@codemirror/legacy-modes` has modes for most languages, and some have a dedicated `@codemirror/lang-*` package.
3. Add edit eval cases in `evals/`, registered in `src/eval.rs`, and check them with `mise run eval`.
4. Check it works with the real toolchain: add a case to `frontend/scripts/check-languages.ts` and run `mise run check-languages -- <id>`. The check installs the language's programs from the profile's `[toolchain]` with mise, as setup does, so give the profile one.

Commands are lists of arguments, not shell strings. The placeholders are `{file}`, `{dir}` (the solution's directory), `{build_dir}` (a scratch directory outside the solutions repo, for build output), `{year}` (`practice` for the practice puzzle) and `{day}`; `{day:02}` pads with zeros. An unknown placeholder is an error. Commands run in the solution's directory.

`lsp_options` is sent to the language server as it starts, for servers that need settings to work at all, such as Deno's `{ enable = true }`. Code is formatted by the language server, unless the profile has a `formatter`, for a language whose server doesn't format, such as Python with Pyright: a command that reads the code on stdin and writes it formatted to stdout, with the same placeholders, run in the solutions directory. `gitignore` lists lines added to the solutions repo's `.gitignore` with the first solution, for build output written inside it, such as Cargo's `/target/`.

### Starting part 2

Templates usually leave part 2's output commented out. `start_part_two` says how to turn it on, so once part 1 is solved Workshop can offer to, and "start part two" does it by voice:

```toml
start_part_two = { find = """
    # When you start part 2, uncomment the next line.
    # print(part2(data))""", replace = """
    print(part2(data))""" }
```

`find` must appear in the template exactly; a test checks the built-in profiles.

### Helpers

A `[helpers]` table gives solutions a module of the user's own to share. Workshop creates it, along with any settings the language server needs to find it, before the language server first starts, but never replaces files the user already has. Those settings can also make the solutions a project, as `go.mod` and `Cargo.toml` do. Commands can use its directory as `{helpers}`, such as `-i{helpers}` for GHC.

`definition` is a pattern matching a line that defines a helper, with the helper's name as its only group. When the user names a helper, the edit model is shown that line, so it knows how to call the helper and imports it.

```toml
[helpers]
file = "lib/aoc.py"
definition = "^def ([A-Za-z_][A-Za-z0-9_]*)\\("
environment = { PYTHONPATH = "{helpers}" }
lsp_config = { file = "pyrightconfig.json", text = """
{
  "extraPaths": ["lib"]
}
""" }
template = '''
"""Helpers your solutions can share."""
'''
```

If the packages' environment sets the same variable, the values are joined with `:`.

### Packages

If solutions in the language commonly need packages beyond its standard library, add a `[packages]` table. Workshop keeps the list in a manifest in the solutions directory, installs it into a directory of its own (`{env}`), and gives building, running and the language server the environment variables you set. When an error says a module is missing, it offers to install the package that provides it.

```toml
[packages]
manifest = "python-packages.txt"
defaults = []
# Install every package in the manifest into an empty {env}. An argument that is exactly
# {packages} becomes one argument per package.
install = [
  ["python3", "-m", "venv", "{env}/venv"],
  ["{env}/venv/{venv_bin}/python", "-m", "pip", "install", "{packages}"],
]
# {PATH} is Workshop's own PATH. For what differs on Windows, {path_sep} separates directories in
# PATH (`:`, or `;` on Windows), and {venv_bin} is where a Python virtual environment keeps its
# programs (bin, or Scripts on Windows).
environment = { PATH = "{env}/venv/{venv_bin}{path_sep}{PATH}", VIRTUAL_ENV = "{env}/venv" }
# Each pattern has one group: the missing module.
missing_module = ["No module named '([A-Za-z0-9_.]+)'"]
# Patterns for compilers that name the package itself, with the package as their only group.
missing_package = []
# Whether `numpy.linalg` comes from the package `numpy` when no provider below says otherwise.
package_named_after_module = true
# Where to look up a package for a module with no provider listed: "pypi" checks the package
# named after the module exists, "hoogle" searches Hackage for the module, and "crates_io" looks
# up the crate named after it.
lookup = { service = "pypi" }
# Optional: refreshes the installer's package index when it's older than this, or when an
# install fails without it.
# update = { command = ["cabal", "update"], every_hours = 24 }

[packages.providers]
"yaml" = "pyyaml"
```

When the language has a manifest of its own that its tools keep, and fetch what's in it as they build, use that instead, so there's one list and it's where the language's users expect it. `format` says how to read it (`cargo`, `go-mod` or `deno`), and `add` and `remove` are the commands that change it, run in the solutions directory with the package as `{package}`. There's no `{env}` and nothing to install, so `defaults`, `environment` and `update` don't apply:

```toml
[packages]
manifest = "Cargo.toml"
format = "cargo"
add = [["cargo", "add", "{package}"]]
remove = [["cargo", "remove", "{package}"]]
missing_module = ["unresolved import `([A-Za-z0-9_]+)`"]
lookup = { service = "crates_io" }
```

A manifest like this usually makes the solutions a project, so write it with the helpers' `lsp_config`, which exists before the language server starts.

The patterns are matched in the browser too, so keep to regex syntax that Rust and JavaScript share. Make sure the language server picks up the environment. Installer output is shown as it happens and kept for the user to read, so a failure should explain itself there.

`mise run check-packages [-- <id>...]` checks the built-in profiles against the real toolchains: a missing module is found, looked up, installed, and then seen by the language server and the solution. It installs each language's programs from its profile's `[toolchain]` with mise and needs the network, so it runs weekly in the Toolchains workflow rather than on every push; run it when you change how packages work.

### Toolchain

A `[toolchain]` table lets setup install the language's programs with [mise](https://mise.jdx.dev) when they're missing. Workshop writes `mise` to the solutions directory as `mise.toml`, unless the directory has a mise config already, then runs `mise install` and any `after_install` commands there. Building, running, installing packages and the language server then happen in that environment, as does `workshop env`. The Coding track does the same for each language learners write code in, in that language's own directory in Workshop's data, and offers to install it with a problem open. Prefer mise's own tools; when one isn't good enough, install it with another installer, keeping everything inside the solutions directory, as the Haskell profile does with ghcup.

```toml
[toolchain]
mise = '''
[tools]
python = "3.13"
node = "lts"
"npm:pyright" = "latest"
'''
# Run in the solutions directory after `mise install`.
after_install = []
# Added to the solutions repo's .gitignore, for anything installed inside it.
gitignore = []
```

Dictation hints matter most. They're given to the edit model with every request, so keep them short, and focus on how the language's operators, chaining and idioms are spoken, and which words speech recognition commonly gets wrong.

## Adding a model provider

A provider describes a model CLI: the command to start it, how to send it the prompt, and how to read its reply. Built-in providers live in `crates/provider/providers/` and are registered in `crates/provider/src/lib.rs`; users can add their own under `[providers.<id>]` in their config.

Besides `{model}` and `{system_prompt}`, `command` can use `{system_prompt_file}`, the path of a file holding the system prompt, for CLIs that read their instructions from a file, and `{effort}`.

Every provider must run the model with tools disabled. The edit model must never be able to run commands or change files; it can only reply with text. The one exception is a provider's `[agent]` command, which only the author's writer uses: it's started in a copy of the pack, given as `{dir}`, and must keep its tools there as tightly as the CLI allows, as the built-in ones do. Explain what it guarantees in the provider's comments, and in [docs/author.md](docs/author.md).

Here is a provider for a hypothetical `acme` CLI that reads the prompt on stdin and prints its reply:

```toml
[providers.acme]
command = ["acme", "chat", "--model", "{model}", "--system", "{system_prompt}", "--no-tools"]
# "stdin": the prompt is written to stdin, which is then closed.
# "argument": the prompt replaces a {prompt} placeholder in `command`.
# "claude-stream-json": a Claude Code stream-json user message on stdin.
# "ollama-chat": an Ollama /api/chat request body on stdin, for a command such as curl.
input = "stdin"
# "text": all of stdout is the reply.
# "claude-json" and "claude-stream-json": Claude Code's JSON output formats.
# "codex-json": Codex's `exec --json` events. The call is stopped if the model uses a tool.
# "ollama-chat": an Ollama /api/chat response.
# "antigravity-stream-json": Antigravity's `--output-format stream-json` events. The call is
# stopped if a tool runs rather than being refused.
output = "text"
# Start the next process ahead of time to hide start-up latency. Only for stdin input, and only
# if the CLI waits for stdin rather than giving up when no input arrives quickly.
prespawn = false
version_command = ["acme", "--version"]
# Exits successfully only when logged in; used by `workshop doctor`.
auth_check_command = ["acme", "whoami"]
install_hint = "Install acme from https://example.com, then run `acme login`."
# How the provider appears in the app's Settings, Models, and the models it offers there.
name = "Acme"
edit_models = ["acme-small", "acme-large"]
discuss_models = ["acme-large"]
# Optional: fills an {effort} placeholder in `command`, separately for edits and discussion.
# effort = { edit = "low", discuss = "high" }

[models.edit]
provider = "acme"
model = "acme-small"
```

A local model through [Ollama](https://ollama.com) works the same way, with no subscription and no network:

```toml
[providers.ollama]
command = ["curl", "-sS", "--fail-with-body", "http://127.0.0.1:11434/api/chat", "-d", "@-"]
input = "ollama-chat"
output = "ollama-chat"
```

A CLI that reads its instructions or settings from the directory it runs in, rather than from its arguments, can be given them as `files`, each a `path` relative to that directory and its `contents`, which can use `{model}`, `{system_prompt}` and `{effort}`, with `{{` and `}}` for literal braces. Each call then runs in a fresh directory of its own, with those files in it, which is removed when the call ends, however it ends, as calls can run at once with different system prompts. Paths must stay inside the directory, so they can't be absolute or use `..`; they can't end in `/`, be inside one another or differ only in case; and `prespawn` can't be used with them. For the `acme` CLI above, if it read its instructions from an `AGENTS.md` where it runs:

```toml
[[providers.acme.files]]
path = "AGENTS.md"
contents = "{system_prompt}"
```

The built-in Antigravity provider, in `crates/provider/providers/antigravity.toml`, does this, and turns tools off with a hook in a second file that refuses every tool call. As that hook is written for a Unix shell, it also sets `unix_only = true`, which makes a provider refuse to run on Windows.

Check one with `workshop eval` before relying on it. On a 16 GB M2 Pro, Qwen2.5-Coder 7B and 14B made far more wrong edits than Haiku, and the 14B was also slower, so larger models on bigger machines are the ones worth trying.

Use cheap, fast models for editing, since every utterance is a call. If the CLI can name its models (as `codex debug models` does), set `model_catalog` to that command, and a family name such as "luna" will always mean the newest model in the family. See `crates/provider/providers/codex.toml` for a preset built this way. For a new input or output format, add a variant to `InputMode` or `OutputMode` in `crates/provider/src/lib.rs` with tests for its parsing.

## Pull requests

- Keep changes focused, and describe what changes for users.
- Run `mise run check` before opening the pull request.
- Version bumps and the changelog come from a release pull request, which the Release-plz workflow opens when it's run by hand, so don't edit the version or `CHANGELOG.md` by hand.
