// Checks each language against its real toolchain, through the app: opening a puzzle creates the
// solution and the helpers, the language server reports an error and then sees it fixed with the
// helpers in use, and the solution runs on the sample. The language's programs are installed with
// mise from its profile's toolchain, as setup installs them, so it needs mise and the network and
// runs weekly in the Toolchains workflow rather than on every push.
//
// Run with `mise run check-languages`, after building the server and frontend. Name languages to
// check only those: `mise run check-languages -- go rust`.
import type { Page } from "@playwright/test";
import { openPuzzle } from "./open-puzzle.ts";
import { runToolchainCheck } from "./toolchain-check.ts";

const PORT = 7895;

interface Case {
  language: string;
  /** A solution with one type error in it. */
  broken: string;
  /** Sums the integers in the input with the helpers' `ints`. */
  working: string;
}

const CASES: Case[] = [
  {
    language: "haskell",
    broken: `module Main where

main :: IO ()
main = putStrLn (1 :: Int)
`,
    working: `module Main where

import Aoc (ints)

main :: IO ()
main = getContents >>= print . sum . ints
`,
  },
  {
    language: "python",
    broken: `answer: int = "not a number"
print(answer)
`,
    working: `import sys

from aoc import ints

print(sum(ints(sys.stdin.read())))
`,
  },
  {
    language: "go",
    broken: `package main

func main() {
	var answer int = "not a number"
	_ = answer
}
`,
    working: `package main

import (
	"fmt"
	"io"
	"os"

	"solutions/aoc"
)

func main() {
	data, err := io.ReadAll(os.Stdin)
	if err != nil {
		panic(err)
	}
	fmt.Println(aoc.Sum(aoc.Ints(string(data))))
}
`,
  },
  {
    language: "rust",
    broken: `fn main() {
    let answer: i64 = "not a number";
    println!("{answer}");
}
`,
    working: `use std::io::Read;

use aoc::ints;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    println!("{}", ints(&input).iter().sum::<i64>());
}
`,
  },
  {
    language: "typescript",
    broken: `const answer: number = "not a number";
console.log(answer);
`,
    working: `import { ints } from "aoc";

function part1(input: string): number {
  return ints(input).reduce((a, b) => a + b, 0);
}

const input = await new Response(Deno.stdin.readable).text();
console.log(part1(input));
`,
  },
];

// Invented, like every puzzle in tests.
const PUZZLE = `<html><body><main><article class="day-desc"><h2>--- Day 4: Sums ---</h2>
<p>For example:</p><pre><code>1 2
-4 10
</code></pre></article></main></body></html>`;
const SAMPLE_ANSWER = "9";

async function check(page: Page, test: Case, log: (message: string) => void): Promise<void> {
  const status = page.locator(".status-line");
  await openPuzzle(page, 2017, 4);
  await page.getByRole("button", { name: "Code", exact: true }).click();
  await page.locator(".cm-line").first().waitFor();
  // Opening the puzzle created the solution and the helpers, with their project files, after the
  // language server had started; the rest happens without reloading, so it must have seen them.
  const write = async (code: string) => {
    await page.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.insertText(code);
  };
  await write(test.broken);
  await status.getByText(/\b1 error\b/).waitFor({ timeout: 300_000 });
  log("the language server reports the error");
  await write(test.working);
  await status.getByText("no errors").waitFor({ timeout: 300_000 });
  // The helpers are only found once the server has seen the project, which can take a while.
  await page.waitForTimeout(10_000);
  await status.getByText("no errors").waitFor();
  log("and sees the helpers, and the error fixed");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("button", { name: "Run sample" }).click();
  await page
    .locator(".run-result")
    .getByText(`Part 1: ${SAMPLE_ANSWER}`)
    .waitFor({ timeout: 300_000 });
  log("the solution runs");
  // Messages from the language server, such as that it couldn't find the project.
  const messages = await page.locator(".cm-dialog").allInnerTexts();
  if (messages.length > 0) throw new Error(`The language server said: ${messages.join("\n")}`);
}

async function run(test: Case): Promise<void> {
  await runToolchainCheck({
    name: "check-languages",
    language: test.language,
    port: PORT,
    puzzle: PUZZLE,
    input: "1\n",
    check: (page, _home, log) => check(page, test, log),
  });
}

const chosen = process.argv.slice(2);
const unknown = chosen.filter((language) => !CASES.some((c) => c.language === language));
if (unknown.length > 0) throw new Error(`No check for ${unknown.join(", ")}.`);
for (const test of CASES) {
  if (chosen.length === 0 || chosen.includes(test.language)) await run(test);
}
