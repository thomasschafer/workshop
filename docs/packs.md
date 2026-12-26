# Packs

A pack is a directory of things to learn, usually a git repo of its own. Workshop reads it as it is, so you can write and edit items in any editor, and keep your pack private while Workshop stays public. Workshop comes with a small sample pack, in `packs/sample`, which it uses until you configure your own. To keep using it alongside your own, set `sample_pack = true` under `[learning]` in your config.

What you've done stays in Workshop's own data, never in the pack: attempts, when each item is due again, cards you've flagged, and your code and plans for coding problems.

## Layout

```
my-pack/
  pack.toml              the pack's name, skills, tracks, goals and prompt add-ons
  items/
    cards/heaps.md       an item in one file
    probability/dice.md
    coding/pair-sums/    an item with files of its own, such as solutions
      item.md
      reference.py
      ...
    codebase/word-counts/  a project to work in, with its tests and a reference
      item.md
      project/
      ...
    lessons/binary-heaps/  a short lesson, with any diagrams in its directory
      item.md
      heap-array.svg
    labs/page-faults.md  a hands-on exercise, carried out on the learner's own machine
    reading/lifetimes.md
  drafts/
    three-dice.md        a question waiting to be made into an item
  prompts/
    examiner.md          a prompt add-on
    examiner-steady.md   an examiner style's add-on
```

Every Markdown file under `items/` is an item, except that a directory holding an `item.md` is one item, and its other files belong to it. Directories under `items/` are only for keeping things tidy; what an item is about comes from its skills. Files and directories starting with `.` are ignored.

## `pack.toml`

```toml
id = "my-pack"          # lowercase letters and digits, in words joined by hyphens
name = "My pack"
description = "What it's for"
track = "estimation"    # optional: the pack's own track its items are in when they don't say

[[skills]]
id = "probability.conditional"   # parts separated by dots
name = "Conditional probability"
topics = [                       # optional: an outline, for coverage; see below
  { id = "bayes-rule", name = "Bayes' rule" },
  { id = "independence", name = "Independence" },
]

# Tracks of the pack's own, shown on the home screen after the built-in ones.
[[tracks]]
id = "estimation"
name = "Estimation"
summary = "Quick numbers for back-of-the-envelope sums"
icon = "approximately"           # optional: see below
continue = false                 # optional: keeps it out of Continue; see below

# Something to work towards: a set of skills, each to be covered and recalled to a level from 0
# to 1.
[[goals]]
id = "probability-foundations"
name = "Probability foundations"
skills = ["probability.conditional"]
mastery = 0.8                    # the recall each skill should reach; the default
coverage = 0.6                   # optional: the coverage each skill should reach; mastery by default
by = "2027-06-30"                # optional

# Kinds of mistake for the mistake log, besides the built-in ones.
[[error_types]]
id = "unit-slip"
name = "Unit slip"
description = "Mixed up units, such as seconds and milliseconds"

# Text added to a coach role's instructions, to shape its style for this pack. The tutor gives
# hints on coding problems, poses the twists their reviews are, answers the learner's questions
# and asks them follow-up questions in design sessions, and asks follow-up questions on cards
# answered in the learner's own words; the examiner runs timed rounds; the grader marks written and spoken work and checks cards; the author
# writes new items (see docs/author.md).
[prompts]
tutor = "prompts/tutor.md"
examiner = "prompts/examiner.md"
grader = "prompts/grader.md"
author = "prompts/author.md"

# Styles the examiner can take in timed rounds, chosen as a round starts. Each style's add-on
# goes after the pack's examiner add-on.
[[examiner_styles]]
id = "steady"
name = "Steady"
description = "Gives a hint when you ask, and asks a follow-up or two"
prompt = "prompts/examiner-steady.md"
```

A track's `icon` is shown beside its name. It's one of the icons the built-in tracks use, `star`, `code`, `dice`, `network`, `timer`, `sigma` and `history`, or one of `layers`, `approximately`, `book`, `chart`, `flask`, `languages`, `lightbulb`, `puzzle`, `radical` and `shapes`. Without one, a pack's track has `layers`.

A pack's track can hold cards, mental maths, probability questions, code to read, coding problems, chess items, chess-play positions, mixed puzzle items, lessons and labs. Its short items are practised one after another, as in the built-in tracks, and once there's nothing left to practise for now its lessons, labs, chess-play positions, mixed puzzle items and coding problems are listed, the problems worked through in steps and reviewed with twists as the Coding track's are. Design prompts are only worked through in the System design track, so they can't be in a pack's own.

`continue = false` keeps a track to itself, for something to practise only when you choose to, such as a language you're picking up on the side. Its items are only offered when you open the track: Continue never picks them, even when you've got a while, and they aren't made into timed rounds. It has daily limits of its own, the same size as `daily_reviews`, `daily_new` and `daily_lessons` under `[learning]`, so practising it doesn't use up the rest's, and the rest doesn't use up its. Its time doesn't count towards the week's target either. Its items are scheduled, and their mistakes and progress towards goals recorded, as any others are. Without it, a track is in Continue, as the built-in ones are.

`track` at the top of `pack.toml` names one of the pack's own tracks for its items to be in when they don't say, so each item doesn't need a `track` of its own. An item's own `track` still wins, and design prompts stay in the System design track. Like the pack's other fields, it goes before its first `[[skills]]` or other table.

Every item names at least one skill, and every skill it names must be listed here.

