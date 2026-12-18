import { resolve } from "node:path";
import ts from "typescript";
import type { LuaKind } from "./engine-binding-extract";
import { gateCompilerOptions } from "./example-typecheck";
import type { ApiTarget } from "./regen";

const PACKAGE_ROOT = resolve(import.meta.dirname, "..");
const CORE_TYPES_FILE = resolve(PACKAGE_ROOT, "src", "core-types.ts");

export type DeclaredKinds = LuaKind[] | "any";

export class UnmappedLuaKindError extends Error {
  override readonly name = "UnmappedLuaKindError";
  constructor(readonly typeText: string) {
    super(`no Lua kind for declared type ${typeText}`);
  }
}

const CORE_KINDS: ReadonlyMap<string, LuaKind> = new Map<string, LuaKind>([
  ["Hash", "hash"],
  ["Url", "url"],
  ["Vector", "vector"],
  ["Vector3", "vector3"],
  ["Vector4", "vector4"],
  ["Quaternion", "quat"],
  ["Matrix4", "matrix4"],
]);

const PRIMITIVE_KINDS: ReadonlySet<LuaKind> = new Set<LuaKind>(["number", "string", "boolean"]);

function coreKind(type: ts.Type, checker: ts.TypeChecker): LuaKind | undefined {
  const symbol = type.getSymbol();
  const file = symbol?.declarations?.[0]?.getSourceFile().fileName;
  if (!symbol || file === undefined || resolve(file) !== CORE_TYPES_FILE) return undefined;
  if (symbol.name === "Opaque") {
    const [name] = checker.getTypeArguments(type as ts.TypeReference);
    return name?.isStringLiteral() && name.value === "buffer" ? "buffer" : "userdata";
  }
  return CORE_KINDS.get(symbol.name);
}

function collectKinds(type: ts.Type, checker: ts.TypeChecker, out: Set<LuaKind>): boolean {
  const flags = type.flags;
  if (flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return false;
  if (flags & ts.TypeFlags.Never) return true;
  if (flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Null)) {
    out.add("nil");
    return true;
  }
  if (flags & ts.TypeFlags.NumberLike) {
    out.add("number");
    return true;
  }
  if (flags & ts.TypeFlags.StringLike) {
    out.add("string");
    return true;
  }
  if (flags & ts.TypeFlags.BooleanLike) {
    out.add("boolean");
    return true;
  }
  if (type.isUnion()) {
    return type.types.every((member) => collectKinds(member, checker, out));
  }
  if (type.isIntersection()) {
    // A branded primitive (`number & { __brand }`) is its primitive, and a
    // branded handle is its handle; only a plain object intersection is a table.
    // An `object` member (`PlainTable`'s `object & { ... }`) only narrows to
    // non-primitives, so the remaining members carry the kind. A member with no
    // kind of its own, such as a check `K & ListedHashes<A, K>` whose constraint
    // is `unknown`, narrows nothing either.
    const shaped = type.types.filter((member) => !(member.flags & ts.TypeFlags.NonPrimitive));
    const members = shaped.flatMap((member) => {
      const kinds = new Set<LuaKind>();
      return collectKinds(member, checker, kinds) ? [kinds] : [];
    });
    if (members.length === 0) return false;
    if (members.length === 1) {
      for (const kind of members[0] as Set<LuaKind>) out.add(kind);
      return true;
    }
    const all = members.flatMap((kinds) => [...kinds]);
    const primitives = all.filter((kind) => PRIMITIVE_KINDS.has(kind));
    const handles = all.filter((kind) => kind !== "table" && kind !== "function");
    const chosen =
      primitives.length > 0
        ? primitives
        : handles.length > 0
          ? handles
          : all.includes("function")
            ? ["function" as const]
            : ["table" as const];
    for (const kind of chosen) out.add(kind);
    return true;
  }
  if (
    flags &
    (ts.TypeFlags.TypeParameter |
      ts.TypeFlags.IndexedAccess |
      ts.TypeFlags.Index |
      ts.TypeFlags.Conditional |
      ts.TypeFlags.Substitution)
  ) {
    const constraint = checker.getBaseConstraintOfType(type);
    if (!constraint || constraint === type) return false;
    return collectKinds(constraint, checker, out);
  }
  if (flags & ts.TypeFlags.Object) {
    const core = coreKind(type, checker);
    if (core) out.add(core);
    else if (type.getCallSignatures().length > 0) out.add("function");
    else out.add("table");
    return true;
  }
  throw new UnmappedLuaKindError(checker.typeToString(type));
}

