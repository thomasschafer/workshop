//! Importing the learner's own chess games (from PGN or Lichess) into a Workshop-managed pack
//! under `<data_dir>/chess-games/`.
//!
//! Each import runs a background analysis job (one at a time) at depth 14, keeping at most 3
//! Mistake/Blunder moments per game where the position was not already decided (win chance before
//! the move between 0.1 and 0.95) and past the first 4 moves. Each moment is written as a `chess`
//! line item (`goal = "sound"`, one move long, previous move as `setup`) with a deterministic
//! template explanation and full engine evaluations in `chess-evaluations.json`.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use workshop_chess::evaluations::{best_moves, move_verdict};
use workshop_chess::{
    Color, Engine, EngineError, Evaluations, MoveJudgement, PgnGame, Position, Score, Verdict,
    find_engine, parse_pgn, uci_line_to_san, win_chance,
};
use workshop_pack::{EVALUATIONS_FILE, Kind, Pack};
use workshop_tracks::TrackId;

use crate::config::LearningConfig;

/// Pack directory name inside Workshop's data directory.
pub const CHESS_GAMES_DIR: &str = "chess-games";

/// Pack id written to `chess-games/pack.toml`.
pub const CHESS_GAMES_PACK_ID: &str = "chess-games";

const META_FILE: &str = "chess-games-meta.json";
const GAME_ANALYSIS_DEPTH: u8 = 14;
const MAX_MOMENTS_PER_GAME: usize = 3;
/// Skip the first 4 full moves (8 plies: moves 1..=4 for both sides).
const MIN_PLY: usize = 8;
const MIN_WIN_CHANCE: f64 = 0.1;
const MAX_WIN_CHANCE: f64 = 0.95;

