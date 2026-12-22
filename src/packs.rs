//! The packs Workshop learns from, as the config lists them, and `workshop pack check`.

use std::collections::{BTreeSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use anyhow::{Context, Result, bail};
use workshop_chess::{Engine, Evaluations, Position};
use workshop_pack::{EVALUATIONS_FILE, Pack, Verdict};

use crate::config::{ChessConfig, LearningConfig};

/// The packs to learn from: those in the config, then the sample pack if there are none or the
/// config asks for it too. A pack whose items have problems still loads, without them; one
/// whose `pack.toml` can't be read, or that has the same id as another, is an error.
pub fn load(config: &LearningConfig) -> Result<Vec<Pack>> {
    let mut packs: Vec<Pack> = Vec::new();
    for dir in &config.packs {
        let pack = Pack::load(dir)?;
        if packs.iter().any(|p| p.manifest.id == pack.manifest.id) {
            bail!(
                "two packs have the id {:?}; each needs its own, in its pack.toml",
                pack.manifest.id
            );
        }
        packs.push(pack);
    }
    if with_sample(config) {
        let sample = Pack::sample();
        if packs.iter().any(|p| p.manifest.id == sample.manifest.id) {
            bail!(
                "a pack of yours has the sample pack's id, {:?}, so the two can't be used together; give yours another in its pack.toml",
                sample.manifest.id
            );
        }
        packs.push(sample);
    }
    Ok(packs)
}

/// Loads the configured packs (plus the sample pack if applicable) and appends the generated
/// `chess-games/` pack from `data_dir` once it has at least one item. Never used for editing or
/// authoring packs.
pub fn load_with_generated(config: &LearningConfig, data_dir: &Path) -> Result<Vec<Pack>> {
    let mut packs = load(config)?;
    let games_dir = data_dir.join(crate::chess_games::CHESS_GAMES_DIR);
    if games_dir.join("pack.toml").is_file() {
        match Pack::load(&games_dir) {
            Ok(pack)
                if !pack.items.is_empty()
                    && !packs.iter().any(|p| p.manifest.id == pack.manifest.id) =>
            {
                packs.push(pack);
            }
            Ok(_) => {}
            Err(err) => {
                tracing::warn!("ignoring unreadable chess-games pack: {err:#}");
            }
        }
    }
    Ok(packs)
}

/// Whether the sample pack is learnt from: when there's no other, or as well as the others.
fn with_sample(config: &LearningConfig) -> bool {
    config.packs.is_empty() || config.sample_pack
}

/// Checks the pack in `dir`, or else the packs in the config, printing what's wrong, with its
/// programs built and run with `runtime`. Returns whether everything passed; an item that
/// couldn't be checked here, such as for want of a compiler, is said to be skipped, and
/// doesn't count against it.
pub async fn check(
    dir: Option<&Path>,
    config: &LearningConfig,
    runtime: workshop_coding::Runtime,
) -> Result<bool> {
    let packs: Vec<(String, Pack)> = match dir {
        Some(dir) => vec![(dir.display().to_string(), Pack::load(dir)?)],
        None => {
            let mut packs = config
                .packs
                .iter()
                .map(|dir: &PathBuf| Ok((dir.display().to_string(), Pack::load(dir)?)))
                .collect::<Result<Vec<_>>>()?;
            if with_sample(config) {
                packs.push(("the sample pack".to_owned(), Pack::sample()));
            }
            packs
        }
    };
    if !runtime.sandbox.confines() {
        eprintln!(
            "Warning: there's no sandbox on this machine (sandbox-exec on macOS, or bubblewrap on Linux), so the packs' programs run with all your access, including to the network and your files. Only check packs whose programs you trust.\n"
        );
    }
    let checker = workshop_coding::Checker {
        runtime,
        unconfined: workshop_coding::Unconfined::Run,
    };
    let mut passed = true;
    for (place, pack) in packs {
        let report = pack.check(&checker).await;
        println!("{} ({place})", pack.manifest.name);
        for item in &report.items {
            match &item.verdict {
                Verdict::Passed(detail) => println!("✓ {}: {detail}", item.path),
                Verdict::Skipped(reason) => println!("- {}: skipped, as {reason}", item.path),
                Verdict::Failed(message) => println!("✗ {}: {message}", item.path),
            }
            for warning in &item.warnings {
                println!("! {}: {warning}", item.path);
            }
        }
        for problem in &report.problems {
            println!("✗ {problem}");
        }
        let failures = report.failures().len();
        let skipped = report.skipped().len();
        let warnings = report.warnings().len();
        let warn_suffix = if warnings == 0 {
            String::new()
        } else {
            format!(
                ", with {warnings} {}",
                if warnings == 1 { "warning" } else { "warnings" }
            )
        };
        if failures == 0 && skipped > 0 {
            println!(
                "{} items passed, and {skipped} couldn't be checked here{warn_suffix}.\n",
                report.items.len() - skipped
            );
        } else if failures == 0 {
            println!("All {} items passed{warn_suffix}.\n", report.items.len());
        } else {
            passed = false;
            println!(
                "{failures} {} to fix, of {} items.\n",
                if failures == 1 { "problem" } else { "problems" },
                report.items.len() + report.problems.len()
            );
        }
    }
    Ok(passed)
}

/// Evaluates every missing chess position in `dir` (or the configured packs) at `depth` using
/// up to `jobs` engine processes, keeping valid existing evaluations and dropping unused ones.
/// Saves `chess-evaluations.json` atomically after each position so work is preserved if stopped.
pub async fn analyse(
    dir: Option<&Path>,
    config: &LearningConfig,
    chess: &ChessConfig,
    depth: u8,
    jobs: Option<usize>,
) -> Result<()> {
    let dirs: Vec<PathBuf> = match dir {
        Some(dir) => vec![dir.to_path_buf()],
        None if !config.packs.is_empty() => config.packs.clone(),
        None => {
            bail!(
                "no pack directories are configured under [learning]; pass a path, such as `workshop pack analyse packs/sample`"
            );
        }
    };
    for pack_dir in dirs {
        analyse_pack(&pack_dir, chess, depth, jobs).await?;
    }
    Ok(())
}

async fn analyse_pack(
    dir: &Path,
    chess: &ChessConfig,
    depth: u8,
    jobs: Option<usize>,
) -> Result<()> {
    let pack = Pack::load(dir)?;
    let item_problems: Vec<_> = pack
        .problems
        .iter()
        .filter(|p| p.path != EVALUATIONS_FILE)
        .collect();
    if !item_problems.is_empty() {
        let list = item_problems
            .iter()
            .map(|p| format!("  {p}"))
            .collect::<Vec<_>>()
            .join("\n");
        bail!(
            "fix the pack's unreadable items before analysing {}:\n{list}",
            dir.display()
        );
    }

    let eval_path = dir.join(EVALUATIONS_FILE);
    let existing = match std::fs::read_to_string(&eval_path) {
        Ok(text) => Some(
            Evaluations::from_json_str(&text)
                .with_context(|| format!("reading {}", eval_path.display()))?,
        ),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => None,
        Err(err) => return Err(err).with_context(|| format!("reading {}", eval_path.display())),
    };

    let required = pack.required_chess_positions();
    let mut kept = match &existing {
        Some(prev) => Evaluations::new(prev.engine.clone(), depth),
        None => Evaluations::new(String::new(), depth),
    };
    let mut dropped = 0usize;
    if let Some(prev) = &existing {
        for (key, eval) in &prev.positions {
            let Some(pos) = required.get(key) else {
                dropped += 1;
                continue;
            };
            if prev.depth != depth {
                continue;
            }
            let legal: BTreeSet<String> = pos.legal_moves().into_iter().map(|m| m.uci()).collect();
            let stored: BTreeSet<String> = eval.keys().cloned().collect();
            if legal == stored {
                kept.positions.insert(key.clone(), eval.clone());
            }
        }
    }

    let missing: Vec<(String, Position)> = required
        .iter()
        .filter(|(key, _)| !kept.positions.contains_key(key.as_str()))
        .map(|(key, pos)| (key.clone(), pos.clone()))
        .collect();

    println!(
        "{} ({}): {} positions ({} kept, {} to analyse, {} dropped)",
        pack.manifest.name,
        dir.display(),
        required.len(),
        kept.positions.len(),
        missing.len(),
        dropped
    );

    if missing.is_empty() {
        if existing.is_some() && dropped > 0 {
            let json = kept.to_json_string()?;
            workshop_common::files::write_atomic(&eval_path, json.as_bytes())?;
            println!("Updated {}.", eval_path.display());
        } else if required.is_empty() {
            println!("No chess positions to analyse.");
        } else {
            println!("{} is already up to date.", eval_path.display());
        }
        return Ok(());
    }

    let worker_count = jobs
        .unwrap_or_else(|| std::thread::available_parallelism().map_or(1, |n| n.get().min(4)))
        .min(missing.len())
        .max(1);

    let mut engines = Vec::with_capacity(worker_count);
    for _ in 0..worker_count {
        engines.push(Engine::spawn(chess.engine.as_deref()).await?);
    }
    kept.engine = engines[0].name().to_owned();
    kept.depth = depth;

    let total = missing.len();
    let queue = Arc::new(Mutex::new(VecDeque::from(missing)));
    let state = Arc::new(Mutex::new((kept, 0usize)));
    let eval_path = Arc::new(eval_path);

    let mut handles = Vec::with_capacity(worker_count);
    for mut engine in engines {
        let queue = Arc::clone(&queue);
        let state = Arc::clone(&state);
        let eval_path = Arc::clone(&eval_path);
        handles.push(tokio::spawn(async move {
            loop {
                let next = {
                    let mut q = queue.lock().expect("queue lock");
                    q.pop_front()
                };
                let Some((key, pos)) = next else {
                    break;
                };
                let pos_eval = engine.analyse(&pos, depth).await?;
                let (done, json) = {
                    let mut guard = state.lock().expect("state lock");
                    guard.0.positions.insert(key.clone(), pos_eval);
                    guard.1 += 1;
                    let json = guard.0.to_json_string()?;
                    (guard.1, json)
                };
                workshop_common::files::write_atomic(&eval_path, json.as_bytes())?;
                println!("[{done}/{total}] {key}");
            }
            engine.quit().await;
            anyhow::Ok(())
        }));
    }

    for handle in handles {
        handle.await??;
    }

    let final_json = state.lock().expect("state lock").0.to_json_string()?;
    workshop_common::files::write_atomic(&eval_path, final_json.as_bytes())?;
    println!("Wrote {}.", eval_path.display());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(packs: Vec<PathBuf>) -> LearningConfig {
        LearningConfig {
            packs,
            sample_pack: false,
            daily_reviews: 40,
            daily_new: 10,
            daily_lessons: 1,
            weekly_minutes: 90,
            desired_retention: 0.9,
        }
    }

    fn write_pack(dir: &Path, id: &str) {
        std::fs::create_dir_all(dir.join("items")).unwrap();
        std::fs::write(
            dir.join("pack.toml"),
            format!("id = \"{id}\"\nname = \"Pack\"\n[[skills]]\nid = \"a\"\nname = \"A\"\n"),
        )
        .unwrap();
        std::fs::write(
            dir.join("items/one.md"),
            "+++\nkind = \"card\"\nskills = [\"a\"]\n+++\nQ\n## Answer\nA\n",
        )
        .unwrap();
    }

    #[test]
    fn uses_the_sample_pack_until_one_is_configured() {
        let packs = load(&config(Vec::new())).unwrap();
        assert_eq!(packs[0].manifest.id, "sample");

        let dir = tempfile::tempdir().unwrap();
        write_pack(&dir.path().join("mine"), "mine");
        let packs = load(&config(vec![dir.path().join("mine")])).unwrap();
        assert_eq!(packs.len(), 1);
        assert_eq!(packs[0].manifest.id, "mine");
    }

    #[test]
    fn uses_the_sample_pack_alongside_ones_own_when_asked() {
        let dir = tempfile::tempdir().unwrap();
        write_pack(&dir.path().join("mine"), "mine");
        let both = LearningConfig {
            sample_pack: true,
            ..config(vec![dir.path().join("mine")])
        };
        let ids: Vec<String> = load(&both)
            .unwrap()
            .into_iter()
            .map(|p| p.manifest.id)
            .collect();
        assert_eq!(ids, ["mine", "sample"]);

        write_pack(&dir.path().join("clash"), "sample");
        let clash = LearningConfig {
            sample_pack: true,
            ..config(vec![dir.path().join("clash")])
        };
        assert!(load(&clash).is_err());
    }

    #[test]
    fn refuses_two_packs_with_one_id() {
        let dir = tempfile::tempdir().unwrap();
        write_pack(&dir.path().join("a"), "same");
        write_pack(&dir.path().join("b"), "same");
        let err = load(&config(vec![dir.path().join("a"), dir.path().join("b")])).unwrap_err();
        assert!(err.to_string().contains("two packs"));
    }

    fn runtime(dir: &Path) -> workshop_coding::Runtime {
        workshop_coding::Runtime {
            scratch: dir.join("build"),
            environments: Default::default(),
            build_timeout: std::time::Duration::from_secs(60),
            run_timeout: std::time::Duration::from_secs(60),
            sandbox: workshop_coding::Sandbox::Unconfined,
            tools: Default::default(),
        }
    }

    // The sample pack's own check, which runs every program in it, is in workshop-coding.
    #[tokio::test]
    async fn checks_the_configured_packs() {
        let dir = tempfile::tempdir().unwrap();
        write_pack(&dir.path().join("mine"), "mine");
        let configured = config(vec![dir.path().join("mine")]);
        assert!(check(None, &configured, runtime(dir.path())).await.unwrap());
    }

    #[tokio::test]
    async fn fails_the_check_for_a_broken_item() {
        let dir = tempfile::tempdir().unwrap();
        write_pack(dir.path(), "mine");
        std::fs::write(dir.path().join("items/two.md"), "no front matter").unwrap();
        let none = config(Vec::new());
        let checked = check(Some(dir.path()), &none, runtime(dir.path()));
        assert!(!checked.await.unwrap());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn analyses_chess_positions_keeps_existing_and_drops_unused() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let pack_dir = dir.path().join("chess-pack");
        std::fs::create_dir_all(pack_dir.join("items")).unwrap();
        std::fs::write(
            pack_dir.join("pack.toml"),
            "id = \"chess-pack\"\nname = \"Chess Pack\"\n[[skills]]\nid = \"tactics\"\nname = \"Tactics\"\n",
        )
        .unwrap();
        // Position with 4 legal moves: a1b1, a1b2, a2a3, a2a4.
        std::fs::write(
            pack_dir.join("items/push.md"),
            "+++\nkind = \"chess\"\nskills = [\"tactics\"]\nfen = \"7k/8/8/8/8/8/P7/K7 w - - 0 1\"\nmoves = [\"a4\"]\ngoal = \"best\"\n+++\nPush the pawn.\n\n## Explanation\n\na4 is best.\n",
        )
        .unwrap();
        // Seed an existing evaluations file with one unused position.
        let mut stale = Evaluations::new("OldFish", 4);
        stale
            .positions
            .insert("4k3/8/8/8/8/8/8/4K3 w - -".to_owned(), Default::default());
        std::fs::write(
            pack_dir.join(EVALUATIONS_FILE),
            stale.to_json_string().unwrap(),
        )
        .unwrap();

        let fake = dir.path().join("fake-uci.sh");
        std::fs::write(
            &fake,
            r#"#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "id name FakeFish"; echo "uciok" ;;
    isready) echo "readyok" ;;
    go*)
      echo "info depth 4 multipv 1 score cp 200 pv a2a4 h8g8"
      echo "info depth 4 multipv 2 score cp 100 pv a2a3 h8g8"
      echo "info depth 4 multipv 3 score cp 0 pv a1b1 h8g8"
      echo "info depth 4 multipv 4 score cp -100 pv a1b2 h8g8"
      echo "bestmove a2a4"
      ;;
    quit) exit 0 ;;
  esac
done
"#,
        )
        .unwrap();
        let mut perms = std::fs::metadata(&fake).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&fake, perms).unwrap();

        let chess_cfg = ChessConfig { engine: Some(fake) };
        analyse(Some(&pack_dir), &config(Vec::new()), &chess_cfg, 4, Some(1))
            .await
            .unwrap();

        let evals = Evaluations::from_json_str(
            &std::fs::read_to_string(pack_dir.join(EVALUATIONS_FILE)).unwrap(),
        )
        .unwrap();
        assert_eq!(evals.engine, "FakeFish");
        assert_eq!(evals.depth, 4);
        assert_eq!(evals.positions.len(), 1);
        assert!(evals.positions.contains_key("7k/8/8/8/8/8/P7/K7 w - -"));

        assert!(
            check(Some(&pack_dir), &config(Vec::new()), runtime(dir.path()))
                .await
                .unwrap()
        );
    }
}