// `undefined`/`void` members come back as `nil`, which is what marks a slot
// optional. A declared `unknown` or `any` is `"any"`: reported, never widened
// into every kind.
export function declaredKinds(type: ts.Type, checker: ts.TypeChecker): DeclaredKinds {
  const out = new Set<LuaKind>();
  if (!collectKinds(type, checker, out)) return "any";
  return [...out].sort();
}

export interface DeclaredSlot {
  readonly index: number;
  readonly kinds: DeclaredKinds;
  readonly optional: boolean;
  // Some signature lets a caller pass nil here: the slot is `?` or has a nil
  // member. A slot only some overloads omit is optional without accepting nil.
  readonly acceptsNil: boolean;
  // Named properties of the slot's object members, or `null` when no member
  // names any (a `Record`, `LuaMap` or array reads whatever it is given).
  readonly fields: string[] | null;
}

export interface DeclaredFunction {
  readonly name: string;
  readonly minArgs: number;
  readonly maxArgs: number | "variadic";
  readonly slots: DeclaredSlot[];
  // One per signature; `"variadic"` for a multi-return with a rest element.
  readonly returnCounts: (number | "variadic")[];
  // One per return position: the kinds every signature returning that position
  // gives it, nil removed. A multi-return contributes its fixed elements only.
  readonly returnSlots: DeclaredKinds[];
  // One per return position: whether some signature's type there has a nil
  // member, which `returnSlots` leaves out.
  readonly returnNil: boolean[];
}

export interface DeclaredSurface {
  readonly functions: Map<string, DeclaredFunction>;
  readonly constants: Set<string>;
  readonly unmapped: string[];
}

export function surfaceEntry(target: ApiTarget): string {
  return target.default === true
    ? resolve(PACKAGE_ROOT, "index.d.ts")
    : resolve(PACKAGE_ROOT, target.generatedDir, "index.d.ts");
}

// The surface a consumer of `target` loads: the generated declarations plus
// every hand-authored overlay the entry imports.
export function surfaceProgram(target: ApiTarget): ts.Program {
  return ts.createProgram({ rootNames: [surfaceEntry(target)], options: gateCompilerOptions() });
}

// The surface an editor script loads: the editor and editor-VM declarations
// plus their overlays. Only the default target ships one.
export function editorSurfaceProgram(): ts.Program {
  return ts.createProgram({
    rootNames: [resolve(PACKAGE_ROOT, "generated", "kinds", "editor-script.d.ts")],
    options: gateCompilerOptions(),
  });
}

function globalNamespaces(program: ts.Program, checker: ts.TypeChecker): Map<string, ts.Symbol> {
  const found = new Map<string, ts.Symbol>();
  const visit = (statements: ts.NodeArray<ts.Statement>) => {
    for (const statement of statements) {
      if (!ts.isModuleDeclaration(statement)) continue;
      if (statement.flags & ts.NodeFlags.GlobalAugmentation) {
        if (statement.body && ts.isModuleBlock(statement.body)) visit(statement.body.statements);
        continue;
      }
      // A string-named ambient module is the `@globalTable` form `resolve`
      // writes for an extension; it is keyed by its text like a namespace.
      if (found.has(statement.name.text)) continue;
      const symbol = checker.getSymbolAtLocation(statement.name);
      if (symbol) found.set(statement.name.text, symbol);
    }
  };
  for (const file of program.getSourceFiles()) {
    if (file.fileName.includes("/node_modules/")) continue;
    visit(file.statements);
  }
  return found;
}

