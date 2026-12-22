//! Runs of the author through the model CLIs' own commands, with stand-ins for the CLIs, so no
//! model is ever called.

use std::path::Path;

use super::*;

/// A stand-in CLI: each call notes where it ran and its arguments, copies the files in
/// `write-<n>/` into where it runs, if there are any, and prints `reply-<n>`, counting calls
/// from 0. With `debug models`, it prints a model catalog.
fn fake_cli(dir: &Path, name: &str) -> String {
    let home = dir.join(name);
    std::fs::create_dir_all(&home).unwrap();
    let script = format!(
        r#"home='{home}'
if [ "$1" = debug ]; then echo '{{"models":[{{"slug":"gpt-9-sol"}}]}}'; exit 0; fi
n=$(cat "$home/count" 2>/dev/null || echo 0); echo $((n + 1)) > "$home/count"
pwd >> "$home/ran-in"
printf '%s\n' "$@" > "$home/args-$n"
cat > "$home/prompt-$n"
if [ -d "$home/write-$n" ]; then cp -R "$home/write-$n/." .; fi
case "$(head -c 10 "$home/prompt-$n")" in
  "Solve this") cat "$home/solved" ;;
  *) if grep -q 'sides.md' "$home/prompt-$n" && [ -f "$home/objects" ]; then cat "$home/objects"; else cat "$home/reply-$n" 2>/dev/null || cat "$home/reply"; fi ;;
esac
"#,
        home = home.display()
    );
    let path = home.join("cli.sh");
    std::fs::write(&path, script).unwrap();
    path.display().to_string()
}

fn claude_result(text: &str) -> String {
    serde_json::json!({ "type": "result", "is_error": false, "result": text }).to_string()
}

fn codex_message(text: &str) -> String {
    serde_json::json!({ "type": "item.completed", "item": { "type": "agent_message", "text": text } })
        .to_string()
}

fn antigravity_result(text: &str) -> String {
    let init = serde_json::json!({ "event": "init", "init": { "model": "gemini-4-neon-high" } });
    let result = serde_json::json!({
        "event": "result",
        "result": { "status": "SUCCESS", "response": text, "num_turns": 1 },
    });
    format!("{init}\n{result}\n")
}

fn card(question: &str) -> String {
    format!(
        "+++\nkind = \"card\"\nskills = [\"probability.counting\"]\n+++\n{question}\n\n## Answer\n\n21.\n"
    )
}

struct Setup {
    _dir: tempfile::TempDir,
    root: std::path::PathBuf,
    pack: std::path::PathBuf,
    config: Config,
    paths: Paths,
    learning: Learning,
    desk: Desk,
}

/// A copy of the sample pack in a git repo, and Claude Code and Codex as the author's writer and
/// reviewer, with their built-in commands, run by stand-ins.
fn setup() -> Setup {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().to_owned();
    let pack = root.join("pack");
    crate::pack_files::testing::sample_pack_repo(&pack);
    let mut config = Config::parse(&format!(
        "[learning]\npacks = [{:?}]\n[author]\nreviewer = {{ provider = \"codex\", model = \"sol\" }}\nmax_items = 3\ndiscussion_rounds = 1\nfix_rounds = 1\n",
        pack.display().to_string()
    ))
    .unwrap();
    let claude = fake_cli(&root, "claude");
    let codex = fake_cli(&root, "codex");
    let providers = &mut config.providers;
    let writer = providers.get_mut("claude").unwrap().agent.as_mut().unwrap();
    writer.command[0] = "sh".to_owned();
    writer.command.insert(1, claude);
    let reviewer = providers.get_mut("codex").unwrap();
    reviewer.command[0] = "sh".to_owned();
    reviewer.command.insert(1, codex.clone());
    reviewer.model_catalog = Some(vec![
        "sh".to_owned(),
        codex,
        "debug".to_owned(),
        "models".to_owned(),
    ]);
    reviewer.prespawn = false;
    config.solutions_dir = root.join("aoc");
    let paths = Paths::under(&root.join("home"));
    let learning = Learning::open(&config.learning, &paths.data_dir).unwrap();
    let desk = Desk::new(&paths.data_dir);
    Setup {
        _dir: dir,
        root,
        pack,
        config,
        paths,
        learning,
        desk,
    }
}

fn write(path: &Path, text: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

#[tokio::test]
async fn adds_what_both_agree_on_and_queues_the_rest() {
    let s = setup();
    let claude = s.root.join("claude");
    write(
        &claude.join("write-0/items/author/pips.md"),
        &card("How many pips on a standard die?"),
    );
    write(
        &claude.join("write-0/items/author/sides.md"),
        &card("How many sides?"),
    );
    // The writer tries to change the pack's manifest too, which is put back.
    write(
        &claude.join("write-0/pack.toml"),
        "id = \"taken-over\"\nname = \"x\"\n",
    );
    write(
        &claude.join("reply-0"),
        &claude_result(
            "Written.\n{\"items\": [{\"path\": \"items/author/pips.md\"}, {\"path\": \"items/author/sides.md\"}], \"questions\": [\"Shall I write more about dice?\"]}",
        ),
    );
    write(
        &claude.join("reply"),
        &claude_result("{\"position\": \"stands\", \"reply\": \"Any die has sides.\"}"),
    );
    let codex = s.root.join("codex");
    write(
        &codex.join("solved"),
        &codex_message("{\"answer\": \"21\", \"working\": \"1+2+...+6\"}"),
    );
    write(
        &codex.join("reply"),
        &codex_message("{\"agree\": true, \"ambiguous\": false, \"objection\": \"\"}"),
    );
    write(
        &codex.join("objects"),
        &codex_message(
            "{\"agree\": false, \"ambiguous\": true, \"objection\": \"Sides of what?\"}",
        ),
    );

    let notifier = Arc::new(workshop_push::Notifier::load(&s.paths.data_dir).unwrap());
    let last = run(
        &s.config,
        &s.paths,
        &s.learning,
        &s.desk,
        notifier,
        None,
        RunTrigger::Command,
    )
    .await
    .unwrap();
    assert_eq!(last.error, None, "{last:#?}");
    let report = last.report.as_ref().unwrap();
    assert_eq!(report.accepted.len(), 1, "{report:#?}");
    assert_eq!(report.accepted[0].path, "items/author/pips.md");
    assert_eq!(report.put_back, ["pack.toml"]);

    // Added to the pack and committed, on its branch, and the rest of the pack as it was.
    assert!(s.pack.join("items/author/pips.md").is_file());
    assert!(!s.pack.join("items/author/sides.md").exists());
    assert!(
        std::fs::read_to_string(s.pack.join("pack.toml"))
            .unwrap()
            .starts_with("# The sample pack")
    );
    let log = crate::pack_files::testing::log(&s.pack);
    assert_eq!(
        log[0],
        "Add an item from the author: How many pips on a standard die?"
    );
    assert!(last.commit.is_some());
    let status = crate::workspace::git(&s.pack, &["status", "--porcelain"])
        .await
        .unwrap();
    assert_eq!(status.trim(), "");

    // The writer ran in a copy of the pack, never the pack itself, confined as Claude Code's
    // agent command says.
    let ran_in = std::fs::read_to_string(claude.join("ran-in")).unwrap();
    for dir in ran_in.lines() {
        assert!(Path::new(dir).ends_with("copy/pack"), "{dir}");
        assert!(!Path::new(dir).starts_with(&s.pack));
    }
    let args = std::fs::read_to_string(claude.join("args-0")).unwrap();
    let args: Vec<&str> = args.lines().collect();
    assert!(args.contains(&"--restricted"));
    assert!(
        args.windows(2)
            .any(|w| w == ["--tools", "Read,Edit,Write,Glob,Grep"])
    );
    assert!(
        args.windows(2)
            .any(|w| w == ["--permission-prompts", "none"])
    );
    assert!(args.windows(2).any(|w| w == ["--model", "opus"]));
    // The reviewer runs with no tools, in its read-only sandbox, with the newest Sol.
    let args = std::fs::read_to_string(codex.join("args-0")).unwrap();
    assert!(
        args.lines()
            .collect::<Vec<_>>()
            .windows(2)
            .any(|w| w == ["--sandbox", "read-only"])
    );
    assert!(args.contains("gpt-9-sol"));
    assert!(!args.contains("workspace-write"));
    // Blind first: the answer wasn't in what it was asked to solve.
    let blind = std::fs::read_to_string(codex.join("prompt-0")).unwrap();
    assert!(blind.starts_with("Solve this"));
    assert!(!blind.contains("## Answer"));

    // What they couldn't agree on waits for approval, and the question is kept to answer.
    let queue = s.desk.queue().unwrap();
    assert_eq!(queue.len(), 1);
    assert_eq!(queue[0].item.path, "items/author/sides.md");
    assert!(
        queue[0]
            .item
            .reason
            .as_deref()
            .unwrap()
            .contains("Sides of what?")
    );
    let questions = s.desk.questions().unwrap();
    assert_eq!(questions[0].text, "Shall I write more about dice?");
    let history = s.desk.history().unwrap();
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].pack.as_deref(), Some("sample"));
    assert_eq!(history[0].trigger, Some(RunTrigger::Command));
    assert_eq!(history[0].added.len(), 1);
    assert_eq!(history[0].added[0].path, "items/author/pips.md");
    assert_eq!(history[0].queued.len(), 1);
    assert_eq!(history[0].commit, last.commit);
    assert!(!s.paths.data_dir.join("author/last-run.json").exists());
    assert!(summary(&last).contains("Waiting for your approval in the app:"));

    // Approved in the app, it's checked again, added and committed.
    let commit = approve(&s.config, &s.paths, &s.desk, &queue[0].id)
        .await
        .unwrap();
    assert!(commit.is_some());
    assert!(s.pack.join("items/author/sides.md").is_file());
    assert!(s.desk.queue().unwrap().is_empty());
    assert!(
        crate::pack_files::testing::log(&s.pack)[0]
            .starts_with("Add an item from the author, approved")
    );

    // The answer to its question goes to the next run, once.
    s.desk.answer(&questions[0].id, "Yes, harder ones").unwrap();
    write(&claude.join("reply-2"), &claude_result("{\"items\": []}"));
    let notifier = Arc::new(workshop_push::Notifier::load(&s.paths.data_dir).unwrap());
    let next = run(
        &s.config,
        &s.paths,
        &s.learning,
        &s.desk,
        notifier,
        None,
        RunTrigger::App,
    )
    .await
    .unwrap();
    assert_eq!(next.error, None);
    let prompt = std::fs::read_to_string(claude.join("prompt-2")).unwrap();
    assert!(prompt.contains("A: Yes, harder ones"), "{prompt}");
    assert!(s.desk.questions().unwrap()[0].told);
    let history = s.desk.history().unwrap();
    assert_eq!(history.len(), 2);
    assert_eq!(history[0].trigger, Some(RunTrigger::App));
    assert_eq!(history[1].trigger, Some(RunTrigger::Command));
}

