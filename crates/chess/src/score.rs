//! Engine scores, win chance, move verdicts and playing strength.

use std::cmp::Ordering;
use std::fmt;

use serde::{Deserialize, Serialize};

/// Minimum Elo strength supported for playing against the engine.
pub const MIN_ELO: u16 = 600;

/// Maximum Elo strength supported for playing against the engine.
pub const MAX_ELO: u16 = 3190;

/// Logistic steepness for converting centipawns to win chance (Lichess's winning chances curve).
const WIN_CHANCE_K: f64 = 0.003_682_08;

/// Centipawn score at or above which a position still wins easily even after giving up a forced
/// mate, so giving up the mate is not classed as a blunder.
const EASY_WIN_CP: i32 = 300;

/// An engine evaluation, always from the point of view of the side to move.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Score {
    /// Centipawns (100 = one pawn ahead for the side to move).
    Cp(i32),
    /// Forced mate in `n` moves: positive means the side to move delivers mate in `n` moves;
    /// negative means the side to move gets mated in `|n|` moves; 0 means already mated.
    Mate(i32),
}

impl Score {
    /// Negates the score to view it from the other side's perspective.
    pub fn negate(self) -> Self {
        match self {
            Self::Cp(cp) => Self::Cp(cp.saturating_neg()),
            Self::Mate(n) => Self::Mate(n.saturating_neg()),
        }
    }

    fn rank_key(self) -> (i8, i64) {
        match self {
            Self::Mate(n) if n > 0 => (1, -i64::from(n)),
            Self::Cp(cp) => (0, i64::from(cp)),
            Self::Mate(n) if n < 0 => (-1, -i64::from(n)),
            Self::Mate(_) => (-2, 0),
        }
    }
}

impl Ord for Score {
    fn cmp(&self, other: &Self) -> Ordering {
        self.rank_key().cmp(&other.rank_key())
    }
}

impl PartialOrd for Score {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl fmt::Display for Score {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Cp(cp) => write!(f, "{:+.2}", f64::from(*cp) / 100.0),
            Self::Mate(n) if *n > 0 => write!(f, "#+{n}"),
            Self::Mate(n) => write!(f, "#{n}"),
        }
    }
}

/// Expected win chance from 0 to 1 for the side to move.
pub fn win_chance(score: Score) -> f64 {
    match score {
        Score::Cp(cp) => 1.0 / (1.0 + (-WIN_CHANCE_K * f64::from(cp)).exp()),
        Score::Mate(n) if n > 0 => 1.0,
        Score::Mate(_) => 0.0,
    }
}

/// How good a move is compared with the best move in the same position.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Verdict {
    Best,
    Good,
    Inaccuracy,
    Mistake,
    Blunder,
}

impl Verdict {
    /// Whether this move loses enough to warrant storing a refutation line.
    pub fn is_punishable(self) -> bool {
        matches!(self, Self::Inaccuracy | Self::Mistake | Self::Blunder)
    }

    /// Whether this move is Best or Good.
    pub fn is_sound(self) -> bool {
        matches!(self, Self::Best | Self::Good)
    }
}

/// Classifies `played` against `best`, both from the side to move's perspective.
///
/// Thresholds on win chance lost (`win_chance(best) - win_chance(played)`):
/// - Best: `< 0.02`
/// - Good: `< 0.05`
/// - Inaccuracy: `< 0.10`
/// - Mistake: `< 0.20`
/// - Blunder: `>= 0.20`
///
/// Forced mate rules:
/// - A move that keeps a forced mate is `Best` if at least as fast as `best`, otherwise `Good`
///   (never worse than `Good`).
/// - A move that gives up a forced mate is never `Best`, and if it still wins easily
///   (`Cp >= 300`) it is capped at `Mistake` (not a `Blunder`).
pub fn verdict(best: Score, played: Score) -> Verdict {
    if let Score::Mate(best_mate) = best
        && best_mate > 0
    {
        return match played {
            Score::Mate(played_mate) if played_mate > 0 => {
                if played_mate <= best_mate {
                    Verdict::Best
                } else {
                    Verdict::Good
                }
            }
            Score::Cp(cp) => {
                let raw = from_loss(1.0 - win_chance(played));
                match raw {
                    Verdict::Best => Verdict::Good,
                    Verdict::Blunder if cp >= EASY_WIN_CP => Verdict::Mistake,
                    other => other,
                }
            }
            Score::Mate(_) => Verdict::Blunder,
        };
    }

    let loss = (win_chance(best) - win_chance(played)).max(0.0);
    from_loss(loss)
}

