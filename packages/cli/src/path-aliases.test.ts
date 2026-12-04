import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as ts from "typescript";
import { runBuild } from "./build";
import { BuildFailureError } from "./build-output";
import { lookupChunkLocation } from "./console-source-map";
import { readProjectPathAliases } from "./path-aliases";
import { linkDir } from "./symlink.test-support";

let tmp: string;

beforeEach(() => {
  tmp = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "defold-typescript-aliases-")));
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function writeAt(root: string, rel: string, contents: string): void {
  const abs = path.join(root, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, contents);
}

function tsconfigWith(
  paths: Record<string, string[]> | undefined,
  extra: Record<string, unknown> = {},
): string {
  return JSON.stringify(
    {
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        strict: true,
        ...(paths !== undefined ? { paths } : {}),
        ...extra,
      },
      include: ["src/**/*.ts"],
    },
    null,
    2,
  );
}

// The entries `init` writes for a pinned target, which belong to the toolchain.
const MANAGED_PATHS: Record<string, string[]> = {
  "@defold-typescript/types": ["./.defold-types/defold-1.12.0/pinned/index.d.ts"],
  "@defold-typescript/types/script": ["./.defold-types/defold-1.12.0/kinds/script.d.ts"],
};

describe("readProjectPathAliases", () => {
  test("drops the toolchain's keys and keeps the project's in order", () => {
    writeAt(
      tmp,
      "tsconfig.json",
      tsconfigWith({
        "@lib/*": ["./src/lib/*"],
        ...MANAGED_PATHS,
        "@app/math": ["./src/lib/math", "./src/fallback/math"],
      }),
    );

    const aliases = readProjectPathAliases(tmp);

    expect(aliases).toEqual({
      "@lib/*": ["./src/lib/*"],
      "@app/math": ["./src/lib/math", "./src/fallback/math"],
    });
    expect(Object.keys(aliases ?? {})).toEqual(["@lib/*", "@app/math"]);
  });

  test("rebases an inherited target and a configDir-placeholder target onto the project", () => {
    writeAt(
      tmp,
      "configs/base.json",
      JSON.stringify({
        compilerOptions: {
          paths: {
            "@lib/*": ["../src/lib/*"],
            // biome-ignore lint/suspicious/noTemplateCurlyInString: TypeScript's own config placeholder, written literally
            "@cfg/*": ["${configDir}/src/cfg/*"],
            "@shared/*": ["../../shared/*"],
          },
        },
      }),
    );
    writeAt(
      tmp,
      "tsconfig.json",
      JSON.stringify({ extends: "./configs/base.json", include: ["src/**/*.ts"] }),
    );

    expect(readProjectPathAliases(tmp)).toEqual({
      "@lib/*": ["./src/lib/*"],
      "@cfg/*": ["./src/cfg/*"],
      "@shared/*": ["../shared/*"],
    });
  });

  test("rebases each target from baseUrl when one is set", () => {
    writeAt(
      tmp,
      "tsconfig.json",
      tsconfigWith({ "@lib/*": ["lib/*"] }, { baseUrl: "src", ignoreDeprecations: "6.0" }),
    );

    expect(readProjectPathAliases(tmp)).toEqual({ "@lib/*": ["./src/lib/*"] });
  });

  test("is undefined with no tsconfig, no paths, or only the toolchain's keys", () => {
    expect(readProjectPathAliases(tmp)).toBeUndefined();

    writeAt(tmp, "tsconfig.json", tsconfigWith(undefined));
    expect(readProjectPathAliases(tmp)).toBeUndefined();

    writeAt(tmp, "tsconfig.json", tsconfigWith(MANAGED_PATHS));
    expect(readProjectPathAliases(tmp)).toBeUndefined();
  });
});

// Object spread, so the helper registers a lualib feature and the bundle is written.
const MATH = [
  "export function double(n: number): number {",
  "  const pair = { ...{ a: n }, b: n };",
  "  return pair.a + pair.b;",
  "}",
  "",
].join("\n");

// The exported value splits the script into a companion.
function scriptImporting(specifier: string): string {
  return [
    'import { defineScript } from "@defold-typescript/types";',
    `import { double } from "${specifier}";`,
    "",
    "export const SCALE = 2;",
    "",
    "defineScript({",
    "  init() {",
    "    print(double(SCALE));",
    "  },",
    "});",
    "",
  ].join("\n");
}

function scaffold(name: string, files: Record<string, string>): string {
  const root = path.join(tmp, name);
  for (const [rel, text] of Object.entries(files)) {
    writeAt(root, rel, text);
  }
  return root;
}

function writtenOutputs(root: string, written: readonly string[]): Record<string, string> {
  return Object.fromEntries(
    written
      .filter((rel) => !rel.endsWith(".map"))
      .sort()
      .map((rel) => [rel, readFileSync(path.join(root, rel), "utf8")]),
  );
}

