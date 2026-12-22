//! Async UCI client for an external chess engine such as Stockfish.
//!
//! Every engine exchange has a timeout, and the child process is killed when dropped.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use workshop_common::programs::find_program;

use crate::evaluations::{MAX_REFUTATION_PLIES, MoveEval, PositionEval};
use crate::position::{Move, Position, uci_line_to_san};
use crate::score::{Score, Strength, Verdict, verdict};

/// Evaluation of one move compared against the best move in the same position, computed with at
/// most two single-PV searches rather than MultiPV over every legal move.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MoveJudgement {
    pub played_uci: String,
    pub played_san: String,
    pub best_uci: String,
    pub best_san: String,
    pub best_score: Score,
    pub played_score: Score,
    pub verdict: Verdict,
    /// Reply line that punishes an inaccuracy, mistake or blunder (at most 4 plies, UCI).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub line: Vec<String>,
    /// The same punishing reply line in SAN, starting after the played move.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub line_san: Vec<String>,
    /// Principal variation starting with `best_san` (at most 4 plies, SAN).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub best_line_san: Vec<String>,
}

/// Default search depth for `workshop pack analyse`.
pub const DEFAULT_DEPTH: u8 = 16;

/// Hint shown when Stockfish cannot be found.
pub const INSTALL_HINT: &str = "Install Stockfish (for example `brew install stockfish` on macOS \
or `apt install stockfish` on Debian/Ubuntu), or set `engine` under [chess] in your config.";

const DEFAULT_HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const DEFAULT_SEARCH_TIMEOUT: Duration = Duration::from_secs(60);
const REPLY_MOVETIME_MS: u64 = 500;
const DEFAULT_UCI_ELO_MIN: u16 = 1320;
const DEFAULT_UCI_ELO_MAX: u16 = 3190;

