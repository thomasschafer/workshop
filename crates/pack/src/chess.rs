//! Chess items (`kind = "chess"` and `kind = "chess-play"`), fenced `chess` Markdown blocks,
//! and pack-check verification against `chess-evaluations.json`.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use workshop_chess::evaluations::{best_moves, move_verdict};
use workshop_chess::{
    Color, Evaluations, Position, PositionEval, Strength, Verdict, is_valid_arrow, is_valid_square,
    puzzle_seed,
};

use crate::lesson::{CHOICES, CheckKind, Lesson};

/// The generated evaluation lockfile at a pack's root.
pub const EVALUATIONS_FILE: &str = "chess-evaluations.json";

/// Minimum number of positions in a `pool` chess item.
pub const MIN_POOL_POSITIONS: usize = 5;

/// Maximum number of `Best` moves allowed in a position checked with `goal = "best"`.
pub const MAX_BEST_MOVES: usize = 3;

/// Parsed content of a `kind = "chess"` item.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Chess {
    pub shape: ChessShape,
    pub explanation: String,
    pub hint: Option<String>,
}

/// One of the three shapes a `kind = "chess"` item can take.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ChessShape {
    /// A line to play on the board: learner moves first (after optional `setup`), alternating
    /// with replies, ending on the learner's move.
    Line(ChessLine),
    /// A multiple-choice question about a position.
    Choice(ChessChoice),
    /// A CSV pool of rated positions sharing one pattern (Lichess puzzle format).
    Pool(ChessPool),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ChessLine {
    /// The position before `setup`.
    pub fen: String,
    /// Optional opponent move played first so the learner sees it, in SAN.
    pub setup: Option<String>,
    /// UCI of `setup`, if present.
    pub setup_uci: Option<String>,
    /// The learner's side (side to move after `setup`).
    pub side: Color,
    /// Mainline SAN moves, learner first, alternating replies, ending on the learner's move.
    pub moves: Vec<String>,
    /// Matching UCI moves for [`Self::moves`].
    pub moves_uci: Vec<String>,
    pub goal: ChessGoal,
    /// For each learner ply (up to `(moves.len() + 1) / 2`), additional accepted SAN moves.
    pub accept: Vec<Vec<String>>,
    /// Matching UCI moves for [`Self::accept`].
    pub accept_uci: Vec<Vec<String>>,
    /// For `goal = "idea"`, allows line and accepted moves worse than Good.
    pub gambit: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ChessChoice {
    /// The position before `setup`.
    pub fen: String,
    /// Optional opponent move played first, in SAN.
    pub setup: Option<String>,
    /// UCI of `setup`, if present.
    pub setup_uci: Option<String>,
    /// Side to move after `setup` (board perspective).
    pub side: Color,
    pub choices: Vec<String>,
    /// The right choice, counting from 0.
    pub answer: usize,
    /// When every choice is a SAN move, the matching UCI moves in choice order.
    #[serde(skip)]
    pub choice_ucis: Option<Vec<String>>,
}

impl ChessChoice {
    /// The position the learner is asked about (after `setup`, if present).
    pub fn position_after_setup(&self) -> Position {
        let pos = Position::from_fen(&self.fen).expect("validated on parse");
        match &self.setup_uci {
            Some(setup_uci) => {
                let mv = pos.parse_uci(setup_uci).expect("validated on parse");
                pos.play(mv).expect("validated on parse")
            }
            None => pos,
        }
    }

    /// Whether every choice is a move, so the position needs evaluations in
    /// `chess-evaluations.json`.
    pub fn needs_evaluation(&self) -> bool {
        self.choice_ucis.is_some()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChessPool {
    /// Relative CSV path inside the item's directory.
    pub file: String,
    pub positions: Vec<PoolPosition>,
}

/// One rated puzzle in a pool CSV (`id,fen,moves,rating`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PoolPosition {
    pub id: String,
    /// Position before `moves[0]`.
    pub fen: String,
    /// UCI moves: opponent's setup move first, then learner/reply alternating, ending on learner.
    pub moves: Vec<String>,
    pub rating: u16,
}

/// What counts as a right move on a `chess` line item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ChessGoal {
    /// Any move with verdict Best.
    Best,
    /// Only the line's move or an accepted one; other sound moves are tried again.
    Idea,
    /// Any move with verdict Best or Good.
    Sound,
}

/// What counts as a right move on a lesson move check (`best` or `idea` only).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum MoveCheckGoal {
    Best,
    Idea,
}

/// What the learner aims for in a `kind = "chess-play"` item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PlayAim {
    Win,
    Draw,
    Sound,
}

/// Parsed content of a `kind = "chess-play"` item: a position to play out against the engine.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ChessPlay {
    pub fen: String,
    pub side: Color,
    pub aim: PlayAim,
    pub strength: Strength,
    /// For `sound`: moves to play without a Mistake or worse. For `win`/`draw`: move limit.
    pub moves: u32,
    pub explanation: String,
    pub hint: Option<String>,
}