fn from_loss(loss: f64) -> Verdict {
    if loss < 0.02 {
        Verdict::Best
    } else if loss < 0.05 {
        Verdict::Good
    } else if loss < 0.10 {
        Verdict::Inaccuracy
    } else if loss < 0.20 {
        Verdict::Mistake
    } else {
        Verdict::Blunder
    }
}

/// The engine's playing strength: either an Elo from [`MIN_ELO`] to [`MAX_ELO`] or full strength.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Strength {
    Full,
    Elo(u16),
}

impl Strength {
    pub fn elo(elo: u16) -> Result<Self, String> {
        if (MIN_ELO..=MAX_ELO).contains(&elo) {
            Ok(Self::Elo(elo))
        } else {
            Err(format!(
                "strength should be from {MIN_ELO} to {MAX_ELO} or \"full\", not {elo}"
            ))
        }
    }
}

impl Serialize for Strength {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Full => serializer.serialize_str("full"),
            Self::Elo(elo) => serializer.serialize_u16(*elo),
        }
    }
}

impl<'de> Deserialize<'de> for Strength {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Visitor;

        impl<'de> serde::de::Visitor<'de> for Visitor {
            type Value = Strength;

            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                write!(f, "an Elo integer from {MIN_ELO} to {MAX_ELO} or \"full\"")
            }

            fn visit_str<E: serde::de::Error>(self, v: &str) -> Result<Self::Value, E> {
                if v == "full" {
                    Ok(Strength::Full)
                } else {
                    Err(E::custom(format!(
                        "strength should be from {MIN_ELO} to {MAX_ELO} or \"full\", not {v:?}"
                    )))
                }
            }

            fn visit_i64<E: serde::de::Error>(self, v: i64) -> Result<Self::Value, E> {
                let elo = u16::try_from(v).map_err(|_| {
                    E::custom(format!(
                        "strength should be from {MIN_ELO} to {MAX_ELO} or \"full\", not {v}"
                    ))
                })?;
                Strength::elo(elo).map_err(E::custom)
            }

            fn visit_u64<E: serde::de::Error>(self, v: u64) -> Result<Self::Value, E> {
                let elo = u16::try_from(v).map_err(|_| {
                    E::custom(format!(
                        "strength should be from {MIN_ELO} to {MAX_ELO} or \"full\", not {v}"
                    ))
                })?;
                Strength::elo(elo).map_err(E::custom)
            }
        }

        deserializer.deserialize_any(Visitor)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn orders_scores_correctly() {
        let mut scores = vec![
            Score::Cp(0),
            Score::Mate(3),
            Score::Mate(-1),
            Score::Cp(-500),
            Score::Mate(1),
            Score::Cp(900),
            Score::Mate(-4),
            Score::Mate(0),
        ];
        scores.sort();
        assert_eq!(
            scores,
            vec![
                Score::Mate(0),
                Score::Mate(-1),
                Score::Mate(-4),
                Score::Cp(-500),
                Score::Cp(0),
                Score::Cp(900),
                Score::Mate(3),
                Score::Mate(1),
            ]
        );
    }

    #[test]
    fn computes_win_chance() {
        assert!((win_chance(Score::Cp(0)) - 0.5).abs() < 1e-12);
        assert_eq!(win_chance(Score::Mate(1)), 1.0);
        assert_eq!(win_chance(Score::Mate(-1)), 0.0);
        assert_eq!(win_chance(Score::Mate(0)), 0.0);
        assert!(win_chance(Score::Cp(300)) > 0.75);
        assert!(win_chance(Score::Cp(-300)) < 0.25);
    }

    #[test]
    fn parses_strength_values() {
        assert_eq!(
            serde_json::from_str::<Strength>("\"full\"").unwrap(),
            Strength::Full
        );
        assert_eq!(
            serde_json::from_str::<Strength>("1500").unwrap(),
            Strength::Elo(1500)
        );
        assert_eq!(
            serde_json::from_str::<Strength>("600").unwrap(),
            Strength::Elo(600)
        );
        assert_eq!(
            serde_json::from_str::<Strength>("3190").unwrap(),
            Strength::Elo(3190)
        );
        assert!(serde_json::from_str::<Strength>("599").is_err());
        assert!(serde_json::from_str::<Strength>("3191").is_err());
        assert!(serde_json::from_str::<Strength>("\"easy\"").is_err());
    }
}
