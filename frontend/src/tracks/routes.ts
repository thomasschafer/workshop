import type { Side, Strength } from "../chess/types";
import type { Destination, TrackId } from "./types";

/** The screens the app's address can lead to. */
export type Route =
  | { screen: "home" }
  | { screen: "advent-of-code" }
  | { screen: "practice"; track: TrackId }
  /** A lesson, or with `segment` (counting from 0), just that segment to revisit. */
  | { screen: "lesson"; item: string; segment?: number }
  /** Today's chess position for a chess-mix (`pack/item`). */
  | { screen: "chess-today"; item: string }
  /** Endless mixed puzzles run for a chess-mix (`pack/item`). */
  | { screen: "chess-puzzles"; item: string }
  /** Play it out against the engine (`pack/item`). */
  | { screen: "chess-play"; item: string }
  /** Free continuation after a chess line item ends, never recorded as an attempt. */
  | {
      screen: "chess-play-on";
      fen: string;
      side: Side;
      strength: Strength;
      returnTrack: TrackId | null;
    }
  | { screen: "coding"; item: string | null }
  | { screen: "design"; item: string | null }
  /** A lab, as `pack/item`. */
  | { screen: "lab"; item: string }
  | { screen: "rounds"; item: string | null }
  | { screen: "mistakes" }
  /** Progress towards a goal of the packs', by its id, or the list of goals. */
  | { screen: "goals"; goal: string | null }
  /** The author: status, pause/resume, questions, notes, approval queue and run history. */
  | { screen: "author" }
  /** The packs: flagged items, drafts, and importing questions. */
  | { screen: "pack" };

const HOME_PATH = "/";
const ADVENT_OF_CODE_PATH = "/advent-of-code";
const PRACTICE_PATH = "/practice/";
const LESSONS_PATH = "/lessons";
const CHESS_TODAY_PATH = "/chess/today";
const CHESS_PUZZLES_PATH = "/chess/puzzles";
const CHESS_PLAY_PATH = "/chess/play";
const CHESS_PLAY_ON_PATH = "/chess/play-on";
const CODING_PATH = "/coding";
const DESIGN_PATH = "/design";
const LABS_PATH = "/labs";
const ROUNDS_PATH = "/rounds";
const MISTAKES_PATH = "/mistakes";
const GOALS_PATH = "/goals";
const AUTHOR_PATH = "/author";
const PACK_PATH = "/pack";
const SLUG = /^[a-z0-9-]+$/;

/**
 * The screen an address shows. A notification about a puzzle used to lead to the home address
 * with `?open=`, which still opens Advent of Code, as one may be tapped long after it arrived.
 */