pub const LICHESS_BASE_URL: &str = "https://lichess.org";
const LICHESS_MAX_GAMES: u32 = 20;
const LICHESS_TIMEOUT: Duration = Duration::from_secs(30);
const LICHESS_MAX_BYTES: usize = 2 * 1024 * 1024;
const LICHESS_USER_AGENT: &str = "Workshop";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct GamesMeta {
    #[serde(default)]
    seen_games: BTreeSet<String>,
    #[serde(default)]
    last_lichess_username: Option<String>,
    #[serde(default)]
    last_lichess_since: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum GamesJobStatus {
    Idle,
    Running {
        games_total: usize,
        games_done: usize,
        games_skipped: usize,
        moments_added: usize,
    },
    Done {
        games_analysed: usize,
        games_skipped: usize,
        moments_added: usize,
    },
    Failed {
        error: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GamesStatus {
    pub username: Option<String>,
    pub games_seen: usize,
    pub moments: usize,
    pub job: GamesJobStatus,
}

#[derive(Debug, thiserror::Error)]
pub enum GamesError {
    #[error("{0}")]
    BadRequest(String),
    #[error("{0}")]
    Conflict(String),
    #[error("{0}")]
    NoEngine(String),
    #[error("{0}")]
    Upstream(String),
    #[error(transparent)]
    Other(#[from] anyhow::Error),
}

/// Manages importing and analysing the learner's own chess games.
pub struct ChessGames {
    data_dir: PathBuf,
    engine: Option<PathBuf>,
    learning_config: LearningConfig,
    lichess_base_url: String,
    job: Arc<Mutex<GamesJobStatus>>,
}

impl ChessGames {
    pub fn new(
        data_dir: PathBuf,
        engine: Option<PathBuf>,
        learning_config: LearningConfig,
    ) -> Self {
        Self::with_lichess_base_url(
            data_dir,
            engine,
            learning_config,
            LICHESS_BASE_URL.to_owned(),
        )
    }

    pub fn with_lichess_base_url(
        data_dir: PathBuf,
        engine: Option<PathBuf>,
        learning_config: LearningConfig,
        lichess_base_url: String,
    ) -> Self {
        Self {
            data_dir,
            engine,
            learning_config,
            lichess_base_url,
            job: Arc::new(Mutex::new(GamesJobStatus::Idle)),
        }
    }

    /// Current status of imported games and the background analysis job.
    pub fn status(&self, username: Option<String>) -> GamesStatus {
        let meta = read_meta(&self.data_dir);
        let moments = count_moments(&self.data_dir);
        let job = self
            .job
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        GamesStatus {
            username,
            games_seen: meta.seen_games.len(),
            moments,
            job,
        }
    }

    /// Validates `pgn` and `player` and starts the background analysis job (one at a time).
    pub fn start_pgn_import(
        &self,
        pgn: &str,
        player: &str,
        username: Option<String>,
    ) -> Result<GamesStatus, GamesError> {
        let player = player.trim();
        if player.is_empty() {
            return Err(GamesError::BadRequest(
                "say which player name is yours in the PGN".to_owned(),
            ));
        }
        if pgn.trim().is_empty() {
            return Err(GamesError::BadRequest("the PGN is empty".to_owned()));
        }
        let games =
            parse_pgn(pgn).map_err(|err| GamesError::BadRequest(format!("invalid PGN: {err}")))?;
        if games.is_empty() {
            return Err(GamesError::BadRequest(
                "no chess games found in the PGN".to_owned(),
            ));
        }
        if !games
            .iter()
            .any(|game| learner_side_in(game, player).is_some())
        {
            return Err(GamesError::BadRequest(missing_player_message(
                player, &games,
            )));
        }
        self.start_job(games, player.to_owned(), None, username)
    }

    /// Fetches the learner's latest standard games from Lichess and starts the background
    /// analysis job.
    pub async fn start_lichess_import(&self, username: &str) -> Result<GamesStatus, GamesError> {
        let username = validate_lichess_username(username)?;
        self.require_engine()?;
        {
            let guard = self
                .job
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if matches!(*guard, GamesJobStatus::Running { .. }) {
                return Err(GamesError::Conflict(
                    "a game analysis job is already running".to_owned(),
                ));
            }
        }

        let meta = read_meta(&self.data_dir);
        let since = if meta
            .last_lichess_username
            .as_deref()
            .is_some_and(|prev| prev.eq_ignore_ascii_case(&username))
        {
            meta.last_lichess_since
        } else {
            None
        };

        let pgn = fetch_lichess_pgn(&self.lichess_base_url, &username, since).await?;
        let games = if pgn.trim().is_empty() {
            Vec::new()
        } else {
            parse_pgn(&pgn).map_err(|err| {
                GamesError::Upstream(format!("Lichess returned unreadable PGN: {err}"))
            })?
        };

        self.start_job(
            games,
            username.clone(),
            Some(username.clone()),
            Some(username),
        )
    }

    fn require_engine(&self) -> Result<(), GamesError> {
        if find_engine(self.engine.as_deref()).is_none() {
            let detail = match &self.engine {
                Some(path) => format!("`{}` does not exist", path.display()),
                None => "`stockfish` isn't on your PATH".to_owned(),
            };
            return Err(GamesError::NoEngine(
                EngineError::NotFound { detail }.to_string(),
            ));
        }
        Ok(())
    }

    fn start_job(
        &self,
        games: Vec<PgnGame>,
        player: String,
        lichess_user: Option<String>,
        saved_username: Option<String>,
    ) -> Result<GamesStatus, GamesError> {
        self.require_engine()?;

        {
            let mut guard = self
                .job
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if matches!(*guard, GamesJobStatus::Running { .. }) {
                return Err(GamesError::Conflict(
                    "a game analysis job is already running".to_owned(),
                ));
            }
            if games.is_empty() {
                *guard = GamesJobStatus::Done {
                    games_analysed: 0,
                    games_skipped: 0,
                    moments_added: 0,
                };
                drop(guard);
                return Ok(self.status(saved_username));
            }
            *guard = GamesJobStatus::Running {
                games_total: games.len(),
                games_done: 0,
                games_skipped: 0,
                moments_added: 0,
            };
        }

        let job = Arc::clone(&self.job);
        let data_dir = self.data_dir.clone();
        let engine_path = self.engine.clone();
        let learning_config = self.learning_config.clone();

        tokio::spawn(async move {
            let outcome = run_analysis_job(
                &data_dir,
                engine_path.as_deref(),
                &learning_config,
                games,
                &player,
                lichess_user.as_deref(),
                &job,
            )
            .await;
            let mut guard = job
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            match outcome {
                Ok((games_analysed, games_skipped, moments_added)) => {
                    *guard = GamesJobStatus::Done {
                        games_analysed,
                        games_skipped,
                        moments_added,
                    };
                }
                Err(err) => {
                    tracing::warn!("chess games analysis failed: {err:#}");
                    *guard = GamesJobStatus::Failed {
                        error: format!("{err:#}"),
                    };
                }
            }
        });

        Ok(self.status(saved_username))
    }
}

/// Validates a Lichess username (2-30 ASCII letters, digits, hyphens or underscores).
fn validate_lichess_username(raw: &str) -> Result<String, GamesError> {
    let trimmed = raw.trim();
    if trimmed.len() < 2
        || trimmed.len() > 30
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(GamesError::BadRequest(
            "a Lichess username should be 2 to 30 letters, digits, underscores or hyphens"
                .to_owned(),
        ));
    }
    Ok(trimmed.to_owned())
}

async fn fetch_lichess_pgn(
    base_url: &str,
    username: &str,
    since: Option<i64>,
) -> Result<String, GamesError> {
    let client = reqwest::Client::builder()
        .user_agent(LICHESS_USER_AGENT)
        .timeout(LICHESS_TIMEOUT)
        .build()
        .map_err(|err| GamesError::Other(err.into()))?;

    let base = base_url.trim_end_matches('/');
    let mut url = format!(
        "{base}/api/games/user/{username}?max={LICHESS_MAX_GAMES}&perfType=ultraBullet,bullet,blitz,rapid,classical,correspondence"
    );
    if let Some(since_ms) = since {
        url.push_str(&format!("&since={since_ms}"));
    }

    let response = client
        .get(&url)
        .header(reqwest::header::ACCEPT, "application/x-chess-pgn")
        .send()
        .await
        .map_err(|err| GamesError::Upstream(format!("couldn't reach Lichess: {err}")))?;

    let status = response.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Err(GamesError::BadRequest(format!(
            "Lichess user {username:?} wasn't found"
        )));
    }
    if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Err(GamesError::Upstream(
            "Lichess rate limited the request; try again in a minute".to_owned(),
        ));
    }
    if !status.is_success() {
        return Err(GamesError::Upstream(format!(
            "Lichess returned HTTP {}",
            status.as_u16()
        )));
    }

    let mut bytes = Vec::new();
    let mut response = response;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|err| GamesError::Upstream(format!("reading Lichess response: {err}")))?
    {
        if bytes.len() + chunk.len() > LICHESS_MAX_BYTES {
            return Err(GamesError::Upstream(format!(
                "Lichess response exceeded the {} MiB limit",
                LICHESS_MAX_BYTES / (1024 * 1024)
            )));
        }
        bytes.extend_from_slice(&chunk);
    }
    String::from_utf8(bytes)
        .map_err(|_| GamesError::Upstream("Lichess response wasn't valid UTF-8".to_owned()))
}