#[tokio::test]
async fn reviews_with_the_writers_own_provider_in_a_call_of_its_own() {
    let mut s = setup();
    s.config.author.reviewer = Some(crate::config::AuthorModel {
        provider: "claude".to_owned(),
        model: "opus".to_owned(),
    });
    // Claude Code's own command, without tools, run by a stand-in of its own, which reads the
    // prompt as it's given and replies in plain text.
    let reviewer_cli = fake_cli(&s.root, "claude-reviewer");
    let claude = s.config.providers.get_mut("claude").unwrap();
    claude.command[0] = "sh".to_owned();
    claude.command.insert(1, reviewer_cli);
    claude.input = workshop_provider::InputMode::Stdin;
    claude.output = workshop_provider::OutputMode::Text;
    claude.prespawn = false;
    let writer = s.root.join("claude");
    write(
        &writer.join("write-0/items/author/pips.md"),
        &card("How many pips on a standard die?"),
    );
    write(
        &writer.join("reply-0"),
        &claude_result("{\"items\": [{\"path\": \"items/author/pips.md\"}]}"),
    );
    let reviewer = s.root.join("claude-reviewer");
    write(
        &reviewer.join("solved"),
        "{\"answer\": \"21\", \"working\": \"1+2+...+6\"}",
    );
    write(
        &reviewer.join("reply"),
        "{\"agree\": true, \"ambiguous\": false, \"objection\": \"\"}",
    );

    let notifier = Arc::new(workshop_push::Notifier::load(&s.paths.data_dir).unwrap());
    let last = run(
        &s.config,
        &s.paths,
        &s.learning,
        &s.desk,
        notifier,
        None,
        RunTrigger::Command,
    )
    .await
    .unwrap();
    assert_eq!(last.error, None, "{last:#?}");
    assert_eq!(last.report.as_ref().unwrap().accepted.len(), 1);
    // The reviewer ran apart from the writer, with no tools, and solved the item blind.
    let args = std::fs::read_to_string(reviewer.join("args-0")).unwrap();
    let args: Vec<&str> = args.lines().collect();
    assert!(args.windows(2).any(|w| w == ["--tools", ""]), "{args:?}");
    assert!(args.windows(2).any(|w| w == ["--model", "opus"]));
    assert!(!args.contains(&"--restricted"));
    let ran_in = std::fs::read_to_string(reviewer.join("ran-in")).unwrap();
    assert!(
        ran_in.lines().all(|dir| !dir.ends_with("copy/pack")),
        "{ran_in}"
    );
    let blind = std::fs::read_to_string(reviewer.join("prompt-0")).unwrap();
    assert!(blind.starts_with("Solve this"));
    assert!(!blind.contains("## Answer"));
}

// Antigravity refuses to run on Windows, as its hook is a shell command.
#[cfg(unix)]
#[tokio::test]
async fn reviews_with_antigravity_in_a_directory_of_each_calls_own() {
    let mut s = setup();
    s.config.author.reviewer = Some(crate::config::AuthorModel {
        provider: "antigravity".to_owned(),
        model: "gemini-4-neon-high".to_owned(),
    });
    let reviewer_cli = fake_cli(&s.root, "agy");
    let antigravity = s.config.providers.get_mut("antigravity").unwrap();
    antigravity.command[0] = "sh".to_owned();
    antigravity.command.insert(1, reviewer_cli);
    let writer = s.root.join("claude");
    write(
        &writer.join("write-0/items/author/pips.md"),
        &card("How many pips on a standard die?"),
    );
    write(
        &writer.join("reply-0"),
        &claude_result("{\"items\": [{\"path\": \"items/author/pips.md\"}]}"),
    );
    let reviewer = s.root.join("agy");
    write(
        &reviewer.join("solved"),
        &antigravity_result("{\"answer\": \"21\", \"working\": \"1+2+...+6\"}"),
    );
    write(
        &reviewer.join("reply"),
        &antigravity_result("{\"agree\": true, \"ambiguous\": false, \"objection\": \"\"}"),
    );

    let notifier = Arc::new(workshop_push::Notifier::load(&s.paths.data_dir).unwrap());
    let last = run(
        &s.config,
        &s.paths,
        &s.learning,
        &s.desk,
        notifier,
        None,
        RunTrigger::Command,
    )
    .await
    .unwrap();
    assert_eq!(last.error, None, "{last:#?}");
    assert_eq!(last.report.as_ref().unwrap().accepted.len(), 1);
    let args = std::fs::read_to_string(reviewer.join("args-0")).unwrap();
    let args: Vec<&str> = args.lines().collect();
    assert!(
        args.windows(2)
            .any(|w| w == ["--model", "gemini-4-neon-high"])
    );
    // Each call ran in a directory of its own, removed once it finished.
    let ran_in = std::fs::read_to_string(reviewer.join("ran-in")).unwrap();
    let ran_in: Vec<&Path> = ran_in.lines().map(Path::new).collect();
    assert!(ran_in.len() >= 2, "{ran_in:?}");
    for dir in &ran_in {
        let name = dir.file_name().unwrap().to_string_lossy();
        assert!(name.starts_with("call-"), "{}", dir.display());
        assert!(!dir.exists(), "{} wasn't removed", dir.display());
    }
    let blind = std::fs::read_to_string(reviewer.join("prompt-0")).unwrap();
    assert!(blind.starts_with("Solve this"));
    assert!(!blind.contains("## Answer"));
}

#[tokio::test]
async fn refuses_to_run_without_a_pack_of_ones_own() {
    let s = setup();
    let notifier = || Arc::new(workshop_push::Notifier::load(&s.paths.data_dir).unwrap());
    let mut sample = s.config.clone();
    sample.learning.packs.clear();
    let last = run(
        &sample,
        &s.paths,
        &s.learning,
        &s.desk,
        notifier(),
        None,
        RunTrigger::Command,
    )
    .await
    .unwrap();
    assert!(last.error.unwrap().contains("pack of your own"));

    // Only one run at a time.
    let _held = s.desk.try_lock().unwrap().unwrap();
    assert!(s.desk.try_lock().unwrap().is_none());
    assert!(
        run(
            &s.config,
            &s.paths,
            &s.learning,
            &s.desk,
            notifier(),
            None,
            RunTrigger::Command,
        )
        .await
        .is_err()
    );
}

