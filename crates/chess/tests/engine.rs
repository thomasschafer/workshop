use std::path::{Path, PathBuf};
use std::time::Duration;

use workshop_chess::{Engine, EngineError, Position, Score, Strength, Verdict, verdict};

#[cfg(unix)]
fn write_fake_uci(dir: &Path, name: &str, body: &str) -> PathBuf {
    use std::os::unix::fs::PermissionsExt;
    let path = dir.join(name);
    std::fs::write(&path, body).unwrap();
    let mut perms = std::fs::metadata(&path).unwrap().permissions();
    perms.set_mode(0o755);
    std::fs::set_permissions(&path, perms).unwrap();
    path
}

#[tokio::test]
async fn reports_missing_engine_with_install_hint() {
    let err = Engine::spawn(Some(Path::new("/nonexistent/stockfish-binary-xyz")))
        .await
        .err()
        .expect("missing engine should fail");
    let msg = err.to_string();
    assert!(matches!(err, EngineError::NotFound { .. }), "{msg}");
    assert!(msg.contains("Install Stockfish"), "{msg}");
    assert!(msg.contains("[chess]"), "{msg}");
}

#[cfg(unix)]
#[tokio::test]
async fn analyses_position_and_chooses_replies_with_fake_uci() {
    let dir = tempfile::tempdir().unwrap();
    let log_file = dir.path().join("uci.log");
    // Position: White king on a1, Black king on h8, White pawn on a2 -> legal moves:
    // a1a2? no, a2 has pawn. Legal moves: a1b1, a1b2, a2a3, a2a4.
    let script = format!(
        r#"#!/bin/sh
LOG="{}"
while IFS= read -r line; do
  printf '%s\n' "$line" >> "$LOG"
  case "$line" in
    uci)
      echo "id name FakeFish 1.0"
      echo "option name UCI_Elo type spin default 1320 min 1320 max 3190"
      echo "uciok"
      ;;
    isready)
      echo "readyok"
      ;;
    "go depth "*)
      echo "info string ignored score cp 999 pv a2a4"
      echo "info depth 1 multipv 1 score cp 100 pv a2a4 h8g8"
      echo "info depth 4 multipv 1 score cp 200 pv a2a4 h8g8 a4a5 g8f8 a5a6 f8e8"
      echo "info depth 4 multipv 2 score cp 185 pv a2a3 h8g8"
      echo "info depth 4 multipv 3 score cp 50 pv a1b1 h8g8 b1c1 g8f8 c1d1 f8e8"
      echo "info depth 4 multipv 4 score cp -200 pv a1b2 h8g8 b2c2 g8f8 c2d2 f8e8"
      echo "bestmove a2a4"
      ;;
    "go movetime "*)
      echo "bestmove a2a3"
      ;;
    quit)
      exit 0
      ;;
  esac
