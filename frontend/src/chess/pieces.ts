// The chess piece SVGs in ../../assets/chess-pieces/ are the `rhosgfx` set by RhosGFX
// (https://rhosgfx.itch.io/), taken from lichess-org/lila (`public/piece/rhosgfx`), under
// CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/), with the black pieces
// recoloured from orange to slate.

import bB from "../../assets/chess-pieces/bB.svg";
import bK from "../../assets/chess-pieces/bK.svg";
import bN from "../../assets/chess-pieces/bN.svg";
import bP from "../../assets/chess-pieces/bP.svg";
import bQ from "../../assets/chess-pieces/bQ.svg";
import bR from "../../assets/chess-pieces/bR.svg";
import wB from "../../assets/chess-pieces/wB.svg";
import wK from "../../assets/chess-pieces/wK.svg";
import wN from "../../assets/chess-pieces/wN.svg";
import wP from "../../assets/chess-pieces/wP.svg";
import wQ from "../../assets/chess-pieces/wQ.svg";
import wR from "../../assets/chess-pieces/wR.svg";

export type PieceColor = "w" | "b";
export type PieceType = "p" | "n" | "b" | "r" | "q" | "k";
export type PieceCode = `${PieceColor}${Uppercase<PieceType>}`;

export const PIECE_SRC: Record<PieceCode, string> = {
  wP,
  wN,
  wB,
  wR,
  wQ,
  wK,
  bP,
  bN,
  bB,
  bR,
  bQ,
  bK,
};

const PIECE_NAMES: Record<PieceType, string> = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
};

export function pieceCode(color: PieceColor, type: PieceType): PieceCode {
  return `${color}${type.toUpperCase() as Uppercase<PieceType>}`;
}

export function pieceName(color: PieceColor, type: PieceType): string {
  return `${color === "w" ? "white" : "black"} ${PIECE_NAMES[type]}`;
}