/// A validated fenced ```` ```chess ```` diagram block embedded in Markdown.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChessBlock {
    pub fen: String,
    pub moves: Vec<String>,
    pub view: Option<Color>,
    pub arrows: Vec<String>,
    pub squares: Vec<String>,
    pub caption: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ChessFields {
    fen: Option<String>,
    setup: Option<String>,
    moves: Option<Vec<String>>,
    goal: Option<ChessGoal>,
    #[serde(default)]
    accept: Vec<Vec<String>>,
    #[serde(default)]
    gambit: bool,
    choices: Option<Vec<String>>,
    answer: Option<usize>,
    pool: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ChessPlayFields {
    fen: String,
    side: Color,
    aim: PlayAim,
    strength: Strength,
    moves: u32,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawChessBlock {
    fen: Option<String>,
    #[serde(default)]
    moves: Vec<String>,
    view: Option<Color>,
    #[serde(default)]
    arrows: Vec<String>,
    #[serde(default)]
    squares: Vec<String>,
    caption: Option<String>,
}

impl Chess {
    pub(crate) fn new(
        fields: ChessFields,
        explanation: String,
        hint: Option<String>,
        read: &dyn Fn(&str) -> Result<String, String>,
    ) -> Result<Self, String> {
        let has_pool = fields.pool.is_some();
        let has_choices = fields.choices.is_some() || fields.answer.is_some();
        let has_line = fields.moves.is_some()
            || fields.goal.is_some()
            || !fields.accept.is_empty()
            || fields.gambit;

        let shape = match (has_pool, has_choices, has_line) {
            (true, false, false) => {
                if fields.fen.is_some() || fields.setup.is_some() {
                    return Err("a chess pool item takes `pool`, not `fen` or `setup`".to_owned());
                }
                let file = fields.pool.expect("checked");
                let text = read(&file)?;
                let positions = parse_pool_csv(&file, &text)?;
                ChessShape::Pool(ChessPool { file, positions })
            }
            (false, true, false) => {
                let fen = fields
                    .fen
                    .ok_or_else(|| "a chess question needs a `fen`".to_owned())?;
                let choices = fields.choices.ok_or_else(|| {
                    "a chess question with `answer` also needs `choices`".to_owned()
                })?;
                let answer = fields.answer.ok_or_else(|| {
                    "a chess question with `choices` also needs `answer`".to_owned()
                })?;
                let (pos_after_setup, setup, setup_uci) = parse_fen_and_setup(&fen, fields.setup)?;
                let (choices, answer) = validate_choices(choices, answer)?;
                let mut ucis = Vec::with_capacity(choices.len());
                for (i, choice) in choices.iter().enumerate() {
                    if let Some(san) = extract_choice_san(choice) {
                        let mv = pos_after_setup
                            .parse_san(san)
                            .map_err(|err| format!("in choice {} ({choice:?}): {err}", i + 1))?;
                        ucis.push(mv.uci());
                    }
                }
                let choice_ucis = (ucis.len() == choices.len()).then_some(ucis);
                ChessShape::Choice(ChessChoice {
                    fen: fen.trim().to_owned(),
                    setup,
                    setup_uci,
                    side: pos_after_setup.side_to_move(),
                    choices,
                    answer,
                    choice_ucis,
                })
            }
            (false, false, true) => {
                let fen = fields
                    .fen
                    .ok_or_else(|| "a chess line item needs a `fen`".to_owned())?;
                let moves = fields
                    .moves
                    .ok_or_else(|| "a chess line item needs `moves`".to_owned())?;
                let goal = fields.goal.ok_or_else(|| {
                    "a chess line item needs `goal` (\"best\", \"idea\" or \"sound\")".to_owned()
                })?;
                if fields.gambit && goal != ChessGoal::Idea {
                    return Err(
                        "`gambit = true` can only be used with `goal = \"idea\"`".to_owned()
                    );
                }
                if moves.is_empty() {
                    return Err("`moves` must list at least one move".to_owned());
                }
                if moves.len().is_multiple_of(2) {
                    return Err(
                        "`moves` starts and ends on the learner's move, so it must have an odd number of moves"
                            .to_owned(),
                    );
                }
                let (mut pos, setup, setup_uci) = parse_fen_and_setup(&fen, fields.setup)?;
                let side = pos.side_to_move();

                let learner_plies = moves.len().div_ceil(2);
                if fields.accept.len() > learner_plies {
                    return Err(format!(
                        "`accept` has {} entries, but the learner only makes {learner_plies} {}",
                        fields.accept.len(),
                        if learner_plies == 1 { "move" } else { "moves" }
                    ));
                }

                let mut moves_san = Vec::with_capacity(moves.len());
                let mut moves_uci = Vec::with_capacity(moves.len());
                let mut accept_san: Vec<Vec<String>> = Vec::with_capacity(fields.accept.len());
                let mut accept_uci: Vec<Vec<String>> = Vec::with_capacity(fields.accept.len());

                for (ply, raw_move) in moves.iter().enumerate() {
                    let mv = pos
                        .parse_san(raw_move)
                        .map_err(|err| format!("in moves[{}]: {err}", ply + 1))?;
                    let uci = mv.uci();

                    if ply.is_multiple_of(2)
                        && let Some(alts) = fields.accept.get(ply / 2)
                    {
                        let mut seen = BTreeSet::new();
                        seen.insert(uci.clone());
                        let mut alt_sans = Vec::with_capacity(alts.len());
                        let mut alt_ucis = Vec::with_capacity(alts.len());
                        for alt in alts {
                            let alt_mv = pos.parse_san(alt).map_err(|err| {
                                format!("in accept[{}] ({alt:?}): {err}", ply / 2 + 1)
                            })?;
                            let alt_uci = alt_mv.uci();
                            if !seen.insert(alt_uci.clone()) {
                                return Err(format!(
                                    "in accept[{}]: {alt:?} repeats a move already listed at this ply",
                                    ply / 2 + 1
                                ));
                            }
                            alt_sans.push(alt.trim().to_owned());
                            alt_ucis.push(alt_uci);
                        }
                        accept_san.push(alt_sans);
                        accept_uci.push(alt_ucis);
                    }

                    pos = pos
                        .play(mv)
                        .map_err(|err| format!("playing moves[{}]: {err}", ply + 1))?;
                    moves_san.push(raw_move.trim().to_owned());
                    moves_uci.push(uci);
                }

                ChessShape::Line(ChessLine {
                    fen: fen.trim().to_owned(),
                    setup,
                    setup_uci,
                    side,
                    moves: moves_san,
                    moves_uci,
                    goal,
                    accept: accept_san,
                    accept_uci,
                    gambit: fields.gambit,
                })
            }
            (false, false, false) => {
                return Err(
                    "a chess item must be a line (`fen`, `moves`, `goal`), a question (`fen`, `choices`, `answer`), or a pool (`pool`)"
                        .to_owned(),
                );
            }
            _ => {
                return Err(
                    "a chess item can only be one shape: a line (`moves`, `goal`), a question (`choices`, `answer`), or a pool (`pool`), not a mix"
                        .to_owned(),
                );
            }
        };

        Ok(Self {
            shape,
            explanation,
            hint,
        })
    }

    /// Every position where the learner moves (or chooses between moves) in this item.
    pub fn learner_positions(&self) -> Vec<Position> {
        match &self.shape {
            ChessShape::Line(line) => line
                .learner_positions()
                .into_iter()
                .map(|(pos, _, _)| pos)
                .collect(),
            ChessShape::Choice(choice) => {
                if choice.needs_evaluation() {
                    vec![choice.position_after_setup()]
                } else {
                    Vec::new()
                }
            }
            ChessShape::Pool(pool) => pool
                .positions
                .iter()
                .flat_map(|p| p.learner_positions().into_iter().map(|(pos, _)| pos))
                .collect(),
        }
    }
}

impl ChessLine {
    /// Every `(position, main_uci, accept_ucis)` where the learner moves in this line.
    pub fn learner_positions(&self) -> Vec<(Position, String, Vec<String>)> {
        let mut pos = Position::from_fen(&self.fen).expect("validated on parse");
        if let Some(setup_uci) = &self.setup_uci {
            let mv = pos.parse_uci(setup_uci).expect("validated on parse");
            pos = pos.play(mv).expect("validated on parse");
        }
        let mut out = Vec::with_capacity(self.moves_uci.len().div_ceil(2));
        for (ply, uci) in self.moves_uci.iter().enumerate() {
            let mv = pos.parse_uci(uci).expect("validated on parse");
            if ply.is_multiple_of(2) {
                let alts = self.accept_uci.get(ply / 2).cloned().unwrap_or_default();
                out.push((pos.clone(), uci.clone(), alts));
            }
            pos = pos.play(mv).expect("validated on parse");
        }
        out
    }
}

impl PoolPosition {
    /// The stable 52-bit hash of [`Self::id`], recorded as an attempt's `seed`.
    pub fn seed(&self) -> u64 {
        puzzle_seed(&self.id)
    }

    /// Every `(position, main_uci)` where the learner moves in this pool puzzle.
    pub fn learner_positions(&self) -> Vec<(Position, String)> {
        let mut pos = Position::from_fen(&self.fen).expect("validated on parse");
        let mut out = Vec::with_capacity(self.moves.len() / 2);
        for (ply, uci) in self.moves.iter().enumerate() {
            let mv = pos.parse_uci(uci).expect("validated on parse");
            if ply % 2 == 1 {
                out.push((pos.clone(), uci.clone()));
            }
            pos = pos.play(mv).expect("validated on parse");
        }
        out
    }
}

impl ChessPlay {
    pub(crate) fn new(
        fields: ChessPlayFields,
        explanation: String,
        hint: Option<String>,
    ) -> Result<Self, String> {
        let pos = Position::from_fen(&fields.fen).map_err(|err| err.to_string())?;
        if !pos.has_legal_moves() {
            return Err("a chess-play position must have at least one legal move".to_owned());
        }
        if fields.moves == 0 {
            return Err("`moves` should be at least 1".to_owned());
        }
        Ok(Self {
            fen: fields.fen.trim().to_owned(),
            side: fields.side,
            aim: fields.aim,
            strength: fields.strength,
            moves: fields.moves,
            explanation,
            hint,
        })
    }

    pub fn summary(&self) -> String {
        let strength = match self.strength {
            Strength::Full => "full strength".to_owned(),
            Strength::Elo(elo) => format!("Elo {elo}"),
        };
        let aim = match self.aim {
            PlayAim::Win => "win",
            PlayAim::Draw => "draw",
            PlayAim::Sound => "play soundly",
        };
        format!(
            "a chess-play position as {} to {aim} against {strength}",
            self.side
        )
    }
}

/// Parses `fen` and optional SAN `setup`, returning `(position_after_setup, setup_san, setup_uci)`.
pub(crate) fn parse_fen_and_setup(
    fen: &str,
    setup: Option<String>,
) -> Result<(Position, Option<String>, Option<String>), String> {
    let pos = Position::from_fen(fen).map_err(|err| err.to_string())?;
    match setup {
        None => Ok((pos, None, None)),
        Some(raw) => {
            let mv = pos
                .parse_san(&raw)
                .map_err(|err| format!("in `setup`: {err}"))?;
            let uci = mv.uci();
            let after = pos.play(mv).map_err(|err| format!("in `setup`: {err}"))?;
            Ok((after, Some(raw.trim().to_owned()), Some(uci)))
        }
    }
}

fn validate_choices(choices: Vec<String>, answer: usize) -> Result<(Vec<String>, usize), String> {
    if !CHOICES.contains(&choices.len()) {
        return Err(format!(
            "`choices` should have between {} and {} options, not {}",
            CHOICES.start(),
            CHOICES.end(),
            choices.len()
        ));
    }
    let mut cleaned = Vec::with_capacity(choices.len());
    for choice in choices {
        let text = choice.trim().to_owned();
        if text.is_empty() {
            return Err("a choice is empty".to_owned());
        }
        cleaned.push(text);
    }
    if !(1..=cleaned.len()).contains(&answer) {
        return Err(format!(
            "`answer` counts from 1, so from 1 to {}, not {answer}",
            cleaned.len()
        ));
    }
    Ok((cleaned, answer - 1))
}

fn parse_pool_csv(file: &str, text: &str) -> Result<Vec<PoolPosition>, String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut lines = text
        .lines()
        .enumerate()
        .filter(|(_, line)| !line.trim().is_empty());
    let Some((_, header)) = lines.next() else {
        return Err(format!(
            "{file:?} is empty; expected header `id,fen,moves,rating`"
        ));
    };
    if header.trim() != "id,fen,moves,rating" {
        return Err(format!(
            "{file:?} should start with header `id,fen,moves,rating`, not {:?}",
            header.trim()
        ));
    }
    let mut positions = Vec::new();
    let mut seen_ids = BTreeSet::new();
    for (line_idx, raw_line) in lines {
        let line_no = line_idx + 1;
        let cols: Vec<&str> = raw_line.split(',').collect();
        if cols.len() != 4 {
            return Err(format!(
                "{file}:{line_no}: expected 4 comma-separated columns (`id,fen,moves,rating`), found {}",
                cols.len()
            ));
        }
        let id = cols[0].trim();
        let fen = cols[1].trim();
        let moves_str = cols[2].trim();
        let rating_str = cols[3].trim();
        if id.is_empty() {
            return Err(format!("{file}:{line_no}: empty puzzle id"));
        }
        if !seen_ids.insert(id.to_owned()) {
            return Err(format!("{file}:{line_no}: duplicate puzzle id {id:?}"));
        }
        let rating: u16 = rating_str.parse().map_err(|_| {
            format!("{file}:{line_no}: rating {rating_str:?} should be a positive integer")
        })?;
        if rating == 0 {
            return Err(format!("{file}:{line_no}: rating should be positive"));
        }
        let mut pos =
            Position::from_fen(fen).map_err(|err| format!("{file}:{line_no} ({id}): {err}"))?;
        let raw_moves: Vec<&str> = moves_str.split_whitespace().collect();
        if raw_moves.len() < 2 || !raw_moves.len().is_multiple_of(2) {
            return Err(format!(
                "{file}:{line_no} ({id}): `moves` must have an even number of UCI moves (at least 2: opponent setup then learner's move)"
            ));
        }
        let mut moves = Vec::with_capacity(raw_moves.len());
        for (ply, uci) in raw_moves.iter().enumerate() {
            let mv = pos
                .parse_uci(uci)
                .map_err(|err| format!("{file}:{line_no} ({id}), move {}: {err}", ply + 1))?;
            pos = pos
                .play(mv)
                .map_err(|err| format!("{file}:{line_no} ({id}), move {}: {err}", ply + 1))?;
            moves.push(mv.uci());
        }
        positions.push(PoolPosition {
            id: id.to_owned(),
            fen: fen.to_owned(),
            moves,
            rating,
        });
    }
    if positions.len() < MIN_POOL_POSITIONS {
        return Err(format!(
            "{file:?} has only {} {}, and a pool needs at least {MIN_POOL_POSITIONS}",
            positions.len(),
            if positions.len() == 1 {
                "position"
            } else {
                "positions"
            }
        ));
    }
    Ok(positions)
}

/// Finds and validates every fenced ```` ```chess ```` (or `~~~chess`) block in `markdown`.
pub fn validate_chess_blocks(markdown: &str) -> Result<Vec<ChessBlock>, String> {
    let mut blocks = Vec::new();
    let mut in_fence: Option<(char, usize, bool)> = None; // (ch, len, is_chess)
    let mut body = String::new();
    for line in markdown.lines() {
        let trimmed = line.trim_start();
        if let Some((ch, len, is_chess)) = in_fence {
            let closing_len = trimmed.bytes().take_while(|&b| b == ch as u8).count();
            if closing_len >= len && trimmed[closing_len..].trim().is_empty() {
                if is_chess {
                    blocks.push(parse_chess_block(&body)?);
                    body.clear();
                }
                in_fence = None;
                continue;
            }
            if is_chess {
                body.push_str(line);
                body.push('\n');
            }
            continue;
        }
        if let Some((ch, len, info)) = opening_fence(trimmed) {
            let is_chess = info == "chess";
            in_fence = Some((ch, len, is_chess));
            if is_chess {
                body.clear();
            }
        }
    }
    if let Some((_, _, true)) = in_fence {
        return Err("unclosed ```chess block".to_owned());
    }
    Ok(blocks)
}

pub(crate) fn opening_fence(trimmed: &str) -> Option<(char, usize, &str)> {
    let ch = trimmed.chars().next()?;
    if ch != '`' && ch != '~' {
        return None;
    }
    let len = trimmed.bytes().take_while(|&b| b == ch as u8).count();
    if len < 3 {
        return None;
    }
    let info = trimmed[len..].trim();
    // Backtick fences cannot contain backticks in their info string (CommonMark).
    if ch == '`' && info.contains('`') {
        return None;
    }
    Some((ch, len, info))
}

fn parse_chess_block(body: &str) -> Result<ChessBlock, String> {
    let raw: RawChessBlock =
        toml::from_str(body).map_err(|err| format!("in ```chess block: {err}"))?;
    let mut pos = match &raw.fen {
        Some(fen) => Position::from_fen(fen).map_err(|err| format!("in ```chess block: {err}"))?,
        None => Position::initial(),
    };
    let start_fen = pos.fen();
    let mut moves = Vec::with_capacity(raw.moves.len());
    for (i, san) in raw.moves.iter().enumerate() {
        let mv = pos
            .parse_san(san)
            .map_err(|err| format!("in ```chess block, moves[{}]: {err}", i + 1))?;
        pos = pos
            .play(mv)
            .map_err(|err| format!("in ```chess block, moves[{}]: {err}", i + 1))?;
        moves.push(san.trim().to_owned());
    }
    for arrow in &raw.arrows {
        if !is_valid_arrow(arrow) {
            return Err(format!(
                "in ```chess block: arrow {arrow:?} should be two distinct squares such as \"e2e4\""
            ));
        }
    }
    for square in &raw.squares {
        if !is_valid_square(square) {
            return Err(format!(
                "in ```chess block: square {square:?} should be a square from a1 to h8"
            ));
        }
    }
    Ok(ChessBlock {
        fen: start_fen,
        moves,
        view: raw.view,
        arrows: raw.arrows,
        squares: raw.squares,
        caption: raw.caption,
    })
}

/// Verifies `pos` is in `evaluations` with exactly its legal moves.
pub fn check_position_eval<'a>(
    pos: &Position,
    evaluations: Option<&'a Evaluations>,
) -> Result<&'a PositionEval, String> {
    let Some(evals) = evaluations else {
        return Err(format!(
            "{EVALUATIONS_FILE} is missing; run `workshop pack analyse` to make it"
        ));
    };
    let key = pos.key();
    let Some(eval) = evals.positions.get(&key) else {
        return Err(format!(
            "position {key:?} isn't in {EVALUATIONS_FILE}; run `workshop pack analyse` to update it"
        ));
    };
    let legal: BTreeSet<String> = pos.legal_moves().into_iter().map(|m| m.uci()).collect();
    let stored: BTreeSet<String> = eval.keys().cloned().collect();
    if legal != stored {
        return Err(format!(
            "{EVALUATIONS_FILE} for {key:?} is stale (its moves don't match the legal moves); run `workshop pack analyse` to update it"
        ));
    }
    Ok(eval)
}

