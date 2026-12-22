import { request } from "../api";
import type { GamesStatus, PlayMoveRequest, PlayMoveResponse } from "./types";

export const chessApi = {
  playMove: (body: PlayMoveRequest, signal?: AbortSignal) =>
    request<PlayMoveResponse>("POST", "/chess/move", body, {
      timeoutMs: 0,
      ...(signal ? { signal } : {}),
    }),
  gamesStatus: () => request<GamesStatus>("GET", "/chess/games"),
  importPgn: (pgn: string, player: string) =>
    request<GamesStatus>("POST", "/chess/games/import", { pgn, player }),
  importLichess: (username: string) =>
    request<GamesStatus>("POST", "/chess/games/lichess", { username }, { timeoutMs: 35_000 }),
};
