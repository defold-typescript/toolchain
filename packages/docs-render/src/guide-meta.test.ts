import { describe, expect, test } from "bun:test";
import { deriveGuideMeta } from "./guide-meta";

describe("deriveGuideMeta", () => {
  test("takes the first H1 as title and the first prose paragraph as summary", () => {
    const meta = deriveGuideMeta("# Real Title\n\nFirst prose sentence. Second sentence.\n");
    expect(meta.title).toBe("Real Title");
    expect(meta.summary).toBe("First prose sentence.");
  });

  test("returns title undefined when the body has no H1", () => {
    const meta = deriveGuideMeta("## Only a subheading\n\nSome prose here.\n");
    expect(meta.title).toBeUndefined();
    expect(meta.summary).toBe("Some prose here.");
  });

  test("returns summary undefined when there is no prose paragraph", () => {
    const meta = deriveGuideMeta("# Title\n\n## Subheading\n\n- a list item\n- another\n");
    expect(meta.title).toBe("Title");
    expect(meta.summary).toBeUndefined();
  });

  test("skips a logo image and a badge row to reach the first prose paragraph", () => {
    const meta = deriveGuideMeta(
      "# defold-typescript\n\n![logo](logo.png#max-width=200)\n\n[![npm](https://img.shields.io/npm/v/x)](https://npmjs.com/x)\n\nBuild your game in TypeScript.\n",
    );
    expect(meta.summary).toBe("Build your game in TypeScript.");
  });

  test("skips fenced code and headings when locating the lead paragraph", () => {
    const meta = deriveGuideMeta(
      "# Title\n\n```ts\n# not a heading\nconst x = 1;\n```\n\nActual lead.\n",
    );
    expect(meta.title).toBe("Title");
    expect(meta.summary).toBe("Actual lead.");
  });

  test("caps a long single-line paragraph to one sentence", () => {
    const meta = deriveGuideMeta(
      "# T\n\nThe `.ts` file compiles fine. A second sentence follows.\n",
    );
    expect(meta.summary).toBe("The `.ts` file compiles fine.");
  });
});