async fn run_analysis_job(
    data_dir: &Path,
    engine_path: Option<&Path>,
    learning_config: &LearningConfig,
    games: Vec<PgnGame>,
    player: &str,
    lichess_user: Option<&str>,
    job: &Arc<Mutex<GamesJobStatus>>,
) -> Result<(usize, usize, usize)> {
    let mut engine = Engine::spawn(engine_path).await?;
    let engine_name = engine.name().to_owned();
    let mut meta = read_meta(data_dir);
    let pack_dir = data_dir.join(CHESS_GAMES_DIR);
    let mut evals = load_or_new_evals(&pack_dir, &engine_name);

    let total = games.len();
    let mut games_done = 0usize;
    let mut games_analysed = 0usize;
    let mut games_skipped = 0usize;
    let mut moments_added = 0usize;
    let mut latest_ts = if lichess_user.is_some_and(|u| {
        meta.last_lichess_username
            .as_deref()
            .is_some_and(|prev| prev.eq_ignore_ascii_case(u))
    }) {
        meta.last_lichess_since
    } else {
        None
    };

    for game in games {
        let key = game_key(&game);
        if let Some(ts) = game_timestamp_ms(&game) {
            let next_since = ts + 1000;
            latest_ts = Some(latest_ts.map_or(next_since, |prev| prev.max(next_since)));
        }

        let mut meta_changed = false;
        let Some(learner_side) = learner_side_in(&game, player) else {
            // Never mark a game seen when it wasn't analysed for want of the player.
            games_skipped += 1;
            games_done += 1;
            let mut guard = job
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            *guard = GamesJobStatus::Running {
                games_total: total,
                games_done,
                games_skipped,
                moments_added,
            };
            continue;
        };

        if is_standard_game(&game) && !meta.seen_games.contains(&key) {
            if let Ok(replayed) = game.replay() {
                let added = analyse_game_moments(
                    &mut engine,
                    &pack_dir,
                    learning_config,
                    &mut evals,
                    &game,
                    &key,
                    learner_side,
                    &replayed,
                )
                .await?;
                moments_added += added;
                games_analysed += 1;
                meta.seen_games.insert(key);
                meta_changed = true;
            } else {
                games_skipped += 1;
            }
        } else {
            games_skipped += 1;
            if !is_standard_game(&game) && meta.seen_games.insert(key) {
                meta_changed = true;
            }
        }

        if meta_changed {
            write_meta(data_dir, &meta)?;
        }

        games_done += 1;
        let mut guard = job
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        *guard = GamesJobStatus::Running {
            games_total: total,
            games_done,
            games_skipped,
            moments_added,
        };
    }

    // Only once every game is done: Lichess sends the newest first, so moving this on any sooner
    // would leave out the older ones for good if the job stopped part-way.
    if let Some(user) = lichess_user {
        meta.last_lichess_username = Some(user.to_owned());
        meta.last_lichess_since = latest_ts;
        write_meta(data_dir, &meta)?;
    }

    engine.quit().await;
    Ok((games_analysed, games_skipped, moments_added))
}