#[test]
fn tells_devices_about_a_question() {
    let message = notification("Harder sums?");
    assert_eq!(message.title, "A question from the author");
    assert_eq!(message.url, "/author");
}

#[tokio::test]
async fn runs_on_its_schedule_for_each_pack_keeping_when_it_last_ran() {
    use std::sync::atomic::{AtomicBool, Ordering};

    use schedule::{Looked, Scheduler};

    let s = setup();
    let claude = s.root.join("claude");
    write(
        &claude.join("reply"),
        &claude_result("Nothing to add.\n{\"items\": [], \"questions\": []}"),
    );
    let calls = || {
        std::fs::read_to_string(claude.join("count"))
            .map_or(0, |count| count.trim().parse::<u32>().unwrap())
    };
    let notifier = Arc::new(workshop_push::Notifier::load(&s.paths.data_dir).unwrap());
    let running = AtomicBool::new(false);
    let now = 1_800_000_000_000;
    let week = 7 * 24 * 60 * 60 * 1000;

    let scheduler = |config, desk| Scheduler {
        config,
        paths: &s.paths,
        learning: &s.learning,
        desk,
        notifier: notifier.clone(),
        running: &running,
    };
    // Off when scheduled = false.
    let mut off = s.config.clone();
    off.author.scheduled = false;
    assert_eq!(
        scheduler(&off, &s.desk).look(now).await.unwrap(),
        Looked::Off
    );

    let mut config = s.config.clone();
    config.author.every = "7d".parse().unwrap();
    config.author.after = None;
    config.author.pace_weeks = 0;
    let scheduled = scheduler(&config, &s.desk);
    // Nothing has run, so it's due now.
    assert_eq!(
        scheduled.look(now).await.unwrap(),
        Looked::Ran(vec!["sample".to_owned()])
    );
    assert_eq!(calls(), 1);
    assert!(!running.load(Ordering::SeqCst));
    assert!(s.desk.history().unwrap()[0].error.is_none());
    assert_eq!(
        s.desk.history().unwrap()[0].trigger,
        Some(RunTrigger::Scheduled)
    );

    // Not again until a week later, even from a scheduler started afresh, as after a restart.
    let desk = Desk::new(&s.paths.data_dir);
    assert!(matches!(
        scheduler(&config, &desk).look(now + 60_000).await.unwrap(),
        Looked::Wait(_)
    ));
    assert_eq!(
        schedule::next_scheduled(&config, &s.desk, now + 60_000).unwrap(),
        Some(now + week)
    );
    assert_eq!(calls(), 1);

    // While a run from the app is going, it waits.
    running.store(true, Ordering::SeqCst);
    assert_eq!(scheduled.look(now + week).await.unwrap(), Looked::Busy);
    running.store(false, Ordering::SeqCst);
    // And while the command holds the author's lock.
    let held = s.desk.try_lock().unwrap().unwrap();
    assert_eq!(scheduled.look(now + week).await.unwrap(), Looked::Busy);
    drop(held);
    assert_eq!(calls(), 1);

    assert_eq!(
        scheduled.look(now + week).await.unwrap(),
        Looked::Ran(vec!["sample".to_owned()])
    );
    assert_eq!(calls(), 2);

    // Never for the built-in sample pack.
    let mut sample_only = config.clone();
    sample_only.learning.packs.clear();
    assert_eq!(
        scheduler(&sample_only, &s.desk)
            .look(now + 10 * week)
            .await
            .unwrap(),
        Looked::Off
    );
    assert_eq!(calls(), 2);
}

#[test]
fn asks_for_harder_problems_in_the_skills_whose_problems_were_found_too_easy() {
    let s = setup();
    let now = crate::learning::now_ms();
    let attempt = |id: &str, item: &str, rating| workshop_learning::Attempt {
        id: format!("attempt-{id}"),
        item: item.to_owned(),
        answered_at: now,
        duration_ms: 1000,
        rating,
        response: None,
        seed: None,
    };
    use workshop_learning::Rating;
    let record = |a| s.learning.record_problem(a, &[], now).unwrap();
    assert!(record(attempt("1", "sample/islands", Rating::Easy)));
    assert!(record(attempt("2", "sample/fewest-hops", Rating::Easy)));
    assert!(!record(attempt("3", "sample/pair-sums", Rating::Again)));
    // Work in a codebase counts as a problem.
    assert!(record(attempt("4", "sample/word-counts", Rating::Easy)));
    let pack = Pack::load(&s.pack).unwrap();
    let brief = brief(&s.learning, &pack, None, &[], now).unwrap();
    let graphs = &brief.too_easy[0];
    assert_eq!(graphs.skill, "algorithms.graphs");
    assert_eq!(graphs.level, 4);
    let titles: Vec<&str> = graphs.retired.iter().map(|(t, _)| t.as_str()).collect();
    assert_eq!(titles.len(), 2);
    assert!(titles.contains(&"Count the islands"), "{titles:?}");
    assert!(
        brief.levels.contains(&("algorithms.graphs".to_owned(), 4)),
        "{:?}",
        brief.levels
    );
    // Forgotten, a skill's problems should be easier.
    let hashing = brief
        .levels
        .iter()
        .find(|(skill, _)| skill == "algorithms.hashing")
        .unwrap();
    assert!(hashing.1 < 3, "{hashing:?}");
    let debugging = brief
        .too_easy
        .iter()
        .find(|skill| skill.skill == "debugging")
        .unwrap_or_else(|| panic!("{:?}", brief.too_easy));
    assert_eq!(debugging.retired[0].0, "Word counts that are one too many");
    assert!(
        brief.levels.contains(&("debugging".to_owned(), 3)),
        "{:?}",
        brief.levels
    );
}

#[test]
fn asks_for_harder_variants_of_items_with_a_fixed_answer_retired_as_too_easy() {
    let s = setup();
    let now = crate::learning::now_ms();
    let easy = |id: &str, item: &str| workshop_learning::Attempt {
        id: format!("attempt-{id}"),
        item: item.to_owned(),
        answered_at: now,
        duration_ms: 1000,
        rating: workshop_learning::Rating::Easy,
        response: None,
        seed: None,
    };
    let retire = |attempt: &workshop_learning::Attempt| workshop_learning::RetirementChange {
        id: attempt.id.clone(),
        item: attempt.item.clone(),
        at: attempt.answered_at,
        retired: true,
    };
    let reading = easy("1", "sample/negative-division");
    let probability = easy("2", "sample/two-dice-seven");
    // Got it, rather than retired, says nothing about being too easy.
    let got_it = easy("3", "sample/overflowing-sum");
    let request = crate::learning::SyncRequest {
        retirements: vec![retire(&reading), retire(&probability)],
        attempts: vec![reading, probability, got_it],
        ..Default::default()
    };
    let clock = workshop_learning::Clock {
        now,
        utc_offset_minutes: 0,
    };
    s.learning.sync(&request, clock).unwrap();
    let pack = Pack::load(&s.pack).unwrap();
    let brief = brief(&s.learning, &pack, None, &[], now).unwrap();
    // They're no coding problems, so they're asked for apart from those, and don't change how
    // hard a skill's problems should be.
    assert!(brief.too_easy.is_empty(), "{:?}", brief.too_easy);
    assert!(brief.levels.is_empty(), "{:?}", brief.levels);
    let skills: Vec<(&str, u8, Vec<&str>)> = brief
        .fixed_too_easy
        .iter()
        .map(|t| {
            let titles = t.retired.iter().map(|(title, _)| title.as_str()).collect();
            (t.skill.as_str(), t.level, titles)
        })
        .collect();
    // With no difficulty given, each is taken as 3, so new ones should be 4.
    assert_eq!(
        skills,
        [
            ("cpp.semantics", 4, vec!["Dividing negative numbers"]),
            (
                "probability.counting",
                4,
                vec!["Two fair dice are rolled. What's the probability…"]
            ),
        ]
    );
}

