//! The user's solutions repo, and Workshop's own state about each puzzle.

use std::collections::{BTreeSet, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use tokio::process::Command;
use workshop_common::files::{self, version_of};

use crate::aoc::Part;
use crate::language::{LanguageProfile, Puzzle, relative_inside};
use crate::paths::Paths;

const SOLUTIONS_GITIGNORE: &str = "\
# Advent of Code asks that puzzle inputs and text aren't published. Workshop keeps them outside
# this repo, but this guards against copies made by hand.
input*.txt
*.input
# Build output
*.o
*.hi
dist-newstyle/
";

/// A README for the solutions repo, on working with the solutions outside Workshop.
fn solutions_readme(profile: &LanguageProfile) -> Result<String> {
    let example = profile.solution_path(Path::new(""), Puzzle::new(2024, 1)?)?;
    let mut layout = vec![format!(
        "- `{}`: a puzzle's solution, here 2024 day 1's. It reads the puzzle input on stdin and \
         prints part 1's answer on the first line and part 2's on the second.",
        example.display()
    )];
    if let Some(helpers) = &profile.helpers {
        layout.push(format!(
            "- `{}`: helpers every solution can import. Add your own.",
            helpers.file
        ));
    }
    if let Some(packages) = &profile.packages {
        layout.push(format!(
            "- `{}`: packages solutions can use, one per line. Install them in Workshop's \
             settings, under Packages.",
            packages.manifest
        ));
    }
    layout.push(
        "- `practice/`: the practice puzzle, made up by Workshop for trying things out.".to_owned(),
    );
    let programs = match &profile.toolchain {
        Some(toolchain) => {
            let install = std::iter::once("mise install".to_owned())
                .chain(toolchain.after_install.iter().map(|c| c.join(" ")))
                .collect::<Vec<_>>()
                .join(" && ");
            format!(
                "\n## Programs\n\n\
                 If {name} wasn't installed when Workshop was set up, it may have installed it \
                 with [mise](https://mise.jdx.dev), for this folder only. `mise.toml` lists what, \
                 and `workshop env` includes them. To install them on another machine, run \
                 `{install}` here.\n",
                name = profile.name
            )
        }
        None => String::new(),
    };
    Ok(format!(
        "# Advent of Code solutions\n\n\
         Solutions in {name}, written with [Workshop](https://github.com/thomasschafer/workshop). \
         They're ordinary files, so they can be edited and run without it too.\n\n\
         ## Layout\n\n\
         {layout}\n\n\
         Puzzle inputs are kept outside this repo, as Advent of Code asks that they aren't \
         published.\n\n\
         ## Running a solution\n\n\
         ```sh\n\
         workshop run 2024 1                    # on your puzzle input\n\
         workshop run 2024 1 --sample           # on the example chosen in Workshop, checking its answers\n\
         workshop run 2024 1 --sample --part 2  # on part 2's example\n\
         workshop run practice                  # the practice puzzle\n\
         ```\n\n\
         ## Editing in another editor\n\n\
         Solutions need the same setup as in Workshop, such as where the helpers and packages \
         are. `workshop env` prints it as commands for your shell. Run it in the terminal you \
         start your editor from, so its language server finds them too, and again after \
         installing packages.\n\n\
         ```sh\n\
         eval \"$(workshop env)\"               # bash and zsh\n\
         workshop env --shell fish | source   # fish\n\
         ```\n\
         {programs}",
        name = profile.name,
        layout = layout.join("\n"),
    ))
}

pub struct Workspace {
    pub solutions_dir: PathBuf,
    paths: Paths,
    /// Held while checking a file's version and writing it, so two saves based on the same
    /// version can't both succeed.
    save_lock: std::sync::Mutex<()>,
}

/// A file the user edits, both here and elsewhere, such as at a desk.
#[derive(Debug, Clone, Serialize)]
pub struct VersionedFile {
    pub text: String,
    /// Identifies this version of the file, so saves can detect changes made elsewhere.
    pub version: String,
    pub path: PathBuf,
}

#[derive(Debug, thiserror::Error)]
pub enum SaveError {
    #[error("the file changed on disk since it was loaded")]
    Conflict { current: VersionedFile },
    #[error(transparent)]
    Other(#[from] anyhow::Error),
}

#[derive(Debug, thiserror::Error)]
pub enum DayMetaSaveError {
    #[error("the puzzle's settings changed elsewhere since they were loaded")]
    Conflict { current: Box<DayMeta> },
    #[error(transparent)]
    Other(#[from] anyhow::Error),
}

/// Per-puzzle state kept outside the solutions repo, because it can contain puzzle text.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(from = "StoredDayMeta")]
pub struct DayMeta {
    /// The puzzle code block chosen as each part's sample input. Part 2 uses part 1's sample
    /// when it has none of its own but has an expected answer, as the puzzle then reuses part 1's
    /// example. Without that answer, part 2 has no sample, rather than silently running part 1's.
    pub sample_blocks: [Option<usize>; 2],
    pub sample_inputs: [Option<String>; 2],
    /// Expected sample answers for parts 1 and 2.
    pub sample_answers: [Option<String>; 2],
    /// Cursor position in the editor's own units, restored when the puzzle is reopened.
    pub cursor: Option<usize>,
    /// Monotonic version bumped on every change, so offline saves don't overwrite edits made elsewhere.
    pub version: u64,
}

impl DayMeta {
    pub fn sample_input(&self, part: Part) -> Option<&str> {
        match part {
            Part::One => self.sample_inputs[0].as_deref(),
            Part::Two if self.sample_inputs[1].is_none() && self.sample_answers[1].is_some() => {
                self.sample_inputs[0].as_deref()
            }
            Part::Two => self.sample_inputs[1].as_deref(),
        }
    }

    /// Whether two `DayMeta` values hold the same settings, ignoring `version`.
    pub fn same_content(&self, other: &Self) -> bool {
        self.sample_blocks == other.sample_blocks
            && self.sample_inputs == other.sample_inputs
            && self.sample_answers == other.sample_answers
            && self.cursor == other.cursor
    }
}

/// `DayMeta` as stored, including fields from before each part had its own sample.
#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct StoredDayMeta {
    sample_blocks: [Option<usize>; 2],
    sample_inputs: [Option<String>; 2],
    sample_answers: [Option<String>; 2],
    cursor: Option<usize>,
    version: u64,
    sample_block: Option<usize>,
    sample_input: Option<String>,
}

impl From<StoredDayMeta> for DayMeta {
    fn from(stored: StoredDayMeta) -> Self {
        let [block_one, block_two] = stored.sample_blocks;
        let [input_one, input_two] = stored.sample_inputs;
        Self {
            sample_blocks: [block_one.or(stored.sample_block), block_two],
            sample_inputs: [input_one.or(stored.sample_input), input_two],
            sample_answers: stored.sample_answers,
            cursor: stored.cursor,
            version: stored.version,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Tab {
    Problem,
    #[default]
    Code,
    Notes,
    Discuss,
}

pub enum SavedQuestionChange {
    Add(String),
    Remove(String),
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, deny_unknown_fields)]
pub struct UiState {
    pub puzzle: Option<Puzzle>,
    pub tab: Tab,
    pub discuss_model: Option<String>,
}

impl Workspace {
    pub fn new(solutions_dir: PathBuf, paths: Paths) -> Self {
        Self {
            solutions_dir,
            paths,
            save_lock: std::sync::Mutex::new(()),
        }
    }

    /// Creates the solutions directory as a git repo if it doesn't exist yet.
    pub async fn ensure_repo(&self) -> Result<()> {
        if !self.solutions_dir.exists() {
            std::fs::create_dir_all(&self.solutions_dir)
                .with_context(|| format!("creating {}", self.solutions_dir.display()))?;
        }
        if !self.solutions_dir.join(".git").exists() {
            git(&self.solutions_dir, &["init", "--quiet"]).await?;
            let gitignore = self.solutions_dir.join(".gitignore");
            files::write_if_missing(&gitignore, SOLUTIONS_GITIGNORE.as_bytes())?;
        }
        Ok(())
    }

    /// Loads a solution, creating it from the language's template the first time.
    pub fn load_code(&self, profile: &LanguageProfile, puzzle: Puzzle) -> Result<VersionedFile> {
        let path = profile.solution_path(&self.solutions_dir, puzzle)?;
        if files::write_if_missing(&path, profile.template.as_bytes())? {
            self.setup_solutions_project(profile)?;
        }
        read_versioned(&path)
    }

    /// Loads a solution if its file already exists on disk, without creating one from the template.
    pub fn load_existing_code(
        &self,
        profile: &LanguageProfile,
        puzzle: Puzzle,
    ) -> Result<Option<VersionedFile>> {
        let path = profile.solution_path(&self.solutions_dir, puzzle)?;
        if !path.exists() {
            return Ok(None);
        }
        read_versioned(&path).map(Some)
    }

    /// Reads the current language's shared helpers file, falling back to its template if it hasn't
    /// been created in the solutions directory yet.
    pub fn helpers_file(&self, profile: &LanguageProfile) -> Result<Option<(String, String)>> {
        let Some(helpers) = &profile.helpers else {
            return Ok(None);
        };
        let path = self.solutions_dir.join(relative_inside(&helpers.file)?);
        let text = match read_optional(&path)? {
            Some(text) => text,
            None => helpers.template.clone(),
        };
        Ok(Some((helpers.file.clone(), text)))
    }

    fn setup_solutions_project(&self, profile: &LanguageProfile) -> Result<()> {
        self.ensure_project(profile)?;
        workshop_toolchain::toolchain::add_to_gitignore(
            &self.solutions_dir,
            "Build output",
            &profile.gitignore,
        )?;
        let readme = self.solutions_dir.join("README.md");
        if !readme.exists() {
            files::write_if_missing(&readme, solutions_readme(profile)?.as_bytes())?;
        }
        Ok(())
    }

    /// Writes the helpers and the files that make the solutions a project, such as a Cargo.toml,
    /// unless the user has them already. They're needed before the language server starts, which
    /// otherwise complains that there's no project, as well as with the first solution.
    pub fn ensure_project(&self, profile: &LanguageProfile) -> Result<()> {
        match &profile.helpers {
            Some(helpers) => helpers.create(&self.solutions_dir),
            None => Ok(()),
        }
    }

    pub fn save_code(
        &self,
        profile: &LanguageProfile,
        puzzle: Puzzle,
        text: &str,
        expected_version: &str,
    ) -> Result<VersionedFile, SaveError> {
        let path = profile.solution_path(&self.solutions_dir, puzzle)?;
        let creating = !path.exists();
        let saved = self.save_versioned(&path, text, expected_version)?;
        if creating && !saved.text.is_empty() {
            self.setup_solutions_project(profile)?;
        }
        Ok(saved)
    }

    fn save_versioned(
        &self,
        path: &Path,
        text: &str,
        expected_version: &str,
    ) -> Result<VersionedFile, SaveError> {
        save_versioned(&self.save_lock, path, text, expected_version)
    }

    fn notes_path(&self, puzzle: Puzzle) -> PathBuf {
        self.paths
            .notes_dir()
            .join(puzzle.year_label())
            .join(format!("day{:02}.md", puzzle.day))
    }

    /// Moves notes that older versions kept in the solutions repo's `notes` directory into
    /// Workshop's own, leaving their removal to be committed with the next solution. Fails,
    /// moving nothing more, if a note is in both places with different text.
    pub fn move_notes_out_of_repo(&self) -> Result<()> {
        let old_dir = self.solutions_dir.join(LEGACY_NOTES_DIR);
        if !old_dir.exists() {
            return Ok(());
        }
        let _guard = self
            .save_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        move_tree(&old_dir, &self.paths.notes_dir())
    }

    pub fn load_notes(&self, puzzle: Puzzle) -> Result<VersionedFile> {
        read_versioned(&self.notes_path(puzzle))
    }

    pub fn save_notes(
        &self,
        puzzle: Puzzle,
        text: &str,
        expected_version: &str,
    ) -> Result<VersionedFile, SaveError> {
        self.save_versioned(&self.notes_path(puzzle), text, expected_version)
    }

    fn day_meta_path(&self, puzzle: Puzzle) -> PathBuf {
        self.paths
            .day_meta_dir()
            .join(format!("{}-{:02}.json", puzzle.year, puzzle.day))
    }

    pub fn load_day_meta(&self, puzzle: Puzzle) -> Result<DayMeta> {
        match read_optional(&self.day_meta_path(puzzle))? {
            Some(json) => serde_json::from_str(&json).context("reading saved puzzle state"),
            None => Ok(DayMeta::default()),
        }
    }

    pub fn save_day_meta(
        &self,
        puzzle: Puzzle,
        meta: &DayMeta,
    ) -> Result<DayMeta, DayMetaSaveError> {
        let _guard = self
            .save_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let current = self.load_day_meta(puzzle)?;
        if meta.same_content(&current) {
            return Ok(current);
        }
        if meta.version != current.version {
            return Err(DayMetaSaveError::Conflict {
                current: Box::new(current),
            });
        }
        let next = DayMeta {
            version: current.version + 1,
            ..meta.clone()
        };
        files::write_atomic(
            &self.day_meta_path(puzzle),
            &serde_json::to_vec_pretty(&next).map_err(anyhow::Error::from)?,
        )?;
        Ok(next)
    }

    pub fn load_ui_state(&self) -> Result<UiState> {
        match read_optional(&self.paths.state_file())? {
            Some(json) => serde_json::from_str(&json).context("reading saved app state"),
            None => Ok(UiState::default()),
        }
    }

    pub fn save_ui_state(&self, state: &UiState) -> Result<()> {
        files::write_atomic(&self.paths.state_file(), &serde_json::to_vec_pretty(state)?)
    }

    /// Questions saved to ask a coach again, oldest first.
    pub fn load_saved_questions(&self) -> Result<Vec<String>> {
        match read_optional(&self.paths.saved_questions_file())? {
            Some(json) => serde_json::from_str(&json).context("reading saved questions"),
            None => Ok(Vec::new()),
        }
    }

    /// Adds or removes one saved question, returning the questions as they are afterwards. Each
    /// change is made to the list as stored, so devices changing it at once don't undo each
    /// other's changes.
    pub fn change_saved_questions(&self, change: SavedQuestionChange) -> Result<Vec<String>> {
        let _guard = self
            .save_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut questions = self.load_saved_questions()?;
        match change {
            SavedQuestionChange::Add(text) => {
                let text = text.trim();
                if text.is_empty() {
                    bail!("a saved question can't be empty");
                }
                if !questions.iter().any(|q| q == text) {
                    questions.push(text.to_owned());
                }
            }
            SavedQuestionChange::Remove(text) => questions.retain(|q| *q != text),
        }
        files::write_atomic(
            &self.paths.saved_questions_file(),
            &serde_json::to_vec_pretty(&questions)?,
        )?;
        Ok(questions)
    }

    /// Commits changes to tracked files and any new files Workshop owns, then pushes if there is
    /// a remote. Other new files, such as scratch files, are left out, so they're only committed
    /// once the user adds them themselves.
    pub async fn commit_and_push(
        &self,
        profile: &LanguageProfile,
        message: &str,
    ) -> Result<String> {
        git(&self.solutions_dir, &["add", "--update"]).await?;
        let untracked = git(
            &self.solutions_dir,
            &["ls-files", "--others", "--exclude-standard", "-z"],
        )
        .await?;
        let untracked: Vec<&str> = untracked.split('\0').filter(|p| !p.is_empty()).collect();
        let owned = self.owned_files(profile, &untracked)?;
        let new_files: Vec<&str> = untracked
            .into_iter()
            .filter(|p| owned.contains(&self.solutions_dir.join(p)))
            .collect();
        if !new_files.is_empty() {
            let args: Vec<&str> = ["add", "--"].into_iter().chain(new_files).collect();
            git(&self.solutions_dir, &args).await?;
        }
        let staged = Command::new("git")
            .args(["diff", "--cached", "--quiet"])
            .current_dir(&self.solutions_dir)
            .status()
            .await
            .context("running git")?;
        let mut summary = Vec::new();
        if staged.success() {
            summary.push("Nothing new to commit.".to_owned());
        } else {
            git(&self.solutions_dir, &["commit", "--quiet", "-m", message]).await?;
            summary.push("Committed.".to_owned());
        }
        let remotes = git(&self.solutions_dir, &["remote"]).await?;
        if remotes.trim().is_empty() {
            summary.push("No remote to push to.".to_owned());
        } else {
            git(&self.solutions_dir, &["push", "--quiet"]).await?;
            summary.push("Pushed.".to_owned());
        }
        Ok(summary.join(" "))
    }

    /// The files Workshop writes in the solutions repo that any of `candidates` could be: the
    /// shared ones, such as the helpers, and the solutions of the puzzles from the years the
    /// candidates name.
    fn owned_files(
        &self,
        profile: &LanguageProfile,
        candidates: &[&str],
    ) -> Result<HashSet<PathBuf>> {
        let dir = &self.solutions_dir;
        let mut owned: HashSet<PathBuf> = [".gitignore", "README.md"]
            .into_iter()
            .map(|name| dir.join(name))
            .collect();
        if let Some(helpers) = &profile.helpers {
            owned.insert(dir.join(relative_inside(&helpers.file)?));
            if let Some(config) = &helpers.lsp_config {
                owned.insert(dir.join(relative_inside(&config.file)?));
            }
        }
        if let Some(packages) = &profile.packages {
            owned.insert(dir.join(relative_inside(&packages.manifest)?));
        }
        owned.extend(workshop_toolchain::toolchain::mise_config(dir));

        let years: BTreeSet<u16> = candidates
            .iter()
            .flat_map(|path| path.split(|c: char| !c.is_ascii_digit()))
            .filter_map(|digits| digits.parse().ok())
            .filter(|&year| year >= 2015)
            .collect();
        let puzzles = years
            .into_iter()
            .flat_map(|year| (1..=25).map(move |day| Puzzle::new(year, day)))
            .chain([Ok(Puzzle::PRACTICE)]);
        for puzzle in puzzles {
            let puzzle = puzzle?;
            owned.insert(profile.solution_path(dir, puzzle)?);
        }
        Ok(owned)
    }
}

/// Writes `text` only if the file is still at `expected_version`, holding `lock` meanwhile. A
/// missing file counts as empty.
pub fn save_versioned(
    lock: &std::sync::Mutex<()>,
    path: &Path,
    text: &str,
    expected_version: &str,
) -> Result<VersionedFile, SaveError> {
    let _guard = lock
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let current = read_versioned(path)?;
    if current.version != expected_version {
        return Err(SaveError::Conflict { current });
    }
    let text = with_final_newline(text);
    if text != current.text {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
        }
        files::write_atomic(path, text.as_bytes())?;
    }
    Ok(VersionedFile {
        version: version_of(&text),
        text,
        path: path.to_owned(),
    })
}

/// Reads a file the user edits; a missing file counts as empty.
pub fn read_versioned(path: &Path) -> Result<VersionedFile> {
    let text = read_optional(path)?.unwrap_or_default();
    Ok(VersionedFile {
        version: version_of(&text),
        text,
        path: path.to_owned(),
    })
}

/// Where older versions of Workshop kept notes, inside the solutions repo.
const LEGACY_NOTES_DIR: &str = "notes";

/// Moves every file under `from` to the same place under `to`, then removes `from`. A file
/// already at its destination with the same contents is just removed from `from`.
fn move_tree(from: &Path, to: &Path) -> Result<()> {
    for entry in std::fs::read_dir(from).with_context(|| format!("reading {}", from.display()))? {
        let entry = entry.with_context(|| format!("reading {}", from.display()))?;
        let source = entry.path();
        let target = to.join(entry.file_name());
        let kind = entry
            .file_type()
            .with_context(|| format!("reading {}", source.display()))?;
        if kind.is_dir() {
            move_tree(&source, &target)?;
            continue;
        }
        if !kind.is_file() {
            bail!(
                "can't move {} out of the solutions repo, as it isn't a file",
                source.display()
            );
        }
        let contents =
            std::fs::read(&source).with_context(|| format!("reading {}", source.display()))?;
        match std::fs::read(&target) {
            Ok(existing) if existing == contents => {}
            Ok(_) => bail!(
                "{} and {} are different versions of the same note: keep the one you want at \
                 the second and delete the first",
                source.display(),
                target.display()
            ),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                std::fs::create_dir_all(to)
                    .with_context(|| format!("creating {}", to.display()))?;
                files::write_atomic(&target, &contents)?;
            }
            Err(err) => return Err(err).with_context(|| format!("reading {}", target.display())),
        }
        std::fs::remove_file(&source).with_context(|| format!("removing {}", source.display()))?;
    }
    std::fs::remove_dir(from).with_context(|| format!("removing {}", from.display()))
}

fn read_optional(path: &Path) -> Result<Option<String>> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err).with_context(|| format!("reading {}", path.display())),
    }
}

