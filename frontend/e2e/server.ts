// A Workshop server for each spec file, from a home of its own.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { createConnection } from "node:net";
import { basename, delimiter, join, resolve } from "node:path";
import { test as base } from "@playwright/test";
import { serverToken } from "./fixture";

const BINARY = resolve(import.meta.dirname, "..", "..", "target", "debug", "workshop");
const START_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 5_000;

export interface TestServer {
  readonly home: string;
  readonly port: number;
  /** Writes the home afresh, removing what was there. */
  readonly create: () => void;
}

/** Whether something is already listening on `port`. */
async function listening(port: number): Promise<boolean> {
  const socket = createConnection(port, "127.0.0.1");
  try {
    await once(socket, "connect");
    return true;
  } catch {
    return false;
  } finally {
    socket.destroy();
  }
}

/** Starts `server` from a fresh home, and returns how to stop it. */
async function start(server: TestServer): Promise<() => Promise<void>> {
  const { home, port, create } = server;
  // One left behind, with another home's data, would otherwise answer the tests.
  if (await listening(port)) {
    throw new Error(`Something is already listening on port ${port}, for ${basename(home)}.`);
  }
  create();
  const child = spawn(BINARY, ["serve"], {
    env: {
      ...process.env,
      WORKSHOP_HOME: home,
      // A stand-in for Whisper, used once a test puts its model in place.
      PATH: `${resolve(import.meta.dirname, "bin")}${delimiter}${process.env.PATH ?? ""}`,
      RUST_LOG: "workshop=warn",
      // Outside the event, so there's no puzzle of today's for the home screen to offer first.
      WORKSHOP_CALENDAR_NOW: String(Date.UTC(2026, 5, 1) / 1000),
      // So committing works wherever the tests run, with or without a git identity set up.
      GIT_AUTHOR_NAME: "Workshop tests",
      GIT_AUTHOR_EMAIL: "tests@example.com",
      GIT_COMMITTER_NAME: "Workshop tests",
      GIT_COMMITTER_EMAIL: "tests@example.com",
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const exited = new Promise<string>((done) => {
    child.once("error", (err) => done(err.message));
    child.once("exit", (code, signal) => done(`it exited with ${code ?? signal}`));
  });
  const running = () => child.pid !== undefined && child.exitCode === null && !child.signalCode;
  const stop = async () => {
    if (!running()) return;
    // So the server stops what it started, such as whisper-server, as when stopped by hand.
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), STOP_TIMEOUT_MS);
    await exited;
    clearTimeout(timer);
  };
  try {
    await Promise.race([
      serverToken(home, port, START_TIMEOUT_MS),
      exited.then((why) => {
        throw new Error(`The server for ${basename(home)} didn't start: ${why}`);
      }),
    ]);
  } catch (err) {
    await stop();
    throw err;
  }
  return stop;
}

/**
 * Playwright's `test`, with `server` running while a file's tests do. Playwright starts a new
 * worker after a failure, and the server starts again with it from a fresh home, so a retry never
 * meets what the failed try left. Each file needs a server of its own.
 */
export function testWith(server: TestServer) {
  return base.extend<object, { server: undefined }>({
    server: [
      // biome-ignore lint/correctness/noEmptyPattern: Playwright needs a destructured argument.
      async ({}, use, worker) => {
        const stop = await start(server);
        await use(undefined);
        await stop();
        // For CI to keep with a failure's screenshots: the warnings and errors that say why a
        // request failed or a language server stopped. Named for the worker, as a retry has its own.
        const log = join(server.home, "data", "workshop.log");
        if (existsSync(log)) {
          const kept = join(worker.project.outputDir, "server-logs");
          mkdirSync(kept, { recursive: true });
          cpSync(log, join(kept, `${basename(server.home)}-${worker.workerIndex}.log`));
        }
      },
      { scope: "worker", auto: true, timeout: START_TIMEOUT_MS + 2 * STOP_TIMEOUT_MS },
    ],
  });
}
