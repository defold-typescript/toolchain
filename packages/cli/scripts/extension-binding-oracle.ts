/**
 * Compares, at each vendored imgui ref, the C++ the engine binding extractor
 * reads with the declaration `resolve` emits from that ref's `.script_api`,
 * `SCRIPT_API_CORRECTIONS` applied. A finding is an engine diff mismatch, a
 * `return-kind` one or a `return-nil` one, keyed `<source>:<fqn>:<rule>[:<slot>]`
 * with `<source>` the vendored key, and each carries a verdict in
 * `extension-binding-verdicts.json`.
 * Unlike the engine diff, the oracle judges the return count of every signature,
 * not of any one.
 *
 * `bun packages/cli/scripts/extension-binding-oracle.ts` prints the findings;
 * `--write` seeds the verdicts file from them.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import * as ts from "typescript";
import {
  diffTarget,
  type Mismatch,
  mismatchKey,
  writeVerdicts,
} from "../../types/scripts/engine-binding-diff";
import {
  type BindingExtraction,
  type BindingFunction,
  extractBindings,
  mergeBindings,
} from "../../types/scripts/engine-binding-extract";
import type { Verdict } from "../../types/scripts/engine-binding-verdicts";
import {
  type DeclaredFunction,
  type DeclaredSurface,
  declaredNamespaces,
  readDeclaredSurface,
} from "../../types/scripts/lua-kind";
import { type EmittedExtension, emitExtensionDeclarations } from "../src/extension-emit";
import {
  readVendoredSources,
  UPSTREAM_EXTENSIONS_DIR,
  type VendoredSource,
} from "../src/library/registration-parity";

// Repo-root-relative, the shape the ratchet backlog registers its sources by.
export const EXTENSION_BINDING_VERDICTS_DIR = "packages/cli/scripts";
export const EXTENSION_BINDING_VERDICTS_FILE_NAME = "extension-binding-verdicts.json";
export const EXTENSION_BINDING_VERDICTS_FILE = join(
  import.meta.dir,
  EXTENSION_BINDING_VERDICTS_FILE_NAME,
);

const COMPARED_REPO = "github.com/defold/extension-imgui";
const TYPES_ROOT = join(import.meta.dir, "..", "..", "types");

// The options the imgui type-check in `extension-emit.test.ts` compiles with,
// except `skipLibCheck`, which would drop every diagnostic of a `.d.ts`.
const COMPILER_OPTIONS: ts.CompilerOptions = {
  strict: true,
  noEmit: true,
  types: [],
  target: ts.ScriptTarget.ESNext,
  lib: ["lib.esnext.d.ts"],
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
};

function kindsText(kinds: readonly string[]): string {
  return kinds.length === 0 ? "nil" : kinds.join("|");
}

// Each return position where the binding pushes a non-nil kind and the
// declaration gives that position other kinds, nil removed on both sides. A
// position past the declared ones is the return count's finding, not this one.
export function returnKindMismatches(
  binding: BindingFunction,
  declared: DeclaredFunction,
): Mismatch[] {
  if (binding.returns.count === "dynamic") return [];
  const out: Mismatch[] = [];
  binding.returns.kinds.forEach((kinds, i) => {
    const pushed: string[] = [...new Set(kinds.filter((kind) => kind !== "nil"))].sort();
    const slot = declared.returnSlots[i];
    if (pushed.length === 0 || slot === undefined) return;
    if (slot !== "any" && slot.length === pushed.length && slot.every((k) => pushed.includes(k))) {
      return;
    }
    out.push({
      name: declared.name,
      rule: "return-kind",
      slot: String(i + 1),
      extracted: pushed.join("|"),
      declared: slot === "any" ? "any" : kindsText(slot),
    });
  });
  return out;
}

// Each return position where the binding may push nil and the declaration
// gives it no nil member, or the other way round. A position the extractor
// leaves untracked, one the declaration leaves any, and one past the declared
// returns are not compared.
export function returnNilMismatches(
  binding: BindingFunction,
  declared: DeclaredFunction,
): Mismatch[] {
  if (binding.returns.count === "dynamic") return [];
  const out: Mismatch[] = [];
  binding.returns.kinds.forEach((kinds, i) => {
    const slot = declared.returnSlots[i];
    if (kinds.length === 0 || slot === undefined || slot === "any") return;
    const pushesNil = kinds.includes("nil");
    const declaresNil = declared.returnNil[i] === true;
    if (pushesNil === declaresNil) return;
    out.push({
      name: declared.name,
      rule: "return-nil",
      slot: String(i + 1),
      extracted: pushesNil ? "nil" : "non-nil",
      declared: declaresNil ? "nil" : "non-nil",
    });
  });
  return out;
}

export interface EmittedSurface extends DeclaredSurface {
  readonly namespaces: readonly string[];
}

// The surface the emitted declarations give a consumer of the types package,
// read in every namespace they define, nested ones included, which `namespaces`
// names. A declaration that does not compile, or a type with no Lua kind,
// throws: either would read as `any` and hide the findings behind it.
export function readEmittedSurface(
  declarations: readonly Pick<EmittedExtension, "namespace" | "contents">[],
): EmittedSurface {
  const dir = mkdtempSync(join(tmpdir(), "extension-oracle-"));
  try {
    const coreTypes = join(TYPES_ROOT, "src", "core-types").replaceAll("\\", "/");
    const files = declarations.map(({ namespace, contents }) => {
      const file = join(dir, `${namespace}.d.ts`);
      writeFileSync(file, contents.replaceAll('"../src/core-types"', JSON.stringify(coreTypes)));
      return file;
    });
    const program = ts.createProgram([...files, join(TYPES_ROOT, "index.d.ts")], COMPILER_OPTIONS);
    for (const file of files) {
      const source = program.getSourceFile(file);
      const [first] = [
        ...program.getSyntacticDiagnostics(source),
        ...program.getSemanticDiagnostics(source),
      ];
      if (first) {
        const message = ts.flattenDiagnosticMessageText(first.messageText, "\n");
        throw new Error(`${basename(file)}: TS${first.code}: ${message}`);
      }
    }
    const namespaces = declaredNamespaces(
      program,
      declarations.map(({ namespace }) => namespace),
    );
    const surface = readDeclaredSurface(program, namespaces);
    if (surface.unmapped.length > 0) {
      throw new Error(`no Lua kind for declared types:\n${surface.unmapped.join("\n")}`);
    }
    return { ...surface, namespaces };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The `.script_api` of a compared source and the one file whose C++ registers
// it: its `registration`, or the file every table of a survey pin sits in.
function comparedFiles(key: string, source: VendoredSource): { scriptApi: string; file: string } {
  const files =
    source.registration !== undefined
      ? [source.registration]
      : [...new Set((source.tables ?? []).map((table) => table.file))];
  const [file] = files;
  if (source.scriptApi === undefined || file === undefined || files.length !== 1) {
    throw new Error(
      `${key}: a compared source names one .script_api and one registering file; it names ${files.length} registering file(s)${source.scriptApi === undefined ? " and no .script_api" : ""}`,
    );
  }
  return { scriptApi: source.scriptApi, file };
}

// A `return-count` finding unless every signature returns the bound count or
// is variadic. The engine diff accepts a count any one signature returns, so a
// correction call that drops a return would pass it beside an agreeing call.
export function returnCountMismatches(
  binding: BindingFunction,
  declared: DeclaredFunction,
): Mismatch[] {
  const count = binding.returns.count;
  if (count === "dynamic") return [];
  const counts = declared.returnCounts;
  if (counts.length > 0 && counts.every((c) => c === "variadic" || c === count)) return [];
  return [
    {
      name: declared.name,
      rule: "return-count",
      extracted: String(count),
      declared: counts.join("|"),
    },
  ];
}

// The engine diff's findings, its `return-count` replaced by the oracle's
// every-signature rule, plus each bound function's `return-kind` and
// `return-nil` findings.
export function sourceMismatches(
  bindings: BindingExtraction,
  surface: DeclaredSurface,
  namespaces: readonly string[],
): Mismatch[] {
  const found = diffTarget(bindings, surface, namespaces).filter((m) => m.rule !== "return-count");
  const compared = new Set(namespaces);
  for (const fn of mergeBindings(bindings.functions.filter((f) => compared.has(f.namespace)))) {
    const declaration = surface.functions.get(`${fn.namespace}.${fn.name}`);
    if (!declaration) continue;
    found.push(...returnCountMismatches(fn, declaration));
    found.push(...returnKindMismatches(fn, declaration));
    found.push(...returnNilMismatches(fn, declaration));
  }
  return found;
}

// Every finding at every vendored imgui ref under `root`, sorted by key. Each
// namespace the C++ registers resolves against the namespaces the declaration
// defines, subtables included, and every one of those is compared. A binding
// table entry naming a C function the extractor cannot find throws, so a binding
// it cannot read never passes as one with no finding. So do C++ that registers no
// namespace and a `.script_api` that declares no table for a namespace its C++
// registers: comparing the declared namespaces alone would read either ref as
// having no finding, and `--write` would drop its verdicts.
export async function oracleFindings(
  root: string = UPSTREAM_EXTENSIONS_DIR,
): Promise<Map<string, Mismatch>> {
  const sources = readVendoredSources(root);
  const compared = Object.keys(sources)
    .filter((key) => key.startsWith(`${COMPARED_REPO}@`))
    .sort();
  if (compared.length === 0) throw new Error(`${root}: vendors no ${COMPARED_REPO} source`);
  const findings: [string, Mismatch][] = [];
  for (const key of compared) {
    const { scriptApi, file } = comparedFiles(key, sources[key] as VendoredSource);
    const bindings = extractBindings(join(root, dirname(file)));
    if (bindings.unresolved.length > 0) {
      throw new Error(
        `${key}: the binding extractor resolves no C function for:\n${bindings.unresolved.join("\n")}`,
      );
    }
    const registered = [
      ...new Set([...bindings.functions.map((fn) => fn.namespace), ...bindings.constants.keys()]),
    ].sort();
    if (registered.length === 0) {
      throw new Error(`${key}: the C++ under ${dirname(file)} registers no namespace`);
    }
    const declarations = await emitExtensionDeclarations(
      readFileSync(join(root, scriptApi), "utf8"),
      key,
    );
    const surface = readEmittedSurface(declarations);
    const undeclared = registered.filter((namespace) => !surface.namespaces.includes(namespace));
    if (undeclared.length > 0) {
      throw new Error(
        `${key}: ${scriptApi} declares no table for ${undeclared.join(", ")}, which its C++ registers`,
      );
    }
    for (const m of sourceMismatches(bindings, surface, surface.namespaces)) {
      findings.push([`${key}:${mismatchKey(m)}`, m]);
    }
  }
  return new Map(findings.sort(([a], [b]) => a.localeCompare(b)));
}

// Keeps each judged verdict whose finding remains with the evidence it was judged
// on, records every other finding open, and drops verdicts whose finding is gone.
export function seedExtensionVerdicts(
  findings: ReadonlyMap<string, Mismatch>,
  prior: Readonly<Record<string, Verdict>>,
): Record<string, Verdict> {
  const next: Record<string, Verdict> = {};
  for (const [key, m] of findings) {
    const kept = prior[key];
    const holds =
      kept !== undefined &&
      kept.verdict !== "open" &&
      kept.extracted === m.extracted &&
      kept.declared === m.declared;
    next[key] = holds ? kept : { verdict: "open", extracted: m.extracted, declared: m.declared };
  }
  return next;
}

if (import.meta.main) {
  const findings = await oracleFindings();
  if (process.argv.includes("--write")) {
    const count = await writeVerdicts(
      findings,
      EXTENSION_BINDING_VERDICTS_FILE,
      seedExtensionVerdicts,
    );
    console.log(`wrote ${count} verdicts to ${EXTENSION_BINDING_VERDICTS_FILE}`);
  } else {
    for (const [key, m] of findings) console.log(`${key}\t${m.extracted}\t${m.declared}`);
  }
}