#[tokio::test]
async fn approve_rejects_unparsed_item_and_cleans_up_written_files() {
    let s = setup();
    let item_path = "items/missing-from-report.md";
    // The written file is not a valid pack item (no front matter) under a path the pack loader
    // ignores or doesn't include in report.items for `item.path`.
    let mut files = std::collections::BTreeMap::new();
    files.insert("notes/stray.txt".to_owned(), "not an item\n".to_owned());
    let queued = Queued {
        id: "queued-unparsed".to_owned(),
        pack: "sample".to_owned(),
        at: 1,
        item: workshop_author::Written {
            path: item_path.to_owned(),
            id: "missing-from-report".to_owned(),
            label: "Missing from report".to_owned(),
            skills: vec!["probability.counting".to_owned()],
            files,
            from_draft: None,
            transcript: Vec::new(),
            reason: Some("needs review".to_owned()),
            items: Vec::new(),
            linked: Vec::new(),
            chess_evaluations: None,
        },
    };
    s.desk.enqueue(vec![queued]).unwrap();

    let err = approve(&s.config, &s.paths, &s.desk, "queued-unparsed")
        .await
        .expect_err("item missing from check report must not be approved");
    assert!(
        format!("{err:#}").contains("doesn't pass its check"),
        "{err:#}"
    );
    assert!(
        !s.pack.join("notes/stray.txt").exists(),
        "written file must be cleaned up on rejection"
    );
    assert_eq!(s.desk.queue().unwrap().len(), 1);
}

#[cfg(unix)]
#[tokio::test]
async fn approve_restores_draft_and_cleans_up_files_when_commit_fails() {
    use std::os::unix::fs::PermissionsExt;

    let s = setup();
    let draft_rel = "drafts/counting-draft.md";
    let draft_path = s.pack.join(draft_rel);
    let draft_contents =
        "+++\nskills = [\"probability.counting\"]\n+++\nHow many ways to pick 2 from 7?\n";
    std::fs::create_dir_all(draft_path.parent().unwrap()).unwrap();
    std::fs::write(&draft_path, draft_contents).unwrap();
    crate::workspace::git(&s.pack, &["add", "--", draft_rel])
        .await
        .unwrap();
    crate::workspace::git(&s.pack, &["commit", "--quiet", "-m", "Add draft"])
        .await
        .unwrap();

    // Force `git commit` to fail via a failing pre-commit hook.
    let hook = s.pack.join(".git/hooks/pre-commit");
    std::fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
    let mut perms = std::fs::metadata(&hook).unwrap().permissions();
    perms.set_mode(0o755);
    std::fs::set_permissions(&hook, perms).unwrap();

    let item_rel = "items/probability/choose-two-from-seven.md";
    let mut files = std::collections::BTreeMap::new();
    files.insert(
        item_rel.to_owned(),
        card("How many ways are there to choose 2 items from 7?"),
    );
    let queued = Queued {
        id: "queued-commit-fail".to_owned(),
        pack: "sample".to_owned(),
        at: 2,
        item: workshop_author::Written {
            path: item_rel.to_owned(),
            id: "choose-two-from-seven".to_owned(),
            label: "Choose two from seven".to_owned(),
            skills: vec!["probability.counting".to_owned()],
            files,
            from_draft: Some(draft_rel.to_owned()),
            transcript: Vec::new(),
            reason: Some("needs review".to_owned()),
            items: Vec::new(),
            linked: Vec::new(),
            chess_evaluations: None,
        },
    };
    s.desk.enqueue(vec![queued]).unwrap();

    let err = approve(&s.config, &s.paths, &s.desk, "queued-commit-fail")
        .await
        .expect_err("commit failure must fail approve");
    assert!(format!("{err:#}").contains("committing"), "{err:#}");
    assert!(
        !s.pack.join(item_rel).exists(),
        "written item file must be removed when commit fails"
    );
    assert_eq!(
        std::fs::read_to_string(&draft_path).unwrap(),
        draft_contents,
        "draft file must be restored when commit fails"
    );
    assert_eq!(s.desk.queue().unwrap().len(), 1);
}

fn sample_lesson_md() -> &'static str {
    "+++\nkind = \"lesson\"\ntitle = \"How hash tables handle collisions\"\nskills = [\"data-structures\", \"algorithms.complexity\"]\n\n[[sources]]\ntitle = \"Python's dict implementation notes\"\nurl = \"https://github.com/python/cpython/blob/main/Objects/dictnotes.txt\"\n\n[[checks]]\nsegment = 1\nprompt = \"What happens to lookup cost when all keys hash to one bucket?\"\nchoices = [\"Still O(1)\", \"Degrades to O(n)\", \"Triggers an error\"]\nanswer = 2\nexplanation = \"All keys share one chain, so lookup scans up to n entries.\"\n+++\nWhy hash table lookups stay fast on average and when collisions make them linear.\n\n## Buckets and load factor\n\nA hash table maps each key to a bucket index and resizes as load factor grows, keeping buckets short.\n\n![Hash buckets](buckets.svg)\n\n## Explain\n\nWhy does resizing keep average hash table lookup O(1)?\n\n## Explain answer\n\nResizing bounds the load factor so the expected number of keys per bucket stays constant.\n"
}

fn sample_lesson_svg() -> &'static str {
    "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 60\"><rect x=\"10\" y=\"10\" width=\"180\" height=\"40\" fill=\"none\" stroke=\"currentColor\"/><text x=\"100\" y=\"35\" text-anchor=\"middle\" fill=\"currentColor\">Buckets</text></svg>\n"
}

fn linked_hash_card(question: &str) -> String {
    format!(
        "+++\nkind = \"card\"\nskills = [\"data-structures\"]\nlesson = \"hash-collisions\"\nsegment = 1\n+++\n{question}\n\n## Answer\n\nBecause collisions are bounded by load factor.\n"
    )
}

#[test]
fn tells_the_writer_the_topics_no_lesson_teaches_yet() {
    let s = setup();
    let now = crate::learning::now_ms();
    let manifest = s.pack.join("pack.toml");
    let outlined = std::fs::read_to_string(&manifest).unwrap().replacen(
        "id = \"data-structures\"\nname = \"Data structures\"\n",
        "id = \"data-structures\"\nname = \"Data structures\"\ntopics = [\n  { id = \"heaps\", name = \"Binary heaps\" },\n  { id = \"hash-tables\", name = \"Hash tables\" },\n  { id = \"dynamic-arrays\", name = \"Dynamic arrays\" },\n]\n",
        1,
    );
    std::fs::write(&manifest, outlined).unwrap();
    let lesson = s.pack.join("items/lessons/binary-heaps/item.md");
    let taught = std::fs::read_to_string(&lesson).unwrap().replacen(
        "minutes = 4\n",
        "minutes = 4\ntopic = \"data-structures/heaps\"\n",
        1,
    );
    std::fs::write(&lesson, taught).unwrap();
    // Asking for a lesson on one of its cards makes the skill one the run targets.
    s.learning
        .store()
        .record_lesson_requests(
            &[workshop_learning::LessonRequest {
                id: "lesson-req-hash".to_owned(),
                item: "sample/hash-table-lookups".to_owned(),
                requested_at: now,
            }],
            now,
        )
        .unwrap();
    let pack = Pack::load(&s.pack).unwrap();
    assert!(pack.problems.is_empty(), "{:?}", pack.problems);
    let b = brief(&s.learning, &pack, None, &[], now).unwrap();
    let coverage = b
        .skill_coverage
        .iter()
        .find(|c| c.skill == "data-structures")
        .unwrap();
    assert_eq!(
        coverage.untaught_topics,
        [
            ("hash-tables".to_owned(), "Hash tables".to_owned()),
            ("dynamic-arrays".to_owned(), "Dynamic arrays".to_owned()),
        ]
    );
    // No lesson of it has been done, so none of its topics is covered.
    let skills = s
        .learning
        .skill_mastery(workshop_learning::Clock {
            now,
            utc_offset_minutes: 0,
        })
        .unwrap();
    let data_structures = skills
        .iter()
        .find(|m| m.skill == "data-structures")
        .unwrap();
    assert_eq!((data_structures.topics, data_structures.covered), (3, 0));
}

