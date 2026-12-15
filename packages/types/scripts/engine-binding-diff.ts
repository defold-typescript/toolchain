import { existsSync } from "node:fs";
import { keyTargetNilSlots } from "./binding-pin";
import {
  type BindingExtraction,
  type BindingFunction,
  type BindingSlot,
  type LuaKind,
  mergeBindings,
  readBindingsForTarget,
  UNBOUND_NAMESPACES,
} from "./engine-binding-extract";
import { readVerdicts, VERDICTS_FILE, type Verdict } from "./engine-binding-verdicts";
import {
  type DeclaredFunction,
  type DeclaredKinds,
  type DeclaredSurface,
  readDeclaredSurface,
  surfaceProgram,
} from "./lua-kind";
import { type ApiTarget, loadApiTargets } from "./regen";

export { mergeBindings, readVerdicts, VERDICTS_FILE, type Verdict };

// Targets whose engine bindings are vendored, and the on-demand ref-doc targets
// whose bindings are not.
export const COMPARED_TARGETS: readonly ApiTarget[] = loadApiTargets().filter(
  (target) => target.source === null,
);
const UNVENDORED_TARGETS: readonly ApiTarget[] = loadApiTargets().filter(
  (target) => target.source !== null,
);

export type MismatchRule =
  | "arity"
  | "too-loose"
  | "too-narrow"
  | "optional-as-required"
  | "required-as-optional"
  | "nil-raises"
  | "field-unread"
  | "field-undeclared"
  | "return-count"
  | "return-kind"
  | "return-nil"
  | "missing-binding"
  | "missing-declaration"
  | "constant-missing-binding"
  | "constant-missing-declaration"
  | "manual";

export interface Mismatch {
  readonly name: string;
  readonly rule: MismatchRule;
  readonly slot?: string;
  readonly extracted: string;
  readonly declared: string;
}

export function mismatchKey(mismatch: Mismatch): string {
  const slot = mismatch.slot === undefined ? "" : `:${mismatch.slot}`;
  return `${mismatch.name}:${mismatch.rule}${slot}`;
}

export const SHARED_SCOPE = "*";

// `scope` is a target id, or `SHARED_SCOPE` for a finding every compared target
// reports with the same evidence.
export function scopedKey(scope: string, mismatch: Mismatch): string {
  return `${scope}:${mismatchKey(mismatch)}`;
}

export function comparedNamespaces(target: ApiTarget): string[] {
  return target.modules
    .map((module) => module.namespace)
    .filter((namespace) => !UNBOUND_NAMESPACES.has(namespace));
}

function union<T>(values: Iterable<T>): T[] {
  return [...new Set(values)];
}

function arityText(min: number, max: number | "variadic"): string {
  return `${min}..${max === "variadic" ? "*" : max}`;
}

function kindsText(kinds: DeclaredKinds | readonly LuaKind[]): string {
  return kinds === "any" ? "any" : kinds.join("|");
}

// Lua converts a number argument to a string and a numeric string to a number
// wherever the binding reads the other, so declaring the convertible kind too
// is not a mismatch.
function coerced(accepted: readonly LuaKind[]): Set<LuaKind> {
  const out = new Set(accepted);
  if (out.has("string")) out.add("number");
  if (out.has("number")) out.add("string");
  return out;
}

function manualSlot(name: string, slot: BindingSlot, declared: string): Mismatch {
  return {
    name,
    rule: "manual",
    slot: String(slot.index),
    extracted: slot.manual ?? "",
    declared,
  };
}

