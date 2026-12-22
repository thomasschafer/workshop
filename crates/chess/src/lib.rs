//! Chess positions, legal moves, UCI engine analysis, move verdicts, pack evaluation files,
//! PGN reading and learner level estimation.

pub mod engine;
pub mod evaluations;
pub mod level;
pub mod pgn;
pub mod position;
pub mod score;

pub use engine::{DEFAULT_DEPTH, Engine, EngineError, INSTALL_HINT, MoveJudgement, find_engine};
pub use evaluations::{Evaluations, MoveEval, PositionEval};
pub use level::{
    INITIAL_LEVEL, MAX_LEVEL, MIN_LEVEL, RatedAttempt, TARGET_OFFSET, estimate as estimate_level,
    puzzle_seed, target_rating,
};
pub use pgn::{PgnError, PgnGame, parse as parse_pgn};
pub use position::{
    ChessError, Color, GameOverReason, GameState, Move, Position, game_state, is_valid_arrow,
    is_valid_square, uci_line_to_san,
};
pub use score::{MAX_ELO, MIN_ELO, Score, Strength, Verdict, verdict, win_chance};
