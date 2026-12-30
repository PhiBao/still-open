import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../", import.meta.url);

function read(path: string): string {
  return readFileSync(new URL(path, root), "utf8");
}

describe("fresh project configuration", () => {
  it("keeps the app on Node 24 and declares its build scripts", () => {
    const pkg = JSON.parse(read("package.json")) as {
      engines: { node: string };
      scripts: Record<string, string>;
    };
    expect(pkg.engines.node).toBe(">=24");
    expect(pkg.scripts.check).toBeDefined();
    expect(pkg.scripts.build).toBeDefined();
  });

  it("keeps credentials out of the client-prefixed environment names", () => {
    const example = read(".env.example");
    const assignments = example
      .split("\n")
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => line.split("=")[0]);
    expect(assignments).toContain("DEEPGRAM_API_KEY");
    expect(assignments).toContain("SPEECH_ENABLED");
    expect(assignments.filter((name) => name?.startsWith("VITE_"))).toEqual([
      "VITE_CONVEX_URL",
      "VITE_BUILD_REVISION",
    ]);
    const values = example
      .split("\n")
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => line.slice(line.indexOf("=") + 1));
    for (const value of values) {
      expect(value.length).toBeLessThan(30);
    }
  });

  it("ignores local credentials and test output", () => {
    const ignore = read(".gitignore");
    expect(ignore).toContain(".env");
    expect(ignore).toContain("!.env.example");
    expect(ignore).toContain("test-results/");
    expect(ignore).toContain(".convex/");
  });
});