function namespaceSymbol(
  roots: ReadonlyMap<string, ts.Symbol>,
  checker: ts.TypeChecker,
  namespace: string,
): ts.Symbol | undefined {
  const [head, ...rest] = namespace.split(".");
  let symbol = roots.get(head ?? "");
  for (const part of rest) {
    if (!symbol) return undefined;
    symbol = checker.getExportsOfModule(symbol).find((member) => member.name === part);
  }
  return symbol;
}

function isListType(type: ts.Type, checker: ts.TypeChecker): boolean {
  return checker.isArrayType(type) || checker.isTupleType(type);
}

function canBeList(type: ts.Type, checker: ts.TypeChecker): boolean {
  if (isListType(type, checker)) return true;
  if (type.isUnionOrIntersection()) return type.types.some((part) => canBeList(part, checker));
  if (!(type.flags & RESOLVED_THROUGH_CONSTRAINT)) return false;
  const constraint = checker.getBaseConstraintOfType(type);
  return constraint !== undefined && constraint !== type && canBeList(constraint, checker);
}

// The top-level keys of a union member a caller's table literal is checked
// against, or none when the member is no named record. TypeScript distributes
// `(A | B) & Options` into `(A & Options) | (B & Options)`, so an intersection
// counts when its Lua kind is a plain table; a branded handle
// (`Opaque<"buffer"> & { length }`) or primitive keeps its own kind and names
// no keys. A part read through its constraint (`T & Options` with
// `T extends number[]`, an indexed access or a conditional) names none when that
// constraint can be an array or tuple, since the checker would list the array's
// methods as its keys.
function recordKeys(member: ts.Type, checker: ts.TypeChecker): string[] {
  if (member.getCallSignatures().length > 0) return [];
  if (member.isIntersection()) {
    if (member.types.some((part) => canBeList(part, checker))) return [];
    let kinds: DeclaredKinds;
    try {
      kinds = declaredKinds(member, checker);
    } catch (error) {
      if (error instanceof UnmappedLuaKindError) return [];
      throw error;
    }
    if (kinds === "any" || kinds.length !== 1 || kinds[0] !== "table") return [];
    return checker
      .getPropertiesOfType(member)
      .map((property) => property.name)
      .filter((name) => !isTypeOnlyMember(name));
  }
  if (!(member.flags & ts.TypeFlags.Object) || coreKind(member, checker)) return [];
  if (isListType(member, checker)) return [];
  return checker.getPropertiesOfType(member).map((property) => property.name);
}

function objectFields(type: ts.Type, checker: ts.TypeChecker): string[] | null {
  const members = type.isUnion() ? type.types : [type];
  let fields: Set<string> | null = null;
  for (const member of members) {
    const names = recordKeys(member, checker);
    if (names.length === 0) continue;
    fields ??= new Set();
    for (const name of names) fields.add(name);
  }
  return fields ? [...fields].sort() : null;
}

function returnCount(signature: ts.Signature, checker: ts.TypeChecker): number | "variadic" {
  const type = signature.getReturnType();
  if (type.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) return 0;
  if (type.aliasSymbol?.name === "LuaMultiReturn") {
    const tuple = type.aliasTypeArguments?.[0];
    if (tuple && checker.isTupleType(tuple)) {
      const target = (tuple as ts.TypeReference).target as ts.TupleType;
      return target.hasRestElement ? "variadic" : target.fixedLength;
    }
    return "variadic";
  }
  return 1;
}

