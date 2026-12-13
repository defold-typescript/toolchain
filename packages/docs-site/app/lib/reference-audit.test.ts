import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { guideFiles } from "@defold-typescript/docs-render/guide-files";
import { findDanglingReferences } from "./reference-audit";

const REPO_ROOT = join(import.meta.dir, "../../../..");
const GUIDE_DIR = join(REPO_ROOT, "packages/docs/guide");

const fixtureDir = mkdtempSync(join(tmpdir(), "reference-audit-"));
afterAll(() => rmSync(fixtureDir, { recursive: true, force: true }));

writeFileSync(
  join(fixtureDir, "target.md"),
  "# Target\n\n## First Section\n\nbody\n\n### Nested Heading\n\nmore\n",
);
writeFileSync(join(fixtureDir, "asset.json"), "{}\n");

describe("findDanglingReferences — relative .md links", () => {
  test("a link to an existing sibling with a valid anchor is clean", () => {
    const text = "See [first](./target.md#first-section) and [nested](./target.md#nested-heading).";
    expect(findDanglingReferences(text, fixtureDir, REPO_ROOT)).toEqual([]);
  });

  test("a link to a missing .md file is reported", () => {
    const text = "See [gone](./does-not-exist.md).";
    const out = findDanglingReferences(text, fixtureDir, REPO_ROOT);
    expect(out.length).toBe(1);
    expect(out[0]?.reference).toBe("./does-not-exist.md");
    expect(out[0]?.reason).toContain("does-not-exist.md");
  });

  test("a link to an existing file but a missing anchor is reported", () => {
    const text = "See [bad](./target.md#no-such-heading).";
    const out = findDanglingReferences(text, fixtureDir, REPO_ROOT);
    expect(out.length).toBe(1);
    expect(out[0]?.reference).toBe("./target.md#no-such-heading");
    expect(out[0]?.reason).toContain("no-such-heading");
  });

  test("external and root-absolute links are ignored", () => {
    const text = "[ext](https://example.com/x.md) [abs](/foo.md)";
    expect(findDanglingReferences(text, fixtureDir, REPO_ROOT)).toEqual([]);
  });
});

describe("findDanglingReferences — relative non-.md links", () => {
  test("a link to an existing non-.md repo file is clean", () => {
    const text = "See the [asset](./asset.json).";
    expect(findDanglingReferences(text, fixtureDir, REPO_ROOT)).toEqual([]);
  });

  test("a missing non-.md file (e.g. an example dir) is reported", () => {
    const text = "The [platformer example](../examples/platformer/) is a worked conversion.";
    const out = findDanglingReferences(text, fixtureDir, REPO_ROOT);
    expect(out.length).toBe(1);
    expect(out[0]?.reference).toBe("../examples/platformer/");
    expect(out[0]?.reason).toContain("missing file");
  });

  test("relative image links are skipped (their own asset pipeline, not repo paths)", () => {
    const text = "![shot](./nope.png) and a [sizing hint](./img/missing.svg#max-width=200)";
    expect(findDanglingReferences(text, fixtureDir, REPO_ROOT)).toEqual([]);
  });
});

describe("findDanglingReferences — same-page fragments", () => {
  test("a fragment matching a heading in the same text is clean", () => {
    const text = "## First Section\n\nbody [jump](#first-section)";
    expect(findDanglingReferences(text, fixtureDir, REPO_ROOT)).toEqual([]);
  });

  test("a fragment with no matching heading in the same text is reported", () => {
    const text = "## First Section\n\nbody [gone](#no-such-section)";
    const out = findDanglingReferences(text, fixtureDir, REPO_ROOT);
    expect(out.length).toBe(1);
    expect(out[0]?.reference).toBe("#no-such-section");
    expect(out[0]?.reason).toBe("missing anchor: #no-such-section");
  });
});

describe("findDanglingReferences — backtick repo paths", () => {
  test("an existing repo path is clean", () => {
    const text = "See `packages/docs-render/src/headings.ts` for the slugifier.";
    expect(findDanglingReferences(text, fixtureDir, REPO_ROOT)).toEqual([]);
  });

  test("a non-existent repo path is reported", () => {
    const text = "See `packages/does-not-exist/foo.ts`.";
    const out = findDanglingReferences(text, fixtureDir, REPO_ROOT);
    expect(out.length).toBe(1);
    expect(out[0]?.reference).toBe("packages/does-not-exist/foo.ts");
  });

  test("a backtick that is not a repo path is ignored", () => {
    const text = "Call `go.get_position` and `bun run build`.";
    expect(findDanglingReferences(text, fixtureDir, REPO_ROOT)).toEqual([]);
  });

  test("a trailing-slash directory path is checked as a directory", () => {
    const text = "Look in `packages/docs-site/app/`.";
    expect(findDanglingReferences(text, fixtureDir, REPO_ROOT)).toEqual([]);
  });
});

describe("corpus guard", () => {
  test("no guide file carries a dangling internal reference", () => {
    const files = guideFiles(GUIDE_DIR).map((file) => join(GUIDE_DIR, file));
    const danglers = files.flatMap((file) =>
      findDanglingReferences(readFileSync(file, "utf8"), dirname(file), REPO_ROOT).map((d) => ({
        ...d,
        file,
      })),
    );
    expect(danglers).toEqual([]);
  });
});
