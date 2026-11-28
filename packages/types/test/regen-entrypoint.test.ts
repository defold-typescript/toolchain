import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import {
  assertSrcAugmentationScoping,
  committedFieldCorrectionTargets,
  GO_INSTANCE_SRC_FUNCTIONS,
  RESTRICTED_SRC_AUGMENTATIONS,
  type RegenIo,
  regenerate,
  SRC_AUGMENTATION_MODULES,
} from "../scripts/regen";
import type { FieldCorrectionTables } from "../src/field-correction-coverage";

const PACKAGE_ROOT = resolve(import.meta.dir, "..");

// Match the contract lines `regen.ts` prints once each guard has run; see the
// comment beside each `console.log`.
const SCOPING_CHECKED_PREFIX = "src augmentation scoping checked:";
const COVERAGE_CHECKED_PREFIX = "field correction coverage checked:";

const declaresGlobal = (namespace: string, body = ""): string =>
  ["export {};", "declare global {", `  namespace ${namespace} {${body}}`, "}", ""].join("\n");

// One stub per function, each grouped into the namespace it is qualified by.
const declaresFunctions = (refs: readonly string[]): string => {
  const byNamespace = new Map<string, string[]>();
  for (const ref of refs) {
    const dot = ref.lastIndexOf(".");
    const namespace = ref.slice(0, dot);
    byNamespace.set(namespace, [
      ...(byNamespace.get(namespace) ?? []),
      `function ${ref.slice(dot + 1)}(): void;`,
    ]);
  }
  return [
    "export {};",
    "declare global {",
    ...[...byNamespace].map(([namespace, fns]) => `  namespace ${namespace} { ${fns.join(" ")} }`),
    "}",
    "",
  ].join("\n");
};

// What each augmentation's markers promise: a restricted one re-opens its
// namespace, and one marked as needing a game object declares exactly the
// functions its marker lists.
function satisfiedAugmentation(name: string): string {
  const restricted = RESTRICTED_SRC_AUGMENTATIONS[name];
  if (restricted !== undefined) return declaresGlobal(restricted);
  const listed = GO_INSTANCE_SRC_FUNCTIONS[name];
  if (listed !== undefined) return declaresFunctions(listed);
  return "export {};\n";
}

// A surface root the production loader accepts: every name it will look for
// exists and keeps its markers' promises, so only the override under test can
// violate the guard.
function syntheticRoot(overrides: Record<string, string>): string {
  const root = mkdtempSync(resolve(tmpdir(), "regen-entrypoint-"));
  mkdirSync(resolve(root, "src"), { recursive: true });
  for (const name of SRC_AUGMENTATION_MODULES) {
    writeFileSync(
      resolve(root, "src", `${name}.d.ts`),
      overrides[name] ?? satisfiedAugmentation(name),
    );
  }
  return root;
}

