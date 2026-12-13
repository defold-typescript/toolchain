import { describe, expect, test } from "bun:test";
import { withBase } from "./base";

// Outside Vite (the Bun test runner) `import.meta.env` is undefined, so the base
// resolves to `/` and every call is an identity on an already root-absolute
// path. The subpath rewrite (`/toolchain/...`) is verified by the build itself.
describe("withBase at the domain root", () => {
  test("leaves a root-absolute route unchanged", () => {
    expect(withBase("/api")).toBe("/api");
    expect(withBase("/api/go")).toBe("/api/go");
  });

  test("maps the home path to itself", () => {
    expect(withBase("/")).toBe("/");
  });

  test("normalizes a manifest-relative path to root-absolute", () => {
    expect(withBase("static/client.js")).toBe("/static/client.js");
  });
});

// The base is read on every call, so setting the build-time token around a call
// is how Vite's `define` reaches it under a subpath.
function underBase<T>(docsBase: string, run: () => T): T {
  const scope = globalThis as { __DOCS_BASE__?: string };
  scope.__DOCS_BASE__ = docsBase;
  try {
    return run();
  } finally {
    delete scope.__DOCS_BASE__;
  }
}

describe("withBase under a subpath", () => {
  test("prefixes a root-absolute route", () => {
    expect(underBase("/toolchain/", () => withBase("/x"))).toBe("/toolchain/x");
  });

  test("leaves an absolute URL unchanged", () => {
    expect(underBase("/toolchain/", () => withBase("https://example.com/x"))).toBe(
      "https://example.com/x",
    );
    expect(underBase("/toolchain/", () => withBase("http://example.com/x"))).toBe(
      "http://example.com/x",
    );
  });

  test("returns to the domain root once the token is gone", () => {
    underBase("/toolchain/", () => withBase("/x"));
    expect(withBase("/x")).toBe("/x");
  });
});
