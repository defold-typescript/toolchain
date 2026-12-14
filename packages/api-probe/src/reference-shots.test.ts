import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { withBase } from "@defold-typescript/docs-render/base";
import { REFERENCE_IMG_DIR, REFERENCE_SERIES } from "./reference-proofs";
import { shotFindings } from "./reference-shots";

const GUIDE_DIR = resolve(import.meta.dir, "..", "..", "docs", "guide");
// Rendering runs Shiki over every fence, and the Windows runner is slower.
const RENDER_TIMEOUT_MS = 30_000;
const FENCE = "```";
const FIRST = `${REFERENCE_SERIES}/01-first.md`;
const SECOND = `${REFERENCE_SERIES}/02-second.md`;
const ONE = "../img/actual-defold-reference/one.png";
const ROOT_ONE = "/img/actual-defold-reference/one.png";

function fence(info: string, body: string): string {
  return `${FENCE}${info}\n${body}\n${FENCE}`;
}

function page(...blocks: string[]): string {
  return `${blocks.join("\n\n")}\n`;
}

function shotPage(id: string, shot: string, ...after: string[]): string {
  return page(
    "# Article",
    "Opening prose.",
    `<!-- proof: ${id} shot=${shot} -->`,
    fence('ts title="a.ts"', "a();"),
    fence("lua original", "a()"),
    fence("text output", ""),
    ...after,
  );
}

const guideDirs: string[] = [];
afterAll(() => {
  for (const dir of guideDirs) rmSync(dir, { recursive: true, force: true });
});

function writeGuide(articles: Record<string, string>, captures: readonly string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "defold-reference-shots-"));
  guideDirs.push(dir);
  mkdirSync(join(dir, REFERENCE_SERIES));
  writeFileSync(join(dir, REFERENCE_SERIES, "README.md"), "# Series\n");
  for (const [name, text] of Object.entries(articles)) {
    writeFileSync(join(dir, REFERENCE_SERIES, name), text);
  }
  if (captures.length > 0) {
    const imgDir = join(dir, "img", REFERENCE_SERIES);
    mkdirSync(imgDir, { recursive: true });
    for (const name of captures) writeFileSync(join(imgDir, name), "not really a png");
  }
  return dir;
}

// A call with the deploy base set the way Vite's `define` sets it for the
// build, cleared afterwards so no other test sees it.
async function underBase<T>(docsBase: string, run: () => Promise<T>): Promise<T> {
  const scope = globalThis as { __DOCS_BASE__?: string };
  scope.__DOCS_BASE__ = docsBase;
  try {
    return await run();
  } finally {
    delete scope.__DOCS_BASE__;
  }
}

