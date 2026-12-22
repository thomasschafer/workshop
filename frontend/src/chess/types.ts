// Chess types mirroring crates/chess, src/chess_play.rs and src/chess_games.rs.

export type Side = "white" | "black";

export type Score = { cp: number } | { mate: number };

export type Verdict = "best" | "good" | "inaccuracy" | "mistake" | "blunder";

export type ChessGoal = "best" | "idea" | "sound";

export type PlayAim = "win" | "draw" | "sound";

export type Strength = number | "full";

export interface MoveEval {
  score: Score;
  line?: string[];
}

/** Evaluations for every legal move in a position, keyed by UCI move string. */
export type PositionEval = Record<string, MoveEval>;

/** Position evaluations keyed by normalised FEN without move counters. */
export type EvaluationsMap = Record<string, PositionEval>;

export interface MoveJudgement {
  played_uci: string;
  played_san: string;
  best_uci: string;
  best_san: string;
  best_score: Score;
  played_score: Score;
  verdict: Verdict;
  line?: string[];
  line_san?: string[];
  best_line_san?: string[];
}

export type GameOverReason =
  | "checkmate"
  | "stalemate"
  | "insufficient-material"
  | "fifty-move-rule"
  | "repetition";

export type GameState =
  | { status: "ongoing" }
  | { status: "over"; winner: Side | null; reason: GameOverReason };

export interface ReplyMove {
  uci: string;
  san: string;
}

export interface PlayMoveRequest {
  fen: string;
  moves: string[];
  side: Side;
  strength: Strength;
}

export interface PlayMoveResponse {
  reply: ReplyMove | null;
  judgement: MoveJudgement | null;
  fen: string;
  state: GameState;
}

export type GamesJobStatus =
  | { status: "idle" }
  | {
      status: "running";
      games_total: number;
      games_done: number;
      games_skipped: number;
      moments_added: number;
    }
  | {
      status: "done";
      games_analysed: number;
      games_skipped: number;
      moments_added: number;
    }
  | { status: "failed"; error: string };

export interface GamesStatus {
  username: string | null;
  games_seen: number;
  moments: number;
  job: GamesJobStatus;
}

/** A parsed fenced ```chess diagram block. */
export interface ChessBlockSpec {
  fen: string;
  moves: string[];
  view: Side | null;
  arrows: string[];
  squares: string[];
  caption: string | null;
}