/// Checks a `kind = "chess"` item against `evaluations` and validates any moves mentioned in
/// backticks in its prompt, explanation, hint or choices. Returns `(outcome, warnings)` (moves
/// in a pool's explanation are warned about rather than failed).
pub fn check_chess(
    prompt: &str,
    chess: &Chess,
    evaluations: Option<&Evaluations>,
) -> (Result<String, String>, Vec<String>) {
    let mut warnings = Vec::new();
    let summary = match &chess.shape {
        ChessShape::Choice(choice) => {
            if let Some(ucis) = &choice.choice_ucis {
                let pos = choice.position_after_setup();
                let eval = match check_position_eval(&pos, evaluations) {
                    Ok(eval) => eval,
                    Err(err) => return (Err(err), warnings),
                };
                let answer_uci = &ucis[choice.answer];
                let Some(answer_verdict) = move_verdict(eval, answer_uci) else {
                    return (
                        Err(format!(
                            "answer choice {} ({:?}) missing from {EVALUATIONS_FILE}",
                            choice.answer + 1,
                            choice.choices[choice.answer]
                        )),
                        warnings,
                    );
                };
                if !answer_verdict.is_sound() {
                    return (
                        Err(format!(
                            "answer choice {} ({:?}) is {answer_verdict:?}, not Best or Good",
                            choice.answer + 1,
                            choice.choices[choice.answer]
                        )),
                        warnings,
                    );
                }
                for (i, uci) in ucis.iter().enumerate() {
                    if i == choice.answer {
                        continue;
                    }
                    let Some(v) = move_verdict(eval, uci) else {
                        return (
                            Err(format!(
                                "choice {} ({:?}) missing from {EVALUATIONS_FILE}",
                                i + 1,
                                choice.choices[i]
                            )),
                            warnings,
                        );
                    };
                    if v.is_sound() {
                        return (
                            Err(format!(
                                "choice {} ({:?}) is {v:?}, not worse than Good (distractors in a move question must be worse than Good)",
                                i + 1,
                                choice.choices[i]
                            )),
                            warnings,
                        );
                    }
                }
            }
            format!("a chess question with {} choices", choice.choices.len())
        }
        ChessShape::Line(line) => {
            let plies = line.learner_positions();
            for (i, (pos, main_uci, accept_ucis)) in plies.iter().enumerate() {
                let eval = match check_position_eval(pos, evaluations) {
                    Ok(eval) => eval,
                    Err(err) => return (Err(err), warnings),
                };
                let context = format!("move {}", i * 2 + 1);
                if let Err(err) = check_moves_against_goal(
                    &context,
                    eval,
                    main_uci,
                    accept_ucis,
                    line.goal,
                    line.gambit,
                ) {
                    return (Err(err), warnings);
                }
            }
            let moves_word = if plies.len() == 1 { "move" } else { "moves" };
            format!(
                "a chess line ({} learner {moves_word}, goal {:?})",
                plies.len(),
                line.goal
            )
        }
        ChessShape::Pool(pool) => {
            let mut errors = Vec::new();
            let mut checked_positions = 0usize;
            for puzzle in &pool.positions {
                for (i, (pos, main_uci)) in puzzle.learner_positions().into_iter().enumerate() {
                    checked_positions += 1;
                    match check_position_eval(&pos, evaluations) {
                        Err(err) => errors.push(format!("pool {}: {err}", puzzle.id)),
                        Ok(eval) => {
                            let context = format!("pool {} move {}", puzzle.id, i * 2 + 2);
                            if let Err(err) = check_moves_against_goal(
                                &context,
                                eval,
                                &main_uci,
                                &[],
                                ChessGoal::Best,
                                false,
                            ) {
                                errors.push(err);
                            }
                        }
                    }
                }
            }
            if !errors.is_empty() {
                return (Err(errors.join("; ")), warnings);
            }
            format!(
                "a chess pool of {} positions ({checked_positions} learner moves checked)",
                pool.positions.len()
            )
        }
    };

    let positions = chess_item_positions(prompt, chess, evaluations);
    let mut prose_errors = Vec::new();
    check_text_moves("prompt", prompt, &positions, &mut prose_errors);
    if let Some(hint) = &chess.hint {
        check_text_moves("hint", hint, &positions, &mut prose_errors);
    }
    match &chess.shape {
        ChessShape::Pool(_) => {
            // A pool's explanation is about the pattern rather than one puzzle, so moves in it
            // are only warned about.
            check_text_moves("explanation", &chess.explanation, &positions, &mut warnings);
        }
        ChessShape::Line(_) => {
            check_text_moves(
                "explanation",
                &chess.explanation,
                &positions,
                &mut prose_errors,
            );
        }
        ChessShape::Choice(choice) => {
            check_text_moves(
                "explanation",
                &chess.explanation,
                &positions,
                &mut prose_errors,
            );
            for (i, choice_text) in choice.choices.iter().enumerate() {
                check_text_moves(
                    &format!("choice {}", i + 1),
                    choice_text,
                    &positions,
                    &mut prose_errors,
                );
            }
        }
    }
    if !prose_errors.is_empty() {
        return (Err(prose_errors.join("; ")), warnings);
    }
    (Ok(summary), warnings)
}