export function routeOf(pathname: string, search: string): Route {
  if (pathname === ADVENT_OF_CODE_PATH || pathname.startsWith(`${ADVENT_OF_CODE_PATH}/`)) {
    return { screen: "advent-of-code" };
  }
  if (pathname.startsWith(PRACTICE_PATH)) {
    const track = decodeURIComponent(pathname.slice(PRACTICE_PATH.length));
    // Which tracks exist is the server's to say: a track that isn't one shows as having nothing.
    if (/^[a-z0-9-]+$|^pack:[a-z0-9-]+$/.test(track)) {
      return { screen: "practice", track: track as TrackId };
    }
  }
  if (pathname.startsWith(`${LESSONS_PATH}/`)) {
    const [pack, item, ...rest] = pathname.slice(LESSONS_PATH.length + 1).split("/");
    if (pack && item && rest.length === 0 && SLUG.test(pack) && SLUG.test(item)) {
      const segParam = new URLSearchParams(search).get("segment");
      if (segParam !== null && /^[1-9]\d*$/.test(segParam)) {
        return { screen: "lesson", item: `${pack}/${item}`, segment: Number(segParam) - 1 };
      }
      return { screen: "lesson", item: `${pack}/${item}` };
    }
  }
  if (pathname.startsWith(`${LABS_PATH}/`)) {
    const [pack, item, ...rest] = pathname.slice(LABS_PATH.length + 1).split("/");
    if (pack && item && rest.length === 0 && SLUG.test(pack) && SLUG.test(item)) {
      return { screen: "lab", item: `${pack}/${item}` };
    }
  }
  for (const [base, screen] of [
    [CHESS_TODAY_PATH, "chess-today"],
    [CHESS_PUZZLES_PATH, "chess-puzzles"],
    [CHESS_PLAY_PATH, "chess-play"],
  ] as const) {
    if (pathname.startsWith(`${base}/`)) {
      const [pack, item, ...rest] = pathname.slice(base.length + 1).split("/");
      if (pack && item && rest.length === 0 && SLUG.test(pack) && SLUG.test(item)) {
        return { screen, item: `${pack}/${item}` };
      }
    }
  }
  if (pathname === CHESS_PLAY_ON_PATH) {
    const params = new URLSearchParams(search);
    const fen = params.get("fen");
    const side = params.get("side") === "black" ? "black" : "white";
    const rawStrength = params.get("strength");
    const parsedStrength =
      rawStrength === "full"
        ? "full"
        : rawStrength !== null && /^\d+$/.test(rawStrength)
          ? Math.min(3190, Math.max(600, Number(rawStrength)))
          : 1200;
    const rawTrack = params.get("track");
    const returnTrack =
      rawTrack && /^[a-z0-9-]+$|^pack:[a-z0-9-]+$/.test(rawTrack) ? (rawTrack as TrackId) : null;
    if (fen) {
      return {
        screen: "chess-play-on",
        fen,
        side,
        strength: parsedStrength,
        returnTrack,
      };
    }
  }
  for (const [base, screen] of [
    [CODING_PATH, "coding"],
    [DESIGN_PATH, "design"],
    [ROUNDS_PATH, "rounds"],
  ] as const) {
    if (pathname === base) return { screen, item: null };
    if (pathname.startsWith(`${base}/`)) {
      const [pack, item, ...rest] = pathname.slice(base.length + 1).split("/");
      if (pack && item && rest.length === 0 && SLUG.test(pack) && SLUG.test(item)) {
        return { screen, item: `${pack}/${item}` };
      }
      return { screen, item: null };
    }
  }
  if (pathname === MISTAKES_PATH) return { screen: "mistakes" };
  if (pathname === AUTHOR_PATH) return { screen: "author" };
  if (pathname === PACK_PATH) return { screen: "pack" };
  if (pathname === GOALS_PATH) return { screen: "goals", goal: null };
  if (pathname.startsWith(`${GOALS_PATH}/`)) {
    const goal = pathname.slice(GOALS_PATH.length + 1);
    return { screen: "goals", goal: SLUG.test(goal) ? goal : null };
  }
  if (new URLSearchParams(search).has("open")) return { screen: "advent-of-code" };
  return { screen: "home" };
}

export function pathOf(route: Route): string {
  switch (route.screen) {
    case "home":
      return HOME_PATH;
    case "advent-of-code":
      return ADVENT_OF_CODE_PATH;
    case "practice":
      return `${PRACTICE_PATH}${encodeURIComponent(route.track)}`;
    case "lesson":
      return route.segment !== undefined
        ? `${LESSONS_PATH}/${route.item}?segment=${route.segment + 1}`
        : `${LESSONS_PATH}/${route.item}`;
    case "chess-today":
      return `${CHESS_TODAY_PATH}/${route.item}`;
    case "chess-puzzles":
      return `${CHESS_PUZZLES_PATH}/${route.item}`;
    case "chess-play":
      return `${CHESS_PLAY_PATH}/${route.item}`;
    case "chess-play-on": {
      const params = new URLSearchParams({
        fen: route.fen,
        side: route.side,
        strength: String(route.strength),
      });
      if (route.returnTrack) params.set("track", route.returnTrack);
      return `${CHESS_PLAY_ON_PATH}?${params.toString()}`;
    }
    case "coding":
      return route.item === null ? CODING_PATH : `${CODING_PATH}/${route.item}`;
    case "design":
      return route.item === null ? DESIGN_PATH : `${DESIGN_PATH}/${route.item}`;
    case "lab":
      return `${LABS_PATH}/${route.item}`;
    case "rounds":
      return route.item === null ? ROUNDS_PATH : `${ROUNDS_PATH}/${route.item}`;
    case "mistakes":
      return MISTAKES_PATH;
    case "goals":
      return route.goal === null ? GOALS_PATH : `${GOALS_PATH}/${route.goal}`;
    case "author":
      return AUTHOR_PATH;
    case "pack":
      return PACK_PATH;
  }
}

/** The screen a step or a track's destination is on. */
export function routeFor(destination: Destination): Route {
  switch (destination.kind) {
    case "puzzle":
    case "puzzle_list":
      return { screen: "advent-of-code" };
    case "practice":
      return { screen: "practice", track: destination.track };
    case "lesson":
      return { screen: "lesson", item: destination.item };
    case "coding":
      return { screen: "coding", item: destination.item };
    case "design":
      return { screen: "design", item: destination.item };
    case "lab":
      return { screen: "lab", item: destination.item };
    case "round":
      return { screen: "rounds", item: destination.item };
  }
}