function returnTypes(signature: ts.Signature, checker: ts.TypeChecker): readonly ts.Type[] {
  const type = signature.getReturnType();
  if (type.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) return [];
  if (type.aliasSymbol?.name === "LuaMultiReturn") {
    const tuple = type.aliasTypeArguments?.[0];
    if (!tuple || !checker.isTupleType(tuple)) return [];
    const target = (tuple as ts.TypeReference).target as ts.TupleType;
    return checker.getTypeArguments(tuple as ts.TypeReference).slice(0, target.fixedLength);
  }
  return [type];
}

// An unmapped type is reported under `label` and read as `"any"`.
function mappedKinds(
  type: ts.Type,
  checker: ts.TypeChecker,
  unmapped: string[],
  label: string,
): DeclaredKinds {
  try {
    return declaredKinds(type, checker);
  } catch (error) {
    if (!(error instanceof UnmappedLuaKindError)) throw error;
    unmapped.push(`${label}: ${error.typeText}`);
    return "any";
  }
}

function withoutNilKinds(kinds: Set<LuaKind> | "any"): DeclaredKinds {
  return kinds === "any" ? "any" : [...kinds].filter((kind) => kind !== "nil").sort();
}

// One argument position a signature takes. A plain parameter is one position
// with one type; a tuple rest parameter is one position per element, typed by
// the union of what each tuple holds there. `acceptsNil` is whether an explicit
// `undefined` compiles there: a `?` parameter or optional tuple element does,
// while a position every tuple holding it requires, as in `[] | [T]`, may only
// be left out.
interface Position {
  readonly types: readonly ts.Type[];
  readonly optional: boolean;
  readonly acceptsNil: boolean;
  readonly rest: boolean;
}

// The tuples a rest parameter stands for: its own tuple type, or the members of
// the union its constraint resolves to (`msg.post`'s payload, required for one
// message id and optional for another). Null when any member is not a tuple.
function restTuples(type: ts.Type, checker: ts.TypeChecker): ts.TypeReference[] | null {
  const resolved = checker.isTupleType(type)
    ? type
    : (checker.getBaseConstraintOfType(type) ?? type);
  const members = resolved.isUnion() ? resolved.types : [resolved];
  return members.length > 0 && members.every((member) => checker.isTupleType(member))
    ? (members as ts.TypeReference[])
    : null;
}

function tuplePositions(tuples: readonly ts.TypeReference[], checker: ts.TypeChecker): Position[] {
  const targets = tuples.map((tuple) => tuple.target as ts.TupleType);
  const length = Math.max(...targets.map((target) => target.fixedLength));
  const required = Math.min(...targets.map((target) => target.minLength));
  const positions: Position[] = [];
  for (let index = 0; index < length; index++) {
    const types = tuples.flatMap((tuple, i) =>
      index < (targets[i] as ts.TupleType).fixedLength
        ? [checker.getTypeArguments(tuple)[index] as ts.Type]
        : [],
    );
    const acceptsNil = targets.some(
      (target) =>
        index < target.fixedLength &&
        ((target.elementFlags[index] ?? 0) & ts.ElementFlags.Optional) !== 0,
    );
    positions.push({ types, optional: index >= required, acceptsNil, rest: false });
  }
  if (targets.some((target) => target.hasRestElement)) {
    positions.push({ types: [], optional: true, acceptsNil: false, rest: true });
  }
  return positions;
}

function signaturePositions(
  params: readonly ts.Symbol[],
  checker: ts.TypeChecker,
): (Position | undefined)[] {
  const positions: (Position | undefined)[] = [];
  for (const param of params) {
    const declaration = param.valueDeclaration;
    if (!declaration || !ts.isParameter(declaration)) {
      positions.push(undefined);
      continue;
    }
    const rest = declaration.dotDotDotToken !== undefined;
    let paramType = checker.getTypeOfSymbol(param);
    const tuples = rest ? restTuples(paramType, checker) : null;
    if (tuples) {
      positions.push(...tuplePositions(tuples, checker));
      continue;
    }
    if (rest && checker.isArrayType(paramType)) {
      paramType = checker.getTypeArguments(paramType as ts.TypeReference)[0] ?? paramType;
    }
    const optional = checker.isOptionalParameter(declaration);
    positions.push({
      types: [paramType],
      optional: rest || optional,
      acceptsNil: !rest && optional,
      rest,
    });
  }
  return positions;
}

