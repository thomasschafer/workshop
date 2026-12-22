//! Stateless playing against a UCI chess engine, with a single engine process per server kept
//! behind a lock, started on first use, restarted if it dies, and stopped after 5 idle minutes.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;
use workshop_chess::{
    Color, Engine, EngineError, GameState, Move, MoveJudgement, Position, Strength, find_engine,
    game_state,
};

/// Search depth for judging the learner's move during play against the engine.
const PLAY_JUDGE_DEPTH: u8 = 14;

/// How long an idle play engine stays running before being stopped cleanly.
pub const PLAY_ENGINE_IDLE_TIMEOUT: Duration = Duration::from_secs(5 * 60);

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MoveRequest {
    pub fen: String,
    #[serde(default)]
    pub moves: Vec<String>,
    pub side: Color,
    pub strength: Strength,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ReplyMove {
    pub uci: String,
    pub san: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct MoveResponse {
    pub reply: Option<ReplyMove>,
    pub judgement: Option<MoveJudgement>,
    pub fen: String,
    pub state: GameState,
}

#[derive(Debug, thiserror::Error)]
pub enum PlayError {
    #[error("{0}")]
    BadRequest(String),
    #[error("{0}")]
    NoEngine(String),
    #[error("chess engine failed: {0}")]
    Engine(#[from] EngineError),
}

struct EngineSlot {
    engine: Option<Engine>,
    last_used: Instant,
    generation: u64,
    idle_task: Option<tokio::task::JoinHandle<()>>,
}

impl Drop for EngineSlot {
    fn drop(&mut self) {
        if let Some(task) = self.idle_task.take() {
            task.abort();
        }
    }
}

/// Manages a single UCI engine process for `POST /api/chess/move`.
pub struct PlayEngine {
    configured: Option<PathBuf>,
    idle_timeout: Duration,
    inner: Arc<Mutex<EngineSlot>>,
}

impl PlayEngine {
    pub fn new(configured: Option<PathBuf>) -> Self {
        Self::with_idle_timeout(configured, PLAY_ENGINE_IDLE_TIMEOUT)
    }

    pub fn with_idle_timeout(configured: Option<PathBuf>, idle_timeout: Duration) -> Self {
        Self {
            configured,
            idle_timeout,
            inner: Arc::new(Mutex::new(EngineSlot {
                engine: None,
                last_used: Instant::now(),
                generation: 0,
                idle_task: None,
            })),
        }
    }

    /// Whether a chess engine binary is configured or on `PATH`.
    pub fn available(&self) -> bool {
        find_engine(self.configured.as_deref()).is_some()
    }

    /// Whether the engine process is currently alive (for tests).
    #[cfg(test)]
    pub async fn is_running(&self) -> bool {
        self.inner.lock().await.engine.is_some()
    }

    /// Validates `req` statelessly, judges the learner's last move (if any), and asks the engine
    /// for a reply at `req.strength` unless the game is over.
    pub async fn play_move(&self, req: &MoveRequest) -> Result<MoveResponse, PlayError> {
        let start = Position::from_fen(&req.fen)
            .map_err(|err| PlayError::BadRequest(format!("invalid FEN: {err}")))?;
        let mut pos = start;
        let mut key_counts: BTreeMap<String, usize> = BTreeMap::new();
        *key_counts.entry(pos.key()).or_default() += 1;

        let mut last_played: Option<(Position, Move)> = None;
        for (i, uci) in req.moves.iter().enumerate() {
            let mv = pos
                .parse_uci(uci)
                .map_err(|err| PlayError::BadRequest(format!("in moves[{}]: {err}", i + 1)))?;
            let next = pos
                .play(mv)
                .map_err(|err| PlayError::BadRequest(format!("in moves[{}]: {err}", i + 1)))?;
            last_played = Some((pos, mv));
            pos = next;
            *key_counts.entry(pos.key()).or_default() += 1;
        }

        let to_judge = match &last_played {
            Some((prev, mv)) if prev.side_to_move() == req.side => Some((prev.clone(), *mv)),
            None if pos.side_to_move() != req.side => None,
            _ => {
                return Err(PlayError::BadRequest(
                    "it is the learner's turn to move".to_owned(),
                ));
            }
        };

        let state_before_reply = game_state(&pos, &key_counts);
        let need_reply = state_before_reply == GameState::Ongoing;

        if to_judge.is_none() && !need_reply {
            return Ok(MoveResponse {
                reply: None,
                judgement: None,
                fen: pos.fen(),
                state: state_before_reply,
            });
        }

        let (judgement, reply_move) = self
            .run_engine_turn(to_judge.as_ref(), need_reply.then_some(&pos), req.strength)
            .await?;

        let (reply, final_pos, final_state) = match reply_move {
            Some(mv) => {
                let san = pos.san(mv).map_err(|err| {
                    PlayError::Engine(EngineError::Protocol(format!(
                        "cannot format engine reply `{}`: {err}",
                        mv.uci()
                    )))
                })?;
                let uci = mv.uci();
                let next = pos.play(mv).map_err(|err| {
                    PlayError::Engine(EngineError::Protocol(format!(
                        "engine played illegal reply `{uci}`: {err}"
                    )))
                })?;
                *key_counts.entry(next.key()).or_default() += 1;
                let state = game_state(&next, &key_counts);
                (Some(ReplyMove { uci, san }), next, state)
            }
            None => (None, pos, state_before_reply),
        };

        Ok(MoveResponse {
            reply,
            judgement,
            fen: final_pos.fen(),
            state: final_state,
        })
    }

    async fn run_engine_turn(
        &self,
        to_judge: Option<&(Position, Move)>,
        reply_pos: Option<&Position>,
        strength: Strength,
    ) -> Result<(Option<MoveJudgement>, Option<Move>), PlayError> {
        let mut slot = self.inner.lock().await;
        if let Some(task) = slot.idle_task.take() {
            task.abort();
        }

        // Take the engine out of the slot while it is in use so a cancelled or dropped request
        // drops (and kills) the mid-search process instead of leaving stale `bestmove` output for
        // the next request.
        let mut attempt = 0u8;
        let outcome = loop {
            attempt += 1;
            let mut engine = match slot.engine.take() {
                Some(engine) => engine,
                None => match Engine::spawn(self.configured.as_deref()).await {
                    Ok(engine) => engine,
                    Err(EngineError::NotFound { detail }) => {
                        return Err(PlayError::NoEngine(
                            EngineError::NotFound { detail }.to_string(),
                        ));
                    }
                    Err(err) => return Err(PlayError::Engine(err)),
                },
            };

            let step: Result<(Option<MoveJudgement>, Option<Move>), EngineError> = async {
                let judgement = match to_judge {
                    Some((prev, mv)) => Some(engine.judge_move(prev, *mv, PLAY_JUDGE_DEPTH).await?),
                    None => None,
                };
                let reply = match reply_pos {
                    Some(pos) => Some(engine.choose_reply(pos, strength).await?),
                    None => None,
                };
                Ok((judgement, reply))
            }
            .await;

            match step {
                Ok(res) => {
                    slot.engine = Some(engine);
                    break Ok(res);
                }
                Err(err)
                    if attempt == 1
                        && matches!(
                            err,
                            EngineError::Io(_)
                                | EngineError::UnexpectedEof { .. }
                                | EngineError::Timeout { .. }
                        ) =>
                {
                    tracing::warn!("chess play engine failed ({err}); restarting once");
                    drop(engine);
                }
                Err(err) => {
                    drop(engine);
                    break Err(PlayError::Engine(err));
                }
            }
        };

        if slot.engine.is_some() {
            slot.last_used = Instant::now();
            slot.generation = slot.generation.wrapping_add(1);
            let generation = slot.generation;
            let timeout = self.idle_timeout;
            let inner = Arc::clone(&self.inner);
            slot.idle_task = Some(tokio::spawn(async move {
                tokio::time::sleep(timeout).await;
                let mut guard = inner.lock().await;
                if guard.generation == generation && guard.last_used.elapsed() >= timeout {
                    if let Some(engine) = guard.engine.take() {
                        engine.quit().await;
                    }
                    guard.idle_task = None;
                }
            }));
        }

        outcome
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use workshop_chess::GameOverReason;

    #[cfg(unix)]
    fn write_fake_engine(dir: &std::path::Path, name: &str, script: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let path = dir.join(name);
        std::fs::write(&path, script).unwrap();
        let mut perms = std::fs::metadata(&path).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&path, perms).unwrap();
        path
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn starts_lazily_restarts_after_crash_and_stops_when_idle() {
        let dir = tempfile::tempdir().unwrap();
        let marker = dir.path().join("crashed-once");
        // Exits immediately on the very first `go` (simulating a crash), then behaves normally
        // when restarted.
        let script = format!(
            r#"#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "id name FakeFish"; echo "uciok" ;;
    isready) echo "readyok" ;;
    go*)
      if [ ! -f "{marker}" ]; then
        touch "{marker}"
        exit 1
      fi
      echo "info depth 14 score cp 30 pv e2e4 e7e5"
      echo "bestmove e7e5"
      ;;
    quit) exit 0 ;;
  esac
done
"#,
            marker = marker.display()
        );
        let engine_path = write_fake_engine(dir.path(), "crashy.sh", &script);
        let play = PlayEngine::with_idle_timeout(Some(engine_path), Duration::from_millis(80));
        assert!(play.available());
        assert!(!play.is_running().await);

        let resp = play
            .play_move(&MoveRequest {
                fen: Position::initial().fen(),
                moves: vec!["e2e4".to_owned()],
                side: Color::White,
                strength: Strength::Elo(1200),
            })
            .await
            .unwrap();
        assert!(play.is_running().await);
        assert_eq!(resp.reply.as_ref().unwrap().san, "e5");
        assert_eq!(resp.judgement.as_ref().unwrap().best_san, "e4");
        assert_eq!(resp.state, GameState::Ongoing);

        tokio::time::sleep(Duration::from_millis(150)).await;
        assert!(!play.is_running().await);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn handles_engine_first_turn_checkmate_and_draw_states() {
        let dir = tempfile::tempdir().unwrap();
        let script = r#"#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "id name FakeFish"; echo "uciok" ;;
    isready) echo "readyok" ;;
    *"position fen 6k1/5ppp/8/8/8/8/5PPP/4R1K1 w"*)
      pos=mate
      ;;
    *"position fen "*" b "*)
      pos=black
      ;;
    *"position fen "*)
      pos=start
      ;;
    go*)
      if [ "$pos" = "mate" ]; then
        echo "info depth 14 score mate 1 pv e1e8"
        echo "bestmove e1e8"
      elif [ "$pos" = "black" ]; then
        echo "info depth 14 score cp 0 pv f6g8"
        echo "bestmove f6g8"
      else
        echo "info depth 14 score cp 20 pv e2e4"
        echo "bestmove e2e4"
      fi
      ;;
    quit) exit 0 ;;
  esac