#[tokio::test]
async fn writes_lesson_links_requested_item_and_answers_and_drops_requests() {
    let s = setup();
    let now = crate::learning::now_ms();
    // Record a lesson request for an existing unlinked card in the sample pack.
    s.learning
        .store()
        .record_lesson_requests(
            &[workshop_learning::LessonRequest {
                id: "lesson-req-hash".to_owned(),
                item: "sample/hash-table-lookups".to_owned(),
                requested_at: now,
            }],
            now,
        )
        .unwrap();
    let pack = Pack::load(&s.pack).unwrap();
    let b = brief(&s.learning, &pack, None, &[], now).unwrap();
    assert_eq!(b.lesson_requests.len(), 1);
    assert_eq!(b.lesson_requests[0].id, "hash-table-lookups");
    assert!(b.lesson_requests[0].prompt.contains("hash table"));
    assert!(b.lesson_requests[0].answer.contains("bucket"));
    assert!(b.lesson_requests[0].explanation.is_some());
    assert!(
        b.skill_coverage
            .iter()
            .any(|c| c.skill == "data-structures" && c.lessons == 1)
    );

    // Writer writes a lesson + 3 new items and links items/cards/hash-table-lookups.md to it.
    let claude = s.root.join("claude");
    write(
        &claude.join("write-0/items/lessons/hash-collisions/item.md"),
        sample_lesson_md(),
    );
    write(
        &claude.join("write-0/items/lessons/hash-collisions/buckets.svg"),
        sample_lesson_svg(),
    );
    for i in 1..=3 {
        write(
            &claude.join(format!("write-0/items/author/hc-{i}.md")),
            &linked_hash_card(&format!("Hash collision question {i}?")),
        );
    }
    let original_card =
        std::fs::read_to_string(s.pack.join("items/cards/hash-table-lookups.md")).unwrap();
    let linked_card = original_card.replacen(
        "skills = [\"data-structures\", \"algorithms.complexity\"]\n",
        "skills = [\"data-structures\", \"algorithms.complexity\"]\nlesson = \"hash-collisions\"\nsegment = 1\n",
        1,
    );
    write(
        &claude.join("write-0/items/cards/hash-table-lookups.md"),
        &linked_card,
    );
    write(
        &claude.join("reply-0"),
        &claude_result("{\"items\": [], \"questions\": []}"),
    );
    let codex = s.root.join("codex");
    write(
        &codex.join("solved"),
        &codex_message("{\"answer\": \"O(1)\", \"working\": \"bounded load factor\"}"),
    );
    write(
        &codex.join("reply"),
        &codex_message("{\"agree\": true, \"ambiguous\": false, \"objection\": \"\"}"),
    );

    let notifier = Arc::new(workshop_push::Notifier::load(&s.paths.data_dir).unwrap());
    let last = run(
        &s.config,
        &s.paths,
        &s.learning,
        &s.desk,
        notifier,
        None,
        RunTrigger::Command,
    )
    .await
    .unwrap();
    assert_eq!(last.error, None, "{last:#?}");
    let report = last.report.as_ref().unwrap();
    assert_eq!(report.accepted.len(), 4, "{report:#?}");
    assert_eq!(report.linked.len(), 1, "{report:#?}");
    assert_eq!(report.linked[0].path, "items/cards/hash-table-lookups.md");
    assert!(last.commit.is_some());

    // The writer saw the lesson request in its prompt.
    let writer_prompt = std::fs::read_to_string(claude.join("prompt-0")).unwrap();
    assert!(writer_prompt.contains("Requests for lessons come first"));
    assert!(writer_prompt.contains("items/cards/hash-table-lookups.md"));

    // Summary and commit message both list the linked item.
    let text = summary(&last);
    assert!(text.contains("Linked:"), "{text}");
    assert!(text.contains("items/cards/hash-table-lookups.md"), "{text}");
    let full_commit = crate::workspace::git(&s.pack, &["log", "-1", "--format=%B"])
        .await
        .unwrap();
    assert!(
        full_commit.contains("Linked to new lessons:"),
        "{full_commit}"
    );
    assert!(
        full_commit.contains("items/cards/hash-table-lookups.md"),
        "{full_commit}"
    );
    // The pack now has the lesson, its 3 items, and the linked card, with a clean git tree.
    let reloaded = Pack::load(&s.pack).unwrap();
    assert!(reloaded.item("hash-collisions").is_some());
    assert_eq!(
        reloaded
            .item("hash-table-lookups")
            .unwrap()
            .lesson
            .as_ref()
            .unwrap()
            .id,
        "hash-collisions"
    );
    let status = crate::workspace::git(&s.pack, &["status", "--porcelain"])
        .await
        .unwrap();
    assert_eq!(status.trim(), "");

    // Once linked, the request is answered and no longer waiting.
    assert!(
        s.learning
            .waiting_lesson_requests_in(std::slice::from_ref(&reloaded))
            .unwrap()
            .is_empty()
    );

    // A request for an item that's removed from the pack is dropped.
    s.learning
        .store()
        .record_lesson_requests(
            &[workshop_learning::LessonRequest {
                id: "lesson-req-gone".to_owned(),
                item: "sample/stable-sorting".to_owned(),
                requested_at: now + 1,
            }],
            now + 1,
        )
        .unwrap();
    assert_eq!(s.learning.waiting_lesson_requests().unwrap().len(), 1);
    std::fs::remove_file(s.pack.join("items/cards/stable-sorting.md")).unwrap();
    assert!(s.learning.waiting_lesson_requests().unwrap().is_empty());
    assert!(s.learning.store().lesson_requests().unwrap().is_empty());
}

#[tokio::test]
async fn approving_a_queued_lesson_adds_its_items_and_links() {
    let s = setup();
    let claude = s.root.join("claude");
    write(
        &claude.join("write-0/items/lessons/hash-collisions/item.md"),
        sample_lesson_md(),
    );
    write(
        &claude.join("write-0/items/lessons/hash-collisions/buckets.svg"),
        sample_lesson_svg(),
    );
    for i in 1..=3 {
        write(
            &claude.join(format!("write-0/items/author/hc-{i}.md")),
            &linked_hash_card(&format!("Hash collision question {i}?")),
        );
    }
    let original_card =
        std::fs::read_to_string(s.pack.join("items/cards/hash-table-lookups.md")).unwrap();
    let linked_card = original_card.replacen(
        "skills = [\"data-structures\", \"algorithms.complexity\"]\n",
        "skills = [\"data-structures\", \"algorithms.complexity\"]\nlesson = \"hash-collisions\"\nsegment = 1\n",
        1,
    );
    write(
        &claude.join("write-0/items/cards/hash-table-lookups.md"),
        &linked_card,
    );
    write(
        &claude.join("reply-0"),
        &claude_result("{\"items\": [], \"questions\": []}"),
    );
    write(
        &claude.join("reply"),
        &claude_result("{\"position\": \"stands\", \"reply\": \"The source is accurate.\"}"),
    );
    // Reviewer objects to the lesson (by matching its path in the audit prompt) and agrees with its items.
    let codex = s.root.join("codex");
    write(
        &codex.join("solved"),
        &codex_message("{\"answer\": \"O(1)\", \"working\": \"bounded load factor\"}"),
    );
    write(
        &codex.join("reply"),
        &codex_message("{\"agree\": true, \"ambiguous\": false, \"objection\": \"\"}"),
    );
    // Override the fake codex script so it objects to "Audit this lesson" prompts.
    let codex_script = codex.join("cli.sh");
    let script = std::fs::read_to_string(&codex_script).unwrap();
    let updated = script.replace(
        "\"Solve this\") cat \"$home/solved\" ;;",
        "\"Solve this\") cat \"$home/solved\" ;;\n  \"Audit this\") cat \"$home/objects\" ;;",
    );
    std::fs::write(&codex_script, updated).unwrap();
    write(
        &codex.join("objects"),
        &codex_message(
            "{\"agree\": false, \"ambiguous\": false, \"objection\": \"Check load factor threshold.\"}",
        ),
    );

    let notifier = Arc::new(workshop_push::Notifier::load(&s.paths.data_dir).unwrap());
    let last = run(
        &s.config,
        &s.paths,
        &s.learning,
        &s.desk,
        notifier,
        None,
        RunTrigger::Command,
    )
    .await
    .unwrap();
    assert_eq!(last.error, None, "{last:#?}");
    let report = last.report.as_ref().unwrap();
    assert!(report.accepted.is_empty(), "{report:#?}");
    assert!(report.linked.is_empty(), "{report:#?}");
    assert_eq!(report.queued.len(), 1, "{report:#?}");
    assert_eq!(report.queued[0].items.len(), 3);
    assert_eq!(report.queued[0].linked.len(), 1);
    // Nothing was written to the pack yet.
    assert!(
        !s.pack
            .join("items/lessons/hash-collisions/item.md")
            .exists()
    );
    assert!(!s.pack.join("items/author/hc-1.md").exists());
    assert_eq!(
        std::fs::read_to_string(s.pack.join("items/cards/hash-table-lookups.md")).unwrap(),
        original_card
    );

    // Approving the queued lesson adds the lesson, its 3 items, and the link in one commit.
    let queue = s.desk.queue().unwrap();
    let commit = approve(&s.config, &s.paths, &s.desk, &queue[0].id)
        .await
        .unwrap();
    assert!(commit.is_some());
    assert!(s.desk.queue().unwrap().is_empty());
    assert!(
        s.pack
            .join("items/lessons/hash-collisions/item.md")
            .is_file()
    );
    for i in 1..=3 {
        assert!(s.pack.join(format!("items/author/hc-{i}.md")).is_file());
    }
    let reloaded = Pack::load(&s.pack).unwrap();
    assert_eq!(
        reloaded
            .item("hash-table-lookups")
            .unwrap()
            .lesson
            .as_ref()
            .unwrap()
            .id,
        "hash-collisions"
    );
    let status = crate::workspace::git(&s.pack, &["status", "--porcelain"])
        .await
        .unwrap();
    assert_eq!(status.trim(), "");
}