done
"#,
        log_file.display()
    );
    let bin = write_fake_uci(dir.path(), "fake-uci.sh", &script);

    let mut engine = Engine::spawn(Some(&bin)).await.unwrap();
    assert_eq!(engine.name(), "FakeFish 1.0");

    let pos = Position::from_fen("7k/8/8/8/8/8/P7/K7 w - - 0 1").unwrap();
    let eval = engine.analyse(&pos, 4).await.unwrap();
    assert_eq!(eval.len(), 4);
    assert_eq!(eval["a2a4"].score, Score::Cp(200));
    assert!(eval["a2a4"].line.is_empty(), "Best move has no refutation");
    assert_eq!(eval["a2a3"].score, Score::Cp(185));
    assert!(eval["a2a3"].line.is_empty(), "Good move has no refutation");
    assert_eq!(eval["a1b1"].score, Score::Cp(50));
    // Refutation capped to 4 plies and validated legal.
    assert_eq!(eval["a1b1"].line, vec!["h8g8", "b1c1", "g8f8", "c1d1"]);
    assert_eq!(eval["a1b2"].score, Score::Cp(-200));
    assert_eq!(eval["a1b2"].line, vec!["h8g8", "b2c2", "g8f8", "c2d2"]);

    // Full strength reply.
    let full = engine.choose_reply(&pos, Strength::Full).await.unwrap();
    assert_eq!(full.uci(), "a2a3");

    // Elo within UCI_Elo range.
    let mid = engine
        .choose_reply(&pos, Strength::elo(1600).unwrap())
        .await
        .unwrap();
    assert_eq!(mid.uci(), "a2a3");

    // Elo below engine's UCI_Elo min (uses floor + shallow depth).
    let low = engine
        .choose_reply(&pos, Strength::elo(800).unwrap())
        .await
        .unwrap();
    assert_eq!(low.uci(), "a2a4");
    let min = engine
        .choose_reply(&pos, Strength::elo(600).unwrap())
        .await
        .unwrap();
    assert_eq!(min.uci(), "a2a4");

    engine.quit().await;

    let logged = std::fs::read_to_string(&log_file).unwrap();
    assert!(
        logged.contains("setoption name MultiPV value 4"),
        "{logged}"
    );
    assert!(
        logged.contains("setoption name UCI_Elo value 1600"),
        "{logged}"
    );
    assert!(
        logged.contains("setoption name UCI_Elo value 1320"),
        "{logged}"
    );
    assert!(logged.contains("go depth 2"), "{logged}");
    assert!(logged.contains("go depth 1"), "{logged}");
}

#[cfg(unix)]
#[tokio::test]
async fn times_out_when_engine_hangs_and_kills_on_drop() {
    let dir = tempfile::tempdir().unwrap();
    let script = r#"#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "uciok" ;;
    isready) echo "readyok" ;;
    go*) sleep 30 ;;
  esac
done
"#;
    let bin = write_fake_uci(dir.path(), "hang-uci.sh", script);
    let mut engine = Engine::spawn_with_timeouts(
        Some(&bin),
        Duration::from_secs(2),
        Duration::from_millis(150),
    )
    .await
    .unwrap();
    let pos = Position::from_fen("7k/8/8/8/8/8/P7/K7 w - - 0 1").unwrap();
    let err = engine.analyse(&pos, 4).await.unwrap_err();
    assert!(matches!(err, EngineError::Timeout { .. }), "{err}");
    drop(engine);
}

#[tokio::test]
#[ignore = "requires a real Stockfish binary"]
async fn analyses_mate_in_one_with_real_stockfish() {
    let configured = std::env::var_os("STOCKFISH_BIN")
        .map(PathBuf::from)
        .or_else(|| {
            let nix = PathBuf::from(
                "/nix/store/8qpbcpp2r97b3a8nil50xpdla1i0sip5-stockfish-19/bin/stockfish",
            );
            nix.is_file().then_some(nix)
        });
    let mut engine = Engine::spawn(configured.as_deref()).await.unwrap();
    assert!(
        engine.name().to_lowercase().contains("stockfish"),
        "{}",
        engine.name()
    );

    // Back-rank mate in 1: Re8#.
    let pos = Position::from_fen("6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 1").unwrap();
    let eval = engine.analyse(&pos, 10).await.unwrap();
    assert_eq!(eval.len(), pos.legal_moves().len());
    assert_eq!(eval["e1e8"].score, Score::Mate(1));
    assert!(eval["e1e8"].line.is_empty());

    let best = eval.values().map(|m| m.score).max().unwrap();
    assert_eq!(verdict(best, eval["e1e8"].score), Verdict::Best);
    // Non-mating moves are not Best.
    assert_ne!(verdict(best, eval["e1a1"].score), Verdict::Best);

    let reply = engine.choose_reply(&pos, Strength::Full).await.unwrap();
    assert_eq!(reply.uci(), "e1e8");
    engine.quit().await;
}
