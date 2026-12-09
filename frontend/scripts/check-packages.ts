// Checks packages and helpers against the real toolchains: a solution imports the shared helpers
// and a module that isn't installed, the language server reports the missing one, Workshop finds
// its package online and installs it, the error clears and the solution runs. Like
// check-languages, it installs the language's programs with mise from its profile's toolchain,
// so it needs mise and the network and runs weekly rather than on every push. Name languages to
// check only those: `mise run check-packages -- rust go`.
//
// Run with `mise run check-packages`, after building the server and frontend.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { openPuzzle } from "./open-puzzle.ts";
import { runToolchainCheck } from "./toolchain-check.ts";

const PORT = 7896;

interface Case {
  language: "python" | "haskell" | "rust" | "go" | "typescript";
  /** Relative to the solutions directory. */
  file: string;
  /** Imports a module whose package isn't in the profile's own list, so it's looked up. */
  code: string;
  package: string;
}

const CASES: Case[] = [
  {
    language: "python",
    file: "2017/day04/main.py",
    code: `import sys

import more_itertools
from aoc import ints


def part1(data: str) -> int:
    return more_itertools.ilen(data.splitlines()) + len(ints(""))


if __name__ == "__main__":
    print(part1(sys.stdin.read()))
`,
    package: "more-itertools",
  },
  {
    language: "haskell",
    file: "2017/day04/Main.hs",
    code: `module Main where

import Aoc (ints)
import Data.List.Extra (trim)

main :: IO ()
main = getContents >>= print . (+ length (ints "")) . length . lines . trim
`,
    package: "extra",
  },
  {
    language: "rust",
    file: "src/bin/2017-day04.rs",
    code: `use std::io::Read;

use aoc::ints;
use itertools::Itertools;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    println!("{}", input.lines().sorted().count() + ints("").len());
}
`,
    package: "itertools",
  },
  {
    language: "go",
    file: "2017/day04/main.go",
    code: `package main

import (
	"fmt"
	"io"
	"os"
	"strings"

	"golang.org/x/exp/slices"
	"solutions/aoc"
)

func main() {
	data, _ := io.ReadAll(os.Stdin)
	lines := strings.Fields(string(data))
	if slices.Contains(lines, "z") {
		panic("unexpected")
	}
	fmt.Println(len(lines) + len(aoc.Ints("")))
}
`,
    package: "golang.org/x/exp/slices",
  },
  {
    language: "typescript",
    file: "2017/day04/main.ts",
    code: `import { ints } from "aoc";
import { sum } from "lodash-es";

const input = await new Response(Deno.stdin.readable).text();
console.log(sum(input.trim().split("\\n").map(() => 1)) + ints("").length);
`,
    package: "lodash-es",
  },
];

// Invented, like every puzzle in tests.
const PUZZLE = `<html><body><main><article class="day-desc"><h2>--- Day 4: Lines ---</h2>
<p>For example:</p><pre><code>a
b
</code></pre></article></main></body></html>`;

async function check(
  page: Page,
  test: Case,
  solution: string,
  log: (message: string) => void,
): Promise<void> {
  const banner = page.locator(".banner");
  const open = async () => {
    await openPuzzle(page, 2017, 4);
    await page.getByRole("button", { name: "Code", exact: true }).click();
    await page.locator(".cm-line").first().waitFor();
  };
  await open();
  // Opening the puzzle created the solution and the helpers; now it's written, as if dictated.
  writeFileSync(solution, test.code);
  await page.reload();
  await open();
  // A language with default packages offers to install them first.
  if (test.language === "haskell") {
    await banner.getByText("aren't installed yet").waitFor({ timeout: 30_000 });
    await banner.getByRole("button", { name: "Install" }).click();
    log("installing the defaults");
  }
  const install = banner.getByRole("button", { name: `Install ${test.package}` });
  await install.waitFor({ timeout: 600_000 });
  log(`offered: ${await banner.textContent()}`);
  await install.click();
  await page.locator(".card").getByText(`Installed ${test.package}`).waitFor({ timeout: 900_000 });
  log("installed");
  await page.locator(".status-line").getByText("no errors").waitFor({ timeout: 300_000 });
  log("the language server sees it");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("button", { name: "Run sample" }).click();
  await page.locator(".run-result").getByText("Part 1: 2").waitFor({ timeout: 300_000 });
  log("the solution runs");
}

async function run(test: Case): Promise<void> {
  await runToolchainCheck({
    name: "check-packages",
    language: test.language,
    port: PORT,
    puzzle: PUZZLE,
    input: "a\n",
    check: (page, home, log) => check(page, test, join(home, "solutions", test.file), log),
  });
}

const chosen = process.argv.slice(2);
const unknown = chosen.filter((language) => !CASES.some((c) => c.language === language));
if (unknown.length > 0) throw new Error(`No check for ${unknown.join(", ")}.`);
for (const test of CASES) {
  if (chosen.length === 0 || chosen.includes(test.language)) await run(test);
}