describe("runBuild with path aliases", () => {
  test("an aliased import builds what its relative twin builds", () => {
    const aliased = scaffold("aliased", {
      "tsconfig.json": tsconfigWith({ ...MANAGED_PATHS, "@lib/*": ["./src/lib/*"] }),
      "src/main.ts": scriptImporting("@lib/math"),
      "src/lib/math.ts": MATH,
    });
    const relative = scaffold("relative", {
      "tsconfig.json": tsconfigWith(MANAGED_PATHS),
      "src/main.ts": scriptImporting("./lib/math"),
      "src/lib/math.ts": MATH,
    });

    const viaAlias = runBuild({ cwd: aliased });
    const viaRelative = runBuild({ cwd: relative });

    const relativeOutputs = writtenOutputs(relative, viaRelative.written);
    expect(Object.keys(relativeOutputs)).toEqual(
      expect.arrayContaining(["src/main.ts.script", "src/main.lua", "src/lib/math.lua"]),
    );
    expect(writtenOutputs(aliased, viaAlias.written)).toEqual(relativeOutputs);

    const chunk = "src/main.ts.script";
    const callLine =
      (relativeOutputs[chunk] ?? "").split("\n").findIndex((line) => line.includes("double(")) + 1;
    const sourceLine =
      scriptImporting("./lib/math")
        .split("\n")
        .findIndex((line) => line.includes("double(SCALE)")) + 1;
    expect(lookupChunkLocation(relative, chunk, callLine)).toMatchObject({ line: sourceLine });
    expect(lookupChunkLocation(aliased, chunk, callLine)).toMatchObject({ line: sourceLine });
  });

  test("an alias into a linked folder builds what its relative twin builds", () => {
    const shared = (slotsSpecifier: string): Record<string, string> => ({
      "save.ts": `import { slots } from "${slotsSpecifier}";\nexport function save(): number {\n  return slots();\n}\n`,
      "slots.ts": "export function slots(): number {\n  return 3;\n}\n",
    });
    const project = (
      name: string,
      saveSpecifier: string,
      slotsSpecifier: string,
      paths: Record<string, string[]> | undefined,
    ): string => {
      const outside = scaffold(`${name}-shared`, shared(slotsSpecifier));
      const root = scaffold(path.join("repo", name), {
        "tsconfig.json": tsconfigWith(paths, { outDir: "out" }),
        "package.json": JSON.stringify({
          name,
          "defold-typescript": { "link-roots": [`../../${name}-shared`] },
        }),
        "src/main.ts": `import { save } from "${saveSpecifier}";\nexport const saved = save();\n`,
      });
      linkDir(path.relative(path.join(root, "src"), outside), path.join(root, "src", "core"));
      return root;
    };
    mkdirSync(path.join(tmp, "repo", ".git"), { recursive: true });
    const aliased = project("aliased", "@core/save", "@core/slots", {
      "@core/*": ["./src/core/*"],
    });
    const relative = project("relative", "./core/save", "./slots", undefined);

    const viaAlias = runBuild({ cwd: aliased });
    const viaRelative = runBuild({ cwd: relative });

    const relativeOutputs = writtenOutputs(relative, viaRelative.written);
    expect(Object.keys(relativeOutputs)).toEqual([
      "out/core/save.lua",
      "out/core/slots.lua",
      "out/main.lua",
    ]);
    expect(writtenOutputs(aliased, viaAlias.written)).toEqual(relativeOutputs);
  });

  test("an alias that resolves nowhere fails with the one error tsc reports", () => {
    const helper = (specifier: string): string =>
      `import { double } from "${specifier}";\nexport const four = double(2);\n`;
    const root = scaffold("project", {
      "tsconfig.json": tsconfigWith({ ...MANAGED_PATHS, "@lib/*": ["./src/lib/*"] }),
      "src/main.ts": helper("@lib/maths"),
      "src/lib/math.ts": MATH,
    });

    const tscErrors = (): { line: number; column: number; code: number }[] => {
      const configPath = path.join(root, "tsconfig.json");
      const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
      const parsed = ts.parseJsonConfigFileContent(config, ts.sys, root);
      const program = ts.createProgram(parsed.fileNames, parsed.options);
      return ts.getPreEmitDiagnostics(program).flatMap(({ file, start, code }) => {
        if (file === undefined || start === undefined) {
          return [{ line: 0, column: 0, code }];
        }
        const { line, character } = file.getLineAndCharacterOfPosition(start);
        return [{ line: line + 1, column: character + 1, code }];
      });
    };

    let failure: unknown;
    try {
      runBuild({ cwd: root });
    } catch (error) {
      failure = error;
    }

    const expected = tscErrors();
    expect(expected).toEqual([{ line: 1, column: 24, code: 2307 }]);
    expect(failure).toBeInstanceOf(BuildFailureError);
    const entries = (failure as BuildFailureError).entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      file: "src/main.ts",
      line: expected[0]?.line,
      column: expected[0]?.column,
    });
    expect(entries[0]?.message).toContain("Cannot find module '@lib/maths'");

    writeAt(root, "src/main.ts", helper("@lib/math"));
    expect(tscErrors()).toEqual([]);
    expect(runBuild({ cwd: root }).written).toContain("src/main.lua");
  });
});