/// Checks a `kind = "chess-play"` item, validating backticked moves in its prose.
pub fn check_chess_play(prompt: &str, play: &ChessPlay) -> Result<String, String> {
    let mut positions = BTreeMap::new();
    let start = Position::from_fen(&play.fen).expect("validated on parse");
    positions.insert(start.key(), start);
    for text in [
        Some(prompt),
        Some(play.explanation.as_str()),
        play.hint.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        add_chess_block_positions(text, &mut positions);
    }
    let list: Vec<Position> = positions.into_values().collect();
    let mut errors = Vec::new();
    check_text_moves("prompt", prompt, &list, &mut errors);
    check_text_moves("explanation", &play.explanation, &list, &mut errors);
    if let Some(hint) = &play.hint {
        check_text_moves("hint", hint, &list, &mut errors);
    }
    if !errors.is_empty() {
        return Err(errors.join("; "));
    }
    Ok(play.summary())
}

/// Checks backticked moves in a lesson that shows at least one chess position (via ```` ```chess ````
/// blocks or move checks). Lessons with no chess content are left alone.
pub fn check_lesson_chess_prose(
    prompt: &str,
    lesson: &Lesson,
    evaluations: Option<&Evaluations>,
) -> Vec<String> {
    let mut positions = BTreeMap::new();
    add_chess_block_positions(prompt, &mut positions);
    if let Some(explain) = &lesson.explain {
        add_chess_block_positions(&explain.prompt, &mut positions);
        add_chess_block_positions(&explain.answer, &mut positions);
    }
    for seg in &lesson.segments {
        add_chess_block_positions(&seg.body, &mut positions);
        if let Some(check) = &seg.check {
            add_chess_block_positions(&check.explanation, &mut positions);
            if let CheckKind::Move {
                fen,
                setup_uci,
                play_uci,
                ..
            } = &check.kind
            {
                let mut pos = Position::from_fen(fen).expect("validated on parse");
                positions.entry(pos.key()).or_insert_with(|| pos.clone());
                if let Some(setup) = setup_uci {
                    let mv = pos.parse_uci(setup).expect("validated on parse");
                    pos = pos.play(mv).expect("validated on parse");
                    positions.entry(pos.key()).or_insert_with(|| pos.clone());
                }
                add_punishing_reply_positions(&pos, evaluations, &mut positions);
                for uci in play_uci {
                    if let Ok(mv) = pos.parse_uci(uci)
                        && let Ok(after) = pos.play(mv)
                    {
                        positions.entry(after.key()).or_insert(after);
                    }
                }
            }
        }
    }
    if positions.is_empty() {
        return Vec::new();
    }
    let list: Vec<Position> = positions.into_values().collect();
    let mut errors = Vec::new();
    check_text_moves("prompt", prompt, &list, &mut errors);
    for (i, guess) in lesson.guesses.iter().enumerate() {
        let label = format!("guess {}", i + 1);
        check_text_moves(&label, &guess.prompt, &list, &mut errors);
        for (j, choice) in guess.choices.iter().enumerate() {
            check_text_moves(
                &format!("{label} choice {}", j + 1),
                choice,
                &list,
                &mut errors,
            );
        }
    }
    for (i, seg) in lesson.segments.iter().enumerate() {
        let label = format!("segment {}", i + 1);
        check_text_moves(&label, &seg.body, &list, &mut errors);
        if let Some(check) = &seg.check {
            let clabel = format!("{label} check");
            check_text_moves(
                &format!("{clabel} prompt"),
                &check.prompt,
                &list,
                &mut errors,
            );
            check_text_moves(
                &format!("{clabel} explanation"),
                &check.explanation,
                &list,
                &mut errors,
            );
            if let CheckKind::Choice { choices, .. } = &check.kind {
                for (j, choice) in choices.iter().enumerate() {
                    check_text_moves(
                        &format!("{clabel} choice {}", j + 1),
                        choice,
                        &list,
                        &mut errors,
                    );
                }
            }
        }
    }
    if let Some(explain) = &lesson.explain {
        check_text_moves("`## Explain`", &explain.prompt, &list, &mut errors);
        check_text_moves("`## Explain answer`", &explain.answer, &list, &mut errors);
    }
    errors
}