interface SlotAccumulator {
  kinds: Set<LuaKind> | "any";
  optional: boolean;
  acceptsNil: boolean;
  fields: Set<string> | null;
}

// `go.get<P>()(url, key)`: the empty call only applies a type argument and the
// transpiler erases it, so the inner call is the one Lua sees.
function appliesTypeArgumentOnly(signature: ts.Signature): boolean {
  return (
    signature.getParameters().length === 0 &&
    (signature.getTypeParameters()?.length ?? 0) > 0 &&
    signature.getReturnType().getCallSignatures().length > 0
  );
}

// The call signatures Lua sees across `types`, nil members dropped and each
// union member read on its own, so `callback?: A | B` yields both A's and B's.
export function declaredSignatures(
  types: readonly ts.Type[],
  checker: ts.TypeChecker,
): ts.Signature[] {
  const out: ts.Signature[] = [];
  for (const type of types) {
    const present = checker.getNonNullableType(type);
    for (const member of present.isUnion() ? present.types : [present]) {
      for (const signature of member.getCallSignatures()) {
        if (!appliesTypeArgumentOnly(signature)) out.push(signature);
      }
    }
  }
  return out;
}

export interface DeclaredSlotTypes {
  // The type each signature declares at a fixed 1-based argument position; a
  // variadic tail has no fixed position and is left out.
  readonly params: ReadonlyMap<number, readonly ts.Type[]>;
  // The type each signature returns at a 1-based position, a multi-return per
  // fixed element.
  readonly returns: ReadonlyMap<number, readonly ts.Type[]>;
}

export function declaredSlotTypes(
  signatures: readonly ts.Signature[],
  checker: ts.TypeChecker,
): DeclaredSlotTypes {
  const params = new Map<number, ts.Type[]>();
  const returns = new Map<number, ts.Type[]>();
  const add = (map: Map<number, ts.Type[]>, index: number, types: readonly ts.Type[]) => {
    const list = map.get(index) ?? [];
    for (const type of types) if (!list.includes(type)) list.push(type);
    map.set(index, list);
  };
  for (const signature of signatures) {
    signaturePositions(signature.getParameters(), checker).forEach((position, i) => {
      if (position && !position.rest) add(params, i + 1, position.types);
    });
    returnTypes(signature, checker).forEach((type, i) => {
      add(returns, i + 1, [type]);
    });
  }
  return { params, returns };
}

export interface DeclaredField {
  // Nil removed unless nil is all the field holds; `optional` carries the rest.
  readonly kinds: DeclaredKinds;
  // Some member lacks the field, marks it `?`, or lets it hold `undefined`.
  readonly optional: boolean;
  // The field's own fields, when its type is a record too.
  readonly record: DeclaredRecord | null;
}

export type DeclaredRecord = ReadonlyMap<string, DeclaredField>;

const KEYED_TABLES: ReadonlySet<string> = new Set([
  "LuaMap",
  "ReadonlyLuaMap",
  "LuaTable",
  "LuaPairsIterable",
]);

// A TSTL keyed table holds its values the way an array holds its elements:
// `material.get_textures` declares the sparse list it returns as
// `LuaMap<number, T>`.
function keyedTableValue(type: ts.Type, checker: ts.TypeChecker): ts.Type | undefined {
  const symbol = type.getSymbol();
  if (!symbol || !KEYED_TABLES.has(symbol.name)) return undefined;
  const file = symbol.declarations?.[0]?.getSourceFile().fileName.replaceAll("\\", "/");
  if (!file?.includes("/@typescript-to-lua/language-extensions/")) return undefined;
  return checker.getTypeArguments(type as ts.TypeReference)[1];
}