describe("shotFindings", () => {
  test(
    "a shot whose only image sits in a one-line HTML comment is not shown",
    async () => {
      const dir = writeGuide(
        { "01-first.md": shotPage("first/one", "one.png", `<!-- ![Figure 1. One.](${ONE}) -->`) },
        ["one.png"],
      );
      expect(await shotFindings(dir)).toEqual([`${FIRST}: does not show shot one.png`]);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a shot whose only image sits in a three-line HTML comment is not shown",
    async () => {
      const dir = writeGuide(
        {
          "01-first.md": shotPage("first/one", "one.png", `<!--\n![Figure 1. One.](${ONE})\n-->`),
        },
        ["one.png"],
      );
      expect(await shotFindings(dir)).toEqual([`${FIRST}: does not show shot one.png`]);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a shot whose only image sits in a code fence is not shown",
    async () => {
      const dir = writeGuide(
        {
          "01-first.md": shotPage("first/one", "one.png", fence("md", `![Figure 1. One.](${ONE})`)),
        },
        ["one.png"],
      );
      expect(await shotFindings(dir)).toEqual([`${FIRST}: does not show shot one.png`]);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a visible image of the shot holds, plain and with a max-width hint",
    async () => {
      const plain = writeGuide(
        { "01-first.md": shotPage("first/one", "one.png", `![Figure 1. One.](${ONE})`) },
        ["one.png"],
      );
      expect(await shotFindings(plain)).toEqual([]);
      const hinted = writeGuide(
        {
          "01-first.md": shotPage(
            "first/one",
            "one.png",
            `![Figure 1. One.](${ONE}#max-width=480)`,
          ),
        },
        ["one.png"],
      );
      expect(await shotFindings(hinted)).toEqual([]);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a shot linked only by a root-absolute path is not shown, by reference or direct",
    async () => {
      const byReference = writeGuide(
        {
          "01-first.md": shotPage(
            "first/one",
            "one.png",
            "![Figure 1. One.][one]",
            `[one]: ${ROOT_ONE}`,
          ),
        },
        ["one.png"],
      );
      expect(await shotFindings(byReference)).toEqual([`${FIRST}: does not show shot one.png`]);
      const direct = writeGuide(
        { "01-first.md": shotPage("first/one", "one.png", `![Figure 1. One.](${ROOT_ONE})`) },
        ["one.png"],
      );
      expect(await shotFindings(direct)).toEqual([`${FIRST}: does not show shot one.png`]);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a shot linked by a relative path written by reference holds",
    async () => {
      const dir = writeGuide(
        {
          "01-first.md": shotPage(
            "first/one",
            "one.png",
            "![Figure 1. One.][one]",
            `[one]: ${ONE}`,
          ),
        },
        ["one.png"],
      );
      expect(await shotFindings(dir)).toEqual([]);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "leaves the deploy base as it found it",
    async () => {
      const dir = writeGuide(
        { "01-first.md": shotPage("first/one", "one.png", `![Figure 1. One.](${ONE})`) },
        ["one.png"],
      );
      expect(await shotFindings(dir)).toEqual([]);
      expect(withBase("/x")).toBe("/x");
      const underOuterBase = await underBase("/toolchain/", async () => [
        await shotFindings(dir),
        withBase("/x"),
      ]);
      expect(underOuterBase).toEqual([[], "/toolchain/x"]);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a shot shown only in another article is missing from its own and stray in the other",
    async () => {
      const dir = writeGuide(
        {
          "01-first.md": shotPage("first/one", "one.png"),
          "02-second.md": page("# Second", `![Figure 1. One.](${ONE})`),
        },
        ["one.png"],
      );
      expect(await shotFindings(dir)).toEqual([
        `${FIRST}: does not show shot one.png`,
        `${SECOND}: shows one.png, which no proof in it takes`,
      ]);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a shot with no capture on disk is reported",
    async () => {
      const dir = writeGuide(
        { "01-first.md": shotPage("first/one", "one.png", `![Figure 1. One.](${ONE})`) },
        [],
      );
      expect(await shotFindings(dir)).toEqual([
        "one.png: no capture in img/actual-defold-reference",
      ]);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a capture no shot takes is reported",
    async () => {
      const dir = writeGuide(
        { "01-first.md": shotPage("first/one", "one.png", `![Figure 1. One.](${ONE})`) },
        ["one.png", "stale.png"],
      );
      expect(await shotFindings(dir)).toEqual(["stale.png: a capture no shot takes"]);
    },
    RENDER_TIMEOUT_MS,
  );
});

describe("the Actual Defold Reference series", () => {
  test("reads its captures from the folder shoot:reference writes", () => {
    expect(REFERENCE_IMG_DIR.replaceAll("\\", "/")).toBe(
      join(GUIDE_DIR, "img", REFERENCE_SERIES).replaceAll("\\", "/"),
    );
  });

  test(
    "shows each shot in its own article, with one capture per shot",
    async () => {
      expect(await shotFindings(GUIDE_DIR)).toEqual([]);
    },
    RENDER_TIMEOUT_MS,
  );
});
