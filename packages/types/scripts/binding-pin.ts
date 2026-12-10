import {
  PROPERTY_KEY_RANGES,
  type PropertyKeyRange,
  STRUCT_MEMBER_ADDITIONS,
  type StructMemberAddition,
} from "../src/emit-dts";
import {
  type BindingPin,
  type CorrectionPins,
  type EngineSourcePin,
  pinEvidenceKey,
} from "../src/engine-pin";
import {
  type BindingFunction,
  type BindingSlot,
  bindingDefinesFunction,
  bindingVendorsFile,
  cTokenKeys,
  evidenceFileTokens,
  evidenceFunctionTokens,
  type FunctionReadOptions,
  mergeBindings,
  readBindingsForTarget,
  registeredConstantFqns,
  sourceFunctionTokens,
  vendoredFunctionTokens,
} from "./engine-binding-extract";
import { ENGINE_PINNED_TABLES, type EnginePinnedTable } from "./engine-pinned-tables";
import type { ApiTarget, TargetBindingOptions } from "./regen";

function runAt(body: readonly string[], run: readonly string[], start: number): boolean {
  if (start + run.length > body.length) return false;
  for (let i = 0; i < run.length; i++) {
    if (body[start + i] !== run[i]) return false;
  }
  return true;
}

function containsRun(body: readonly string[], run: readonly string[]): boolean {
  for (let start = 0; start + run.length <= body.length; start++) {
    if (runAt(body, run, start)) return true;
  }
  return false;
}

function snippet(label: string, text: string): string[] {
  const tokens = cTokenKeys(text);
  if (tokens.length === 0) throw new Error(`${label}: snippet has no tokens`);
  return tokens;
}

// The pinned function's body tokens, read with the `#ifdef` arms of
// `skippedGuard` skipped when one is named and with each conditional directive
// left as a marker token under `marksConditionals`, or undefined when the source
// so read does not define the function.
type BodyReader = (read: {
  skippedGuard?: string;
  marksConditionals?: true;
}) => readonly string[] | undefined;

function readOptions({
  skippedGuard,
  marksConditionals,
}: Parameters<BodyReader>[0]): FunctionReadOptions {
  return {
    ...(skippedGuard === undefined ? {} : { skippedGuards: new Set([skippedGuard]) }),
    ...(marksConditionals ? { marksConditionals } : {}),
  };
}

function definedBody(label: string, body: readonly string[] | undefined): readonly string[] {
  if (body === undefined) throw new Error(`${label}: function is not defined in the file`);
  return body;
}

function pinHolds(label: string, pin: BindingPin, read: BodyReader): boolean {
  if (pin.formerContains !== undefined && (pin.contains === undefined || pin.guard !== undefined)) {
    throw new Error(`${label}: names formerContains without a contains or beside a guard`);
  }
  if (pin.opensWith === undefined && pin.contains === undefined && pin.lacks === undefined) {
    throw new Error(`${label}: names none of opensWith, contains and lacks`);
  }
  if (pin.guard !== undefined && pin.contains === undefined) {
    throw new Error(`${label}: names guard ${pin.guard} but no contains for it to enclose`);
  }
  const body = definedBody(label, read({}));
  const holds =
    (pin.opensWith === undefined ||
      runAt(
        definedBody(label, read({ marksConditionals: true })),
        snippet(label, pin.opensWith),
        0,
      )) &&
    (pin.contains === undefined ||
      [pin.contains, ...(pin.formerContains ?? [])].some((spelling) =>
        containsRun(body, snippet(label, spelling)),
      )) &&
    (pin.lacks === undefined || !containsRun(body, snippet(label, pin.lacks)));
  if (!holds || pin.guard === undefined || pin.contains === undefined) return holds;
  const unguarded = read({ skippedGuard: pin.guard });
  return unguarded === undefined || !containsRun(unguarded, snippet(label, pin.contains));
}

// The vendored path `targetId` reads `pin` at: the first of `file` and
// `formerFiles` the target vendors, else `file`, so a pin no path matches still
// throws naming it.
function pinnedFile(targetId: string, pin: BindingPin): string {
  const paths = [pin.file, ...(pin.formerFiles ?? [])];
  return paths.find((file) => bindingVendorsFile(targetId, file)) ?? pin.file;
}

function pinHoldsAt(targetId: string, pin: BindingPin, file: string): boolean {
  return pinHolds(`${targetId}: binding pin ${file}:${pin.cFunction}`, pin, (read) =>
    vendoredFunctionTokens(targetId, file, pin.cFunction, readOptions(read)),
  );
}