struct CandidateMoment {
    ply: usize,
    loss: f64,
    judgement: MoveJudgement,
}

#[allow(clippy::too_many_arguments)]
async fn analyse_game_moments(
    engine: &mut Engine,
    pack_dir: &Path,
    learning_config: &LearningConfig,
    evals: &mut Evaluations,
    game: &PgnGame,
    game_id: &str,
    learner_side: Color,
    replayed: &[(Position, workshop_chess::Move)],
) -> Result<usize> {
    let mut candidates: Vec<CandidateMoment> = Vec::new();
    for (ply, (pos_before, played_mv)) in replayed.iter().enumerate() {
        if ply < MIN_PLY || pos_before.side_to_move() != learner_side {
            continue;
        }
        if pos_before.legal_moves().len() < 2 {
            continue;
        }
        let judgement = engine
            .judge_move(pos_before, *played_mv, GAME_ANALYSIS_DEPTH)
            .await?;
        let wc_before = win_chance(judgement.best_score);
        if !(MIN_WIN_CHANCE..=MAX_WIN_CHANCE).contains(&wc_before) {
            continue;
        }
        if !matches!(judgement.verdict, Verdict::Mistake | Verdict::Blunder) {
            continue;
        }
        let loss = (wc_before - win_chance(judgement.played_score)).max(0.0);
        candidates.push(CandidateMoment {
            ply,
            loss,
            judgement,
        });
    }

    candidates.sort_by(|a, b| b.loss.total_cmp(&a.loss).then_with(|| a.ply.cmp(&b.ply)));
    candidates.truncate(MAX_MOMENTS_PER_GAME);
    if candidates.is_empty() {
        return Ok(0);
    }

    let track_spec = resolve_track_spec(learning_config);
    ensure_pack_manifest(pack_dir, &track_spec)?;

    let mut added = 0usize;
    for moment in candidates {
        let item_id = moment_item_id(game_id, moment.ply);
        let item_path = pack_dir.join("items").join(format!("{item_id}.md"));
        if item_path.exists() {
            continue;
        }
        let (setup_pos, setup_mv) = &replayed[moment.ply - 1];
        let (pos_before, played_mv) = &replayed[moment.ply];
        let setup_san = setup_pos
            .san(*setup_mv)
            .context("formatting setup move as SAN")?;

        let pos_eval = engine.analyse(pos_before, GAME_ANALYSIS_DEPTH).await?;
        let Some(best_uci) = best_moves(&pos_eval)
            .into_iter()
            .max_by_key(|uci| pos_eval[*uci].score)
            .map(str::to_owned)
        else {
            continue;
        };
        let played_uci = played_mv.uci();
        let Some(played_verdict) = move_verdict(&pos_eval, &played_uci) else {
            continue;
        };
        if !matches!(played_verdict, Verdict::Mistake | Verdict::Blunder) {
            continue;
        }
        let best_mv = pos_before.parse_uci(&best_uci)?;
        let best_san = pos_before.san(best_mv)?;
        let best_score = pos_eval[&best_uci].score;
        let played_score = pos_eval[&played_uci].score;
        let pos_after_played = pos_before.play(*played_mv)?;
        let punishing_san = uci_line_to_san(&pos_after_played, &pos_eval[&played_uci].line);

        let best_line_san = if moment
            .judgement
            .best_line_san
            .first()
            .is_some_and(|first| first == &best_san)
            && moment.judgement.best_line_san.len() > 1
        {
            moment.judgement.best_line_san.clone()
        } else {
            Vec::new()
        };

        let markdown = render_moment_item(
            &item_id,
            game,
            learner_side,
            moment.ply,
            &setup_pos.fen(),
            &setup_san,
            &best_san,
            &moment.judgement.played_san,
            played_verdict,
            best_score,
            played_score,
            &punishing_san,
            &best_line_san,
            track_spec.item_track.as_deref(),
        );

        evals.engine = engine.name().to_owned();
        evals.depth = GAME_ANALYSIS_DEPTH;
        evals.positions.insert(pos_before.key(), pos_eval);

        if let Some(parent) = item_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        workshop_common::files::write_atomic(&item_path, markdown.as_bytes())?;
        let evals_json = evals.to_json_string()?;
        workshop_common::files::write_atomic(
            &pack_dir.join(EVALUATIONS_FILE),
            evals_json.as_bytes(),
        )?;
        added += 1;
    }

    Ok(added)
}

