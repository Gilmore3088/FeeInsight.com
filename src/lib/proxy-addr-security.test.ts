// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// proxy-addr only ever reached this repo through shadcn 3's MCP SDK -> express (a dev path; see
// docs/project/findings/2026-10-19-proxy-addr-development-security.md). shadcn 4 (Dec 7 security
// check) no longer installs it. The behavioural probes of the patched 2.0.8 went with it, so the
// guard now holds the lock file: proxy-addr stays out, or comes back at the patched version or later.
const lock = JSON.parse(readFileSync(path.join(process.cwd(), "package-lock.json"), "utf8")) as {
  packages: Record<string, { version?: string }>;
};
const installed = Object.entries(lock.packages)
  .filter(([key]) => key === "node_modules/proxy-addr" || key.endsWith("/node_modules/proxy-addr"))
  .map(([key, entry]) => ({ key, version: entry.version ?? "" }));

function atLeast(version: string, minimum: [number, number, number]) {
  const parts = version.split(".").map((part) => Number.parseInt(part, 10));
  for (let i = 0; i < 3; i += 1) {
    if ((parts[i] ?? 0) !== minimum[i]) return (parts[i] ?? 0) > minimum[i];
  }
  return true;
}

describe("proxy-addr trust-subnet patch in the lock file", () => {
  it("installs no proxy-addr older than the patched 2.0.8", () => {
    expect(installed.filter(({ version }) => !atLeast(version, [2, 0, 8]))).toEqual([]);
  });
  it("reads the lock file it guards", () => {
    expect(Object.keys(lock.packages).length).toBeGreaterThan(100);
  });
});