/// Writes a minimal pack with custom manifest and numbered cards.
fn write_small_pack(dir: &Path, manifest: &str, items: &[(&str, &str)]) {
    write(&dir.join("pack.toml"), manifest);
    for (rel, body) in items {
        write(&dir.join(rel), body);
    }
}

#[test]
fn pacing_counts_untried_items_and_28_day_pace_with_goals_and_tracks() {
    let dir = tempfile::tempdir().unwrap();
    let pack_dir = dir.path().join("pack");
    let manifest = r#"
id = "study"
name = "Study"

[[skills]]
id = "graphs"
name = "Graphs"

[[skills]]
id = "bonus"
name = "Bonus"

[[tracks]]
id = "drills"
name = "Drills"
continue = false

[[goals]]
id = "core"
name = "Core"
skills = ["graphs"]
"#;
    let mut items: Vec<(String, String)> = Vec::new();
    for i in 1..=18 {
        items.push((
            format!("items/cards/g-{i:02}.md"),
            format!(
                "+++\nkind = \"card\"\nskills = [\"graphs\"]\n+++\nQ{i}?\n\n## Answer\n\nA{i}.\n"
            ),
        ));
    }
    // Outside any goal: excluded when the pack has goals.
    for i in 1..=3 {
        items.push((
            format!("items/cards/b-{i}.md"),
            format!(
                "+++\nkind = \"card\"\nskills = [\"bonus\"]\n+++\nB{i}?\n\n## Answer\n\nB{i}.\n"
            ),
        ));
    }
    // In a `continue = false` track with a goal skill: still counts towards pacing.
    for i in 1..=2 {
        items.push((
            format!("items/cards/d-{i}.md"),
            format!("+++\nkind = \"card\"\nskills = [\"graphs\"]\ntrack = \"drills\"\n+++\nD{i}?\n\n## Answer\n\nD{i}.\n"),
        ));
    }
    // A lesson: always excluded.
    items.push((
        "items/lessons/graph-basics/item.md".to_owned(),
        "+++\nkind = \"lesson\"\ntitle = \"Graph basics\"\nskills = [\"graphs\"]\n[[sources]]\ntitle = \"Intro\"\nurl = \"https://example.com/graphs\"\n+++\nSummary.\n\n## Basics\n\nNodes and edges.\n\n## Explain\n\nWhat is a graph?\n\n## Explain answer\n\nNodes and edges.\n".to_owned(),
    ));
    let refs: Vec<(&str, &str)> = items
        .iter()
        .map(|(p, b)| (p.as_str(), b.as_str()))
        .collect();
    write_small_pack(&pack_dir, manifest, &refs);

    let config = Config::parse(&format!(
        "[learning]\npacks = [{:?}]\n",
        pack_dir.display().to_string()
    ))
    .unwrap();
    let learning = Learning::open(&config.learning, &dir.path().join("data")).unwrap();
    let pack = Pack::load(&pack_dir).unwrap();
    let day = workshop_learning::schedule::DAY_MS;
    let now = 1_800_000_000_000;

    // Nothing attempted yet: 20 counting items, pace 0, threshold min 5.
    let initial = pacing(&learning, &pack, 2, now).unwrap();
    assert_eq!(initial.total, 20);
    assert_eq!(initial.untried, 20);
    assert_eq!(initial.started_last_28_days, 0);
    assert_eq!(initial.pace, 0.0);
    assert_eq!(initial.threshold, 5);
    assert_eq!(initial.weeks_left, None);
    assert!(!initial.running_low);

    // Flag one untried item and retire another: neither is untried.
    learning
        .store()
        .record_flags(&[workshop_learning::FlagChange {
            id: "flag-item-01".to_owned(),
            item: "study/g-01".to_owned(),
            at: now - day,
            flagged: true,
            note: Some("typo".to_owned()),
        }])
        .unwrap();
    learning
        .store()
        .record_retirements(&[workshop_learning::RetirementChange {
            id: "retire-item-02".to_owned(),
            item: "study/g-02".to_owned(),
            at: now - day,
            retired: true,
        }])
        .unwrap();

    // Attempts:
    // - g-03 first attempted 35 days ago, then reviewed 2 days ago: does NOT count in 28d pace.
    // - g-04..=g-13 (10 items) + d-1 (in `continue = false` track, 1 item) = 11 items first
    //   attempted within the last 28 days (g-04 attempted twice).
    // - b-1 (outside goal) attempted within 28d: does NOT count.
    let mut attempts = vec![
        workshop_learning::Attempt {
            id: "attempt-old-01".to_owned(),
            item: "study/g-03".to_owned(),
            answered_at: now - 35 * day,
            duration_ms: 1000,
            rating: workshop_learning::Rating::Good,
            response: None,
            seed: None,
        },
        workshop_learning::Attempt {
            id: "attempt-old-review".to_owned(),
            item: "study/g-03".to_owned(),
            answered_at: now - 2 * day,
            duration_ms: 1000,
            rating: workshop_learning::Rating::Good,
            response: None,
            seed: None,
        },
        workshop_learning::Attempt {
            id: "attempt-bonus-01".to_owned(),
            item: "study/b-1".to_owned(),
            answered_at: now - day,
            duration_ms: 1000,
            rating: workshop_learning::Rating::Good,
            response: None,
            seed: None,
        },
        workshop_learning::Attempt {
            id: "attempt-drill-01".to_owned(),
            item: "study/d-1".to_owned(),
            answered_at: now - day,
            duration_ms: 1000,
            rating: workshop_learning::Rating::Good,
            response: None,
            seed: None,
        },
    ];
    for i in 4..=13 {
        attempts.push(workshop_learning::Attempt {
            id: format!("attempt-recent-{i:02}"),
            item: format!("study/g-{i:02}"),
            answered_at: now - i64::from(i) * day,
            duration_ms: 1000,
            rating: workshop_learning::Rating::Good,
            response: None,
            seed: None,
        });
    }
    attempts.push(workshop_learning::Attempt {
        id: "attempt-recent-04-again".to_owned(),
        item: "study/g-04".to_owned(),
        answered_at: now - day,
        duration_ms: 1000,
        rating: workshop_learning::Rating::Good,
        response: None,
        seed: None,
    });
    learning.store().record(&attempts, now).unwrap();

    // Remaining untried: g-14..=g-18 (5 items) + d-2 (1 item) = 6 items.
    // Pace: 11 / 4 = 2.75/week -> ceil(2 * 2.75) = 6 -> 6 is NOT fewer than 6.
    let mid = pacing(&learning, &pack, 2, now).unwrap();
    assert_eq!(mid.untried, 6);
    assert_eq!(mid.started_last_28_days, 11);
    assert_eq!(mid.pace, 2.75);
    assert_eq!(mid.threshold, 6);
    assert!(!mid.running_low);
    assert!((mid.weeks_left.unwrap() - (6.0 / 2.75)).abs() < 1e-9);

    // Attempt g-14 too -> 5 untried, 12 started (pace 3.0, threshold 6) -> running low!
    learning
        .store()
        .record(
            &[workshop_learning::Attempt {
                id: "attempt-recent-14".to_owned(),
                item: "study/g-14".to_owned(),
                answered_at: now - day,
                duration_ms: 1000,
                rating: workshop_learning::Rating::Good,
                response: None,
                seed: None,
            }],
            now,
        )
        .unwrap();
    let low = pacing(&learning, &pack, 2, now).unwrap();
    assert_eq!(low.untried, 5);
    assert_eq!(low.started_last_28_days, 12);
    assert_eq!(low.pace, 3.0);
    assert_eq!(low.threshold, 6);
    assert!(low.running_low);

    // pace_weeks = 0 turns pacing off: always running_low, threshold 0.
    let off = pacing(&learning, &pack, 0, now).unwrap();
    assert_eq!(off.threshold, 0);
    assert!(off.running_low);

    // A pack whose items are all in a `continue = false` track (with its own goal) counts them
    // instead of always looking empty and running low.
    let side_dir = dir.path().join("side");
    let side_manifest = "id = \"side\"\nname = \"Side\"\n[[skills]]\nid = \"s\"\nname = \"S\"\n[[tracks]]\nid = \"side-track\"\nname = \"Side track\"\ncontinue = false\n[[goals]]\nid = \"side-goal\"\nname = \"Side goal\"\nskills = [\"s\"]\n";
    let side_items: Vec<(String, String)> = (1..=6)
        .map(|i| {
            (
                format!("items/s-{i}.md"),
                format!("+++\nkind = \"card\"\nskills = [\"s\"]\ntrack = \"side-track\"\n+++\nS{i}?\n\n## Answer\n\nA{i}.\n"),
            )
        })
        .collect();
    let side_refs: Vec<(&str, &str)> = side_items
        .iter()
        .map(|(p, b)| (p.as_str(), b.as_str()))
        .collect();
    write_small_pack(&side_dir, side_manifest, &side_refs);
    let side_pack = Pack::load(&side_dir).unwrap();
    let side_pacing = pacing(&learning, &side_pack, 2, now).unwrap();
    assert_eq!(side_pacing.total, 6);
    assert_eq!(side_pacing.untried, 6);
    assert_eq!(side_pacing.threshold, 5);
    assert!(!side_pacing.running_low);

    // Minimum of 5: even with 0 pace, 4 untried is running low while 5 is not.
    let small_dir = dir.path().join("small");
    let small_manifest = "id = \"small\"\nname = \"Small\"\n[[skills]]\nid = \"a\"\nname = \"A\"\n[[skills]]\nid = \"b\"\nname = \"B\"\n[[tracks]]\nid = \"drills\"\nname = \"Drills\"\ncontinue = false\n";
    write_small_pack(
        &small_dir,
        small_manifest,
        &[
            (
                "items/c1.md",
                "+++\nkind = \"card\"\nskills = [\"a\"]\n+++\n1?\n\n## Answer\n\n1.\n",
            ),
            (
                "items/c2.md",
                "+++\nkind = \"card\"\nskills = [\"a\"]\n+++\n2?\n\n## Answer\n\n2.\n",
            ),
            (
                "items/c3.md",
                "+++\nkind = \"card\"\nskills = [\"b\"]\n+++\n3?\n\n## Answer\n\n3.\n",
            ),
            (
                "items/c4.md",
                "+++\nkind = \"card\"\nskills = [\"b\"]\n+++\n4?\n\n## Answer\n\n4.\n",
            ),
            (
                "items/d1.md",
                "+++\nkind = \"card\"\nskills = [\"a\"]\ntrack = \"drills\"\n+++\nD?\n\n## Answer\n\nD.\n",
            ),
        ],
    );
    let small_pack = Pack::load(&small_dir).unwrap();
    // No goals: every non-lesson item counts, including `drills` (5 untried -> not low).
    let at_min = pacing(&learning, &small_pack, 2, now).unwrap();
    assert_eq!(at_min.total, 5);
    assert_eq!(at_min.untried, 5);
    assert_eq!(at_min.threshold, 5);
    assert!(!at_min.running_low);

    // Attempt one of them 40 days ago (so pace stays 0) -> 4 untried < 5 -> running low.
    learning
        .store()
        .record(
            &[workshop_learning::Attempt {
                id: "small-old".to_owned(),
                item: "small/c1".to_owned(),
                answered_at: now - 40 * day,
                duration_ms: 1000,
                rating: workshop_learning::Rating::Good,
                response: None,
                seed: None,
            }],
            now,
        )
        .unwrap();
    let below_min = pacing(&learning, &small_pack, 2, now).unwrap();
    assert_eq!(below_min.untried, 4);
    assert_eq!(below_min.pace, 0.0);
    assert_eq!(below_min.threshold, 5);
    assert!(below_min.running_low);
}

