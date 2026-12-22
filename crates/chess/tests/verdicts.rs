use serde::Deserialize;
use workshop_chess::{Score, Verdict, verdict};

#[derive(Deserialize)]
struct Case {
    best: Score,
    played: Score,
    verdict: Verdict,
}

#[test]
fn matches_shared_verdict_cases() {
    let cases: Vec<Case> =
        serde_json::from_str(include_str!("verdicts.json")).expect("valid verdicts.json");
    assert!(!cases.is_empty());
    for case in cases {
        assert_eq!(
            verdict(case.best, case.played),
            case.verdict,
            "best={:?}, played={:?}",
            case.best,
            case.played
        );
    }
}