done
"#;
        let engine_path = write_fake_engine(dir.path(), "play.sh", script);
        let play = PlayEngine::new(Some(engine_path));

        // Engine moves first when side is Black at starting position.
        let engine_first = play
            .play_move(&MoveRequest {
                fen: Position::initial().fen(),
                moves: Vec::new(),
                side: Color::Black,
                strength: Strength::Full,
            })
            .await
            .unwrap();
        assert!(engine_first.judgement.is_none());
        assert_eq!(engine_first.reply.as_ref().unwrap().san, "e4");
        assert_eq!(engine_first.state, GameState::Ongoing);

        // Learner delivers checkmate: judged, no engine reply, state is checkmate with winner White.
        let mate_resp = play
            .play_move(&MoveRequest {
                fen: "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1".to_owned(),
                moves: vec!["e1e8".to_owned()],
                side: Color::White,
                strength: Strength::Full,
            })
            .await
            .unwrap();
        assert!(mate_resp.reply.is_none());
        assert_eq!(mate_resp.judgement.as_ref().unwrap().best_san, "Re8#");
        assert_eq!(
            mate_resp.state,
            GameState::Over {
                winner: Some(Color::White),
                reason: GameOverReason::Checkmate,
            }
        );

        // Threefold repetition after learner's move: no reply, draw by repetition.
        let rep_resp = play
            .play_move(&MoveRequest {
                fen: Position::initial().fen(),
                moves: vec![
                    "g1f3".to_owned(),
                    "g8f6".to_owned(),
                    "f3g1".to_owned(),
                    "f6g8".to_owned(),
                    "g1f3".to_owned(),
                    "g8f6".to_owned(),
                    "f3g1".to_owned(),
                    "f6g8".to_owned(),
                ],
                side: Color::Black,
                strength: Strength::Full,
            })
            .await
            .unwrap();
        assert!(rep_resp.reply.is_none());
        assert_eq!(
            rep_resp.state,
            GameState::Over {
                winner: None,
                reason: GameOverReason::Repetition,
            }
        );
    }

    #[tokio::test]
    async fn reports_missing_engine_with_install_hint() {
        let play = PlayEngine::new(Some(PathBuf::from("/nonexistent/stockfish-binary")));
        assert!(!play.available());
        let err = play
            .play_move(&MoveRequest {
                fen: Position::initial().fen(),
                moves: Vec::new(),
                side: Color::Black,
                strength: Strength::Full,
            })
            .await
            .unwrap_err();
        let msg = err.to_string();
        assert!(msg.contains("Stockfish"), "{msg}");
        assert!(msg.contains("install"), "{msg}");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn dropped_request_kills_engine_instead_of_leaking_bestmove() {
        let dir = tempfile::tempdir().unwrap();
        let starts = dir.path().join("starts.log");
        let searching = dir.path().join("searching");
        // On a search for the slow position (after `1. e4`), touch `searching` and pause so the
        // caller can drop the request mid-search; if the process survived it would emit a stale
        // `bestmove a7a6`. On the fast position (after `1. d4`), reply immediately with `d7d5`.
        let script = format!(
            r#"#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci)
      echo start >> "{starts}"
      echo "id name FakeFish"
      echo "uciok"
      ;;
    isready) echo "readyok" ;;
    *"position fen rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b"*)
      pos=after_e4
      ;;
    *"position fen rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b"*)
      pos=after_d4
      ;;
    *"position fen "*)
      pos=start
      ;;
    go*)
      if [ "$pos" = "after_e4" ]; then
        touch "{searching}"
        sleep 5
        echo "info depth 14 score cp 0 pv a7a6"
        echo "bestmove a7a6"
      elif [ "$pos" = "after_d4" ]; then
        echo "info depth 14 score cp 0 pv d7d5"
        echo "bestmove d7d5"
      else
        echo "info depth 14 score cp 20 pv d2d4"
        echo "bestmove d2d4"
      fi
      ;;
    quit) exit 0 ;;
  esac