A skill can have `topics`, an outline of what there is to learn in it, each with an `id` (lowercase letters and digits in words joined by hyphens, unique within the skill) and a `name`. A lesson names the topic it teaches with `topic` (see [Lessons](#lessons)), and more than one lesson can teach a topic.

How well a skill is known is shown in two measures, so goals can show progress as you go:

- Coverage is how much of it has been taught and then recalled, from 0 to 1. For a skill with topics, it's the share of its topics covered: a topic is covered once a lesson teaching it has been done and at least one item linked to that lesson has been answered right (rated Hard, Good or Easy, or marked right by the app) on a later day, in the learner's time, than the lesson was first done. A topic no lesson teaches yet isn't covered. For a skill without topics, it's the share of its items answered right at least once. A retired item counts as answered right from when it was retired.
- Recall (mastery) is the average chance of recalling its taught items now: an item never attempted counts as not known at all, and a retired one as known for good. An item linked to a lesson that hasn't been done isn't taught yet, so it's left out rather than counted as not known, unless it's been attempted anyway.

The Goals page shows both for each skill, such as "40% covered · recall 85%", and says plainly when nothing of a skill is covered yet. A goal is reached when each of its skills' coverage has reached the goal's `coverage` and its recall the goal's `mastery`. Its progress is the average, over its skills, of coverage and recall each counted up to its target; its trend shows both over the last few weeks, and its weakest skills are those not there yet, ordered by the lower of the two.

Mistakes are tagged with a kind of mistake. The built-in kinds are `misread`, `arithmetic-slip`, `off-by-one`, `missed-edge-case`, `wrong-approach`, `concept-gap`, `missed-requirement`, `missed-defect` and `too-slow`; a pack's `[[error_types]]` add to them, each with an id of its own.

## Items

An item is Markdown with TOML front matter between lines of `+++`. The body starts with the prompt, what the learner is asked, and goes on with sections under `## ` headings, which depend on the item's kind. Use `###` and below for headings within a section.

```markdown
+++
kind = "card"
skills = ["data-structures"]
+++
In a binary heap of n items, what does removing the smallest cost?

## Answer

O(log n).

## Explanation

The last item moves to the root and sinks down one path, which is about log₂ n long.
```

Every item can have:

| Field | |
| --- | --- |
| `kind` | `card`, `mental-maths`, `probability`, `coding`, `codebase`, `reading`, `design`, `lesson`, `lab`, `chess`, `chess-play` or `chess-mix`. Required. |
| `skills` | The skills it practises, from `pack.toml`. Required. |
| `id` | Lowercase letters and digits, in words joined by hyphens. Defaults to the file's name, or the directory's for an `item.md`. Your history is kept by id, so changing it starts the item afresh. |
| `title` | What it's called in lists, if not the start of its prompt. |
| `track` | A built-in track (`review`, `mental-maths`, `probability`, `coding`, `system-design`) or one of the pack's. Defaults to the pack's `track`, if it has one, and otherwise by kind: work in a codebase is in the Coding track, and lessons, labs, chess items, chess-play positions and chess-mix items are in the Review track. |
| `source` | Where it came from, in your own words, such as for questions imported from elsewhere. Workshop shows it but doesn't interpret it. |
| `minutes` | Roughly how long it takes. Defaults by kind (1 for chess, 4 for a lesson, 5 for chess-play and chess-mix, 40 for a lab). A timed round of it lasts this long, and at least 10 minutes. |
| `difficulty` | How hard it is, from 1, a warm-up, through 3, typical of its kind, to 5, among the hardest of its kind. Optional, and most useful for coding problems: the author writes new problems at the difficulty each skill has reached (see [docs/author.md](author.md)), and takes a problem without one as 3. |
| `lesson` | Optional, for short items (`card`, `mental-maths`, `probability`, `reading` and `chess`): the id of the lesson in this pack that teaches it. A lab can name one too, as a lesson to do first (see [Labs](#labs)). The item waits to be offered as new until the learner's next day after that lesson is first done, offers "Teach me" before it's answered, and offers "Revisit the lesson" after two consecutive lapses. |
| `segment` | Optional, with `lesson`: the segment of that lesson that covers the item, counting from 1. When "Teach me" is used after the lesson has been done, or "Revisit the lesson" is chosen after two lapses, Workshop opens just this segment and its check instead of the whole lesson. |

Items that can't be read are left out, and Workshop says which and why. `workshop pack check` finds them too.

### Cards

A question and its answer, which you mark yourself after seeing the answer: Again, Hard, Good or Easy. In the Review track by default.

Sections: `## Answer` (required) and `## Explanation`.

```toml
follow_ups = 3    # optional: how many follow-up questions the tutor asks, from 0 to 3; 2 by default
```

If a card is wrong, flag it in the app with "This is wrong". It's left out of practice until you fix it and clear the flag, under Packs in the app, where the grader can also check it: it unflags a card it finds right, and proposes a fix for one it doesn't, which is written to the card's file, and committed if the pack is a git repo, once you approve it. You can also answer a card in your own words, typed or explained aloud, for the grader to mark; explained aloud, it's marked for how clearly you put it as well as whether it's right.

Answered in your own words, a card can also go deeper. Choose "Go deeper" rather than having it marked, and the tutor asks a follow-up question about what you said, such as why it's so, what happens in an edge case, or what changes under a different condition, without giving the answer away. It sees the card's answer and explanation, so its questions go at what matters. Reply as you answered the card, typed or dictated, or explained aloud, switching if you like, and it asks another, up to the card's `follow_ups`. Then the grader marks the whole exchange against the card's answer and explanation, for how deeply you understand it as well as whether it's right, and for how clearly you put what you said aloud. That's the card's attempt, as a card marked in your own words is, and what it finds shallow or wrong goes in the mistake log, usually as a `concept-gap`. You can have it marked before the tutor's asked everything, sending first any reply you've written, or stop and rate the card yourself instead, which ends them, as does flagging the card as wrong. Each answer and question is saved as it's given, so you can close the app part-way, or carry on on another device: the track says it has a card being followed up, and the card comes first when you next practise it, where you left off. `follow_ups = 0` keeps a card from offering it, such as one whose answer is a fact with nothing behind it to probe. Follow-up questions need the server: offline, the card is answered as usual.

### Mental maths

A template that makes a fresh question each time, with numbers drawn from params and an answer worked out from them. The answer is checked as you type it.

```markdown
+++
kind = "mental-maths"
skills = ["arithmetic.division"]
answer = "b"
require = "b % 10 != 0"    # optional: draw again until this is true

[params]
a = { min = 3, max = 12 }
b = { choices = [12, 15, 18, 24] }

# Optional: values worked out from the params, for the prompt to show.
[derived]
product = "a * b"
+++
What's {product} ÷ {a}?

## Method

{a} × {answer} = {product}.
```

Answers must be exact unless the template says how close is close enough, which makes it an estimate:

```toml
tolerance = 5               # within 5 either way
relative_tolerance = 0.05   # within 5% of the answer
factor = 2                  # from half to twice the answer, for when only its magnitude matters
```

An answer within any of the bounds given is right. The app shows the bounds with the question, such as "within 5%", and after answering shows the answer to four significant figures, so an estimate's method should teach a quick way to get close, rather than how to get the answer exactly. For a big answer, ask for it in a unit that keeps it short, such as millions or terabytes, as phones offer a keypad of digits for answers.

Params are integers, drawn from `min` to `max` inclusive, or from `choices`. `answer`, `require` and derived values are expressions of the params, and derived values can be used in the answer too. Arithmetic on integers stays in integers, so `7 / 2` is 3; write `7.0 / 2` for 3.5. Scripts can round with `sig(x, n)`, to `n` significant figures, such as for the rounded numbers an estimate works with. `{name}` in the prompt or the method shows a param's or a derived value's value, and the method can also show `{answer}`. The optional `## Method` section is shown after answering.

### Probability

A question with an exact numeric answer, and a simulation that checks it.

````markdown
+++
kind = "probability"
skills = ["probability.counting"]
answer = "1/6"             # a fraction, decimal or percentage
answer_tolerance = 0.005   # optional: how far off, relatively, a learner's answer may be

[simulation]
trials = 100000
tolerance = 0.005          # how far the simulation's estimate may be from the answer
+++
Two fair dice are rolled. What's the probability that they add up to 7?

## Solution

Six of the 36 pairs add up to 7, so it's 1/6.

## Simulation

```rhai
rand_int(1, 6) + rand_int(1, 6) == 7
```
````

The simulation is one trial. It gives `true` or `false` when the answer is a probability, or a number when it's an average, and `workshop pack check` runs it `trials` times and compares the mean with the answer. The tolerance must allow at least three standard errors of the estimate, so the check can't pass or fail by chance; if it doesn't, the check says so and how much it would need. Simulations always start from the same seed, so a check gives the same result every time.

Answers can be typed as fractions, decimals or percentages. `## Solution` (required) is shown after answering.

### Coding

A problem to solve in code, in Python, Rust or Haskell, as a directory with an `item.md` and its files. In the Coding track by default. Programs read their input on stdin and print their answer; outputs are compared line by line, ignoring whitespace at the ends of lines and blank lines before and after. A problem can instead be in API mode, where the learner writes a class or functions that the tests call, and it can come in parts, each adding requirements to the last; both are described below.

```toml
kind = "coding"
skills = ["algorithms.hashing"]
languages = ["python", "rust"]             # what it can be solved in: python, rust or haskell
reference = ["reference.py", "reference.rs"] # a solution known to be right, in each language
starter = ["starter.py", "starter.rs"]       # what the learner starts with, in each language
brute_force = "brute.py"                   # slow but obviously right
inputs = "inputs.py"                       # prints a random input
tests = "tests.toml"                       # examples, and hidden tests
random_inputs = 100                        # optional: how many random inputs the check compares on
```

Each language needs a reference solution and a starter, told apart by their files' extensions: `.py` for Python, `.rs` for Rust, `.hs` for Haskell. A starter usually reads the input and leaves a function to fill in, so the learner can get straight to the problem on a phone; it must build, unfinished as it is, such as with `todo!()` in Rust or `undefined` in Haskell. The brute force and the inputs program can be in any of them.

Haskell is built with GHC, and can use only the packages that come with it: base, containers, array, mtl, transformers, stm, text, bytestring, deepseq and parsec. Packages you've installed for yourself aren't seen, nor is a package environment of your own, so an item builds the same way everywhere GHC is installed. random isn't one of them, so an inputs program in Haskell makes its own random numbers from its seed, such as with a linear congruential generator.

The inputs program is run with two arguments, a seed and a size from 1 to 10, and prints one input. It must make the same input from the same seed, and should make bigger inputs for bigger sizes. Inputs are tried from the smallest size up, so the input a wrong solution is first found failing on, which the learner is shown, is a small one.

`tests.toml` has the examples the learner sees and can run while coding, and the tests kept from them until they submit, at least one of each:

```toml
[[example]]
input = """
5 6
1 5 3 3 2
"""
output = "2"

[[test]]
input = "1 2\n1\n"
output = "0"
```

Only the first 64 KiB of what a program prints is kept, and output that's cut off there can't be compared with anything, so keep every example's and test's expected output under 64 KiB, as well as the inputs program's inputs and the brute force's answers to them. `workshop pack check` reports an expected output over it as a problem, saying which example or test and how big it is. An input in `tests.toml` can be bigger, such as for a test that a solution is fast enough, as long as its answer is short.

Sections: `## Approach` (required), how it's meant to be solved, shown once it's solved and when it comes back for review; `## Hints`, a list of nudges from gentlest to most telling, which the learner can reveal one at a time; and `## Notes`.

`workshop pack check` builds and runs everything: the brute force must pass the examples, each reference must pass the examples and tests and agree with the brute force on `random_inputs` random inputs, and each starter must build. In API mode, each starter must also define what the tests call. A problem in parts is checked part by part, as below. It needs the languages' programs installed: `python3`, `rustc`, and `ghc` for Haskell; an item that can't be run for want of one is reported as skipped rather than failed, with what to install. Everything is built and run in a sandbox, with no network and writing only to a directory of its own, where the system has one ([docs/author.md](author.md#running-what-the-writer-wrote) says which); where it doesn't, the check warns that it's running the pack's programs with all your access.

#### API mode

Rather than a program that reads its input and prints its answer, a problem in API mode asks for a class, or functions, and its tests call them, as a library's users would. It's for Python only: Workshop's driver imports the learner's code as a module and calls it by name, which a compiled language would need a driver of its own for, written for each problem's types. Say which class the tests make with `[api]` in the front matter, after the other fields; without a `class`, as `api = {}`, they call the module's functions instead.

```toml
[api]
class = "TextBuffer"
```

A starter is then the class or functions to fill in, with nothing reading stdin, and it must define everything the first part's examples and tests call, unfinished as it is; `workshop pack check` looks for each without calling it. Each case in `tests.toml` is the calls it makes, in order, each with its arguments and what it returns. A call without `returns` returns nothing, `None` in Python, and that's checked too. `new` is what the class is made with, before the calls, nothing if it's left out; every case makes its own.

```toml
[[example]]
calls = [
  { call = "insert", args = ["hello"] },
  { call = "delete", args = [2] },
  { call = "text", returns = "hel" },
]

[[test]]
new = ["start"]
calls = [{ call = "text", returns = "start" }]
```

Arguments and results can be strings, numbers, booleans, and lists and tables of them. Results are compared as values, so `3` and `3.0` are the same, as are tables with their keys in another order; a tuple comes back as a list. The driver reads the calls before importing the learner's code, and writes results where that code can't, so what it reads or prints, which goes to stderr, can't change what's compared. The app shows the calls as Python, such as `text() → "hel"`, and when a solution is wrong, what each call returned beside what it should have.

The brute force is a module too, defining the same class or functions, in Python, and the inputs program prints calls rather than an input to read: one JSON array a line, the name called, then its arguments, where calling the class makes a new one. So the inputs program for the example above might print:

```
["TextBuffer"]
["insert", "ab"]
["delete", 3]
["text"]
```

#### Problems in parts

Some of the most useful practice is building something, then extending it as new requirements arrive, keeping what it did before working. A problem in parts does that. Its first part is an ordinary problem, with the fields above. Each part after it is a `[[parts]]` table, after the other fields, with its own reference solutions, one in each of the problem's languages, which solve it and every part before it, and its own `tests.toml`:

```toml
[[parts]]
reference = ["undo/reference.py"]
tests = "undo/tests.toml"
brute_force = "undo/brute.py"   # optional, with inputs
inputs = "undo/inputs.py"
replaces = [1]                  # optional: earlier parts whose requirements this one changes
```

What each part adds is a section of its own, `## Part 2`, `## Part 3` and so on, and it can have hints of its own, as `## Part 2 hints`; `## Hints` are the first part's. A problem has at most five parts.

Every earlier part's examples and tests still apply at a later part, and its brute force is still compared with, unless a part changes what an earlier one asked for, and says so with `replaces`, counting parts from 1. From then on, the replaced part's tests and brute force don't apply, so the replacing part's tests should cover whatever of it still holds. A part's brute force and inputs need only cover what it adds, as the earlier parts' still apply; a part with no brute force is checked on its tests and the earlier parts' brute forces, so a part that replaces every earlier part with a brute force needs one of its own. In API mode, the random calls must include some that return something, so there's something to compare.

The learner sees a part only once they reach it. They keep their code from one part to the next, so how they built the earlier parts makes the change easy or doesn't, which is the point. `## Approach` covers the whole problem, every part, and is what the review compares with.

Here's an item in three parts, in API mode, as `items/stateful/text-buffer/item.md` in the sample pack has it:

````markdown
+++
kind = "coding"
title = "A text buffer with undo"
skills = ["data-structures"]
languages = ["python"]
reference = ["reference.py"]
starter = ["starter.py"]
brute_force = "brute.py"
inputs = "inputs.py"
tests = "tests.toml"

[api]
class = "TextBuffer"

[[parts]]
reference = ["undo/reference.py"]
brute_force = "undo/brute.py"
inputs = "undo/inputs.py"
tests = "undo/tests.toml"

[[parts]]
reference = ["redo/reference.py"]
brute_force = "redo/brute.py"
inputs = "redo/inputs.py"
tests = "redo/tests.toml"
+++
Write a `TextBuffer` class for the text typed into an editor, with `insert(text)`,
`delete(count)` and `text()`.

## Part 2

Add `undo()`, which reverses the latest `insert` or `delete` not undone yet.

## Part 3

Add `redo()`, which puts back the latest change undone.

## Approach

A list of characters, a stack of changes to undo, and a stack of changes undone to redo.
````

`workshop pack check` checks each part in turn: each brute force must pass its part's examples, and its inputs program vary with its seed, and each part's references must pass every example and test that applies at that part, its own and the earlier parts' it doesn't replace, and agree with every brute force that applies on `random_inputs` random inputs. A failure says which part, such as `part 2: undo/reference.py is wrong: it printed the wrong answer on part 1's test 2`.

A learner works through a problem in steps of a few minutes each: understanding it, by working out what the first example prints; planning, in words, typed, dictated or explained aloud; coding, and running the examples; testing, when it's submitted to the hidden tests and compared with the brute force on random inputs; and reviewing, against the approach and a reference solution, where they can explain their solution aloud for the grader to mark against the approach. A problem in parts goes through understanding, planning, coding and testing for each part: passing a part's tests, and the earlier parts' that still apply, moves the learner on to understanding the next, with their code as it is, and passing the last moves them on to reviewing the whole problem. Each step is saved as it's done, and the part with it, so coming back carries on at the same part and step. The tutor and the grader are told which part the learner is on, and see the parts up to it. The problem is one item for scheduling: it's rated once, at the end, suggested from how far they got and the help they took, so giving up part-way suggests Forgot and solving it again next time, and a problem passed with one submission a part and no hints suggests Good. Rated Forgot it comes back in a day at the soonest, Hard in four and Good in seven. The learner can go back to any step they've reached on the part they're on, and forward again, and submitting again once it's passed neither undoes that nor counts towards how it went. When it comes back for review, it's a twist on it, on the whole problem for one in parts, which takes a few minutes rather than solving it again: the tutor poses a follow-up, given the problem, its approach and the learner's solution from last time, such as a new constraint, a far larger scale, a streaming version, a better complexity target or different edge cases, a different sort each time. The learner answers by explaining how they'd change their approach, typed, dictated or aloud, and can change their code too; the grader marks the answer, and its mark is the review's rating, which schedules the problem and feeds mastery, and what it finds goes in the mistake log. Each review's twist is kept once it's posed, so opening it again shows the same one. When there's no model to pose one, or the server or the model can't be reached, the review says so and recalls the approach instead: writing down how to solve it, then comparing that with the item's approach. A problem the learner couldn't solve last time is solved again instead, and they can choose to solve it again any time.

Rating a problem easy retires it, as does answering its twist in full with nothing wrong: it's never offered again, for review or as new, and counts towards its skills as known for good. Retired problems are listed at the end of the Coding track, where any can be brought back, due straight away; a retired problem done again anyway, and rated anything but easy, is brought back too. Cards and mental maths never retire: they're short, and what spaced review helps most, so rating one easy only sends it further off. Code to read and probability questions can be retired by choice, as below.

### Work in a codebase

Much of programming is working in code someone else wrote. A codebase item gives the learner a small project of several files, in Python, and a task in it: `fix` a bug, from its symptom; `review` a change, finding what's wrong with it; or `refactor` code that's hard to test, so given tests can give it what they need, then extend it. It's a directory with an `item.md` and the project's files in a directory of their own. In the Coding track by default.

```
items/codebase/word-counts/
  item.md
  project/                  the project as the learner starts it
    words.py
    stats.py
    report.py
    test_stats.py           its own tests, which the learner reads and runs
  checks/
    test_punctuation.py     hidden tests
  fixed/
    words.py                the reference: the files a solution changes or adds
```

A project keeps its files in one directory, without directories inside it, and has at most 10 files and 600 lines in all, so it can be read on a phone. No two of its files can have names that differ only in case, as they'd be one file on macOS and Windows, and `workshop_tests.py`, `built`, `project` and `hidden` are Workshop's own. Its tests are its `test_*.py` files, named so Python can import them, with letters, digits and `_`, and each `def test_…():` at a file's top level is a test, each with a name of its own in its file, which passes if it returns and fails if it raises, such as with a plain `assert`. Give an `assert` a message where the values matter, as in `assert total == 3, total`, as the learner is shown what a failing test says. Tests are always the item's: the learner reads and runs them, but can't change them, and they're run as the item has them. Tests can use files only in their temporary directory, such as through `tempfile`, as a program runs in the sandbox. Each test runs in a fresh process, in the project's directory and with it to import from, after Python's own modules, so a file named like one of them, such as `traceback.py`, doesn't stand in for it. Hidden tests are only there when they're run, on submitting, and then outside the project's directory and what it imports from.

#### Fixing a bug

````markdown
+++
kind = "codebase"
task = "fix"
title = "Word counts that are one too many"
skills = ["debugging"]

project = "project"
tests = ["checks/test_punctuation.py"]   # hidden tests, kept from the learner
reference = "fixed"                      # the files the reference fix changes or adds
+++
This small tool reports on a text. Its tests pass, but people using it say the counts are
sometimes one too many: "The cat sat." has 4 words, it says.

Find out why, and fix it, changing as little as you can.

## Explanation

`split_words` splits the text wherever there's something that isn't part of a word, and where
the text ends with punctuation, `re.split` gives an empty string at that end, which is counted.
The fix is to leave out empty words in `split_words`, so every caller gets only real words.

## Hints

- Try `split_words` on "The cat sat." in your head, or add a test for it.
````

The prompt is the symptom, as someone using the code would report it. `## Explanation` (required) is what the bug was and how it's fixed, shown once it's solved, beside the reference fix's changes and the learner's own. `## Hints` and `## Notes` are as a coding problem's. The reference directory has only the files the fix changes or adds, laid over the project; its tests can't be among them, as a fix changes the code.

`workshop pack check` runs the project as it's given on its own tests and the hidden ones, which must fail one at least, so there's a bug for them to find, and the project with the reference fix on every test, which must pass them all.

#### Reviewing a change

````markdown
+++
kind = "codebase"
task = "review"
title = "Reviewing loan renewals"
skills = ["code-review"]

project = "project"
change = "change.diff"
+++
This change lets a member renew a loan: another two weeks, at most twice, and not while someone
is waiting for the book.

Review it as you would a colleague's change: say what's wrong, and where.

## Defects

- `loans.py:47`: The renewal limit is off by one: `>` lets a loan be renewed a third time.
- `loans.py:44-53`: Renewing never checks the book's reservations.

## Notes

The tests only renew twice, so the limit is never reached.
````

`change` is a unified diff against the project, such as `git diff` writes, of one or more of its files; it can add a file, or delete one. Each hunk must change something, and say where it starts in the old file and the new. `## Defects` (required) lists what's planted in the change, each starting with where it is, in backticks: a file and a line, or a range of lines, as numbered in the file once the change is made, then what's wrong. `## Notes` is optional: anything else a fair review might say, for the grader to mark by, such as a problem that's right to point out though it isn't one of the defects. A review has no tests, reference or hints, and nothing runs.

`workshop pack check` applies the change to the project, which fails if any of its lines of context or lines removed aren't where its hunks say, and checks each defect is in a file the project has once it's changed, at lines it has, and that the project is still small enough to read on a phone.

#### Refactoring, then extending

A refactor is in parts, as a problem in parts is (see [Problems in parts](#problems-in-parts)): the first is the refactoring, and each after it adds a feature, with the learner's code kept from one part to the next. The project's own tests are what it does already, and the first part's `given` tests are new ones that need the refactoring, such as by giving the code a clock, or its input, rather than letting it ask the system. Given tests are added to the learner's project as they reach the part.

````markdown
+++
kind = "codebase"
task = "refactor"
title = "Testing habit streaks"
skills = ["refactoring"]

project = "project"
given = ["clock/test_tracker_clock.py"]    # tests the learner sees, added for this part
tests = ["clock/test_tracker_hidden.py"]   # hidden tests
reference = "clock/solution"               # the project as refactored, laid over the project

[[parts]]
given = ["longest/test_longest.py"]
tests = ["longest/test_longest_hidden.py"]
reference = "longest/solution"             # what differs from the project, every part up to it done
+++
`Tracker` reads the log from a file, and asks the system's clock what day it is, so a test can
only ever check today. Refactor it so a test can give it the log's lines and the day, as the
new tests in `test_tracker_clock.py` do. The existing tests must still pass.

## Part 2

Add `longest(habit)`, the most days in a row the habit has ever been done.

## Explanation

Separate what talks to the outside world from the logic: reading the file and asking the clock
become things a `Tracker` is given, with defaults that do what it did before.
````

A refactor has at least two parts, and at most five. Every earlier part's tests still apply at a later part, so a part can't change what an earlier one asked for. Test files, given or hidden, are named `test_*.py`, and each has a name of its own across the project and every part. `## Explanation` covers every part, as a problem in parts' approach does, and each part can have hints, as `## Part 2 hints`.

`workshop pack check` checks each part's reference on every test that applies at that part, its own and the earlier parts', which must all pass; the project as it's given on its own tests, which must pass, as they're what it does already, and on the first part's given tests, which must fail one at least, as they need the refactoring; and each part's tests on the reference before it, which must fail one at least, so each part asks for more than the last.

#### How it's worked through

A fix or a refactor is solved as a coding problem is, in steps, starting with the code, as there's code to read rather than an example to work out: the plan, of what's wrong for a fix, or what to change, is written beside the code once it's been read, typed or dictated. In the editor, a menu switches between the project's files, saying which the learner has changed or added and which are tests, to read but not change, and searches across them; a file can be added, as a refactor may want. Which file is open is saved with the session, so coming back opens it again. Running runs the tests the learner can see, each shown by name with why it failed, and submitting runs the hidden ones too, showing the first that fails. The tutor sees the project as the learner has it, what they've changed and which file they're in. Reviewing it shows the learner's changes beside the reference's, and the explanation. It's scheduled as a coding problem is, rated at the end and retired when rated easy, except that when it comes back for review it's a recall rather than a twist: writing down what was wrong and how it was put right, or how it was refactored, then comparing that with the explanation. Solving it again starts from the project as it's given.

A review is read a file at a time, as a diff folded around its changes, which wraps rather than scrolling sideways. Tapping a line starts a comment on it, typed or dictated, and the change as a whole can have comments too. Each comment, and which file is open, is saved as it's written. Once it's submitted, the grader marks the comments against the defects, each with an id it gives back with its mark, crediting each one found, in any words, and noting a comment that says something is wrong that isn't, but not one about style. The score is the share of the defects found, with one found in part counting half, less a tenth for each false alarm. That's an attempt rated from the score, as a design session's is, and each defect missed goes in the mistake log as a `missed-defect`, with each false alarm as a mistake of its own. The learner then sees every defect, which they found, and the notes. A review comes back as the same change, to review afresh.

Work in a codebase needs the server, which keeps its files and runs it, so it isn't saved for offline use, and it isn't done as a timed round.

### Retiring items with a fixed answer

Code to read, probability questions and chess questions with choices have one fixed answer, which the app marks itself, and seen again within days such an item soon tests memory of its answer rather than the concept. So a right answer to one offers two choices: "Got it", which rates it easy, so it comes back much later than a right answer otherwise would, and "Too easy: retire it", which retires it as a coding problem rated easy is, and tells the author to write harder items for its skills that test the concept differently (see [docs/author.md](author.md)). "Got it" is chosen with Enter, and an answer left without choosing counts as "Got it". A wrong answer, or "I don't know", is forgotten, as before. Mental maths is made afresh each time, so it's never the same question twice, and cards are marked by the learner, so neither offers this.

Retiring works offline, saved on the device and sent with its attempt when it syncs. Retired code to read is listed with the retired problems at the end of the Coding track, and retired probability questions, or those of a pack's own track, at the end of their track once nothing's left to practise for now, where any can be brought back, due straight away.

### Reading

Code to read, and a question about it, such as what it prints, what's wrong with it, or what it costs. In the Coding track by default, and short, so it works offline. The prompt shows the code in one code block, whose mark says its language: `python` (or `py`), `rust` (or `rs`), `haskell` (or `hs`), or `cpp` (or `c++`). The code is highlighted for that language, and built and run with its toolchain. C++ is only for reading, not for coding problems.

Either the question is what the code prints, which the learner types:

````markdown
+++
kind = "reading"
skills = ["cpp.semantics"]
prints = "-3 -1"
+++
What does this print?

```cpp
#include <iostream>

int main() {
    std::cout << -7 / 2 << " " << -7 % 2 << "\n";
}
```

## Explanation

Integer division rounds towards zero, and the remainder takes the sign of the number divided.
````

or it's a choice, with `choices` and `answer`, the right one, counting from 1:

```toml
choices = ["Nothing: it prints 1", "It reads memory that's been freed", "It doesn't compile"]
answer = 2

[check]
expect = "sanitizer-error"
```

`## Explanation` (required) is shown after answering.

The check builds and runs the code, as a program of its own. For what it prints, the code must print exactly that. For a choice, `[check]` says what the code must do, and what makes sense depends on its language:

| `expect` | Python | Rust | C++ | Haskell |
| --- | --- | --- | --- | --- |
| `compiles` | | builds; the default | builds; the default | builds; the default |
| `compile-error` | | fails to build, such as for a borrow the borrow checker refuses | fails to build | fails to build, such as for a type error, a missing instance or a kind error |
| `runs` | runs to the end without an exception; the default | runs to the end without panicking | runs to the end, exiting successfully | runs to the end without an exception |
| `exception` | stops with an exception it doesn't catch | | | stops with an exception it doesn't catch, such as from `error`, `head []` or a pattern that doesn't match |
| `panic` | | panics, such as on an integer overflowing | | |
| `sanitizer-error` | | | stopped by the address and undefined behaviour sanitizers, such as for reading freed memory | |
| `output` | prints the `output` given | prints the `output` given | prints the `output` given | prints the `output` given |

`output` is for code that shows its answer, such as a count of the copies or moves it makes, to show what it costs. A check that doesn't fit the code's language, such as `compile-error` for Python or `sanitizer-error` for Rust, is refused, with what to use instead. Python isn't built ahead of running it, so a syntax error isn't a compile error, nor an exception the code raises. Haskell is, so a type error is a compile error, never an exception: an exception is one GHC reports as the program stops, having built. A Haskell program that runs out of time, or of the 1 GB of memory it's allowed, hasn't stopped with an exception either.

Rust code is built as a debug build, as `cargo run` does, so integer overflow panics rather than wrapping around, and `debug_assert!` is checked. C++ is built with optimisations, and with the sanitizers only for `sanitizer-error`, as they change what the code does. Haskell is built with optimisations, with the packages that come with GHC, as coding problems are. Without a C++ compiler (`c++`, `clang++` or `g++`), C++ items are reported as skipped, as are Python, Rust and Haskell ones without `python3`, `rustc` or `ghc`.

````markdown
+++
kind = "reading"
skills = ["rust.semantics"]
choices = ["It prints 300", "It prints 44", "It panics, as the sum overflows a u8"]
answer = 3

[check]
expect = "panic"
+++
What happens when this runs, in a debug build?

```rust
fn main() {
    let sizes: Vec<u8> = vec![200, 100];
    let total: u8 = sizes.iter().sum();
    println!("{total}");
}
```

## Explanation

A u8 holds 0 to 255, and a debug build checks arithmetic for overflow.
````

In Haskell, much of what goes wrong is found as the code is built:

````markdown
+++
kind = "reading"
skills = ["haskell.types"]
choices = ["It prints Red", "It doesn't compile, as Colour has no Show instance", "It stops with an exception"]
answer = 2

[check]
expect = "compile-error"
+++
What happens when this is built and run?

```haskell
data Colour = Red | Green

main :: IO ()
main = print Red
```

## Explanation

print needs a Show instance, and a type you define has none until it derives one.
````

### Design

A design prompt, marked against a rubric. In the System design track by default.

```markdown
+++
kind = "design"
skills = ["systems.reliability"]
minutes = 30
+++
Design a service that shortens links.

## Rubric

- Estimates reads and writes per second
- Chooses how short codes are made, and handles collisions
- Says what happens when a store is unavailable

## Brief

- Who uses it: anyone can open a link; making one needs an account.
- What it must do: make a short link, and send anyone who opens it on. Links can be deleted.
- Scale: 1 million links made a day, and 100 opens for each, mostly in the first week.
- Latency and availability: opening a link takes under 20 ms, and keeps working when making links doesn't.
- Out of scope: previews of where a link goes.
```

`## Rubric` is a list, one point per line. `## Notes` is optional: what a good answer looks like, for the examiner and the grader to judge by.

`## Brief`, also optional, is what the learner finds out by asking, as they would in a design discussion: who uses the system and for what, what it must do, its rough scale (how much data, how many reads and writes, how fast it grows), the latency, availability and consistency it needs, and what's out of scope. Give definite numbers, so the learner has something to estimate from. The coach answers the learner's questions from it, and the grader marks what they asked against it. Without one, the coach makes one up for each session as it starts, and keeps it with the session, so its answers don't change. The learner sees the rubric and the brief once their work is marked, and never the notes.

A design prompt is worked through as a design session of five stages: clarifying the requirements, estimating the scale, outlining the design as a list of components and what each talks to, going into one of them, and its trade-offs and failure modes. Notes are typed or dictated at each. While clarifying the requirements and estimating the scale, the learner asks the coach questions, typed or dictated, and it answers each from the brief: only what was asked, with the figures asked for, leaving the estimating to the learner. Asked something the brief doesn't cover, it answers as the brief's writer would, and keeps the answer with the brief for the rest of the session. From the outline on, the coach asks follow-up questions about what's been written, which can be answered aloud too, holding the design to the brief. Everything's saved as it's written, so a session can be stopped at any stage and carried on later, and earlier stages gone back to. At the end, the grader marks the whole session against the rubric, and on what the learner asked: which of the brief's key requirements they found out, which they missed, and what they assumed without asking. That counts as an attempt rated from its score, and each requirement missed goes in the mistake log as a `missed-requirement`. A session takes a while, so Continue only offers one when the learner has said they've got a while.

### Lessons

A short piece that teaches a topic in two to five minutes on a phone, before its questions. In a track's practice flow, after follow-ups and due items and before new items, Workshop offers the track's next lesson: the first in the pack's order that hasn't been done, hasn't been skipped today with "Not now", and whose `requires` have all been done, up to `daily_lessons` lessons a day (1 by default; tracks with `continue = false` have their own count of the same size). A lesson takes the place of one item in the flow as a short card with "Start" and "Not now"; finishing or going back returns to the flow, and "Not now" skips that lesson for the rest of the learner's day. Where Continue would go to a track's new items, it goes to that track's next lesson first, and the home screen's line for a track mentions a lesson waiting alongside its due and new counts. All of a track's lessons are also listed in a Lessons section on its practice screen (once there's nothing left to practise for now), each showing its title, roughly how long it takes, whether it's been done, and any lessons in `requires` not done yet. Lessons aren't scheduled for review themselves, and don't count towards recall: their cards and other short items do, and a lesson with a `topic` counts towards its skill's coverage once its items are recalled.

A lesson is kept on the device in the deck with its images, so it works offline. Opening one walks through its title and prompt, any unscored guesses (with "Not sure" and answers held back until the end), its segments one at a time with inline diagrams and checks (with earlier segments to go back to), the `## Explain` question (typed, dictated or explained aloud, marked by the grader online against `## Explain answer` and the segments without logging mistakes or scheduling, or compared against `## Explain answer` offline or by choice), and the recap showing each guess beside the right answer and `[[sources]]` as "Read more" links. Progress is saved on the device as you go, and reaching the recap records the completion and how long it took on the device and syncs it to the server; its time counts towards the week's minutes like any other practice (capped as attempts are). A lesson can be done again and each time is recorded.

A lesson can be a single Markdown file, or a directory with an `item.md` when it includes images. Lessons have no fixed default track of their own: a lesson goes in the pack's `track` if it has one, or its own `track`, and otherwise in the Review track, as cards do. `minutes` defaults to 4.

````markdown
+++
kind = "lesson"
title = "How a hash map grows"
skills = ["data-structures"]
topic = "data-structures/hash-maps"  # optional: the topic of one of its skills it teaches
requires = ["hashing-basics"]     # optional: lessons in this pack to do first, by id
minutes = 4                        # optional; defaults to 4

[[sources]]
title = "Python's dict implementation notes"
url = "https://github.com/python/cpython/blob/main/Objects/dictnotes.txt"

[[guesses]]
prompt = "A hash map with 8 slots holds 6 items. You add a seventh. What happens?"
choices = ["It's stored in the next free slot", "The table grows and every item is placed again", "It replaces the oldest item"]
answer = 2

[[checks]]
segment = 2
prompt = "Growing from 8 slots to 16, which items move?"
choices = ["Only the newest", "All of them, as each one's slot depends on the table's size", "None"]
answer = 2
explanation = "An item's slot is its hash modulo the size, so a new size means new slots."
+++
What happens inside a hash map as it fills up, and why adding stays fast.

## Slots and load

Text for the first segment...

![The table before and after growing](grow.svg)

## Growing

Text for the second segment...

## Explain

Why is adding an item O(1) on average, even though growing copies every item?

## Explain answer

What a good explanation covers, for the grader and for the learner to compare with...
````

The prompt, before the first `## ` heading, says what the lesson covers in a sentence or two. Every `## ` section after it is a teaching segment, in order, except `## Explain` (required: the question asked at the end in the learner's own words) and `## Explain answer` (required: what a good explanation covers). A lesson needs at least one segment and at most six, and no two sections can share a heading.

Fields in the front matter:

- `[[sources]]` (required, at least one): where the lesson's facts come from, shown as further reading. Each entry has a `title` and a `url` (`http` or `https`).
- `[[guesses]]` (optional, zero to three): unscored questions asked before the first segment to focus attention on what follows, with the answers shown at the end. Each has `prompt`, `choices` (two to five) and `answer` (counting from 1).
- `[[checks]]` (optional, at most one per segment): predict-then-reveal checks shown after a segment. Each names its `segment` (counting from 1), with `prompt` and `explanation`, and either multiple choices (`choices` of two to five and `answer` counting from 1) or a chess move to play (`fen`, optional `setup` in SAN, `play` listing every accepted SAN move, `goal` as `"best"` or `"idea"`, and optional `gambit = true` with `"idea"`). A lesson with at least one move check can omit `## Explain` and `## Explain answer` together.
- `requires` (optional): ids of other lessons in the same pack to do first.
- `topic` (optional): the topic it teaches, as `<skill id>/<topic id>`, which must be one of the topics of one of its skills in `pack.toml`. Its items then count towards covering that topic.

A segment (and any card's, chess item's or lesson's Markdown) can include fenced ```` ```chess ```` diagram blocks whose body is TOML: optional `fen` (defaults to the starting position), `moves` (a list of SAN moves stepped through in order), `view` (`"white"` or `"black"`), `arrows` (pairs of distinct squares such as `["e2e4"]`), `squares` (such as `["d5"]`) and `caption`. Chess blocks don't count towards a segment's word limit.

A segment can include `.svg` or `.png` images from the lesson's own directory with Markdown's `![alt](file)`. Paths must stay inside the lesson's directory (no `..` or leading `/`), and alt text is required. An SVG is shown inline and must work in both light and dark themes, so it must be valid XML without a DTD, use the SVG namespace (`xmlns="http://www.w3.org/2000/svg"`) for every element, have a `viewBox`, and mustn't contain `<script>`, `<foreignObject>`, `<a>`, animation elements (`<animate>`, `<set>`, `<animateMotion>`, `<animateTransform>`), event handler attributes (`on...`), any `href` (in any namespace, such as `xlink:href`) that isn't a local fragment (`#...`), or `@import` or non-fragment `url(...)` in `<style>` elements or `style` attributes. Use `currentColor` for text and strokes rather than fixed colours.

Short items (`card`, `mental-maths`, `probability`, `reading` and `chess`) can link to the lesson that teaches them with `lesson` (its id in the same pack) and optionally `segment` (counting from 1):

```toml
kind = "card"
skills = ["data-structures"]
lesson = "binary-heaps"
segment = 2
```

A short item with `lesson` isn't offered as new (and is left out of new-item counts) until the learner's next day after that lesson is first done; an item already attempted carries on being scheduled regardless. Before it's answered, the item offers "Teach me" alongside its other ways to answer, which counts as not knowing it (as "I don't know" or rating a card Forgot does) and opens the whole lesson if it hasn't been done, or just its `segment` and check if it has and the item names one (revisiting a single segment doesn't add a completion). When answered wrong or rated Forgot twice in a row, the answer screen offers "Revisit the lesson" beside Next, opening its `segment` (or the whole lesson without one) before returning to the flow.

`workshop pack check` checks every lesson and link:

- Segment length: warns when a segment is over 180 words, and refuses one over 300.
- Images and SVG safety: refuses missing files, paths outside the lesson's directory, missing alt text, unsafe SVG elements or attributes, and SVGs without a `viewBox`. Warns, without failing, when an SVG uses a fixed colour for text or strokes instead of `currentColor`.
- Topics: checks that every skill's topics have well-formed ids, none listed twice, and that a lesson's `topic` is one of its skills' topics.
- Cross-item links: checks that every id in `requires` exists and is a lesson, that `requires` doesn't form a cycle, and that every short item's `lesson` and `segment` refer to an existing lesson and segment in the pack.

### Labs

A hands-on exercise that teaches what only hands on a real system can, such as inspecting a running process, tracing its system calls, profiling it or watching page faults happen. The learner carries a lab out on a machine of their own, such as a Linux virtual machine, following its steps, records what they ran and saw at each, and the grader marks it. Workshop never runs anything for a lab.

A lab is a single Markdown file, or a directory with an `item.md`. It's in the pack's `track` if it has one, or its own `track`, and otherwise in the Review track, as lessons are; as it's listed on its track's practice screen, it can't be in the Coding or System design track. `minutes` defaults to 40.

````markdown
+++
kind = "lab"
title = "Watching page faults happen"
skills = ["os.memory"]
lesson = "virtual-memory"       # optional: a lesson in this pack to do first
minutes = 40                    # optional; defaults to 40

[[sources]]
title = "perf-stat(1)"
url = "https://man7.org/linux/man-pages/man1/perf-stat.1.html"
+++
Count a program's minor and major page faults, and make each kind happen on purpose.

## Setup

A Linux machine where you can install packages and run `perf`, such as a virtual machine...

## Count the faults of a fresh allocation

What to do, with commands in code blocks, and what to record...

### Expected

What a right observation shows and why, for the grader, and shown to the learner afterwards.

## Make a major fault

...

### Expected

...

## Explain

One question about what the lab showed, to answer in the learner's own words.

## Explain answer

What a good answer covers.
````

The prompt, before the first `## ` heading, says what the lab is about. Then come `## Setup` (required, first): what the learner needs before they start; between one and eight steps, each a `## ` section under a heading of its own, saying what to do, with commands in code blocks the app lets the learner copy, and what to record, ending in a `### Expected` (required) that says what a right observation shows and why; and `## Explain` and `## Explain answer` (both required, after the steps), a question about what the lab showed and what a good answer covers. Anything after a step's `### Expected` is part of it. Headings inside code blocks don't count. No two sections can share a heading, and a lab can't include images.

Fields in the front matter:

- `[[sources]]` (required, at least one): where the lab's facts come from, as for lessons, shown as "Read more" links once it's marked.
- `lesson` (optional): the id of a lesson in this pack to do first. Continue only offers the lab once that lesson's been done, and its track's list says to do it first. Unlike a short item's `lesson`, it takes no `segment`, and doesn't hold the lab back until the next day.

A lab is worked through on the server, so it needs it: the setup first, then a step at a time, each with a box for what the learner ran and saw, typed, dictated or pasted, then the explain question. Everything is saved as it's written, so a lab can be stopped part-way and carried on later, or on another device, and steps can be gone back to. At the end, the grader marks the whole lab against each step's `### Expected` and the explain answer: for each step, whether what was recorded shows the expected result, and an understanding of it, with brief feedback, and an overall score. The learner then sees each step's expected result beside what they recorded. That counts as an attempt, rated from its score as a design session's is and scheduled the same way, and what the grader finds goes in the mistake log. A lab can be done again. What each step should show, and the explain answer, are never sent to the app before it's marked.

A track's labs are listed in a Labs section on its practice screen, as lessons are. Continue only offers a lab when the learner has said they've got a while, as for design sessions, and one under way comes first.

`workshop pack check` can't carry a lab out, so it checks only its form: its sections and sources as above, and that its `lesson` is a lesson in the pack. It says so for each lab, as "checked for form only".

### Chess

A short item (`kind = "chess"`) for tactics, endgames and position drills. In the Review track by default (or the pack's `track`), `minutes` defaults to 1, and it works offline and can link to a `lesson` and `segment`. It takes one of three shapes:

- **A line to play**: `fen` (the position before `setup`), optional `setup` (the opponent's move in SAN, played first so it's seen), `moves` (SAN moves starting and ending on the learner's, alternating with replies, so an odd number of moves), `goal` (`"best"`, `"idea"` or `"sound"`), optional `accept` (extra accepted SAN moves for each of the learner's plies), and optional `gambit = true` (only with `goal = "idea"`, allowing moves rated worse than Good). With `"best"`, any move judged Best counts; with `"idea"`, only the line's move or an accepted one counts, and another sound move asks the learner to try again without counting against them; with `"sound"`, any Best or Good move counts. The learner plays the side to move after `setup`. Sections: `## Explanation` (required) and `## Hint` (optional).

```markdown
+++
kind = "chess"
skills = ["chess.tactics"]
fen = "1q4k1/5ppp/8/3N4/8/8/5PPP/6K1 b - - 0 1"
setup = "Qc8"
moves = ["Ne7+", "Kf8", "Nxc8"]
goal = "best"
+++
Black's queen just stepped to c8. Find the winning tactic for White.

## Explanation

`Ne7+` forks Black's king and queen, winning the queen after `Kf8 Nxc8`.

## Hint

Look for a square that attacks both the king and the queen.
```

- **A question about a position**: `fen`, optional `setup` (SAN), `choices` (two to five) and `answer` (counting from 1), with `## Explanation` (required). Any choice that reads as a SAN move must be legal in the position; if every choice is a move, the position is evaluated in `chess-evaluations.json`, the answer must be Best or Good, and every other choice must be worse than Good.
- **A pool of positions sharing one pattern**: `pool = "positions.csv"` in the item's directory (an `item.md` directory), with header `id,fen,moves,rating`, where `moves` are space-separated UCI moves starting with the opponent's setup move and ending on the learner's (the Lichess puzzle format), at least 5 positions, and `## Explanation` about the pattern. Its goal is always `"best"`. Each attempt draws a position and records a stable 52-bit hash of its `id` as the attempt's `seed`, so editing a pool keeps history. No two pool puzzles in a pack may share a seed hash.

### Mixed puzzles (`chess-mix`)

Draws unlabelled positions from every `chess` pool in the same pack and track (`kind = "chess-mix"`), so the learner has to spot the pattern without knowing which pool it came from. Not short; listed on its track's screen as `chess-play` is; never scheduled, and left out of skill mastery and coverage. Front matter takes the common fields only, with no `## ` sections: the prompt describes what the mix covers.

```markdown
+++
kind = "chess-mix"
title = "Mixed chess puzzles"
track = "chess"
skills = ["chess.tactics"]
+++
Unlabelled positions drawn from every puzzle pool in the Chess track.
```

The deck provides the learner's level (counted from the first attempt at each distinct rated position), how many rated attempts it rests on, the next 20 positions nearest the target rating and not yet seen in any pool or mix (then the least recently solved), interleaved so no two in a row come from one pool where that can be helped, each carrying its pool's title, explanation and skills to show afterwards, plus evaluations. It also picks one `today` position for the learner's local day, fixed all day even as the level moves, and whether it has been done. Attempts are recorded against the mix's key with the position's `seed` and count towards the level; mistakes are logged under the skills of the pool the position came from.

### Playing against the engine (`chess-play`)

A position to play out against an external UCI engine (`kind = "chess-play"`), listed on its track's screen as labs are. Not short; `minutes` defaults to 5; allowed in the Review track or a pack's own track.

```markdown
+++
kind = "chess-play"
skills = ["chess.endgames"]
fen = "4k3/8/8/8/8/8/8/R3K3 w - - 0 1"
side = "white"
aim = "win"
strength = 1200
moves = 20
+++
Deliver checkmate with king and rook against a lone king.

## Explanation

Cut the king off with the rook and drive it to the edge with your king.
```

Fields: `fen`, `side` (`"white"` or `"black"`), `aim` (`"win"`, `"draw"` or `"sound"`), `strength` (Elo from `600` to `3190`, or `"full"`), and `moves` (for `"sound"`, how many moves to play without a Mistake or worse; for `"win"` and `"draw"`, the most moves allowed). Sections: `## Explanation` (required) and `## Hint` (optional).

### Chess evaluations (`chess-evaluations.json`)

Every position where the learner moves — in `chess` lines, all-move `chess` questions, `chess` pools and lesson move checks — has its legal moves pre-evaluated in `chess-evaluations.json` at the pack's root, written by an external UCI engine such as Stockfish:

```sh
workshop pack analyse ~/my-pack [--depth 16] [--jobs 4]
```

`workshop pack analyse` evaluates missing positions (at depth 16 by default), keeps valid existing ones, drops unused positions, and saves after each position so it can be stopped and resumed. For each move rated an Inaccuracy or worse, it stores the punishing reply line of at most 4 plies in UCI notation. Keys are sorted and each position sits on one line so diffs stay readable.

`workshop pack check` needs no engine. It verifies every FEN is legal, every move is legal and unambiguous, pools and chess blocks are well formed, no two pool puzzles in a pack share a seed hash, every `chess-mix` has at least one pool in the same track, and `chess-evaluations.json` has every learner-move position with exact legal moves and no unused entries: for `"best"`, the line's move must be Best and at most 3 legal moves may be Best; for `"idea"`, the line's and accepted moves must be Best or Good unless `gambit = true`; for `"sound"`, the line's move must be Best or Good; all-move questions need a Best or Good answer and distractors worse than Good; pool positions are checked as `"best"`, dropping none silently. It also checks that moves written in backticks in chess prompts, explanations, hints, choices and chess lessons are legal for either side in some position the item shows (or one ply after one of those), warning rather than failing for a pool's explanation. Missing or stale evaluations fail the check and name `workshop pack analyse`.

## Timed rounds

Coding problems, probability questions and design prompts can also be done as timed rounds, in the Timed rounds track: the problem against a visible clock, as in a live session, with the examiner. The learner keeps their working in one place, typed or dictated, and talks with the examiner as they go; it answers questions without giving the method away and, once they have an answer, asks follow-ups that extend or change the problem. In a round of a design prompt, it answers questions about the requirements from the prompt's brief, as a design session's coach does, with a brief made up as the round starts for a prompt without one, and the grader marks what was asked too. A round lasts the item's `minutes`, and at least 10. A coding problem in parts is done whole in a round, every part at once. When time runs out, or the learner ends it, the grader marks the working and what was said against a rubric: a design prompt's own, and for a coding problem or a probability question, one Workshop has for rounds of each, judged against the item's approach or solution. Answering the examiner's follow-ups well is a point in each. That counts as an attempt, and what the grader finds goes in the mistake log.

Rounds are long, so the track is only on the home screen, and Continue only offers one, when the learner has said they've got a while, or has a round under way. The clock only runs while the round is open in the app. If the app closes or the phone sleeps, the clock stops, and coming back within half an hour carries on where it was, with the examiner told of the break. After longer than that, the sitting is over, so the round ends as it was left: it's marked, and what the grader finds is kept, but it doesn't count as an attempt, as a round cut short says too little about what the learner knows.

The pack's `examiner` add-on applies to every round, and its `[[examiner_styles]]` let the learner choose how the examiner behaves for each: how many hints it gives, how strict it is with time, how hard it probes. The sample pack's two styles show the idea.

## Drafts

A draft is a question added to a pack as it was found, such as from elsewhere, waiting to be made into an item with a check. Drafts are never practised. Add one in the app, under Packs, or with:

```sh
workshop pack import question.md --skills probability.counting --source "Where it's from" --kind probability
```

which reads the question from the file, or from stdin without one, writes it to `drafts/`, and commits it if the pack is a git repo. `--source` is free-form, in your own words, and `--kind` is optional. With more than one pack, say which with `--pack` and its id.

```markdown
+++
source = "Where it's from"
skills = ["probability.counting"]
kind = "probability"
added = "2026-11-14"
+++
Three dice are rolled. What's the chance that they all differ?
```

The author can make an item from a draft, with its check, and removes the draft when it does.

## Scripts

Mental maths expressions and probability simulations are in [Rhai](https://rhai.rs), a small scripting language much like Rust or JavaScript. Scripts can't read files, import modules or print, and each run is limited in how much it can do. Besides Rhai's own functions, they can use:

| | |
| --- | --- |
| `rand_int(low, high)` | An integer from `low` to `high`, inclusive. |
| `rand_float()` | A number from 0 up to 1. |
| `rand_bool(p)` | `true` with probability `p`. |
| `rand_choice(array)` | One of the array's items. |
| `shuffle(array)` | The array in a random order. |
| `sig(x, n)` | `x` rounded to `n` significant figures. |

A trial can end early with `return`, such as when drawing again until a condition holds:

```rhai
loop {
    let first = rand_bool(0.5);
    let second = rand_bool(0.5);
    if first || second { return first && second; }
}
```

## Checking a pack

```sh
workshop pack check ~/my-pack
```

reads every item, runs each one's check (only a lab's form, as Workshop can't carry a lab out), and lists what's wrong, exiting with an error if anything is. Warnings (such as a lesson segment over 180 words or a fixed colour in an SVG) are listed without failing the check. Items that can't be checked here, such as C++ without a compiler, are listed as skipped, with what to install, and don't count as wrong. Without a path, it checks the packs in your config, and the sample pack if there are none or `sample_pack` is set. CI runs it on the sample pack.