#[tokio::test]
async fn scheduler_skips_well_stocked_packs_and_respects_pause() {
    use std::sync::atomic::AtomicBool;

    use schedule::{Looked, Scheduler};

    let s = setup();
    let claude = s.root.join("claude");
    write(
        &claude.join("reply"),
        &claude_result("Nothing to add.\n{\"items\": [], \"questions\": []}"),
    );
    let calls = || {
        std::fs::read_to_string(claude.join("count"))
            .map_or(0, |count| count.trim().parse::<u32>().unwrap())
    };
    let notifier = Arc::new(workshop_push::Notifier::load(&s.paths.data_dir).unwrap());
    let running = AtomicBool::new(false);
    let day = 24 * 60 * 60 * 1000;
    let now = 1_800_000_000_000;

    let mut config = s.config.clone();
    config.author.every = "1d".parse().unwrap();
    config.author.after = None;
    config.author.pace_weeks = 2;

    let scheduler = |cfg, desk| Scheduler {
        config: cfg,
        paths: &s.paths,
        learning: &s.learning,
        desk,
        notifier: notifier.clone(),
        running: &running,
    };

    // The sample pack has plenty of untried items: scheduled check skips it, calls no model,
    // and still counts it as checked until the next scheduled time.
    assert_eq!(
        scheduler(&config, &s.desk).look(now).await.unwrap(),
        Looked::Ran(Vec::new())
    );
    assert_eq!(calls(), 0);
    assert!(s.desk.history().unwrap().is_empty());
    assert_eq!(
        schedule::next_scheduled(&config, &s.desk, now + 60_000).unwrap(),
        Some(now + day)
    );
    assert!(matches!(
        scheduler(&config, &s.desk)
            .look(now + 60_000)
            .await
            .unwrap(),
        Looked::Wait(_)
    ));

    // Pause survives restarts and stops scheduled runs even when pacing is off.
    let mut unpaced = config.clone();
    unpaced.author.pace_weeks = 0;
    s.desk.set_paused(true).unwrap();
    let restarted = Desk::new(&s.paths.data_dir);
    assert!(restarted.is_paused().unwrap());
    assert_eq!(
        scheduler(&unpaced, &restarted)
            .look(now + day)
            .await
            .unwrap(),
        Looked::Paused
    );
    assert_eq!(calls(), 0);

    // Top up / CLI still runs while paused.
    let manual = run(
        &unpaced,
        &s.paths,
        &s.learning,
        &restarted,
        notifier.clone(),
        None,
        RunTrigger::App,
    )
    .await
    .unwrap();
    assert_eq!(manual.error, None);
    assert_eq!(calls(), 1);

    // Resuming allows the next scheduled run to fire once due.
    restarted.set_paused(false).unwrap();
    assert!(!Desk::new(&s.paths.data_dir).is_paused().unwrap());
    assert_eq!(
        scheduler(&unpaced, &restarted)
            .look(now + 3 * day)
            .await
            .unwrap(),
        Looked::Ran(vec!["sample".to_owned()])
    );
    assert_eq!(calls(), 2);
}

#[test]
fn history_migrates_legacy_last_run_and_keeps_newest_50() {
    let dir = tempfile::tempdir().unwrap();
    let desk = Desk::new(dir.path());
    let author_dir = dir.path().join("author");
    std::fs::create_dir_all(&author_dir).unwrap();
    let legacy_path = author_dir.join("last-run.json");
    // Legacy format had questions as plain strings.
    std::fs::write(
        &legacy_path,
        serde_json::json!({
            "started_at": 1000,
            "finished_at": 2000,
            "report": {
                "accepted": [{
                    "path": "items/a.md",
                    "id": "a",
                    "label": "Item A",
                    "skills": ["s"],
                    "files": { "items/a.md": "text" },
                    "from_draft": null,
                    "transcript": [],
                    "reason": null
                }],
                "linked": [],
                "queued": [],
                "dropped": [{
                    "path": "items/b.md",
                    "id": "b",
                    "label": "Item B",
                    "skills": ["s"],
                    "files": {},
                    "from_draft": null,
                    "transcript": [],
                    "reason": "over cap"
                }],
                "questions": ["Old question?"],
                "put_back": []
            },
            "commit": "abc1234",
            "error": null
        })
        .to_string(),
    )
    .unwrap();

    let migrated = desk.history().unwrap();
    assert_eq!(migrated.len(), 1);
    assert_eq!(migrated[0].started_at, 1000);
    assert_eq!(migrated[0].finished_at, 2000);
    assert_eq!(migrated[0].pack, None);
    assert_eq!(migrated[0].trigger, None);
    assert_eq!(migrated[0].added.len(), 1);
    assert_eq!(migrated[0].added[0].path, "items/a.md");
    assert_eq!(migrated[0].added[0].label, "Item A");
    assert_eq!(migrated[0].dropped[0].reason.as_deref(), Some("over cap"));
    assert_eq!(
        migrated[0].questions,
        [AskedQuestion::plain("Old question?")]
    );
    assert_eq!(migrated[0].commit.as_deref(), Some("abc1234"));
    assert!(
        !legacy_path.exists(),
        "legacy last-run.json should be removed"
    );
    assert!(author_dir.join("history.json").exists());

    // Recording 55 more runs keeps only the 50 newest, newest first.
    for i in 1..=55i64 {
        desk.record_run(RunRecord {
            pack: Some("sample".to_owned()),
            pack_name: Some("Sample".to_owned()),
            started_at: 10_000 + i,
            finished_at: 10_000 + i + 1,
            trigger: Some(RunTrigger::Scheduled),
            added: Vec::new(),
            linked: Vec::new(),
            queued: Vec::new(),
            dropped: Vec::new(),
            questions: Vec::new(),
            put_back: Vec::new(),
            commit: None,
            error: None,
        })
        .unwrap();
    }
    let history = desk.history().unwrap();
    assert_eq!(history.len(), MAX_HISTORY);
    assert_eq!(history[0].started_at, 10_055);
    assert_eq!(history.last().unwrap().started_at, 10_006);
}

