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
      if (!ts.isIdentifier(statement.name) || found.has(statement.name.text)) continue;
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

function objectFields(type: ts.Type, checker: ts.TypeChecker): string[] | null {
  const members = type.isUnion() ? type.types : [type];
  let fields: Set<string> | null = null;
  for (const member of members) {
    if (!(member.flags & ts.TypeFlags.Object) || coreKind(member, checker)) continue;
    if (member.getCallSignatures().length > 0 || checker.isArrayType(member)) continue;
    if (checker.isTupleType(member)) continue;
    const names = checker.getPropertiesOfType(member).map((property) => property.name);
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
  const counts: { length: number; variadic: boolean }[] = [];

  for (const signature of signatures) {
    const params = signature.getParameters();
    // `go.get<P>()(url, key)`: the empty call only applies a type argument and
    // the transpiler erases it, so the inner call is the one Lua sees.
    if (
      params.length === 0 &&
      (signature.getTypeParameters()?.length ?? 0) > 0 &&
      signature.getReturnType().getCallSignatures().length > 0
    ) {
      continue;
    }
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