struct TrackSpec {
    pack_track_toml: Option<String>,
    item_track: Option<String>,
}

/// Resolves the track for `chess-games/`: the same track as the first configured pack with a
/// `chess-mix`, or a "Chess" track kept apart (`continue = false`) if there is none.
fn resolve_track_spec(learning_config: &LearningConfig) -> TrackSpec {
    if let Ok(packs) = crate::packs::load(learning_config) {
        for pack in &packs {
            if let Some(mix) = pack.items.iter().find(|item| item.kind == Kind::ChessMix) {
                return match &mix.track {
                    TrackId::Pack(pack_track_id) => {
                        let def = pack.manifest.tracks.iter().find(|t| t.id == *pack_track_id);
                        let (name, summary, icon, kept_apart) = match def {
                            Some(t) => (
                                t.name.clone(),
                                t.summary.clone(),
                                serde_json::to_value(t.icon)
                                    .ok()
                                    .and_then(|v| v.as_str().map(str::to_owned))
                                    .unwrap_or_else(|| "puzzle".to_owned()),
                                !t.in_continue,
                            ),
                            None => (
                                "Chess".to_owned(),
                                Some("Positions from your own chess games".to_owned()),
                                "puzzle".to_owned(),
                                false,
                            ),
                        };
                        let id = pack_track_id.as_str();
                        let summary_line = summary
                            .map(|s| format!("\nsummary = {s:?}"))
                            .unwrap_or_default();
                        let continue_line = if kept_apart { "\ncontinue = false" } else { "" };
                        let toml = format!(
                            "track = {id:?}\n\n[[tracks]]\nid = {id:?}\nname = {name:?}{summary_line}\nicon = {icon:?}{continue_line}\n"
                        );
                        TrackSpec {
                            pack_track_toml: Some(toml),
                            item_track: None,
                        }
                    }
                    built_in => TrackSpec {
                        pack_track_toml: None,
                        item_track: Some(built_in.to_string()),
                    },
                };
            }
        }
    }
    TrackSpec {
        pack_track_toml: Some(
            "track = \"chess\"\n\n[[tracks]]\nid = \"chess\"\nname = \"Chess\"\nsummary = \"Positions from your own chess games\"\nicon = \"puzzle\"\ncontinue = false\n"
                .to_owned(),
        ),
        item_track: None,
    }
}