// TSTL's `__tstlIterable`-style brands and symbol-keyed members exist only in
// the type system.
function isTypeOnlyMember(name: string): boolean {
  return name.startsWith("__@") || name.startsWith("__tstl");
}

const RESOLVED_THROUGH_CONSTRAINT =
  ts.TypeFlags.TypeParameter |
  ts.TypeFlags.IndexedAccess |
  ts.TypeFlags.Conditional |
  ts.TypeFlags.Substitution;

// The table types a caller's object literal is checked against: nil dropped,
// generics read through their constraint, unions flattened, and an array, tuple
// or keyed table read as the element types it holds. A member whose kind is
// anything but `table` (a core type, a branded primitive, a function) is not a
// record. Each type is read once, so a recursive alias such as
// `type Tree = { name: string } | Tree[]` ends.
function recordMembers(
  types: readonly ts.Type[],
  checker: ts.TypeChecker,
  out: ts.Type[] = [],
  visited: Set<ts.Type> = new Set(),
): ts.Type[] {
  for (const type of types) {
    if (visited.has(type)) continue;
    visited.add(type);
    if (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void)) continue;
    if (type.isUnion()) {
      recordMembers(type.types, checker, out, visited);
      continue;
    }
    if (type.flags & RESOLVED_THROUGH_CONSTRAINT) {
      const constraint = checker.getBaseConstraintOfType(type);
      if (constraint && constraint !== type) recordMembers([constraint], checker, out, visited);
      continue;
    }
    if (checker.isArrayType(type) || checker.isTupleType(type)) {
      recordMembers(checker.getTypeArguments(type as ts.TypeReference), checker, out, visited);
      continue;
    }
    const value = keyedTableValue(type, checker);
    if (value) {
      recordMembers([value], checker, out, visited);
      continue;
    }
    let kinds: DeclaredKinds;
    try {
      kinds = declaredKinds(type, checker);
    } catch (error) {
      if (error instanceof UnmappedLuaKindError) continue;
      throw error;
    }
    if (kinds !== "any" && kinds.length === 1 && kinds[0] === "table" && !out.includes(type)) {
      out.push(type);
    }
  }
  return out;
}

export function isFunctionKinds(kinds: DeclaredKinds): boolean {
  if (kinds === "any") return false;
  const present = kinds.filter((kind) => kind !== "nil");
  return present.length > 0 && present.every((kind) => kind === "function");
}

// A union keeps every member's fields, so `children: (Branch | Leaf)[]` inside
// `Branch` reads `Branch`'s fields beside `Leaf`'s. `seen` holds the members
// being read on the current path, and the reader stops descending only when
// every member is already among them, which is what ends a recursive type.
// Every member counts toward a field's holders, an already-read one included,
// so a field every member requires stays required.
function readRecord(
  types: readonly ts.Type[],
  checker: ts.TypeChecker,
  unmapped: string[],
  label: string,
  seen: Set<ts.Type>,
): DeclaredRecord | null {
  const members = recordMembers(types, checker);
  const entered = members.filter((member) => !seen.has(member));
  if (entered.length === 0) return null;
  const byName = new Map<string, { types: ts.Type[]; marked: boolean; holders: number }>();
  for (const member of members) {
    for (const property of checker.getPropertiesOfType(member)) {
      if (isTypeOnlyMember(property.name)) continue;
      const entry = byName.get(property.name) ?? { types: [], marked: false, holders: 0 };
      entry.types.push(checker.getTypeOfSymbol(property));
      entry.marked ||= (property.flags & ts.SymbolFlags.Optional) !== 0;
      entry.holders += 1;
      byName.set(property.name, entry);
    }
  }
  for (const member of entered) seen.add(member);
  const record = new Map<string, DeclaredField>();
  for (const [name, entry] of [...byName].sort(([a], [b]) => a.localeCompare(b))) {
    const fieldLabel = `${label}.${name}`;
    const kinds = new Set<LuaKind>();
    let any = false;
    for (const type of entry.types) {
      const found = mappedKinds(type, checker, unmapped, fieldLabel);
      if (found === "any") any = true;
      else for (const kind of found) kinds.add(kind);
    }
    const all: DeclaredKinds = any ? "any" : [...kinds].sort();
    if (isFunctionKinds(all)) continue;
    const present = all === "any" ? all : all.filter((kind) => kind !== "nil");
    record.set(name, {
      kinds: present === "any" || present.length > 0 ? present : all,
      optional:
        entry.marked || entry.holders < members.length || (all !== "any" && kinds.has("nil")),
      record: readRecord(entry.types, checker, unmapped, fieldLabel, seen),
    });
  }
  for (const member of entered) seen.delete(member);
  return record.size > 0 ? record : null;
}