#[derive(Debug, Error)]
pub enum EngineError {
    #[error("chess engine not found: {detail}. {INSTALL_HINT}")]
    NotFound { detail: String },
    #[error("failed to start chess engine {}: {source}", path.display())]
    Spawn {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("chess engine I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("chess engine timed out waiting for {waiting_for}")]
    Timeout { waiting_for: &'static str },
    #[error("chess engine exited unexpectedly while waiting for {waiting_for}")]
    UnexpectedEof { waiting_for: &'static str },
    #[error("chess engine returned an invalid reply: {0}")]
    Protocol(String),
    #[error("chess engine omitted {missing} legal move(s) from its analysis of {position}")]
    IncompleteAnalysis { position: String, missing: usize },
}

/// Finds the chess engine binary: `configured` if given, otherwise `stockfish` on `PATH`.
pub fn find_engine(configured: Option<&Path>) -> Option<PathBuf> {
    match configured {
        Some(path) => {
            if path.components().count() > 1 {
                path.is_file().then(|| path.to_path_buf())
            } else {
                find_program(&path.to_string_lossy())
            }
        }
        None => find_program("stockfish"),
    }
}

/// How deep every move is searched, before those near the best are searched deeper.
const SHALLOW_DEPTH: u8 = 10;

/// How many times moves near the best are looked for and searched deeper.
const DEEPENING_ROUNDS: usize = 3;

/// The longest one search of an analysis runs for, which few positions come near.
const ANALYSIS_MOVETIME_MS: u32 = 20_000;

const ANALYSIS_HASH_MB: u32 = 64;

/// A running UCI engine process. Killed automatically on drop.
pub struct Engine {
    _child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    name: String,
    uci_elo_min: u16,
    uci_elo_max: u16,
    handshake_timeout: Duration,
    search_timeout: Duration,
}

impl Engine {
    /// Starts the configured engine, or `stockfish` on `PATH`, and completes the UCI handshake.
    pub async fn spawn(configured: Option<&Path>) -> Result<Self, EngineError> {
        Self::spawn_with_timeouts(
            configured,
            DEFAULT_HANDSHAKE_TIMEOUT,
            DEFAULT_SEARCH_TIMEOUT,
        )
        .await
    }

    /// Starts the engine with custom timeouts (useful for tests).
    pub async fn spawn_with_timeouts(
        configured: Option<&Path>,
        handshake_timeout: Duration,
        search_timeout: Duration,
    ) -> Result<Self, EngineError> {
        let path = find_engine(configured).ok_or_else(|| {
            let detail = match configured {
                Some(path) => format!("`{}` does not exist", path.display()),
                None => "`stockfish` isn't on your PATH".to_owned(),
            };
            EngineError::NotFound { detail }
        })?;

        let mut child = Command::new(&path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|source| EngineError::Spawn {
                path: path.clone(),
                source,
            })?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| EngineError::Protocol("engine stdin unavailable".to_owned()))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| EngineError::Protocol("engine stdout unavailable".to_owned()))?;

        let mut engine = Self {
            _child: child,
            stdin,
            stdout: BufReader::new(stdout),
            name: path.file_name().map_or_else(
                || "stockfish".to_owned(),
                |n| n.to_string_lossy().into_owned(),
            ),
            uci_elo_min: DEFAULT_UCI_ELO_MIN,
            uci_elo_max: DEFAULT_UCI_ELO_MAX,
            handshake_timeout,
            search_timeout,
        };

        engine.send("uci").await?;
        loop {
            let line = engine.read_line("uciok", handshake_timeout).await?;
            let trimmed = line.trim();
            if let Some(name) = trimmed.strip_prefix("id name ") {
                let name = name.trim();
                if !name.is_empty() {
                    engine.name = name.to_owned();
                }
            } else if trimmed.starts_with("option name UCI_Elo ") {
                if let Some((min, max)) = parse_spin_bounds(trimmed) {
                    engine.uci_elo_min = min;
                    engine.uci_elo_max = max;
                }
            } else if trimmed == "uciok" {
                break;
            }
        }
        engine.is_ready().await?;
        Ok(engine)
    }

    /// The engine's self-reported `id name` (such as `"Stockfish 19"`).
    pub fn name(&self) -> &str {
        &self.name
    }

    /// Analyses every legal move in `pos`: all of them at a shallow depth, then those near the best
    /// at `depth`. A move that's clearly bad is so at any depth, and searching all of them deeply
    /// can take minutes in a complicated position.
    pub async fn analyse(
        &mut self,
        pos: &Position,
        depth: u8,
    ) -> Result<PositionEval, EngineError> {
        let legal: Vec<String> = pos.legal_moves().into_iter().map(|mv| mv.uci()).collect();
        if legal.is_empty() {
            return Ok(PositionEval::new());
        }

        self.send("setoption name UCI_LimitStrength value false")
            .await?;
        self.send("setoption name Skill Level value 20").await?;
        self.send(&format!("setoption name Hash value {ANALYSIS_HASH_MB}"))
            .await?;

        let mut scores = self
            .search_moves(pos, &legal, depth.min(SHALLOW_DEPTH))
            .await?;
        if depth > SHALLOW_DEPTH {
            let mut deepened: BTreeSet<String> = BTreeSet::new();
            // Searching deeper can bring the best down to moves that weren't near it before.
            for _ in 0..DEEPENING_ROUNDS {
                let best = best_score(&scores);
                let near: Vec<String> = scores
                    .iter()
                    .filter(|(uci, (score, _))| {
                        !deepened.contains(*uci) && verdict(best, *score) < Verdict::Mistake
                    })
                    .map(|(uci, _)| uci.clone())
                    .collect();
                if near.is_empty() {
                    break;
                }
                scores.extend(self.search_moves(pos, &near, depth).await?);
                deepened.extend(near);
            }
        }

        let best = best_score(&scores);
        let mut eval = PositionEval::new();
        for (uci, (score, pv)) in scores {
            let line = if verdict(best, score).is_punishable() {
                valid_refutation(pos, &uci, pv.iter().skip(1).take(MAX_REFUTATION_PLIES))
            } else {
                Vec::new()
            };
            eval.insert(uci, MoveEval { score, line });
        }
        Ok(eval)
    }

    /// Judges a single legal move `played` in `pos_before` against the engine's best move at
    /// `depth`, using at most two single-PV searches (`MultiPV 1`) rather than MultiPV over every
    /// legal move.
    pub async fn judge_move(
        &mut self,
        pos_before: &Position,
        played: Move,
        depth: u8,
    ) -> Result<MoveJudgement, EngineError> {
        let played_uci = played.uci();
        let played_san = pos_before.san(played).map_err(|err| {
            EngineError::Protocol(format!("cannot format played move `{played_uci}`: {err}"))
        })?;
        let pos_after = pos_before.play(played).map_err(|err| {
            EngineError::Protocol(format!("played move `{played_uci}` is illegal: {err}"))
        })?;

        self.send("setoption name UCI_LimitStrength value false")
            .await?;
        self.send("setoption name Skill Level value 20").await?;
        self.send("setoption name MultiPV value 1").await?;
        self.is_ready().await?;

        let best_info = self.search_single_pv(pos_before, depth, None).await?;
        let best_uci = best_info.pv.first().cloned().ok_or_else(|| {
            EngineError::Protocol(format!(
                "engine returned no principal variation for {}",
                pos_before.key()
            ))
        })?;
        let best_mv = pos_before.parse_uci(&best_uci).map_err(|err| {
            EngineError::Protocol(format!(
                "engine suggested illegal best move `{best_uci}`: {err}"
            ))
        })?;
        let best_san = pos_before.san(best_mv).map_err(|err| {
            EngineError::Protocol(format!("cannot format best move `{best_uci}`: {err}"))
        })?;
        let best_score = best_info.score;
        let best_pv_prefix: Vec<String> = best_info
            .pv
            .iter()
            .take(MAX_REFUTATION_PLIES)
            .cloned()
            .collect();
        let best_line_san = uci_line_to_san(pos_before, &best_pv_prefix);

        if played_uci == best_uci {
            return Ok(MoveJudgement {
                played_uci,
                played_san,
                best_uci,
                best_san,
                best_score,
                played_score: best_score,
                verdict: Verdict::Best,
                line: Vec::new(),
                line_san: Vec::new(),
                best_line_san,
            });
        }

        if pos_after.is_checkmate() {
            let played_score = Score::Mate(1);
            return Ok(MoveJudgement {
                played_uci,
                played_san,
                best_uci,
                best_san,
                best_score,
                played_score,
                verdict: verdict(best_score, played_score),
                line: Vec::new(),
                line_san: Vec::new(),
                best_line_san,
            });
        }

        if pos_after.is_stalemate() {
            let played_score = Score::Cp(0);
            return Ok(MoveJudgement {
                played_uci,
                played_san,
                best_uci,
                best_san,
                best_score,
                played_score,
                verdict: verdict(best_score, played_score),
                line: Vec::new(),
                line_san: Vec::new(),
                best_line_san,
            });
        }

        let played_info = self
            .search_single_pv(pos_before, depth, Some(&played_uci))
            .await?;
        let played_score = played_info.score;
        let move_verdict = verdict(best_score, played_score);
        let line = if move_verdict.is_punishable() {
            valid_refutation(
                pos_before,
                &played_uci,
                played_info.pv.iter().skip(1).take(MAX_REFUTATION_PLIES),
            )
        } else {
            Vec::new()
        };
        let line_san = uci_line_to_san(&pos_after, &line);

        Ok(MoveJudgement {
            played_uci,
            played_san,
            best_uci,
            best_san,
            best_score,
            played_score,
            verdict: move_verdict,
            line,
            line_san,
            best_line_san,
        })
    }

    async fn search_single_pv(
        &mut self,
        pos: &Position,
        depth: u8,
        searchmove: Option<&str>,
    ) -> Result<ParsedInfo, EngineError> {
        self.send(&format!("position fen {}", pos.fen())).await?;
        match searchmove {
            Some(mv) => {
                self.send(&format!("go depth {depth} searchmoves {mv}"))
                    .await?
            }
            None => self.send(&format!("go depth {depth}")).await?,
        }

        let mut best: Option<ParsedInfo> = None;
        let mut bestmove_token: Option<String> = None;
        loop {
            let line = self.read_line("bestmove", self.search_timeout).await?;
            let trimmed = line.trim();
            if let Some(rest) = trimmed.strip_prefix("bestmove ") {
                bestmove_token = rest.split_whitespace().next().map(str::to_owned);
                break;
            }
            if trimmed == "bestmove" {
                break;
            }
            if let Some(info) = parse_info_line(trimmed) {
                let replace = match &best {
                    None => true,
                    Some(prev) => {
                        info.depth > prev.depth
                            || (info.depth == prev.depth && (!info.is_bound || prev.is_bound))
                    }
                };
                if replace {
                    best = Some(info);
                }
            }
        }
        let mut info = best.ok_or_else(|| {
            EngineError::Protocol(format!(
                "engine produced no score while searching {}",
                pos.key()
            ))
        })?;
        if info.pv.is_empty()
            && let Some(token) = searchmove.map(str::to_owned).or(bestmove_token)
            && token != "(none)"
        {
            info.pv.push(token);
        }
        Ok(info)
    }

    /// Scores each of `moves` in `pos` at `depth`, with the line that follows it, or as deep as
    /// the search gets in [`ANALYSIS_MOVETIME_MS`].
    async fn search_moves(
        &mut self,
        pos: &Position,
        moves: &[String],
        depth: u8,
    ) -> Result<BTreeMap<String, (Score, Vec<String>)>, EngineError> {
        self.send(&format!("setoption name MultiPV value {}", moves.len()))
            .await?;
        self.is_ready().await?;
        self.send(&format!("position fen {}", pos.fen())).await?;
        self.send(&format!(
            "go depth {depth} movetime {ANALYSIS_MOVETIME_MS} searchmoves {}",
            moves.join(" ")
        ))
        .await?;

        // Each move's deepest line, preferring exact scores over bounds.
        let mut by_move: BTreeMap<String, ParsedInfo> = BTreeMap::new();
        loop {
            let line = self.read_line("bestmove", self.search_timeout).await?;
            let trimmed = line.trim();
            if trimmed.starts_with("bestmove ") || trimmed == "bestmove" {
                break;
            }
            if let Some(info) = parse_info_line(trimmed) {
                let Some(first) = info.pv.first() else {
                    continue;
                };
                let replace = by_move.get(first).is_none_or(|prev| {
                    info.depth > prev.depth
                        || (info.depth == prev.depth && (!info.is_bound || prev.is_bound))
                });
                if replace {
                    by_move.insert(first.clone(), info);
                }
            }
        }

        let missing = moves
            .iter()
            .filter(|uci| !by_move.contains_key(*uci))
            .count();
        if missing > 0 {
            return Err(EngineError::IncompleteAnalysis {
                position: pos.key(),
                missing,
            });
        }
        by_move.retain(|uci, _| moves.contains(uci));
        Ok(by_move
            .into_iter()
            .map(|(uci, info)| (uci, (info.score, info.pv)))
            .collect())
    }

    /// Chooses a single legal reply in `pos` at the given `strength`.
    pub async fn choose_reply(
        &mut self,
        pos: &Position,
        strength: Strength,
    ) -> Result<Move, EngineError> {
        if !pos.has_legal_moves() {
            return Err(EngineError::Protocol(format!(
                "position {} has no legal moves",
                pos.key()
            )));
        }

        self.send("setoption name MultiPV value 1").await?;
        let go_cmd = match strength {
            Strength::Full => {
                self.send("setoption name UCI_LimitStrength value false")
                    .await?;
                self.send("setoption name Skill Level value 20").await?;
                format!("go movetime {REPLY_MOVETIME_MS}")
            }
            Strength::Elo(elo) if elo >= self.uci_elo_min => {
                let clamped = elo.min(self.uci_elo_max);
                self.send("setoption name UCI_LimitStrength value true")
                    .await?;
                self.send(&format!("setoption name UCI_Elo value {clamped}"))
                    .await?;
                format!("go movetime {REPLY_MOVETIME_MS}")
            }
            Strength::Elo(elo) => {
                // Below the engine's UCI_Elo floor, combine its lowest UCI_Elo with a shallow
                // depth cap scaled from 1 (600 Elo) up to 5 (just below uci_elo_min).
                self.send("setoption name UCI_LimitStrength value true")
                    .await?;
                self.send(&format!(
                    "setoption name UCI_Elo value {}",
                    self.uci_elo_min
                ))
                .await?;
                let span = u32::from(self.uci_elo_min.saturating_sub(crate::score::MIN_ELO)).max(1);
                let above = u32::from(elo.saturating_sub(crate::score::MIN_ELO));
                let depth = (1 + (above * 4) / span).clamp(1, 5);
                format!("go depth {depth}")
            }
        };
        self.is_ready().await?;
        self.send(&format!("position fen {}", pos.fen())).await?;
        self.send(&go_cmd).await?;

        loop {
            let line = self.read_line("bestmove", self.search_timeout).await?;
            let trimmed = line.trim();
            if let Some(rest) = trimmed.strip_prefix("bestmove ") {
                let token = rest
                    .split_whitespace()
                    .next()
                    .ok_or_else(|| EngineError::Protocol(format!("missing move in `{trimmed}`")))?;
                return pos.parse_uci(token).map_err(|err| {
                    EngineError::Protocol(format!("engine suggested illegal move `{token}`: {err}"))
                });
            }
        }
    }

    /// Asks the engine to exit cleanly. Dropping the engine also kills it.
    pub async fn quit(mut self) {
        let _ = self.send("quit").await;
    }

    async fn is_ready(&mut self) -> Result<(), EngineError> {
        self.send("isready").await?;
        loop {
            let line = self.read_line("readyok", self.handshake_timeout).await?;
            if line.trim() == "readyok" {
                return Ok(());
            }
        }
    }

    async fn send(&mut self, command: &str) -> Result<(), EngineError> {
        let mut line = String::with_capacity(command.len() + 1);
        line.push_str(command);
        line.push('\n');
        tokio::time::timeout(
            self.handshake_timeout,
            self.stdin.write_all(line.as_bytes()),
        )
        .await
        .map_err(|_| EngineError::Timeout {
            waiting_for: "stdin write",
        })??;
        tokio::time::timeout(self.handshake_timeout, self.stdin.flush())
            .await
            .map_err(|_| EngineError::Timeout {
                waiting_for: "stdin flush",
            })??;
        Ok(())
    }

    async fn read_line(
        &mut self,
        waiting_for: &'static str,
        timeout: Duration,
    ) -> Result<String, EngineError> {
        let mut line = String::new();
        let bytes = tokio::time::timeout(timeout, self.stdout.read_line(&mut line))
            .await
            .map_err(|_| EngineError::Timeout { waiting_for })??;
        if bytes == 0 {
            return Err(EngineError::UnexpectedEof { waiting_for });
        }
        Ok(line)
    }
}

fn best_score(scores: &BTreeMap<String, (Score, Vec<String>)>) -> Score {
    scores
        .values()
        .map(|(score, _)| *score)
        .max()
        .expect("a position being analysed has legal moves")
}

struct ParsedInfo {
    depth: u8,
    score: Score,
    is_bound: bool,
    pv: Vec<String>,
}

fn parse_info_line(line: &str) -> Option<ParsedInfo> {
    let mut tokens = line.split_whitespace();
    if tokens.next()? != "info" {
        return None;
    }
    let mut depth: Option<u8> = None;
    let mut score: Option<Score> = None;
    let mut is_bound = false;
    let mut pv: Vec<String> = Vec::new();

    while let Some(tok) = tokens.next() {
        match tok {
            "string" => return None,
            "depth" => {
                depth = tokens.next()?.parse::<u8>().ok();
            }
            "score" => {
                let kind = tokens.next()?;
                let val = tokens.next()?.parse::<i32>().ok()?;
                score = Some(match kind {
                    "cp" => Score::Cp(val),
                    "mate" => Score::Mate(val),
                    _ => return None,
                });
            }
            "lowerbound" | "upperbound" => {
                is_bound = true;
            }
            "pv" => {
                pv = tokens.map(str::to_owned).collect();
                break;
            }
            _ => {}
        }
    }

    Some(ParsedInfo {
        depth: depth?,
        score: score?,
        is_bound,
        pv,
    })
}

fn parse_spin_bounds(line: &str) -> Option<(u16, u16)> {
    let mut tokens = line.split_whitespace();
    let mut min = None;
    let mut max = None;
    while let Some(tok) = tokens.next() {
        match tok {
            "min" => min = tokens.next()?.parse::<u16>().ok(),
            "max" => max = tokens.next()?.parse::<u16>().ok(),
            _ => {}
        }
    }
    match (min, max) {
        (Some(lo), Some(hi)) if lo <= hi => Some((lo, hi)),
        _ => None,
    }
}

/// Keeps the longest legal prefix of a refutation line after playing `first_uci` from `pos`.
fn valid_refutation<'a>(
    pos: &Position,
    first_uci: &str,
    replies: impl Iterator<Item = &'a String>,
) -> Vec<String> {
    let Ok(first) = pos.parse_uci(first_uci) else {
        return Vec::new();
    };
    let Ok(mut current) = pos.play(first) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for uci in replies {
        let Ok(mv) = current.parse_uci(uci) else {
            break;
        };
        let Ok(next) = current.play(mv) else {
            break;
        };
        out.push(mv.uci());
        current = next;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_uci_info_and_spin_bounds() {
        let info = parse_info_line(
            "info depth 16 seldepth 22 multipv 1 score cp 42 nodes 1234 pv e2e4 e7e5 g1f3",
        )
        .unwrap();
        assert_eq!(info.depth, 16);
        assert_eq!(info.score, Score::Cp(42));
        assert!(!info.is_bound);
        assert_eq!(info.pv, ["e2e4", "e7e5", "g1f3"]);

        let mate = parse_info_line("info depth 8 multipv 1 score mate 1 pv e1e8").unwrap();
        assert_eq!(mate.score, Score::Mate(1));
        assert_eq!(mate.pv, ["e1e8"]);

        let bound = parse_info_line(
            "info depth 10 multipv 2 score cp -150 upperbound nodes 500 pv d2d4 d7d5",
        )
        .unwrap();
        assert!(bound.is_bound);

        assert!(parse_info_line("info string depth 10 score cp 0 pv e2e4").is_none());

        assert_eq!(
            parse_spin_bounds("option name UCI_Elo type spin default 1320 min 1320 max 3190"),
            Some((1320, 3190))
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn judges_a_single_move_without_multipv() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let script = dir.path().join("fake-judge.sh");
        std::fs::write(
            &script,
            r#"#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "id name FakeFish"; echo "uciok" ;;
    isready) echo "readyok" ;;
    *"MultiPV value "*)
      case "$line" in
        *"MultiPV value 1") ;;
        *) echo "unexpected MultiPV > 1" >&2; exit 2 ;;
      esac
      ;;
    *"go depth "*" searchmoves e1a1"*)
      echo "info depth 10 score cp 0 pv e1a1 g8f8 a1a8 f8e7"
      echo "bestmove e1a1"
      ;;
    *"go depth "*)
      echo "info depth 10 score mate 1 pv e1e8"
      echo "bestmove e1e8"
      ;;
    quit) exit 0 ;;
  esac
done
"#,
        )
        .unwrap();
        let mut perms = std::fs::metadata(&script).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&script, perms).unwrap();

        let pos = Position::from_fen("6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1").unwrap();
        let mut engine = Engine::spawn(Some(&script)).await.unwrap();

        // Playing the best move takes one search and returns Best.
        let mate = pos.parse_san("Re8#").unwrap();
        let j_best = engine.judge_move(&pos, mate, 10).await.unwrap();
        assert_eq!(j_best.best_san, "Re8#");
        assert_eq!(j_best.verdict, Verdict::Best);
        assert!(j_best.line.is_empty());

        // Playing a blunder runs searchmoves and returns refutation in UCI and SAN.
        let bad = pos.parse_san("Ra1").unwrap();
        let j_bad = engine.judge_move(&pos, bad, 10).await.unwrap();
        assert_eq!(j_bad.best_san, "Re8#");
        assert_eq!(j_bad.played_san, "Ra1");
        assert_eq!(j_bad.verdict, Verdict::Blunder);
        assert_eq!(j_bad.line, vec!["g8f8", "a1a8", "f8e7"]);
        assert_eq!(j_bad.line_san, vec!["Kf8", "Ra8+", "Ke7"]);

        engine.quit().await;
    }
}