// Whether the pinned function's body, in `targetId`'s vendored engine source,
// opens with `opensWith` and has no preprocessor conditional before or inside
// that run, contains `contains` (or one of its `formerContains`) and lacks `lacks`, compared token by token after
// comment stripping, and, for a pin with a `guard`, lacks `contains` once that
// guard's `#ifdef` arms are skipped. A file or function the target does not
// vendor throws.
export function bindingPinHolds(targetId: string, pin: BindingPin): boolean {
  return pinHoldsAt(targetId, pin, pinnedFile(targetId, pin));
}

// Whether `source`, the text of the pin's file, holds the pin under the rules
// of `bindingPinHolds`. A function the source does not define throws.
export function bindingPinHoldsInSource(source: string, pin: BindingPin): boolean {
  return pinHolds(`binding pin ${pin.file}:${pin.cFunction}`, pin, (read) =>
    sourceFunctionTokens(source, pin.cFunction, readOptions(read)),
  );
}

// Whether `targetId`'s vendored engine evidence contains the pin's snippet: in
// the named function's body, or anywhere in the file without one. A file or
// function the target does not vendor throws.
export function enginePinHolds(targetId: string, pin: EngineSourcePin): boolean {
  const where = pin.cFunction === undefined ? pin.file : `${pin.file}:${pin.cFunction}`;
  const tokens =
    pin.cFunction === undefined
      ? evidenceFileTokens(targetId, pin.file)
      : evidenceFunctionTokens(targetId, pin.file, pin.cFunction);
  return containsRun(tokens, snippet(`engine pin ${where}`, pin.contains));
}

function definedPinHolds(targetId: string, pin: BindingPin): boolean {
  const file = pinnedFile(targetId, pin);
  return (
    bindingVendorsFile(targetId, file) &&
    bindingDefinesFunction(targetId, file, pin.cFunction) &&
    pinHoldsAt(targetId, pin, file)
  );
}

// Whether an entry's engine pins hold on the target: its `binding` pin, and
// every one of its `engine` pins. An entry with neither has no engine evidence.
function enginePinsHold(targetId: string, { binding, engine }: CorrectionPins): boolean {
  if (binding === undefined && engine === undefined) return false;
  return (
    (binding === undefined || definedPinHolds(targetId, binding)) &&
    (engine === undefined || engine.every((pin) => enginePinHolds(targetId, pin)))
  );
}

// The ledger lines (`pinEvidenceKey`) of the engine-pinned corrections whose
// pins hold in the target's vendored engine source; empty for a target with
// none (a ref-doc target). Each line names its table, so a key two tables share
// is evidence only for the table whose pin holds. A `binding` pin is read at its
// `file`, or at the first of its `formerFiles` a target vendors instead. A
// correction whose `binding` file and former paths the target does not vendor,
// or whose function the file it reads does not define, has no evidence there: a
// release older than the module or the function declares no slot for it to
// correct. A struct member addition whose function the target
// does not define has none either: a release older than the function has
// neither the struct nor the push. A key range with an `engine` field is
// evidence where every one of its pins holds.
export function bindingEvidenceFor(
  target: ApiTarget,
  tables: readonly EnginePinnedTable[] = ENGINE_PINNED_TABLES,
  additions: Iterable<readonly [string, StructMemberAddition]> = STRUCT_MEMBER_ADDITIONS,
  ranges: Iterable<readonly [string, PropertyKeyRange]> = PROPERTY_KEY_RANGES,
): ReadonlySet<string> {
  const evidence = new Set<string>();
  if ((target.source ?? null) !== null) return evidence;
  for (const { name, entries } of tables) {
    for (const [key, entry] of entries) {
      if (enginePinsHold(target.id, entry)) evidence.add(pinEvidenceKey(name, key));
    }
  }
  for (const [key, { binding }] of additions) {
    const file = pinnedFile(target.id, binding);
    if (
      bindingDefinesFunction(target.id, file, binding.cFunction) &&
      pinHoldsAt(target.id, binding, file)
    ) {
      evidence.add(pinEvidenceKey("STRUCT_MEMBER_ADDITIONS", key));
    }
  }
  for (const [key, { engine }] of ranges) {
    if (engine?.pins.every((pin) => enginePinHolds(target.id, pin))) {
      evidence.add(pinEvidenceKey("PROPERTY_KEY_RANGES", key));
    }
  }
  return evidence;
}

// The 1-based slots, keyed `<namespace>.<name>`, that a function may omit but
// raises on when passed an explicit nil. A name bound more than once is listed
// only where every binding raises, since one declaration serves them all.
export function nilRaisingSlotsOf(
  functions: readonly BindingFunction[],
): ReadonlyMap<string, readonly number[]> {
  const slots = new Map<string, readonly number[]>();
  for (const fn of mergeBindings(functions)) {
    const raising = fn.slots
      .filter((slot) => slot.nilRaises)
      .map((slot) => slot.index)
      .sort((a, b) => a - b);
    if (raising.length > 0) slots.set(`${fn.namespace}.${fn.name}`, raising);
  }
  return slots;
}