export function diffFunction(binding: BindingFunction, declared: DeclaredFunction): Mismatch[] {
  const name = declared.name;
  const out: Mismatch[] = [];
  const declaredArity = arityText(declared.minArgs, declared.maxArgs);
  if (binding.manual.length > 0) {
    out.push({
      name,
      rule: "manual",
      extracted: binding.manual.join("; "),
      declared: declaredArity,
    });
  } else if (binding.minArgs !== declared.minArgs || binding.maxArgs !== declared.maxArgs) {
    out.push({
      name,
      rule: "arity",
      extracted: arityText(binding.minArgs, binding.maxArgs),
      declared: declaredArity,
    });
  }

  const declaredSlots = new Map(declared.slots.map((slot) => [slot.index, slot]));
  for (const slot of binding.slots) {
    const target = declaredSlots.get(slot.index);
    const index = String(slot.index);
    if (slot.manual !== undefined) {
      out.push(manualSlot(name, slot, target === undefined ? "absent" : kindsText(target.kinds)));
      continue;
    }
    if (!target) continue;
    const accepted = slot.kinds.filter((kind) => kind !== "nil");
    if (accepted.length > 0) {
      const extracted = kindsText(accepted);
      if (target.kinds === "any") {
        out.push({ name, rule: "too-loose", slot: index, extracted, declared: "any" });
      } else {
        const declaredKinds = target.kinds;
        const convertible = coerced(accepted);
        const declaredText = kindsText(declaredKinds);
        if (declaredKinds.some((kind) => !convertible.has(kind))) {
          out.push({ name, rule: "too-loose", slot: index, extracted, declared: declaredText });
        }
        if (declaredKinds.length > 0 && accepted.some((kind) => !declaredKinds.includes(kind))) {
          out.push({ name, rule: "too-narrow", slot: index, extracted, declared: declaredText });
        }
      }
    }
    if (slot.optional && !target.optional) {
      out.push({
        name,
        rule: "optional-as-required",
        slot: index,
        extracted: "optional",
        declared: "required",
      });
    } else if (!slot.optional && target.optional) {
      out.push({
        name,
        rule: "required-as-optional",
        slot: index,
        extracted: "required",
        declared: "optional",
      });
    }
    if (slot.nilRaises && target.acceptsNil) {
      out.push({
        name,
        rule: "nil-raises",
        slot: index,
        extracted: "absent only",
        declared: "nil",
      });
    }
    // A binding that reads no named field walks or forwards the table, so only
    // a slot where both sides name fields is compared field by field.
    if (slot.fields.length > 0 && target.fields !== null) {
      const declaredFields = target.fields;
      for (const field of declaredFields.filter((f) => !slot.fields.includes(f))) {
        out.push({
          name,
          rule: "field-unread",
          slot: `${index}.${field}`,
          extracted: "not read",
          declared: "declared",
        });
      }
      for (const field of slot.fields.filter((f) => !declaredFields.includes(f))) {
        out.push({
          name,
          rule: "field-undeclared",
          slot: `${index}.${field}`,
          extracted: "read",
          declared: "not declared",
        });
      }
    }
  }

  const count = binding.returns.count;
  if (
    typeof count === "number" &&
    !declared.returnCounts.includes("variadic") &&
    !declared.returnCounts.includes(count)
  ) {
    out.push({
      name,
      rule: "return-count",
      extracted: String(count),
      declared: declared.returnCounts.join("|"),
    });
  }
  out.push(...returnKindMismatches(binding, declared));
  out.push(...returnNilMismatches(binding, declared));
  return out;
}

