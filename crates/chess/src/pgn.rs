//! PGN reader for whole games: tags and mainline SAN moves, skipping comments, recursive
//! variations and NAGs. Supports multiple games in one file.

use std::collections::BTreeMap;

use thiserror::Error;

use crate::position::{ChessError, Move, Position};

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum PgnError {
    #[error("unterminated PGN tag at byte {0}")]
    UnterminatedTag(usize),
    #[error("malformed PGN tag at byte {0}")]
    MalformedTag(usize),
    #[error("unterminated PGN comment starting at byte {0}")]
    UnterminatedComment(usize),
    #[error("unmatched `(` in PGN variation at byte {0}")]
    UnterminatedVariation(usize),
    #[error("unexpected `)` outside a variation at byte {0}")]
    UnexpectedCloseParen(usize),
    #[error("unexpected `}}` outside a comment at byte {0}")]
    UnexpectedCloseBrace(usize),
}

/// One parsed PGN game: its header tags, mainline SAN moves and termination marker.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PgnGame {
    pub tags: BTreeMap<String, String>,
    pub moves: Vec<String>,
    pub result: Option<String>,
}

impl PgnGame {
    /// The starting position: `[FEN "..."]` if given in the tags, otherwise the standard start.
    pub fn start_position(&self) -> Result<Position, ChessError> {
        match self.tags.get("FEN") {
            Some(fen) => Position::from_fen(fen),
            None => Ok(Position::initial()),
        }
    }

    /// Replays every mainline move from the starting position, returning `(position_before, move)`.
    pub fn replay(&self) -> Result<Vec<(Position, Move)>, ChessError> {
        let mut pos = self.start_position()?;
        let mut played = Vec::with_capacity(self.moves.len());
        for san in &self.moves {
            let mv = pos.parse_san(san)?;
            let next = pos.play(mv)?;
            played.push((pos, mv));
            pos = next;
        }
        Ok(played)
    }
}

