// Splits Markdown around fenced ```chess blocks and parses their TOML subset without loading chess.js.

import type { ChessBlockSpec, Side } from "./types";

export type ChessMarkdownPart =
  | { kind: "markdown"; text: string }
  | { kind: "chess"; body: string };

const INITIAL_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** Whether `text` contains a fenced ```chess block (fast check to avoid splitting when absent). */
export function hasChessBlocks(text: string): boolean {
  return /(?:^|\n) {0,3}(?:`{3,}|~{3,})[ \t]*chess(?:[ \t]|$)/m.test(text);
}

/** Splits Markdown into normal Markdown chunks and fenced ```chess block bodies. */
export function splitChessBlocks(text: string): ChessMarkdownPart[] {
  const parts: ChessMarkdownPart[] = [];
  let md: string[] = [];
  let chessBlock: { fence: string; lines: string[] } | null = null;
  let otherFence: string | null = null;

  const flushMd = () => {
    const joined = md.join("\n");
    if (joined.trim()) parts.push({ kind: "markdown", text: joined });
    md = [];
  };

  for (const line of text.split("\n")) {
    if (chessBlock) {
      const m = line.match(FENCE);
      if (
        m?.[1] &&
        m[1][0] === chessBlock.fence[0] &&
        m[1].length >= chessBlock.fence.length &&
        (m[2] ?? "").trim() === ""
      ) {
        parts.push({ kind: "chess", body: chessBlock.lines.join("\n") });
        chessBlock = null;
      } else {
        chessBlock.lines.push(line);
      }
      continue;
    }

    if (otherFence) {
      const m = line.match(FENCE);
      if (
        m?.[1] &&
        m[1][0] === otherFence[0] &&
        m[1].length >= otherFence.length &&
        (m[2] ?? "").trim() === ""
      ) {
        otherFence = null;
      }
      md.push(line);
      continue;
    }

    const m = line.match(FENCE);
    if (m?.[1]) {
      const info = (m[2] ?? "").trim();
      const lang = info.split(/\s+/)[0] ?? "";
      if (lang === "chess") {
        flushMd();
        chessBlock = { fence: m[1], lines: [] };
      } else {
        otherFence = m[1];
        md.push(line);
      }
      continue;
    }

    md.push(line);
  }

  if (chessBlock) {
    parts.push({ kind: "chess", body: chessBlock.lines.join("\n") });
  }
  flushMd();
  return parts;
}

function unescapeBasicString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "\\" && i + 1 < raw.length) {
      const next = raw[++i];
      if (next === "n") out += "\n";
      else if (next === "t") out += "\t";
      else if (next === "r") out += "\r";
      else if (next === '"' || next === "\\") out += next;
      else out += next ?? "";
    } else {
      out += ch;
    }
  }
  return out;
}

function parseTomlString(raw: string): string | null {
  const s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return unescapeBasicString(s.slice(1, -1));
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1);
  }
  return null;
}

function parseTomlStringArray(raw: string): string[] | null {
  const s = raw.trim();
  if (!s.startsWith("[") || !s.endsWith("]")) return null;
  const inner = s.slice(1, -1);
  const out: string[] = [];
  let i = 0;
  while (i < inner.length) {
    while (i < inner.length && /[\s,]/.test(inner[i] ?? "")) i++;
    if (i >= inner.length) break;
    if (inner[i] === "#") {
      while (i < inner.length && inner[i] !== "\n") i++;
      continue;
    }
    const quote = inner[i];
    if (quote !== '"' && quote !== "'") return null;
    i++;
    let buf = "";
    while (i < inner.length && inner[i] !== quote) {
      if (quote === '"' && inner[i] === "\\" && i + 1 < inner.length) {
        buf += `\\${inner[++i]}`;
        i++;
      } else {
        buf += inner[i];
        i++;
      }
    }
    if (i >= inner.length) return null;
    i++; // closing quote
    out.push(quote === '"' ? unescapeBasicString(buf) : buf);
  }
  return out;
}

function stripInlineComment(raw: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (quote === '"' && ch === "\\") {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "#") {
      return raw.slice(0, i).trim();
    }
  }
  return raw.trim();
}

/**
 * Parses the TOML body of a fenced ```chess block (`fen`, `moves`, `view`, `arrows`, `squares`,
 * `caption`). Returns null if the block cannot be parsed.
 */
export function parseChessBlock(body: string): ChessBlockSpec | null {
  let fen = INITIAL_FEN;
  let moves: string[] = [];
  let view: Side | null = null;
  let arrows: string[] = [];
  let squares: string[] = [];
  let caption: string | null = null;

  const lines = body.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = (lines[i] ?? "").trim();
    i++;
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) return null;
    const key = line.slice(0, eq).trim();
    let value = stripInlineComment(line.slice(eq + 1));
    // Handle multi-line arrays like `moves = [\n  "e4",\n]`
    if (value.startsWith("[") && !value.endsWith("]")) {
      const chunks = [value];
      while (i < lines.length) {
        const next = stripInlineComment(lines[i] ?? "");
        i++;
        chunks.push(next);
        if (next.endsWith("]")) break;
      }
      value = chunks.join(" ");
    }

    switch (key) {
      case "fen": {
        const parsed = parseTomlString(value);
        if (parsed === null) return null;
        fen = parsed;
        break;
      }
      case "caption": {
        const parsed = parseTomlString(value);
        if (parsed === null) return null;
        caption = parsed;
        break;
      }
      case "view": {
        const parsed = parseTomlString(value);
        if (parsed !== "white" && parsed !== "black") return null;
        view = parsed;
        break;
      }
      case "moves": {
        const parsed = parseTomlStringArray(value);
        if (parsed === null) return null;
        moves = parsed;
        break;
      }
      case "arrows": {
        const parsed = parseTomlStringArray(value);
        if (parsed === null) return null;
        arrows = parsed;
        break;
      }
      case "squares": {
        const parsed = parseTomlStringArray(value);
        if (parsed === null) return null;
        squares = parsed;
        break;
      }
      default:
        return null;
    }
  }

  return { fen, moves, view, arrows, squares, caption };
}