/// Checks backticked moves in a `kind = "chess-mix"` prompt if it includes any ```` ```chess ````
/// blocks.
pub fn check_chess_mix_prose(prompt: &str) -> Result<(), String> {
    let mut positions = BTreeMap::new();
    add_chess_block_positions(prompt, &mut positions);
    if positions.is_empty() {
        return Ok(());
    }
    let list: Vec<Position> = positions.into_values().collect();
    let mut errors = Vec::new();
    check_text_moves("prompt", prompt, &list, &mut errors);
    if !errors.is_empty() {
        return Err(errors.join("; "));
    }
    Ok(())
}

fn chess_item_positions(
    prompt: &str,
    chess: &Chess,
    evaluations: Option<&Evaluations>,
) -> Vec<Position> {
    let mut positions = BTreeMap::new();
    match &chess.shape {
        ChessShape::Line(line) => {
            let mut pos = Position::from_fen(&line.fen).expect("validated on parse");
            positions.entry(pos.key()).or_insert_with(|| pos.clone());
            if let Some(setup_uci) = &line.setup_uci {
                let mv = pos.parse_uci(setup_uci).expect("validated on parse");
                pos = pos.play(mv).expect("validated on parse");
                positions.entry(pos.key()).or_insert_with(|| pos.clone());
            }
            for (ply, uci) in line.moves_uci.iter().enumerate() {
                if ply.is_multiple_of(2) {
                    if let Some(alts) = line.accept_uci.get(ply / 2) {
                        for alt in alts {
                            if let Ok(mv) = pos.parse_uci(alt)
                                && let Ok(after) = pos.play(mv)
                            {
                                positions.entry(after.key()).or_insert(after);
                            }
                        }
                    }
                    add_punishing_reply_positions(&pos, evaluations, &mut positions);
                }
                let mv = pos.parse_uci(uci).expect("validated on parse");
                pos = pos.play(mv).expect("validated on parse");
                positions.entry(pos.key()).or_insert_with(|| pos.clone());
            }
        }
        ChessShape::Choice(choice) => {
            let mut pos = Position::from_fen(&choice.fen).expect("validated on parse");
            positions.entry(pos.key()).or_insert_with(|| pos.clone());
            if let Some(setup_uci) = &choice.setup_uci {
                let mv = pos.parse_uci(setup_uci).expect("validated on parse");
                pos = pos.play(mv).expect("validated on parse");
                positions.entry(pos.key()).or_insert_with(|| pos.clone());
            }
            add_punishing_reply_positions(&pos, evaluations, &mut positions);
        }
        ChessShape::Pool(pool) => {
            for puzzle in &pool.positions {
                let mut pos = Position::from_fen(&puzzle.fen).expect("validated on parse");
                positions.entry(pos.key()).or_insert_with(|| pos.clone());
                for (ply, uci) in puzzle.moves.iter().enumerate() {
                    if ply % 2 == 1 {
                        add_punishing_reply_positions(&pos, evaluations, &mut positions);
                    }
                    let mv = pos.parse_uci(uci).expect("validated on parse");
                    pos = pos.play(mv).expect("validated on parse");
                    positions.entry(pos.key()).or_insert_with(|| pos.clone());
                }
            }
        }
    }
    for text in [
        Some(prompt),
        Some(chess.explanation.as_str()),
        chess.hint.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        add_chess_block_positions(text, &mut positions);
    }
    positions.into_values().collect()
}

