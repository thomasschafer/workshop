//! Chess positions and legal moves, wrapping `owlchess` behind Workshop's own types.
//!
//! A [`Position`] can only be constructed from a legal FEN or by playing a legal move from an
//! existing `Position`. Its [`Position::key`] is the FEN without the move counters, with the en
//! passant square normalised to `-` unless a legal en passant capture exists.

use std::fmt;
use std::str::FromStr;

use owlchess::{Board, MoveKind, movegen};
use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Side to move or view the board from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Color {
    White,
    Black,
}

impl Color {
    pub fn opposite(self) -> Self {
        match self {
            Self::White => Self::Black,
            Self::Black => Self::White,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::White => "white",
            Self::Black => "black",
        }
    }
}

impl fmt::Display for Color {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl From<owlchess::Color> for Color {
    fn from(color: owlchess::Color) -> Self {
        match color {
            owlchess::Color::White => Self::White,
            owlchess::Color::Black => Self::Black,
        }
    }
}

/// Errors from parsing or applying FENs and moves.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum ChessError {
    #[error("invalid FEN {fen:?}: {detail}")]
    InvalidFen { fen: String, detail: String },
    #[error("invalid SAN move {san:?}: {detail}")]
    InvalidSan { san: String, detail: String },
    #[error("ambiguous SAN move {san:?} in position {position:?}")]
    AmbiguousSan { san: String, position: String },
    #[error("invalid UCI move {uci:?}: {detail}")]
    InvalidUci { uci: String, detail: String },
    #[error("illegal move {mv} in position {position:?}")]
    IllegalMove { mv: String, position: String },
}

/// A chess move.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Move {
    inner: owlchess::Move,
}

impl Move {
    /// Coordinate notation, such as `e2e4` or `e7e8q`.
    pub fn uci(self) -> String {
        self.inner.uci().to_string()
    }

    /// Source square, such as `e2`.
    pub fn from_square(self) -> String {
        self.inner.src().to_string()
    }

    /// Destination square, such as `e4`.
    pub fn to_square(self) -> String {
        self.inner.dst().to_string()
    }

    pub(crate) fn is_en_passant(self) -> bool {
        self.inner.kind() == MoveKind::Enpassant
    }
}

impl fmt::Display for Move {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.uci())
    }
}

/// A validated legal chess position.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Position {
    board: Board,
}

impl Position {
    /// The standard chess starting position.
    pub fn initial() -> Self {
        Self {
            board: Board::initial(),
        }
    }

    /// Parses a legal FEN (4-field position key or full 6-field FEN).
    pub fn from_fen(fen: &str) -> Result<Self, ChessError> {
        let trimmed = fen.trim();
        let fields: Vec<&str> = trimmed.split(' ').collect();
        if !matches!(fields.len(), 4 | 6) {
            return Err(ChessError::InvalidFen {
                fen: fen.to_owned(),
                detail: format!(
                    "expected 4 or 6 space-separated fields, found {}",
                    fields.len()
                ),
            });
        }
        if fields.len() == 6 && fields[5] == "0" {
            return Err(ChessError::InvalidFen {
                fen: fen.to_owned(),
                detail: "fullmove number must be at least 1".to_owned(),
            });
        }
        let board = Board::from_fen(trimmed).map_err(|err| ChessError::InvalidFen {
            fen: fen.to_owned(),
            detail: err.to_string(),
        })?;
        Ok(Self { board })
    }

    /// The side whose turn it is to move.
    pub fn side_to_move(&self) -> Color {
        self.board.side().into()
    }

    /// Every legal move in this position.
    pub fn legal_moves(&self) -> Vec<Move> {
        movegen::legal::gen_all(&self.board)
            .into_iter()
            .map(|&inner| Move { inner })
            .collect()
    }

    /// Whether there is at least one legal move.
    pub fn has_legal_moves(&self) -> bool {
        self.board.has_legal_moves()
    }

    /// Whether the side to move is in check.
    pub fn is_check(&self) -> bool {
        self.board.is_check()
    }

    /// Whether the side to move is checkmated.
    pub fn is_checkmate(&self) -> bool {
        self.board.is_check() && !self.board.has_legal_moves()
    }

    /// Whether the position is stalemate.
    pub fn is_stalemate(&self) -> bool {
        !self.board.is_check() && !self.board.has_legal_moves()
    }