#[tokio::test]
async fn standing_notes_and_question_choices_and_dismissal_work_end_to_end() {
    let s = setup();
    let claude = s.root.join("claude");
    s.desk
        .set_note("sample", "Short items only for now. More on graphs.")
        .unwrap();
    s.desk.set_note("other", "Unrelated pack note.").unwrap();

    write(
        &claude.join("reply-0"),
        &claude_result(
            &serde_json::json!({
                "items": [],
                "questions": [
                    { "text": "Which topic next?", "choices": ["Graphs", "Trees", "DP"] },
                    { "text": "Want harder cards?", "choices": ["Yes", "Keep as is"] },
                    "Any specific mistakes to drill?"
                ]
            })
            .to_string(),
        ),
    );
    let notifier = Arc::new(workshop_push::Notifier::load(&s.paths.data_dir).unwrap());
    let first = run(
        &s.config,
        &s.paths,
        &s.learning,
        &s.desk,
        notifier.clone(),
        None,
        RunTrigger::App,
    )
    .await
    .unwrap();
    assert_eq!(first.error, None);

    // Standing notes for this pack reached the writer near the start of its brief.
    let prompt_0 = std::fs::read_to_string(claude.join("prompt-0")).unwrap();
    let notes_pos = prompt_0
        .find("Short items only for now. More on graphs.")
        .expect("notes in prompt");
    let weakest_pos = prompt_0
        .find("The learner's weakest skills")
        .expect("weakest skills in prompt");
    assert!(notes_pos < weakest_pos);
    assert!(!prompt_0.contains("Unrelated pack note."));

    // Questions saved with pack id and choices; summary prints choices too.
    let questions = s.desk.questions().unwrap();
    assert_eq!(questions.len(), 3);
    assert_eq!(questions[0].pack.as_deref(), Some("sample"));
    assert_eq!(questions[1].pack.as_deref(), Some("sample"));
    assert_eq!(questions[2].pack.as_deref(), Some("sample"));
    assert_eq!(questions[0].choices, ["Graphs", "Trees", "DP"]);
    assert_eq!(questions[1].choices, ["Yes", "Keep as is"]);
    assert!(questions[2].choices.is_empty());
    assert!(summary(&first).contains("Which topic next? (Graphs / Trees / DP)"));

    // An answered question for another pack stays untouched, while a legacy question without a
    // pack id still loads and reaches the next run.
    let mut stored = s.desk.questions().unwrap();
    stored.push(Question {
        id: "q-other".to_owned(),
        pack: Some("other".to_owned()),
        text: "Other pack question?".to_owned(),
        choices: Vec::new(),
        asked_at: 1,
        answer: Some("Other pack answer".to_owned()),
        told: false,
        dismissed: false,
    });
    stored.push(
        serde_json::from_value(serde_json::json!({
            "id": "q-legacy",
            "text": "Legacy question?",
            "asked_at": 2,
            "answer": "Legacy answer",
            "told": false
        }))
        .unwrap(),
    );
    s.desk.write("questions.json", &stored).unwrap();
    assert_eq!(
        s.desk
            .questions()
            .unwrap()
            .iter()
            .find(|q| q.id == "q-legacy")
            .unwrap()
            .pack,
        None
    );

    // Answer question 0, dismiss question 1, then dismiss all unanswered (only question 2).
    s.desk.answer(&questions[0].id, "Graphs").unwrap();
    s.desk.dismiss(&questions[1].id).unwrap();
    assert_eq!(s.desk.dismiss_all().unwrap(), 1);
    assert!(s.desk.answer(&questions[1].id, "Yes").is_err());

    let after = s.desk.questions().unwrap();
    assert!(!after[0].dismissed && after[0].answer.as_deref() == Some("Graphs"));
    assert!(after[1].dismissed);
    assert!(after[2].dismissed);

    // Clear notes, run again: only question 0's and legacy's answers reach the writer (not
    // other pack's), and only those two are marked told.
    s.desk.set_note("sample", "   ").unwrap();
    assert_eq!(s.desk.note("sample").unwrap(), None);
    write(&claude.join("reply-1"), &claude_result("{\"items\": []}"));
    let second = run(
        &s.config,
        &s.paths,
        &s.learning,
        &s.desk,
        notifier,
        None,
        RunTrigger::App,
    )
    .await
    .unwrap();
    assert_eq!(second.error, None);
    let prompt_1 = std::fs::read_to_string(claude.join("prompt-1")).unwrap();
    assert!(prompt_1.contains("A: Graphs"), "{prompt_1}");
    assert!(prompt_1.contains("A: Legacy answer"), "{prompt_1}");
    assert!(!prompt_1.contains("Other pack answer"), "{prompt_1}");
    assert!(!prompt_1.contains("Want harder cards?"), "{prompt_1}");
    assert!(!prompt_1.contains("Any specific mistakes"), "{prompt_1}");
    assert!(!prompt_1.contains("Short items only"), "{prompt_1}");
    let final_questions = s.desk.questions().unwrap();
    assert!(
        final_questions
            .iter()
            .find(|q| q.id == "q-legacy")
            .unwrap()
            .told
    );
    assert!(
        !final_questions
            .iter()
            .find(|q| q.id == "q-other")
            .unwrap()
            .told
    );
}

#[tokio::test]
async fn land_merges_accepted_chess_evaluations_in_the_same_commit() {
    let s = setup();
    let fen = "7k/8/8/8/8/8/P7/K7 w - - 0 1";
    let pos = workshop_chess::Position::from_fen(fen).unwrap();
    let mut new_evals = workshop_chess::Evaluations::new("FakeFish", 16);
    let mut map = workshop_chess::PositionEval::new();
    for mv in pos.legal_moves() {
        let uci = mv.uci();
        let score = if uci == "a2a4" {
            workshop_chess::Score::Cp(400)
        } else {
            workshop_chess::Score::Cp(0)
        };
        map.insert(
            uci,
            workshop_chess::MoveEval {
                score,
                line: Vec::new(),
            },
        );
    }
    new_evals.positions.insert(pos.key(), map);

    let item_path = "items/chess/author-pawn-push.md";
    let mut files = std::collections::BTreeMap::new();
    files.insert(
        item_path.to_owned(),
        format!(
            "+++\nkind = \"chess\"\ntrack = \"chess\"\nskills = [\"chess.endgames\"]\nfen = \"{fen}\"\nmoves = [\"a4\"]\ngoal = \"best\"\n+++\nPush the pawn.\n\n## Explanation\n\n`1.a4` advances.\n"
        ),
    );
    let written = workshop_author::Written {
        path: item_path.to_owned(),
        id: "author-pawn-push".to_owned(),
        label: "Push the pawn".to_owned(),
        skills: vec!["chess.endgames".to_owned()],
        files,
        from_draft: None,
        transcript: Vec::new(),
        reason: None,
        items: Vec::new(),
        linked: Vec::new(),
        chess_evaluations: None,
    };

    let (commit, clashing, _) = land(&s.pack, &[written], &[], Some(&new_evals))
        .await
        .unwrap();
    assert!(clashing.is_empty());
    let hash = commit.expect("should commit to git repo");
    let files_in_commit =
        crate::workspace::git(&s.pack, &["show", "--pretty=format:", "--name-only", &hash])
            .await
            .unwrap();
    assert!(files_in_commit.contains(item_path), "{files_in_commit}");
    assert!(
        files_in_commit.contains(workshop_pack::EVALUATIONS_FILE),
        "{files_in_commit}"
    );
    let merged = workshop_chess::Evaluations::from_json_str(
        &std::fs::read_to_string(s.pack.join(workshop_pack::EVALUATIONS_FILE)).unwrap(),
    )
    .unwrap();
    assert!(merged.positions.contains_key(&pos.key()));
    // Existing sample pack evaluations were preserved.
    assert!(merged.positions.len() > 1);
}