fn add_chess_block_positions(markdown: &str, positions: &mut BTreeMap<String, Position>) {
    let Ok(blocks) = validate_chess_blocks(markdown) else {
        return;
    };
    for block in blocks {
        let Ok(mut pos) = Position::from_fen(&block.fen) else {
            continue;
        };
        positions.entry(pos.key()).or_insert_with(|| pos.clone());
        for san in &block.moves {
            let Ok(mv) = pos.parse_san(san) else {
                break;
            };
            let Ok(next) = pos.play(mv) else {
                break;
            };
            positions.entry(next.key()).or_insert_with(|| next.clone());
            pos = next;
        }
    }
}

fn add_punishing_reply_positions(
    pos: &Position,
    evaluations: Option<&Evaluations>,
    positions: &mut BTreeMap<String, Position>,
) {
    let Some(evals) = evaluations else {
        return;
    };
    let Some(pos_eval) = evals.positions.get(&pos.key()) else {
        return;
    };
    for (uci, move_eval) in pos_eval {
        if move_eval.line.is_empty() {
            continue;
        }
        let Ok(mv) = pos.parse_uci(uci) else {
            continue;
        };
        let Ok(mut current) = pos.play(mv) else {
            continue;
        };
        positions
            .entry(current.key())
            .or_insert_with(|| current.clone());
        for reply_uci in &move_eval.line {
            let Ok(reply_mv) = current.parse_uci(reply_uci) else {
                break;
            };
            let Ok(next) = current.play(reply_mv) else {
                break;
            };
            positions.entry(next.key()).or_insert_with(|| next.clone());
            current = next;
        }
    }
}

/// If a multiple-choice string reads as a single SAN move (optionally prefixed with a move
/// number such as `1.` or `1...`), returns the SAN move without move number or `!?` glyphs.
fn extract_choice_san(choice: &str) -> Option<&str> {
    let trimmed = choice.trim();
    let (_, rest) = strip_leading_move_number(trimmed);
    let rest = rest.trim_start();
    if rest.is_empty() || rest.contains(char::is_whitespace) {
        return None;
    }
    if looks_like_san_token(rest, true) {
        Some(rest.trim_end_matches(['!', '?']))
    } else {
        None
    }
}

fn check_text_moves(where_in: &str, text: &str, positions: &[Position], out: &mut Vec<String>) {
    for span in extract_backtick_spans(text) {
        let Some(seq) = parse_backtick_moves(&span) else {
            continue;
        };
        if !is_move_sequence_legal(&seq, positions) {
            out.push(format!(
                "move `{}` in {where_in} isn't legal in any position shown by this item",
                span.trim()
            ));
        }
    }
}

/// Extracts inline backtick code spans outside fenced code blocks.
fn extract_backtick_spans(markdown: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut in_fence: Option<(char, usize)> = None;
    let mut plain = String::new();
    for line in markdown.lines() {
        let trimmed = line.trim_start();
        if let Some((ch, len)) = in_fence {
            let closing_len = trimmed.bytes().take_while(|&b| b == ch as u8).count();
            if closing_len >= len && trimmed[closing_len..].trim().is_empty() {
                in_fence = None;
            }
            continue;
        }
        if let Some((ch, len, _)) = opening_fence(trimmed) {
            in_fence = Some((ch, len));
            plain.push('\n');
            continue;
        }
        plain.push_str(line);
        plain.push('\n');
    }

    let bytes = plain.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'`' {
            i += 1;
            continue;
        }
        let tick_start = i;
        while i < bytes.len() && bytes[i] == b'`' {
            i += 1;
        }
        let ticks = i - tick_start;
        let content_start = i;
        let mut found = None;
        while i < bytes.len() {
            if bytes[i] != b'`' {
                i += 1;
                continue;
            }
            let close_start = i;
            while i < bytes.len() && bytes[i] == b'`' {
                i += 1;
            }
            if i - close_start == ticks {
                found = Some(&plain[content_start..close_start]);
                break;
            }
        }
        if let Some(inner) = found {
            let trimmed = inner.trim();
            if !trimmed.is_empty() {
                out.push(trimmed.to_owned());
            }
        } else {
            break;
        }
    }
    out
}

/// Strips a leading move number or ellipsis (`1.`, `12...`, `...`) if present, returning
/// `(had_move_number, remainder)`.
fn strip_leading_move_number(token: &str) -> (bool, &str) {
    let bytes = token.as_bytes();
    if bytes.starts_with(b"...") {
        return (true, &token[3..]);
    }
    let mut i = 0;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i > 0 && i < bytes.len() && bytes[i] == b'.' {
        while i < bytes.len() && bytes[i] == b'.' {
            i += 1;
        }
        return (true, &token[i..]);
    }
    (false, token)
}

/// Parses an inline backtick span as a SAN move or sequence of SAN moves, or returns `None` if
/// it is prose, code, or a bare square such as `e5` without a move number.
fn parse_backtick_moves(span: &str) -> Option<Vec<String>> {
    let mut moves: Vec<(&str, bool)> = Vec::new();
    let mut pending_move_num = false;
    for raw in span.split_whitespace() {
        let (had_num, rest) = strip_leading_move_number(raw);
        if had_num && rest.is_empty() {
            pending_move_num = true;
            continue;
        }
        let has_num = had_num || pending_move_num;
        pending_move_num = false;
        moves.push((rest, has_num));
    }
    if moves.is_empty() {
        return None;
    }
    if moves.len() == 1 {
        let (tok, had_num) = moves[0];
        if looks_like_san_token(tok, had_num) {
            return Some(vec![tok.trim_end_matches(['!', '?']).to_owned()]);
        }
        return None;
    }
    if moves.iter().all(|(tok, _)| looks_like_san_token(tok, true)) {
        Some(
            moves
                .into_iter()
                .map(|(tok, _)| tok.trim_end_matches(['!', '?']).to_owned())
                .collect(),
        )
    } else {
        None
    }
}