// The fields a value of `types` holds, read the way TypeScript checks a
// caller's object literal against it, or `null` when no member names a field (a
// `Record`, `unknown` or core type reads whatever it is given). Function-typed,
// symbol-keyed and TSTL brand members are not fields. An unmapped field type
// joins `unmapped` under `<label>.<field>`.
export function declaredRecord(
  types: ts.Type | readonly ts.Type[],
  checker: ts.TypeChecker,
  unmapped: string[] = [],
  label = "",
): DeclaredRecord | null {
  const list: readonly ts.Type[] = Array.isArray(types) ? types : [types as ts.Type];
  return readRecord(list, checker, unmapped, label, new Set());
}

function readFunction(
  name: string,
  symbol: ts.Symbol,
  checker: ts.TypeChecker,
  unmapped: string[],
): DeclaredFunction {
  const type = checker.getTypeOfSymbol(symbol);
  const signatures = type.getCallSignatures();
  const slots = new Map<number, SlotAccumulator>();
  let minArgs = Number.POSITIVE_INFINITY;
  let maxArgs: number | "variadic" = 0;
  const returnCounts: (number | "variadic")[] = [];
  const returnSlots: (Set<LuaKind> | "any")[] = [];
  const returnNil: boolean[] = [];
  const counts: { length: number; variadic: boolean }[] = [];

  for (const signature of signatures) {
    const params = signature.getParameters();
    if (appliesTypeArgumentOnly(signature)) continue;
    let required = 0;
    let variadic = false;
    const positions = signaturePositions(params, checker);
    positions.forEach((position, i) => {
      if (position === undefined) return;
      const { types, optional, acceptsNil, rest } = position;
      if (!optional) required = i + 1;
      if (rest) variadic = true;
      const slot = slots.get(i + 1) ?? {
        kinds: new Set<LuaKind>(),
        optional: false,
        acceptsNil: false,
        fields: null,
      };
      let nilMember = false;
      for (const paramType of types) {
        const kinds = mappedKinds(paramType, checker, unmapped, `${name} slot ${i + 1}`);
        if (kinds === "any") slot.kinds = "any";
        else if (slot.kinds !== "any") for (const kind of kinds) slot.kinds.add(kind);
        if (kinds !== "any" && kinds.includes("nil")) nilMember = true;
        const fields = objectFields(checker.getNonNullableType(paramType), checker);
        if (fields) {
          slot.fields ??= new Set();
          for (const field of fields) slot.fields.add(field);
        }
      }
      if (optional || nilMember) slot.optional = true;
      if (acceptsNil || nilMember) slot.acceptsNil = true;
      slots.set(i + 1, slot);
    });
    minArgs = Math.min(minArgs, required);
    if (variadic) maxArgs = "variadic";
    else if (maxArgs !== "variadic") maxArgs = Math.max(maxArgs, positions.length);
    counts.push({ length: positions.length, variadic });
    returnCounts.push(returnCount(signature, checker));
    returnTypes(signature, checker).forEach((returned, i) => {
      const kinds = mappedKinds(returned, checker, unmapped, `${name} return ${i + 1}`);
      const slot = returnSlots[i] ?? new Set<LuaKind>();
      returnSlots[i] = kinds === "any" || slot === "any" ? "any" : new Set([...slot, ...kinds]);
      returnNil[i] = returnNil[i] === true || (kinds !== "any" && kinds.includes("nil"));
    });
  }

  const declaredSlots: DeclaredSlot[] = [...slots.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, slot]) => {
      const absentSomewhere = counts.some((c) => !c.variadic && c.length < index);
      return {
        index,
        kinds: withoutNilKinds(slot.kinds),
        optional: slot.optional || absentSomewhere,
        acceptsNil: slot.acceptsNil,
        fields: slot.fields ? [...slot.fields].sort() : null,
      };
    });
  return {
    name,
    minArgs: Number.isFinite(minArgs) ? minArgs : 0,
    maxArgs,
    slots: declaredSlots,
    returnCounts: [...new Set(returnCounts)],
    returnSlots: returnSlots.map(withoutNilKinds),
    returnNil,
  };
}

