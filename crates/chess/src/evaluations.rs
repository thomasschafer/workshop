//! Pack evaluation lockfile (`chess-evaluations.json`).
//!
//! Stores the engine name, search depth, and for each position key (FEN without move counters)
//! every legal move's score and — for moves classed as an inaccuracy or worse — the punishing
//! reply line of at most 4 plies in UCI notation. Keys are sorted and each position is written
//! on one line so diffs stay readable.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::score::{Score, Verdict, verdict};

/// Maximum number of plies stored for a move's refutation line.
pub const MAX_REFUTATION_PLIES: usize = 4;

/// Evaluation of one legal move in a position.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MoveEval {
    pub score: Score,
    /// Reply line that punishes an inaccuracy, mistake or blunder (at most 4 plies, UCI).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub line: Vec<String>,
}

/// Evaluations for every legal move in a position, keyed by UCI move string.
pub type PositionEval = BTreeMap<String, MoveEval>;

/// The best score available in `eval`, or `None` if it has no moves.
pub fn best_score(eval: &PositionEval) -> Option<Score> {
    eval.values().map(|m| m.score).max()
}

/// The verdict for `uci` in `eval`, or `None` if `uci` is not present.
pub fn move_verdict(eval: &PositionEval, uci: &str) -> Option<Verdict> {
    let best = best_score(eval)?;
    let played = eval.get(uci)?.score;
    Some(verdict(best, played))
}

/// Every move in `eval` whose verdict is [`Verdict::Best`], in sorted UCI order.
pub fn best_moves(eval: &PositionEval) -> Vec<&str> {
    let Some(best) = best_score(eval) else {
        return Vec::new();
    };
    eval.iter()
        .filter(|(_, m)| verdict(best, m.score) == Verdict::Best)
        .map(|(uci, _)| uci.as_str())
        .collect()
}

/// A pack's `chess-evaluations.json` file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Evaluations {
    pub engine: String,
    pub depth: u8,
    pub positions: BTreeMap<String, PositionEval>,
}

impl Evaluations {
    pub fn new(engine: impl Into<String>, depth: u8) -> Self {
        Self {
            engine: engine.into(),
            depth,
            positions: BTreeMap::new(),
        }
    }

    pub fn from_json_str(source: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(source)
    }

    /// Formats the evaluations as valid JSON with sorted keys and one position per line.
    pub fn to_json_string(&self) -> Result<String, serde_json::Error> {
        let mut out = String::new();
        out.push_str("{\n");
        out.push_str(&format!(
            "  \"engine\": {},\n",
            serde_json::to_string(&self.engine)?
        ));
        out.push_str(&format!("  \"depth\": {},\n", self.depth));
        if self.positions.is_empty() {
            out.push_str("  \"positions\": {}\n");
        } else {
            out.push_str("  \"positions\": {\n");
            let len = self.positions.len();
            for (i, (key, eval)) in self.positions.iter().enumerate() {
                let comma = if i + 1 < len { "," } else { "" };
                out.push_str(&format!(
                    "    {}: {}{comma}\n",
                    serde_json::to_string(key)?,
                    serde_json::to_string(eval)?
                ));
            }
            out.push_str("  }\n");
        }
        out.push_str("}\n");
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_one_position_per_line_with_sorted_keys() {
        let mut evals = Evaluations::new("Stockfish 19", 16);
        let mut pos_b = PositionEval::new();
        pos_b.insert(
            "e1e8".to_owned(),
            MoveEval {
                score: Score::Mate(1),
                line: Vec::new(),
            },
        );
        pos_b.insert(
            "e1a1".to_owned(),
            MoveEval {
                score: Score::Cp(250),
                line: vec!["h7h5".to_owned(), "g1f2".to_owned()],
            },
        );
        evals
            .positions
            .insert("6k1/5ppp/8/8/8/8/8/4R1K1 w - -".to_owned(), pos_b);

        let mut pos_a = PositionEval::new();
        pos_a.insert(
            "a1a8".to_owned(),
            MoveEval {
                score: Score::Cp(100),
                line: Vec::new(),
            },
        );
        evals
            .positions
            .insert("4k3/8/8/8/8/8/8/R3K3 w - -".to_owned(), pos_a);

        let text = evals.to_json_string().unwrap();
        let parsed = Evaluations::from_json_str(&text).unwrap();
        assert_eq!(parsed, evals);

        let pos_lines: Vec<&str> = text
            .lines()
            .filter(|line| line.starts_with("    \""))
            .collect();
        assert_eq!(pos_lines.len(), 2);
        // Sorted position keys and sorted move keys on one line each.
        assert!(pos_lines[0].contains("4k3/8/8/8/8/8/8/R3K3 w - -"));
        assert!(pos_lines[1].contains("6k1/5ppp/8/8/8/8/8/4R1K1 w - -"));
        assert!(pos_lines[1].find("\"e1a1\"").unwrap() < pos_lines[1].find("\"e1e8\"").unwrap());
    }
}