/// Whether `token` matches SAN move syntax. Bare pawn pushes (`[a-h][2-7]`) without check/mate
/// or promotion count as moves only when `bare_square_is_move` is true (in choices, with a move
/// number, or inside a multi-move sequence).
fn looks_like_san_token(token: &str, bare_square_is_move: bool) -> bool {
    if !token.is_ascii() || token.is_empty() {
        return false;
    }
    let s = token.trim_end_matches(['!', '?']);
    let (core, has_check_suffix) = if let Some(c) = s.strip_suffix("++") {
        (c, true)
    } else if let Some(c) = s.strip_suffix('#') {
        (c, true)
    } else if let Some(c) = s.strip_suffix('+') {
        (c, true)
    } else {
        (s, false)
    };
    if core.is_empty() {
        return false;
    }
    if matches!(core, "O-O" | "O-O-O" | "0-0" | "0-0-0") {
        return true;
    }
    let bytes = core.as_bytes();
    // Piece move: [NBRQK][a-h]?[1-8]?x?[a-h][1-8]
    if matches!(bytes[0], b'N' | b'B' | b'R' | b'Q' | b'K') {
        let rest = &core[1..];
        if rest.len() < 2 || !is_valid_square(&rest[rest.len() - 2..]) {
            return false;
        }
        let prefix = &rest[..rest.len() - 2];
        let prefix = prefix.strip_suffix('x').unwrap_or(prefix);
        let p = prefix.as_bytes();
        return match p.len() {
            0 => true,
            1 => matches!(p[0], b'a'..=b'h' | b'1'..=b'8'),
            2 => matches!(p[0], b'a'..=b'h') && matches!(p[1], b'1'..=b'8'),
            _ => false,
        };
    }
    // Pawn move with optional capture and optional promotion.
    let (before_promo, has_promo) = if core.len() >= 4 && bytes[core.len() - 2] == b'=' {
        if !matches!(bytes[core.len() - 1], b'N' | b'B' | b'R' | b'Q') {
            return false;
        }
        (&core[..core.len() - 2], true)
    } else {
        (core, false)
    };
    let b = before_promo.as_bytes();
    // Pawn capture: [a-h]x[a-h][1-8]
    if b.len() == 4
        && matches!(b[0], b'a'..=b'h')
        && b[1] == b'x'
        && is_valid_square(&before_promo[2..4])
    {
        return true;
    }
    // Pawn push: [a-h][1-8]
    if b.len() == 2 && is_valid_square(before_promo) {
        if has_promo {
            return true;
        }
        // Without promotion, only ranks 2..=7 can be pawn pushes.
        if matches!(b[1], b'2'..=b'7') && (bare_square_is_move || has_check_suffix) {
            return true;
        }
    }
    false
}

fn can_play_sequence(pos: &Position, seq: &[String]) -> bool {
    let mut current = pos.clone();
    for san in seq {
        let Ok(mv) = current.parse_san(san) else {
            return false;
        };
        let Ok(next) = current.play(mv) else {
            return false;
        };
        current = next;
    }
    true
}

fn is_move_sequence_legal(seq: &[String], base_positions: &[Position]) -> bool {
    for pos in base_positions {
        if can_play_sequence(pos, seq) {
            return true;
        }
        if let Some(flipped) = pos.with_opposite_turn()
            && can_play_sequence(&flipped, seq)
        {
            return true;
        }
    }
    // One ply after any shown position, for either side.
    for pos in base_positions {
        for mv in pos.legal_moves() {
            if let Ok(after) = pos.play(mv) {
                if can_play_sequence(&after, seq) {
                    return true;
                }
                if let Some(flipped) = after.with_opposite_turn()
                    && can_play_sequence(&flipped, seq)
                {
                    return true;
                }
            }
        }
    }
    false
}

/// Checks a lesson move check against `evaluations`.
pub fn check_move_check(
    segment_num: usize,
    position_fen: &str,
    play_uci: &[String],
    goal: MoveCheckGoal,
    gambit: bool,
    evaluations: Option<&Evaluations>,
) -> Result<(), String> {
    let pos = Position::from_fen(position_fen).map_err(|err| err.to_string())?;
    let eval = check_position_eval(&pos, evaluations)?;
    let (first, rest) = play_uci
        .split_first()
        .ok_or_else(|| format!("segment {segment_num} move check has no moves"))?;
    let chess_goal = match goal {
        MoveCheckGoal::Best => ChessGoal::Best,
        MoveCheckGoal::Idea => ChessGoal::Idea,
    };
    check_moves_against_goal(
        &format!("segment {segment_num} check"),
        eval,
        first,
        rest,
        chess_goal,
        gambit,
    )
}

fn check_moves_against_goal(
    context: &str,
    eval: &PositionEval,
    main_uci: &str,
    accept_ucis: &[String],
    goal: ChessGoal,
    gambit: bool,
) -> Result<(), String> {
    match goal {
        ChessGoal::Best => {
            let best = best_moves(eval);
            if best.len() > MAX_BEST_MOVES {
                return Err(format!(
                    "{context}: {} moves are Best (at most {MAX_BEST_MOVES} allowed for `goal = \"best\"`)",
                    best.len()
                ));
            }
            for uci in std::iter::once(main_uci).chain(accept_ucis.iter().map(String::as_str)) {
                let v = move_verdict(eval, uci).ok_or_else(|| {
                    format!("{context}: move {uci:?} missing from {EVALUATIONS_FILE}")
                })?;
                if v != Verdict::Best {
                    return Err(format!(
                        "{context}: move {uci} is {v:?}, not Best (required by `goal = \"best\"`)"
                    ));
                }
            }
        }
        ChessGoal::Idea => {
            if !gambit {
                for uci in std::iter::once(main_uci).chain(accept_ucis.iter().map(String::as_str)) {
                    let v = move_verdict(eval, uci).ok_or_else(|| {
                        format!("{context}: move {uci:?} missing from {EVALUATIONS_FILE}")
                    })?;
                    if !v.is_sound() {
                        return Err(format!(
                            "{context}: move {uci} is {v:?}, worse than Good (set `gambit = true` if intentional)"
                        ));
                    }
                }
            }
        }
        ChessGoal::Sound => {
            for uci in std::iter::once(main_uci).chain(accept_ucis.iter().map(String::as_str)) {
                let v = move_verdict(eval, uci).ok_or_else(|| {
                    format!("{context}: move {uci:?} missing from {EVALUATIONS_FILE}")
                })?;
                if !v.is_sound() {
                    return Err(format!(
                        "{context}: move {uci} is {v:?}, not Best or Good (required by `goal = \"sound\"`)"
                    ));
                }
            }
        }
    }
    Ok(())
}

