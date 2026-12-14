import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REFERENCE_PROJECT_DIR, type RuntimeProof, referenceProofs } from "./reference-proofs";
import type { ProofRun } from "./run-reference";
import { contentCrop, displaySize, keepShot, largestWindow } from "./shoot-reference";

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

describe("keepShot", () => {
  const FENCE = "```";
  const proof = referenceProofs(
    "shots",
    [
      "# Shots",
      "<!-- proof: shots/held shot=held.png -->",
      `${FENCE}ts title="a.ts"\nprint("held");\n${FENCE}`,
      `${FENCE}lua original\nprint("held")\n${FENCE}`,
      `${FENCE}text output\nDEBUG:SCRIPT: held\n${FENCE}`,
      "",
    ].join("\n\n"),
  )[0] as RuntimeProof;

  const dirs: string[] = [];
  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  function files(): { readonly staged: string; readonly dest: string } {
    const dir = mkdtempSync(join(tmpdir(), "defold-reference-keep-"));
    dirs.push(dir);
    const staged = join(dir, "staged.png");
    const dest = join(dir, "held.png");
    writeFileSync(staged, "new bytes");
    writeFileSync(dest, "old bytes");
    return { staged, dest };
  }

  function proofRun(change: Partial<ProofRun>): ProofRun {
    return {
      proof,
      variant: "ts",
      lines: ["DEBUG:SCRIPT: held"],
      done: true,
      exitCode: 0,
      log: "the engine log",
      ...change,
    };
  }

  test("reads the proof the run checks", () => {
    expect([proof.id, proof.shot, proof.output]).toEqual([
      "shots/held",
      "held.png",
      ["DEBUG:SCRIPT: held"],
    ]);
  });

  test("keeps the capture of a run that held its proof and exited 0", () => {
    const { staged, dest } = files();
    expect(keepShot(proofRun({}), staged, dest)).toBe(dest);
    expect(readFileSync(dest, "utf8")).toBe("new bytes");
  });

  test("refuses the capture of a run that printed its fence but exited 1", () => {
    const { staged, dest } = files();
    expect(() => keepShot(proofRun({ exitCode: 1 }), staged, dest)).toThrow(
      /shots\/held[^\n]*exit 1[^\n]*\n[\s\S]*the engine log/,
    );
    expect(readFileSync(dest, "utf8")).toBe("old bytes");
  });

  test("refuses the capture of a run that never logged PROOF_DONE", () => {
    const { staged, dest } = files();
    expect(() => keepShot(proofRun({ done: false }), staged, dest)).toThrow(/shots\/held/);
    expect(readFileSync(dest, "utf8")).toBe("old bytes");
  });

  test("refuses the capture of a run that printed other lines", () => {
    const { staged, dest } = files();
    expect(() =>
      keepShot(proofRun({ lines: ["DEBUG:SCRIPT: held", "DEBUG:SCRIPT: extra"] }), staged, dest),
    ).toThrow(/shots\/held/);
    expect(readFileSync(dest, "utf8")).toBe("old bytes");
  });

  test("refuses the capture of a run that printed as many lines as its fence, one of them different", () => {
    const { staged, dest } = files();
    const run = proofRun({ lines: ["DEBUG:SCRIPT: other"] });
    expect(run.lines).toHaveLength(proof.output.length);
    expect(() => keepShot(run, staged, dest)).toThrow(
      /shots\/held[^\n]*exit 0[^\n]*did not print its output fence/,
    );
    expect(readFileSync(dest, "utf8")).toBe("old bytes");
  });
});