    /// The full 6-field FEN, with the en passant square normalised to `-` unless a legal en
    /// passant capture exists.
    pub fn fen(&self) -> String {
        let raw = self.board.as_fen();
        let mut parts = raw.split(' ');
        let pieces = parts.next().expect("board");
        let side = parts.next().expect("side");
        let castling = parts.next().expect("castling");
        let ep = parts.next().expect("ep");
        let halfmove = parts.next().expect("halfmove");
        let fullmove = parts.next().expect("fullmove");
        let norm_ep = if ep != "-" && self.has_legal_en_passant() {
            ep
        } else {
            "-"
        };
        format!("{pieces} {side} {castling} {norm_ep} {halfmove} {fullmove}")
    }

    /// The position key: the FEN without the halfmove clock and fullmove number, with the en
    /// passant square normalised to `-` unless a legal en passant capture exists.
    pub fn key(&self) -> String {
        let raw = self.board.as_fen();
        let mut parts = raw.split(' ');
        let pieces = parts.next().expect("board");
        let side = parts.next().expect("side");
        let castling = parts.next().expect("castling");
        let ep = parts.next().expect("ep");
        let norm_ep = if ep != "-" && self.has_legal_en_passant() {
            ep
        } else {
            "-"
        };
        format!("{pieces} {side} {castling} {norm_ep}")
    }

    fn has_legal_en_passant(&self) -> bool {
        self.legal_moves().into_iter().any(Move::is_en_passant)
    }

    /// Parses a legal, unambiguous SAN move in this position.
    pub fn parse_san(&self, san: &str) -> Result<Move, ChessError> {
        let s = san.trim();
        if s.is_empty() {
            return Err(ChessError::InvalidSan {
                san: san.to_owned(),
                detail: "empty move".to_owned(),
            });
        }
        if !s.is_ascii() {
            return Err(ChessError::InvalidSan {
                san: san.to_owned(),
                detail: "SAN moves must be ASCII".to_owned(),
            });
        }
        // Reject owlchess's quirk of treating trailing `x` as checkmate, and guard against its
        // slice underflow on short piece moves such as `"N"` or `"Nf"`.
        let core = s
            .strip_suffix('#')
            .or_else(|| s.strip_suffix("++"))
            .or_else(|| s.strip_suffix('+'))
            .unwrap_or(s);
        if core.is_empty() || core.ends_with('x') {
            return Err(ChessError::InvalidSan {
                san: san.to_owned(),
                detail: "syntax error".to_owned(),
            });
        }
        if matches!(core.as_bytes()[0], b'N' | b'B' | b'R' | b'Q' | b'K') && core.len() < 3 {
            return Err(ChessError::InvalidSan {
                san: san.to_owned(),
                detail: "incomplete piece move".to_owned(),
            });
        }
        let parsed =
            owlchess::moves::san::Move::from_str(s).map_err(|err| ChessError::InvalidSan {
                san: san.to_owned(),
                detail: err.to_string(),
            })?;
        // Disallow UCI coordinate strings (like `e2e4` or `0000`) where SAN is expected.
        if matches!(parsed.data, owlchess::moves::san::Data::Uci(_)) {
            return Err(ChessError::InvalidSan {
                san: san.to_owned(),
                detail: "expected SAN, not coordinate notation".to_owned(),
            });
        }
        let mv = parsed.into_move(&self.board).map_err(|err| match err {
            owlchess::moves::san::IntoMoveError::Ambiguity(_, _) => ChessError::AmbiguousSan {
                san: san.to_owned(),
                position: self.key(),
            },
            other => ChessError::InvalidSan {
                san: san.to_owned(),
                detail: other.to_string(),
            },
        })?;
        if mv.kind() == MoveKind::Null {
            return Err(ChessError::InvalidSan {
                san: san.to_owned(),
                detail: "null move is not legal".to_owned(),
            });
        }
        Ok(Move { inner: mv })
    }

    /// Parses a legal UCI move (such as `e2e4` or `e7e8q`) in this position.
    pub fn parse_uci(&self, uci: &str) -> Result<Move, ChessError> {
        let s = uci.trim();
        if !s.is_ascii() || !matches!(s.len(), 4 | 5) || s == "0000" {
            return Err(ChessError::InvalidUci {
                uci: uci.to_owned(),
                detail: "expected a 4- or 5-character UCI move such as `e2e4` or `e7e8q`"
                    .to_owned(),
            });
        }
        let mv = owlchess::Move::from_uci_legal(s, &self.board).map_err(|err| {
            ChessError::InvalidUci {
                uci: uci.to_owned(),
                detail: err.to_string(),
            }
        })?;
        Ok(Move { inner: mv })
    }