/// Checks whether `chess-evaluations.json` has any position keys not used by `required`.
pub fn unused_evaluation_keys<'a>(
    evaluations: &'a Evaluations,
    required: &BTreeMap<String, Position>,
) -> Vec<&'a str> {
    evaluations
        .positions
        .keys()
        .filter(|key| !required.contains_key(key.as_str()))
        .map(String::as_str)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use workshop_chess::{MoveEval, Score};

    fn fake_eval(pos: &Position, scores: &[(&str, Score)]) -> Evaluations {
        let mut evals = Evaluations::new("FakeFish", 16);
        let mut map = PositionEval::new();
        for mv in pos.legal_moves() {
            let uci = mv.uci();
            let score = scores
                .iter()
                .find(|(m, _)| *m == uci)
                .map_or(Score::Cp(-300), |(_, s)| *s);
            map.insert(
                uci,
                MoveEval {
                    score,
                    line: Vec::new(),
                },
            );
        }
        evals.positions.insert(pos.key(), map);
        evals
    }

    #[test]
    fn validates_chess_blocks_in_markdown() {
        let md = r#"
Here is a position:

```chess
fen = "6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 1"
moves = ["Re8#"]
view = "white"
arrows = ["e1e8"]
squares = ["e8", "g8"]
caption = "Back-rank mate"
```

And from the starting position:

```chess
moves = ["e4", "e5", "Nf3"]
```
"#;
        let blocks = validate_chess_blocks(md).unwrap();
        assert_eq!(blocks.len(), 2);
        assert_eq!(blocks[0].moves, ["Re8#"]);
        assert_eq!(blocks[0].view, Some(Color::White));
        assert_eq!(blocks[0].caption.as_deref(), Some("Back-rank mate"));
        assert_eq!(blocks[1].moves, ["e4", "e5", "Nf3"]);

        assert!(validate_chess_blocks("```chess\nmoves = [\"Ke2\"]\n```").is_err());
        assert!(validate_chess_blocks("```chess\narrows = [\"e2e2\"]\n```").is_err());
        assert!(validate_chess_blocks("```chess\nsquares = [\"z9\"]\n```").is_err());
        assert!(validate_chess_blocks("```chess\nfen = \"bad\"\n```").is_err());
        assert!(validate_chess_blocks("```chess\nview = \"white\"\n").is_err());
    }

    #[test]
    fn checks_best_idea_and_sound_rules() {
        let pos = Position::from_fen("6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 1").unwrap();
        let evals = fake_eval(
            &pos,
            &[
                ("e1e8", Score::Mate(1)),
                ("e1e7", Score::Cp(500)),
                ("e1a1", Score::Cp(0)),
            ],
        );

        let line = ChessLine {
            fen: pos.fen(),
            setup: None,
            setup_uci: None,
            side: Color::White,
            moves: vec!["Re8#".to_owned()],
            moves_uci: vec!["e1e8".to_owned()],
            goal: ChessGoal::Best,
            accept: Vec::new(),
            accept_uci: Vec::new(),
            gambit: false,
        };
        let item = Chess {
            shape: ChessShape::Line(line.clone()),
            explanation: "Mate.".to_owned(),
            hint: None,
        };
        assert!(check_chess("Mate in one.", &item, Some(&evals)).0.is_ok());
        assert!(
            check_chess("Mate in one.", &item, None)
                .0
                .unwrap_err()
                .contains("workshop pack analyse")
        );

        // Too many Best moves fails `best`.
        let many_best = fake_eval(
            &pos,
            &[
                ("e1e8", Score::Cp(100)),
                ("e1e7", Score::Cp(100)),
                ("e1e6", Score::Cp(100)),
                ("e1e5", Score::Cp(100)),
            ],
        );
        assert!(
            check_chess("Mate in one.", &item, Some(&many_best))
                .0
                .unwrap_err()
                .contains("at most 3")
        );

        // Idea with a blunder fails unless gambit = true.
        let blunder_line = ChessLine {
            moves: vec!["Ra1".to_owned()],
            moves_uci: vec!["e1a1".to_owned()],
            goal: ChessGoal::Idea,
            gambit: false,
            ..line.clone()
        };
        let idea_item = Chess {
            shape: ChessShape::Line(blunder_line.clone()),
            explanation: "Idea.".to_owned(),
            hint: None,
        };
        assert!(
            check_chess("Find the idea.", &idea_item, Some(&evals))
                .0
                .unwrap_err()
                .contains("gambit = true")
        );
        let gambit_item = Chess {
            shape: ChessShape::Line(ChessLine {
                gambit: true,
                ..blunder_line
            }),
            explanation: "Gambit.".to_owned(),
            hint: None,
        };
        assert!(
            check_chess("Find the gambit.", &gambit_item, Some(&evals))
                .0
                .is_ok()
        );
    }

    #[test]
    fn validates_choice_moves_and_backticked_prose_moves() {
        let pos = Position::from_fen("6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1").unwrap();
        let evals = fake_eval(
            &pos,
            &[
                ("e1e8", Score::Mate(1)),
                ("e1e7", Score::Cp(100)),
                ("e1a1", Score::Cp(-200)),
            ],
        );

        // Choice question where all choices are moves: answer must be Best/Good and distractors
        // worse than Good.
        let good_choice = Chess::new(
            ChessFields {
                fen: Some(pos.fen()),
                setup: None,
                moves: None,
                goal: None,
                accept: Vec::new(),
                gambit: false,
                choices: Some(vec!["Re8#".to_owned(), "Re7".to_owned(), "Ra1".to_owned()]),
                answer: Some(1),
                pool: None,
            },
            "`Re8#` mates at once; `Ra1` lets Black play `Kf8`.".to_owned(),
            None,
            &|_| Err("no files".to_owned()),
        )
        .unwrap();
        assert_eq!(good_choice.learner_positions().len(), 1);
        assert!(
            check_chess("Which move wins?", &good_choice, Some(&evals))
                .0
                .is_ok()
        );
        assert!(
            check_chess("Which move wins?", &good_choice, None)
                .0
                .is_err()
        );

        // Illegal SAN move in choices is rejected at parse time (like `e5` when king is on e5).
        let illegal_choice = Chess::new(
            ChessFields {
                fen: Some("4k3/8/8/4K3/4P3/8/8/8 w - - 0 1".to_owned()),
                setup: None,
                moves: None,
                goal: None,
                accept: Vec::new(),
                gambit: false,
                choices: Some(vec!["Ke6".to_owned(), "e5".to_owned(), "Kd4".to_owned()]),
                answer: Some(1),
                pool: None,
            },
            "Explanation.".to_owned(),
            None,
            &|_| Err("no files".to_owned()),
        );
        assert!(illegal_choice.is_err());

        // Distractor that is also Best/Good is rejected.
        let two_good_evals = fake_eval(
            &pos,
            &[
                ("e1e8", Score::Cp(500)),
                ("e1e7", Score::Cp(500)),
                ("e1a1", Score::Cp(-200)),
            ],
        );
        assert!(
            check_chess("Which move wins?", &good_choice, Some(&two_good_evals))
                .0
                .unwrap_err()
                .contains("worse than Good")
        );

        // Illegal backticked move fails, naming the move; bare square is treated as square;
        // move with move number or sequence is checked as moves.
        let mut bad_prose = good_choice.clone();
        bad_prose.explanation = "Try `Nf3` here.".to_owned();
        let err = check_chess("Prompt", &bad_prose, Some(&evals))
            .0
            .unwrap_err();
        assert!(err.contains("Nf3"), "{err}");

        let mut bare_square = good_choice.clone();
        bare_square.explanation = "Control `e8` and `f7` before playing `1.Re8#`.".to_owned();
        assert!(check_chess("Prompt", &bare_square, Some(&evals)).0.is_ok());

        let mut bad_numbered_pawn = good_choice.clone();
        bad_numbered_pawn.explanation = "Pushing `1.e5` is illegal here.".to_owned();
        assert!(
            check_chess("Prompt", &bad_numbered_pawn, Some(&evals))
                .0
                .unwrap_err()
                .contains("1.e5")
        );

        let mut legal_seq = good_choice.clone();
        legal_seq.explanation = "After `f3 Kf8` White is still winning.".to_owned();
        assert!(check_chess("Prompt", &legal_seq, Some(&evals)).0.is_ok());

        let mut bad_seq = good_choice.clone();
        bad_seq.explanation = "After `e4 e5` the game opens.".to_owned();
        assert!(
            check_chess("Prompt", &bad_seq, Some(&evals))
                .0
                .unwrap_err()
                .contains("e4 e5")
        );

        // Move legal for the opposite side (threat) is allowed.
        let mut opposite_side = good_choice.clone();
        opposite_side.explanation = "Black threatens `...Kf8` if White delays.".to_owned();
        assert!(
            check_chess("Prompt", &opposite_side, Some(&evals))
                .0
                .is_ok()
        );
    }
}
