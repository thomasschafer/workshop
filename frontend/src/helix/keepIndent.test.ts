import { describe, expect, it } from "vitest";
import { helixSettings } from "./config";
import { harness } from "./testing";

describe("keep-indent-on-escape", () => {
  it("is off by default, so leaving insert mode removes a blank new line's indentation", async () => {
    expect(helixSettings({}).options.keepIndentOnEscape).toBe(false);
    const h = harness("  #[a|]#\n");
    await h.keys("o<esc>");
    expect(h.state()).toBe("  a\n#[\n|]#");
  });

  it("keeps a blank new line's indentation when on", async () => {
    expect(helixSettings({ "keep-indent-on-escape": true }).options.keepIndentOnEscape).toBe(true);
    const h = harness("  #[a|]#\n", { options: { keepIndentOnEscape: true } });
    await h.keys("o<esc>");
    expect(h.state()).toBe("  a\n  #[\n|]#");
  });

  it("can be set with :set", async () => {
    const h = harness("  #[a|]#\n");
    await h.keys(":set keep-indent-on-escape true<ret>o<esc>");
    expect(h.state()).toBe("  a\n  #[\n|]#");
  });
});