export interface DeclaredMembers {
  readonly functions: Map<string, ts.Symbol>;
  readonly constants: Map<string, ts.Symbol>;
}

// The symbol behind every function and constant declared directly in each named
// namespace, keyed by its Lua name.
export function declaredMembers(
  program: ts.Program,
  namespaces: readonly string[],
): DeclaredMembers {
  const checker = program.getTypeChecker();
  const roots = globalNamespaces(program, checker);
  const functions = new Map<string, ts.Symbol>();
  const constants = new Map<string, ts.Symbol>();
  for (const namespace of namespaces) {
    const symbol = namespaceSymbol(roots, checker, namespace);
    if (!symbol) continue;
    for (const exported of checker.getExportsOfModule(symbol)) {
      const fqn = `${namespace}.${exported.name}`;
      // A Lua name that is a TypeScript keyword ships as `export { _delete as delete }`.
      const member =
        exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
      if (member.flags & ts.SymbolFlags.Function) functions.set(fqn, member);
      else if (member.flags & ts.SymbolFlags.Variable) constants.set(fqn, member);
    }
  }
  return { functions, constants };
}

// Each named namespace that resolves, and every namespace nested in it at any
// depth, by the dotted name `readDeclaredSurface` reads. Only an instantiated
// namespace counts: one holding only types is no Lua table at runtime.
export function declaredNamespaces(program: ts.Program, namespaces: readonly string[]): string[] {
  const checker = program.getTypeChecker();
  const roots = globalNamespaces(program, checker);
  const found = new Set<string>();
  const walk = (name: string, symbol: ts.Symbol) => {
    found.add(name);
    for (const exported of checker.getExportsOfModule(symbol)) {
      if (exported.flags & ts.SymbolFlags.ValueModule) walk(`${name}.${exported.name}`, exported);
    }
  };
  for (const namespace of namespaces) {
    const symbol = namespaceSymbol(roots, checker, namespace);
    if (symbol) walk(namespace, symbol);
  }
  return [...found].sort();
}

// Every function and constant declared directly in each named namespace, read
// through the checker so overlays, overloads and aliases are resolved.
export function readDeclaredSurface(
  program: ts.Program,
  namespaces: readonly string[],
): DeclaredSurface {
  const checker = program.getTypeChecker();
  const members = declaredMembers(program, namespaces);
  const functions = new Map<string, DeclaredFunction>();
  const unmapped: string[] = [];
  for (const [fqn, member] of members.functions) {
    functions.set(fqn, readFunction(fqn, member, checker, unmapped));
  }
  return { functions, constants: new Set(members.constants.keys()), unmapped };
}
