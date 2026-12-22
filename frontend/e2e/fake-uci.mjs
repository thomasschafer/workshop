#!/usr/bin/env node
// Deterministic stand-in UCI chess engine for end-to-end tests. Uses chess.js to enumerate legal
// moves so it always returns legal replies and complete MultiPV analysis without Stockfish.

import { createInterface } from "node:readline";
import { Chess } from "chess.js";

const PGN_TARGET_KEY = "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq -";

let currentFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
let multipv = 1;

function toUci(m) {
  return `${m.from}${m.to}${m.promotion ?? ""}`;
}

function positionKey(fen) {
  return fen.split(" ").slice(0, 4).join(" ");
}

const rl = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });

rl.on("line", (raw) => {
  const line = raw.trim();
  if (!line) return;
  if (line === "uci") {
    console.log("id name FakeChessEngine");
    console.log("option name UCI_LimitStrength type check default false");
    console.log("option name UCI_Elo type spin default 1320 min 1320 max 3190");
    console.log("option name MultiPV type spin default 1 min 1 max 500");
    console.log("uciok");
    return;
  }
  if (line === "isready") {
    console.log("readyok");
    return;
  }
  if (line.startsWith("setoption name MultiPV value ")) {
    multipv = Number.parseInt(line.split(/\s+/).at(-1) ?? "1", 10) || 1;
    return;
  }
  if (line.startsWith("position fen ")) {
    const rest = line.slice("position fen ".length);
    const movesIdx = rest.indexOf(" moves ");
    currentFen = movesIdx === -1 ? rest : rest.slice(0, movesIdx);
    if (movesIdx !== -1) {
      const chess = new Chess(currentFen);
      for (const uci of rest.slice(movesIdx + " moves ".length).split(/\s+/)) {
        if (!uci) continue;
        chess.move({
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          ...(uci.length === 5 ? { promotion: uci[4] } : {}),
        });
      }
      currentFen = chess.fen();
    }
    return;
  }
  if (line.startsWith("go ")) {
    const parts = line.split(/\s+/);
    const smIdx = parts.indexOf("searchmoves");
    const searchmove = smIdx !== -1 ? parts[smIdx + 1] : null;
    const chess = new Chess(currentFen);
    const legal = chess.moves({ verbose: true });
    if (legal.length === 0) {
      console.log("bestmove (none)");
      return;
    }

    const key = positionKey(currentFen);
    if (multipv > 1) {
      let bestUci = toUci(legal[0]);
      legal.forEach((m, idx) => {
        const uci = toUci(m);
        let scoreStr = "cp -120";
        let pv = uci;
        if (key === PGN_TARGET_KEY) {
          if (uci === "b1c3") {
            scoreStr = "cp 30";
            pv = "b1c3 d7d6";
            bestUci = uci;
          } else if (uci === "h2h3") {
            scoreStr = "cp -400";
            pv = "h2h3 d7d6 b1c3";
          } else {
            scoreStr = "cp -150";
            pv = `${uci} d7d6`;
          }
        } else {
          const clone = new Chess(currentFen);
          clone.move(m);
          if (clone.isCheckmate()) {
            scoreStr = "mate 1";
            bestUci = uci;
          } else if (idx === 0) {
            scoreStr = "cp 20";
            bestUci = uci;
          } else {
            scoreStr = "cp 0";
          }
        }
        console.log(`info depth 14 multipv ${idx + 1} score ${scoreStr} pv ${pv}`);
      });
      console.log(`bestmove ${bestUci}`);
      return;
    }

    if (searchmove) {
      let scoreStr = "cp 20";
      let pv = searchmove;
      const clone = new Chess(currentFen);
      try {
        clone.move({
          from: searchmove.slice(0, 2),
          to: searchmove.slice(2, 4),
          ...(searchmove.length === 5 ? { promotion: searchmove[4] } : {}),
        });
        if (clone.isCheckmate()) {
          scoreStr = "mate 1";
        } else if (key === PGN_TARGET_KEY && searchmove === "h2h3") {
          scoreStr = "cp -400";
          pv = "h2h3 d7d6 b1c3";
        } else if (searchmove === "e2e8" && currentFen.startsWith("r5k1/5ppp/")) {
          scoreStr = "mate 2";
          pv = "e2e8 a8e8 e1e8";
        }
      } catch {
        scoreStr = "cp 0";
      }
      console.log(`info depth 14 score ${scoreStr} pv ${pv}`);
      console.log(`bestmove ${searchmove}`);
      return;
    }

    // Best move search (either for judging or choosing reply).
    // Prefer checkmate in 1, then e2e8 (mate in 2 in our play-it-out position), then b1c3 in
    // PGN_TARGET_KEY, otherwise first legal move.
    let chosen = legal[0];
    let scoreStr = "cp 25";
    for (const m of legal) {
      const clone = new Chess(currentFen);
      clone.move(m);
      if (clone.isCheckmate()) {
        chosen = m;
        scoreStr = "mate 1";
        break;
      }
    }
    if (scoreStr !== "mate 1") {
      if (key === PGN_TARGET_KEY) {
        const nc3 = legal.find((m) => toUci(m) === "b1c3");
        if (nc3) {
          chosen = nc3;
          scoreStr = "cp 30";
        }
      } else {
        const re8 = legal.find((m) => toUci(m) === "e2e8");
        if (re8 && currentFen.startsWith("r5k1/5ppp/")) {
          chosen = re8;
          scoreStr = "mate 2";
        }
      }
    }
    const bestUci = toUci(chosen);
    console.log(`info depth 14 score ${scoreStr} pv ${bestUci}`);
    console.log(`bestmove ${bestUci}`);
    return;
  }
  if (line === "quit") {
    process.exit(0);
  }
});