    /// Formats a legal move in this position as canonical SAN.
    pub fn san(&self, mv: Move) -> Result<String, ChessError> {
        let san = mv
            .inner
            .san(&self.board)
            .map_err(|_| ChessError::IllegalMove {
                mv: mv.uci(),
                position: self.key(),
            })?;
        Ok(san.to_string())
    }

    /// Returns the position reached after playing `mv`, failing if `mv` is not legal here.
    pub fn play(&self, mv: Move) -> Result<Self, ChessError> {
        mv.inner
            .validate(&self.board)
            .map_err(|_| ChessError::IllegalMove {
                mv: mv.uci(),
                position: self.key(),
            })?;
        let board = self
            .board
            .make_move(mv.inner)
            .map_err(|_| ChessError::IllegalMove {
                mv: mv.uci(),
                position: self.key(),
            })?;
        Ok(Self { board })
    }
}

/// Whether `sq` is an algebraic square name from `a1` to `h8`.
pub fn is_valid_square(sq: &str) -> bool {
    let bytes = sq.as_bytes();
    bytes.len() == 2 && matches!(bytes[0], b'a'..=b'h') && matches!(bytes[1], b'1'..=b'8')
}

/// Whether `arrow` is two distinct algebraic squares joined together, such as `e2e4`.
pub fn is_valid_arrow(arrow: &str) -> bool {
    arrow.is_ascii()
        && arrow.len() == 4
        && is_valid_square(&arrow[0..2])
        && is_valid_square(&arrow[2..4])
        && arrow[0..2] != arrow[2..4]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_fens_and_keys() {
        let start = Position::initial();
        assert_eq!(start.side_to_move(), Color::White);
        assert_eq!(
            start.key(),
            "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"
        );
        assert_eq!(start.legal_moves().len(), 20);

        // Normalises en passant square when no legal ep capture exists.
        let e4 = start.parse_san("e4").unwrap();
        let after_e4 = start.play(e4).unwrap();
        assert_eq!(
            after_e4.key(),
            "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -"
        );

        // Keeps en passant square when a legal ep capture exists.
        let pos =
            Position::from_fen("rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3")
                .unwrap();
        assert_eq!(
            pos.key(),
            "rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6"
        );

        // Rejects illegal FENs.
        assert!(Position::from_fen("not a fen").is_err());
        assert!(Position::from_fen("8/8/8/8/8/8/8/8 w - - 0 1").is_err()); // no kings
        assert!(Position::from_fen("4k3/8/8/8/8/8/8/4K3 w - - 0").is_err()); // 5 fields
        assert!(Position::from_fen("4k3/8/8/8/8/8/8/4K3 w - - 0 0").is_err()); // fullmove 0
        assert!(Position::from_fen("4k3/8/8/8/8/8/4R3/4K3 w - - 0 1").is_err()); // opponent in check
    }

    #[test]
    fn parses_san_and_uci_safely() {
        let start = Position::initial();
        let nf3 = start.parse_san("Nf3").unwrap();
        assert_eq!(nf3.uci(), "g1f3");
        assert_eq!(start.san(nf3).unwrap(), "Nf3");
        assert_eq!(start.parse_uci("g1f3").unwrap(), nf3);

        // Rejects UCI where SAN is expected, and rejects malformed / short / non-ASCII input
        // without panicking.
        for bad in ["", "N", "Nf", "Nf3x", "e2e4", "0000", "♘f3", "Ke2", "Qxf7+"] {
            assert!(start.parse_san(bad).is_err(), "{bad:?} should fail");
        }
        for bad in ["", "0000", "e2e5", "a1a1", "é1e2", "e2e4q"] {
            assert!(start.parse_uci(bad).is_err(), "{bad:?} should fail");
        }

        // Rejects ambiguous SAN.
        let ambig = Position::from_fen("4k3/8/8/8/8/8/4K3/R6R w - - 0 1").unwrap();
        assert!(matches!(
            ambig.parse_san("Rd1"),
            Err(ChessError::AmbiguousSan { .. })
        ));
        assert!(ambig.parse_san("Rad1").is_ok());

        // Rejects playing a move from another position.
        let after_nf3 = start.play(nf3).unwrap();
        assert!(after_nf3.play(nf3).is_err());
    }

    #[test]
    fn validates_squares_and_arrows() {
        assert!(is_valid_square("a1"));
        assert!(is_valid_square("h8"));
        assert!(!is_valid_square("i1"));
        assert!(!is_valid_square("a9"));
        assert!(!is_valid_square("e"));

        assert!(is_valid_arrow("e2e4"));
        assert!(!is_valid_arrow("e2e2"));
        assert!(!is_valid_arrow("e2e9"));
        assert!(!is_valid_arrow("e2"));
    }
}
