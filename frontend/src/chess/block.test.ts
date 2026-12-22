import { describe, expect, it } from "vitest";
import { hasChessBlocks, parseChessBlock, splitChessBlocks } from "./block";

describe("chess markdown blocks", () => {
  it("splits ```chess blocks out while leaving other code blocks inside markdown", () => {
    const md = [
      "Intro text.",
      "",
      "```python",
      "x = 1",
      "```",
      "",
      "```chess",
      'fen = "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1"',
      'moves = ["Re8#"]',
      'arrows = ["e1e8"]',
      'squares = ["g8"]',
      'caption = "Back-rank mate"',
      "```",
      "",
      "After text.",
    ].join("\n");

    expect(hasChessBlocks(md)).toBe(true);
    const parts = splitChessBlocks(md);
    expect(parts).toHaveLength(3);
    expect(parts[0]?.kind).toBe("markdown");
    expect(parts[1]?.kind).toBe("chess");
    expect(parts[2]?.kind).toBe("markdown");

    if (parts[1]?.kind === "chess") {
      const spec = parseChessBlock(parts[1].body);
      expect(spec).toEqual({
        fen: "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1",
        moves: ["Re8#"],
        view: null,
        arrows: ["e1e8"],
        squares: ["g8"],
        caption: "Back-rank mate",
      });
    }
  });

  it("defaults fen to starting position and supports multiline arrays", () => {
    const spec = parseChessBlock(`
view = "black"
moves = [
  "e4",
  "e5", # reply
]
`);
    expect(spec?.fen).toBe("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
    expect(spec?.view).toBe("black");
    expect(spec?.moves).toEqual(["e4", "e5"]);
  });

  it("ignores non-chess markdown", () => {
    expect(hasChessBlocks("Just text and ```python\npass\n```")).toBe(false);
  });
});