// A slot whose explicit nil raises only for some values of the argument at
// `keyedBy`, held while `binding` shows the early return that skips the slot.
// Its pin opens the body, so no read of the keyed slot precedes the run on any
// platform.
export interface KeyedNilSlot {
  readonly keyedBy: number;
  readonly reason: string;
  readonly binding: BindingPin;
}

// Keyed `<namespace>.<name>:<slot>`. The extractor reads each binding's nil
// handling per function, so it records these slots as raising.
export const KEYED_NIL_SLOTS: ReadonlyMap<string, KeyedNilSlot> = new Map([
  [
    "gui.get:3",
    {
      keyedBy: 2,
      reason:
        "gui_script.cpp:LuaGet returns a node property before it reads argument 3, so nil there is ignored; for a material constant LuaToPropertyOptions raises on nil",
      binding: {
        file: "gui/src/gui_script.cpp",
        cFunction: "LuaGet",
        opensWith:
          "DM_LUA_STACK_CHECK(L, 1); Scene* scene = GuiScriptInstance_Check(L); HNode hnode; LuaCheckNodeInternal(L, 1, &hnode); dmhash_t property_id = dmScript::CheckHashOrString(L, 2); dmGui::PropDesc* pd = dmGui::GetPropertyDesc(property_id); if (pd) { Vector4 base_value = dmGui::GetNodeProperty(scene, hnode, pd->m_Property); if (pd->m_Component == 0xff) { if (pd->m_Property == PROPERTY_ROTATION) { dmVMath::Quat r = dmVMath::Quat(base_value); dmScript::PushQuat(L, r); } else { dmScript::PushVector4(L, base_value); } } else { lua_pushnumber(L, base_value.getElem(pd->m_Component)); } return 1; } dmGameObject::LuaToPropertyOptionsResult options_result = {}; if (lua_gettop(L) >= 3) { dmGameObject::LuaToPropertyOptions(L, 3, &options_result); }",
      },
    },
  ],
]);

// `functions` with each slot that `slots` names, whose binding raises on nil
// and whose pin `holds`, keyed by its argument instead of raising.
export function keyNilSlots(
  functions: readonly BindingFunction[],
  holds: (pin: BindingPin) => boolean,
  slots: ReadonlyMap<string, KeyedNilSlot> = KEYED_NIL_SLOTS,
): BindingFunction[] {
  return functions.map((fn) => {
    let changed = false;
    const keyed = fn.slots.map((slot): BindingSlot => {
      const entry = slots.get(`${fn.namespace}.${fn.name}:${slot.index}`);
      if (entry === undefined || slot.nilRaises !== true || !holds(entry.binding)) return slot;
      changed = true;
      const { nilRaises: _, ...rest } = slot;
      return { ...rest, nilKeyedBy: entry.keyedBy };
    });
    return changed ? { ...fn, slots: keyed } : fn;
  });
}

// `keyNilSlots` over `targetId`'s vendored bindings, each pin read there.
export function keyTargetNilSlots(
  targetId: string,
  functions: readonly BindingFunction[],
): BindingFunction[] {
  return keyNilSlots(functions, (pin) => definedPinHolds(targetId, pin));
}

const nilRaisingSlotCache = new Map<string, ReadonlyMap<string, readonly number[]>>();

function targetNilRaisingSlots(targetId: string): ReadonlyMap<string, readonly number[]> {
  let slots = nilRaisingSlotCache.get(targetId);
  if (!slots) {
    slots = nilRaisingSlotsOf(readBindingsForTarget(targetId).functions);
    nilRaisingSlotCache.set(targetId, slots);
  }
  return slots;
}

// What a target's own engine source decides for its emit: the constants it
// registers, the binding-pinned corrections whose pin holds there, and the
// slots its bindings raise on when passed nil.
// Every in-repo emit compared against a committed surface takes these, so a
// fresh emit and `regen` can never disagree on any of them.
export function targetBindingOptions(
  target: ApiTarget,
  tables?: readonly EnginePinnedTable[],
  additions?: Iterable<readonly [string, StructMemberAddition]>,
  ranges?: Iterable<readonly [string, PropertyKeyRange]>,
): TargetBindingOptions {
  const registeredConstants = registeredConstantFqns(target);
  const vendored = (target.source ?? null) === null;
  return {
    ...(registeredConstants ? { registeredConstants } : {}),
    bindingEvidence: bindingEvidenceFor(target, tables, additions, ranges),
    ...(vendored ? { nilRaisingSlots: targetNilRaisingSlots(target.id) } : {}),
  };
}
