//! The author in the app: topping up a pack, items waiting for approval, and the author's
//! questions.

use std::sync::atomic::Ordering;

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use workshop_pack::Pack;

use super::error::{ApiError, ApiResult, bad_request};
use super::state::Shared;
use crate::author::{PackPacing, Question, Queued, RunItem, RunLink, RunRecord, RunTrigger};

/// When the server runs the author by itself.
#[derive(Serialize)]
struct Schedule {
    /// How often, such as "every day" or "every 7 days".
    every: String,
    /// The time of day it waits for, such as "02:00", if it waits for one.
    after: Option<String>,
    /// When the next check is due, in milliseconds since 1970.
    next_at: i64,
}

#[derive(Serialize)]
struct WaitingRequest {
    /// `pack/item`.
    item: String,
    label: String,
    skills: Vec<String>,
    requested_at: i64,
}

/// One of the learner's packs, as the author screen shows it: standing notes and pacing state.
#[derive(Serialize)]
struct PackAuthorState {
    id: String,
    name: String,
    notes: String,
    pacing: Option<PackPacing>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

/// Backwards-compatible summary of the latest run for callers still reading `status.last`.
#[derive(Serialize)]
struct LastRunView {
    started_at: i64,
    finished_at: i64,
    report: Option<LastRunReportView>,
    commit: Option<String>,
    error: Option<String>,
}

#[derive(Serialize)]
struct LastRunReportView {
    accepted: Vec<RunItem>,
    linked: Vec<RunLink>,
    queued: Vec<RunItem>,
    dropped: Vec<RunItem>,
    questions: Vec<String>,
    put_back: Vec<String>,
}

impl LastRunView {
    fn from_record(record: &RunRecord) -> Self {
        let report = record.error.is_none().then(|| LastRunReportView {
            accepted: record.added.clone(),
            linked: record.linked.clone(),
            queued: record.queued.clone(),
            dropped: record.dropped.clone(),
            questions: record.questions.iter().map(|q| q.text.clone()).collect(),
            put_back: record.put_back.clone(),
        });
        Self {
            started_at: record.started_at,
            finished_at: record.finished_at,
            report,
            commit: record.commit.clone(),
            error: record.error.clone(),
        }
    }
}

#[derive(Serialize)]
pub(super) struct AuthorStatus {
    running: bool,
    /// Whether scheduled runs are turned on in config.
    scheduled: bool,
    /// Whether scheduled runs are paused by the learner.
    paused: bool,
    /// Configured `pace_weeks` (0 means pacing is off).
    pace_weeks: u32,
    /// When it runs by itself, if it's scheduled to.
    schedule: Option<Schedule>,
    /// Why the author can't run, if it can't, such as with only the sample pack.
    unavailable: Option<String>,
    writer: String,
    reviewer: String,
    /// Why the reviewer is the one it is, such as there being no other provider to use.
    reviewer_reason: String,
    /// Whether the reviewer uses the writer's own provider.
    reviewer_shares_provider: bool,
    max_items: usize,
    /// Each of the learner's packs, with its standing notes and pacing state.
    packs: Vec<PackAuthorState>,
    last: Option<LastRunView>,
    /// Recent runs, newest first (at most 50).
    history: Vec<RunRecord>,
    queue: Vec<Queued>,
    /// Questions it's asked that haven't been dismissed or gone to a run with their answer.
    questions: Vec<Question>,
    /// Short items the learner tapped "Teach me" on when they had no lesson yet.
    lesson_requests: Vec<WaitingRequest>,
}

async fn status(app: &Shared) -> Result<AuthorStatus, ApiError> {
    let reviewer = app.author_reviewer().await;
    let running = app.author_running.load(Ordering::SeqCst) || app.author.try_lock()?.is_none();
    let author = &app.config.author;
    let named = |model| crate::author::reviewer::named(&app.config, model);
    let now = crate::learning::now_ms();
    let next = crate::author::schedule::next_scheduled(&app.config, &app.author, now)?;
    let schedule = next.map(|next_at| Schedule {
        every: author.every.describe(),
        after: author.after.map(|after| after.to_string()),
        next_at,
    });
    let notes = app.author.notes()?;
    let mut packs = Vec::with_capacity(app.config.learning.packs.len());
    for dir in &app.config.learning.packs {
        match Pack::load(dir) {
            Ok(pack) => {
                let id = pack.manifest.id.clone();
                let name = pack.manifest.name.clone();
                let note = notes.get(&id).cloned().unwrap_or_default();
                let pacing = crate::author::pacing(&app.learning, &pack, author.pace_weeks, now)?;
                packs.push(PackAuthorState {
                    id,
                    name,
                    notes: note,
                    pacing: Some(pacing),
                    error: None,
                });
            }
            Err(err) => {
                let label = dir.display().to_string();
                packs.push(PackAuthorState {
                    id: label.clone(),
                    name: label,
                    notes: String::new(),
                    pacing: None,
                    error: Some(format!("{err:#}")),
                });
            }
        }
    }
    let history = app.author.history()?;
    let last = history.first().map(LastRunView::from_record);
    let lesson_requests = app
        .learning
        .waiting_lesson_requests()?
        .into_iter()
        .map(|req| WaitingRequest {
            item: req.item,
            label: req.label,
            skills: req.skills,
            requested_at: req.requested_at,
        })
        .collect();
    Ok(AuthorStatus {
        running,
        scheduled: author.scheduled,
        paused: app.author.is_paused()?,
        pace_weeks: author.pace_weeks,
        schedule,
        unavailable: app.config.learning.packs.is_empty().then(|| {
            "The author writes for a pack of your own, and the sample pack is built in: list your pack under [learning] in your config.".to_owned()
        }),
        writer: named(&author.writer),
        reviewer: named(&reviewer.model),
        reviewer_reason: reviewer.reason(&app.config),
        reviewer_shares_provider: reviewer.shares_provider(&app.config),
        max_items: author.max_items,
        packs,
        last,
        history,
        queue: app.author.queue()?,
        questions: app
            .author
            .questions()?
            .into_iter()
            .filter(|q| !q.told && !q.dismissed)
            .collect(),
        lesson_requests,
    })
}

pub(super) async fn author(State(app): State<Shared>) -> ApiResult<AuthorStatus> {
    Ok(Json(status(&app).await?))
}

/// Starts a run, which carries on in the background; the app asks how it's going.
pub(super) async fn top_up(State(app): State<Shared>) -> ApiResult<AuthorStatus> {
    if app.author_running.swap(true, Ordering::SeqCst) {
        return Err(ApiError(
            StatusCode::CONFLICT,
            serde_json::json!({ "error": "The author is already running." }),
        ));
    }
    let running = app.clone();
    tokio::spawn(async move {
        let app = running;
        let result = crate::author::run(
            &app.config,
            &app.paths,
            &app.learning,
            &app.author,
            app.notifier.clone(),
            None,
            RunTrigger::App,
        )
        .await;
        if let Err(err) = result {
            tracing::warn!("the author: {err:#}");
        }
        app.author_running.store(false, Ordering::SeqCst);
    });
    let mut shown = status(&app).await?;
    shown.running = true;
    Ok(Json(shown))
}

/// Runs the author by itself when the config schedules it, for as long as the server runs.
pub async fn run_on_schedule(app: Shared) {
    crate::author::schedule::Scheduler {
        config: &app.config,
        paths: &app.paths,
        learning: &app.learning,
        desk: &app.author,
        notifier: app.notifier.clone(),
        running: &app.author_running,
    }
    .run_forever()
    .await;
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Decision {
    approve: bool,
}

#[derive(Serialize)]
pub(super) struct Decided {
    commit: Option<String>,
    status: AuthorStatus,
}

/// Approves an item waiting for approval, which adds it to the pack if it still passes its
/// check, or turns it down.
pub(super) async fn decide(
    State(app): State<Shared>,
    Path(id): Path<String>,
    Json(decision): Json<Decision>,
) -> ApiResult<Decided> {
    let commit = if decision.approve {
        crate::author::approve(&app.config, &app.paths, &app.author, &id)
            .await
            .map_err(|err| bad_request(format!("{err:#}")))?
    } else {
        app.author
            .take(&id)
            .map_err(|err| bad_request(format!("{err:#}")))?;
        None
    };
    Ok(Json(Decided {
        commit,
        status: status(&app).await?,
    }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Answer {
    answer: String,
}

/// Answers one of the author's questions, for its next run.
pub(super) async fn answer(
    State(app): State<Shared>,
    Path(id): Path<String>,
    Json(body): Json<Answer>,
) -> ApiResult<AuthorStatus> {
    app.author
        .answer(&id, &body.answer)
        .map_err(|err| bad_request(format!("{err:#}")))?;
    Ok(Json(status(&app).await?))
}

/// Dismisses one of the author's questions without answering it.
pub(super) async fn dismiss(
    State(app): State<Shared>,
    Path(id): Path<String>,
) -> ApiResult<AuthorStatus> {
    app.author
        .dismiss(&id)
        .map_err(|err| bad_request(format!("{err:#}")))?;
    Ok(Json(status(&app).await?))
}

/// Dismisses every unanswered question from the author at once.
pub(super) async fn dismiss_all(State(app): State<Shared>) -> ApiResult<AuthorStatus> {
    app.author.dismiss_all()?;
    Ok(Json(status(&app).await?))
}

/// Pauses scheduled runs until resumed.
pub(super) async fn pause(State(app): State<Shared>) -> ApiResult<AuthorStatus> {
    app.author.set_paused(true)?;
    Ok(Json(status(&app).await?))
}

/// Resumes scheduled runs.
pub(super) async fn resume(State(app): State<Shared>) -> ApiResult<AuthorStatus> {
    app.author.set_paused(false)?;
    Ok(Json(status(&app).await?))
}

#[derive(Serialize)]
pub(super) struct HistoryResponse {
    history: Vec<RunRecord>,
}

/// The author's recent runs, newest first (at most 50).
pub(super) async fn history(State(app): State<Shared>) -> ApiResult<HistoryResponse> {
    Ok(Json(HistoryResponse {
        history: app.author.history()?,
    }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct NotesBody {
    notes: String,
}

/// Saves standing notes for the author for one of the learner's packs.
pub(super) async fn set_notes(
    State(app): State<Shared>,
    Path(pack): Path<String>,
    Json(body): Json<NotesBody>,
) -> ApiResult<AuthorStatus> {
    crate::pack_files::pack_dir(&app.config.learning, &pack)
        .map_err(|err| bad_request(format!("{err:#}")))?;
    app.author.set_note(&pack, &body.notes)?;
    Ok(Json(status(&app).await?))
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::extract::Request;
    use axum::http::{StatusCode, header};

    use crate::server::testing::{send, test_app_in};

    fn request(method: &str, path: &str, body: Option<serde_json::Value>) -> Request {
        Request::builder()
            .method(method)
            .uri(path)
            .header(header::COOKIE, "workshop_token=secret")
            .header(header::CONTENT_TYPE, "application/json")
            .body(body.map_or_else(Body::empty, |b| Body::from(b.to_string())))
            .unwrap()
    }

    async fn json(response: axum::response::Response) -> serde_json::Value {
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        serde_json::from_slice(&body).unwrap()
    }

    #[tokio::test]
    async fn says_why_it_cant_top_up_the_sample_pack() {
        // Codex stands in, logged out, so the reviewer is the writer's own provider's.
        let dir = tempfile::tempdir().unwrap();
        let router = test_app_in(
            dir.path(),
            "[providers.codex]\nname = \"Codex\"\ncommand = [\"sh\"]\ninput = \"stdin\"\noutput = \"text\"\nauth_check_command = [\"sh\", \"-c\", \"exit 1\"]\n",
        );
        let status = json(send(&router, request("GET", "/api/author", None)).await).await;
        assert_eq!(status["running"], false);
        assert!(
            status["unavailable"]
                .as_str()
                .unwrap()
                .contains("pack of your own")
        );
        assert_eq!(status["writer"], "opus with Claude Code");
        assert_eq!(status["reviewer"], "opus with Claude Code");
        assert_eq!(status["reviewer_shares_provider"], true);
        let reason = status["reviewer_reason"].as_str().unwrap();
        assert!(reason.contains("install and log in to Codex"), "{reason}");
        let started = json(send(&router, request("POST", "/api/author/run", None)).await).await;
        assert_eq!(started["running"], true);
        let mut last = serde_json::Value::Null;
        for _ in 0..100 {
            let status = json(send(&router, request("GET", "/api/author", None)).await).await;
            if status["running"] == false {
                last = status["last"].clone();
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        assert!(
            last["error"].as_str().unwrap().contains("pack of your own"),
            "{last}"
        );
        let missing = send(
            &router,
            request(
                "POST",
                "/api/author/queue/nothing",
                Some(serde_json::json!({ "approve": false })),
            ),
        )
        .await;
        assert_eq!(missing.status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn serves_pacing_pause_notes_history_and_question_dismissal() {
        let dir = tempfile::tempdir().unwrap();
        let pack_dir = dir.path().join("pack");
        crate::pack_files::testing::sample_pack_repo(&pack_dir);
        let config = format!(
            "[learning]\npacks = [{:?}]\n[providers.codex]\nname = \"Codex\"\ncommand = [\"sh\"]\ninput = \"stdin\"\noutput = \"text\"\nauth_check_command = [\"sh\", \"-c\", \"exit 1\"]\n",
            pack_dir.display().to_string()
        );
        let state = crate::server::testing::test_state_in(dir.path(), &config);
        let router = crate::server::router(state.clone());

        let initial = json(send(&router, request("GET", "/api/author", None)).await).await;
        assert_eq!(initial["scheduled"], true);
        assert_eq!(initial["paused"], false);
        assert_eq!(initial["pace_weeks"], 2);
        assert_eq!(initial["schedule"]["every"], "every day");
        assert_eq!(initial["schedule"]["after"], "02:00");
        assert_eq!(initial["packs"].as_array().unwrap().len(), 1);
        assert_eq!(initial["packs"][0]["id"], "sample");
        assert_eq!(initial["packs"][0]["notes"], "");
        assert!(initial["packs"][0]["pacing"]["untried"].as_u64().unwrap() >= 5);
        assert_eq!(initial["packs"][0]["pacing"]["running_low"], false);
        assert_eq!(initial["history"], serde_json::json!([]));

        // Pause and resume.
        let paused = json(send(&router, request("POST", "/api/author/pause", None)).await).await;
        assert_eq!(paused["paused"], true);
        let resumed = json(send(&router, request("POST", "/api/author/resume", None)).await).await;
        assert_eq!(resumed["paused"], false);

        // Standing notes per pack.
        let noted = json(
            send(
                &router,
                request(
                    "PUT",
                    "/api/author/notes/sample",
                    Some(serde_json::json!({ "notes": "Short items only" })),
                ),
            )
            .await,
        )
        .await;
        assert_eq!(noted["packs"][0]["notes"], "Short items only");
        let unknown_pack = send(
            &router,
            request(
                "PUT",
                "/api/author/notes/nope",
                Some(serde_json::json!({ "notes": "x" })),
            ),
        )
        .await;
        assert_eq!(unknown_pack.status(), StatusCode::BAD_REQUEST);

        // History endpoint and backwards-compatible `last`.
        state
            .author
            .record_run(crate::author::RunRecord {
                pack: Some("sample".to_owned()),
                pack_name: Some("Sample".to_owned()),
                started_at: 1000,
                finished_at: 2000,
                trigger: Some(crate::author::RunTrigger::Scheduled),
                added: vec![crate::author::RunItem {
                    path: "items/a.md".to_owned(),
                    label: "Item A".to_owned(),
                    reason: None,
                }],
                linked: Vec::new(),
                queued: Vec::new(),
                dropped: Vec::new(),
                questions: vec![workshop_author::AskedQuestion::with_choices(
                    "Focus?",
                    vec!["Graphs".to_owned(), "DP".to_owned()],
                )],
                put_back: Vec::new(),
                commit: Some("deadbee".to_owned()),
                error: None,
            })
            .unwrap();
        let history = json(send(&router, request("GET", "/api/author/history", None)).await).await;
        assert_eq!(history["history"].as_array().unwrap().len(), 1);
        assert_eq!(history["history"][0]["trigger"], "scheduled");
        assert_eq!(history["history"][0]["added"][0]["path"], "items/a.md");
        let with_last = json(send(&router, request("GET", "/api/author", None)).await).await;
        assert_eq!(with_last["last"]["commit"], "deadbee");
        assert_eq!(
            with_last["last"]["report"]["accepted"][0]["path"],
            "items/a.md"
        );

        // Questions with choices, dismiss one, dismiss all unanswered.
        std::fs::create_dir_all(dir.path().join("data/author")).unwrap();
        std::fs::write(
            dir.path().join("data/author/questions.json"),
            serde_json::json!([
                {
                    "id": "q1",
                    "pack": "sample",
                    "text": "Focus?",
                    "choices": ["Graphs", "DP"],
                    "asked_at": 1,
                    "answer": null,
                    "told": false,
                    "dismissed": false
                },
                {
                    "id": "q2",
                    "text": "Harder?",
                    "choices": ["Yes", "No"],
                    "asked_at": 2,
                    "answer": null,
                    "told": false,
                    "dismissed": false
                },
                {
                    "id": "q3",
                    "text": "More reading?",
                    "choices": [],
                    "asked_at": 3,
                    "answer": null,
                    "told": false,
                    "dismissed": false
                }
            ])
            .to_string(),
        )
        .unwrap();

        let answered = json(
            send(
                &router,
                request(
                    "POST",
                    "/api/author/questions/q1",
                    Some(serde_json::json!({ "answer": "Graphs" })),
                ),
            )
            .await,
        )
        .await;
        assert_eq!(answered["questions"].as_array().unwrap().len(), 3);
        assert_eq!(answered["questions"][0]["pack"], "sample");
        assert!(answered["questions"][1].get("pack").is_none());
        assert_eq!(
            answered["questions"][0]["choices"],
            serde_json::json!(["Graphs", "DP"])
        );

        let dismissed_one = json(
            send(
                &router,
                request("POST", "/api/author/questions/q2/dismiss", None),
            )
            .await,
        )
        .await;
        let ids: Vec<&str> = dismissed_one["questions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|q| q["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, ["q1", "q3"]);

        let missing_q = send(
            &router,
            request("POST", "/api/author/questions/nope/dismiss", None),
        )
        .await;
        assert_eq!(missing_q.status(), StatusCode::BAD_REQUEST);

        // Dismiss all only dismisses unanswered questions (q3), keeping answered q1.
        let dismissed_all = json(
            send(
                &router,
                request("POST", "/api/author/questions/dismiss-all", None),
            )
            .await,
        )
        .await;
        let ids: Vec<&str> = dismissed_all["questions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|q| q["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, ["q1"]);
    }
}