fn ensure_pack_manifest(pack_dir: &Path, track_spec: &TrackSpec) -> Result<()> {
    std::fs::create_dir_all(pack_dir.join("items"))?;
    let mut manifest = format!(
        "id = \"{CHESS_GAMES_PACK_ID}\"\nname = \"Your games\"\ndescription = \"Positions from your own chess games.\"\n"
    );
    if let Some(track_toml) = &track_spec.pack_track_toml {
        // Put top-level `track = ...` before tables (`[[skills]]` / `[[tracks]]`).
        if let Some((top, rest)) = track_toml.split_once("\n\n") {
            manifest.push_str(top);
            manifest.push_str("\n\n[[skills]]\nid = \"chess.games\"\nname = \"Your games\"\n\n");
            manifest.push_str(rest);
        } else {
            manifest.push_str(track_toml);
            manifest.push_str("\n[[skills]]\nid = \"chess.games\"\nname = \"Your games\"\n");
        }
    } else {
        manifest.push_str("\n[[skills]]\nid = \"chess.games\"\nname = \"Your games\"\n");
    }
    workshop_common::files::write_atomic(&pack_dir.join("pack.toml"), manifest.as_bytes())
}

#[allow(clippy::too_many_arguments)]
fn render_moment_item(
    item_id: &str,
    game: &PgnGame,
    learner_side: Color,
    ply: usize,
    setup_fen: &str,
    setup_san: &str,
    best_san: &str,
    played_san: &str,
    played_verdict: Verdict,
    best_score: Score,
    played_score: Score,
    punishing_san: &[String],
    best_line_san: &[String],
    item_track: Option<&str>,
) -> String {
    let move_num = ply / 2 + 1;
    let white = game
        .tags
        .get("White")
        .map(String::as_str)
        .unwrap_or("White");
    let black = game
        .tags
        .get("Black")
        .map(String::as_str)
        .unwrap_or("Black");
    let opponent = match learner_side {
        Color::White => black,
        Color::Black => white,
    };
    let date = game
        .tags
        .get("UTCDate")
        .or_else(|| game.tags.get("Date"))
        .map(|d| d.replace('.', "-"))
        .filter(|d| !d.contains('?'));
    let source = game
        .tags
        .get("Site")
        .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
        .cloned()
        .unwrap_or_else(|| match &date {
            Some(d) => format!("{white} vs {black}, {d}"),
            None => format!("{white} vs {black}"),
        });
    let title = format!("Move {move_num} vs {opponent}");
    let side_label = match learner_side {
        Color::White => "White",
        Color::Black => "Black",
    };
    let prompt_when = match &date {
        Some(d) => format!("against {opponent} ({d}, move {move_num})"),
        None => format!("against {opponent} (move {move_num})"),
    };
    let verdict_word = match played_verdict {
        Verdict::Blunder => "a blunder",
        Verdict::Mistake => "a mistake",
        _ => "inaccurate",
    };

    let played_clause = if punishing_san.is_empty() {
        format!("In the game you played `{played_san}` ({verdict_word}, {played_score}).")
    } else {
        format!(
            "In the game you played `{played_san}` ({verdict_word}, {played_score}), which allowed `{}`.",
            punishing_san.join(" ")
        )
    };
    let best_clause = if best_line_san.len() > 1 {
        format!(
            "The best move was `{best_san}` ({best_score}), continuing `{}`.",
            best_line_san.join(" ")
        )
    } else {
        format!("The best move was `{best_san}` ({best_score}).")
    };

    let mut fm = String::new();
    fm.push_str("+++\n");
    fm.push_str(&format!("id = {}\n", toml_str(item_id)));
    fm.push_str("kind = \"chess\"\n");
    fm.push_str(&format!("title = {}\n", toml_str(&title)));
    if let Some(track) = item_track {
        fm.push_str(&format!("track = {}\n", toml_str(track)));
    }
    fm.push_str("skills = [\"chess.games\"]\n");
    fm.push_str(&format!("source = {}\n", toml_str(&source)));
    fm.push_str(&format!("fen = {}\n", toml_str(setup_fen)));
    fm.push_str(&format!("setup = {}\n", toml_str(setup_san)));
    fm.push_str(&format!("moves = [{}]\n", toml_str(best_san)));
    fm.push_str("goal = \"sound\"\n");
    fm.push_str("+++\n");
    fm.push_str(&format!(
        "From your game {prompt_when}. {side_label} to move: find a sound move.\n\n## Explanation\n\n{played_clause} {best_clause}\n"
    ));
    fm
}