/// Parses one or more PGN games from `input`.
pub fn parse(input: &str) -> Result<Vec<PgnGame>, PgnError> {
    let input = input.strip_prefix('\u{feff}').unwrap_or(input);
    let bytes = input.as_bytes();
    let mut games = Vec::new();
    let mut tags: BTreeMap<String, String> = BTreeMap::new();
    let mut moves: Vec<String> = Vec::new();
    let mut in_movetext = false;
    let mut i = 0;

    let flush = |games: &mut Vec<PgnGame>,
                 tags: &mut BTreeMap<String, String>,
                 moves: &mut Vec<String>,
                 in_movetext: &mut bool,
                 result: Option<String>| {
        if !tags.is_empty() || !moves.is_empty() || result.is_some() {
            games.push(PgnGame {
                tags: std::mem::take(tags),
                moves: std::mem::take(moves),
                result,
            });
        }
        *in_movetext = false;
    };

    while i < bytes.len() {
        // Skip whitespace.
        if bytes[i].is_ascii_whitespace() {
            i += 1;
            continue;
        }
        // Escape line starting with `%` at column 0.
        if bytes[i] == b'%' && (i == 0 || bytes[i - 1] == b'\n') {
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        // Rest-of-line `;` comment.
        if bytes[i] == b';' {
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        // Brace comment `{ ... }`.
        if bytes[i] == b'{' {
            let start = i;
            i += 1;
            while i < bytes.len() && bytes[i] != b'}' {
                i += 1;
            }
            if i >= bytes.len() {
                return Err(PgnError::UnterminatedComment(start));
            }
            i += 1;
            continue;
        }
        // Recursive variation `( ... )`, respecting comments inside variations.
        if bytes[i] == b'(' {
            let start = i;
            let mut depth = 1usize;
            i += 1;
            while i < bytes.len() && depth > 0 {
                match bytes[i] {
                    b'{' => {
                        let cstart = i;
                        i += 1;
                        while i < bytes.len() && bytes[i] != b'}' {
                            i += 1;
                        }
                        if i >= bytes.len() {
                            return Err(PgnError::UnterminatedComment(cstart));
                        }
                        i += 1;
                    }
                    b';' => {
                        while i < bytes.len() && bytes[i] != b'\n' {
                            i += 1;
                        }
                    }
                    b'(' => {
                        depth += 1;
                        i += 1;
                    }
                    b')' => {
                        depth -= 1;
                        i += 1;
                    }
                    _ => i += 1,
                }
            }
            if depth != 0 {
                return Err(PgnError::UnterminatedVariation(start));
            }
            continue;
        }
        if bytes[i] == b')' {
            return Err(PgnError::UnexpectedCloseParen(i));
        }
        if bytes[i] == b'}' {
            return Err(PgnError::UnexpectedCloseBrace(i));
        }
        // Tag pair `[Name "Value"]`.
        if bytes[i] == b'[' {
            if in_movetext {
                flush(&mut games, &mut tags, &mut moves, &mut in_movetext, None);
            }
            let (name, value, next) = parse_tag(input, i)?;
            tags.insert(name, value);
            i = next;
            continue;
        }

        // Movetext token.
        in_movetext = true;
        let start = i;
        while i < bytes.len()
            && !bytes[i].is_ascii_whitespace()
            && !matches!(bytes[i], b'{' | b'}' | b'(' | b')' | b';' | b'[')
        {
            i += 1;
        }
        assert!(i > start, "a movetext token can't be empty");
        let token = &input[start..i];
        if is_result_token(token) {
            flush(
                &mut games,
                &mut tags,
                &mut moves,
                &mut in_movetext,
                Some(token.to_owned()),
            );
            continue;
        }
        // Skip NAGs like `$1`, `$142`.
        if token.starts_with('$') && token[1..].bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        // Strip leading move numbers such as `1.`, `12...`, or glued `1.e4` / `1...c5`.
        let rest = strip_move_number(token);
        if rest.is_empty() {
            continue;
        }
        // Strip trailing annotation glyphs (`!`, `?`).
        let san = rest.trim_end_matches(['!', '?']);
        if !san.is_empty() {
            moves.push(san.to_owned());
        }
    }

    flush(&mut games, &mut tags, &mut moves, &mut in_movetext, None);
    Ok(games)
}

fn parse_tag(input: &str, start: usize) -> Result<(String, String, usize), PgnError> {
    let bytes = input.as_bytes();
    let mut i = start + 1;
    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    let name_start = i;
    while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'"' && bytes[i] != b']'
    {
        i += 1;
    }
    let name = &input[name_start..i];
    if name.is_empty() {
        return Err(PgnError::MalformedTag(start));
    }
    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    if i >= bytes.len() || bytes[i] != b'"' {
        return Err(PgnError::MalformedTag(start));
    }
    i += 1; // opening quote
    let mut value = String::new();
    let mut closed_quote = false;
    while i < bytes.len() {
        if bytes[i] == b'\\' && i + 1 < bytes.len() {
            value.push(bytes[i + 1] as char);
            i += 2;
            continue;
        }
        if bytes[i] == b'"' {
            closed_quote = true;
            i += 1;
            break;
        }
        let ch = input[i..]
            .chars()
            .next()
            .ok_or(PgnError::UnterminatedTag(start))?;
        value.push(ch);
        i += ch.len_utf8();
    }
    if !closed_quote {
        return Err(PgnError::UnterminatedTag(start));
    }
    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    if i >= bytes.len() || bytes[i] != b']' {
        return Err(PgnError::UnterminatedTag(start));
    }
    Ok((name.to_owned(), value, i + 1))
}

fn is_result_token(token: &str) -> bool {
    matches!(token, "1-0" | "0-1" | "1/2-1/2" | "*")
}

fn strip_move_number(token: &str) -> &str {
    let bytes = token.as_bytes();
    let mut i = 0;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i > 0 && i < bytes.len() && bytes[i] == b'.' {
        while i < bytes.len() && bytes[i] == b'.' {
            i += 1;
        }
        return &token[i..];
    }
    // Standalone ellipsis `...`
    if token.bytes().all(|b| b == b'.') {
        return "";
    }
    token
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_multiple_games_skipping_comments_variations_and_nags() {
        let pgn = r#"
[Event "Sample 1"]
[White "Player A"]
[Black "Player B"]
[Result "1-0"]

1. e4 {King's pawn opening} e5 (1... c5 {Sicilian (with parens!)} 2. Nf3 (2. Nc3))
2. Qh5! $1 Nc6? ; line comment with 2... Nf6
3. Bc4 Nf6?? 4. Qxf7# 1-0

[Event "Sample 2"]
[FEN "6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 1"]
[Result "1-0"]

1.Re8# 1-0
"#;
        let games = parse(pgn).unwrap();
        assert_eq!(games.len(), 2);

        assert_eq!(
            games[0].tags.get("Event").map(String::as_str),
            Some("Sample 1")
        );
        assert_eq!(
            games[0].moves,
            vec!["e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6", "Qxf7#"]
        );
        assert_eq!(games[0].result.as_deref(), Some("1-0"));
        assert_eq!(games[0].replay().unwrap().len(), 7);

        assert_eq!(games[1].moves, vec!["Re8#"]);
        let replayed = games[1].replay().unwrap();
        assert_eq!(replayed.len(), 1);
        assert_eq!(replayed[0].1.uci(), "e1e8");
    }

    #[test]
    fn rejects_broken_pgn() {
        assert!(matches!(
            parse("1. e4 {unterminated"),
            Err(PgnError::UnterminatedComment(_))
        ));
        assert!(matches!(
            parse("1. e4 (1. d4"),
            Err(PgnError::UnterminatedVariation(_))
        ));
        assert!(matches!(
            parse("1. e4 )"),
            Err(PgnError::UnexpectedCloseParen(_))
        ));
        // Comments don't nest, so the first `}` ends this one.
        assert!(matches!(
            parse("1. e4 {a {nested} comment} e5 1-0"),
            Err(PgnError::UnexpectedCloseBrace(_))
        ));
        assert!(matches!(
            parse("[White \"A\"]\n[Black \"B"),
            Err(PgnError::UnterminatedTag(_))
        ));
    }
}
