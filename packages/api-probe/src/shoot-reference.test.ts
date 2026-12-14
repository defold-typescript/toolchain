import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REFERENCE_PROJECT_DIR } from "./reference-proofs";
import { contentCrop, displaySize, largestWindow } from "./shoot-reference";

describe("largestWindow", () => {
  test("picks the window with the largest area", () => {
    expect(largestWindow("101 20 20\n102 960 568\n103 300 200\n")).toBe(102);
  });

  test("skips lines that are not a number, a width and a height", () => {
    expect(largestWindow("warning: something\n7 10\n8 x 4\n9 4 4\n")).toBe(9);
  });

  test("names no window when the listing holds none", () => {
    expect(largestWindow("")).toBeUndefined();
  });
});

describe("displaySize", () => {
  test("reads the [display] width and height, not another section's", () => {
    const text =
      "[project]\nwidth = 1\n\n[display]\nwidth = 960\nheight = 540\n\n[other]\nheight = 3\n";
    expect(displaySize(text)).toEqual({ width: 960, height: 540 });
  });

  test("throws when the size is missing", () => {
    expect(() => displaySize("[display]\nwidth = 960\n")).toThrow(/\[display\]/);
  });

  test("reads the reference project's window size", () => {
    const text = readFileSync(join(REFERENCE_PROJECT_DIR, "game.project"), "utf8");
    expect(displaySize(text)).toEqual({ width: 960, height: 540 });
  });
});

describe("contentCrop", () => {
  test("keeps the bottom rows that hold a drawing of the display's aspect", () => {
    expect(contentCrop(1920, 1136, { width: 960, height: 540 })).toEqual({
      height: 1080,
      offsetY: 56,
    });
  });

  test("keeps every row when the capture has no title bar", () => {
    expect(contentCrop(960, 540, { width: 960, height: 540 })).toEqual({ height: 540, offsetY: 0 });
  });

  test("throws when the capture is shorter than the drawing", () => {
    expect(() => contentCrop(1920, 1000, { width: 960, height: 540 })).toThrow(/1920x1000/);
  });
});