fn toml_str(s: &str) -> String {
    toml::Value::String(s.to_owned()).to_string()
}

fn is_standard_game(game: &PgnGame) -> bool {
    match game.tags.get("Variant") {
        None => true,
        Some(v) => v.eq_ignore_ascii_case("standard"),
    }
}

const MAX_LISTED_PLAYERS: usize = 5;

fn missing_player_message(player: &str, games: &[PgnGame]) -> String {
    let mut players: BTreeSet<String> = BTreeSet::new();
    for game in games {
        for tag in ["White", "Black"] {
            if let Some(name) = game.tags.get(tag) {
                let trimmed = name.trim();
                if !trimmed.is_empty() && trimmed != "?" {
                    players.insert(trimmed.to_owned());
                }
            }
        }
    }
    if players.is_empty() {
        return format!("no games in the PGN have player {player:?}");
    }
    let listed: Vec<String> = players.iter().take(MAX_LISTED_PLAYERS).cloned().collect();
    let extra = players.len().saturating_sub(listed.len());
    if extra > 0 {
        format!(
            "no games in the PGN have player {player:?} (players found: {}, and {extra} more)",
            listed.join(", ")
        )
    } else {
        format!(
            "no games in the PGN have player {player:?} (players found: {})",
            listed.join(", ")
        )
    }
}

fn learner_side_in(game: &PgnGame, player: &str) -> Option<Color> {
    if game
        .tags
        .get("White")
        .is_some_and(|w| w.trim().eq_ignore_ascii_case(player))
    {
        return Some(Color::White);
    }
    if game
        .tags
        .get("Black")
        .is_some_and(|b| b.trim().eq_ignore_ascii_case(player))
    {
        return Some(Color::Black);
    }
    None
}

/// Stable identifier for a game, used to avoid analysing or duplicating the same game twice.
fn game_key(game: &PgnGame) -> String {
    if let Some(site) = game
        .tags
        .get("Site")
        .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
    {
        return site.clone();
    }
    let mut parts = String::new();
    for tag in ["White", "Black", "Date", "UTCDate", "UTCTime", "Event"] {
        if let Some(val) = game.tags.get(tag) {
            parts.push_str(tag);
            parts.push('=');
            parts.push_str(val);
            parts.push(';');
        }
    }
    parts.push_str(&game.moves.join(" "));
    let digest = Sha256::digest(parts.as_bytes());
    format!("pgn:{}", hex_prefix(&digest, 12))
}

fn moment_item_id(game_id: &str, ply: usize) -> String {
    let digest = Sha256::digest(game_id.as_bytes());
    format!("game-{}-ply-{ply}", hex_prefix(&digest, 6))
}