describe("assertSrcAugmentationScoping", () => {
  test("the real package root passes the guard, and reports what it checked", async () => {
    const checked = await assertSrcAugmentationScoping(PACKAGE_ROOT);
    expect(checked).toBe(SRC_AUGMENTATION_MODULES.length);
  });

  test("an unmarked augmentation re-opening a restricted namespace rejects", async () => {
    const root = syntheticRoot({
      "go-overloads": ["export {};", "declare global {", "  namespace gui {}", "}"].join("\n"),
    });
    try {
      const error = await assertSrcAugmentationScoping(root).then(
        () => undefined,
        (reason: unknown) => reason,
      );
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain("go-overloads");
      expect((error as Error).message).toContain("gui");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  async function scopingError(root: string): Promise<Error | undefined> {
    try {
      const error = await assertSrcAugmentationScoping(root).then(
        () => undefined,
        (reason: unknown) => reason,
      );
      if (error !== undefined) expect(error).toBeInstanceOf(Error);
      return error as Error | undefined;
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  test("a root whose augmentations keep their markers' promises passes", async () => {
    expect(await scopingError(syntheticRoot({}))).toBeUndefined();
  });

  test("an unmarked augmentation declaring a function that needs a game object rejects", async () => {
    const error = await scopingError(
      syntheticRoot({
        "msg-overloads": declaresGlobal("sprite", " function play_flipbook(): void; "),
      }),
    );
    expect(error?.message).toContain('"msg-overloads"');
    expect(error?.message).toContain("sprite.play_flipbook");
  });

  test("a marked augmentation that declares no function needing a game object rejects", async () => {
    const error = await scopingError(
      syntheticRoot({
        "go-overloads": declaresGlobal("go", " function property(name: string): void; "),
      }),
    );
    expect(error?.message).toContain('"go-overloads"');
    expect(error?.message).toContain("declares no function that needs a game object");
  });

  test("a marked augmentation declaring a function its list omits rejects", async () => {
    const listed = GO_INSTANCE_SRC_FUNCTIONS["go-overloads"] ?? [];
    expect(listed.length).toBeGreaterThan(0);
    const error = await scopingError(
      syntheticRoot({ "go-overloads": declaresFunctions([...listed, "go.render_safe"]) }),
    );
    expect(error?.message).toContain('"go-overloads"');
    expect(error?.message).toContain("go.render_safe");
  });

  test("a marked augmentation that does not declare a function its list names rejects", async () => {
    const error = await scopingError(
      syntheticRoot({ "go-overloads": declaresFunctions(["go.get", "go.set"]) }),
    );
    expect(error?.message).toContain('"go-overloads"');
    expect(error?.message).toContain("go.property");
    expect(error?.message).toContain("does not declare");
  });
});

describe("the regeneration entry point", () => {
  test(
    "runs the scoping and coverage guards before it writes anything, and exits clean",
    () => {
      const proc = Bun.spawnSync(["bun", "scripts/regen.ts"], {
        cwd: PACKAGE_ROOT,
        stdout: "pipe",
        stderr: "pipe",
        timeout: 120_000,
      });
      const output = proc.stdout.toString();
      if (proc.exitCode !== 0) {
        throw new Error(`bun scripts/regen.ts failed:\n${output}${proc.stderr.toString()}`);
      }

      const lines = output.split("\n");
      const checked = lines.findIndex((line) => line.startsWith(SCOPING_CHECKED_PREFIX));
      const firstWrite = lines.findIndex((line) => line.startsWith("wrote "));
      expect(checked).toBeGreaterThanOrEqual(0);
      expect(firstWrite).toBeGreaterThanOrEqual(0);
      expect(checked).toBeLessThan(firstWrite);

      const count = (lines[checked] ?? "").slice(SCOPING_CHECKED_PREFIX.length).match(/\d+/)?.[0];
      expect(count).toBe(String(SRC_AUGMENTATION_MODULES.length));

      const covered = lines.findIndex((line) => line.startsWith(COVERAGE_CHECKED_PREFIX));
      expect(covered).toBeGreaterThanOrEqual(0);
      expect(covered).toBeLessThan(firstWrite);
      const targets = (lines[covered] ?? "")
        .slice(COVERAGE_CHECKED_PREFIX.length)
        .match(/\d+/)?.[0];
      expect(targets).toBe(String(committedFieldCorrectionTargets().length));
    },
    { timeout: 180_000 },
  );
});

interface Recording {
  readonly mkdirs: string[];
  readonly writes: string[];
  readonly logs: string[];
}

function recordingIo(): { io: RegenIo; recording: Recording } {
  const recording: Recording = { mkdirs: [], writes: [], logs: [] };
  return {
    recording,
    io: {
      mkdir: (path) => recording.mkdirs.push(path),
      write: (path) => recording.writes.push(path),
      log: (line) => recording.logs.push(line),
    },
  };
}

describe("regenerate", () => {
  // `go.get_position` is declared by every committed target and has no `nosuch`
  // param, so every target reports the key as stranded.
  const STRANDED = "go.get_position:param:nosuch:field";
  const stranded: FieldCorrectionTables = {
    required: new Map([[STRANDED, {}]]),
    list: new Map(),
    optionality: new Map(),
  };

  test("a stranded field correction rejects before any directory or file is written", async () => {
    const { io, recording } = recordingIo();
    const error = await regenerate({ io, fieldCorrectionTables: stranded }).then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toContain(STRANDED);
    for (const { id } of committedFieldCorrectionTargets()) expect(message).toContain(id);
    expect(recording.writes).toEqual([]);
    expect(recording.mkdirs).toEqual([]);
    expect(recording.logs.some((line) => line.startsWith(COVERAGE_CHECKED_PREFIX))).toBe(false);
  });
});
