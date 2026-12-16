import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { prefetchFor, RENDER_ON_REQUEST_PATHS, rendersOnRequest } from "./link-prefetch";

describe("prefetchFor", () => {
  it("should_not_prefetch_a_page_that_renders_on_every_request", () => {
    expect(prefetchFor("/fees")).toBe(false);
    expect(prefetchFor("/fees?fee=overdraft&state=TX#explorer")).toBe(false);
    expect(prefetchFor("/login")).toBe(false);
    expect(prefetchFor("/register")).toBe(false);
    expect(prefetchFor("/submit-fees?institution=42&claim=1")).toBe(false);
  });

  it("should_keep_the_default_for_cached_pages", () => {
    expect(prefetchFor("/fees/overdraft")).toBeUndefined();
    expect(prefetchFor("/reports")).toBeUndefined();
    expect(prefetchFor("/for-institutions#demo")).toBeUndefined();
    expect(rendersOnRequest("/feesx")).toBe(false);
  });
});

const SRC = join(__dirname, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "admin" || name === "pro" ? [] : sourceFiles(path);
    return path.endsWith(".tsx") && !path.endsWith(".test.tsx") ? [path] : [];
  });
}

describe("links to pages that render on every request", () => {
  it("should_set_prefetch_on_every_fixed_href_link_to_them", () => {
    const paths = RENDER_ON_REQUEST_PATHS.map((path) => path.replace(/[/-]/g, "\\$&")).join("|");
    const fixedHref = new RegExp(`href=(?:"|\\{"|\\{\`)(?:${paths})(?=["\`?#])`);
    const missing: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/<Link\b(?:=>|[^>])*?>/g)) {
        const tag = match[0];
        if (fixedHref.test(tag) && !/\bprefetch=/.test(tag)) {
          const line = text.slice(0, match.index).split("\n").length;
          missing.push(`${relative(SRC, file)}:${line}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