fn hex_prefix(bytes: &[u8], count: usize) -> String {
    let mut out = String::with_capacity(count * 2);
    for b in bytes.iter().take(count) {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

/// Parses `UTCDate` (`YYYY.MM.DD`) and `UTCTime` (`HH:MM:SS`) into Unix milliseconds, if present.
fn game_timestamp_ms(game: &PgnGame) -> Option<i64> {
    let date = game.tags.get("UTCDate")?;
    let time = game.tags.get("UTCTime")?;
    let mut d = date.split('.');
    let year: i16 = d.next()?.parse().ok()?;
    let month: i8 = d.next()?.parse().ok()?;
    let day: i8 = d.next()?.parse().ok()?;
    let mut t = time.split(':');
    let hour: i8 = t.next()?.parse().ok()?;
    let min: i8 = t.next()?.parse().ok()?;
    let sec: i8 = t.next()?.parse().ok()?;
    let dt = jiff::civil::date(year, month, day).at(hour, min, sec, 0);
    let ts = jiff::tz::TimeZone::UTC.to_timestamp(dt).ok()?;
    Some(ts.as_millisecond())
}

fn load_or_new_evals(pack_dir: &Path, engine_name: &str) -> Evaluations {
    let path = pack_dir.join(EVALUATIONS_FILE);
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| Evaluations::from_json_str(&s).ok())
        .unwrap_or_else(|| Evaluations::new(engine_name, GAME_ANALYSIS_DEPTH))
}

fn read_meta(data_dir: &Path) -> GamesMeta {
    let path = data_dir.join(META_FILE);
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn write_meta(data_dir: &Path, meta: &GamesMeta) -> Result<()> {
    std::fs::create_dir_all(data_dir)?;
    workshop_common::files::write_atomic(
        &data_dir.join(META_FILE),
        serde_json::to_string_pretty(meta)?.as_bytes(),
    )
}

fn count_moments(data_dir: &Path) -> usize {
    let pack_dir = data_dir.join(CHESS_GAMES_DIR);
    if !pack_dir.join("pack.toml").is_file() {
        return 0;
    }
    Pack::load(&pack_dir).map_or(0, |p| p.items.len())
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;

    #[test]
    fn parses_lichess_utc_timestamp() {
        let mut tags = BTreeMap::new();
        tags.insert("UTCDate".to_owned(), "2026.12.20".to_owned());
        tags.insert("UTCTime".to_owned(), "14:30:00".to_owned());
        let game = PgnGame {
            tags,
            moves: Vec::new(),
            result: None,
        };
        let ts = game_timestamp_ms(&game).unwrap();
        assert_eq!(ts, 1_797_777_000_000);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn import_that_stops_part_way_leaves_older_games_to_fetch_again() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let engine = dir.path().join("dies-on-go.sh");
        std::fs::write(
            &engine,
            "#!/bin/sh\nwhile read -r line; do case \"$line\" in uci) echo uciok ;; isready) echo readyok ;; go*) exit 1 ;; esac; done\n",
        )
        .unwrap();
        std::fs::set_permissions(&engine, std::fs::Permissions::from_mode(0o755)).unwrap();
        // The newest comes first, as from Lichess, and is too short to need the engine.
        let pgn = r#"[Site "newer"]
[UTCDate "2026.12.20"]
[UTCTime "14:30:00"]
[White "Learner"]
[Black "Other"]

1. e4 e5 1-0

[Site "older"]
[UTCDate "2026.12.10"]
[UTCTime "14:30:00"]
[White "Learner"]
[Black "Other"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. d3 Bc5 5. h3 d6 0-1
"#;
        let result = run_analysis_job(
            dir.path(),
            Some(&engine),
            &crate::config::Config::parse("").unwrap().learning,
            parse_pgn(pgn).unwrap(),
            "Learner",
            Some("Learner"),
            &Arc::new(Mutex::new(GamesJobStatus::Idle)),
        )
        .await;
        assert!(result.is_err());
        let meta = read_meta(dir.path());
        assert_eq!(meta.seen_games.len(), 1);
        assert_eq!(meta.last_lichess_since, None);
    }

    #[test]
    fn validates_lichess_usernames() {
        assert!(validate_lichess_username("alice_99").is_ok());
        assert!(validate_lichess_username("bob-1").is_ok());
        assert!(validate_lichess_username("a").is_err());
        assert!(validate_lichess_username("alice/bob").is_err());
        assert!(validate_lichess_username("alice?max=100").is_err());
    }

    #[test]
    fn rejects_pgn_without_named_player_before_starting() {
        let dir = tempfile::tempdir().unwrap();
        let games = ChessGames::new(
            dir.path().to_path_buf(),
            Some(PathBuf::from("/nonexistent/stockfish")),
            crate::config::Config::parse("").unwrap().learning,
        );
        let pgn = r#"[White "Alice"]
[Black "Bob"]

1. e4 e5 1-0

[White "Carol"]
[Black "Dave"]

1. d4 d5 1-0

[White "Eve"]
[Black "Frank"]

1. c4 c5 1-0
"#;
        let err = games.start_pgn_import(pgn, "Mallory", None).unwrap_err();
        let msg = err.to_string();
        assert!(matches!(err, GamesError::BadRequest(_)), "{err:?}");
        assert!(msg.contains("Mallory"), "{msg}");
        assert!(msg.contains("Alice"), "{msg}");
        assert!(msg.contains("and 1 more"), "{msg}");
        let status = games.status(None);
        assert_eq!(status.games_seen, 0);
        assert_eq!(status.job, GamesJobStatus::Idle);
    }
}