done
"#,
            starts = starts.display(),
            searching = searching.display(),
        );
        let engine_path = write_fake_engine(dir.path(), "slow-cancel.sh", &script);
        let play = Arc::new(PlayEngine::new(Some(engine_path)));

        let play_clone = Arc::clone(&play);
        let handle = tokio::spawn(async move {
            play_clone
                .play_move(&MoveRequest {
                    fen: Position::initial().fen(),
                    moves: vec!["e2e4".to_owned()],
                    side: Color::White,
                    strength: Strength::Full,
                })
                .await
        });

        // Wait until the engine is genuinely mid-search on the reply for `e2e4`.
        for _ in 0..200 {
            if searching.exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert!(searching.exists(), "engine never reached slow search");

        // Drop the in-flight request.
        handle.abort();
        let _ = handle.await;

        assert!(
            !play.is_running().await,
            "dropped request must not leave a mid-search engine in the slot"
        );

        // Next request must start a fresh engine and receive `d7d5`, never the dropped `a7a6`.
        let resp = play
            .play_move(&MoveRequest {
                fen: Position::initial().fen(),
                moves: vec!["d2d4".to_owned()],
                side: Color::White,
                strength: Strength::Full,
            })
            .await
            .unwrap();
        assert_eq!(resp.reply.as_ref().unwrap().uci, "d7d5");
        let start_count = std::fs::read_to_string(&starts).unwrap().lines().count();
        assert_eq!(start_count, 2, "expected a fresh engine after dropped turn");
    }
}
