// The network between a browser and a test server, for tests of what works without it.
import {
  type AddressInfo,
  createServer,
  connect as dial,
  type Server,
  type Socket,
} from "node:net";
import { type BrowserContext, expect, type Page } from "@playwright/test";

/**
 * A connection to a server that can be taken away. The browser reaches the server only through
 * it, so while it's down nothing can get there, whichever part of the browser sends it:
 * Playwright's routes don't see what a service worker sends, and its emulation of no network has
 * let requests through.
 */
export class Link {
  private state: "up" | "down" | "stalled" = "up";
  private readonly sockets = new Set<Socket>();

  private constructor(
    private readonly listener: Server,
    /** Where the browser finds the server through this link, for a context's `baseURL`. */
    readonly url: string,
  ) {}

  /** Opens a link to the server on `port`. */
  static async open(port: number): Promise<Link> {
    const listener = createServer();
    await new Promise<void>((resolve, reject) => {
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", resolve);
    });
    const { port: own } = listener.address() as AddressInfo;
    const link = new Link(listener, `http://127.0.0.1:${own}`);
    listener.on("connection", (browser) => link.carry(browser, port));
    return link;
  }

  private carry(browser: Socket, port: number): void {
    this.track(browser);
    if (this.state === "down") {
      browser.destroy();
      return;
    }
    // Accepted, but never answered.
    if (this.state === "stalled") return;
    const server = dial(port, "127.0.0.1");
    this.track(server);
    browser.pipe(server);
    server.pipe(browser);
    browser.once("close", () => server.destroy());
    server.once("close", () => browser.destroy());
  }

  private track(socket: Socket): void {
    this.sockets.add(socket);
    socket.once("close", () => this.sockets.delete(socket));
    // Either end going away is how a connection ends, and "close" follows.
    socket.on("error", () => {});
  }

  private dropConnections(): void {
    for (const socket of this.sockets) socket.destroy();
  }

  /** Ends every connection, and refuses new ones. */
  cut(): void {
    this.state = "down";
    this.dropConnections();
  }

  /** Ends every connection, and leaves new ones unanswered, as a VPN that's up with no internet. */
  stall(): void {
    this.state = "stalled";
    this.dropConnections();
  }

  restore(): void {
    this.state = "up";
    // Those left unanswered while stalled never will be.
    this.dropConnections();
  }

  async close(): Promise<void> {
    this.dropConnections();
    await new Promise<void>((resolve, reject) => {
      this.listener.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

/**
 * Takes every page of `context`, which reaches the server through `link`, off the network, or
 * puts them back. The emulation is what tells pages and service workers that they're offline;
 * the link is what keeps them so.
 */
export async function setOffline(
  context: BrowserContext,
  link: Link,
  offline: boolean,
): Promise<void> {
  if (offline) {
    link.cut();
    await context.setOffline(true);
    return;
  }
  link.restore();
  await context.setOffline(false);
  // A phone says when it's back on the network, but Chromium doesn't tell a page opened while
  // the network was emulated away, which would leave the app waiting to try again on its own.
  for (const page of context.pages()) {
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
  }
}

/**
 * Waits until `page`'s service worker has kept the app on the device, and answers for the page.
 * Call it once a context's first page has loaded, before going anywhere else, as a phone would
 * stay on the page: WebKit can leave a service worker installing for good if the page that
 * registered it goes before it's done.
 */
export async function keptOnDevice(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          async () => (await navigator.serviceWorker.getRegistration())?.active?.state ?? null,
        ),
      { message: "The service worker didn't finish installing.", timeout: 15_000 },
    )
    .toBe("activated");
  const controlled = () => page.evaluate(() => navigator.serviceWorker.controller !== null);
  if (await controlled()) return;
  await page.reload();
  await expect.poll(controlled).toBe(true);
}