/// Text files end in a newline, which git and most tools expect. Empty text stays empty, so an
/// empty file still counts as missing.
fn with_final_newline(text: &str) -> String {
    if text.is_empty() || text.ends_with('\n') {
        text.to_owned()
    } else {
        format!("{text}\n")
    }
}

/// Pushing can need credentials, and there's nobody at the laptop to type them, so git is told
/// not to prompt and is given up on after a while.
const GIT_TIMEOUT: Duration = Duration::from_secs(60);

pub(crate) async fn git(dir: &Path, args: &[&str]) -> Result<String> {
    let mut command = Command::new("git");
    command
        .args(args)
        .current_dir(dir)
        .stdin(Stdio::null())
        .env("GIT_TERMINAL_PROMPT", "0")
        .kill_on_drop(true);
    if std::env::var_os("GIT_SSH_COMMAND").is_none() {
        command.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
    }
    let output = tokio::time::timeout(GIT_TIMEOUT, command.output())
        .await
        .with_context(|| {
            format!(
                "`git {}` took longer than {}s",
                args.join(" "),
                GIT_TIMEOUT.as_secs()
            )
        })?
        .context("running git; is it installed?")?;
    if !output.status.success() {
        bail!(
            "`git {}` failed: {}",
            args.join(" "),
            String::from_utf8_lossy(&output.stderr).trim()
        );
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::language::builtin_profiles;

    fn setup() -> (tempfile::TempDir, Workspace, LanguageProfile) {
        let dir = tempfile::tempdir().unwrap();
        let workspace = Workspace::new(
            dir.path().join("aoc"),
            Paths::under(&dir.path().join("home")),
        );
        let profile = builtin_profiles().unwrap().remove(0).1;
        (dir, workspace, profile)
    }

    #[test]
    fn creates_from_template_and_detects_conflicts() {
        let (_dir, workspace, profile) = setup();
        let puzzle = Puzzle::new(2017, 4).unwrap();
        let loaded = workspace.load_code(&profile, puzzle).unwrap();
        assert_eq!(loaded.text, profile.template);

        let saved = workspace
            .save_code(&profile, puzzle, "main = pure ()", &loaded.version)
            .unwrap();
        assert_eq!(
            workspace.load_code(&profile, puzzle).unwrap().text,
            "main = pure ()\n"
        );
        let resaved = workspace
            .save_code(&profile, puzzle, "main = pure ()\n", &saved.version)
            .unwrap();
        assert_eq!(resaved.version, saved.version);

        match workspace.save_code(&profile, puzzle, "stale", &loaded.version) {
            Err(SaveError::Conflict { current }) => assert_eq!(current.version, saved.version),
            other => panic!("expected a conflict, got {other:?}"),
        }
    }

    #[test]
    fn round_trips_state() {
        let (_dir, workspace, _) = setup();
        let puzzle = Puzzle::new(2017, 4).unwrap();
        assert_eq!(workspace.load_day_meta(puzzle).unwrap(), DayMeta::default());
        let meta = DayMeta {
            sample_blocks: [Some(1), Some(3)],
            sample_inputs: [Some("1 2".into()), Some("5 6".into())],
            sample_answers: [Some("3".into()), Some("30".into())],
            cursor: Some(10),
            version: 0,
        };
        let saved_meta = workspace.save_day_meta(puzzle, &meta).unwrap();
        assert_eq!(saved_meta.version, 1);
        assert_eq!(workspace.load_day_meta(puzzle).unwrap(), saved_meta);
        // Repeating the same content with a stale version is idempotent (e.g. retried save).
        assert_eq!(workspace.save_day_meta(puzzle, &meta).unwrap(), saved_meta);
        // Divergent content against a stale version is reported as a conflict.
        let stale_other = DayMeta {
            cursor: Some(99),
            ..meta
        };
        assert!(matches!(
            workspace.save_day_meta(puzzle, &stale_other),
            Err(DayMetaSaveError::Conflict { current }) if *current == saved_meta
        ));

        let ui = UiState {
            puzzle: Some(puzzle),
            tab: Tab::Problem,
            discuss_model: Some("opus".into()),
        };
        workspace.save_ui_state(&ui).unwrap();
        assert_eq!(workspace.load_ui_state().unwrap(), ui);

        let empty = workspace.load_notes(puzzle).unwrap();
        assert_eq!(empty.text, "");
        let saved = workspace
            .save_notes(puzzle, "try a map", &empty.version)
            .unwrap();
        assert_eq!(workspace.load_notes(puzzle).unwrap().text, "try a map\n");
        assert!(matches!(
            workspace.save_notes(puzzle, "stale", &empty.version),
            Err(SaveError::Conflict { current }) if current.version == saved.version
        ));
        assert!(saved.path.starts_with(workspace.paths.data_dir));
        assert!(!workspace.solutions_dir.join("notes").exists());
    }

    #[test]
    fn saves_questions_once_each_and_removes_them() {
        let (_dir, workspace, _) = setup();
        assert!(workspace.load_saved_questions().unwrap().is_empty());
        workspace
            .change_saved_questions(SavedQuestionChange::Add("  How can I tidy this?\n".into()))
            .unwrap();
        workspace
            .change_saved_questions(SavedQuestionChange::Add("Is there a faster way?".into()))
            .unwrap();
        let again = workspace
            .change_saved_questions(SavedQuestionChange::Add("How can I tidy this?".into()))
            .unwrap();
        assert_eq!(again, ["How can I tidy this?", "Is there a faster way?"]);
        assert!(
            workspace
                .change_saved_questions(SavedQuestionChange::Add(" ".into()))
                .is_err()
        );
        let left = workspace
            .change_saved_questions(SavedQuestionChange::Remove("How can I tidy this?".into()))
            .unwrap();
        assert_eq!(left, ["Is there a faster way?"]);
        assert_eq!(workspace.load_saved_questions().unwrap(), left);
    }

    #[test]
    fn moves_notes_out_of_the_solutions_repo() {
        let (_dir, workspace, _) = setup();
        let old = workspace.solutions_dir.join("notes");
        std::fs::create_dir_all(old.join("2017")).unwrap();
        std::fs::write(old.join("2017/day04.md"), "try a map\n").unwrap();
        std::fs::write(old.join("2017/day05.md"), "use a stack\n").unwrap();
        let day5 = Puzzle::new(2017, 5).unwrap();
        let empty = workspace.load_notes(day5).unwrap();
        workspace
            .save_notes(day5, "use a stack", &empty.version)
            .unwrap();

        workspace.move_notes_out_of_repo().unwrap();
        assert!(!old.exists());
        let day4 = workspace.load_notes(Puzzle::new(2017, 4).unwrap()).unwrap();
        assert_eq!(day4.text, "try a map\n");
        assert_eq!(workspace.load_notes(day5).unwrap().text, "use a stack\n");
        workspace.move_notes_out_of_repo().unwrap();
    }

    #[test]
    fn refuses_to_move_a_note_that_differs_from_the_one_kept() {
        let (_dir, workspace, _) = setup();
        let puzzle = Puzzle::new(2017, 4).unwrap();
        let empty = workspace.load_notes(puzzle).unwrap();
        workspace
            .save_notes(puzzle, "kept", &empty.version)
            .unwrap();
        let old = workspace.solutions_dir.join("notes/2017/day04.md");
        std::fs::create_dir_all(old.parent().unwrap()).unwrap();
        std::fs::write(&old, "in the repo\n").unwrap();

        let err = workspace.move_notes_out_of_repo().unwrap_err();
        assert!(err.to_string().contains("different versions"), "{err}");
        assert_eq!(std::fs::read_to_string(&old).unwrap(), "in the repo\n");
        assert_eq!(workspace.load_notes(puzzle).unwrap().text, "kept\n");
    }

    #[test]
    fn writes_a_readme_for_each_language() {
        for (id, profile) in crate::language::builtin_profiles().unwrap() {
            let readme = solutions_readme(&profile).unwrap();
            assert!(readme.contains("workshop run 2024 1"), "{id}");
            assert!(readme.contains("eval \"$(workshop env)\""), "{id}");
            let helpers = profile.helpers.as_ref().unwrap();
            assert!(readme.contains(&format!("`{}`", helpers.file)), "{id}");
        }
        let haskell = crate::language::builtin_profiles()
            .unwrap()
            .into_iter()
            .find(|(id, _)| id == "haskell")
            .unwrap()
            .1;
        assert!(
            solutions_readme(&haskell)
                .unwrap()
                .contains("`mise install && mise run setup`")
        );
    }

    #[test]
    fn reads_meta_saved_before_parts_had_their_own_samples() {
        let old =
            r#"{"sample_block":0,"sample_input":"1\n2\n","sample_answers":["3",null],"cursor":4}"#;
        let meta: DayMeta = serde_json::from_str(old).unwrap();
        assert_eq!(meta.sample_blocks, [Some(0), None]);
        assert_eq!(meta.sample_input(Part::One), Some("1\n2\n"));
        assert_eq!(meta.sample_input(Part::Two), None);
        assert_eq!(meta.cursor, Some(4));
        assert!(serde_json::from_str::<DayMeta>(r#"{"typo":1}"#).is_err());
    }

    #[test]
    fn part_two_prefers_its_own_sample() {
        let meta = DayMeta {
            sample_inputs: [Some("a".into()), Some("b".into())],
            ..DayMeta::default()
        };
        assert_eq!(meta.sample_input(Part::Two), Some("b"));
    }

    #[test]
    fn part_two_reuses_part_ones_sample_only_when_it_has_an_answer() {
        let mut meta = DayMeta {
            sample_inputs: [Some("a".into()), None],
            ..DayMeta::default()
        };
        assert_eq!(meta.sample_input(Part::Two), None);
        meta.sample_answers[1] = Some("7".into());
        assert_eq!(meta.sample_input(Part::Two), Some("a"));
    }

    #[test]
    fn only_one_of_two_saves_from_the_same_version_succeeds() {
        let (_dir, workspace, profile) = setup();
        let puzzle = Puzzle::new(2017, 4).unwrap();
        let base = workspace.load_code(&profile, puzzle).unwrap().version;
        let results: Vec<_> = std::thread::scope(|scope| {
            let handles: Vec<_> = ["a", "b"]
                .into_iter()
                .map(|text| {
                    let (workspace, profile, base) = (&workspace, &profile, &base);
                    scope.spawn(move || workspace.save_code(profile, puzzle, text, base).is_ok())
                })
                .collect();
            handles.into_iter().map(|h| h.join().unwrap()).collect()
        });
        assert_eq!(results.iter().filter(|ok| **ok).count(), 1);
    }

    #[test]
    fn saving_empty_notes_creates_no_file() {
        let (_dir, workspace, _) = setup();
        let puzzle = Puzzle::new(2017, 4).unwrap();
        let empty = workspace.load_notes(puzzle).unwrap();
        workspace.save_notes(puzzle, "", &empty.version).unwrap();
        assert!(!workspace.notes_path(puzzle).exists());
    }

    #[tokio::test]
    async fn initialises_and_commits() {
        let (_dir, workspace, profile) = setup();
        workspace.ensure_repo().await.unwrap();
        assert!(workspace.solutions_dir.join(".gitignore").exists());
        workspace
            .load_code(&profile, Puzzle::new(2017, 4).unwrap())
            .unwrap();
        // Tests mustn't depend on the developer's git identity.
        git(
            &workspace.solutions_dir,
            &["config", "user.email", "test@example.com"],
        )
        .await
        .unwrap();
        git(&workspace.solutions_dir, &["config", "user.name", "Test"])
            .await
            .unwrap();
        std::fs::write(workspace.solutions_dir.join("tmp.py"), "print(1)").unwrap();
        let summary = workspace.commit_and_push(&profile, "Day 4").await.unwrap();
        assert_eq!(summary, "Committed. No remote to push to.");
        let summary = workspace.commit_and_push(&profile, "Day 4").await.unwrap();
        assert_eq!(summary, "Nothing new to commit. No remote to push to.");

        let puzzle = Puzzle::new(2017, 5).unwrap();
        let notes = workspace.load_notes(puzzle).unwrap();
        workspace
            .save_notes(puzzle, "Use a stack.", &notes.version)
            .unwrap();
        let code = workspace
            .load_code(&profile, Puzzle::new(2017, 4).unwrap())
            .unwrap();
        workspace
            .save_code(
                &profile,
                Puzzle::new(2017, 4).unwrap(),
                "main = pure ()",
                &code.version,
            )
            .unwrap();
        let summary = workspace.commit_and_push(&profile, "Day 5").await.unwrap();
        assert_eq!(summary, "Committed. No remote to push to.");

        let solution = profile
            .solution_path(Path::new(""), Puzzle::new(2017, 4).unwrap())
            .unwrap();
        let committed = git(&workspace.solutions_dir, &["ls-files"]).await.unwrap();
        // Paths compare by component, so git's `/` matches the system's separator.
        let committed: Vec<&Path> = committed.lines().map(Path::new).collect();
        assert!(committed.contains(&solution.as_path()));
        assert!(!committed.iter().any(|path| path.starts_with("notes")));
        assert!(!committed.contains(&Path::new("tmp.py")));
        let changed = git(&workspace.solutions_dir, &["status", "--porcelain"])
            .await
            .unwrap();
        assert_eq!(changed, "?? tmp.py\n");
    }
}
