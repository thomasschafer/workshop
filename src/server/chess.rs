//! HTTP endpoints for playing against the chess engine and importing the learner's own games.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use serde::Deserialize;

use super::error::{ApiError, ApiResult, bad_request};
use super::state::Shared;
use crate::chess_games::{GamesError, GamesStatus};
use crate::chess_play::{MoveRequest, MoveResponse, PlayError};

pub(super) async fn play_move(
    State(app): State<Shared>,
    Json(body): Json<MoveRequest>,
) -> ApiResult<MoveResponse> {
    app.chess_engine
        .play_move(&body)
        .await
        .map(Json)
        .map_err(|err| match err {
            PlayError::BadRequest(msg) => bad_request(msg),
            PlayError::NoEngine(msg) => ApiError(
                StatusCode::SERVICE_UNAVAILABLE,
                serde_json::json!({ "error": msg }),
            ),
            PlayError::Engine(err) => ApiError::from(anyhow::Error::from(err)),
        })
}

pub(super) async fn games_status(State(app): State<Shared>) -> ApiResult<GamesStatus> {
    let username = app.settings().lichess_username;
    Ok(Json(app.chess_games.status(username)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ImportGamesBody {
    pgn: String,
    player: String,
}

pub(super) async fn import_games(
    State(app): State<Shared>,
    Json(body): Json<ImportGamesBody>,
) -> ApiResult<GamesStatus> {
    let username = app.settings().lichess_username;
    app.chess_games
        .start_pgn_import(&body.pgn, &body.player, username)
        .map(Json)
        .map_err(games_error)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct LichessImportBody {
    username: String,
}

pub(super) async fn import_lichess(
    State(app): State<Shared>,
    Json(body): Json<LichessImportBody>,
) -> ApiResult<GamesStatus> {
    let trimmed = body.username.trim().to_owned();
    let status = app
        .chess_games
        .start_lichess_import(&trimmed)
        .await
        .map_err(games_error)?;
    app.update_settings(|s| {
        s.lichess_username = Some(trimmed);
    })?;
    Ok(Json(status))
}

fn games_error(err: GamesError) -> ApiError {
    match err {
        GamesError::BadRequest(msg) => bad_request(msg),
        GamesError::Conflict(msg) => {
            ApiError(StatusCode::CONFLICT, serde_json::json!({ "error": msg }))
        }
        GamesError::NoEngine(msg) => ApiError(
            StatusCode::SERVICE_UNAVAILABLE,
            serde_json::json!({ "error": msg }),
        ),
        GamesError::Upstream(msg) => {
            ApiError(StatusCode::BAD_GATEWAY, serde_json::json!({ "error": msg }))
        }
        GamesError::Other(err) => ApiError::from(err),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use axum::Router;
    use axum::body::Body;
    use axum::extract::{Query, Request};
    use axum::http::{HeaderMap, StatusCode, header};
    use axum::routing::get;

    use crate::server::router;
    use crate::server::testing::{send, test_app, test_app_in, test_state_in};

    async fn json(response: axum::response::Response) -> serde_json::Value {
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        serde_json::from_slice(&body).unwrap()
    }

    #[tokio::test]
    async fn chess_move_requires_token_and_reports_missing_engine() {
        let dir = tempfile::tempdir().unwrap();
        let router = test_app_in(
            dir.path(),
            "[chess]\nengine = \"/nonexistent/stockfish-binary\"\n",
        );

        let body = serde_json::json!({
            "fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
            "moves": [],
            "side": "black",
            "strength": 1200,
        });

        // Guarded by token.
        let unauth = Request::post("/api/chess/move")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        assert_eq!(
            send(&router, unauth).await.status(),
            StatusCode::UNAUTHORIZED
        );

        // Bootstrap reports engine availability.
        let boot = Request::get("/api/bootstrap")
            .header(header::COOKIE, "workshop_token=secret")
            .body(Body::empty())
            .unwrap();
        let boot_json = json(send(&router, boot).await).await;
        assert_eq!(boot_json["has_chess_engine"], false);

        // Missing engine returns 503 with install hint.
        let req = Request::post("/api/chess/move")
            .header(header::COOKIE, "workshop_token=secret")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        let resp = send(&router, req).await;
        assert_eq!(resp.status(), StatusCode::SERVICE_UNAVAILABLE);
        let err = json(resp).await;
        assert!(
            err["error"].as_str().unwrap().contains("Stockfish"),
            "{err}"
        );

        // Invalid FEN returns 400.
        let bad = serde_json::json!({
            "fen": "not a fen",
            "moves": [],
            "side": "white",
            "strength": "full",
        });
        let req = Request::post("/api/chess/move")
            .header(header::COOKIE, "workshop_token=secret")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(bad.to_string()))
            .unwrap();
        assert_eq!(send(&router, req).await.status(), StatusCode::BAD_REQUEST);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn chess_move_plays_against_fake_engine_and_bootstrap_reports_available() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let script = dir.path().join("fake-sf.sh");
        std::fs::write(
            &script,
            r#"#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "id name FakeFish"; echo "uciok" ;;
    isready) echo "readyok" ;;
    go*)
      echo "info depth 14 score cp 25 pv e2e4 e7e5"
      echo "bestmove e7e5"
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

        let router = test_app_in(
            dir.path(),
            &format!("[chess]\nengine = {:?}\n", script.display().to_string()),
        );
        let boot = Request::get("/api/bootstrap")
            .header(header::COOKIE, "workshop_token=secret")
            .body(Body::empty())
            .unwrap();
        let boot_json = json(send(&router, boot).await).await;
        assert_eq!(boot_json["has_chess_engine"], true);

        let body = serde_json::json!({
            "fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
            "moves": ["e2e4"],
            "side": "white",
            "strength": 1400,
        });
        let req = Request::post("/api/chess/move")
            .header(header::COOKIE, "workshop_token=secret")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        let resp = send(&router, req).await;
        assert_eq!(resp.status(), StatusCode::OK);
        let data = json(resp).await;
        assert_eq!(data["reply"]["uci"], "e7e5");
        assert_eq!(data["reply"]["san"], "e5");
        assert_eq!(data["judgement"]["verdict"], "best");
        assert_eq!(data["state"]["status"], "ongoing");

        let _ = test_app().await;
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn imports_pgn_and_lichess_games_generates_valid_pack_and_deduplicates() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let target_fen = "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5";
        let target_pos = workshop_chess::Position::from_fen(target_fen).unwrap();
        let target_moves_py: Vec<String> = target_pos
            .legal_moves()
            .into_iter()
            .map(|m| format!("{:?}", m.uci()))
            .collect();
        let target_moves_list = target_moves_py.join(", ");

        let engine = dir.path().join("fake-game-engine.py");
        std::fs::write(
            &engine,
            format!(
                r#"#!/usr/bin/env python3
import sys

pos_fen = ""
multipv = 1

TARGET_KEY = "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq -"
TARGET_MOVES = [{target_moves_list}]

for raw in sys.stdin:
    line = raw.strip()
    if line == "uci":
        print("id name FakeFish", flush=True)
        print("uciok", flush=True)
    elif line == "isready":
        print("readyok", flush=True)
    elif line.startswith("setoption name MultiPV value "):
        multipv = int(line.split()[-1])
    elif line.startswith("position fen "):
        pos_fen = line[len("position fen "):]
    elif line.startswith("go "):
        parts = line.split()
        searchmove = None
        if "searchmoves" in parts:
            searchmove = parts[parts.index("searchmoves") + 1]
        key = " ".join(pos_fen.split()[:4])
        if multipv > 1:
            for idx, mv in enumerate(TARGET_MOVES, 1):
                if mv == "b1c3":
                    print(f"info depth 14 multipv {{idx}} score cp 30 pv b1c3 d7d6", flush=True)
                elif mv == "h2h3":
                    print(f"info depth 14 multipv {{idx}} score cp -400 pv h2h3 d7d6 b1c3", flush=True)
                else:
                    print(f"info depth 14 multipv {{idx}} score cp -200 pv {{mv}} d7d6", flush=True)
            print("bestmove b1c3", flush=True)
        elif key == TARGET_KEY:
            if searchmove == "h2h3":
                print("info depth 14 score cp -400 pv h2h3 d7d6 b1c3", flush=True)
                print("bestmove h2h3", flush=True)
            elif searchmove:
                print(f"info depth 14 score cp 20 pv {{searchmove}}", flush=True)
                print(f"bestmove {{searchmove}}", flush=True)
            else:
                print("info depth 14 score cp 30 pv b1c3 d7d6", flush=True)
                print("bestmove b1c3", flush=True)
        else:
            if searchmove:
                print(f"info depth 14 score cp 0 pv {{searchmove}}", flush=True)
                print(f"bestmove {{searchmove}}", flush=True)
            else:
                print("info depth 14 score cp 0 pv b1c3", flush=True)
                print("bestmove b1c3", flush=True)
    elif line == "quit":
        break
"#
            ),
        )
        .unwrap();
        let mut perms = std::fs::metadata(&engine).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&engine, perms).unwrap();

        let sample_pgn = r#"[Event "Rated Rapid game"]
[Site "https://lichess.org/AbCdEfGh"]
[UTCDate "2026.12.20"]
[UTCTime "14:30:00"]
[White "LearnerOne"]
[Black "OpponentTwo"]
[Result "0-1"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. d3 Bc5 5. h3 d6 6. Nc3 O-O 0-1
"#;

        // Stand-in local Lichess HTTP server (never hits the network).
        let seen_requests: Arc<Mutex<Vec<(String, String)>>> = Arc::new(Mutex::new(Vec::new()));
        let seen_clone = Arc::clone(&seen_requests);
        let pgn_body = sample_pgn.to_owned();
        let lichess_app = Router::new().route(
            "/api/games/user/{username}",
            get(
                move |headers: HeaderMap,
                      Query(params): Query<std::collections::BTreeMap<String, String>>| {
                    let ua = headers
                        .get(header::USER_AGENT)
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or("")
                        .to_owned();
                    let query_summary = params
                        .iter()
                        .map(|(k, v)| format!("{k}={v}"))
                        .collect::<Vec<_>>()
                        .join("&");
                    seen_clone.lock().unwrap().push((ua, query_summary));
                    let body = pgn_body.clone();
                    async move { (StatusCode::OK, body) }
                },
            ),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server_task = tokio::spawn(async move {
            axum::serve(listener, lichess_app).await.unwrap();
        });

        let state = test_state_in(
            dir.path(),
            &format!("[chess]\nengine = {:?}\n", engine.display().to_string()),
        );
        let mut state_arc = Arc::try_unwrap(state).ok().unwrap();
        state_arc.chess_games = crate::chess_games::ChessGames::with_lichess_base_url(
            state_arc.paths.data_dir.clone(),
            state_arc.config.chess.engine.clone(),
            state_arc.config.learning.clone(),
            format!("http://{addr}"),
        );
        let app = router(Arc::new(state_arc));

        // 1. Import from stand-in Lichess server.
        let req = Request::post("/api/chess/games/lichess")
            .header(header::COOKIE, "workshop_token=secret")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::json!({ "username": "LearnerOne" }).to_string(),
            ))
            .unwrap();
        let resp = send(&app, req).await;
        assert_eq!(resp.status(), StatusCode::OK);

        // Wait for background job to finish.
        let status = loop {
            let get_req = Request::get("/api/chess/games")
                .header(header::COOKIE, "workshop_token=secret")
                .body(Body::empty())
                .unwrap();
            let s = json(send(&app, get_req).await).await;
            if s["job"]["status"] != "running" {
                break s;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        };
        assert_eq!(status["job"]["status"], "done", "{status}");
        assert_eq!(status["username"], "LearnerOne");
        assert_eq!(status["games_seen"], 1);
        assert_eq!(status["moments"], 1);

        // Verify generic User-Agent and query parameters.
        {
            let reqs = seen_requests.lock().unwrap();
            assert_eq!(reqs.len(), 1);
            assert_eq!(reqs[0].0, "Workshop");
            assert!(reqs[0].1.contains("max=20"), "{}", reqs[0].1);
            assert!(!reqs[0].1.contains("since="), "{}", reqs[0].1);
        }

        // Verify generated pack passes `Pack::check` cleanly.
        let generated_dir = dir.path().join("data").join("chess-games");
        let generated_pack = workshop_pack::Pack::load(&generated_dir).unwrap();
        assert_eq!(generated_pack.items.len(), 1);
        let runtime = workshop_coding::Runtime {
            scratch: dir.path().join("scratch"),
            environments: Default::default(),
            build_timeout: std::time::Duration::from_secs(10),
            run_timeout: std::time::Duration::from_secs(10),
            sandbox: workshop_coding::Sandbox::Unconfined,
            tools: Default::default(),
        };
        let checker = workshop_coding::Checker {
            runtime,
            unconfined: workshop_coding::Unconfined::Run,
        };
        let report = generated_pack.check(&checker).await;
        assert!(report.passed(), "{:?}", report.failures());

        // Verify generated pack is loaded into the deck, but NOT shown in `/api/packs`.
        let deck_req = Request::get("/api/learning/deck?utc_offset=0")
            .header(header::COOKIE, "workshop_token=secret")
            .body(Body::empty())
            .unwrap();
        let deck = json(send(&app, deck_req).await).await;
        assert!(
            deck["items"]
                .as_array()
                .unwrap()
                .iter()
                .any(|item| item["key"].as_str().unwrap().starts_with("chess-games/")),
            "deck should contain imported game moment"
        );
        let packs_req = Request::get("/api/packs")
            .header(header::COOKIE, "workshop_token=secret")
            .body(Body::empty())
            .unwrap();
        let packs = json(send(&app, packs_req).await).await;
        assert!(
            !packs["packs"]
                .as_array()
                .unwrap()
                .iter()
                .any(|p| p["id"] == "chess-games"),
            "chess-games must not be shown as a pack to edit"
        );

        // 2. Re-importing the exact same PGN via `/api/chess/games/import` adds nothing twice.
        let pgn_req = Request::post("/api/chess/games/import")
            .header(header::COOKIE, "workshop_token=secret")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::json!({ "pgn": sample_pgn, "player": "LearnerOne" }).to_string(),
            ))
            .unwrap();
        assert_eq!(send(&app, pgn_req).await.status(), StatusCode::OK);
        let status2 = loop {
            let get_req = Request::get("/api/chess/games")
                .header(header::COOKIE, "workshop_token=secret")
                .body(Body::empty())
                .unwrap();
            let s = json(send(&app, get_req).await).await;
            if s["job"]["status"] != "running" {
                break s;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        };
        assert_eq!(status2["job"]["status"], "done");
        assert_eq!(status2["job"]["games_analysed"], 0);
        assert_eq!(status2["job"]["games_skipped"], 1);
        assert_eq!(status2["job"]["moments_added"], 0);
        assert_eq!(status2["moments"], 1);

        // 2b. Importing a PGN without the named player fails with 400 naming the players found,
        // and leaves seen games untouched.
        let wrong_player_req = Request::post("/api/chess/games/import")
            .header(header::COOKIE, "workshop_token=secret")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::json!({ "pgn": sample_pgn, "player": "Nobody" }).to_string(),
            ))
            .unwrap();
        let wrong_player_resp = send(&app, wrong_player_req).await;
        assert_eq!(wrong_player_resp.status(), StatusCode::BAD_REQUEST);
        let wrong_err = json(wrong_player_resp).await;
        let err_msg = wrong_err["error"].as_str().unwrap();
        assert!(err_msg.contains("LearnerOne"), "{err_msg}");
        assert!(err_msg.contains("OpponentTwo"), "{err_msg}");

        // 2c. Importing a PGN with one matching game and one other-player game skips the other
        // game without marking it seen, so a later import for that other player analyses it.
        let mixed_pgn = r#"[Event "Game A"]
[Site "https://example.test/game-a"]
[White "LearnerOne"]
[Black "OpponentTwo"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 1-0

[Event "Game B"]
[Site "https://example.test/game-b"]
[White "OtherPlayer"]
[Black "ThirdPlayer"]
[Result "1-0"]

1. d4 d5 2. c4 e6 1-0
"#;
        let mixed_req = Request::post("/api/chess/games/import")
            .header(header::COOKIE, "workshop_token=secret")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::json!({ "pgn": mixed_pgn, "player": "LearnerOne" }).to_string(),
            ))
            .unwrap();
        assert_eq!(send(&app, mixed_req).await.status(), StatusCode::OK);
        let status_mixed = loop {
            let get_req = Request::get("/api/chess/games")
                .header(header::COOKIE, "workshop_token=secret")
                .body(Body::empty())
                .unwrap();
            let s = json(send(&app, get_req).await).await;
            if s["job"]["status"] != "running" {
                break s;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        };
        assert_eq!(status_mixed["job"]["status"], "done", "{status_mixed}");
        assert_eq!(status_mixed["job"]["games_analysed"], 1);
        assert_eq!(status_mixed["job"]["games_skipped"], 1);
        assert_eq!(status_mixed["games_seen"], 2);

        // Now import the same PGN as `OtherPlayer`: Game B was not marked seen, so it is analysed.
        let other_req = Request::post("/api/chess/games/import")
            .header(header::COOKIE, "workshop_token=secret")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::json!({ "pgn": mixed_pgn, "player": "OtherPlayer" }).to_string(),
            ))
            .unwrap();
        assert_eq!(send(&app, other_req).await.status(), StatusCode::OK);
        let status_other = loop {
            let get_req = Request::get("/api/chess/games")
                .header(header::COOKIE, "workshop_token=secret")
                .body(Body::empty())
                .unwrap();
            let s = json(send(&app, get_req).await).await;
            if s["job"]["status"] != "running" {
                break s;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        };
        assert_eq!(status_other["job"]["status"], "done", "{status_other}");
        assert_eq!(status_other["job"]["games_analysed"], 1);
        assert_eq!(status_other["job"]["games_skipped"], 1);
        assert_eq!(status_other["games_seen"], 3);

        // 3. Second Lichess fetch passes `since=...`.
        let req2 = Request::post("/api/chess/games/lichess")
            .header(header::COOKIE, "workshop_token=secret")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::json!({ "username": "LearnerOne" }).to_string(),
            ))
            .unwrap();
        assert_eq!(send(&app, req2).await.status(), StatusCode::OK);
        {
            let reqs = seen_requests.lock().unwrap();
            assert_eq!(reqs.len(), 2);
            assert!(reqs[1].1.contains("since="), "{}", reqs[1].1);
        }

        server_task.abort();
    }
}
