//! Learner chess level estimation, by replaying attempts at rated positions as Elo games.
//!
//! Starts at 1000, with K falling linearly from 80 to 24 over the first 20 attempts, clamped
//! to 400..=2800. Target puzzle difficulty is about 100 points below the learner's level so most
//! positions are solved.

use sha2::{Digest, Sha256};

/// Starting estimate for a learner with no rated attempts yet.
pub const INITIAL_LEVEL: f64 = 1000.0;

/// Bitmask for a 52-bit puzzle seed (`0..2^52`), safe as an exact JavaScript number and SQLite
/// signed 64-bit integer.
const PUZZLE_SEED_MASK: u64 = (1u64 << 52) - 1;

/// Stable 52-bit hash of a puzzle's `id`, recorded as an attempt's `seed` so editing a pool
/// keeps history and values stay exact in JavaScript numbers.
pub fn puzzle_seed(id: &str) -> u64 {
    let digest = Sha256::digest(id.as_bytes());
    let raw = u64::from_be_bytes(digest[..8].try_into().expect("sha256 has 32 bytes"));
    raw & PUZZLE_SEED_MASK
}

/// Lowest possible estimated level.
pub const MIN_LEVEL: f64 = 400.0;

/// Highest possible estimated level.
pub const MAX_LEVEL: f64 = 2800.0;

/// How far below the learner's level to aim when choosing rated positions.
pub const TARGET_OFFSET: f64 = 100.0;

const K_START: f64 = 80.0;
const K_FLOOR: f64 = 24.0;
const K_DECAY_ATTEMPTS: usize = 20;

/// One attempt at a rated position.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RatedAttempt {
    pub rating: u16,
    pub solved: bool,
}

/// Estimates the learner's Elo level by replaying `attempts` in order.
pub fn estimate(attempts: &[RatedAttempt]) -> f64 {
    let mut level = INITIAL_LEVEL;
    for (i, attempt) in attempts.iter().enumerate() {
        let progress = (i.min(K_DECAY_ATTEMPTS) as f64) / (K_DECAY_ATTEMPTS as f64);
        let k = K_START - (K_START - K_FLOOR) * progress;
        let expected = 1.0 / (1.0 + 10.0_f64.powf((f64::from(attempt.rating) - level) / 400.0));
        let score = if attempt.solved { 1.0 } else { 0.0 };
        level = (level + k * (score - expected)).clamp(MIN_LEVEL, MAX_LEVEL);
    }
    level
}

/// The position rating to aim for given the learner's current `level`: about 100 points below
/// their level, clamped to `MIN_LEVEL..=MAX_LEVEL`.
pub fn target_rating(level: f64) -> u16 {
    (level - TARGET_OFFSET).clamp(MIN_LEVEL, MAX_LEVEL).round() as u16
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn starts_at_1000_and_aims_100_below() {
        assert_eq!(estimate(&[]), 1000.0);
        assert_eq!(target_rating(1000.0), 900);
    }

    #[test]
    fn k_starts_at_80_and_falls_to_24_over_20_attempts() {
        // First attempt at an equal-rated position: expected = 0.5, K = 80 -> +40.
        let one = estimate(&[RatedAttempt {
            rating: 1000,
            solved: true,
        }]);
        assert!((one - 1040.0).abs() < 1e-9, "{one}");

        // After 20 alternating equal-rated attempts (staying near 1000), the 21st uses K = 24.
        let mut attempts = Vec::new();
        for i in 0..20 {
            attempts.push(RatedAttempt {
                rating: 1000,
                solved: i % 2 == 0,
            });
        }
        let before = estimate(&attempts);
        let rating = before.round() as u16;
        attempts.push(RatedAttempt {
            rating,
            solved: true,
        });
        let after = estimate(&attempts);
        let expected = 1.0 / (1.0 + 10.0_f64.powf((f64::from(rating) - before) / 400.0));
        let delta = after - before;
        assert!((delta - 24.0 * (1.0 - expected)).abs() < 1e-9, "{delta}");
    }

    #[test]
    fn clamps_to_400_through_2800() {
        let losses = vec![
            RatedAttempt {
                rating: 400,
                solved: false,
            };
            200
        ];
        assert_eq!(estimate(&losses), MIN_LEVEL);
        assert_eq!(target_rating(MIN_LEVEL), 400);

        let wins = vec![
            RatedAttempt {
                rating: 2800,
                solved: true,
            };
            400
        ];
        assert_eq!(estimate(&wins), MAX_LEVEL);
        assert_eq!(target_rating(MAX_LEVEL), 2700);
    }

    #[test]
    fn puzzle_seed_is_stable_and_fits_in_52_bits() {
        let max_52 = (1u64 << 52) - 1;
        let a = puzzle_seed("br-1");
        let b = puzzle_seed("br-2");
        assert_eq!(a, puzzle_seed("br-1"));
        assert_ne!(a, b);
        assert!(a <= max_52);
        assert!(b <= max_52);
    }
}