function returnKindsText(kinds: readonly string[]): string {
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
      declared: slot === "any" ? "any" : returnKindsText(slot),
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

function namespaceOf(fqn: string): string {
  return fqn.slice(0, fqn.lastIndexOf("."));
}

export function diffTarget(
  bindings: Pick<BindingExtraction, "functions" | "constants">,
  declared: DeclaredSurface,
  namespaces: readonly string[],
): Mismatch[] {
  const compared = new Set(namespaces);
  const bound = new Map(
    mergeBindings(bindings.functions.filter((fn) => compared.has(fn.namespace))).map((fn) => [
      `${fn.namespace}.${fn.name}`,
      fn,
    ]),
  );
  const out: Mismatch[] = [];
  for (const [fqn, fn] of bound) {
    const declaration = declared.functions.get(fqn);
    if (declaration) {
      out.push(...diffFunction(fn, declaration));
      continue;
    }
    out.push({ name: fqn, rule: "missing-declaration", extracted: "bound", declared: "absent" });
    for (const slot of fn.slots) {
      if (slot.manual !== undefined) out.push(manualSlot(fqn, slot, "absent"));
    }
  }
  for (const fqn of declared.functions.keys()) {
    if (compared.has(namespaceOf(fqn)) && !bound.has(fqn)) {
      out.push({ name: fqn, rule: "missing-binding", extracted: "absent", declared: "declared" });
    }
  }
  const boundConstants = new Set(
    namespaces.flatMap((ns) => (bindings.constants.get(ns) ?? []).map((c) => `${ns}.${c}`)),
  );
  for (const fqn of boundConstants) {
    if (!declared.constants.has(fqn)) {
      out.push({
        name: fqn,
        rule: "constant-missing-declaration",
        extracted: "registered",
        declared: "absent",
      });
    }
  }
  for (const fqn of declared.constants) {
    if (compared.has(namespaceOf(fqn)) && !boundConstants.has(fqn)) {
      out.push({
        name: fqn,
        rule: "constant-missing-binding",
        extracted: "absent",
        declared: "declared",
      });
    }
  }
  return out.sort((a, b) => mismatchKey(a).localeCompare(mismatchKey(b)));
}

export interface BindingDiff {
  // Keyed `<target|*>:<ns.fn>:<rule>[:<slot>]`; `*` when every compared target
  // reports the same mismatch with the same evidence.
  readonly mismatches: Map<string, Mismatch>;
  readonly unmapped: string[];
}

export function diffAll(): BindingDiff {
  const perTarget = new Map<string, Map<string, Mismatch>>();
  const unmapped: string[] = [];
  for (const target of COMPARED_TARGETS) {
    const namespaces = comparedNamespaces(target);
    const surface = readDeclaredSurface(surfaceProgram(target), namespaces);
    unmapped.push(...surface.unmapped.map((entry) => `${target.id}: ${entry}`));
    const bindings = readBindingsForTarget(target.id);
    const found = diffTarget(
      { ...bindings, functions: keyTargetNilSlots(target.id, bindings.functions) },
      surface,
      namespaces,
    );
    perTarget.set(target.id, new Map(found.map((m) => [mismatchKey(m), m])));
  }

  const keys = union([...perTarget.values()].flatMap((found) => [...found.keys()])).sort();
  const entries: [string, Mismatch][] = [];
  for (const key of keys) {
    const seen = COMPARED_TARGETS.map((target) => perTarget.get(target.id)?.get(key));
    const first = seen[0];
    const shared =
      first !== undefined &&
      seen.every((m) => m?.extracted === first.extracted && m?.declared === first.declared);
    if (shared) {
      entries.push([scopedKey(SHARED_SCOPE, first), first]);
      continue;
    }
    COMPARED_TARGETS.forEach((target, i) => {
      const m = seen[i];
      if (m) entries.push([scopedKey(target.id, m), m]);
    });
  }
  const unvendored: Mismatch = {
    name: "*",
    rule: "missing-binding",
    extracted: "not vendored",
    declared: "ref-doc target",
  };
  for (const target of UNVENDORED_TARGETS) {
    entries.push([scopedKey(target.id, unvendored), unvendored]);
  }
  entries.sort(([a], [b]) => a.localeCompare(b));
  return { mismatches: new Map(entries), unmapped };
}

const UNVENDORED_REASON = "on-demand ref-doc target, bindings not vendored";

function sameEvidence(verdict: Verdict, m: Mismatch): boolean {
  return verdict.extracted === m.extracted && verdict.declared === m.declared;
}

// Target ids hold no `:`, so a key's scope ends at its first one.
function splitScope(key: string): { scope: string; rest: string } {
  const at = key.indexOf(":");
  return { scope: key.slice(0, at), rest: key.slice(at + 1) };
}

// Keeps every accepted and manual verdict whose mismatch remains with the
// evidence it was judged on, reopens one whose mismatch now shows other values,
// records a new mismatch as open (manual for a slot the extractor could not
// read, accepted for an unvendored target), and drops verdicts whose mismatch
// is gone. A mismatch changes key scope when one target's evidence starts or
// stops differing from the others', so a per-target key with no verdict of its
// own is judged by the shared verdict it split from, and a shared key by the
// per-target verdicts it merged from. The split verdict carries over only when
// it holds for the current evidence; the merged ones only when every compared
// target holds one, they agree on verdict and reason, and all hold for the
// current evidence, so a shared key some but not all compared targets judged
// seeds open. A verdict already on file never seeds as manual, so a reopened
// one stays open until it is judged again.
export function seedVerdicts(
  mismatches: ReadonlyMap<string, Mismatch>,
  prior: Readonly<Record<string, Verdict>>,
): Record<string, Verdict> {
  const covering = (key: string): (Verdict | undefined)[] => {
    const exact = prior[key];
    if (exact) return [exact];
    const { scope, rest } = splitScope(key);
    if (scope === SHARED_SCOPE) {
      return COMPARED_TARGETS.map((target) => prior[`${target.id}:${rest}`]);
    }
    return [prior[`${SHARED_SCOPE}:${rest}`]];
  };

  const next: Record<string, Verdict> = {};
  for (const [key, m] of mismatches) {
    const priors = covering(key);
    const kept = priors.find((v) => v !== undefined);
    const evidence = { extracted: m.extracted, declared: m.declared };
    if (kept) {
      const holds =
        kept.verdict !== "open" &&
        priors.every(
          (v) =>
            v !== undefined &&
            v.verdict === kept.verdict &&
            v.reason === kept.reason &&
            sameEvidence(v, m),
        );
      next[key] = holds ? kept : { verdict: "open", ...evidence };
    } else if (m.rule === "manual") {
      next[key] = { verdict: "manual", reason: m.extracted, ...evidence };
    } else if (m.name === "*") {
      next[key] = { verdict: "accepted", reason: UNVENDORED_REASON, ...evidence };
    } else next[key] = { verdict: "open", ...evidence };
  }
  return next;
}

// Starts from no verdicts only when the file is absent: a file that fails to
// read or validate raises before anything is written, so its judgments survive.
export async function writeVerdicts(
  mismatches: ReadonlyMap<string, Mismatch>,
  path: string = VERDICTS_FILE,
  seed: typeof seedVerdicts = seedVerdicts,
): Promise<number> {
  const prior = existsSync(path) ? readVerdicts(path) : {};
  const next = seed(mismatches, prior);
  const formatted = Bun.spawnSync(
    ["bunx", "biome", "format", "--stdin-file-path=engine-binding-verdicts.json"],
    { stdin: Buffer.from(JSON.stringify(next)) },
  );
  if (formatted.exitCode !== 0) throw new Error(formatted.stderr.toString());
  await Bun.write(path, formatted.stdout.toString());
  return Object.keys(next).length;
}

// Each verdict whose mismatch now shows other values than the ones it records.
export function changedEvidence(
  verdicts: Readonly<Record<string, Verdict>>,
  mismatches: ReadonlyMap<string, Mismatch>,
): string[] {
  return Object.entries(verdicts).flatMap(([key, v]) => {
    const m = mismatches.get(key);
    if (!m || sameEvidence(v, m)) return [];
    return [`${key}: recorded ${v.extracted} / ${v.declared}, now ${m.extracted} / ${m.declared}`];
  });
}

if (import.meta.main) {
  const { mismatches, unmapped } = diffAll();
  if (unmapped.length > 0) {
    console.error(`unmapped declared types:\n${unmapped.join("\n")}`);
    process.exit(1);
  }
  if (process.argv.includes("--write")) {
    try {
      const count = await writeVerdicts(mismatches);
      console.log(`wrote ${count} verdicts to ${VERDICTS_FILE}`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  } else {
    for (const [key, m] of mismatches) console.log(`${key}\t${m.extracted}\t${m.declared}`);
  }
}
