use serde::Deserialize;
use workshop_chess::{RatedAttempt, estimate_level, target_rating};

#[derive(Deserialize)]
struct AttemptCase {
    rating: u16,
    solved: bool,
}

#[derive(Deserialize)]
struct Case {
    name: String,
    attempts: Vec<AttemptCase>,
    level: f64,
    target: u16,
}

#[test]
fn matches_shared_level_cases() {
    let cases: Vec<Case> =
        serde_json::from_str(include_str!("level.json")).expect("valid level.json");
    assert!(!cases.is_empty());
    for case in cases {
        let attempts: Vec<RatedAttempt> = case
            .attempts
            .into_iter()
            .map(|a| RatedAttempt {
                rating: a.rating,
                solved: a.solved,
            })
            .collect();
        let got_level = estimate_level(&attempts);
        assert!(
            (got_level - case.level).abs() < 1e-6,
            "{}: expected level {}, got {}",
            case.name,
            case.level,
            got_level
        );
        assert_eq!(target_rating(got_level), case.target, "{}", case.name);
    }
}
