import messagesDoc from "../fixtures/messages_doc.json" with { type: "json" };
import {
  type ApiSymbolIdentity,
  type Box2dBackend,
  normalizedFunctionSignature,
} from "./api-availability";
import type {
  ApiConstant,
  ApiFunction,
  ApiModule,
  ApiParameter,
  ApiProperty,
  ApiStruct,
  ApiStructMember,
  ApiTypedef,
  ApiVariable,
} from "./api-doc";
import { DEFOLD_TYPE_MAP, SOCKET_HANDLE_NAMES, type SocketHandleReceiver } from "./core-types";
import { correctionPins, pinMatches, propertyCorrectionPins } from "./correction-pins";
import {
  type DocCommentParts,
  htmlToCodeText,
  htmlToDocText,
  renderDocComment,
  splitExampleSources,
  summaryFor,
} from "./doc-comment";
import { MESSAGE_ENGINE_CORRECTIONS, parseMessagesDoc } from "./emit-messages";
import {
  type BindingPin,
  type CorrectionPins,
  type EngineSourcePin,
  evidencedEntry,
  pinEvidenceKey,
  pinnedEntryApplies,
} from "./engine-pin";
import { engineTypeName } from "./engine-type-name";
import type { TranslationStore } from "./example-store";
import { lookupExampleSegments, translateProseFences } from "./example-store";
import {
  appendNotes,
  type IndexBaseNoteResolver,
  type IndexBaseSource,
  indexBaseNoteResolver,
  OVERRIDE_RETURN_SLOT,
} from "./index-slot-classifications";
import {
  isLualsFunctionToken,
  type LualsPosition,
  mapLualsExpression,
  needsArrayParens,
  objectLiteralArm,
  splitTopLevel,
} from "./luals-type-expr";
import { SCRIPT_API_NIL_REQUIRED_SLOTS } from "./script-api-corrections";
import { classifyUrlParameter, type UrlParameterTable } from "./url-parameters";

export { summaryFor };

// Maps one ref-doc type token. `position` says whether the caller supplies the
// value (a parameter) or the engine hands it back; see `LualsPosition`.
export type DefoldTypeMapper = (token: string, position?: LualsPosition) => string;

export interface EmitOptions {
  mapType?: DefoldTypeMapper;
  // Constant FQNs from *other* modules, so a foreign token like
  // `graphics.BUFFER_TYPE_COLOR0_BIT` used as a param type inside `render`
  // brands to the same FQN-keyed type its owning module's `const` emits,
  // instead of widening to `unknown`.
  knownConstantFqns?: ReadonlySet<string>;
  // Hand-authored TypeScript `@example` translations keyed by element FQN.
  // Defaults to an empty store (every example stays on its Lua fallback,
  // byte-identical output); the build layer (`regen`) passes the loaded
  // `examples/translations.json`. Loading lives in `scripts/example-store-io.ts`
  // so this module stays node-free for downstream consumers.
  translations?: TranslationStore;
  // Which parameters address the scene graph, so their `string` member emits a
  // scene-derived address alias instead. Defaults to an empty table — every
  // slot classifies `none` and the output is byte-identical to an un-retyped
  // emit. `regen` supplies the committed `url-parameters.json`; the table
  // arrives as data so this module stays free of `node:fs` (bug-88).
  urlParameters?: UrlParameterTable;
  // Which classification map the index-base notes read. Defaults to the engine
  // map; a library or extension declaration passes its page keys (`[]` for one
  // no page documents), so it never names Defold as the receiver.
  indexBaseSource?: IndexBaseSource;
  // Whether the module declares the `CONSTANT_UNION_ALIASES` rows homed in its
  // namespace. Defaults to `true`; an extension declaring an engine namespace
  // passes `false`, so it never re-declares an alias the engine module already
  // declares, while its signatures still spell `gui.Playback`.
  ownsConstantUnionAliases?: boolean;
  // The TS path of each `ENUM`, `STRUCT` and `TYPEDEF` another module declares
  // (`declaredTypePaths`), so a token naming one resolves instead of widening to
  // `unknown`. The module's own declarations resolve without it. Read only by the
  // default engine mapper; a caller-supplied `mapType` keeps its own vocabulary.
  declaredTypes?: ReadonlyMap<string, string>;
  // Tokens a surface names that the engine vocabulary does not (the editor's
  // handles), resolved ahead of it both as whole tokens and as leaves inside a
  // composite. Read by the default mapper together with the declared types.
  typeLeaves?: Readonly<Record<string, string>>;
  // Constant FQNs the target's own engine bindings register, which gate the
  // `UNDOCUMENTED_CONSTANTS` back-fill. Absent for a surface with no vendored
  // bindings (a ref-doc target), where every entry the ref-doc omits is emitted.
  registeredConstants?: ReadonlySet<string>;
  // The ledger lines (`pinEvidenceKey`) of the binding-pinned entries whose pin
  // holds in the target's vendored engine source, and of the
  // `PROPERTY_KEY_RANGES` and `TABLE_SLOT_CURATIONS` entries whose `engine` pins
  // all hold there. A pinned
  // entry applies only when its own table's line is here, so a surface with no
  // vendored bindings (absent) applies none of them.
  bindingEvidence?: ReadonlySet<string>;
  // The 1-based parameter slots, keyed by function FQN, that the target's engine
  // bindings let a call omit but raise on when passed nil. Each optional one
  // splits its function into a call without the slot and a call requiring it,
  // so a possibly-undefined value is a compile error. Absent for a surface with
  // no vendored bindings (a ref-doc target), which keeps every `?`.
  nilRaisingSlots?: ReadonlyMap<string, readonly number[]>;
  // The functions a target's skip rules removed from the module, read only to
  // type an `OVERLOAD_SLOT_ALIASES` slot and to resolve a
  // `CONSTANT_SLOT_RESOLUTIONS` borrow from their docs.
  withheldFunctions?: readonly ApiFunction[];
}

export const TS_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const INDENT = "  ";

// TS reserved words that pass api-doc's identifier check but cannot be emitted
// directly inside `declare namespace { function/const <name> }` — `function
// delete(...)` / `const null:` are hard syntax errors. They are recovered as an
// internal `_<name>` declaration re-exported under the reserved name via
// `export { _<name> as <name> }`, the only form that is both TS-legal and keeps
// the engine's real call name. `regen` imports this set and lets these members
// flow through to the emitter instead of dropping them.
export const TS_RESERVED_NAMES = new Set([
  "delete",
  "new",
  "class",
  "function",
  "return",
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "break",
  "continue",
  "var",
  "let",
  "const",
  "try",
  "catch",
  "finally",
  "throw",
  "typeof",
  "instanceof",
  "in",
  "void",
  "yield",
  "await",
  "null",
  "true",
  "false",
  "super",
  "this",
  "import",
  "export",
  "default",
  "with",
  "debugger",
  "extends",
  "enum",
]);

// A parameter name that clears `TS_IDENTIFIER` but is a TS reserved word (e.g.
// `var` on the `types.is_*` guards) is illegal in parameter position (TS1390),
// unlike a member name which `TS_RESERVED_NAMES` recovers via an export alias.
// Parameter names in a `.d.ts` are non-binding, so a reserved word takes the
// idiomatic trailing-underscore escape (`var` -> `var_`, matching
// ts-defold-types so the parity audit stays a superset); a genuinely
// non-identifier token still falls back to the positional `arg<index>` form.
// The emitted signature and its `@param` tag share this name so the tag stays
// resolvable on hover.
function safeParamName(name: string, index: number): string {
  if (!TS_IDENTIFIER.test(name)) return `arg${index}`;
  return TS_RESERVED_NAMES.has(name) ? `${name}_` : name;
}

// Element names whose `table` slot is a genuinely-arbitrary lua table by design.
// Two kinds: the serialization/JSON passthrough functions (Defold-internal — the
// engine round-trips an arbitrary lua value), and the platform/OS-sourced opaque
// blobs (external — the shape is set by the host OS or invoking app, not by
// Defold, so there is no documented field list). Their emitted `PlainTable` in a
// parameter slot and `Record<string | number, unknown>` in a return are the
// faithful "any lua table" type, not a `recordTables` fidelity loss, so the
// audit consults this set to avoid counting them. A new ref-doc function with an
// opaque table must be added here deliberately; until then it surfaces under
// `recordTables` as a visible signal. The spawn-time `properties` of
// factory.create and collectionfactory.create are not arbitrary: the engine's
// property parser fixes their key and value types, which TABLE_SLOT_CURATIONS
// declares.
export const ARBITRARY_TABLE_SLOTS = new Set([
  "json.encode",
  "json.decode",
  "sys.save",
  "sys.load",
  "sys.serialize",
  "sys.deserialize",
  "iac.set_listener",
  "push.get_scheduled",
  "push.get_all_scheduled",
  // engine-formatted blob: the engine produces the value at runtime and no
  // field list is documented, so the whole-slot `Record` is faithful, not a
  // loss. crash.get_backtrace is "table containing the backtrace",
  // crash.get_modules is "module table".
  "crash.get_backtrace",
  "crash.get_modules",
  // platform-specific options: the doc is a backtick-prose cross-ref to
  // webview.open, whose options are documented as structured `.script_api`
  // fields rather than a prose field list, so the cross-reference resolver (which
  // reads a sibling's prose only) finds no machine-readable shape here.
  "webview.open_raw",
  // OS-resolver returns: the shape is set by the host resolver, not Defold's
  // API contract; each fixture doc reads "a table with all information
  // returned by the resolver". Mirrors the iac.set_listener / push.* platform-
  // opaque precedent.
  "socket.dns.tohostname",
  "socket.dns.toip",
  "socket.dns.getaddrinfo",
  "socket.dns.getnameinfo",
  // engine-built render-target tables: the "see the description" cross-ref is
  // dead (the function's own description is empty) or carries a typed
  // `transient: table` field whose sub-doc is prose-only, so the nested table
  // is opaque to the field-list parser and the whole-slot `Record` is faithful.
  "render.set_render_target",
  // reserved-but-undocumented options bag: `collectionproxy.load`'s `options`
  // slot is documented verbatim as "options table, currently unused" and accepts
  // `nil`, so upstream defines no field list to emit. The whole-slot `Record` is
  // faithful to what is documented today. If a later release fills the bag in,
  // drop this entry so the missing fields resurface under `recordTables`.
  "collectionproxy.load",
]);

// Per-slot companion to ARBITRARY_TABLE_SLOTS (`element:kind:name`), for a
// genuinely-undocumented table slot on an element whose *other* slots are
// documented — an element-level entry would wrongly suppress those. Each slot's
// doc names no fields (Box2D internal/opaque structs), so `Record` is faithful,
// not a loss. The audit skips counting these; the emitter already leaves an
// uncurated slot as `Record`. Add deliberately, one rationale per line.
export const ARBITRARY_TABLE_SLOT_KEYS = new Set([
  "b2d.joint.create_filter:param:definition", // "optional definition table"
  // opaque Box2D result structs: the doc names no fields.
  "b2d.chain.get_geometry:return:geometry", // "chain geometry table"
  "b2d.body.get_contact_data:return:contacts", // "array of contact tables"
  "b2d.shape.get_contact_data:return:contacts", // "array of contact tables"
  "b2d.world.collide_mover:return:planes", // "array of plane result tables"
  "b2d.world.get_profile:return:profile", // "world profiling data"
  "b2d.world.get_counters:return:counters", // "world counters"
]);

// skipFunction FQNs (see `api-targets.json`'s `skipFunctions`) whose absence
// from the generated surface is *not* a fidelity loss — each is replaced by a
// hand-written, better-typed overload in the cited `*-overloads.d.ts`, so the
// final surface still ships the symbol, fully typed. The audit consults this
// set to keep the `droppedMembers` count honest; an uncovered skip (e.g. a new
// `skipFunctions` entry with no matching overload) still counts, so the gate
// stays a real signal. Mirrors the ARBITRARY_TABLE_SLOTS audit-honesty pattern.
// A slot the engine treats as omissible on a function OVERLOAD_COVERED_SKIPS
// hands to a `*-overloads.d.ts` form that omits it or declares it optional,
// where no generated declaration exists for OPTIONAL_SLOT_CORRECTIONS to reach.
// Availability identity reads it as optional, so a ref-doc that starts marking
// it is no change. The value is the evidence, as in OPTIONAL_SLOT_CORRECTIONS.
export const HAND_DECLARED_OPTIONAL_SLOTS: ReadonlyMap<string, string> = new Map([
  ...(["y", "z"] as const).map(
    (slot) =>
      [
        `vmath.euler_to_quat:param:${slot}`,
        "example `vmath.euler_to_quat(v)` passes a vector3 alone; vmath-overloads.d.ts declares that form",
      ] as const,
  ),
  [
    "go.cancel_animations:param:url",
    "gameobject_script.cpp:Script_CancelAnimations resolves argument 1 with ResolveURL, which takes the calling instance when it is absent; go-overloads.d.ts declares it optional",
  ],
]);

export const OVERLOAD_COVERED_SKIPS = new Set([
  // go-overloads.d.ts supplies the typed go.get / go.set / go.property shapes,
  // go.animate with its target value typed per key, and go.cancel_animations
  // with the keys an address can animate.
  "go.animate",
  "go.cancel_animations",
  "go.get",
  "go.set",
  "go.property",
  // gui-overloads.d.ts closes the node property names and types each value per
  // name, with a hash form for material constants.
  "gui.animate",
  "gui.get",
  "gui.set",
  // msg-overloads.d.ts supplies the typed msg.post shape.
  "msg.post",
  // msg-overloads.d.ts supplies the typed msg.url shape (0 / 1-string / 3-arg
  // arities; the runtime-invalid two-arg form is intentionally omitted).
  "msg.url",
  // render-overloads.d.ts supplies the name-less and named render_target arities.
  "render.render_target",
  // vmath-overloads.d.ts supplies the vector3 and three-number euler_to_quat arities.
  "vmath.euler_to_quat",
  // vmath-overloads.d.ts supplies the empty form and the table form; the engine
  // raises on an explicit nil, so no optional parameter admits undefined.
  "vmath.vector",
  // vmath-overloads.d.ts supplies the generic covariant signatures.
  "vmath.clamp",
  "vmath.lerp",
  "vmath.slerp",
  "vmath.mul_per_elem",
  "vmath.normalize",
  "vmath.dot",
  // sys-overloads.d.ts supplies the disabling form and the form that takes the
  // cooldown the engine requires when enabling.
  "sys.set_engine_throttle",
  // sys-overloads.d.ts supplies the form without a default, which returns nil
  // for a missing key, and the form with one, which always returns a string.
  "sys.get_config_string",
  // physics-overloads.d.ts supplies the form without options, which returns one
  // hit, and the form with an options table, which returns a list.
  "physics.raycast",
  // http-overloads.d.ts supplies the form whose callback gets the final response
  // only, and the `report_progress` form whose callback also gets progress events.
  "http.request",
]);

// A declaration upstream files under another function's name: its return slot
// and prose are the named sibling's, so the element keeps only its own
// declarations. Keyed `<fqn>:<first return name>`, which tells the misfiled
// declaration from the real one. `return-correction-provenance.test.ts` reds
// once no retained target still files it, and the entry is then deleted.
export const MISFILED_DECLARATIONS: ReadonlyMap<string, string> = new Map([
  // b2d_body_doc.json repeats `get_angle`'s `angle` return under `get_world_center`.
  ["b2d.body.get_world_center:angle", "b2d.body.get_angle"],
]);

function isMisfiled(fn: ApiFunction): boolean {
  return MISFILED_DECLARATIONS.has(`${fn.name}:${fn.returnValues[0]?.name ?? ""}`);
}

// skipFunction FQNs withheld because no engine binding registers them in the
// target that documents them, so the declared call would raise. Like
// OVERLOAD_COVERED_SKIPS, the audit leaves them out of `droppedMembers`: the
// surface loses nothing a script could call. The engine-binding diff reports a
// missing binding if one is declared again.
export const UNBOUND_SKIPS = new Set([
  "b2d.body.get_contact_list",
  "b2d.body.get_user_data",
  "b2d.body.set_user_data",
  "b2d.body.reset_mass_data",
]);

// skipFunction FQNs withheld because another lane's declaration takes the same
// global name: the runtime `http.response` table beside the editor VM's
// `http.response` handle. The audit leaves them out of `droppedMembers`, since
// a slot that needs the shape types it inline.
export const NAME_CLASH_SKIPS = new Set(["http.response"]);

// Element names whose `table` slot is a prose-only `a table mapping X to Y`
// shape the field-list parser cannot read, but whose key/value a human curated
// from the doc. Emitted as a TSTL map because the key is a branded `Hash`,
// illegal in a TS index signature (`string | number | symbol` only); a return
// is a lookup table, emitted `LuaMap<K, V>` so a missing key reads `undefined`
// on every target (`asLookupTable`). The audit consults this map too, so the
// gate and the emitted surface stay coupled; a slot not curated here still
// surfaces under `recordTables` until a human adds it. Key and value are both
// `A | B` union tokens split per token, so a key whose doc names constants
// brands each of them rather than widening to `number`.
export const MAPPING_TABLE_SLOTS: ReadonlyMap<string, { key: string; value: string }> = new Map([
  ["gui.clone_tree", { key: "hash", value: "node" }],
  ["gui.get_tree", { key: "hash", value: "node" }],
  ["gui.get_layouts", { key: "hash", value: "vector3" }],
]);

// FQN-keyed return-type overrides for functions whose doc `returnvalues` are
// empty yet the engine returns a value. Per-FQN, not a blanket "empty
// returnvalues -> unknown" rule: most functions with empty returnvalues return
// nothing, and `void` is correct there. `ts` is the emitted return type; an
// entry carries one of `CorrectionPins`.
export interface ReturnTypeOverride extends CorrectionPins {
  readonly ts: string;
}

export const RETURN_TYPE_OVERRIDES: ReadonlyMap<string, ReturnTypeOverride> = new Map<
  string,
  ReturnTypeOverride
>([
  // Upstream documents the returned transaction step in prose only — its
  // `returnvalues` is empty while every sibling `editor.tx.*` builder declares
  // one, and `editor.transact()` takes exactly that.
  [
    "editor.tx.add",
    {
      ts: 'Opaque<"transaction_step">',
      refDoc: { contains: "Create a transaction step that will add a child item" },
    },
  ],
  // The engine binding pushes a value the ref-doc never documents:
  // script_sys.cpp:Sys_Save pushes whether the write succeeded,
  // script_tilemap.cpp:TileMap_SetTile pushes false for an unknown layer or an
  // out-of-range cell, and script_box2d_body_v3.cpp:Body_CreateShape pushes the
  // created shape's info table through PushShapeInfo.
  [
    "sys.save",
    {
      ts: "boolean",
      binding: {
        file: "script/src/script_sys.cpp",
        cFunction: "Sys_Save",
        contains: "lua_pushboolean(L, result); return 1;",
      },
    },
  ],
  [
    "tilemap.set_tile",
    {
      ts: "boolean",
      binding: {
        file: "gamesys/src/gamesys/scripts/script_tilemap.cpp",
        cFunction: "TileMap_SetTile",
        contains: "lua_pushboolean(L, 1); assert(top + 1 == lua_gettop(L)); return 1;",
      },
    },
  ],
  [
    "b2d.body.create_shape",
    {
      ts: '{ index: number; shape_id: Opaque<"b2Shape">; type: number; sensor: boolean; density: number; friction: number; restitution: number; material: number; child_count: number; is_chain_segment: boolean }',
      binding: {
        file: "gamesys/src/gamesys/scripts/box2d/v3/script_box2d_body_v3.cpp",
        cFunction: "Body_CreateShape",
        contains: "PushShapeInfo(L, shape, shape_index); return 1;",
      },
    },
  ],
]);

// A function whose `returnvalues` declare a type the engine binding
// contradicts, most often a concrete type where the binding also pushes `nil`.
// Distinct from RETURN_TYPE_OVERRIDES above, which fills an *empty*
// `returnvalues`: these contradict a token upstream explicitly declares, so
// each entry records it and `return-correction-provenance.test.ts` pins it
// against every vendored ref-doc. Upstream adding `nil` to `types` hands the
// case to the top-level `nil` projection in `mapSlotUnion` and reds the entry,
// which is then deleted rather than re-pinned.
//
// The same table holds a `function` return whose returned function has a
// contract the bare token cannot carry, both defined in LuaSocket's `except.c`:
// `socket.protect`'s safe function returns nil followed by the error message,
// and `socket.newtry`'s try function returns its arguments when the first is
// truthy and throws otherwise, the contract its example relies on to unwrap
// `socket.connect`'s `client, err` pair. The try function takes that pair
// destructured into separate arguments; a boxed `LuaMultiReturn` is rejected
// because TSTL passes it as one table, which is always truthy.
//
// Every entry rests on the engine source through its `binding`: it applies only
// on a target whose vendored binding shows the pin (the
// `EmitOptions.bindingEvidence` keys), and `reason` names that binding in words.
// A nil push proves nil-ability and nothing about the base type, so such an
// entry usually carries `nullable` rather than `ts`; an entry keeping `ts`
// takes its base from the slot's own prose.
interface ReturnCorrectionBase {
  readonly upstream: readonly string[];
  // A later release's spelling of the same defect; see `correction-pins.ts`.
  readonly retypedUpstream?: readonly (readonly string[])[];
  readonly reason: string;
  // The named value of a multi-return the correction rewrites; `ts` is then
  // that value's type. Absent, the correction rewrites a single return.
  readonly slot?: string;
  readonly binding?: BindingPin;
}

// `ts` replaces the emitted type. `nullable` keeps the type each target maps
// from its own tokens and only adds or drops the `nil`, so a target whose
// spelling differs keeps its own base.
export type ReturnTypeCorrection = ReturnCorrectionBase &
  (
    | { readonly ts: string; readonly nullable?: undefined }
    | { readonly nullable: boolean; readonly ts?: undefined }
  );

// The early nil return both tilemap readers take for an unknown layer, and
// `TileMap_Get` for a cell out of range too.
function tilemapEarlyNil(cFunction: string): BindingPin {
  return {
    file: "gamesys/src/gamesys/scripts/script_tilemap.cpp",
    cFunction,
    contains: "lua_pushnil(L); assert(top + 1 == lua_gettop(L)); return 1;",
  };
}

// Keyed by FQN, mirroring PROPERTY_TYPE_CORRECTIONS.
export const RETURN_TYPE_CORRECTIONS: ReadonlyMap<string, ReturnTypeCorrection> = new Map<
  string,
  ReturnTypeCorrection
>([
  // 1.13.2 declares the nil for `b2d.body.get_next` and `b2d.get_body`, so both
  // entries apply on 1.13.1 and older.
  [
    "b2d.body.get_next",
    {
      nullable: true,
      upstream: ["b2Body"],
      reason: "v2/script_box2d_body_v2.cpp:Body_GetNext pushes nil for the world's last body",
      binding: {
        file: "gamesys/src/gamesys/scripts/box2d/v2/script_box2d_body_v2.cpp",
        cFunction: "Body_GetNext",
        contains: "else { lua_pushnil(L); } return 1;",
      },
    },
  ],
  [
    "b2d.get_body",
    {
      nullable: true,
      upstream: ["b2Body"],
      reason: "script_box2d.cpp:B2D_GetBody pushes nil when the collision object has no body",
      binding: {
        file: "gamesys/src/gamesys/scripts/box2d/script_box2d.cpp",
        cFunction: "B2D_GetBody",
        contains: "else lua_pushnil(L); return 1;",
      },
    },
  ],
  [
    "b2d.shape.ray_cast",
    {
      ts: "{ point: Vector3; normal: Vector3; fraction: number; iterations: number } | undefined",
      upstream: ["table"],
      reason: "v3/script_box2d_shape_v3.cpp:Shape_RayCast pushes nil when the ray misses",
      binding: {
        file: "gamesys/src/gamesys/scripts/box2d/v3/script_box2d_shape_v3.cpp",
        cFunction: "Shape_RayCast",
        contains: "if (!output.hit) { lua_pushnil(L); return 1; }",
      },
    },
  ],
  [
    "b2d.world.cast_ray_closest",
    {
      ts: "{ fixture: number; shape: number; point: Vector3; normal: Vector3; fraction: number; node_visits: number; leaf_visits: number } | undefined",
      upstream: ["table"],
      reason:
        "v2/script_box2d_world_v2.cpp:World_CastRayClosest pushes nil when the ray hits nothing",
      binding: {
        file: "gamesys/src/gamesys/scripts/box2d/v2/script_box2d_world_v2.cpp",
        cFunction: "World_CastRayClosest",
        contains: "if (!callback.HasHit()) { lua_pushnil(L); return 1; }",
      },
    },
  ],
  [
    "gui.new_texture",
    {
      ts: "number | undefined",
      upstream: ["number"],
      reason: "gui_script.cpp:LuaNewTexture pushes true, nil when the texture is created",
      slot: "code",
      binding: {
        file: "gui/src/gui_script.cpp",
        cFunction: "LuaNewTexture",
        contains: "if (r == RESULT_OK) { lua_pushboolean(L, 1); lua_pushnil(L); }",
      },
    },
  ],
  // 1.13.2 retypes the return to `render_predicate`, whose TYPEDEF aliases
  // `userdata`; its type mapping emits the same brand.
  [
    "render.predicate",
    {
      ts: 'Opaque<"render_predicate">',
      upstream: ["number"],
      retypedUpstream: [["render_predicate"]],
      reason:
        "render_script.cpp:RenderScript_Predicate pushes a userdata, which render.draw reads with RenderScriptPredicate_Check",
      binding: {
        file: "render/src/render/render_script.cpp",
        cFunction: "RenderScript_Predicate",
        contains:
          "HPredicate* p_predicate = (HPredicate*) lua_newuserdata(L, sizeof(HPredicate*));",
      },
    },
  ],
  // 1.13.2 declares both as `fun(...:any):any`, which emits
  // `(...args: unknown[]) => unknown` and still drops the contract.
  [
    "socket.protect",
    {
      ts: "(...args: unknown[]) => LuaMultiReturn<[unknown, string | undefined]>",
      upstream: ["function(function())"],
      retypedUpstream: [["fun(...:any):any"]],
      reason:
        "luasocket/except.c:protected_ returns nil and the error message when the protected function throws",
      binding: {
        file: "script/src/luasocket/except.c",
        cFunction: "protected_",
        contains: "if (unwrap(L)) return 2;",
      },
    },
  ],
  [
    "socket.newtry",
    {
      ts: "<T>(value: T | undefined, ...rest: T extends { readonly __tstlMultiReturn: unknown } ? [boxedMultiReturn: never] : unknown[]) => T",
      upstream: ["function"],
      retypedUpstream: [["fun(...:any):any"]],
      reason:
        "luasocket/except.c:finalize throws when its first argument is falsy and otherwise returns its arguments",
      binding: {
        file: "script/src/luasocket/except.c",
        cFunction: "finalize",
        contains: "lua_error(L); return 0; } else return lua_gettop(L);",
      },
    },
  ],
  [
    "factory.create",
    {
      nullable: true,
      upstream: ["hash"],
      reason: "script_factory.cpp:FactoryComp_Create pushes nil when the spawn fails",
      binding: {
        file: "gamesys/src/gamesys/scripts/script_factory.cpp",
        cFunction: "FactoryComp_Create",
        contains: "dmScript::PushHash(L, id); } else { lua_pushnil(L); }",
      },
    },
  ],
  // 1.13.2 retypes each tilemap return to a precise spelling of the same value
  // and still omits the nil.
  ...(
    [
      ["tilemap.get_tile", ["number"], ["integer"]],
      [
        "tilemap.get_tile_info",
        ["table"],
        ["{ index:integer, h_flip:boolean, v_flip:boolean, rotate_90:boolean }"],
      ],
    ] as const
  ).map(
    ([key, upstream, retyped]) =>
      [
        key,
        {
          nullable: true,
          upstream,
          retypedUpstream: [retyped],
          reason:
            "script_tilemap.cpp:TileMap_Get pushes nil for an unknown layer or a cell out of range",
          binding: tilemapEarlyNil("TileMap_Get"),
        },
      ] as const,
  ),
  [
    "tilemap.get_tiles",
    {
      nullable: true,
      upstream: ["table"],
      retypedUpstream: [["table<integer, table<integer, integer>>"]],
      reason: "script_tilemap.cpp:TileMap_GetTiles pushes nil for an unknown layer",
      binding: tilemapEarlyNil("TileMap_GetTiles"),
    },
  ],
  [
    "bullet3d.shape.get_shape",
    {
      ts: "bullet3d.shape.Definition | { type: typeof bullet3d.shape.SHAPE_TYPE_MESH }",
      upstream: ["bullet3d.shape.definition"],
      reason:
        "script_bullet3d_shape.cpp:Shape_GetShape sets only `type` for a triangle mesh, which no shape definition arm matches",
      binding: {
        file: "gamesys/src/gamesys/scripts/bullet3d/script_bullet3d_shape.cpp",
        cFunction: "Shape_GetShape",
        contains: "case TRIANGLE_MESH_SHAPE_PROXYTYPE: case GIMPACT_SHAPE_PROXYTYPE: break;",
      },
    },
  ],
  [
    "collectionproxy.set_collection",
    {
      nullable: true,
      upstream: ["number"],
      retypedUpstream: [["collectionproxy.RESULT"]],
      reason:
        "script_collectionproxy.cpp:CollectionProxy_SetCollection pushes true, nil when the change succeeds",
      slot: "code",
      binding: {
        file: "gamesys/src/gamesys/scripts/script_collectionproxy.cpp",
        cFunction: "CollectionProxy_SetCollection",
        contains: "case SET_COLLECTION_PATH_RESULT_OK: lua_pushboolean(L, 1); lua_pushnil(L);",
      },
    },
  ],
  [
    "image.get_astc_header",
    {
      nullable: false,
      upstream: ["table", "nil"],
      retypedUpstream: [["image.astc_header", "nil"]],
      reason: "script_image.cpp:Image_GetAstcHeader raises on invalid data and never pushes nil",
      binding: {
        file: "gamesys/src/gamesys/scripts/script_image.cpp",
        cFunction: "Image_GetAstcHeader",
        contains: 'return luaL_error(L, "Data is not a valid .astc file");',
        lacks: "lua_pushnil(L);",
      },
    },
  ],
  ...(
    [
      [
        "collectionfactory.create",
        "Hash",
        ["table<hash, hash>"],
        "gamesys/src/gamesys/scripts/script_collection_factory.cpp",
        "CollectionFactoryComp_Create",
      ],
      [
        "gui.get_tree",
        'Opaque<"node">',
        ["table<hash, node>"],
        "gui/src/gui_script.cpp",
        "LuaGetTree",
      ],
      [
        "gui.clone_tree",
        'Opaque<"node">',
        ["table<hash, node>"],
        "gui/src/gui_script.cpp",
        "LuaCloneTree",
      ],
    ] as const
  ).map(
    ([key, value, retyped, file, cFunction]) =>
      [
        key,
        {
          ts: `LuaMap<Hash, ${value}> & { get: LuaTableGetMethod<string, ${value} | undefined> }`,
          upstream: ["table"],
          retypedUpstream: [retyped],
          reason: `${file.slice(file.lastIndexOf("/") + 1)}:${cFunction} sets HashTableIndex as the id table's __index, which hashes a string key`,
          binding: {
            file,
            cFunction,
            contains:
              'lua_pushcfunction(L, HashTableIndex); lua_setfield(L, -2, "__index"); lua_setmetatable(L, -2);',
          },
        },
      ] as const,
  ),
  [
    "gui.get_xanchor",
    {
      ts: "Exclude<gui.Anchor, typeof gui.ANCHOR_BOTTOM | typeof gui.ANCHOR_TOP>",
      upstream: ["constant"],
      retypedUpstream: [["gui.ANCHOR"]],
      reason:
        "gui_script.cpp:LuaGetXAnchor pushes GetNodeXAnchor, an x anchor: XANCHOR_NONE, XANCHOR_LEFT, or XANCHOR_RIGHT",
      binding: {
        file: "gui/src/gui_script.cpp",
        cFunction: "LuaGetXAnchor",
        contains: "lua_pushnumber(L, GetNodeXAnchor(scene, hnode));",
      },
    },
  ],
  [
    "gui.get_yanchor",
    {
      ts: "Exclude<gui.Anchor, typeof gui.ANCHOR_LEFT | typeof gui.ANCHOR_RIGHT>",
      upstream: ["constant"],
      retypedUpstream: [["gui.ANCHOR"]],
      reason:
        "gui_script.cpp:LuaGetYAnchor pushes GetNodeYAnchor, a y anchor: YANCHOR_NONE, YANCHOR_TOP, or YANCHOR_BOTTOM",
      binding: {
        file: "gui/src/gui_script.cpp",
        cFunction: "LuaGetYAnchor",
        contains: "lua_pushnumber(L, GetNodeYAnchor(scene, hnode));",
      },
    },
  ],
]);

// A parameter whose declared `types` disagree with what the engine binding
// demonstrably takes — a render target by resource name, a texture unit, a Lua
// sequence where `table` is declared, a hash the binding refuses as a string.
// Admission rule: only a slot that evidence contradicts; a slot that is merely
// imprecise is not a candidate.
// A correction either replaces the mapped type exactly with `ts`, or edits the
// mapped union: `adds` appends what the slot also takes and `removes` drops
// members the binding raises on. Union edits keep the URL address alias, array
// curation and constant mapping live; optionality stays with `isDocOptional`.
// Each entry records the upstream tokens it contradicts, plus any later spelling
// of the same defect in `retypedUpstream`, and applies only to a slot still
// declaring one of them. Its `binding` names the code the correction rests on,
// and the entry also requires that exact `EmitOptions.bindingEvidence` key, so
// it applies only on a target whose vendored binding shows the pin.
// `param-correction-provenance.test.ts` pins
// the ref-doc tokens against every retained target; once no target declares a
// pin, the entry is deleted rather than re-pinned.
interface ParamTypeCorrectionBase {
  readonly upstream: readonly string[];
  readonly retypedUpstream?: readonly (readonly string[])[];
  readonly reason: string;
  readonly binding?: BindingPin;
}

export type ParamTypeCorrection = ParamTypeCorrectionBase &
  (
    | { readonly ts: string; readonly adds?: undefined; readonly removes?: undefined }
    | { readonly ts?: undefined; readonly adds?: string; readonly removes?: readonly string[] }
  );

const CAMERA_ADDRESS_REASON =
  "render_script_camera.cpp:CheckRenderCamera resolves anything but a number handle through ResolveURL, which takes a string or a hash";
const CAMERA_ADDRESS_BINDING: BindingPin = {
  file: "render/src/render/render_script_camera.cpp",
  cFunction: "CheckRenderCamera",
  contains: "if (dmScript::ResolveURL(L, index, &url, 0) != dmMessage::RESULT_OK)",
};
// The reader behind render.get_render_target_width, get_render_target_height
// and set_render_target_size, and behind set_render_target's non-nil target.
const RENDER_TARGET_NAME_BINDING: BindingPin = {
  file: "render/src/render/render_script.cpp",
  cFunction: "CheckRenderTarget",
  contains:
    "else if (dmScript::IsHash(L, index) || lua_isstring(L, index)) { dmhash_t rt_id = dmScript::CheckHashOrString(L, index);",
};
const RENDER_STATE_CHECK =
  "if (state != dmGraphics::STATE_DEPTH_TEST && state != dmGraphics::STATE_STENCIL_TEST && state != dmGraphics::STATE_ALPHA_TEST && state != dmGraphics::STATE_BLEND && state != dmGraphics::STATE_CULL_FACE && state != dmGraphics::STATE_POLYGON_OFFSET_FILL)";

const CAMERA_SLOT_FUNCTIONS = [
  "get_aspect_ratio",
  "get_auto_aspect_ratio",
  "get_enabled",
  "get_far_z",
  "get_fov",
  "get_near_z",
  "get_orthographic_auto_zoom",
  "get_orthographic_mode",
  "get_orthographic_zoom",
  "get_projection",
  "get_view",
  "screen_to_world",
  "screen_xy_to_world",
  "set_aspect_ratio",
  "set_auto_aspect_ratio",
  "set_far_z",
  "set_fov",
  "set_near_z",
  "set_orthographic_mode",
  "set_orthographic_zoom",
  "world_to_screen",
] as const;

// ResolveURL turns a hash into a URL with the hash as its path and no fragment,
// and GetComponentFromLua raises when no component carries that fragment, so a
// slot the binding looks a component up by takes a string or a url only.
function componentSlotHashCorrection(binding: BindingPin): ParamTypeCorrection {
  const file = binding.file.slice(binding.file.lastIndexOf("/") + 1);
  return {
    removes: ["Hash"],
    upstream: ["string", "hash", "url"],
    binding,
    reason: `${file}:${binding.cFunction} resolves the component through ResolveURL, which gives a hash an empty fragment, so no hash names a component`,
  };
}

const COMPONENT_LOOKUP_SCRIPTS = "gamesys/src/gamesys/scripts";
const MODEL_COMPONENT_LOOKUP = "dmGameObject::GetComponentFromLua(L, 1, collection, MODEL_EXT";
const TILEMAP_COMPONENT_LOOKUP = "dmGameObject::GetComponentFromLua(L, 1, collection, TILE_MAP_EXT";
const COLLISION_OBJECT_LOOKUP = "GetCollisionObject(L, 1, collection, &comp";

// Each pin is the line that hands the slot's literal index to the lookup, so it
// names which argument is the component. A collision object goes through the
// file's GetCollisionObject helper, whose own lookup reads a variable index; a
// function that returns into a shared reader is pinned at that reader.
const COMPONENT_SLOT_LOOKUPS: readonly (readonly [
  file: string,
  contains: string,
  slots: readonly (readonly [key: string, cFunction: string])[],
])[] = [
  [
    "box2d/script_box2d.cpp",
    "GetCollisionObject(L, 1, collection",
    [["b2d.get_body:param:url", "B2D_GetBody"]],
  ],
  [
    "bullet3d/script_bullet3d.cpp",
    "GetCollisionObject(L, 1, collection",
    [
      ["bullet3d.get_collision_object:param:url", "GetNativeCollisionObject"],
      ["bullet3d.get_rigid_body:param:url", "GetNativeCollisionObject"],
    ],
  ],
  [
    "script_collection_factory.cpp",
    "dmScript::GetComponentFromLua(L, 1, COLLECTION_FACTORY_EXT",
    [
      ["collectionfactory.create:param:url", "CollectionFactoryComp_Create"],
      ["collectionfactory.get_status:param:url", "CollectionFactoryComp_GetStatus"],
      ["collectionfactory.load:param:url", "CollectionFactoryComp_Load"],
      ["collectionfactory.set_prototype:param:url", "CollectionFactoryComp_SetPrototype"],
      ["collectionfactory.unload:param:url", "CollectionFactoryComp_Unload"],
    ],
  ],
  [
    "script_collectionproxy.cpp",
    "dmScript::GetComponentFromLua(L, 1, COLLECTION_PROXY_EXT",
    [["collectionproxy.set_collection:param:url", "CollectionProxy_SetCollection"]],
  ],
  [
    "script_factory.cpp",
    "dmScript::GetComponentFromLua(L, 1, FACTORY_EXT",
    [
      ["factory.create:param:url", "FactoryComp_Create"],
      ["factory.get_status:param:url", "FactoryComp_GetStatus"],
      ["factory.load:param:url", "FactoryComp_Load"],
      ["factory.set_prototype:param:url", "FactoryComp_SetPrototype"],
      ["factory.unload:param:url", "FactoryComp_Unload"],
    ],
  ],
  [
    "script_label.cpp",
    "dmScript::GetComponentFromLua(L, 1, LABEL_EXT",
    [
      ["label.get_layout_objects:param:url", "GetLayoutObjects"],
      ["label.get_text:param:url", "GetText"],
      ["label.set_curve:param:url", "SetCurve"],
    ],
  ],
  [
    "script_model.cpp",
    MODEL_COMPONENT_LOOKUP,
    [
      ["model.get_aabb:param:url", "LuaModelComp_GetAabb"],
      ["model.get_blend_weights:param:url", "LuaModelComp_GetBlendWeights"],
      ["model.get_go:param:url", "LuaModelComp_GetGO"],
      ["model.get_mesh_aabb:param:url", "LuaModelComp_GetMeshAabb"],
      ["model.get_mesh_enabled:param:url", "LuaModelComp_GetSetMeshEnabled_Internal"],
      ["model.set_blend_weights:param:url", "LuaModelComp_SetBlendWeights"],
      ["model.set_mesh_enabled:param:url", "LuaModelComp_GetSetMeshEnabled_Internal"],
    ],
  ],
  [
    "script_model.cpp",
    "dmScript::GetComponentFromLua(L, 1, MODEL_EXT",
    [["model.play_anim:param:url", "LuaModelComp_PlayAnim"]],
  ],
  [
    "script_physics.cpp",
    "GetCollisionObject(L, 2, collection, &comp_a",
    [["physics.create_joint:param:collisionobject_a", "Physics_CreateJoint"]],
  ],
  [
    "script_physics.cpp",
    "GetCollisionObject(L, 5, collection, &comp_b",
    [["physics.create_joint:param:collisionobject_b", "Physics_CreateJoint"]],
  ],
  [
    "script_physics.cpp",
    COLLISION_OBJECT_LOOKUP,
    [
      ["physics.destroy_joint:param:collisionobject", "Physics_DestroyJoint"],
      ["physics.get_group:param:url", "Physics_GetGroup"],
      ["physics.get_joint_properties:param:collisionobject", "Physics_GetJointProperties"],
      ["physics.get_joint_reaction_force:param:collisionobject", "Physics_GetJointReactionForce"],
      ["physics.get_joint_reaction_torque:param:collisionobject", "Physics_GetJointReactionTorque"],
      ["physics.get_maskbit:param:url", "Physics_GetMaskBit"],
      ["physics.get_shape:param:url", "Physics_GetShape"],
      ["physics.set_group:param:url", "Physics_SetGroup"],
      ["physics.set_hflip:param:url", "Physics_SetFlipInternal"],
      ["physics.set_joint_properties:param:collisionobject", "Physics_SetJointProperties"],
      ["physics.set_maskbit:param:url", "Physics_SetMaskBit"],
      ["physics.set_shape:param:url", "Physics_SetShape"],
      ["physics.set_vflip:param:url", "Physics_SetFlipInternal"],
      ["physics.update_mass:param:collisionobject", "Physics_UpdateMass"],
      ["physics.wakeup:param:url", "Physics_Wakeup"],
    ],
  ],
  [
    "script_tilemap.cpp",
    TILEMAP_COMPONENT_LOOKUP,
    [
      ["tilemap.get_bounds:param:url", "TileMap_GetBounds"],
      ["tilemap.get_tile:param:url", "TileMap_Get"],
      ["tilemap.get_tile_info:param:url", "TileMap_Get"],
      ["tilemap.get_tiles:param:url", "TileMap_GetTiles"],
      ["tilemap.set_tile:param:url", "TileMap_SetTile"],
      ["tilemap.set_visible:param:url", "TileMap_SetVisible"],
    ],
  ],
];

// The proxy slot the engine resolves through GetCollectionUrlHashFromCollectionProxy,
// which looks the component up in the caller's collection. The ref-doc types it
// `url` alone, so its correction adds `string` rather than removing `Hash`.
const COLLECTIONPROXY_RESOURCES_SLOT = "collectionproxy.get_resources:param:collectionproxy";

// Every slot whose binding-pinned PARAM_TYPE_CORRECTIONS entry resolves a
// component, whether the correction removes `Hash` from the address triple or
// adds the `string` a `url`-only slot omits.
export const COMPONENT_SLOT_KEYS: readonly string[] = [
  ...COMPONENT_SLOT_LOOKUPS.flatMap(([, , slots]) => slots.map(([key]) => key)),
  COLLECTIONPROXY_RESOURCES_SLOT,
];

// The reader behind every Box2D v3 local-frame input: the setters hand it the
// joint's current frame and ReadCommonJointDef the definition's default, and it
// replaces position and angle only where each is present. PushLocalFrame still
// returns both.
const LOCAL_FRAME_READER: BindingPin = {
  file: "gamesys/src/gamesys/scripts/box2d/v3/script_box2d_joint_v3.cpp",
  cFunction: "GetLocalFrame",
  contains:
    'frame.p = GetVec2Field(L, index, "position", frame.p, GetPhysicsScale()); if (HasField(L, index, "angle"))',
};
const LOCAL_FRAME_TS = "Partial<b2d.Transform>";
const LOCAL_FRAME_REASON =
  "script_box2d_joint_v3.cpp:GetLocalFrame starts from the joint's current frame and replaces position and angle only where each is present";

// text_curve.cpp:CheckTextCurve, which the engine binds outside the vendored
// files, raises on fewer than two knots, reads three numbers from a table
// vector, and raises on `up` past the first knot.
const TEXT_CURVE_VECTOR_TS = "Vector3 | readonly [number, number, number]";
function textCurveKnotTs(up: string): string {
  const vector = TEXT_CURVE_VECTOR_TS;
  return `{ position: ${vector}; in_handle?: ${vector}; out_handle?: ${vector}; up?: ${up}; roll_degrees?: number; scale?: number }`;
}
const TEXT_CURVE_LATER_KNOT_TS = textCurveKnotTs("undefined");
const TEXT_CURVE_KNOTS_TS = `readonly [${textCurveKnotTs(TEXT_CURVE_VECTOR_TS)}, ${TEXT_CURVE_LATER_KNOT_TS}, ...${TEXT_CURVE_LATER_KNOT_TS}[]]`;
const TEXT_CURVE_KNOTS_UPSTREAM = [
  "{ position:vector3|number[], in_handle?:vector3|number[], out_handle?:vector3|number[], up?:vector3|number[], roll_degrees?:number, scale?:number }[]",
  "nil",
];

// Keyed `<element>:param:<slot>` like OPTIONAL_SLOT_CORRECTIONS, so a
// same-named slot on another element is untouched.
export const PARAM_TYPE_CORRECTIONS: ReadonlyMap<string, ParamTypeCorrection> = new Map<
  string,
  ParamTypeCorrection
>([
  [
    "gui.set_xanchor:param:anchor",
    {
      ts: "Exclude<gui.Anchor, typeof gui.ANCHOR_BOTTOM | typeof gui.ANCHOR_TOP>",
      upstream: ["constant"],
      retypedUpstream: [["gui.ANCHOR"]],
      reason:
        "gui_script.cpp:LuaSetXAnchor rejects every value except XANCHOR_NONE, XANCHOR_LEFT, and XANCHOR_RIGHT",
      binding: {
        file: "gui/src/gui_script.cpp",
        cFunction: "LuaSetXAnchor",
        contains: "anchor != XANCHOR_NONE && anchor != XANCHOR_LEFT && anchor != XANCHOR_RIGHT",
      },
    },
  ],
  [
    "gui.set_yanchor:param:anchor",
    {
      ts: "Exclude<gui.Anchor, typeof gui.ANCHOR_LEFT | typeof gui.ANCHOR_RIGHT>",
      upstream: ["constant"],
      retypedUpstream: [["gui.ANCHOR"]],
      reason:
        "gui_script.cpp:LuaSetYAnchor rejects every value except YANCHOR_NONE, YANCHOR_TOP, and YANCHOR_BOTTOM",
      binding: {
        file: "gui/src/gui_script.cpp",
        cFunction: "LuaSetYAnchor",
        contains: "anchor != YANCHOR_NONE && anchor != YANCHOR_TOP && anchor != YANCHOR_BOTTOM",
      },
    },
  ],
  [
    "go.animate:param:playback",
    {
      ts: "go.Playback",
      upstream: [
        "go.PLAYBACK_ONCE_FORWARD",
        "go.PLAYBACK_ONCE_BACKWARD",
        "go.PLAYBACK_ONCE_PINGPONG",
        "go.PLAYBACK_LOOP_FORWARD",
        "go.PLAYBACK_LOOP_BACKWARD",
        "go.PLAYBACK_LOOP_PINGPONG",
      ],
      retypedUpstream: [["go.PLAYBACK"]],
      reason:
        "gameobject_script.cpp:Script_Animate accepts every playback value below PLAYBACK_COUNT, including PLAYBACK_NONE",
      binding: {
        file: "gameobject/src/gameobject/gameobject_script.cpp",
        cFunction: "Script_Animate",
        contains: "if (playback >= PLAYBACK_COUNT)",
      },
    },
  ],
  ...CAMERA_SLOT_FUNCTIONS.map(
    (name) =>
      [
        `camera.${name}:param:camera`,
        {
          adds: "string | Hash",
          upstream: ["url", "number", "nil"],
          reason: CAMERA_ADDRESS_REASON,
          binding: CAMERA_ADDRESS_BINDING,
        },
      ] as const,
  ),
  ...(
    [
      ["set_group", "Physics_SetGroup"],
      ["get_maskbit", "Physics_GetMaskBit"],
      ["set_maskbit", "Physics_SetMaskBit"],
    ] as const
  ).map(
    ([name, cFunction]) =>
      [
        `physics.${name}:param:group`,
        {
          adds: "Hash",
          upstream: ["string"],
          reason: `script_physics.cpp:${cFunction} reads the group with CheckHashOrString(L, 2)`,
          binding: {
            file: "gamesys/src/gamesys/scripts/script_physics.cpp",
            cFunction,
            contains: "dmhash_t group_id = dmScript::CheckHashOrString(L, 2);",
          },
        },
      ] as const,
  ),
  [
    "resource.get_text_metrics:param:url",
    {
      adds: "string",
      upstream: ["hash"],
      reason: "script_resource.cpp:GetTextMetrics reads the font path with CheckHashOrString(L, 1)",
      binding: {
        file: "gamesys/src/gamesys/scripts/script_resource.cpp",
        cFunction: "GetTextMetrics",
        contains: "dmhash_t path_hash = dmScript::CheckHashOrString(L, 1);",
      },
    },
  ],
  ...COMPONENT_SLOT_LOOKUPS.flatMap(([file, contains, slots]) =>
    slots.map(
      ([key, cFunction]) =>
        [
          key,
          componentSlotHashCorrection({
            file: `${COMPONENT_LOOKUP_SCRIPTS}/${file}`,
            cFunction,
            contains,
          }),
        ] as const,
    ),
  ),
  [
    COLLECTIONPROXY_RESOURCES_SLOT,
    {
      adds: "string",
      upstream: ["url"],
      reason:
        "script_collectionproxy.cpp:GetCollectionUrlHashFromCollectionProxy resolves the proxy through ResolveURL, which takes a string or a hash but gives a hash an empty fragment, so no hash names the proxy component",
      binding: {
        file: "gamesys/src/gamesys/scripts/script_collectionproxy.cpp",
        cFunction: "GetCollectionUrlHashFromCollectionProxy",
        contains: "dmScript::ResolveURL(L, index, &receiver, 0x0);",
      },
    },
  ],
  ...(["screen_to_local", "set_screen_position"] as const).map(
    (name) =>
      [
        `gui.${name}:param:screen_position`,
        {
          adds: "Vector4",
          upstream: ["vector3"],
          reason: "gui_script.cpp:GetPositionFromArgumentIndex takes a vector3 or a vector4",
          binding: {
            file: "gui/src/gui_script.cpp",
            cFunction: "GetPositionFromArgumentIndex",
            contains: "if ((v4 = dmScript::ToVector4(L, index))) { return Point3(v4->getXYZ()); }",
          },
        },
      ] as const,
  ),
  [
    "particlefx.set_constant:param:value",
    {
      adds: "Matrix4",
      upstream: ["vector4"],
      reason: "script_particlefx.cpp:ParticleFX_SetConstant takes a vector4 or a matrix4 value",
      binding: {
        file: "gamesys/src/gamesys/scripts/script_particlefx.cpp",
        cFunction: "ParticleFX_SetConstant",
        contains: "bool is_matrix4_type = dmScript::IsMatrix4(L,4);",
      },
    },
  ],
  [
    "gui.animate:param:property",
    {
      adds: "Hash",
      upstream: ["string", "constant"],
      reason: "gui_script.cpp:LuaAnimate reads the property with CheckHashOrString(L, 2)",
      binding: {
        file: "gui/src/gui_script.cpp",
        cFunction: "LuaAnimate",
        contains: "dmhash_t property_hash = dmScript::CheckHashOrString(L, 2);",
      },
    },
  ],
  [
    "gui.cancel_animations:param:property",
    {
      ts: "keyof gui.NodeProperties | gui.Prop | Hash",
      upstream: ["nil", "string", "constant"],
      retypedUpstream: [["nil", "string", "hash", "gui.PROP"]],
      reason:
        "gui_script.cpp:LuaCancelAnimations reads the property with CheckHashOrString(L, 2) and raises for a name dmGui::HasPropertyHash refuses, so a string must name a node property",
      binding: {
        file: "gui/src/gui_script.cpp",
        cFunction: "LuaCancelAnimations",
        contains: "!dmGui::HasPropertyHash(scene, hnode, property_hash)",
      },
    },
  ],
  ...(
    [
      ["clone_tree", "LuaCloneTree"],
      ["get_tree", "LuaGetTree"],
    ] as const
  ).map(
    ([name, cFunction]) =>
      [
        `gui.${name}:param:node`,
        {
          adds: "undefined",
          upstream: ["node"],
          reason: `gui_script.cpp:${cFunction} pushes its result table before testing argument 1 with lua_isnil, so nil selects the whole scene and an absent argument reaches LuaCheckNodeInternal and raises`,
          binding: {
            file: "gui/src/gui_script.cpp",
            cFunction,
            contains:
              "if (!lua_isnil(L, 1)) { dmGui::HNode hnode; InternalNode* root = LuaCheckNodeInternal(L, 1, &hnode);",
          },
        },
      ] as const,
  ),
  ...(["get_slider_motor", "set_slider_motor"] as const).map(
    (name) =>
      [
        `bullet3d.constraint.${name}:param:motor`,
        {
          adds: '"linear" | "angular"',
          removes: ["string"],
          upstream: ["string"],
          reason:
            "script_bullet3d_constraint.cpp:CheckSliderMotorAxis raises \"motor must be 'linear' or 'angular'\" on any other string",
          binding: {
            file: "gamesys/src/gamesys/scripts/bullet3d/script_bullet3d_constraint.cpp",
            cFunction: "CheckSliderMotorAxis",
            contains: "luaL_error(L, \"motor must be 'linear' or 'angular'.\");",
          },
        },
      ] as const,
  ),
  [
    "sound.get_group_name:param:group",
    {
      removes: ["string"],
      upstream: ["string", "hash"],
      reason: "script_sound.cpp:Sound_GetGroupName reads CheckHash(L, 1), which refuses a string",
      binding: {
        file: "gamesys/src/gamesys/scripts/script_sound.cpp",
        cFunction: "Sound_GetGroupName",
        contains: "dmhash_t group_hash = dmScript::CheckHash(L, 1);",
      },
    },
  ],
  ...(["get_mesh_enabled", "set_mesh_enabled"] as const).map(
    (name) =>
      [
        `model.${name}:param:mesh_id`,
        {
          removes: ["Url"],
          upstream: ["string", "hash", "url"],
          reason:
            "script_model.cpp:LuaModelComp_GetSetMeshEnabled_Internal reads the mesh id with CheckHashOrString(L, 2), which refuses a url",
          binding: {
            file: "gamesys/src/gamesys/scripts/script_model.cpp",
            cFunction: "LuaModelComp_GetSetMeshEnabled_Internal",
            contains: "*out_mesh_id = dmScript::CheckHashOrString(L, 2);",
          },
        },
      ] as const,
  ),
  [
    "resource.create_texture_async:param:path",
    {
      removes: ["Hash"],
      upstream: ["string", "hash"],
      reason:
        "script_resource.cpp:CheckCreateTextureResourceParams reads the path with luaL_checkstring(L, 1), which refuses a hash",
      binding: {
        file: "gamesys/src/gamesys/scripts/script_resource.cpp",
        cFunction: "CheckCreateTextureResourceParams",
        contains: "const char* path = luaL_checkstring(L, 1);",
      },
    },
  ],
  // render.RENDER_TARGET_DEFAULT is not registered, so it reads as nil
  // (NIL_CONSTANTS), and a nil target selects the default one.
  [
    "render.set_render_target:param:render_target",
    {
      adds: "string | Hash | typeof render.RENDER_TARGET_DEFAULT",
      upstream: ["render_target"],
      retypedUpstream: [["render_target", "string", "hash", "nil"]],
      reason:
        "render_script.cpp:RenderScript_SetRenderTarget keeps the default target for nil and reads anything else with CheckRenderTarget, which takes a render target resource by name; 1.13.2 adds the names but still omits the constant",
      binding: {
        file: "render/src/render/render_script.cpp",
        cFunction: "RenderScript_SetRenderTarget",
        contains: "if (!lua_isnil(L, 1)) render_target = CheckRenderTarget(L, 1, i);",
      },
    },
  ],
  ...(
    ["get_render_target_width", "get_render_target_height", "set_render_target_size"] as const
  ).map(
    (name) =>
      [
        `render.${name}:param:render_target`,
        {
          adds: "string | Hash",
          upstream: ["render_target"],
          reason:
            "render_script.cpp:CheckRenderTarget takes a render target resource by string or hash name",
          binding: RENDER_TARGET_NAME_BINDING,
        },
      ] as const,
  ),
  [
    "render.enable_texture:param:handle_or_name",
    {
      adds: 'Opaque<"render_target"> | number',
      upstream: ["texture", "string", "hash"],
      reason:
        "render_script.cpp:RenderScript_EnableTexture reads a number in argument 2 as an asset handle, a render target's or a texture's, which `resource.get_texture_info` returns as a number",
      binding: {
        file: "render/src/render/render_script.cpp",
        cFunction: "RenderScript_EnableTexture",
        contains:
          "if (lua_isnumber(L, 2)) { asset_handle = (dmGraphics::HAssetHandle) lua_tonumber(L, 2);",
      },
    },
  ],
  [
    "render.disable_texture:param:binding",
    {
      adds: "number",
      removes: ['Opaque<"texture">'],
      upstream: ["texture", "string", "hash"],
      reason:
        "render_script.cpp:RenderScript_DisableTexture reads a number as a texture unit with lua_isnumber and anything else with CheckHashOrString; a texture handle is a number, so it is read as a unit",
      binding: {
        file: "render/src/render/render_script.cpp",
        cFunction: "RenderScript_DisableTexture",
        contains:
          "if (lua_isnumber(L, 1)) { unit = lua_tointeger(L, 1); } else { sampler_hash = dmScript::CheckHashOrString(L, 1); }",
      },
    },
  ],
  [
    "render.set_camera:param:camera",
    {
      adds: "string | Hash",
      upstream: ["url", "number", "nil"],
      reason: `render_script.cpp:RenderScript_SetCamera reads the camera with CheckRenderCamera; ${CAMERA_ADDRESS_REASON}`,
      binding: CAMERA_ADDRESS_BINDING,
    },
  ],
  [
    "render.draw:param:predicate",
    {
      adds: 'Opaque<"render_predicate">',
      removes: ["number"],
      upstream: ["number"],
      reason:
        "render_script.cpp:RenderScript_Draw reads the predicate with RenderScriptPredicate_Check, the userdata render.predicate returns; 1.13.2 types the slot `render_predicate`, whose type mapping is that brand",
      binding: {
        file: "render/src/render/render_script.cpp",
        cFunction: "RenderScript_Draw",
        contains: "HPredicate* tmp = RenderScriptPredicate_Check(L, 1);",
      },
    },
  ],
  ...(
    [
      ["enable_state", "RenderScript_EnableState"],
      ["disable_state", "RenderScript_DisableState"],
    ] as const
  ).map(
    ([name, cFunction]) =>
      [
        `render.${name}:param:state`,
        {
          adds: "Exclude<graphics.State, typeof graphics.STATE_ALPHA_TEST_SUPPORTED | typeof graphics.STATE_SCISSOR_TEST>",
          removes: ["graphics.State"],
          upstream: ["graphics.STATE"],
          reason: `render_script.cpp:${cFunction} raises "Invalid state" on any state but the six it lists, so graphics.STATE_SCISSOR_TEST and graphics.STATE_ALPHA_TEST_SUPPORTED are rejected`,
          binding: {
            file: "render/src/render/render_script.cpp",
            cFunction,
            contains: RENDER_STATE_CHECK,
          },
        },
      ] as const,
  ),
  ...(
    [
      "source_factor_color",
      "destination_factor_color",
      "source_factor_alpha",
      "destination_factor_alpha",
    ] as const
  ).map(
    (slot) =>
      [
        `render.set_blend_func_separate:param:${slot}`,
        {
          adds: "graphics.BlendFactor",
          removes: ["number"],
          upstream: ["number"],
          reason:
            'render_script.cpp:RenderScript_SetBlendFuncSeparate raises "Invalid blend factor" on any value CheckBlendFactor does not list',
          binding: {
            file: "render/src/render/render_script.cpp",
            cFunction: "RenderScript_SetBlendFuncSeparate",
            contains: "if (!CheckBlendFactor(factors[f]))",
          },
        },
      ] as const,
  ),
  [
    "go.delete:param:id",
    {
      adds: "boolean",
      upstream: ["string", "hash", "url", "table"],
      retypedUpstream: [["string", "hash", "url", "(string|hash|url)[]"]],
      reason:
        "gameobject_script.cpp:Script_Delete reads a boolean argument 1 as the recursive flag for the script's own game object, as in the example `go.delete(true)`; 1.13.2 types the id list but still omits `boolean`",
      binding: {
        file: "gameobject/src/gameobject/gameobject_script.cpp",
        cFunction: "Script_Delete",
        contains: "recursive = lua_toboolean(L, 1); lua_pop(L, 1);",
      },
    },
  ],
  [
    "buffer.get_bytes:param:stream_name",
    {
      adds: "string",
      upstream: ["hash"],
      reason:
        'script_buffer.cpp:GetBytes never reads argument 2, so the stream name the sys.load_buffer example passes as a string, `buffer.get_bytes(my_buffer, "data")`, is accepted',
      binding: {
        file: "gamesys/src/gamesys/scripts/script_buffer.cpp",
        cFunction: "GetBytes",
        contains: "dmScript::CheckBufferUnpack(L, 1);",
        lacks: "L, 2",
      },
    },
  ],
  [
    "gui.set_rotation:param:rotation",
    {
      adds: "Vector3",
      upstream: ["quaternion", "vector4"],
      reason:
        "gui_script.cpp:LuaSetRotation reads a vector3 as euler angles, as in the gui.set example `gui.set_rotation(node, vmath.vector3(0,0,45))`",
      binding: {
        file: "gui/src/gui_script.cpp",
        cFunction: "LuaSetRotation",
        contains: "if ((v3 = dmScript::ToVector3(L, 2)))",
      },
    },
  ],
  ...(
    [
      ["save", "Sys_Save", "luaL_checktype(L, 2, LUA_TTABLE);"],
      ["serialize", "Sys_Serialize", "luaL_checktype(L, 1, LUA_TTABLE);"],
    ] as const
  ).map(
    ([name, cFunction, contains]) =>
      [
        `sys.${name}:param:table`,
        {
          adds: "readonly unknown[]",
          upstream: ["table"],
          retypedUpstream: [["table<any, any>"]],
          reason: `script_sys.cpp:${cFunction} takes any table with luaL_checktype, an array such as the example's \`table.insert\` builds included; 1.13.2's \`table<any, any>\` emits a \`LuaTable\`, which refuses an array`,
          binding: { file: "script/src/script_sys.cpp", cFunction, contains },
        },
      ] as const,
  ),
  [
    "window.set_dim_mode:param:mode",
    {
      removes: ["window.Dimming"],
      adds: "Exclude<window.Dimming, typeof window.DIMMING_UNKNOWN>",
      upstream: ["window.DIMMING"],
      reason:
        'script_window.cpp:SetDimMode raises "The dim mode specified is not supported." for anything but DIMMING_ON and DIMMING_OFF',
      binding: {
        file: "gamesys/src/gamesys/scripts/script_window.cpp",
        cFunction: "SetDimMode",
        contains: 'return luaL_error(L, "The dim mode specified is not supported.");',
      },
    },
  ],
  ...(
    [
      ["texture", "GetTextureInfo", "texture_handle"],
      ["render_target", "GetRenderTargetInfo", "rt_handle"],
    ] as const
  ).map(([handle, cFunction, local]): [string, ParamTypeCorrection] => [
    `resource.get_${handle}_info:param:path`,
    {
      adds: "number",
      upstream: ["hash", "string", handle],
      reason: `script_resource.cpp:${cFunction} reads any number in slot 1 as the handle, which \`info.handle\` returns and older targets declared as \`number\``,
      binding: {
        file: "gamesys/src/gamesys/scripts/script_resource.cpp",
        cFunction,
        contains: `if (lua_isnumber(L, 1)) { ${local} = lua_tonumber(L, 1);`,
      },
    },
  ]),
  [
    "tilemap.set_tile:param:transform_bitmask",
    {
      adds: "number",
      upstream: ["tilemap.TRANSFORM"],
      reason:
        "script_tilemap.cpp:TileMap_SetTile reads the transform as an integer bitmask up to MAX_TRANSFORM_FLAG, so a sum such as the example's tilemap.H_FLIP + tilemap.V_FLIP + tilemap.ROTATE_90 is accepted",
      binding: {
        file: "gamesys/src/gamesys/scripts/script_tilemap.cpp",
        cFunction: "TileMap_SetTile",
        contains:
          "bitmask = dmMath::Abs(luaL_checkinteger(L, 6)); if (bitmask > MAX_TRANSFORM_FLAG)",
      },
    },
  ],
  ...(["a", "b"] as const).map((side): [string, ParamTypeCorrection] => [
    `b2d.joint.set_local_frame_${side}:param:frame`,
    {
      ts: LOCAL_FRAME_TS,
      upstream: ["b2d.transform"],
      reason: `${LOCAL_FRAME_REASON}, which Joint_SetLocalFrame${side.toUpperCase()} passes`,
      binding: LOCAL_FRAME_READER,
    },
  ]),
  ...(
    [
      ["gui.set_curve", "gui/src/gui_script.cpp", "LuaSetCurve"],
      ["label.set_curve", "gamesys/src/gamesys/scripts/script_label.cpp", "SetCurve"],
    ] as const
  ).map(([name, file, cFunction]): [string, ParamTypeCorrection] => [
    `${name}:param:knots`,
    {
      ts: TEXT_CURVE_KNOTS_TS,
      upstream: TEXT_CURVE_KNOTS_UPSTREAM,
      reason: `${file.slice(file.lastIndexOf("/") + 1)}:${cFunction} reads the knots with dmScript::CheckTextCurve, which at 1.14.2 (text_curve.cpp, not vendored) raises on fewer than two knots, on a table vector without three numbers (ReadVector) and on \`up\` past the first knot`,
      binding: {
        file,
        cFunction,
        contains: "HFontTextCurve curve = dmScript::CheckTextCurve(L, 2, 3);",
      },
    },
  ]),
]);

// A property whose upstream `<span class="type">` states a type the engine does
// not use. Unlike every other override here, which fills a gap upstream left
// empty, these contradict a token upstream explicitly declares — so each entry
// records that token and `property-correction-provenance.test.ts` pins it
// against every vendored ref-doc. The day upstream corrects a span the suite
// reds and the entry is deleted rather than silently overriding a value that
// had since become right.
//
// Demonstrated errors only. A property whose declared type is merely imprecise
// — every `resource.*` path hash, say — is not a correction candidate. An entry
// carries one of `CorrectionPins`.
export interface PropertyTypeCorrection extends CorrectionPins {
  readonly ts: string;
  readonly upstream: string;
  // A later release's span for the same defect; see `correction-pins.ts`.
  readonly retypedUpstream?: readonly string[];
  readonly reason: string;
}

// Keyed `<namespace>.<property>`, so a same-named property in another catalog
// is untouched.
export const PROPERTY_TYPE_CORRECTIONS: ReadonlyMap<string, PropertyTypeCorrection> = new Map([
  [
    "sprite.frame_count",
    {
      ts: "number",
      upstream: "hash",
      reason:
        "a count of animation frames, which the prose confirms; `hash` is a copy-paste of the sibling animation-id spans",
      refDoc: { contains: "The frame count of the currently playing animation." },
    },
  ],
  [
    "go.scale",
    {
      ts: "number | Vector3",
      upstream: "number",
      reason:
        "the engine reads a vector3 back from `go.get`, and `go.set` also takes a number, which it applies as a uniform scale",
      engine: [
        {
          file: "gameobject/src/gameobject/gameobject.cpp",
          contains:
            "out_value.m_ValuePtr = scale; out_value.m_ElementIds[0] = PROP_SCALE_X; out_value.m_ElementIds[1] = PROP_SCALE_Y; out_value.m_ElementIds[2] = PROP_SCALE_Z;",
        },
        {
          file: "gameobject/src/gameobject/gameobject.cpp",
          contains:
            "else if (property_id == PROP_SCALE) { if (value.m_Type == PROPERTY_TYPE_NUMBER) { scale[0] = (float)value.m_Number; scale[1] = scale[0]; scale[2] = scale[0];",
        },
      ],
    },
  ],
  [
    "label.scale",
    {
      ts: "Vector3",
      upstream: "number | vector3",
      reason:
        'the engine reads a vector3 back from `go.get`, and `go.set` raises "must be a vmath.vector3" when given a number',
      engine: [
        {
          file: "gamesys/src/gamesys/components/comp_label.cpp",
          contains: "DM_GAMESYS_PROP_VECTOR3(LABEL_PROP_SCALE, scale, false);",
        },
      ],
    },
  ],
  [
    "camera.projection",
    {
      ts: "Matrix4",
      upstream: "float",
      reason:
        "the prose in the same element says matrix4; every camera property carries the same blanket `float` span",
      refDoc: {
        contains:
          "The calculated projection matrix of the camera. The type of the property is matrix4.",
      },
    },
  ],
  [
    "camera.view",
    {
      ts: "Matrix4",
      upstream: "float",
      reason:
        "the prose in the same element says matrix4; every camera property carries the same blanket `float` span",
      refDoc: {
        contains: "The calculated view matrix of the camera. The type of the property is matrix4.",
      },
    },
  ],
]);

// A property upstream names with a placeholder standing for a numbered family of
// keys, so its literal name is not a key the engine accepts. The emitted members
// are one literal key per number in `first..last`, each typed like the
// placeholder. `evidence` is the brief phrase that defines the range;
// `property-correction-provenance.test.ts` reds when a vendored ref-doc stops
// saying it, or when the phrase stops stating `first-last`. Curated rather than
// matched on a trailing `N`, so each new upstream placeholder is a deliberate
// addition.
//
// `engine.last` replaces `last` on a target whose vendored engine source shows
// every one of `engine.pins` (the `EmitOptions.bindingEvidence` keys); every
// other surface, including one generated from a ref-doc alone, keeps the range
// `evidence` states.
export interface PropertyKeyRange {
  readonly prefix: string;
  readonly first: number;
  readonly last: number;
  readonly evidence: string;
  readonly engine?: { readonly last: number; readonly pins: readonly EngineSourcePin[] };
}

const MODEL_TEXTURE_LOOP =
  "for (uint32_t i = 0; i < dmRender::RenderObject::MAX_TEXTURE_COUNT; ++i) { if (params.m_PropertyId == PROP_TEXTURE[i])";

// Keyed `<namespace>.<property>`, mirroring PROPERTY_TYPE_CORRECTIONS; a key
// with an `engine` field is also an `EmitOptions.bindingEvidence` key.
export const PROPERTY_KEY_RANGES: ReadonlyMap<string, PropertyKeyRange> = new Map([
  [
    "model.textureN",
    {
      prefix: "texture",
      first: 0,
      last: 7,
      evidence: "textureN where N is 0-7",
      engine: {
        last: 15,
        pins: [
          {
            file: "render/src/dmsdk/render/render.h",
            contains: "static const uint32_t MAX_TEXTURE_COUNT = 16;",
          },
          {
            file: "gamesys/src/gamesys/gamesys.cpp",
            contains: `const dmhash_t PROP_TEXTURE[dmRender::RenderObject::MAX_TEXTURE_COUNT] = { ${Array.from(
              { length: 16 },
              (_, unit) => `dmHashString64("texture${unit}"),`,
            ).join(" ")} };`,
          },
          {
            file: "gamesys/src/gamesys/components/comp_model.cpp",
            cFunction: "CompModelGetProperty",
            contains: MODEL_TEXTURE_LOOP,
          },
          {
            file: "gamesys/src/gamesys/components/comp_model.cpp",
            cFunction: "CompModelSetProperty",
            contains: MODEL_TEXTURE_LOOP,
          },
        ],
      },
    },
  ],
]);

// A parameter the ref-doc metadata marks required while the same element's prose
// or examples show it being omitted. `is_optional` is the only optionality
// signal the emitter has, and upstream leaves it `False` on slots its own
// examples skip — so the emitted declaration rejects the call the docs teach.
//
// Keyed `<element>:param:<slot>`, the shape `tableSlotKey` builds, so a
// same-named slot on another element is untouched. The value is the evidence for
// that one entry: the example call that omits it, the doc phrase that names it
// optional, or the engine binding that reads it as omissible
// (`<file>:<cFunction>`). Both emitted shapes follow from one predicate — a
// trailing slot becomes `slot?:`, an interior one `slot: T | undefined`.
//
// Demonstrated omissions only. `resource.set_texture`'s buffer and
// `sys.load_buffer_async`'s status_callback read as optional but every upstream
// example passes them, so neither is a correction candidate.
export const OPTIONAL_SLOT_CORRECTIONS: ReadonlyMap<string, string> = new Map([
  [
    "resource.create_texture:param:buffer",
    'example `resource.create_texture("/my_custom_texture.texturec", tparams)`; "optional buffer of precreated pixel data"',
  ],
  ["resource.create_texture_async:param:buffer", '"optional buffer of precreated pixel data"'],
  [
    "gui.new_texture:param:flip",
    'example `gui.new_texture("orange_tx", w, h, "rgb", string.rep(orange, w * h))`',
  ],
  [
    "gui.set_texture_data:param:flip",
    'example `gui.set_texture_data("dynamic_tx", w, h, "rgb", string.rep(orange, w * h))`',
  ],
  [
    "b2d.fixture.set_shape:param:update_mass",
    '2 of 3 examples omit it; "The body mass is not updated unless update_mass is true"',
  ],
  [
    "b2d.shape.set_shape:param:update_mass",
    '1 of 3 examples omits it; "The body mass is not updated unless update_mass is true"',
  ],
  [
    "b2d.shape.ray_cast:param:max_fraction",
    '"optional maximum translation fraction, defaults to 1"',
  ],
  ["iap.buy:param:options", '"optional parameters as properties"'],
  [
    "go.world_to_local_position:param:url",
    "gameobject_script.cpp:Script_WorldToLocalPosition resolves argument 2 with ResolveInstance, which takes the calling instance when it is absent",
  ],
  [
    "go.world_to_local_transform:param:url",
    "gameobject_script.cpp:Script_WorldToLocalTransfrom resolves argument 2 with ResolveInstance, which takes the calling instance when it is absent",
  ],
  [
    "b2d.fixture.set_density:param:update_mass",
    "script_box2d_fixture_v2.cpp:Fixture_SetDensity reads argument 4 only when lua_gettop(L) >= 4",
  ],
  [
    "render.set_render_target:param:render_target",
    "render_script.cpp:RenderScript_SetRenderTarget sets the default target when lua_gettop(L) == 0",
  ],
  [
    "buffer.get_bytes:param:stream_name",
    "script_buffer.cpp:GetBytes reads only argument 1 with CheckBufferUnpack and returns every byte of the buffer",
  ],
  ["socket.newtry:param:finalizer", "socket.protect's example `local try = socket.newtry()`"],
  ...(
    [
      ["get_motor_force", "Joint_GetMotorForce"],
      ["get_motor_torque", "Joint_GetMotorTorque"],
      ["get_reaction_force", "Joint_GetReactionForce"],
      ["get_reaction_torque", "Joint_GetReactionTorque"],
    ] as const
  ).map(
    ([name, cFunction]) =>
      [
        `b2d.joint.${name}:param:inv_dt`,
        `script_box2d_joint_v2.cpp:${cFunction} reads argument 2 with luaL_optnumber(L, 2, 1.0)`,
      ] as readonly [string, string],
  ),
  ...(
    [
      "create_distance",
      "create_mouse",
      "create_prismatic",
      "create_revolute",
      "create_weld",
      "create_wheel",
      "create_friction",
      "create_rope",
      "create_pulley",
      "create_gear",
      "create_motor",
      "create_filter",
    ] as const
  ).map(
    (name) =>
      [`b2d.joint.${name}:param:definition`, '"optional definition"'] as readonly [string, string],
  ),
]);

// A parameter the ref-doc marks omissible — `[name]` or a `nil` type — that the
// engine binding refuses to go without, so the emitted declaration accepts a call
// that raises. It applies only where a ref-doc marks the slot, so it follows each
// target's own markup, and it overrides OPTIONAL_SLOT_CORRECTIONS: the slot is
// never emitted with `?`. `nil` records whether the binding still takes an
// explicit nil there — `lua_isnil` answers false past the stack top, so such a
// slot must be passed yet may be nil — which emits `slot: T | undefined`.
//
// Keyed `<element>:param:<slot>` like OPTIONAL_SLOT_CORRECTIONS. `evidence` is the
// C++ binding, `<file>:<cFunction>`, and what it does with the slot;
// `required-correction-provenance.test.ts` deletes an entry once no retained
// target marks the slot omissible. An extension slot that a SCRIPT_API_CORRECTIONS
// entry types with `nil` and without `is_optional` takes the same path with
// `nil: true`, through SCRIPT_API_NIL_REQUIRED_SLOTS rather than an entry here.
export interface RequiredSlotCorrection {
  readonly nil: boolean;
  readonly evidence: string;
}

const COMPONENT_URL_EVIDENCE =
  "resolves the url through GetComponentFromLua, which refuses the calling script's own url";

export const REQUIRED_SLOT_CORRECTIONS: ReadonlyMap<string, RequiredSlotCorrection> = new Map<
  string,
  RequiredSlotCorrection
>([
  [
    "resource.create_texture_async:param:callback",
    {
      nil: false,
      evidence:
        "script_resource.cpp:CreateTextureAsync hands argument 4 to dmScript::CreateCallback, which raises through luaL_checktype(L, 4, LUA_TFUNCTION)",
    },
  ],
  ...(["factory", "collectionfactory"] as const).flatMap((namespace) => {
    const file = namespace === "factory" ? "script_factory.cpp" : "script_collection_factory.cpp";
    const prefix = namespace === "factory" ? "FactoryComp" : "CollectionFactoryComp";
    return [
      ...(
        [
          ["get_status", "GetStatus"],
          ["unload", "Unload"],
          ["set_prototype", "SetPrototype"],
          ["load", "Load"],
        ] as const
      ).map(
        ([name, cFunction]) =>
          [
            `${namespace}.${name}:param:url`,
            { nil: false, evidence: `${file}:${prefix}_${cFunction} ${COMPONENT_URL_EVIDENCE}` },
          ] as const,
      ),
      [
        `${namespace}.load:param:complete_function`,
        {
          nil: false,
          evidence: `${file}:${prefix}_Load raises unless argument 2 is a function`,
        },
      ] as const,
      [
        `${namespace}.set_prototype:param:prototype`,
        {
          nil: true,
          evidence: `${file}:${prefix}_SetPrototype reads luaL_checkstring(L, 2) unless lua_isnil(L, 2)`,
        },
      ] as const,
    ];
  }),
  [
    "collectionproxy.set_collection:param:url",
    {
      nil: false,
      evidence: `script_collectionproxy.cpp:CollectionProxy_SetCollection ${COMPONENT_URL_EVIDENCE}`,
    },
  ],
  [
    "collectionproxy.set_collection:param:prototype",
    {
      nil: true,
      evidence:
        "script_collectionproxy.cpp:CollectionProxy_SetCollection reads luaL_checkstring(L, 2) unless lua_isnil(L, 2)",
    },
  ],
  [
    "sound.set_gain:param:gain",
    { nil: false, evidence: "script_sound.cpp:Sound_SetGain reads luaL_checknumber(L, 2)" },
  ],
  [
    "sound.set_pan:param:pan",
    { nil: false, evidence: "script_sound.cpp:Sound_SetPan reads luaL_checknumber(L, 2)" },
  ],
  [
    "resource.create_buffer:param:table",
    {
      nil: false,
      evidence: "script_resource.cpp:CreateBuffer checks luaL_checktype(L, 2, LUA_TTABLE)",
    },
  ],
  [
    "resource.create_sound_data:param:options",
    {
      nil: false,
      evidence: "script_resource.cpp:CreateSoundData checks luaL_checktype(L, 2, LUA_TTABLE)",
    },
  ],
  ...(["move_above", "move_below"] as const).map(
    (name) =>
      [
        `gui.${name}:param:reference`,
        {
          nil: true,
          evidence: `gui_script.cpp:Lua${name === "move_above" ? "MoveAbove" : "MoveBelow"} reads a node from argument 2 unless lua_isnil(L, 2)`,
        },
      ] as const,
  ),
  [
    "gui.set_parent:param:parent",
    {
      nil: true,
      evidence: "gui_script.cpp:LuaSetParent reads a node from argument 2 unless lua_isnil(L, 2)",
    },
  ],
  [
    "window.set_listener:param:callback",
    {
      nil: true,
      evidence: "script_window.cpp:SetListener checks luaL_checkany(L, 1); nil clears the listener",
    },
  ],
  [
    "html5.set_interaction_listener:param:callback",
    {
      nil: true,
      evidence:
        "script_html5_js.cpp:Html5_SetInteractionListener checks luaL_checkany(L, 1); nil clears the listener",
    },
  ],
]);

function requiredSlotCorrection(
  p: ApiParameter,
  elementName: string,
): { readonly nil: boolean } | undefined {
  if (!isMarkedOptional(p)) return undefined;
  const key = tableSlotKey(elementName, "param", p.name);
  return (
    REQUIRED_SLOT_CORRECTIONS.get(key) ??
    (SCRIPT_API_NIL_REQUIRED_SLOTS.has(key) ? { nil: true } : undefined)
  );
}

// A first slot upstream documents as standing in for a second argument list:
// every `b2d.shape` function and `b2d.chain.from_shape` take a shape handle "or
// pass `body, shape_index`". The element keeps its declared signature and gains
// an overload with `parameters` in that slot's place. Keyed
// `<namespace>:param:<slot>`, so only a curated entry adds an overload: a
// reworded doc cannot add or drop one, and the same prose in another namespace
// adds nothing.
//
// `evidence` is the upstream slot-doc fragment that names the alternative. The
// emitter throws once a curated slot stops carrying it, so upstream dropping the
// alternative reds here rather than shipping an overload nothing documents.
export interface FirstSlotAlternative {
  readonly parameters: readonly ApiParameter[];
  readonly evidence: string;
}

const BODY_SHAPE_INDEX_ALTERNATIVE: FirstSlotAlternative = {
  parameters: [
    {
      name: "body",
      doc: "The body that owns the shape.",
      types: ["b2Body"],
      isOptional: false,
    },
    {
      name: "shape_index",
      doc: "The shape's position on that body, in the order <code>b2d.body.get_shapes</code> lists them.",
      types: ["number"],
      isOptional: false,
    },
  ],
  evidence: "or pass <code>body, shape_index</code>",
};

export const FIRST_SLOT_ALTERNATIVES: ReadonlyMap<string, FirstSlotAlternative> = new Map([
  ["b2d.shape:param:shape_id", BODY_SHAPE_INDEX_ALTERNATIVE],
  ["b2d.chain:param:shape_id", BODY_SHAPE_INDEX_ALTERNATIVE],
]);

// The alternative signature FIRST_SLOT_ALTERNATIVES gives `fn`, or null when
// its first slot is not curated. Shared with the fidelity audit so the arity it
// measures is the arity the emitter declares.
export function firstSlotAlternativeOf(fn: ApiFunction, namespace: string): ApiFunction | null {
  const [first, ...rest] = fn.parameters;
  if (first === undefined) return null;
  const key = `${namespace}:param:${first.name}`;
  const alternative = FIRST_SLOT_ALTERNATIVES.get(key);
  if (alternative === undefined) return null;
  if (!first.doc.includes(alternative.evidence)) {
    throw new Error(
      `first-slot alternative ${key}: ${fn.name} no longer documents "${alternative.evidence}"`,
    );
  }
  return { ...fn, parameters: [...alternative.parameters, ...rest] };
}

function firstSlotAlternative(
  prepared: PreparedFunction,
  namespace: string,
): PreparedFunction | null {
  const original = firstSlotAlternativeOf(prepared.original, namespace);
  return original === null ? null : { ...prepared, original };
}

// The calls a function splits into at its optional nil-raising slots
// (`EmitOptions.nilRaisingSlots`): one ending before each such slot, then one
// taking them all, every such slot before an arm's end declared required. A
// required slot, or one a rest parameter folds in, splits nothing.
function nilRaisingArms(
  prepared: PreparedFunction,
  nilRaisingSlots: ReadonlyMap<string, readonly number[]>,
): PreparedFunction[] {
  const { name, parameters } = prepared.original;
  const firstVararg = parameters.findIndex(isVarargParameter);
  const positional = firstVararg === -1 ? parameters.length : firstVararg;
  const split = [...new Set(nilRaisingSlots.get(name) ?? [])]
    .map((slot) => slot - 1)
    .filter((index) => {
      const p = parameters[index];
      return index < positional && p !== undefined && isDocOptional(p, name);
    })
    .sort((a, b) => a - b);
  if (split.length === 0) return [prepared];
  const shorter = split.map((end, k) => ({
    ...prepared,
    original: { ...prepared.original, parameters: parameters.slice(0, end) },
    required: new Set(split.slice(0, k)),
  }));
  return [...shorter, { ...prepared, required: new Set(split) }];
}

// Table fields a binding reads as required only when `argument` is non-nil,
// keyed by FQN. A curated function splits into a call whose `table` slot requires
// `fields`, with `argument` as declared, then a call whose `argument` is nil, so
// a possibly-nil argument must carry them.
export interface PresenceRequiredFields {
  readonly argument: string;
  readonly table: string;
  readonly fields: readonly string[];
  readonly reason: string;
}

const FRAME_B_FIELDS = ["frame_b_position", "frame_b_rotation"] as const;

export const PRESENCE_REQUIRED_FIELDS: ReadonlyMap<string, PresenceRequiredFields> = new Map<
  string,
  PresenceRequiredFields
>([
  [
    "bullet3d.constraint.create_point_to_point",
    {
      argument: "body_b",
      table: "params",
      fields: ["pivot_b"],
      reason:
        "script_bullet3d_constraint.cpp:Constraint_CreatePointToPoint reads pivot_b as required when input.m_BodyB != 0",
    },
  ],
  ...(
    [
      ["create_hinge", "Constraint_CreateHinge"],
      ["create_cone_twist", "Constraint_CreateConeTwist"],
      ["create_generic_6dof", "Constraint_CreateGeneric6Dof"],
      ["create_slider", "Constraint_CreateSlider"],
    ] as const
  ).map(
    ([name, cFunction]) =>
      [
        `bullet3d.constraint.${name}`,
        {
          argument: "body_b",
          table: "params",
          fields: FRAME_B_FIELDS,
          reason: `script_bullet3d_constraint.cpp:${cFunction} reads frame B as required under if (input.m_BodyB)`,
        },
      ] as const,
  ),
]);

// The calls PRESENCE_REQUIRED_FIELDS splits `prepared` into: the declared one
// with its fields required, then the one whose argument is nil.
function presenceArms(
  prepared: PreparedFunction,
  structs: readonly ApiStruct[],
): PreparedFunction[] {
  const { name, parameters } = prepared.original;
  const entry = PRESENCE_REQUIRED_FIELDS.get(name);
  if (entry === undefined) return [prepared];
  const argument = parameters.findIndex((p) => p.name === entry.argument);
  const table = parameters.findIndex((p) => p.name === entry.table);
  const struct = structs.find((s) => parameters[table]?.types.includes(s.name));
  if (argument === -1 || struct === undefined) {
    throw new Error(
      `presence-required fields ${name}: no ${entry.argument} parameter or ${entry.table} table`,
    );
  }
  const missing = entry.fields.filter((field) => !struct.members.some((m) => m.name === field));
  if (missing.length > 0) {
    throw new Error(`presence-required fields ${name}: ${struct.name} lacks ${missing.join(", ")}`);
  }
  const picked = entry.fields.map((field) => `"${field}"`).join(" | ");
  const requireFields = (type: string): string => {
    const operand = /^[\w$.]+$/.test(type) ? type : `(${type})`;
    return `${operand} & Required<Pick<${operand}, ${picked}>>`;
  };
  const strict: PreparedFunction = { ...prepared, retype: new Map([[table, requireFields]]) };
  // Declared required, the nil argument emits as `undefined` alone rather than
  // gaining the `| undefined` of an interior optional slot.
  const absent: PreparedFunction = {
    ...prepared,
    required: new Set([...(prepared.required ?? []), argument]),
    retype: new Map([[argument, () => "undefined"]]),
  };
  return [strict, absent];
}

// A rule an engine binding enforces on one parameter that no ref-doc token
// states, keyed `<fqn>:param:<name>`. Each rewrites the slot's mapped type, so
// one entry holds on every target whatever token spelling produced that type.
// An entry carries one of `CorrectionPins`.
export type EngineSlotRule = CorrectionPins &
  // `E[]` becomes `[E, ...E[]]`: the binding raises on an empty list.
  (
    | { readonly kind: "non-empty"; readonly reason: string }
    // The constants the binding raises on leave the slot's type.
    | { readonly kind: "excludes"; readonly constants: readonly string[]; readonly reason: string }
    // With `flag` true the table must carry `fields`, which the binding then reads
    // without a default.
    | {
        readonly kind: "flag-requires";
        readonly flag: string;
        readonly fields: readonly string[];
        readonly reason: string;
      }
    // In each call that requires `slot`, this slot is required too and its
    // top-level union loses `drops`.
    | {
        readonly kind: "alongside";
        readonly slot: string;
        readonly drops: readonly string[];
        readonly reason: string;
      }
    // In each call whose `table` carries a non-nil `field`, this slot's top-level
    // union loses `drops`; the call beside it types `field` as absent.
    | {
        readonly kind: "field-narrows";
        readonly table: string;
        readonly field: string;
        readonly drops: readonly string[];
        readonly reason: string;
      }
  );

const SCRIPT_BUFFER = "gamesys/src/gamesys/scripts/script_buffer.cpp";

// The `model.cancel` slot rule and the `layer` member override share this pin,
// so the call that drops the hash and the table that admits a nil layer apply
// on the same targets.
const MODEL_CANCEL_LAYER_BINDING: BindingPin = {
  file: "gamesys/src/gamesys/scripts/script_model.cpp",
  cFunction: "LuaModelComp_Cancel",
  contains:
    'lua_getfield(L, 2, "layer"); if (!lua_isnil(L, -1)) { dmRig::HAnimationLayer layer = CheckAnimationLayer(L, -1); ModelWorld* world; ModelComponent* component; dmScript::GetComponentFromLua(L, 1, MODEL_EXT',
};

export const ENGINE_SLOT_RULES: ReadonlyMap<string, EngineSlotRule> = new Map<
  string,
  EngineSlotRule
>([
  [
    "buffer.create:param:declaration",
    {
      kind: "non-empty",
      reason:
        'script_buffer.cpp:Create raises "You must specify at least one stream declaration" when the list holds fewer than one entry',
      binding: {
        file: SCRIPT_BUFFER,
        cFunction: "Create",
        contains:
          'int num_decl = lua_objlen(L, 2); if( num_decl < 1 ) { return luaL_error(L, "buffer.create: You must specify at least one stream declaration"); }',
      },
    },
  ],
  [
    "buffer.set_metadata:param:values",
    {
      kind: "non-empty",
      reason:
        'script_buffer.cpp:SetMetadata raises "invalid metadata" when lua_objlen of values is 0',
      binding: {
        file: SCRIPT_BUFFER,
        cFunction: "SetMetadata",
        contains: '} else { return DM_LUA_ERROR("invalid metadata"); } return 0;',
      },
    },
  ],
  [
    "buffer.set_metadata:param:value_type",
    {
      kind: "excludes",
      constants: ["buffer.VALUE_TYPE_INT64", "buffer.VALUE_TYPE_UINT64"],
      reason:
        'script_buffer.cpp:SetMetadata raises "64 bit integer metadata are not supported." on VALUE_TYPE_UINT64 and VALUE_TYPE_INT64',
      binding: {
        file: SCRIPT_BUFFER,
        cFunction: "SetMetadata",
        contains:
          'if (valueType == dmBuffer::VALUE_TYPE_UINT64 || valueType == dmBuffer::VALUE_TYPE_INT64) { return DM_LUA_ERROR("64 bit integer metadata are not supported."); }',
      },
    },
  ],
  [
    "resource.create_sound_data:param:options",
    {
      kind: "flag-requires",
      flag: "partial",
      fields: ["filesize"],
      reason:
        "script_resource.cpp:CreateSoundData reads filesize with the no-default CheckFieldValue<int> when partial is true, and CheckValue<int> raises on a non-number",
      binding: {
        file: "gamesys/src/gamesys/scripts/script_resource.cpp",
        cFunction: "CreateSoundData",
        contains:
          'bool partial = CheckFieldValue<bool>(L, -1, "partial", false); if (partial) { file_size = CheckFieldValue<int>(L, -1, "filesize");',
      },
    },
  ],
  [
    "go.delete:param:id",
    {
      kind: "alongside",
      slot: "recursive",
      drops: ["boolean"],
      reason:
        "gameobject_script.cpp:Script_Delete raises on a boolean id with a second argument, and on a nil id once recursive is popped",
      binding: {
        file: "gameobject/src/gameobject/gameobject_script.cpp",
        cFunction: "Script_Delete",
        contains:
          'if(lua_isboolean(L, 1)) { if(args > 1) { return luaL_error(L, "go.delete expected one argument when argument #1 is boolean type"); }',
      },
    },
  ],
  [
    "model.cancel:param:url",
    {
      kind: "field-narrows",
      table: "options",
      field: "layer",
      drops: ["Hash"],
      reason:
        "script_model.cpp:LuaModelComp_Cancel posts the cancel-all message to whatever the address resolves to, but with a non-nil layer looks the model component up through ResolveURL, which gives a hash an empty fragment, so no hash names it",
      binding: MODEL_CANCEL_LAYER_BINDING,
    },
  ],
]);

// `prepared` with `rewrite` applied after any rewrite it already makes at `index`.
function withRetype(
  prepared: PreparedFunction,
  index: number,
  rewrite: (type: string) => string,
): PreparedFunction {
  const retype = new Map(prepared.retype);
  const prior = retype.get(index);
  retype.set(index, prior === undefined ? rewrite : (type) => rewrite(prior(type)));
  return { ...prepared, retype };
}

// `E[]` as `[E, ...E[]]`; the element keeps its own parentheses.
function nonEmptyList(type: string, key: string): string {
  const element = type.endsWith("[]") ? type.slice(0, -2) : "";
  const single =
    splitTopLevel(type, "|").length === 1 &&
    splitTopLevel(type, "&").length === 1 &&
    !isFunctionTypeText(type);
  if (element === "" || !single) {
    throw new Error(`engine slot rule ${key}: ${type} is not one array`);
  }
  return `[${element}, ...${element}[]]`;
}

function withoutMembers(type: string, drops: readonly string[], key: string): string {
  const members = splitTopLevel(type, "|").map((member) => member.trim());
  const missing = drops.filter((drop) => !members.includes(drop));
  if (missing.length > 0) {
    throw new Error(`engine slot rule ${key}: ${type} has no ${missing.join(", ")} to drop`);
  }
  return members.filter((member) => !drops.includes(member)).join(" | ");
}

// The field names a table slot declares: its STRUCT's members, else the fields
// parsed from its own doc.
function slotFieldNames(parameter: ApiParameter, structs: readonly ApiStruct[]): string[] {
  const struct = structs.find((s) => parameter.types.includes(s.name));
  if (struct !== undefined) return struct.members.map((member) => member.name);
  const fields = parameter.fields ?? parseTableFields(parameter.doc) ?? [];
  return fields.map((field) => field.name);
}

function engineSlotRuleArms(
  prepared: PreparedFunction,
  arms: readonly PreparedFunction[],
  key: string,
  rule: EngineSlotRule,
  index: number,
  structs: readonly ApiStruct[],
  bindingsRead: boolean,
): PreparedFunction[] {
  const { name, parameters } = prepared.original;
  const takes = (arm: PreparedFunction): boolean => index < arm.original.parameters.length;
  const rewriteEach = (rewrite: (type: string) => string): PreparedFunction[] =>
    arms.map((arm) => (takes(arm) ? withRetype(arm, index, rewrite) : arm));
  switch (rule.kind) {
    case "non-empty":
      return rewriteEach((type) => nonEmptyList(type, key));
    case "excludes": {
      const excluded = rule.constants.map((constant) => `typeof ${constant}`).join(" | ");
      return rewriteEach((type) => `Exclude<${type}, ${excluded}>`);
    }
    case "flag-requires": {
      const declared = slotFieldNames(parameters[index] as ApiParameter, structs);
      const missing = [rule.flag, ...rule.fields].filter((field) => !declared.includes(field));
      if (missing.length > 0) {
        throw new Error(`engine slot rule ${key}: the table declares no ${missing.join(", ")}`);
      }
      const picked = rule.fields.map((field) => `"${field}"`).join(" | ");
      return rewriteEach((type) => {
        const operand =
          splitTopLevel(type, "|").length > 1 || isFunctionTypeText(type) ? `(${type})` : type;
        return `${operand} & ({ ${rule.flag}?: false } | ({ ${rule.flag}: true } & Required<Pick<${type}, ${picked}>>))`;
      });
    }
    case "alongside": {
      const partner = parameters.findIndex((p) => p.name === rule.slot);
      const partnerParameter = parameters[partner];
      const requires = (arm: PreparedFunction): boolean =>
        partnerParameter !== undefined &&
        partner < arm.original.parameters.length &&
        (arm.required?.has(partner) === true || !isDocOptional(partnerParameter, name));
      if (!arms.some(requires)) {
        // Without the target's nil-raising slots no call was split out to
        // require the partner, so there is no binding to have stopped marking it.
        if (!bindingsRead) return [...arms];
        throw new Error(
          partnerParameter === undefined
            ? `engine slot rule ${key}: ${name} has no ${rule.slot} parameter`
            : `engine slot rule ${key}: no call of ${name} requires ${rule.slot}`,
        );
      }
      return arms.map((arm) =>
        requires(arm)
          ? {
              ...withRetype(arm, index, (type) => withoutMembers(type, rule.drops, key)),
              required: new Set([...(arm.required ?? []), index]),
            }
          : arm,
      );
    }
    case "field-narrows": {
      const tableIndex = parameters.findIndex((p) => p.name === rule.table);
      const table = parameters[tableIndex];
      if (table === undefined) {
        // Without the target's nil-raising slots this is no target's emit, so
        // the evidence may come from a release whose binding reads a table this
        // reference does not declare.
        if (!bindingsRead) return [...arms];
        throw new Error(`engine slot rule ${key}: ${name} has no ${rule.table} parameter`);
      }
      if (!slotFieldNames(table, structs).includes(rule.field)) {
        throw new Error(`engine slot rule ${key}: the table declares no ${rule.field}`);
      }
      const field = TS_IDENTIFIER.test(rule.field) ? rule.field : JSON.stringify(rule.field);
      // An intersection, not `Omit`: a table whose only field is `field` omits to
      // `{}`, which takes any value but nil, and the intersection stays a subtype
      // of the table, so a value either call takes still reaches the other. The
      // call without the field takes an explicit `undefined` only where the
      // table's field admits it, which a member override on the rule's pin
      // provides; otherwise the field narrows to never under
      // exactOptionalPropertyTypes.
      const withoutField = (type: string): string => {
        const operand =
          splitTopLevel(type, "|").length > 1 || isFunctionTypeText(type) ? `(${type})` : type;
        return `${operand} & { ${field}?: undefined }`;
      };
      return arms.flatMap((arm) =>
        tableIndex < arm.original.parameters.length
          ? [
              withRetype(arm, tableIndex, withoutField),
              takes(arm)
                ? withRetype(arm, index, (type) => withoutMembers(type, rule.drops, key))
                : arm,
            ]
          : [arm],
      );
    }
  }
}

// `arms` with every ENGINE_SLOT_RULES entry keyed to `prepared` that applies on
// the target applied. `bindingsRead` says the emit was given the target's
// nil-raising slots.
function applyEngineSlotRules(
  prepared: PreparedFunction,
  arms: readonly PreparedFunction[],
  structs: readonly ApiStruct[],
  bindingsRead: boolean,
  bindingEvidence: ReadonlySet<string>,
): PreparedFunction[] {
  const { name, parameters } = prepared.original;
  const prefix = `${name}:param:`;
  let ruled = [...arms];
  for (const [key, rule] of ENGINE_SLOT_RULES) {
    if (!key.startsWith(prefix)) continue;
    if (!pinnedEntryApplies("ENGINE_SLOT_RULES", key, rule, bindingEvidence)) continue;
    const slot = key.slice(prefix.length);
    const index = parameters.findIndex((p) => p.name === slot);
    if (index === -1) {
      throw new Error(`engine slot rule ${key}: ${name} has no ${slot} parameter`);
    }
    ruled = engineSlotRuleArms(prepared, ruled, key, rule, index, structs, bindingsRead);
  }
  return ruled;
}

// Every call a function declares, in order: its nil-raising arms, each split
// at its presence-required fields, then narrowed by its engine slot rules.
function callArms(
  prepared: PreparedFunction,
  nilRaisingSlots: ReadonlyMap<string, readonly number[]> | undefined,
  structs: readonly ApiStruct[],
  bindingEvidence: ReadonlySet<string>,
): PreparedFunction[] {
  const arms = nilRaisingArms(prepared, nilRaisingSlots ?? new Map()).flatMap((arm) =>
    presenceArms(arm, structs),
  );
  return applyEngineSlotRules(
    prepared,
    arms,
    structs,
    nilRaisingSlots !== undefined,
    bindingEvidence,
  );
}

export type ConstantSlotResolution =
  | { readonly borrow: string }
  | { readonly family: string; readonly evidence: string }
  | { readonly residual: string };

// A top-level `constant` slot takes the constants its own doc names. This table
// fills only a slot whose own doc names none: a `borrow` reads another slot's doc
// (same key shape), a `family` expands a `<prefix>*` wildcard evidenced by the
// named element's example, and a `residual` records why nothing can brand it.
// Constants always come from the brand universe, never from a hand-typed list.
export const CONSTANT_SLOT_RESOLUTIONS: ReadonlyMap<string, ConstantSlotResolution> = new Map<
  string,
  ConstantSlotResolution
>([
  ["gui.cancel_animations:param:property", { borrow: "gui.animate:param:property" }],
  [
    "buffer.set_metadata:param:value_type",
    { family: "buffer.VALUE_TYPE_*", evidence: "buffer.set_metadata" },
  ],
  [
    "buffer.get_metadata:return:value_type",
    { family: "buffer.VALUE_TYPE_*", evidence: "buffer.set_metadata" },
  ],
  ["gui.new_texture:param:type", { residual: "the doc lists texture type strings only" }],
  ["gui.set_texture_data:param:type", { residual: "the doc lists texture type strings only" }],
]);

export interface ConstantUnionNamedRow {
  // The namespace the alias is declared in. It is the namespace the union
  // *means*, which is not always the one its constants live in: the three
  // buffer keys `render.clear` accepts are `graphics.BUFFER_TYPE_*` constants,
  // but the name that reads right at the call site is `render.ClearBufferKey`.
  readonly home: string;
  readonly name: string;
  // In documentation order, which is the order the arms are emitted in today.
  readonly members: readonly string[];
}

// A union that is a strict subset of a named row in the same home. It declares
// nothing: each slot spells it `Exclude<<home>.<parent>, ...>`, so one namespace
// never carries two names for overlapping sets.
export interface ConstantUnionSubsetRow {
  readonly home: string;
  readonly parent: string;
  readonly members: readonly string[];
}

export type ConstantUnionAlias = ConstantUnionNamedRow | ConstantUnionSubsetRow;

// A documented constant union gets a public spelling so a caller can write the
// type their own wrapper takes. Identity is the *member set*, never a name
// prefix: the x and y anchor slots accept different thirds of `gui.ANCHOR_*`,
// so each is its own subset row of `gui.ANCHOR`, and `graphics.BUFFER_TYPE_*`
// splits because `render.clear` accepts three of the six.
//
// The table is the only thing the emitter reads, and every name in it has been
// reviewed: a longest-common-prefix rule proposes, a human disposes. A union
// with no row keeps its inline spelling, which the coverage gate in
// `packages/types/test/constant-union-alias-coverage.test.ts` turns into a
// failure naming the row to review.
export const CONSTANT_UNION_ALIASES: readonly ConstantUnionAlias[] = [
  {
    home: "buffer",
    name: "VALUE_TYPE",
    members: [
      "buffer.VALUE_TYPE_FLOAT32",
      "buffer.VALUE_TYPE_INT16",
      "buffer.VALUE_TYPE_INT32",
      "buffer.VALUE_TYPE_INT64",
      "buffer.VALUE_TYPE_INT8",
      "buffer.VALUE_TYPE_UINT16",
      "buffer.VALUE_TYPE_UINT32",
      "buffer.VALUE_TYPE_UINT64",
      "buffer.VALUE_TYPE_UINT8",
    ],
  },
  {
    home: "collectionfactory",
    name: "STATUS",
    members: [
      "collectionfactory.STATUS_UNLOADED",
      "collectionfactory.STATUS_LOADING",
      "collectionfactory.STATUS_LOADED",
    ],
  },
  {
    home: "factory",
    name: "STATUS",
    members: ["factory.STATUS_UNLOADED", "factory.STATUS_LOADING", "factory.STATUS_LOADED"],
  },
  {
    home: "go",
    name: "EASING",
    members: [
      "go.EASING_INBACK",
      "go.EASING_INBOUNCE",
      "go.EASING_INCIRC",
      "go.EASING_INCUBIC",
      "go.EASING_INELASTIC",
      "go.EASING_INEXPO",
      "go.EASING_INOUTBACK",
      "go.EASING_INOUTBOUNCE",
      "go.EASING_INOUTCIRC",
      "go.EASING_INOUTCUBIC",
      "go.EASING_INOUTELASTIC",
      "go.EASING_INOUTEXPO",
      "go.EASING_INOUTQUAD",
      "go.EASING_INOUTQUART",
      "go.EASING_INOUTQUINT",
      "go.EASING_INOUTSINE",
      "go.EASING_INQUAD",
      "go.EASING_INQUART",
      "go.EASING_INQUINT",
      "go.EASING_INSINE",
      "go.EASING_LINEAR",
      "go.EASING_OUTBACK",
      "go.EASING_OUTBOUNCE",
      "go.EASING_OUTCIRC",
      "go.EASING_OUTCUBIC",
      "go.EASING_OUTELASTIC",
      "go.EASING_OUTEXPO",
      "go.EASING_OUTINBACK",
      "go.EASING_OUTINBOUNCE",
      "go.EASING_OUTINCIRC",
      "go.EASING_OUTINCUBIC",
      "go.EASING_OUTINELASTIC",
      "go.EASING_OUTINEXPO",
      "go.EASING_OUTINQUAD",
      "go.EASING_OUTINQUART",
      "go.EASING_OUTINQUINT",
      "go.EASING_OUTINSINE",
      "go.EASING_OUTQUAD",
      "go.EASING_OUTQUART",
      "go.EASING_OUTQUINT",
      "go.EASING_OUTSINE",
    ],
  },
  {
    home: "go",
    name: "PLAYBACK",
    members: [
      "go.PLAYBACK_LOOP_BACKWARD",
      "go.PLAYBACK_LOOP_FORWARD",
      "go.PLAYBACK_LOOP_PINGPONG",
      "go.PLAYBACK_NONE",
      "go.PLAYBACK_ONCE_BACKWARD",
      "go.PLAYBACK_ONCE_FORWARD",
      "go.PLAYBACK_ONCE_PINGPONG",
    ],
  },
  {
    home: "go",
    parent: "PLAYBACK",
    members: [
      "go.PLAYBACK_ONCE_FORWARD",
      "go.PLAYBACK_ONCE_BACKWARD",
      "go.PLAYBACK_ONCE_PINGPONG",
      "go.PLAYBACK_LOOP_FORWARD",
      "go.PLAYBACK_LOOP_BACKWARD",
      "go.PLAYBACK_LOOP_PINGPONG",
    ],
  },
  // The factors render_script.cpp:CheckBlendFactor accepts, in its order. Every
  // target defines the constants; only the newer ones name the union.
  {
    home: "graphics",
    name: "BLEND_FACTOR",
    members: [
      "graphics.BLEND_FACTOR_ZERO",
      "graphics.BLEND_FACTOR_ONE",
      "graphics.BLEND_FACTOR_SRC_COLOR",
      "graphics.BLEND_FACTOR_ONE_MINUS_SRC_COLOR",
      "graphics.BLEND_FACTOR_DST_COLOR",
      "graphics.BLEND_FACTOR_ONE_MINUS_DST_COLOR",
      "graphics.BLEND_FACTOR_SRC_ALPHA",
      "graphics.BLEND_FACTOR_ONE_MINUS_SRC_ALPHA",
      "graphics.BLEND_FACTOR_DST_ALPHA",
      "graphics.BLEND_FACTOR_ONE_MINUS_DST_ALPHA",
      "graphics.BLEND_FACTOR_SRC_ALPHA_SATURATE",
      "graphics.BLEND_FACTOR_CONSTANT_COLOR",
      "graphics.BLEND_FACTOR_ONE_MINUS_CONSTANT_COLOR",
      "graphics.BLEND_FACTOR_CONSTANT_ALPHA",
      "graphics.BLEND_FACTOR_ONE_MINUS_CONSTANT_ALPHA",
    ],
  },
  {
    home: "graphics",
    name: "BUFFER_TYPE",
    members: [
      "graphics.BUFFER_TYPE_COLOR0_BIT",
      "graphics.BUFFER_TYPE_COLOR1_BIT",
      "graphics.BUFFER_TYPE_COLOR2_BIT",
      "graphics.BUFFER_TYPE_COLOR3_BIT",
      "graphics.BUFFER_TYPE_DEPTH_BIT",
      "graphics.BUFFER_TYPE_STENCIL_BIT",
    ],
  },
  {
    home: "graphics",
    name: "STATE",
    members: [
      "graphics.STATE_ALPHA_TEST",
      "graphics.STATE_ALPHA_TEST_SUPPORTED",
      "graphics.STATE_BLEND",
      "graphics.STATE_CULL_FACE",
      "graphics.STATE_DEPTH_TEST",
      "graphics.STATE_POLYGON_OFFSET_FILL",
      "graphics.STATE_SCISSOR_TEST",
      "graphics.STATE_STENCIL_TEST",
    ],
  },
  // The six render_script.cpp:RenderScript_EnableState accepts.
  {
    home: "graphics",
    parent: "STATE",
    members: [
      "graphics.STATE_DEPTH_TEST",
      "graphics.STATE_STENCIL_TEST",
      "graphics.STATE_BLEND",
      "graphics.STATE_ALPHA_TEST",
      "graphics.STATE_CULL_FACE",
      "graphics.STATE_POLYGON_OFFSET_FILL",
    ],
  },
  {
    home: "gui",
    name: "ADJUST",
    members: ["gui.ADJUST_FIT", "gui.ADJUST_ZOOM", "gui.ADJUST_STRETCH"],
  },
  {
    home: "gui",
    name: "ANCHOR",
    members: [
      "gui.ANCHOR_BOTTOM",
      "gui.ANCHOR_LEFT",
      "gui.ANCHOR_NONE",
      "gui.ANCHOR_RIGHT",
      "gui.ANCHOR_TOP",
    ],
  },
  {
    home: "gui",
    parent: "ANCHOR",
    members: ["gui.ANCHOR_NONE", "gui.ANCHOR_LEFT", "gui.ANCHOR_RIGHT"],
  },
  {
    home: "gui",
    parent: "ANCHOR",
    members: ["gui.ANCHOR_NONE", "gui.ANCHOR_TOP", "gui.ANCHOR_BOTTOM"],
  },
  {
    home: "gui",
    name: "BLEND",
    members: [
      "gui.BLEND_ALPHA",
      "gui.BLEND_ADD",
      "gui.BLEND_ADD_ALPHA",
      "gui.BLEND_MULT",
      "gui.BLEND_SCREEN",
    ],
  },
  {
    home: "gui",
    name: "CLIPPING_MODE",
    members: ["gui.CLIPPING_MODE_NONE", "gui.CLIPPING_MODE_STENCIL"],
  },
  {
    home: "gui",
    name: "EASING",
    members: [
      "gui.EASING_INBACK",
      "gui.EASING_INBOUNCE",
      "gui.EASING_INCIRC",
      "gui.EASING_INCUBIC",
      "gui.EASING_INELASTIC",
      "gui.EASING_INEXPO",
      "gui.EASING_INOUTBACK",
      "gui.EASING_INOUTBOUNCE",
      "gui.EASING_INOUTCIRC",
      "gui.EASING_INOUTCUBIC",
      "gui.EASING_INOUTELASTIC",
      "gui.EASING_INOUTEXPO",
      "gui.EASING_INOUTQUAD",
      "gui.EASING_INOUTQUART",
      "gui.EASING_INOUTQUINT",
      "gui.EASING_INOUTSINE",
      "gui.EASING_INQUAD",
      "gui.EASING_INQUART",
      "gui.EASING_INQUINT",
      "gui.EASING_INSINE",
      "gui.EASING_LINEAR",
      "gui.EASING_OUTBACK",
      "gui.EASING_OUTBOUNCE",
      "gui.EASING_OUTCIRC",
      "gui.EASING_OUTCUBIC",
      "gui.EASING_OUTELASTIC",
      "gui.EASING_OUTEXPO",
      "gui.EASING_OUTINBACK",
      "gui.EASING_OUTINBOUNCE",
      "gui.EASING_OUTINCIRC",
      "gui.EASING_OUTINCUBIC",
      "gui.EASING_OUTINELASTIC",
      "gui.EASING_OUTINEXPO",
      "gui.EASING_OUTINQUAD",
      "gui.EASING_OUTINQUART",
      "gui.EASING_OUTINQUINT",
      "gui.EASING_OUTINSINE",
      "gui.EASING_OUTQUAD",
      "gui.EASING_OUTQUART",
      "gui.EASING_OUTQUINT",
      "gui.EASING_OUTSINE",
    ],
  },
  {
    home: "gui",
    name: "KEYBOARD_TYPE",
    members: [
      "gui.KEYBOARD_TYPE_DEFAULT",
      "gui.KEYBOARD_TYPE_EMAIL",
      "gui.KEYBOARD_TYPE_NUMBER_PAD",
      "gui.KEYBOARD_TYPE_PASSWORD",
    ],
  },
  {
    home: "gui",
    name: "TYPE",
    members: [
      "gui.TYPE_BOX",
      "gui.TYPE_TEXT",
      "gui.TYPE_PIE",
      "gui.TYPE_PARTICLEFX",
      "gui.TYPE_CUSTOM",
    ],
  },
  {
    home: "gui",
    name: "PIEBOUNDS",
    members: ["gui.PIEBOUNDS_RECTANGLE", "gui.PIEBOUNDS_ELLIPSE"],
  },
  {
    home: "gui",
    name: "PIVOT",
    members: [
      "gui.PIVOT_CENTER",
      "gui.PIVOT_N",
      "gui.PIVOT_NE",
      "gui.PIVOT_E",
      "gui.PIVOT_SE",
      "gui.PIVOT_S",
      "gui.PIVOT_SW",
      "gui.PIVOT_W",
      "gui.PIVOT_NW",
    ],
  },
  {
    home: "gui",
    name: "PLAYBACK",
    members: [
      "gui.PLAYBACK_ONCE_FORWARD",
      "gui.PLAYBACK_ONCE_BACKWARD",
      "gui.PLAYBACK_ONCE_PINGPONG",
      "gui.PLAYBACK_LOOP_FORWARD",
      "gui.PLAYBACK_LOOP_BACKWARD",
      "gui.PLAYBACK_LOOP_PINGPONG",
    ],
  },
  {
    home: "gui",
    name: "PROP",
    members: [
      "gui.PROP_POSITION",
      "gui.PROP_ROTATION",
      "gui.PROP_EULER",
      "gui.PROP_SCALE",
      "gui.PROP_COLOR",
      "gui.PROP_OUTLINE",
      "gui.PROP_SHADOW",
      "gui.PROP_SIZE",
      "gui.PROP_FILL_ANGLE",
      "gui.PROP_INNER_RADIUS",
      "gui.PROP_LEADING",
      "gui.PROP_TRACKING",
      "gui.PROP_SLICE9",
    ],
  },
  {
    home: "gui",
    name: "SAFE_AREA",
    members: [
      "gui.SAFE_AREA_NONE",
      "gui.SAFE_AREA_LONG",
      "gui.SAFE_AREA_SHORT",
      "gui.SAFE_AREA_BOTH",
    ],
  },
  {
    home: "gui",
    name: "SIZE_MODE",
    members: ["gui.SIZE_MODE_MANUAL", "gui.SIZE_MODE_AUTO"],
  },
  {
    home: "particlefx",
    name: "EMITTER_STATE",
    members: [
      "particlefx.EMITTER_STATE_SLEEPING",
      "particlefx.EMITTER_STATE_PRESPAWN",
      "particlefx.EMITTER_STATE_SPAWNING",
      "particlefx.EMITTER_STATE_POSTSPAWN",
    ],
  },
  {
    home: "profiler",
    name: "MODE",
    members: [
      "profiler.MODE_RUN",
      "profiler.MODE_PAUSE",
      "profiler.MODE_SHOW_PEAK_FRAME",
      "profiler.MODE_RECORD",
    ],
  },
  {
    home: "profiler",
    name: "VIEW_MODE",
    members: ["profiler.VIEW_MODE_FULL", "profiler.VIEW_MODE_MINIMIZED"],
  },
  {
    home: "render",
    name: "ClearBufferKey",
    members: [
      "graphics.BUFFER_TYPE_COLOR0_BIT",
      "graphics.BUFFER_TYPE_DEPTH_BIT",
      "graphics.BUFFER_TYPE_STENCIL_BIT",
    ],
  },
  // The render-target creator raises on any other texture type.
  {
    home: "render",
    name: "RenderTargetTextureType",
    members: ["graphics.TEXTURE_TYPE_2D", "graphics.TEXTURE_TYPE_CUBE_MAP"],
  },
  {
    home: "sys",
    name: "NETWORK",
    members: [
      "sys.NETWORK_DISCONNECTED",
      "sys.NETWORK_CONNECTED_CELLULAR",
      "sys.NETWORK_CONNECTED",
    ],
  },
  {
    home: "window",
    name: "DIMMING",
    members: ["window.DIMMING_UNKNOWN", "window.DIMMING_ON", "window.DIMMING_OFF"],
  },
  {
    home: "window",
    parent: "DIMMING",
    members: ["window.DIMMING_ON", "window.DIMMING_OFF"],
  },
];

const CONSTANT_UNION_ALIAS_BY_MEMBERS: ReadonlyMap<string, ConstantUnionAlias> = new Map(
  CONSTANT_UNION_ALIASES.map((row) => [constantUnionAliasKey(row.members), row] as const),
);

function constantUnionAliasKey(members: readonly string[]): string {
  return [...new Set(members)].sort().join("\u0000");
}

// The alias naming exactly these constants, or undefined when no row does. A
// single constant is never aliased: it already has a name.
export function constantUnionAlias(fqns: readonly string[]): ConstantUnionAlias | undefined {
  if (fqns.length < 2) return undefined;
  return CONSTANT_UNION_ALIAS_BY_MEMBERS.get(constantUnionAliasKey(fqns));
}

// What a slot taking exactly the row's members is written as: a named row's
// qualified name, or a subset row's parent minus the parent's other members,
// listed in the parent's order.
export function constantUnionSpelling(row: ConstantUnionAlias): string {
  if ("name" in row) return `${row.home}.${engineTypeName(row.name)}`;
  const parent = CONSTANT_UNION_ALIASES.find(
    (candidate): candidate is ConstantUnionNamedRow =>
      "name" in candidate && candidate.home === row.home && candidate.name === row.parent,
  );
  if (parent === undefined) {
    throw new Error(`constant union subset of ${row.home}.${row.parent}: no such named row`);
  }
  const kept = new Set(row.members);
  const excluded = parent.members.filter((member) => !kept.has(member));
  return `Exclude<${row.home}.${engineTypeName(row.parent)}, ${excluded.map((m) => `typeof ${m}`).join(" | ")}>`;
}

// The named rows a module owns; a subset row declares nothing. A row is
// declared in its home whether or not that module references it, so a
// cross-namespace row is reachable from the module whose signatures spell it.
// A row whose name the module's own `ENUM` already declares is left to that
// `ENUM`, which carries the reference's member order and nilable arms. An
// extension module is never a row's home, even when it declares the engine
// namespace (`gui`), so its emit skips this (`ownsConstantUnionAliases`).
function ownedConstantUnionAliases(
  namespace: string,
  enumDeclared: ReadonlySet<string>,
): ConstantUnionNamedRow[] {
  return CONSTANT_UNION_ALIASES.filter(
    (row): row is ConstantUnionNamedRow =>
      "name" in row && row.home === namespace && !enumDeclared.has(row.name),
  );
}

// The alias declarations a module owns, in name order.
export function constantUnionAliasDeclarations(
  namespace: string,
  enumDeclared: ReadonlySet<string> = new Set(),
): string[] {
  return ownedConstantUnionAliases(namespace, enumDeclared)
    .map((row) => ({ name: engineTypeName(row.name), members: row.members }))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((row) => unionAliasDeclaration(row.name, row.members));
}

function unionAliasDeclaration(
  name: string,
  members: readonly string[],
  nilable: ReadonlySet<string> = new Set(),
): string {
  const arm = (member: string) =>
    nilable.has(member) ? `NonNullable<typeof ${member}>` : `typeof ${member}`;
  return `type ${name} = ${members.map(arm).join(" | ")};`;
}

// A slot of a function the authored-overload lane declares, published under
// one name on every target so the version-independent overload file can name
// the type each target's own reference gives that slot. The name is the
// PascalCase name of the newest reference's own declaration for the slot; a
// target that declares it emits no alias.
export const OVERLOAD_SLOT_ALIASES: ReadonlyMap<string, string> = new Map([
  ["render.render_target:param:parameters", engineTypeName("render_target_params")],
]);

const DOC_CONSTANT_TOKEN =
  /(?<![A-Za-z0-9_.])([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*\.[A-Z][A-Z0-9_]*)(\*)?/g;

// The constant FQNs a piece of ref-doc text names, in doc order: exact tokens kept
// only when they are in `universe`, and each `<prefix>*` wildcard expanded to every
// universe FQN with that prefix, sorted.
export function documentedConstantTokens(text: string, universe: ReadonlySet<string>): string[] {
  const out = new Set<string>();
  for (const match of text.replace(/<[^>]*>/g, "").matchAll(DOC_CONSTANT_TOKEN)) {
    const token = match[1] as string;
    if (match[2] === undefined) {
      if (universe.has(token)) out.add(token);
      continue;
    }
    for (const fqn of [...universe].filter((candidate) => candidate.startsWith(token)).sort()) {
      out.add(fqn);
    }
  }
  return [...out];
}

// The constants a `table` slot's doc names as the table's *keys*, as opposed to
// the far commoner shape where a field's *value* is a constant
// (`physics.get_shape`'s `type`, `resource.create_texture`'s `format`). Upstream
// marks the difference in prose — render.clear reads "table with keys specifying
// which buffers to clear ... Available keys are:" — so a key mention alongside a
// named constant is the discriminator. Empty means the slot has no documented
// constant keys, which is true of every `table` slot but one today.
export function documentedConstantKeyTokens(doc: string, universe: ReadonlySet<string>): string[] {
  if (!/\bkeys?\b/i.test(doc.replace(/<[^>]*>/g, ""))) return [];
  return documentedConstantTokens(doc, universe);
}

type SlotDocLookup = (slotKey: string) => string | undefined;

function constantSlotTokens(
  ownDoc: string,
  slotKey: string,
  lookupDoc: SlotDocLookup,
  universe: ReadonlySet<string>,
): string[] {
  const own = documentedConstantTokens(ownDoc, universe);
  if (own.length > 0) return own;
  const entry = CONSTANT_SLOT_RESOLUTIONS.get(slotKey);
  if (entry === undefined || "residual" in entry) return [];
  if ("borrow" in entry) return documentedConstantTokens(lookupDoc(entry.borrow) ?? "", universe);
  return documentedConstantTokens(entry.family, universe);
}

// A borrow reads the ref-doc, so a slot of a function the skip rules withheld
// (`gui.animate`, which gui-overloads.d.ts declares) still lends its doc.
function slotDocLookup(
  module: ApiModule,
  withheldFunctions: readonly ApiFunction[] = [],
): SlotDocLookup {
  const docs = new Map<string, string>();
  for (const fn of [...module.functions, ...withheldFunctions]) {
    for (const p of fn.parameters) {
      const key = tableSlotKey(fn.name, "param", p.name);
      if (!docs.has(key)) docs.set(key, p.doc);
    }
    for (const rv of fn.returnValues) {
      const key = tableSlotKey(fn.name, "return", rv.name);
      if (!docs.has(key)) docs.set(key, rv.doc);
    }
  }
  return (slotKey) => docs.get(slotKey);
}

// The constants a module's top-level `constant` slot expands into: its own doc
// first, then its CONSTANT_SLOT_RESOLUTIONS entry. Empty means the slot keeps
// `Opaque<"constant">`.
export function resolveConstantSlotTokens(
  module: ApiModule,
  slotKey: string,
  universe: ReadonlySet<string>,
  withheldFunctions: readonly ApiFunction[] = [],
): string[] {
  const lookupDoc = slotDocLookup(module, withheldFunctions);
  return constantSlotTokens(lookupDoc(slotKey) ?? "", slotKey, lookupDoc, universe);
}

type ConstantSlotTokens = (
  elementName: string,
  slotKind: "param" | "return",
  slotName: string,
  doc: string,
) => readonly string[];

function constantSlotTokenResolver(
  module: ApiModule,
  universe: ReadonlySet<string>,
  withheldFunctions: readonly ApiFunction[] = [],
): ConstantSlotTokens {
  const lookupDoc = slotDocLookup(module, withheldFunctions);
  return (elementName, slotKind, slotName, doc) =>
    constantSlotTokens(doc, tableSlotKey(elementName, slotKind, slotName), lookupDoc, universe);
}

// FQN-keyed allowlist of the checks that genuinely narrow their argument, mapped
// to the `DEFOLD_TYPE_MAP` token whose type they prove: the `types.is_*` checks,
// and `bullet3d.collision_object.is_rigid_body`, whose binding is a
// `btRigidBody::upcast` test. Emitting these as user-defined type guards
// (`var_ is Vector3`) is the only way to narrow an engine userdata value, which
// `typeof` cannot. An allowlist, not a blanket `is_*` match: `b2d.body.is_active`,
// `gui.is_enabled`, `sound.is_music_playing`, `go.exists`, `sys.exists` are
// runtime-state / existence checks on already-typed arguments and must stay
// `boolean`. An unlisted future `types.is_*` also stays a visible `boolean` until
// curated here, matching the ARBITRARY_TABLE_SLOTS deliberate-opt-in precedent.
export const TYPE_PREDICATES: ReadonlyMap<string, string> = new Map([
  ["types.is_hash", "hash"],
  ["types.is_matrix4", "matrix4"],
  ["types.is_quat", "quaternion"],
  ["types.is_url", "url"],
  ["types.is_vector", "vector"],
  ["types.is_vector3", "vector3"],
  ["types.is_vector4", "vector4"],
  ["bullet3d.collision_object.is_rigid_body", "btRigidBody"],
]);

// The merged ref-doc lists each of these queries once per Box2D backend, with one
// parameter list and different tables: v2/script_box2d_world_v2.cpp:PushCastHit
// sets `fixture` and `shape` to one PushFixtureInfo table, while
// v3/script_box2d_world_v3.cpp:PushCastHit sets `shape` alone from
// PushShapeInfoForShape. Both arms emit as one declaration whose differing
// slots select by the project's `Box2dBackend` (`box2dBackendSignature`). Keyed
// by `box2dBackendArmKey`.
export const BOX2D_BACKEND_ARMS: ReadonlyMap<string, Box2dBackend> = new Map<string, Box2dBackend>([
  ["b2d.world.cast_ray:b2d.fixture_cast_hit[]", "v2"],
  ["b2d.world.cast_ray:b2d.shape_cast_hit[]", "v3"],
  ["b2d.world.cast_ray_closest:b2d.fixture_cast_hit", "v2"],
  ["b2d.world.cast_ray_closest:b2d.shape_cast_hit", "v3"],
  ["b2d.world.cast_shape:b2d.fixture_cast_hit[]", "v2"],
  ["b2d.world.cast_shape:b2d.shape_cast_hit[]", "v3"],
  ["b2d.world.overlap_aabb:b2d.fixture_info[]", "v2"],
  ["b2d.world.overlap_aabb:b2d.shape_info[]", "v3"],
  ["b2d.world.overlap_shape:b2d.fixture_info[]", "v2"],
  ["b2d.world.overlap_shape:b2d.shape_info[]", "v3"],
]);

// The parts of a function that tell its `BOX2D_BACKEND_ARMS` arm apart, which a
// raw ref-doc element supplies as well as a parsed `ApiFunction`.
export interface Box2dArmSignature {
  readonly name: string;
  readonly returnValues: readonly { readonly types: readonly string[] }[];
}

// `<fqn>:<first non-nil type of the first return>`: the two arms of each
// `BOX2D_BACKEND_ARMS` query share every parameter and differ only there.
export function box2dBackendArmKey(fn: Box2dArmSignature): string {
  const first = fn.returnValues[0]?.types.find((type) => type !== "nil") ?? "";
  return `${fn.name}:${first}`;
}

// The backend a `BOX2D_BACKEND_ARMS` arm serves; `undefined` for any other function.
export function box2dBackendOf(fn: Box2dArmSignature): Box2dBackend | undefined {
  return BOX2D_BACKEND_ARMS.get(box2dBackendArmKey(fn));
}

// The v3 element a `BOX2D_BACKEND_ARMS` query's v2 element shares its one
// declaration with; `undefined` for any other function.
export function box2dArmPartner<T extends Box2dArmSignature>(
  fn: T,
  functions: readonly T[],
): T | undefined {
  if (box2dBackendOf(fn) !== "v2") return undefined;
  return functions.find((other) => other.name === fn.name && box2dBackendOf(other) === "v3");
}

// One text for a part the two backend elements of a query document: as written
// when they word it alike, else each wording labelled with its backend.
export function box2dArmText(
  v2: string | undefined,
  v3: string | undefined,
  separator: string,
): string | undefined {
  if (v2 === v3) return v2;
  return [v2 && `Box2D v2: ${v2}`, v3 && `Box2D v3: ${v3}`].filter(Boolean).join(separator);
}

// How a function of a module emits: alone, as the declaration both arms of a
// `BOX2D_BACKEND_ARMS` query share (keyed by its v2 arm, carrying the v3 one),
// or not at all as the v3 arm that declaration already carries.
type Box2dArmRole<T> = { readonly v3?: T } | "merged";

function box2dArmRoles<T extends { readonly original: ApiFunction }>(
  functions: readonly T[],
): (fn: T) => Box2dArmRole<T> {
  const v3Arms = new Map<string, T>();
  for (const fn of functions) {
    if (box2dBackendOf(fn.original) === "v3") v3Arms.set(fn.original.name, fn);
  }
  const paired = new Set<string>();
  for (const fn of functions) {
    if (box2dBackendOf(fn.original) !== "v2") continue;
    if (!v3Arms.has(fn.original.name)) {
      throw new Error(`${fn.original.name} has a Box2D v2 arm and no v3 arm`);
    }
    paired.add(fn.original.name);
  }
  for (const name of v3Arms.keys()) {
    if (!paired.has(name)) throw new Error(`${name} has a Box2D v3 arm and no v2 arm`);
  }
  return (fn) => {
    const backend = box2dBackendOf(fn.original);
    if (backend === "v3") return "merged";
    return backend === "v2" ? { v3: v3Arms.get(fn.original.name) as T } : {};
  };
}

// Element names whose `table` slot is a prose-only `array/list/table of <T>` shape
// the field-list parser cannot read, but whose element type a human curated from
// the doc. The value is a single element token (`T[]`) or a token list when the
// element is itself a union, emitted `(A | B)[]`. Emitted as a plain
// array, never `LuaMap`: an array element carries no illegal-index-key problem so
// no TSTL wiring is needed. The audit consults this map too, so the gate and the
// emitted surface stay coupled; a slot not curated here still surfaces under
// `recordTables` until a human adds it. Each function here has exactly one `table`
// slot, so the element name keys it unambiguously.
export const HOMOGENEOUS_ARRAY_SLOTS: ReadonlyMap<string, string | readonly string[]> = new Map<
  string,
  string | readonly string[]
>([
  ["buffer.set_metadata", "number"],
  ["buffer.get_metadata", "number"],
  ["vmath.vector", "number"],
  ["sound.get_groups", "hash"],
  ["iap.list", "string"],
  // push.register's `notifications` is a prose-only array of push.NOTIFICATION_*
  // bitmask constants (the ref example sums NOTIFICATION_BADGE/SOUND/ALERT). The
  // slot's prose names no constant the expansion could read, and a summed bitmask
  // is a plain number rather than any one brand, so `number` is the faithful
  // element token, mirroring the vmath.vector/buffer.* number entries.
  ["push.register", "number"],
  // camera.get_cameras returns "a table with all camera URLs" (the ref example
  // iterates it with `pairs`) — a homogeneous list of `url`, emitted `Url[]`.
  ["camera.get_cameras", "url"],
]);

// A `mapping` curation whose value is itself a single-level mapping, emitted
// `LuaMap<Kouter, LuaMap<Kinner, Vinner>>` — the nested-row-map shape
// (`tilemap.get_tiles` → `tiles[row][col]`).
export type NestedMapping = { key: string; value: string };

// A curation applies where the slot declares the prose `table` token, or a later
// spelling a newer release retypes the same slot to without fixing it
// (`retypedUpstream`, matched whole): 1.13.2's `table<hash, table<string|hash, any>>`
// for `collectionfactory.create`'s properties.
//
// An entry carries one of `CorrectionPins`.
export type TableSlotCuration =
  // `pairs` emits a `ReadonlyLuaMap`, for a binding that walks the map with
  // lua_next and only reads it: dropping `set` makes the map covariant in its
  // value, so a `LuaMap<Hash, EnemyProps>` passes where `LuaMap` would reject it.
  (
    | {
        kind: "mapping";
        key: string;
        value: string | readonly TableField[] | NestedMapping;
        pairs?: true;
      }
    // `pairs` also admits any table whose values are the element, for a binding
    // that walks the table with lua_next and reads only its values. The extra arm
    // is `LuaPairsIterable`, which is covariant in its value; `LuaTable` is
    // invariant through `set`, so it would reject a `LuaTable<Hash, Hash>`.
    | { kind: "array"; element: string | readonly string[]; pairs?: true }
    | { kind: "object"; fields: readonly TableField[] }
    | { kind: "array-object"; fields: readonly TableField[] }
    // A `<key> -> <args table>` slot: the doc's `<dl>` describes the *value* shape,
    // keyed by an arbitrary name (constant/sampler/attribute). The parser recovers
    // the inner args fields; emit wraps them as `Record<string, { <fields> }>`,
    // restoring the keyed-by-name layer the flat object curation drops.
    | { kind: "keyed-object" }
    // A slot whose faithful shape no field list can carry, such as a union
    // discriminated on `type`. `ts` is emitted verbatim, already mapped.
    | { kind: "verbatim"; ts: string }
  ) &
    CorrectionPins & {
      readonly retypedUpstream?: readonly string[];
    };

// The interface a module's component properties are declared on; its PROPERTY
// entries carry its members, so it signs no TYPEDEF of its own.
export const PROPERTIES_INTERFACE = engineTypeName("properties");

// The component kinds whose generated namespace registers its properties
// interface in the global `SceneComponentCatalogs`, under the kind `scene-types`
// writes, which equals the namespace. Each is declared on only some targets or
// kind surfaces, so it registers where it is emitted. The kinds every surface
// declares register in `src/component-properties.d.ts` instead, which also
// reaches surfaces that load no generated namespace file of theirs.
export const GENERATED_CATALOG_KINDS: ReadonlySet<string> = new Set([
  "camera",
  "gui",
  "particlefx",
  "sound",
  "tilemap",
]);

// The ref-doc tokens of the handles `socket.select` takes and returns, in their
// 1.13.2 TYPEDEF spelling, which the type map resolves to each handle's interface.
export const SOCKET_HANDLE_TOKENS = (["client", "master", "unconnected"] as const).map(
  (receiver) => `socket_${receiver}`,
);

// The interface a module's `<receiver>:<method>` colon methods are emitted on:
// the socket handles take their `Socket<Receiver>` name, any other receiver
// keeps its own.
export function handleInterfaceName(namespace: string, receiver: string): string {
  return namespace === "socket" && Object.hasOwn(SOCKET_HANDLE_NAMES, receiver)
    ? SOCKET_HANDLE_NAMES[receiver as SocketHandleReceiver]
    : receiver;
}

// The typedef names a module's handle interfaces stand for, which emit as the
// interface rather than an alias: each receiver (1.13.1 `client`) and each
// interface name, which the 1.13.2 `socket_client` takes once renamed
// (`SocketClient`).
function handleTypedefNames(namespace: string, receivers: Iterable<string>): Set<string> {
  return new Set(
    [...receivers].flatMap((receiver) => [receiver, handleInterfaceName(namespace, receiver)]),
  );
}

// Shared Box2D (b2d.*) table shapes, curated from the ref-doc prose (the docs
// name fields in running text, not a machine-readable `<dl>`). Reused across the
// b2d submodule curations below so a single shape is defined once.
//
// The shape table a Box2D binding reads, one arm per `type`. CheckShapeDef
// (v2/script_box2d_shape_v2.cpp, v3/script_box2d_shape_v3.cpp) raises without
// `type` and without the fields that type reads with luaL_checknumber or
// CheckVec2; the rest go through TryGet*Field. A polygon takes `hx`/`hy` or
// `vertices`. `SHAPE_TYPE_BOX` is the polygon value and `SHAPE_TYPE_EDGE` the v3
// segment value, so each shares its arm. Each backend raises "Unsupported shape
// type" on the kinds it does not build: `create_fixture` and `fixture.set_shape`
// are registered only by v2/script_box2d_*_v2.cpp and take B2D_V2_SHAPE_TS (no
// capsule, and an edge typed `SHAPE_TYPE_EDGE` with optional ghost vertices);
// `create_shape` and `shape.set_shape` are registered only by
// v3/script_box2d_*_v3.cpp and take B2D_V3_SHAPE_TS (no chain, and a segment
// that reads no ghost vertices). `world.cast_shape` and `world.overlap_shape`
// are registered by both, and each backend's overload takes that backend's
// union, curated under `<slot key>@<backend>`. A target whose ref-doc types
// both arms' returns `table` (1.13.0, 1.13.1) tags no backend, so its overloads
// take the full union under the plain key.
// The box arm leads: a v2 fixture keeps its shape type, and the runtime probe
// witnesses a union by its first arm against a box collision shape.
// The box and vertex arms each refuse the other's fields: CheckShapeDef takes
// the box branch on `hx` or `hy` alone and raises "Polygon box shape requires
// both hx and hy." when one is missing, so a polygon reads one form only.
const B2D_SHAPE = "typeof b2d.shape";
const B2D_BOX_ARM = `{ type: ${B2D_SHAPE}.SHAPE_TYPE_POLYGON | ${B2D_SHAPE}.SHAPE_TYPE_BOX; hx: number; hy: number; center?: Vector3; angle?: number; vertices?: never }`;
const B2D_POLYGON_ARM = `{ type: ${B2D_SHAPE}.SHAPE_TYPE_POLYGON | ${B2D_SHAPE}.SHAPE_TYPE_BOX; vertices: Vector3[]; hx?: never; hy?: never }`;
const B2D_CIRCLE_ARM = `{ type: ${B2D_SHAPE}.SHAPE_TYPE_CIRCLE; radius: number; center?: Vector3 }`;
const B2D_CAPSULE_ARM = `{ type: ${B2D_SHAPE}.SHAPE_TYPE_CAPSULE; radius: number; center1: Vector3; center2: Vector3 }`;
const B2D_EDGE_ARM = `{ type: ${B2D_SHAPE}.SHAPE_TYPE_EDGE | ${B2D_SHAPE}.SHAPE_TYPE_SEGMENT; v1: Vector3; v2: Vector3; v0?: Vector3; v3?: Vector3 }`;
const B2D_V2_EDGE_ARM = `{ type: ${B2D_SHAPE}.SHAPE_TYPE_EDGE; v1: Vector3; v2: Vector3; v0?: Vector3; v3?: Vector3 }`;
const B2D_V3_SEGMENT_ARM = `{ type: ${B2D_SHAPE}.SHAPE_TYPE_EDGE | ${B2D_SHAPE}.SHAPE_TYPE_SEGMENT; v1: Vector3; v2: Vector3 }`;
const B2D_CHAIN_ARM = `{ type: ${B2D_SHAPE}.SHAPE_TYPE_CHAIN; vertices: Vector3[]; loop?: boolean; prev_vertex?: Vector3; next_vertex?: Vector3 }`;
const B2D_SHAPE_DEFINITION_TS = [
  B2D_BOX_ARM,
  B2D_POLYGON_ARM,
  B2D_CIRCLE_ARM,
  B2D_CAPSULE_ARM,
  B2D_EDGE_ARM,
  B2D_CHAIN_ARM,
].join(" | ");
const B2D_V2_SHAPE_ARMS = [
  B2D_BOX_ARM,
  B2D_POLYGON_ARM,
  B2D_CIRCLE_ARM,
  B2D_V2_EDGE_ARM,
  B2D_CHAIN_ARM,
];
const B2D_V3_SHAPE_ARMS = [
  B2D_BOX_ARM,
  B2D_POLYGON_ARM,
  B2D_CIRCLE_ARM,
  B2D_CAPSULE_ARM,
  B2D_V3_SEGMENT_ARM,
];
const B2D_V2_SHAPE_TS = B2D_V2_SHAPE_ARMS.join(" | ");
const B2D_V3_SHAPE_TS = B2D_V3_SHAPE_ARMS.join(" | ");
// The shape table a Box2D getter returns, one arm per kind that backend's
// PushShape (v2/script_box2d_fixture_v2.cpp, v3/script_box2d_shape_v3.cpp)
// writes, keyed by `type`, the one b2d.shape.SHAPE_TYPE_* constant it pushes.
// Neither writes `hx`, `hy` or `angle`, so a box reads back as the polygon arm.
// v3 writes a segment and a chain segment as SHAPE_TYPE_SEGMENT, the chain
// segment with its ghost vertices, so one arm covers both. The capsule's
// `center1`/`center2` come from script_box2d_shape_v3.cpp; the ref-doc prose
// never names them.
const B2D_READ_POLYGON_ARM = `{ type: ${B2D_SHAPE}.SHAPE_TYPE_POLYGON; vertices: Vector3[] }`;
const B2D_READ_CIRCLE_ARM = `{ type: ${B2D_SHAPE}.SHAPE_TYPE_CIRCLE; radius: number; center: Vector3 }`;
const B2D_READ_CHAIN_ARM = `{ type: ${B2D_SHAPE}.SHAPE_TYPE_CHAIN; vertices: Vector3[]; loop: boolean; prev_vertex?: Vector3; next_vertex?: Vector3 }`;
const B2D_READ_SEGMENT_ARM = `{ type: ${B2D_SHAPE}.SHAPE_TYPE_SEGMENT; v1: Vector3; v2: Vector3; v0?: Vector3; v3?: Vector3 }`;
const B2D_V2_READ_SHAPE_TS = [
  B2D_READ_POLYGON_ARM,
  B2D_READ_CIRCLE_ARM,
  B2D_V2_EDGE_ARM,
  B2D_READ_CHAIN_ARM,
].join(" | ");
const B2D_V3_READ_SHAPE_TS = [
  B2D_READ_POLYGON_ARM,
  B2D_READ_CIRCLE_ARM,
  B2D_CAPSULE_ARM,
  B2D_READ_SEGMENT_ARM,
].join(" | ");
const B2D_SCRIPTS = "gamesys/src/gamesys/scripts/box2d";
// The v2 CheckShapeDef's edge arm, which reads the ghost vertices.
const B2D_V2_SHAPE_BINDING: BindingPin = {
  file: `${B2D_SCRIPTS}/v2/script_box2d_shape_v2.cpp`,
  cFunction: "CheckShapeDef",
  contains:
    'out_shape->m_Edge.Set(v1, v2); out_shape->m_Edge.m_hasVertex0 = TryGetVec2Field(L, index, "v0", &out_shape->m_Edge.m_vertex0); out_shape->m_Edge.m_hasVertex3 = TryGetVec2Field(L, index, "v3", &out_shape->m_Edge.m_vertex3);',
};
// The v3 CheckShapeDef's capsule arm, which the v3 and full unions carry.
const B2D_V3_SHAPE_BINDING: BindingPin = {
  file: `${B2D_SCRIPTS}/v3/script_box2d_shape_v3.cpp`,
  cFunction: "CheckShapeDef",
  contains:
    'lua_getfield(L, index, "center1"); shape_def.m_Capsule.center1 = CheckVec2(L, -1, GetPhysicsScale()); lua_pop(L, 1); lua_getfield(L, index, "center2"); shape_def.m_Capsule.center2 = CheckVec2(L, -1, GetPhysicsScale());',
};
// The table a Box2D call reads its geometry from: `shape` when that field is not
// nil, else the table itself. Each backend's CheckShapeUpdateDef and the v3
// CheckShapeCreateDef take any non-nil `shape`, even `false`, as the wrapped
// geometry, so each bare arm keeps `shape` nil and the wrapper holds one of
// `arms`. The nil `shape` sits inside each arm, not in an intersection, so the
// result stays a union of plain tables whose fields the binding audit reads.
function bareOrWrappedShape(arms: readonly string[]): string {
  const bare = arms.map((arm) => {
    if (!arm.endsWith(" }")) throw new Error(`not an inline table type: ${arm}`);
    return `${arm.slice(0, -2)}; shape?: undefined }`;
  });
  return [...bare, `{ shape: ${arms.join(" | ")} }`].join(" | ");
}
// Each backend's CheckShapeUpdateDef, which its set_shape runs on the shape slot.
const B2D_V2_SHAPE_UPDATE_BINDING: BindingPin = {
  file: `${B2D_SCRIPTS}/v2/script_box2d_fixture_v2.cpp`,
  cFunction: "CheckShapeUpdateDef",
  opensWith:
    'luaL_checktype(L, index, LUA_TTABLE); lua_getfield(L, index, "shape"); if (lua_isnil(L, -1)) { lua_pop(L, 1); return CheckShapeDef(L, index, out_shape); } const b2Shape* shape = CheckShapeDef(L, -1, out_shape); lua_pop(L, 1); return shape;',
};
const B2D_V3_SHAPE_UPDATE_BINDING: BindingPin = {
  file: `${B2D_SCRIPTS}/v3/script_box2d_shape_v3.cpp`,
  cFunction: "CheckShapeUpdateDef",
  opensWith:
    'luaL_checktype(L, index, LUA_TTABLE); lua_getfield(L, index, "shape"); if (lua_isnil(L, -1)) { lua_pop(L, 1); return CheckShapeDef(L, index); } B2DShapeDef shape_def = CheckShapeDef(L, -1); lua_pop(L, 1); return shape_def;',
};
// The table b2d.body.create_shape takes, which the named
// b2d.ShapeCreateDefinition aliases too: the shape, bare or wrapped, and the
// shared material options, with a filter, when given, carrying all three members
// CheckFilterData reads. CheckShapeCreateDef raises "Shape user_data is not
// supported." on any non-nil `user_data`.
const B2D_V3_SHAPE_CREATE_TS = `(${bareOrWrappedShape(B2D_V3_SHAPE_ARMS)}) & { density?: number; friction?: number; restitution?: number; material?: number; sensor?: boolean; is_sensor?: boolean; filter?: { category_bits: number; mask_bits: number; group_index: number }; user_data?: undefined }`;
const B2D_V3_SHAPE_CREATE_BINDING: BindingPin = {
  file: `${B2D_SCRIPTS}/v3/script_box2d_shape_v3.cpp`,
  cFunction: "CheckShapeCreateDef",
  opensWith:
    'luaL_checktype(L, index, LUA_TTABLE); b2ShapeDef shape_create_def = b2DefaultShapeDef(); lua_getfield(L, index, "shape"); if (lua_isnil(L, -1)) { lua_pop(L, 1); *out_shape_def = CheckShapeDef(L, index); } else { *out_shape_def = CheckShapeDef(L, -1); lua_pop(L, 1); }',
  contains:
    'lua_getfield(L, index, "user_data"); if (!lua_isnil(L, -1)) { luaL_error(L, "Shape user_data is not supported."); return; }',
};
// v2/script_box2d_fixture_v2.cpp:CheckFixtureDef, which reads the shape and the
// fixture options and raises "Fixture user_data is not supported." on any
// non-nil `user_data`.
const B2D_FIXTURE_DEFINITION_BINDING: BindingPin = {
  file: `${B2D_SCRIPTS}/v2/script_box2d_fixture_v2.cpp`,
  cFunction: "CheckFixtureDef",
  opensWith:
    'luaL_checktype(L, index, LUA_TTABLE); b2FixtureDef fixture_def; lua_getfield(L, index, "shape"); fixture_def.shape = CheckShapeDef(L, -1, out_shape); lua_pop(L, 1); TryGetNumberField(L, index, "friction", &fixture_def.friction); TryGetNumberField(L, index, "restitution", &fixture_def.restitution); TryGetNumberField(L, index, "density", &fixture_def.density); bool sensor = fixture_def.isSensor; bool has_sensor = TryGetBooleanField(L, index, "sensor", &sensor); if (!has_sensor) { TryGetBooleanField(L, index, "is_sensor", &sensor); }',
  contains:
    'lua_getfield(L, index, "user_data"); if (!lua_isnil(L, -1)) { luaL_error(L, "Fixture user_data is not supported."); return; }',
};
// A world query's shape on an overload no backend is tagged on.
const B2D_SHAPE_DEFINITION: TableSlotCuration = {
  kind: "verbatim",
  ts: B2D_SHAPE_DEFINITION_TS,
  binding: B2D_V3_SHAPE_BINDING,
};
// A world query's shape on each backend. From 1.13.2 the ref-doc spells the
// slot as the `b2d.shape.definition` typedef, which carries no per-backend union.
const B2D_V2_QUERY_SHAPE: TableSlotCuration = {
  kind: "verbatim",
  ts: B2D_V2_SHAPE_TS,
  binding: B2D_V2_SHAPE_BINDING,
  retypedUpstream: ["b2d.shape.definition"],
};
const B2D_V3_QUERY_SHAPE: TableSlotCuration = {
  kind: "verbatim",
  ts: B2D_V3_SHAPE_TS,
  binding: B2D_V3_SHAPE_BINDING,
  retypedUpstream: ["b2d.shape.definition"],
};
// A fixture info entry (index/type/sensor/density/friction/restitution/child_count).
const B2D_FIXTURE_INFO_FIELDS: readonly TableField[] = [
  { name: "index", types: ["number"] },
  { name: "type", types: ["number"] },
  { name: "sensor", types: ["boolean"] },
  { name: "density", types: ["number"] },
  { name: "friction", types: ["number"] },
  { name: "restitution", types: ["number"] },
  { name: "child_count", types: ["number"] },
];
// The world v2 PushFixtureInfo an overlap query pushes per hit.
const B2D_WORLD_FIXTURE_INFO_BINDING: BindingPin = {
  file: `${B2D_SCRIPTS}/v2/script_box2d_world_v2.cpp`,
  cFunction: "PushFixtureInfo",
  contains:
    'lua_pushinteger(L, fixture->GetType()); lua_setfield(L, -2, "type"); lua_pushboolean(L, fixture->IsSensor()); lua_setfield(L, -2, "sensor"); lua_pushnumber(L, fixture->GetDensity()); lua_setfield(L, -2, "density"); lua_pushnumber(L, fixture->GetFriction()); lua_setfield(L, -2, "friction"); lua_pushnumber(L, fixture->GetRestitution()); lua_setfield(L, -2, "restitution"); lua_pushinteger(L, fixture->GetShape()->GetChildCount()); lua_setfield(L, -2, "child_count");',
};
// A shape info entry: only `shape_id` is documented ("Each entry includes
// shape_id"); other members are engine-internal and left untyped. The v3
// PushShapeInfo sets it with PushShapeId, which pushes a b2Shape handle.
const B2D_SHAPE_INFO_FIELDS: readonly TableField[] = [{ name: "shape_id", types: ["b2Shape"] }];
const B2D_SHAPE_INFO_BINDING: BindingPin = {
  file: `${B2D_SCRIPTS}/v3/script_box2d_body_v3.cpp`,
  cFunction: "PushShapeInfo",
  contains: 'PushShapeId(L, shape); lua_setfield(L, -2, "shape_id");',
};
// mass properties: mass/inertia scalars plus the local-space center point.
const B2D_MASS_DATA_FIELDS: readonly TableField[] = [
  { name: "mass", types: ["number"] },
  { name: "center", types: ["vector3"] },
  { name: "inertia", types: ["number"] },
];
// an AABB corner pair.
const B2D_AABB_FIELDS: readonly TableField[] = [
  { name: "lower", types: ["vector3"] },
  { name: "upper", types: ["vector3"] },
];
// a broad-phase query filter. group_index is optional on the query side.
const B2D_QUERY_FILTER_FIELDS: readonly TableField[] = [
  { name: "category_bits", types: ["number"] },
  { name: "mask_bits", types: ["number"] },
  { name: "group_index", types: ["number"], optional: true },
];
// the fixture filter data: category/mask bits plus a group index (all documented).
const B2D_FILTER_DATA_FIELDS: readonly TableField[] = [
  { name: "category_bits", types: ["number"] },
  { name: "mask_bits", types: ["number"] },
  { name: "group_index", types: ["number"] },
];
// the mover filter: category/mask bits only (no group index).
const B2D_MOVER_FILTER_FIELDS: readonly TableField[] = [
  { name: "category_bits", types: ["number"] },
  { name: "mask_bits", types: ["number"] },
];
// tree traversal stats reported by a broad-phase query.
const B2D_QUERY_STATS_FIELDS: readonly TableField[] = [
  { name: "node_visits", types: ["number"] },
  { name: "leaf_visits", types: ["number"] },
];
// a mover capsule.
const B2D_CAPSULE_FIELDS: readonly TableField[] = [
  { name: "center1", types: ["vector3"] },
  { name: "center2", types: ["vector3"] },
  { name: "radius", types: ["number"] },
];
// a raycast/shapecast hit entry.
const B2D_CAST_HIT_FIELDS: readonly TableField[] = [
  { name: "fixture", types: ["number"] },
  { name: "shape", types: ["number"] },
  { name: "point", types: ["vector3"] },
  { name: "normal", types: ["vector3"] },
  { name: "fraction", types: ["number"] },
];

// The physics shape record, shared by `physics.get_shape`'s return and
// `physics.set_shape`'s cross-referencing `table` param. The ref-doc describes
// it as one `<dl>` for the common `type` field followed by one `<dl>` per shape
// kind (sphere: `diameter`; box: `dimensions`; capsule: `diameter` + `height`),
// which parseTableFields flattens into a single list — emitting `diameter`
// twice. Field order is the doc's first-occurrence order, and every
// kind-specific field is optional because only one kind's fields are present
// per value.
const PHYSICS_SHAPE_TABLE_FIELDS: readonly TableField[] = [
  { name: "type", types: ["number"] },
  { name: "diameter", types: ["number"], optional: true },
  { name: "dimensions", types: ["vector3"], optional: true },
  { name: "height", types: ["number"], optional: true },
];
// The same record as `physics.set_shape` takes it: script_physics.cpp:
// Physics_SetShape reads `type` and then each field its kind needs with
// luaL_checknumber or CheckVector3, so each kind is its own arm.
const PHYSICS_SHAPE_DEFINITION_TS = [
  "{ type: typeof physics.SHAPE_TYPE_SPHERE; diameter: number }",
  "{ type: typeof physics.SHAPE_TYPE_BOX; dimensions: Vector3 }",
  "{ type: typeof physics.SHAPE_TYPE_CAPSULE; diameter: number; height: number }",
].join(" | ");
const PHYSICS_SHAPE_DEFINITION_BINDING: BindingPin = {
  file: "gamesys/src/gamesys/scripts/script_physics.cpp",
  cFunction: "Physics_SetShape",
  contains:
    'lua_getfield(L, -1, "type"); shape_info.m_Type = (dmPhysicsDDF::CollisionShape::Type) luaL_checkinteger(L, -1); lua_pop(L, 1); if (shape_info.m_Type == dmPhysicsDDF::CollisionShape::TYPE_SPHERE) { lua_getfield(L, -1, "diameter"); shape_info.m_SphereDiameter = luaL_checknumber(L, -1);',
};

// The object arm of a table slot that also takes a keyed map: any plain table
// except TSTL's `LuaMap`/`LuaTable`/`LuaSet` wrappers, which all carry
// `__tstlIterable`. `PlainTable` alone admits every wrapper whatever its key and
// value types, so this arm sends a wrapper to the slot's `LuaPairsIterable` arm,
// while an object literal, an interface-typed value or an array still passes.
const PLAIN_OBJECT_TS = "(PlainTable & { readonly __tstlIterable?: never })";

// A spawn-time property table, as gameobject_props_lua.cpp:
// PropertyContainerCreateFromLua reads it: it walks the table with lua_next,
// skips a key `lua_isstring` rejects (a `hash("speed")` key is dropped with no
// error), and returns no container at all for a value GetPropertyType maps to
// PROPERTY_TYPE_MATRIX4 or PROPERTY_TYPE_COUNT (a matrix, table or function), so
// the object spawns with none of its properties. The binding only reads the
// table, so the map arm is `LuaPairsIterable`, covariant in key and value: a
// `ReadonlyLuaMap` is contravariant in its key through `get`.
const SPAWN_PROPERTIES_TS = `LuaPairsIterable<string, number | boolean | string | Hash | Url | Vector3 | Vector4 | Quaternion> | ${PLAIN_OBJECT_TS}`;
// GetPropertyType's string arm. Before 1.13.2 it has none, so a string value
// falls to PROPERTY_TYPE_COUNT and the object spawns with no properties; the
// curation applies only where the arm exists.
const SPAWN_PROPERTIES_BINDING: BindingPin = {
  file: "gameobject/src/gameobject/gameobject_props_lua.cpp",
  cFunction: "GetPropertyType",
  contains:
    "case LUA_TNUMBER: return PROPERTY_TYPE_NUMBER; case LUA_TBOOLEAN: return PROPERTY_TYPE_BOOLEAN; case LUA_TSTRING: return PROPERTY_TYPE_TEXT;",
};

// The table sys.save and sys.serialize take: script_table.cpp raises "keys in
// table must be of type number, string or hash" for any other key, and stores
// any Lua value.
const SERIALIZED_TABLE_TS = `LuaPairsIterable<string | number | Hash, unknown> | ${PLAIN_OBJECT_TS}`;
// The transaction table the iap.set_listener callback receives, named from inside
// the module, which an extension declares as `declare module "iap"`.
const IAP_LISTENER_TRANSACTION_TS = "Parameters<Parameters<typeof set_listener>[0]>[1]";

const SERIALIZED_TABLE_BINDING: BindingPin = {
  file: "script/src/script_table.cpp",
  cFunction: "DoCheckTable",
  contains:
    'if (key_type != LUA_TSTRING && key_type != LUA_TNUMBER && !key_hash) { table_stack.SetCapacity(0); luaL_error(L, "keys in table must be of type number, string or hash (found %s)", lua_typename(L, key_type)); }',
};

// Every field UnpackConnectJointParams reads, across the joint-type switch arms,
// in the order of 1.13.2's `physics.JointProperties`. Each is optional: a field
// the call omits keeps its default.
const JOINT_PROPERTIES_FIELDS: readonly TableField[] = [
  { name: "collide_connected", types: ["boolean"], optional: true },
  { name: "length", types: ["number"], optional: true },
  { name: "frequency", types: ["number"], optional: true },
  { name: "damping", types: ["number"], optional: true },
  { name: "max_length", types: ["number"], optional: true },
  { name: "local_axis_a", types: ["vector3"], optional: true },
  { name: "reference_angle", types: ["number"], optional: true },
  { name: "lower_angle", types: ["number"], optional: true },
  { name: "upper_angle", types: ["number"], optional: true },
  { name: "lower_translation", types: ["number"], optional: true },
  { name: "upper_translation", types: ["number"], optional: true },
  { name: "max_motor_torque", types: ["number"], optional: true },
  { name: "max_motor_force", types: ["number"], optional: true },
  { name: "motor_speed", types: ["number"], optional: true },
  { name: "enable_limit", types: ["boolean"], optional: true },
  { name: "enable_motor", types: ["boolean"], optional: true },
];
const JOINT_PROPERTIES_BINDING: BindingPin = {
  file: "gamesys/src/gamesys/scripts/script_physics.cpp",
  cFunction: "UnpackConnectJointParams",
  contains:
    'UnpackBoolParam(L, table_index, "collide_connected", params.m_CollideConnected); switch (type) { case dmPhysics::JOINT_TYPE_SPRING: UnpackFloatParam(L, table_index, "length"',
};

export const TABLE_SLOT_CURATIONS: ReadonlyMap<string, TableSlotCuration> = new Map<
  string,
  TableSlotCuration
>([
  // buffer.create's `declaration` is "a table where each entry (table) describes
  // a stream", and upstream's example passes a list of stream records whose
  // `type` is a buffer.VALUE_TYPE_* constant.
  [
    "buffer.create:param:declaration",
    {
      refDoc: { contains: "A table where each entry (table) describes a stream" },
      kind: "array-object",
      fields: [
        { name: "name", types: ["hash", "string"] },
        { name: "type", types: ["constant"], tsType: "buffer.ValueType" },
        { name: "count", types: ["number"] },
      ],
    },
  ],
  // collectionfactory.create's `properties` is keyed by "game object ids (hash)":
  // CollectionFactoryComp_Create walks it with lua_next and reads each key with
  // `dmScript::CheckHash`, which raises on a string, so the instance layer takes
  // a `hash("/go")` key only. It only reads the map, so `ReadonlyLuaMap` keeps it
  // covariant in its value. Each instance table goes through the same property
  // parser as factory.create's `properties`, so both rest on its string arm.
  [
    "collectionfactory.create:param:properties",
    {
      kind: "verbatim",
      ts: `ReadonlyLuaMap<Hash, ${SPAWN_PROPERTIES_TS}>`,
      retypedUpstream: ["table<hash, table<string|hash, any>>"],
      binding: SPAWN_PROPERTIES_BINDING,
    },
  ],
  [
    "collectionfactory.create:return:ids",
    {
      refDoc: {
        contains:
          "contains a key for each game object id (hash), as addressed if the collection file was top level, and the corresponding spawned instance id (hash) as value",
      },
      kind: "mapping",
      key: "hash",
      value: "hash",
    },
  ],
  [
    "factory.create:param:properties",
    {
      kind: "verbatim",
      ts: SPAWN_PROPERTIES_TS,
      retypedUpstream: ["table<string|hash, any>"],
      binding: SPAWN_PROPERTIES_BINDING,
    },
  ],
  // go.delete's "table of id's": gameobject_script.cpp:DeleteGOTable walks any
  // table with lua_next and resolves each value with ResolveURL, so the id table
  // collectionfactory.create returns deletes as it is. 1.13.2 retypes the slot
  // to an id array, which still rejects that table.
  [
    "go.delete:param:id",
    {
      kind: "array",
      element: ["string", "hash", "url"],
      pairs: true,
      retypedUpstream: ["(string|hash|url)[]"],
      binding: {
        file: "gameobject/src/gameobject/gameobject_script.cpp",
        cFunction: "DeleteGOTable",
        contains:
          "lua_pushnil(L); while (lua_next(L, 1)) { dmMessage::URL receiver; dmScript::ResolveURL(L, -1, &receiver, 0x0);",
      },
    },
  ],
  // font.get_info's `info` return is a `<dl>` with `path: hash` and a nested
  // `fonts` field whose `<dd>` is itself a `<dl>` (`path: string`, `path_hash:
  // hash`). parseTableFields flattens the inner `<dl>` to the top level, which
  // duplicates the `path` key and bares `fonts` to Record; this curation replaces
  // the whole mis-parsed field list with the faithful shape (a nested isList
  // object), recovering the array and removing the duplicate key.
  [
    "font.get_info:return:info",
    {
      refDoc: {
        contains:
          "An array of associated font (e.g. .ttf) files. Each item is a table that contains",
      },
      kind: "object",
      fields: [
        { name: "path", types: ["hash"] },
        {
          name: "fonts",
          types: ["table"],
          isList: true,
          fields: [
            { name: "path", types: ["string"] },
            { name: "path_hash", types: ["hash"] },
          ],
        },
      ],
    },
  ],
  // iap.finish and iap.acknowledge take "the transaction table parameter as
  // supplied in listener callback", so each is typed as the transaction the
  // iap.set_listener callback receives, and accepts it as it is.
  [
    "iap.finish:param:transaction",
    {
      refDoc: { contains: "transaction table parameter as supplied in listener callback" },
      kind: "verbatim",
      ts: IAP_LISTENER_TRANSACTION_TS,
    },
  ],
  [
    "iap.acknowledge:param:transaction",
    {
      refDoc: { contains: "transaction table parameter as supplied in listener callback" },
      kind: "verbatim",
      ts: IAP_LISTENER_TRANSACTION_TS,
    },
  ],
  // script_liveupdate.cpp:Resource_GetMounts pushes each mount's name as a hash
  // from 1.13.0; 1.12.4 pushes the string, so it keeps upstream's table.
  [
    "liveupdate.get_mounts:return:mounts",
    {
      kind: "array-object",
      fields: [
        { name: "name", types: ["hash"] },
        { name: "uri", types: ["string"] },
        { name: "priority", types: ["number"] },
      ],
      binding: {
        file: "liveupdate/src/script_liveupdate.cpp",
        cFunction: "Resource_GetMounts",
        contains: 'dmScript::PushHash(L, info.m_NameHash); lua_setfield(L, -2, "name");',
      },
    },
  ],
  [
    "model.get_aabb:return:aabb",
    {
      refDoc: { contains: "return vmath.vector3(0,0,0) for min and max fields" },
      kind: "object",
      fields: [
        { name: "min", types: ["vector3"] },
        { name: "max", types: ["vector3"] },
      ],
    },
  ],
  [
    "model.get_mesh_aabb:return:aabb",
    {
      refDoc: {
        contains:
          "AABB information return as a table with min and max fields, where min and max has type vmath.vector3",
      },
      kind: "mapping",
      key: "hash",
      value: [
        { name: "min", types: ["vector3"] },
        { name: "max", types: ["vector3"] },
      ],
    },
  ],
  [
    "physics.raycast_async:param:groups",
    {
      refDoc: {
        contains: "a lua table containing the hashed groups for which to test collisions against",
      },
      kind: "array",
      element: "hash",
    },
  ],
  [
    "socket.select:param:recvt",
    {
      refDoc: { contains: "array with the sockets to test for characters available for reading" },
      kind: "array",
      element: SOCKET_HANDLE_TOKENS,
    },
  ],
  [
    "socket.select:param:sendt",
    {
      refDoc: {
        contains:
          "array with sockets that are watched to see if it is OK to immediately write on them",
      },
      kind: "array",
      element: SOCKET_HANDLE_TOKENS,
    },
  ],
  [
    "socket.select:return:sockets_r",
    {
      refDoc: { contains: "a list with the sockets ready for reading" },
      kind: "array",
      element: SOCKET_HANDLE_TOKENS,
      retypedUpstream: ["table<integer|socket_selectable, socket_selectable|integer>"],
    },
  ],
  [
    "socket.select:return:sockets_w",
    {
      refDoc: { contains: "a list with the sockets ready for writing" },
      kind: "array",
      element: SOCKET_HANDLE_TOKENS,
      retypedUpstream: ["table<integer|socket_selectable, socket_selectable|integer>"],
    },
  ],
  [
    "tilemap.get_tile_info:return:tile_info",
    {
      refDoc: { contains: "index = 0, -- h_flip = false, -- v_flip = true, -- rotate_90 = false" },
      kind: "object",
      fields: [
        { name: "index", types: ["number"] },
        { name: "h_flip", types: ["boolean"] },
        { name: "v_flip", types: ["boolean"] },
        { name: "rotate_90", types: ["boolean"] },
      ],
    },
  ],
  // tilemap.get_tiles returns a sparse table of rows iterated `tiles[row][col]`,
  // the keys being tile positions offset by tilemap.get_bounds() (not a dense
  // 0..n run). The faithful shape is the nested LuaMap idiom
  // `LuaMap<number, LuaMap<number, number>>` — the keys are plain `number` tile
  // positions, not a branded `Hash`, and a non-string-keyed Lua table is `LuaMap`,
  // never a `Record` (which would imply a dense index object).
  [
    "tilemap.get_tiles:return:tiles",
    {
      refDoc: { contains: "You can iterate it using tiles[row_index][column_index]" },
      kind: "mapping",
      key: "number",
      value: { key: "number", value: "number" },
    },
  ],
  // resource.get_text_metrics's `metrics` return is an untyped name-only <ul>
  // (width/height/max_ascent/max_descent, no <span class="type"> and no See
  // cross-reference), so parseTableFields recovers nothing and the whole slot
  // collapses to Record. The four fields are font metrics in pixels, i.e.
  // `number`; as a return-table object curation they are required.
  [
    "resource.get_text_metrics:return:metrics",
    {
      refDoc: {
        contains: "a table with the following fields: width height max_ascent max_descent",
      },
      kind: "object",
      fields: [
        { name: "width", types: ["number"] },
        { name: "height", types: ["number"] },
        { name: "max_ascent", types: ["number"] },
        { name: "max_descent", types: ["number"] },
      ],
    },
  ],
  // resource.get_render_target_info's return `<dl>` writes one key as
  // `<dt>'attachments'</dt>` — quoted rather than wrapped in `<code>` — so
  // TABLE_FIELD drops it and parseTableFields hoists the seven per-attachment
  // fields to the top level, contradicting the `info.attachments[0].handle`
  // access in the doc's own `@example`. Same shape and same remedy as
  // font.get_info:return:info above: replace the mis-parsed field list with the
  // faithful nested isList object. `texture` is documented "only available if
  // the render target passed in is a resource", hence optional.
  [
    "resource.get_render_target_info:return:table",
    {
      refDoc: {
        contains: "a table of attachments, where each attachment contains the following entries",
      },
      kind: "object",
      fields: [
        { name: "handle", types: ["number"] },
        {
          name: "attachments",
          types: ["table"],
          isList: true,
          fields: [
            { name: "handle", types: ["number"] },
            { name: "width", types: ["number"] },
            { name: "height", types: ["number"] },
            { name: "depth", types: ["number"] },
            { name: "mipmaps", types: ["number"] },
            { name: "type", types: ["number"] },
            { name: "buffer_type", types: ["number"] },
            { name: "texture", types: ["hash"], optional: true },
          ],
        },
      ],
    },
  ],
  // profiler.view_recorded_frame's `frame_index` is a typed `<ul>` "specify one
  // of the following": `distance` and `frame`, both numeric frame offsets. The
  // <li> items carry no `<span class="type">`, so parseTableFields recovers
  // nothing and the slot collapses to Record. As a param option bag both fields
  // are optional (the caller supplies one), which the param-side `?` flag emits.
  [
    "profiler.view_recorded_frame:param:frame_index",
    {
      refDoc: { contains: "a table where you specify one of the following parameters" },
      kind: "object",
      fields: [
        { name: "distance", types: ["number"] },
        { name: "frame", types: ["number"] },
      ],
    },
  ],
  // collectionproxy.get_resources returns "the resources, or an empty list", a
  // homogeneous list of resource paths (prose only, no field list), each a
  // hexadecimal string: script_collectionproxy.cpp:GetResourceHashCallback pushes
  // every entry with lua_pushlstring.
  [
    "collectionproxy.get_resources:return:resources",
    {
      refDoc: {
        contains:
          "Each entry is a hexadecimal string that represents the data of the specific resource.",
      },
      kind: "array",
      element: "string",
    },
  ],
  // render.predicate's `tags` is "table of tags ... can be of either hash or
  // string type", a homogeneous array whose element is the string|hash union.
  [
    "render.predicate:param:tags",
    {
      refDoc: { contains: "The tags can be of either hash or string type" },
      kind: "array",
      element: ["string", "hash"],
    },
  ],
  // render.clear's `buffers` maps the graphics.BUFFER_TYPE_* constants its doc
  // names as keys to their clear value: vector4 for the color buffer, number for
  // depth/stencil. Both sides are union tokens the mapping string branch splits,
  // so the key emits the three branded constants and the value `number | Vector4`.
  // The key set is a CONSTANT_UNION_ALIASES row, so the signature carries the
  // `render.ClearBufferKey` alias rather than the three branded arms.
  [
    "render.clear:param:buffers",
    {
      refDoc: {
        contains:
          "table with keys specifying which buffers to clear and values set to clear values",
      },
      retypedUpstream: ["table<graphics.BUFFER_TYPE, number|vector4>"],
      kind: "mapping",
      key: "graphics.BUFFER_TYPE_COLOR0_BIT | graphics.BUFFER_TYPE_DEPTH_BIT | graphics.BUFFER_TYPE_STENCIL_BIT",
      value: "number | vector4",
    },
  ],
  // physics.create_joint and physics.set_joint_properties both declare
  // `properties` as a joint-type-specific table, and both hand it to
  // UnpackConnectJointParams, which reads `collide_connected` and then the
  // fields of the joint's type. The parser recovers only `collide_connected`
  // from the top-level param docs. 1.13.2 declares the same set as
  // `physics.JointProperties`, so these curations apply only to earlier targets.
  [
    "physics.create_joint:param:properties",
    { binding: JOINT_PROPERTIES_BINDING, kind: "object", fields: JOINT_PROPERTIES_FIELDS },
  ],
  [
    "physics.set_joint_properties:param:properties",
    { binding: JOINT_PROPERTIES_BINDING, kind: "object", fields: JOINT_PROPERTIES_FIELDS },
  ],
  // compute/material shader-constant, sampler, and vertex-attribute setters take
  // "a table keyed by <name> with args tables as values": the `<dl>` documents
  // the *value* shape, keyed by an arbitrary constant/sampler/attribute name.
  // The keyed-object curation re-keys the parser-recovered args fields as
  // `Record<string, { … }>`, restoring the keyed-by-name layer a flat object
  // curation drops — so the documented `{ tint: { value: … } }` call compiles.
  [
    "compute.set_constants:param:constants",
    {
      refDoc: { contains: "A table keyed by constant name with args tables as values" },
      kind: "keyed-object",
    },
  ],
  [
    "compute.set_samplers:param:samplers",
    {
      refDoc: { contains: "A table keyed by sampler name with args tables as values" },
      kind: "keyed-object",
    },
  ],
  [
    "material.set_constants:param:constants",
    {
      refDoc: { contains: "A table keyed by constant name with args tables as values" },
      kind: "keyed-object",
    },
  ],
  [
    "material.set_samplers:param:samplers",
    {
      refDoc: { contains: "A table keyed by sampler name with args tables as values" },
      kind: "keyed-object",
    },
  ],
  [
    "material.set_vertex_attributes:param:attributes",
    {
      refDoc: { contains: "A table keyed by vertex attribute name with args tables as values" },
      kind: "keyed-object",
    },
  ],
  // compute/material texture setters take "a table keyed by sampler name with
  // texture resources as values" — a name-keyed map to a resource-path hash.
  [
    "compute.set_textures:param:textures",
    {
      refDoc: { contains: "A table keyed by sampler name with texture resources as values." },
      kind: "mapping",
      key: "string",
      value: "hash",
    },
  ],
  [
    "material.set_textures:param:textures",
    {
      refDoc: { contains: "A table keyed by sampler name with texture resources as values." },
      kind: "mapping",
      key: "string",
      value: "hash",
    },
  ],
  // model blend weights are a numeric Lua array ("array of weight values"), not
  // an opaque record; get returns the array, set takes it (optional on the param
  // side — omitting it resets the weights).
  [
    "model.get_blend_weights:return:weights",
    { refDoc: { contains: "array of weight values" }, kind: "array", element: "number" },
  ],
  [
    "model.set_blend_weights:param:weights",
    {
      refDoc: { contains: "array of weight values (1-based indices)" },
      kind: "array",
      element: "number",
    },
  ],
  // graphics adapter inspection. get_engine_adapters returns "array of adapter
  // family name strings"; get_adapter_info returns a documented object whose
  // `limits` sub-table is a flat number map, `extensions` a string array, and
  // `features` an array of graphics.CONTEXT_FEATURE_* ids (numbers). The
  // `limits`/`extensions`/`features` shapes live in codehilite blocks the parser
  // cannot read, so the whole object is curated from the prose field list.
  [
    "graphics.get_engine_adapters:return:adapters",
    {
      refDoc: { contains: "array of adapter family name strings" },
      kind: "array",
      element: "string",
    },
  ],
  [
    "graphics.get_adapter_info:return:info",
    {
      refDoc: { contains: "table with the following fields: family string adapter family name" },
      kind: "object",
      fields: [
        { name: "family", types: ["string"] },
        { name: "version_major", types: ["number"] },
        { name: "version_minor", types: ["number"] },
        {
          name: "limits",
          types: ["table"],
          fields: [
            { name: "max_texture_size_2d", types: ["number"] },
            { name: "max_texture_size_3d", types: ["number"] },
            { name: "max_texture_size_cube", types: ["number"] },
            { name: "max_texture_array_layers", types: ["number"] },
            { name: "max_framebuffer_width", types: ["number"] },
            { name: "max_framebuffer_height", types: ["number"] },
            { name: "max_color_attachments", types: ["number"] },
            { name: "max_samplers_per_stage", types: ["number"] },
            { name: "max_textures_per_stage", types: ["number"] },
            { name: "max_vertex_attributes", types: ["number"] },
            { name: "max_vertex_buffers", types: ["number"] },
            { name: "max_compute_workgroup_size_x", types: ["number"] },
            { name: "max_compute_workgroup_size_y", types: ["number"] },
            { name: "max_compute_workgroup_size_z", types: ["number"] },
            { name: "max_compute_workgroup_invocations", types: ["number"] },
            { name: "max_compute_shared_memory_size", types: ["number"] },
            { name: "max_uniform_buffer_range", types: ["number"] },
            { name: "max_storage_buffer_range", types: ["number"] },
          ],
        },
        { name: "extensions", types: ["table"], tsType: "string[]" },
        { name: "features", types: ["table"], tsType: "number[]" },
      ],
    },
  ],
  // ---- Box2D (b2d.*) curated table shapes ----------------------------------
  // All field names come from the ref-doc prose; genuinely-undocumented slots
  // (chain/shape/explosion definitions, contact/plane/profile/counter structs)
  // are per-slot-arbitrary via ARBITRARY_TABLE_SLOT_KEYS, not curated here.
  //
  // b2d root: version info table.
  [
    "b2d.get_version:return:info",
    {
      refDoc: { contains: "version info with fields version, major, middle, and minor" },
      kind: "object",
      fields: [
        { name: "version", types: ["number"] },
        { name: "major", types: ["number"] },
        { name: "middle", types: ["number"] },
        { name: "minor", types: ["number"] },
      ],
    },
  ],
  // b2d.body
  [
    "b2d.body.compute_aabb:return:aabb",
    {
      refDoc: { contains: "table with lower and upper vector3 fields" },
      kind: "object",
      fields: B2D_AABB_FIELDS,
    },
  ],
  [
    "b2d.body.create_fixture:param:definition",
    {
      retypedUpstream: ["b2d.fixture_definition"],
      kind: "object",
      fields: [
        { name: "shape", types: ["table"], tsType: B2D_V2_SHAPE_TS },
        { name: "friction", types: ["number"] },
        { name: "restitution", types: ["number"] },
        { name: "density", types: ["number"] },
        { name: "sensor", types: ["boolean"] },
        // v2/script_box2d_fixture_v2.cpp:CheckFixtureDef reads is_sensor when
        // sensor is absent.
        { name: "is_sensor", types: ["boolean"] },
        { name: "filter", types: ["table"], fields: [...B2D_FILTER_DATA_FIELDS] },
        { name: "user_data", types: ["nil"], tsType: "undefined" },
      ],
      binding: B2D_FIXTURE_DEFINITION_BINDING,
    },
  ],
  // The creation-time definitions the v3 bindings document in their C++ doc
  // comments rather than the ref-doc: Body_CreateChain
  // (v3/script_box2d_chain_v3.cpp), CheckShapeCreateDef
  // (v3/script_box2d_shape_v3.cpp) and World_Explode
  // (v3/script_box2d_world_v3.cpp).
  [
    "b2d.body.create_chain:param:definition",
    {
      kind: "object",
      fields: [
        { name: "vertices", types: ["table"], tsType: "Vector3[]" },
        { name: "loop", types: ["boolean"] },
        { name: "prev_vertex", types: ["vector3"] },
        { name: "next_vertex", types: ["vector3"] },
        { name: "friction", types: ["number"] },
        { name: "restitution", types: ["number"] },
        { name: "material", types: ["number"] },
        { name: "filter", types: ["table"], fields: [...B2D_FILTER_DATA_FIELDS] },
        { name: "enable_sensor_events", types: ["boolean"] },
      ],
      binding: {
        file: `${B2D_SCRIPTS}/v3/script_box2d_chain_v3.cpp`,
        cFunction: "Body_CreateChain",
        contains:
          'dmArray<b2Vec2> vertices; lua_getfield(L, definition_index, "vertices"); CheckVerticesTable(L, -1, loop ? 4 : 2, &vertices); lua_pop(L, 1);',
      },
    },
  ],
  [
    "b2d.body.create_shape:param:definition",
    {
      retypedUpstream: ["b2d.shape_create_definition"],
      kind: "verbatim",
      ts: B2D_V3_SHAPE_CREATE_TS,
      binding: B2D_V3_SHAPE_CREATE_BINDING,
    },
  ],
  [
    "b2d.world.explode:param:definition",
    {
      kind: "object",
      fields: [
        { name: "position", types: ["vector3"] },
        { name: "radius", types: ["number"] },
        { name: "falloff", types: ["number"] },
        { name: "impulse_per_length", types: ["number"] },
        { name: "mask_bits", types: ["number"] },
      ],
      binding: {
        file: `${B2D_SCRIPTS}/v3/script_box2d_world_v3.cpp`,
        cFunction: "World_Explode",
        contains:
          'lua_getfield(L, 2, "position"); def.position = CheckVec2(L, -1, GetPhysicsScale()); lua_pop(L, 1); lua_getfield(L, 2, "radius"); def.radius = luaL_checknumber(L, -1) * GetPhysicsScale();',
      },
    },
  ],
  [
    "b2d.body.create_fixture:return:fixture",
    {
      refDoc: {
        contains:
          "fixture info table with index, type, sensor, density, friction, restitution, and child_count",
      },
      kind: "object",
      fields: B2D_FIXTURE_INFO_FIELDS,
    },
  ],
  [
    "b2d.body.create_chain:return:segments",
    { kind: "array-object", fields: B2D_SHAPE_INFO_FIELDS, binding: B2D_SHAPE_INFO_BINDING },
  ],
  [
    "b2d.body.get_fixtures:return:fixtures",
    {
      refDoc: {
        contains:
          "array of fixture info tables with index, type, sensor, density, friction, restitution, and child_count",
      },
      kind: "array-object",
      fields: B2D_FIXTURE_INFO_FIELDS,
    },
  ],
  // get_joints returns an array of b2Joint handles: PushJoint pushes userdata.
  [
    "b2d.body.get_joints:return:joints",
    {
      kind: "array",
      element: "b2Joint",
      binding: {
        file: `${B2D_SCRIPTS}/v3/script_box2d_body_v3.cpp`,
        cFunction: "Body_GetJoints",
        contains: "PushJoint(L, joints[i], collection); lua_rawseti(L, -2, joint_index);",
      },
    },
  ],
  [
    "b2d.body.get_mass_data:return:data",
    {
      refDoc: { contains: "table with mass, center in local coordinates, and inertia." },
      kind: "object",
      fields: B2D_MASS_DATA_FIELDS,
    },
  ],
  [
    "b2d.body.set_mass_data:param:data",
    {
      refDoc: { contains: "table with mass, center in local coordinates, and inertia." },
      kind: "object",
      fields: B2D_MASS_DATA_FIELDS,
    },
  ],
  [
    "b2d.body.get_shapes:return:shapes",
    {
      refDoc: { contains: "a table of shape info entries. Each entry includes shape_id" },
      kind: "array-object",
      fields: B2D_SHAPE_INFO_FIELDS,
    },
  ],
  [
    "b2d.body.get_transform:return:transform",
    {
      refDoc: { contains: "table with position and angle in radians." },
      kind: "object",
      fields: [
        { name: "position", types: ["vector3"] },
        { name: "angle", types: ["number"] },
      ],
    },
  ],
  // b2d.chain
  [
    "b2d.chain.get_segments:return:segments",
    {
      refDoc: {
        contains:
          "array of shape info tables for the chain segments. Each entry includes shape_id.",
      },
      kind: "array-object",
      fields: B2D_SHAPE_INFO_FIELDS,
    },
  ],
  // b2d.fixture
  [
    "b2d.fixture.get_aabb:return:aabb",
    { refDoc: { contains: "table with lower and upper" }, kind: "object", fields: B2D_AABB_FIELDS },
  ],
  [
    "b2d.fixture.get_filter_data:return:filter",
    {
      refDoc: { contains: "table with category_bits, mask_bits, and group_index" },
      kind: "object",
      fields: B2D_FILTER_DATA_FIELDS,
    },
  ],
  [
    "b2d.fixture.set_filter_data:param:filter",
    {
      refDoc: { contains: "table with category_bits, mask_bits, and group_index" },
      kind: "object",
      fields: B2D_FILTER_DATA_FIELDS,
    },
  ],
  [
    "b2d.fixture.get_shape:return:shape",
    {
      kind: "verbatim",
      ts: B2D_V2_READ_SHAPE_TS,
      retypedUpstream: ["b2d.shape.definition"],
      binding: {
        file: `${B2D_SCRIPTS}/v2/script_box2d_fixture_v2.cpp`,
        cFunction: "PushShape",
        contains:
          'lua_pushinteger(L, b2Shape::e_polygon); lua_setfield(L, -2, "type"); PushVertices(L, polygon->m_verticesOriginal, polygon->m_vertexCount); lua_setfield(L, -2, "vertices");',
      },
    },
  ],
  [
    "b2d.fixture.set_shape:param:shape",
    {
      kind: "verbatim",
      ts: bareOrWrappedShape(B2D_V2_SHAPE_ARMS),
      retypedUpstream: ["b2d.shape.definition"],
      binding: B2D_V2_SHAPE_UPDATE_BINDING,
    },
  ],
  // b2d.shape
  [
    "b2d.shape.get_shape:return:shape",
    {
      kind: "verbatim",
      ts: B2D_V3_READ_SHAPE_TS,
      retypedUpstream: ["b2d.shape.definition"],
      binding: {
        file: `${B2D_SCRIPTS}/v3/script_box2d_shape_v3.cpp`,
        cFunction: "PushShape",
        contains:
          'b2Polygon polygon = b2Shape_GetPolygon(shape_id); lua_pushinteger(L, b2_polygonShape); lua_setfield(L, -2, "type");',
      },
    },
  ],
  [
    "b2d.shape.set_shape:param:definition",
    {
      kind: "verbatim",
      ts: bareOrWrappedShape(B2D_V3_SHAPE_ARMS),
      retypedUpstream: ["b2d.shape.definition"],
      binding: B2D_V3_SHAPE_UPDATE_BINDING,
    },
  ],
  [
    "b2d.shape.get_mass_data:return:data",
    {
      refDoc: { contains: "table with mass, center, and inertia" },
      kind: "object",
      fields: B2D_MASS_DATA_FIELDS,
    },
  ],
  [
    "b2d.shape.get_sensor_overlaps:return:overlaps",
    { kind: "array-object", fields: B2D_SHAPE_INFO_FIELDS, binding: B2D_SHAPE_INFO_BINDING },
  ],
  [
    "b2d.shape.ray_cast:return:hit",
    {
      refDoc: { contains: "hit table with point, normal, fraction, and iterations, or nil" },
      kind: "object",
      fields: [
        { name: "point", types: ["vector3"] },
        { name: "normal", types: ["vector3"] },
        { name: "fraction", types: ["number"] },
        { name: "iterations", types: ["number"] },
      ],
    },
  ],
  // b2d.joint create_* definitions (each an optional, joint-type-specific option
  // table; every field is optional because the whole `definition` param is).
  [
    "b2d.joint.create_distance:param:definition",
    {
      refDoc: {
        contains:
          "optional definition with local_anchor_a, local_anchor_b, length, frequency, damping_ratio, and collide_connected",
      },
      kind: "object",
      fields: [
        { name: "local_anchor_a", types: ["vector3"] },
        { name: "local_anchor_b", types: ["vector3"] },
        { name: "length", types: ["number"] },
        { name: "frequency", types: ["number"] },
        { name: "damping_ratio", types: ["number"] },
        { name: "collide_connected", types: ["boolean"] },
      ],
    },
  ],
  [
    "b2d.joint.create_mouse:param:definition",
    {
      refDoc: {
        contains:
          "optional definition with target, max_force, frequency, damping_ratio, and collide_connected",
      },
      kind: "object",
      fields: [
        { name: "target", types: ["vector3"] },
        { name: "max_force", types: ["number"] },
        { name: "frequency", types: ["number"] },
        { name: "damping_ratio", types: ["number"] },
        { name: "collide_connected", types: ["boolean"] },
      ],
    },
  ],
  [
    "b2d.joint.create_prismatic:param:definition",
    {
      refDoc: {
        contains:
          "optional definition with local_anchor_a, local_anchor_b, local_axis_a, reference_angle, enable_limit, lower_translation, upper_translation, enable_motor, max_motor_force, motor_speed, and collide_connected",
      },
      kind: "object",
      fields: [
        { name: "local_anchor_a", types: ["vector3"] },
        { name: "local_anchor_b", types: ["vector3"] },
        { name: "local_axis_a", types: ["vector3"] },
        { name: "reference_angle", types: ["number"] },
        { name: "enable_limit", types: ["boolean"] },
        { name: "lower_translation", types: ["number"] },
        { name: "upper_translation", types: ["number"] },
        { name: "enable_motor", types: ["boolean"] },
        { name: "max_motor_force", types: ["number"] },
        { name: "motor_speed", types: ["number"] },
        { name: "collide_connected", types: ["boolean"] },
      ],
    },
  ],
  [
    "b2d.joint.create_revolute:param:definition",
    {
      refDoc: {
        contains:
          "optional definition with local_anchor_a, local_anchor_b, reference_angle, enable_limit, lower_angle, upper_angle, enable_motor, max_motor_torque, motor_speed, and collide_connected",
      },
      kind: "object",
      fields: [
        { name: "local_anchor_a", types: ["vector3"] },
        { name: "local_anchor_b", types: ["vector3"] },
        { name: "reference_angle", types: ["number"] },
        { name: "enable_limit", types: ["boolean"] },
        { name: "lower_angle", types: ["number"] },
        { name: "upper_angle", types: ["number"] },
        { name: "enable_motor", types: ["boolean"] },
        { name: "max_motor_torque", types: ["number"] },
        { name: "motor_speed", types: ["number"] },
        { name: "collide_connected", types: ["boolean"] },
      ],
    },
  ],
  [
    "b2d.joint.create_weld:param:definition",
    {
      refDoc: {
        contains:
          "optional definition with local_anchor_a, local_anchor_b, reference_angle, frequency, damping_ratio, and collide_connected",
      },
      kind: "object",
      fields: [
        { name: "local_anchor_a", types: ["vector3"] },
        { name: "local_anchor_b", types: ["vector3"] },
        { name: "reference_angle", types: ["number"] },
        { name: "frequency", types: ["number"] },
        { name: "damping_ratio", types: ["number"] },
        { name: "collide_connected", types: ["boolean"] },
      ],
    },
  ],
  [
    "b2d.joint.create_wheel:param:definition",
    {
      refDoc: {
        contains:
          "optional definition with local_anchor_a, local_anchor_b, local_axis_a, enable_motor, max_motor_torque, motor_speed, frequency, damping_ratio, and collide_connected",
      },
      kind: "object",
      fields: [
        { name: "local_anchor_a", types: ["vector3"] },
        { name: "local_anchor_b", types: ["vector3"] },
        { name: "local_axis_a", types: ["vector3"] },
        { name: "enable_motor", types: ["boolean"] },
        { name: "max_motor_torque", types: ["number"] },
        { name: "motor_speed", types: ["number"] },
        { name: "frequency", types: ["number"] },
        { name: "damping_ratio", types: ["number"] },
        { name: "collide_connected", types: ["boolean"] },
      ],
    },
  ],
  [
    "b2d.joint.create_friction:param:definition",
    {
      refDoc: {
        contains:
          "optional definition with local_anchor_a, local_anchor_b, max_force, max_torque, and collide_connected",
      },
      kind: "object",
      fields: [
        { name: "local_anchor_a", types: ["vector3"] },
        { name: "local_anchor_b", types: ["vector3"] },
        { name: "max_force", types: ["number"] },
        { name: "max_torque", types: ["number"] },
        { name: "collide_connected", types: ["boolean"] },
      ],
    },
  ],
  [
    "b2d.joint.create_rope:param:definition",
    {
      refDoc: {
        contains:
          "optional definition with local_anchor_a, local_anchor_b, max_length, and collide_connected",
      },
      kind: "object",
      fields: [
        { name: "local_anchor_a", types: ["vector3"] },
        { name: "local_anchor_b", types: ["vector3"] },
        { name: "max_length", types: ["number"] },
        { name: "collide_connected", types: ["boolean"] },
      ],
    },
  ],
  [
    "b2d.joint.create_pulley:param:definition",
    {
      refDoc: {
        contains:
          "optional definition with ground_anchor_a, ground_anchor_b, local_anchor_a, local_anchor_b, length_a, length_b, ratio, and collide_connected",
      },
      kind: "object",
      fields: [
        { name: "ground_anchor_a", types: ["vector3"] },
        { name: "ground_anchor_b", types: ["vector3"] },
        { name: "local_anchor_a", types: ["vector3"] },
        { name: "local_anchor_b", types: ["vector3"] },
        { name: "length_a", types: ["number"] },
        { name: "length_b", types: ["number"] },
        { name: "ratio", types: ["number"] },
        { name: "collide_connected", types: ["boolean"] },
      ],
    },
  ],
  [
    "b2d.joint.create_gear:param:definition",
    {
      refDoc: { contains: "optional definition with ratio" },
      kind: "object",
      fields: [{ name: "ratio", types: ["number"] }],
    },
  ],
  [
    "b2d.joint.create_motor:param:definition",
    {
      refDoc: {
        contains:
          "optional definition with linear_offset, angular_offset, max_force, max_torque, correction_factor, and collide_connected",
      },
      kind: "object",
      fields: [
        { name: "linear_offset", types: ["vector3"] },
        { name: "angular_offset", types: ["number"] },
        { name: "max_force", types: ["number"] },
        { name: "max_torque", types: ["number"] },
        { name: "correction_factor", types: ["number"] },
        { name: "collide_connected", types: ["boolean"] },
      ],
    },
  ],
  // b2d.world broad-phase queries + movers.
  [
    "b2d.world.overlap_aabb:param:aabb",
    {
      refDoc: { contains: "table with lower and upper vector3 fields" },
      kind: "object",
      fields: B2D_AABB_FIELDS,
    },
  ],
  [
    "b2d.world.overlap_aabb:param:filter",
    {
      refDoc: {
        contains: "optional query filter with category_bits, mask_bits, and optional group_index",
      },
      kind: "object",
      fields: B2D_QUERY_FILTER_FIELDS,
    },
  ],
  [
    "b2d.world.overlap_aabb:return:fixtures",
    {
      kind: "array-object",
      fields: B2D_FIXTURE_INFO_FIELDS,
      binding: B2D_WORLD_FIXTURE_INFO_BINDING,
    },
  ],
  [
    "b2d.world.overlap_aabb:return:hits",
    { kind: "array-object", fields: B2D_SHAPE_INFO_FIELDS, binding: B2D_SHAPE_INFO_BINDING },
  ],
  [
    "b2d.world.overlap_aabb:return:stats",
    {
      refDoc: { contains: "table with node_visits and leaf_visits" },
      kind: "object",
      fields: B2D_QUERY_STATS_FIELDS,
    },
  ],
  ["b2d.world.overlap_shape:param:shape", B2D_SHAPE_DEFINITION],
  ["b2d.world.overlap_shape:param:shape@v2", B2D_V2_QUERY_SHAPE],
  ["b2d.world.overlap_shape:param:shape@v3", B2D_V3_QUERY_SHAPE],
  [
    "b2d.world.overlap_shape:param:filter",
    {
      refDoc: {
        contains: "optional query filter with category_bits, mask_bits, and optional group_index",
      },
      kind: "object",
      fields: B2D_QUERY_FILTER_FIELDS,
    },
  ],
  [
    "b2d.world.overlap_shape:return:fixtures",
    {
      kind: "array-object",
      fields: B2D_FIXTURE_INFO_FIELDS,
      binding: B2D_WORLD_FIXTURE_INFO_BINDING,
    },
  ],
  [
    "b2d.world.overlap_shape:return:hits",
    { kind: "array-object", fields: B2D_SHAPE_INFO_FIELDS, binding: B2D_SHAPE_INFO_BINDING },
  ],
  [
    "b2d.world.overlap_shape:return:stats",
    {
      refDoc: { contains: "table with node_visits and leaf_visits" },
      kind: "object",
      fields: B2D_QUERY_STATS_FIELDS,
    },
  ],
  [
    "b2d.world.cast_ray:param:filter",
    {
      refDoc: {
        contains: "optional query filter with category_bits, mask_bits, and optional group_index",
      },
      kind: "object",
      fields: B2D_QUERY_FILTER_FIELDS,
    },
  ],
  [
    "b2d.world.cast_ray:return:hits",
    {
      refDoc: { contains: "array of hit tables with fixture, shape, point, normal, and fraction" },
      kind: "array-object",
      fields: B2D_CAST_HIT_FIELDS,
    },
  ],
  [
    "b2d.world.cast_ray:return:stats",
    {
      refDoc: { contains: "table with node_visits and leaf_visits" },
      kind: "object",
      fields: B2D_QUERY_STATS_FIELDS,
    },
  ],
  [
    "b2d.world.cast_ray_closest:param:filter",
    {
      refDoc: {
        contains: "optional query filter with category_bits, mask_bits, and optional group_index",
      },
      kind: "object",
      fields: B2D_QUERY_FILTER_FIELDS,
    },
  ],
  [
    "b2d.world.cast_ray_closest:return:hit",
    {
      refDoc: {
        contains:
          "hit table with fixture, shape, point, normal, fraction, node_visits, and leaf_visits, or nil",
      },
      kind: "object",
      fields: [
        { name: "fixture", types: ["number"] },
        { name: "shape", types: ["number"] },
        { name: "point", types: ["vector3"] },
        { name: "normal", types: ["vector3"] },
        { name: "fraction", types: ["number"] },
        { name: "node_visits", types: ["number"] },
        { name: "leaf_visits", types: ["number"] },
      ],
    },
  ],
  ["b2d.world.cast_shape:param:shape", B2D_SHAPE_DEFINITION],
  ["b2d.world.cast_shape:param:shape@v2", B2D_V2_QUERY_SHAPE],
  ["b2d.world.cast_shape:param:shape@v3", B2D_V3_QUERY_SHAPE],
  [
    "b2d.world.cast_shape:param:filter",
    {
      refDoc: {
        contains: "optional query filter with category_bits, mask_bits, and optional group_index",
      },
      kind: "object",
      fields: B2D_QUERY_FILTER_FIELDS,
    },
  ],
  [
    "b2d.world.cast_shape:return:hits",
    {
      refDoc: { contains: "array of hit tables with fixture, shape, point, normal, and fraction" },
      kind: "array-object",
      fields: B2D_CAST_HIT_FIELDS,
    },
  ],
  [
    "b2d.world.cast_shape:return:stats",
    {
      refDoc: { contains: "table with node_visits and leaf_visits" },
      kind: "object",
      fields: B2D_QUERY_STATS_FIELDS,
    },
  ],
  [
    "b2d.world.cast_mover:param:capsule",
    {
      refDoc: { contains: "capsule table with center1, center2, and radius" },
      kind: "object",
      fields: B2D_CAPSULE_FIELDS,
    },
  ],
  [
    "b2d.world.cast_mover:param:filter",
    {
      refDoc: { contains: "optional query filter with category_bits and mask_bits" },
      kind: "object",
      fields: B2D_MOVER_FILTER_FIELDS,
    },
  ],
  [
    "b2d.world.collide_mover:param:capsule",
    {
      refDoc: { contains: "capsule table with center1, center2, and radius" },
      kind: "object",
      fields: B2D_CAPSULE_FIELDS,
    },
  ],
  [
    "b2d.world.collide_mover:param:filter",
    {
      refDoc: { contains: "optional query filter with category_bits and mask_bits" },
      kind: "object",
      fields: B2D_MOVER_FILTER_FIELDS,
    },
  ],
  [
    "physics.get_shape:return:table",
    {
      refDoc: {
        contains:
          "The returned table contains different fields depending on which type the shape is.",
      },
      kind: "object",
      fields: PHYSICS_SHAPE_TABLE_FIELDS,
    },
  ],
  // 1.13.2 retypes the slot to the `physics.shape_data` typedef, which declares
  // every field but `type` optional and admits every shape type.
  [
    "physics.set_shape:param:table",
    {
      kind: "verbatim",
      ts: PHYSICS_SHAPE_DEFINITION_TS,
      retypedUpstream: ["physics.shape_data"],
      binding: PHYSICS_SHAPE_DEFINITION_BINDING,
    },
  ],
  [
    "sys.save:param:table",
    {
      kind: "verbatim",
      ts: SERIALIZED_TABLE_TS,
      retypedUpstream: ["table<any, any>"],
      binding: SERIALIZED_TABLE_BINDING,
    },
  ],
  [
    "sys.serialize:param:table",
    {
      kind: "verbatim",
      ts: SERIALIZED_TABLE_TS,
      retypedUpstream: ["table<any, any>"],
      binding: SERIALIZED_TABLE_BINDING,
    },
  ],
]);

// Slot-keyed (`element:param:name`, mirroring TABLE_SLOT_CURATIONS) replacements
// for a callback parameter's signature. Each entry carries two forms, chosen by
// the token the reference gives the slot. `untyped` answers a bare
// `function(a, b, c)` token, where the generic `recoverCallbackSignature`
// `unknown`-everywhere form leaves real engine type information on the table.
// `typed` answers a `fun(a:T, ...)` token, where the reference names a type for
// each parameter; `null` there emits the reference's own signature. Each form
// is the full emitted function type. Honest only.
//
// `window.set_listener` discriminates `event` by the union of the
// `WINDOW_EVENT_*` constants the surface's own `window` namespace declares, on
// both forms: the union is derived from the surface, so each version accepts
// exactly the constants it declares. Its untyped `data` is a bare record (only
// resize carries fields) and its typed `data` is the reference's
// `window.event_data`; `isWindowEvent` narrows either to the event's payload,
// mirroring the `msg.post` (send, typed) / `isMessage` (receive, narrow) split.
//
// The other untyped forms type what the slot's own prose lists and nothing more.
// `http.request`'s response fields are the `<ul>` under "The response data.
// Contains the fields:"; each is conditional ("if not saved on disc", "only if
// option report_progress is true") except `status`, and `headers` is the same
// string map the request sends. The prose omits two fields the engine sets:
// `url`, which every final response carries (script_http_util.h), and
// `bytes_sent`, which a report_progress event carries beside `bytes_received`,
// `bytes_total` and `url` (http_ddf.proto `HttpRequestProgress`). That event has
// no `status`; typing it as its own shape needs a per-target authored overload,
// so `status` stays required and the slot's `note` says how to tell the two
// apart. Its typed form is the same signature: the typed reference names
// `http.response`, which the runtime surface withholds. Both forms add the
// `sender` no reference lists: comp_script.cpp delivers the response as a
// message, with `PushURL(L, message->m_Sender)` then `PCall(L, 4, 0)`.
// `model.play_anim`'s completion callback receives self, the message id and the
// message only: script_model.cpp calls it with `PCall(L, 3, 0)`, so both forms
// drop the `sender` every reference lists and type the message as the typed
// reference's `model_animation_done`.
// `sprite.play_flipbook`'s message is the "Information about the completion"
// list. Its typed form is the same signature: the typed reference names the
// built-in `animation_done` message, which has this shape, and the inline form
// keeps the fields visible in the signature. `collectionproxy.load` documents
// only that the callback receives `proxy_loading`, `proxy_ready` or
// `proxy_error` messages and lists no fields on the untyped reference, so its
// untyped message is the bare record `window.set_listener`'s untyped `data` is;
// the typed reference names `collectionproxy.load_data`, so its typed form
// defers to the reference.
// An entry carries one of `CorrectionPins`.
export interface CallbackSignatureCuration extends CorrectionPins {
  /** Emitted for a bare `function(...)` token. */
  readonly untyped: string;
  /** Emitted for a typed `fun(...)` token; `null` emits the reference's own signature. */
  readonly typed: string | null;
  /** Appended to the parameter's doc, for what the signature cannot express. */
  readonly note?: string;
}

const onBothForms = (
  signature: string,
  pins: CorrectionPins,
  note?: string,
): CallbackSignatureCuration => ({
  untyped: signature,
  typed: signature,
  ...pins,
  ...(note === undefined ? {} : { note }),
});

// script_model.cpp calls the completion callback with the message id and the
// message alone.
const MODEL_ANIMATION_DONE_CALL: BindingPin = {
  file: "gamesys/src/gamesys/scripts/script_model.cpp",
  cFunction: "ScriptModelAnimationCallback",
  contains:
    "dmScript::PushDDF(L, dmModelDDF::ModelAnimationDone::m_DDFDescriptor, (const char*)&message, false); int ret = dmScript::PCall(L, 3, 0);",
};

export const CALLBACK_SIGNATURE_CURATIONS: ReadonlyMap<string, CallbackSignatureCuration> = new Map<
  string,
  CallbackSignatureCuration
>([
  [
    "window.set_listener:param:callback",
    {
      untyped:
        // biome-ignore lint/suspicious/noTemplateCurlyInString: emitted verbatim as a TS template literal type
        "(self: unknown, event: (typeof window)[Extract<keyof typeof window, `WINDOW_EVENT_${string}`>], data: Record<string | number, unknown>) => void",
      typed:
        // biome-ignore lint/suspicious/noTemplateCurlyInString: emitted verbatim as a TS template literal type
        "(self: unknown, event: (typeof window)[Extract<keyof typeof window, `WINDOW_EVENT_${string}`>], data: window.EventData) => void",
      refDoc: { contains: "The type of event. Can be one of these:" },
    },
  ],
  [
    "model.play_anim:param:complete_function",
    onBothForms(
      '(self: unknown, message_id: Hash, message: BuiltinMessages["model_animation_done"]) => void',
      { binding: MODEL_ANIMATION_DONE_CALL },
    ),
  ],
  [
    "sprite.play_flipbook:param:complete_function",
    onBothForms(
      "(self: unknown, message_id: Hash, message: { current_tile: number; id: Hash }, sender: Url) => void",
      {
        refDoc: {
          contains:
            "number current_tile - the current tile of the sprite. hash id - id of the animation that was completed.",
        },
      },
    ),
  ],
  [
    "collectionproxy.load:param:callback",
    {
      untyped:
        "(self: unknown, message_id: Hash, message: Record<string | number, unknown>, sender: Url) => void",
      typed: null,
      refDoc: {
        contains: "the callback receives proxy_loading, proxy_ready, or proxy_error messages",
      },
    },
  ],
]);

// A paragraph a function's or namespace's doc comment gains, keyed by the
// function's full name or the namespace. Admitted only for an engine behavior
// that makes a declared call fail, resting on a `binding` or `engine` pin, so a
// target whose engine source no longer shows the behavior drops the note.
export interface EngineCaveatNote extends CorrectionPins {
  readonly note: string;
  readonly reason: string;
}

const B2D_V2_BODY = "gamesys/src/gamesys/scripts/box2d/v2/script_box2d_body_v2.cpp";
// Where 1.12.4 keeps the Box2D v2 body binding, before the v2/v3 split.
const B2D_V2_BODY_FORMER = "gamesys/src/gamesys/scripts/box2d/script_box2d_body_defold.cpp";
const B2D_V2_POINT_IN_BODY_SLOT =
  "b2Body* body = CheckBody(L, 1); b2Vec2 p = CheckVec2(L, 1, GetPhysicsScale());";
const B2D_V2_VELOCITY_NOTE =
  'Under Box2D v2 the engine reads the point from the body\'s argument slot, so every call raises "vector3 expected". The call works under Box2D v3.';
const B2D_V2_VELOCITY_REASON =
  "the Box2D v2 binding reads the body and the point both from slot 1 (defold/defold#11017 fixed the other bindings only)";

export const ENGINE_CAVEAT_NOTES: ReadonlyMap<string, EngineCaveatNote> = new Map<
  string,
  EngineCaveatNote
>([
  [
    "b2d.body.get_linear_velocity_from_local_point",
    {
      note: B2D_V2_VELOCITY_NOTE,
      reason: B2D_V2_VELOCITY_REASON,
      binding: {
        file: B2D_V2_BODY,
        formerFiles: [B2D_V2_BODY_FORMER],
        cFunction: "Body_GetLinearVelocityFromLocalPoint",
        contains: B2D_V2_POINT_IN_BODY_SLOT,
      },
    },
  ],
  [
    "b2d.body.get_linear_velocity_from_world_point",
    {
      note: B2D_V2_VELOCITY_NOTE,
      reason: B2D_V2_VELOCITY_REASON,
      binding: {
        file: B2D_V2_BODY,
        formerFiles: [B2D_V2_BODY_FORMER],
        cFunction: "Body_GetLinearVelocityFromWorldPoint",
        contains: B2D_V2_POINT_IN_BODY_SLOT,
      },
    },
  ],
  [
    "compute",
    {
      note: "Defold registers `compute` only in an engine built with compute support; elsewhere the global is `nil`. See [Compute programs](https://defold.com/manuals/compute/).",
      reason:
        "script_compute.cpp wraps the whole module in #ifdef DM_HAVE_PLATFORM_COMPUTE_SUPPORT; the pin holds only while that guard encloses the registration, so the note drops once the module registers unconditionally",
      binding: {
        file: "gamesys/src/gamesys/scripts/script_compute.cpp",
        cFunction: "LuaInit",
        contains: 'luaL_register(L, "compute", ScriptCompute_methods);',
        guard: "DM_HAVE_PLATFORM_COMPUTE_SUPPORT",
      },
    },
  ],
  [
    "camera",
    {
      note: 'In a render script a `Hash` or a relative address resolves under the render script\'s `@render:` socket, where no camera exists, so pass a `Url`, such as one `camera.get_cameras` returns, or a full address string with socket, path and component, such as `"main:/camera#camera"`.',
      reason: CAMERA_ADDRESS_REASON,
      binding: CAMERA_ADDRESS_BINDING,
    },
  ],
]);

// resource.set_atlas's `table` param and resource.get_atlas's `data` return are
// flattened `<li><dl>` field lists whose `geometries` header is followed by the
// `table`-typed siblings `vertices`/`uvs`/`indices` — the grouping heuristic
// stops at the next `table` header, so `geometries` is left memberless and
// collapses to `Record`. The doc markup carries no signal that those number-list
// fields nest *under* `geometries` rather than beside it, so the nesting is
// hand-curated. Each geometry is the triangle data (the create-input form
// get_atlas mirrors via its cross-ref), and `vertices`/`uvs`/`indices` are
// brace-form number-lists, hence `numberList: true` (emitted `number[]`).
// resource.create_atlas documents a geometry's `id`/`width`/`height`/pivot
// members, so the three arrays join those: script_resource.cpp reads them from
// each `geometries` entry. Injected onto the already-parsed field list (every
// sibling stays parser-authoritative), so this is a nested-field curation, not a
// whole-slot object curation.
const ATLAS_BINDING_FILE = "gamesys/src/gamesys/scripts/script_resource.cpp";
const ATLAS_GEOMETRY_MEMBERS: readonly TableField[] = [
  { name: "vertices", types: ["table"], numberList: true },
  { name: "uvs", types: ["table"], numberList: true },
  { name: "indices", types: ["table"], numberList: true },
];

// An entry carries one of `CorrectionPins`.
export interface NestedFieldCuration extends CorrectionPins {
  readonly fields: readonly TableField[];
}

// CheckAtlasArguments reads the three arrays from each `geometries` entry, and
// PushGeometry pushes them onto each geometry it returns.
const ATLAS_GEOMETRY_INPUT: NestedFieldCuration = {
  fields: ATLAS_GEOMETRY_MEMBERS,
  binding: {
    file: ATLAS_BINDING_FILE,
    cFunction: "CheckAtlasArguments",
    contains:
      'int geometry_index = luaL_checkinteger(L, -2); { lua_getfield(L, -1, "vertices"); luaL_checktype(L, -1, LUA_TTABLE);',
  },
};

export const NESTED_FIELD_CURATIONS: ReadonlyMap<string, NestedFieldCuration> = new Map([
  ["resource.set_atlas:param:table:geometries", ATLAS_GEOMETRY_INPUT],
  ["resource.create_atlas:param:table:geometries", ATLAS_GEOMETRY_INPUT],
  [
    "resource.get_atlas:return:data:geometries",
    {
      fields: ATLAS_GEOMETRY_MEMBERS,
      binding: {
        file: ATLAS_BINDING_FILE,
        cFunction: "PushGeometry",
        contains: 'lua_pushliteral(L, "vertices"); lua_newtable(L);',
      },
    },
  ],
]);

// The shader-constant / vertex-attribute `value` field is documented as
// `vmath.vector4 | vmath.vector3 | vmath.matrix4 | number | table`, where the
// trailing `table` is the *array* form ("a table of vmath.vector4 or
// vmath.matrix4" for constants, "a table of numbers" for matrix attributes). The
// parser recovers every other field faithfully but leaves that `table` token as
// a bare `Record`; this pins only the `value` field's TS type to the documented
// array union while every sibling field stays parser-authoritative. Keyed by
// `<element>:<kind>:<slot>:<field>`, mirroring NESTED_FIELD_CURATIONS; a field
// one level down is `<field>.<member>`, or `<field>[].<member>` inside a list.
//
// Every record carries an engine binding pin and applies only when the matching
// `EmitOptions.bindingEvidence` key holds for the target. The atlas animation
// `playback` field is documented as `constant` with the prose "the default value
// is go.PLAYBACK_ONCE_FORWARD", which names the enum the bare token cannot.
//
// `gui.set`'s `options.key` is documented as `hash`, while upstream's own
// example sets a named font with `{ key = "my_font_name" }`, and
// gameobject_script_util.cpp:ParsePropertyOptionKey reads it with
// CheckHashOrString.
//
// `render.set_render_target`'s `options.transient` is documented as `table`
// with the prose "a list of buffer types", and
// render_script.cpp:RenderScript_SetRenderTarget ORs each element in as a
// buffer type bit.
//
// `resource.create_sound_data`'s `options.data` is documented as `string`, while
// script_resource.cpp:CreateSoundData reads it with CheckBufferOrString.
const CONSTANT_VALUE_TS = "Vector4 | Vector3 | Matrix4 | number | (Vector4 | Matrix4)[]";
const ATTRIBUTE_VALUE_TS = "Vector4 | Vector3 | Matrix4 | number | number[]";
// gamesys_script.cpp:GetConstantValuesFromLua, behind both set_constants, reads
// a table value as a list of vectors and matrices.
const CONSTANT_VALUE_BINDING: BindingPin = {
  file: "gamesys/src/gamesys/gamesys_script.cpp",
  cFunction: "GetConstantValuesFromLua",
  contains:
    "if (dmScript::IsVector4(L, -1) || dmScript::IsVector3(L, -1) || lua_isnumber(L, -1)) { count++; } else if (dmScript::IsMatrix4(L, -1)) { count += 4; }",
};
const SOUND_DATA_BINDING: BindingPin = {
  file: "gamesys/src/gamesys/scripts/script_resource.cpp",
  cFunction: "CreateSoundData",
  contains: 'lua_getfield(L, -1, "data"); data = CheckBufferOrString(L, -1, &data_size);',
};
// gamesys_script.cpp:PushTextureInfo pushes the usage flags as one integer for
// resource.get_texture_info, each resource.get_render_target_info attachment
// and material.get_textures.
const TEXTURE_INFO_FLAGS_BINDING: BindingPin = {
  file: "gamesys/src/gamesys/gamesys_script.cpp",
  cFunction: "PushTextureInfo",
  contains: 'lua_pushinteger(L, texture_info.m_UsageHintFlags); lua_setfield(L, -2, "flags");',
  formerContains: ['lua_pushinteger(L, texture_flags); lua_setfield(L, -2, "flags");'],
};
const ATLAS_INPUT_PLAYBACK_BINDING: BindingPin = {
  file: ATLAS_BINDING_FILE,
  cFunction: "MakeTextureSetFromLua",
  contains: "GameObjectPlaybackToDDFPlayback((dmGameObject::Playback) lua_tointeger(L,-1))",
};
const ATLAS_OUTPUT_PLAYBACK_BINDING: BindingPin = {
  file: ATLAS_BINDING_FILE,
  cFunction: "GetAtlas",
  contains: "(lua_Integer) DDFPlaybackToGameObjectPlayback(anim.m_Playback)",
};

export interface TableFieldTypeOverride {
  readonly ts: string;
  readonly binding?: BindingPin;
}

export const TABLE_FIELD_TYPE_OVERRIDES: ReadonlyMap<string, TableFieldTypeOverride> = new Map<
  string,
  TableFieldTypeOverride
>([
  [
    "compute.set_constants:param:constants:value",
    { ts: CONSTANT_VALUE_TS, binding: CONSTANT_VALUE_BINDING },
  ],
  [
    "material.set_constants:param:constants:value",
    { ts: CONSTANT_VALUE_TS, binding: CONSTANT_VALUE_BINDING },
  ],
  [
    "material.set_vertex_attributes:param:attributes:value",
    {
      ts: ATTRIBUTE_VALUE_TS,
      binding: {
        file: "gamesys/src/gamesys/scripts/script_material.cpp",
        cFunction: "Material_SetVertexAttributes",
        contains: "values_float[i] = luaL_checknumber(L, -1);",
      },
    },
  ],
  [
    "material.get_vertex_attributes:return:table:value",
    {
      ts: ATTRIBUTE_VALUE_TS,
      binding: {
        file: "gamesys/src/gamesys/gamesys_script.cpp",
        cFunction: "PushVertexAttributeValue",
        contains:
          "lua_newtable(L); for (uint32_t i = 0; i < element_count; ++i) { lua_pushnumber(L, values[i]); lua_rawseti(L, -2, i + 1); }",
      },
    },
  ],
  [
    "resource.set_atlas:param:table:animations[].playback",
    { ts: "go.Playback", binding: ATLAS_INPUT_PLAYBACK_BINDING },
  ],
  [
    "resource.create_atlas:param:table:animations[].playback",
    { ts: "go.Playback", binding: ATLAS_INPUT_PLAYBACK_BINDING },
  ],
  [
    "resource.get_atlas:return:data:animations[].playback",
    { ts: "go.Playback", binding: ATLAS_OUTPUT_PLAYBACK_BINDING },
  ],
  [
    "render.set_render_target:param:options:transient",
    {
      ts: "graphics.BufferType[]",
      binding: {
        file: "render/src/render/render_script.cpp",
        cFunction: "RenderScript_SetRenderTarget",
        contains: "transient_buffer_types |= luaL_checkint(L, -1);",
      },
    },
  ],
  [
    "resource.create_sound_data:param:options:data",
    { ts: 'string | Opaque<"buffer">', binding: SOUND_DATA_BINDING },
  ],
  // The option bags 1.13.2 types as a STRUCT, whose members still carry the
  // narrower upstream types: `gui.set`'s (its slot is declared in
  // gui-overloads.d.ts) and `resource.create_sound_data`'s.
  [
    "gui.set_options:member:key",
    {
      ts: "string | Hash",
      binding: {
        file: "gameobject/src/gameobject/gameobject_script_util.cpp",
        cFunction: "ParsePropertyOptionKey",
        contains:
          'lua_getfield(L, index, "key"); if (!lua_isnil(L, -1)) { dmhash_t value = dmScript::CheckHashOrString(L, -1);',
      },
    },
  ],
  [
    "resource.sound_data_options:member:data",
    { ts: 'string | Opaque<"buffer">', binding: SOUND_DATA_BINDING },
  ],
  // Bitmasks typed as their flag enum: the create_texture example passes
  // TEXTURE_USAGE_FLAG_STORAGE + TEXTURE_USAGE_FLAG_SAMPLE, a sum no single member
  // names, and a reported value combines them the same way. Each binding reads
  // or pushes the flags as one integer.
  ...(
    [
      [
        "resource.texture_creation_params",
        {
          file: "gamesys/src/gamesys/scripts/script_resource.cpp",
          cFunction: "CheckCreateTextureResourceParams",
          contains:
            'uint32_t usage_flags = (uint32_t) CheckTableInteger(L, 2, "flags", dmGraphics::TEXTURE_USAGE_FLAG_SAMPLE);',
        },
      ],
      ["resource.texture_info", TEXTURE_INFO_FLAGS_BINDING],
      ["resource.render_target_attachment_info", TEXTURE_INFO_FLAGS_BINDING],
      ["material.texture_info", TEXTURE_INFO_FLAGS_BINDING],
    ] as const
  ).map(
    ([struct, binding]) =>
      [`${struct}:member:flags`, { ts: "graphics.TextureUsageFlag | number", binding }] as const,
  ),
  [
    "render.render_target_buffer_params:member:flags",
    {
      ts: "render.RenderTargetFlag | number",
      binding: {
        file: "render/src/render/render_script.cpp",
        cFunction: "RenderScript_RenderTarget",
        contains: "int flags = luaL_checkinteger(L, -1);",
      },
    },
  ],
  // gamesys_script.cpp:PushSampler, behind both get_samplers, pushes the raw
  // texture type; NormalizeBindableTextureType never runs there. A separate
  // sampler reports TEXTURE_TYPE_SAMPLER (6) and a separate texture binding one
  // of the four TEXTURE_TYPE_TEXTURE_* (7-10), none of which has a Lua constant.
  [
    "material.sampler_info:member:type",
    {
      ts: "graphics.TextureType | 6 | 7 | 8 | 9 | 10",
      binding: {
        file: "gamesys/src/gamesys/gamesys_script.cpp",
        cFunction: "PushSampler",
        contains:
          'lua_pushinteger(L, (lua_Integer) info.m_TextureType); lua_setfield(L, -2, "type");',
      },
    },
  ],
  // Callback parameters a pre-1.13.2 `<dl>` types against the engine: the
  // CONTEXT_EVENT_* values `event_type` takes are registered as numbers, the
  // particle fx callback receives the node or nil, and a successful prewarm
  // passes nil for its error.
  [
    "render.set_listener:param:callback:event_type",
    {
      ts: "typeof render.CONTEXT_EVENT_CONTEXT_LOST | typeof render.CONTEXT_EVENT_CONTEXT_RESTORED",
      binding: {
        file: "render/src/render/render_script.cpp",
        cFunction: "InitializeRenderScriptContext",
        contains:
          'lua_pushnumber(L, dmRender::CONTEXT_LOST); lua_setfield(L, -2, "CONTEXT_EVENT_CONTEXT_LOST");',
      },
    },
  ],
  [
    "gui.play_particlefx:param:emitter_state_function:node",
    {
      ts: 'Opaque<"node"> | undefined',
      binding: {
        file: "gui/src/gui_script.cpp",
        cFunction: "PushPfxCallbackArguments",
        contains: "LuaPushNode(L, luainfo->m_Scene, luainfo->m_Node); } else { lua_pushnil(L); }",
      },
    },
  ],
  [
    "font.prewarm_text:param:callback:errstring",
    {
      ts: "string | undefined",
      binding: {
        file: "gamesys/src/gamesys/scripts/script_font.cpp",
        cFunction: "PrewarmTextCallback",
        contains: "lua_pushstring(L, errmsg); else lua_pushnil(L);",
      },
    },
  ],
  // ReadCommonJointDef hands each present frame to GetLocalFrame.
  ...(["distance", "motor", "prismatic", "revolute", "weld", "wheel"] as const).flatMap((joint) =>
    (["a", "b"] as const).map((side): [string, TableFieldTypeOverride] => [
      memberCorrectionKey(`b2d.joint.${joint}_definition`, `local_frame_${side}`),
      { ts: LOCAL_FRAME_TS, binding: LOCAL_FRAME_READER },
    ]),
  ),
  // LuaModelComp_Cancel cancels every layer when `layer` is nil, so an explicit
  // nil is the omitted field; the slot rule's `{ layer?: undefined }` call needs
  // it to keep a nil layer rather than narrow the field to never.
  [
    memberCorrectionKey("model.cancel_options", "layer"),
    { ts: "number | undefined", binding: MODEL_CANCEL_LAYER_BINDING },
  ],
]);

// A field the engine accepts on an option bag whose `<dl>` upstream otherwise
// documents in full. Every other authored table here retypes, marks optional or
// suppresses a slot the parser already recovered; this one supplies a member
// upstream omits, leaving the documented fields parser-authoritative so an
// upstream edit to any of them lands without a hand-maintained restatement.
//
// `evidence` pins where upstream itself shows each field, or the engine binding
// that reads it. applyFieldAdditions throws once the parse recovers one, so
// upstream documenting a field reds here and the entry is deleted rather than
// re-pinned.
//
// Keyed `<element>:<kind>:<slot>`, the TABLE_SLOT_CURATIONS shape. An entry
// carries one of `CorrectionPins`.
export interface TableFieldAddition extends CorrectionPins {
  readonly fields: readonly TableField[];
  readonly evidence: readonly string[];
}

export const TABLE_SLOT_FIELD_ADDITIONS: ReadonlyMap<string, TableFieldAddition> = new Map<
  string,
  TableFieldAddition
>([
  [
    "resource.create_texture:param:table",
    {
      fields: [{ name: "page_count", types: ["number"], optional: true }],
      evidence: [
        "the array-texture example on this element creates with `page_count = 5`",
        "resource.get_texture_info documents `page_count` as the texture array's page count",
      ],
      refDoc: { contains: "page_count = 5" },
    },
  ],
]);

// A return-slot field upstream documents as platform-gated or nil-valued while
// declaring it like any other. Lua removes a key assigned `nil`, so "might be
// nil if not available" and "only available on iOS and Android" describe the
// same runtime state — the key is absent — and the correction is always `?`,
// never a required field widened to `| undefined`.
//
// Separate from TABLE_FIELD_TYPE_OVERRIDES because presence is the other axis:
// the parser reads these fields' types correctly and stays authoritative for
// them, so an entry here restates no type and cannot drift when upstream
// retypes a field. `upstream` is pinned rather than consumed, and `evidence` is
// the decoded prose `return-correction-provenance.test.ts` searches the slot doc
// for; both red the entry once upstream marks the field or drops the gate.
//
// Keyed `<element>:<kind>:<slot>:<field>`, the TABLE_FIELD_TYPE_OVERRIDES shape.
export interface ReturnFieldOptionalityCorrection {
  readonly upstream: readonly string[];
  readonly evidence: string;
}

// A platform gate alone is not evidence: `sys.get_sys_info` gates four fields
// on a platform, yet `Sys_GetSysInfo` pushes each from a zero-filled char array,
// so off-platform they are empty strings, never nil.
export const RETURN_FIELD_OPTIONALITY_CORRECTIONS: ReadonlyMap<
  string,
  ReturnFieldOptionalityCorrection
> = new Map([
  [
    "sys.get_ifaddrs:return:ifaddrs:address",
    { upstream: ["string"], evidence: "might be nil if not available." },
  ],
  [
    "sys.get_ifaddrs:return:ifaddrs:mac",
    { upstream: ["string"], evidence: "might be nil if not available." },
  ],
]);

// Mark a parser-recovered field optional from RETURN_FIELD_OPTIONALITY_CORRECTIONS,
// leaving every other field — and every field's type — untouched. Sets the
// `optional` flag `TableField` already carries and `inlineTableType` already
// reads, so no `mapType` is needed and no correction can change a type.
//
// A correction keyed to this slot that matches no recovered field throws rather
// than no-opping: a field upstream renamed would otherwise leave a stale entry
// looking applied while the emitted declaration silently re-widened.
// Returns a new array; never mutates the parser's result.
export function applyFieldOptionalityCorrections(
  elementName: string,
  slotKind: "param" | "return" | undefined,
  slotName: string | undefined,
  fields: readonly TableField[],
): TableField[] {
  if (slotKind === undefined || slotName === undefined) return [...fields];
  const prefix = `${tableSlotKey(elementName, slotKind, slotName)}:`;
  const corrected = fields.map((field) =>
    RETURN_FIELD_OPTIONALITY_CORRECTIONS.has(`${prefix}${field.name}`)
      ? { ...field, optional: true }
      : field,
  );
  const recovered = new Set(fields.map((field) => field.name));
  const stale = [...RETURN_FIELD_OPTIONALITY_CORRECTIONS.keys()].filter(
    (key) => key.startsWith(prefix) && !recovered.has(key.slice(prefix.length)),
  );
  if (stale.length > 0) {
    throw new Error(
      `field-optionality correction names no recovered field: ${stale.sort().join(", ")}`,
    );
  }
  return corrected;
}

// A param-side table field the engine binding refuses to go without. A `<dl>`
// carries no per-field optionality, so every field of an input option bag is
// emitted `?`; an entry here keeps one field required. Keyed
// `<element>:param:<slot>:<field>`, the TABLE_FIELD_TYPE_OVERRIDES shape, with
// `<field>.<member>` or `<field>[].<member>` one level down. A `STRUCT` member
// is keyed `<struct>:member:<field>`, for a target whose slot names that struct
// (`field-correction-coverage.ts` pairs the two), or for a returned struct whose
// binding always sets a member upstream marks optional. The value is the
// evidence: the C++ binding, `<file>:<cFunction>`, and how it reads or sets the
// field.
const CHECK_SHAPE_DEF = "CheckShapeDef reads the shape table with luaL_checkinteger(type)";
const V2_FILTER_DATA =
  "v2/script_box2d_fixture_v2.cpp:CheckFilterData reads each with luaL_checkinteger";
const TEXTURE_PARAMS =
  "script_resource.cpp:CheckCreateTextureResourceParams reads CheckTableInteger";
const ATLAS_ARGUMENTS =
  "script_resource.cpp:CheckAtlasArguments raises unless the atlas has at least one geometry and one animation";

const filterDataFields = (slot: string, evidence: string) =>
  (["category_bits", "mask_bits", "group_index"] as const).map(
    (field) => [`${slot}:filter.${field}`, evidence] as const,
  );

// A `STRUCT` member upstream marks required while the engine binding reads it
// only when present, keyed `<struct>:member:<field>` like REQUIRED_FIELD_CORRECTIONS
// and valued with the same binding evidence.
export const OPTIONAL_MEMBER_CORRECTIONS: ReadonlyMap<string, string> = new Map([
  [
    "sound.stop_properties:member:play_id",
    "script_sound.cpp:Sound_Stop reads play_id with luaL_checknumber only when it is not nil",
  ],
]);

// A `STRUCT` member the target's reference omits while the engine binding sets
// it on an output table, or reads it on an input table, keyed
// `<struct>:member:<field>`. An input field the binding reads only to raise is
// added with type `nil`, so a variable carrying a value there no longer passes
// structurally. It applies only where its binding pin holds (the
// `EmitOptions.bindingEvidence` keys), and a struct that already declares the
// member throws, so no entry outlives upstream's fix.
export interface StructMemberAddition {
  readonly member: Omit<ApiStructMember, "name">;
  readonly binding: BindingPin;
}

const GENERIC_6DOF_REJECTIONS = [
  ["generic_6dof_params", "Constraint_CreateGeneric6Dof", "generic 6-DOF"],
  ["generic_6dof_spring_params", "Constraint_CreateGeneric6DofSpring", "generic spring 6-DOF"],
] as const;

export const STRUCT_MEMBER_ADDITIONS: ReadonlyMap<string, StructMemberAddition> = new Map<
  string,
  StructMemberAddition
>([
  ...GENERIC_6DOF_REJECTIONS.map(
    ([struct, cFunction, constraintType]) =>
      [
        memberCorrectionKey(`bullet3d.constraint.${struct}`, "use_linear_reference_frame_a"),
        {
          member: {
            type: "nil",
            isOptional: true,
            doc: "Leave unset: the engine raises on any value here. Only `bullet3d.constraint.SliderParams` takes this boolean.",
          },
          binding: {
            file: "gamesys/src/gamesys/scripts/bullet3d/script_bullet3d_constraint.cpp",
            cFunction,
            contains: `RejectIneffectiveField(L, 3, "use_linear_reference_frame_a", "${constraintType}");`,
          },
        },
      ] as const,
  ),
  [
    memberCorrectionKey("b2d.fixture_definition", "user_data"),
    {
      member: {
        type: "nil",
        isOptional: true,
        doc: "Leave unset: the engine raises on any value here.",
      },
      binding: B2D_FIXTURE_DEFINITION_BINDING,
    },
  ],
  [
    memberCorrectionKey("graphics.adapter_limits", "max_storage_buffers_per_stage"),
    {
      member: {
        type: "integer",
        isOptional: false,
        doc: "Maximum number of storage buffers per shader stage.",
      },
      binding: {
        file: "script/src/script_graphics.cpp",
        cFunction: "Graphics_GetAdapterInfo",
        contains: 'lua_setfield(L, -2, "max_storage_buffers_per_stage");',
      },
    },
  ],
  [
    memberCorrectionKey("sys.interface_info", "family"),
    {
      member: {
        type: '"ipv4"|"ipv6"',
        isOptional: true,
        doc: "Address family, absent for an interface that is neither IPv4 nor IPv6.",
      },
      binding: {
        file: "script/src/script_sys.cpp",
        cFunction: "Sys_GetIfaddrs",
        contains:
          'lua_pushliteral(L, "ipv6"); } else { lua_pushnil(L); } lua_setfield(L, -2, "family");',
      },
    },
  ],
  [
    memberCorrectionKey("http.request_options", "proxy"),
    {
      member: {
        type: "string",
        isOptional: true,
        doc: "Proxy server URL; ignored on HTML5.",
      },
      binding: {
        file: "gamesys/src/gamesys/scripts/script_http.cpp",
        cFunction: "Http_Request",
        contains: 'else if (strcmp(attr, "proxy") == 0) { proxy = luaL_checkstring(L, -1); }',
      },
    },
  ],
]);

export const REQUIRED_FIELD_CORRECTIONS: ReadonlyMap<string, string> = new Map<string, string>([
  ...(["mass", "center", "inertia"] as const).map(
    (field) =>
      [
        `b2d.body.set_mass_data:param:data:${field}`,
        "script_box2d_body_v2/v3.cpp:CheckMassData reads mass and inertia with luaL_checknumber and center with CheckVec2",
      ] as const,
  ),
  ...(["category_bits", "mask_bits", "group_index"] as const).map(
    (field) => [`b2d.fixture.set_filter_data:param:filter:${field}`, V2_FILTER_DATA] as const,
  ),
  [
    "b2d.body.create_fixture:param:definition:shape",
    `v2/script_box2d_fixture_v2.cpp:CheckFixtureDef passes definition.shape to ${CHECK_SHAPE_DEF}`,
  ],
  ...filterDataFields("b2d.body.create_fixture:param:definition", V2_FILTER_DATA),
  [
    "b2d.body.create_chain:param:definition:vertices",
    "v3/script_box2d_chain_v3.cpp:Body_CreateChain reads vertices with CheckVerticesTable, at least 2 (4 for a loop)",
  ],
  ...(["cast_mover", "collide_mover"] as const).flatMap((name) =>
    (["center1", "center2", "radius"] as const).map(
      (field) =>
        [
          `b2d.world.${name}:param:capsule:${field}`,
          "v3/script_box2d_world_v3.cpp:CheckCapsule reads center1 and center2 with CheckVec2 and radius with luaL_checknumber",
        ] as const,
    ),
  ),
  ...(["lower", "upper"] as const).map(
    (field) =>
      [
        `b2d.world.overlap_aabb:param:aabb:${field}`,
        "script_box2d_world_v2/v3.cpp:CheckAABB reads lower and upper with CheckVec2",
      ] as const,
  ),
  ...(["position", "radius", "falloff", "impulse_per_length"] as const).map(
    (field) =>
      [
        `b2d.world.explode:param:definition:${field}`,
        "v3/script_box2d_world_v3.cpp:World_Explode reads position with CheckVec2 and the rest with luaL_checknumber",
      ] as const,
  ),
  [
    "buffer.create:param:declaration:type",
    "script_buffer.cpp:ParseStreamDeclaration raises on a stream with no value type",
  ],
  ...(["create_texture", "create_texture_async"] as const).flatMap((name) =>
    (["type", "format", "width", "height"] as const).map(
      (field) => [`resource.${name}:param:table:${field}`, TEXTURE_PARAMS] as const,
    ),
  ),
  ...(["type", "format", "width", "height"] as const).map(
    (field) =>
      [
        `resource.set_texture:param:table:${field}`,
        "script_resource.cpp:SetTexture reads CheckTableInteger",
      ] as const,
  ),
  ...(["create_atlas", "set_atlas"] as const).flatMap((name) => [
    [
      `resource.${name}:param:table:texture`,
      "script_resource.cpp:CheckTextureResource reads the texture with CheckHashOrString",
    ] as const,
    [`resource.${name}:param:table:geometries`, ATLAS_ARGUMENTS] as const,
    [`resource.${name}:param:table:animations`, ATLAS_ARGUMENTS] as const,
    ...(["vertices", "uvs", "indices"] as const).map(
      (field) =>
        [
          `resource.${name}:param:table:geometries[].${field}`,
          "script_resource.cpp:CheckAtlasArguments checks each geometry stream with luaL_checktype(LUA_TTABLE)",
        ] as const,
    ),
    ...(["id", "width", "height"] as const).map(
      (field) =>
        [
          `resource.${name}:param:table:animations[].${field}`,
          "script_resource.cpp:CheckAtlasArguments raises on an animation with no id, width or height",
        ] as const,
    ),
  ]),
  [
    "resource.create_buffer:param:table:buffer",
    "script_resource.cpp:CreateBuffer reads the buffer with dmScript::CheckBuffer",
  ],
  [
    "resource.create_sound_data:param:options:data",
    "script_resource.cpp:CreateSoundData reads the data with CheckBufferOrString",
  ],
  [
    "resource.sound_data_options:member:data",
    "script_resource.cpp:CreateSoundData reads the data with CheckBufferOrString",
  ],
  ...(["device_model", "manufacturer", "device_ident", "user_agent"] as const).map(
    (field) =>
      [
        `sys.sys_info:member:${field}`,
        'script_sys.cpp:Sys_GetSysInfo pushes it with lua_pushstring from a zero-filled char array (user_agent falls back to "")',
      ] as const,
  ),
]);

// Mark the fields REQUIRED_FIELD_CORRECTIONS names for this slot required,
// leaving every other field and every type untouched. An entry keyed to this
// slot that names no field throws, so a renamed field cannot leave a stale
// correction looking applied. Returns a new array; never mutates its input.
export function applyRequiredFieldCorrections(
  elementName: string,
  slotKind: "param" | "return" | undefined,
  slotName: string | undefined,
  fields: readonly TableField[],
  bindingEvidence: ReadonlySet<string>,
): TableField[] {
  if (slotKind !== "param" || slotName === undefined) return [...fields];
  const prefix = `${tableSlotKey(elementName, slotKind, slotName)}:`;
  const applied = new Set<string>();
  const mark = (field: TableField, path: string): TableField => {
    if (!REQUIRED_FIELD_CORRECTIONS.has(`${prefix}${path}`)) return field;
    applied.add(path);
    return { ...field, required: true };
  };
  const corrected = fields.map((field) => {
    const own = mark(field, field.name);
    if (own.fields === undefined) return own;
    const parent = `${field.name}${field.isList === true ? "[]" : ""}`;
    return { ...own, fields: own.fields.map((child) => mark(child, `${parent}.${child.name}`)) };
  });
  // A member a nested curation supplies is absent where that curation does not
  // apply, which leaves its correction moot rather than stale.
  const unsupplied = (path: string): boolean => {
    const dot = path.indexOf(".");
    if (dot === -1) return false;
    const key = nestedFieldKey(
      elementName,
      slotKind,
      slotName,
      path.slice(0, dot).replace(/\[\]$/, ""),
    );
    const curation = NESTED_FIELD_CURATIONS.get(key);
    return (
      curation !== undefined &&
      !pinnedEntryApplies("NESTED_FIELD_CURATIONS", key, curation, bindingEvidence) &&
      curation.fields.some((member) => member.name === path.slice(dot + 1))
    );
  };
  const stale = [...REQUIRED_FIELD_CORRECTIONS.keys()].filter((key) => {
    if (!key.startsWith(prefix)) return false;
    const path = key.slice(prefix.length);
    return !applied.has(path) && !unsupplied(path);
  });
  if (stale.length > 0) {
    throw new Error(
      `required-field correction names no recovered field: ${stale.sort().join(", ")}`,
    );
  }
  return corrected;
}

// A param-side list field the engine binding refuses empty. Every entry emits
// the list as `[E, ...E[]]`; `replaces` drops members the binding reads only as
// one of several alternatives, and `alternatives` restores them as a union the
// element is intersected with. Keyed `<element>:param:<slot>:<field>` or
// `<struct>:member:<field>`, the REQUIRED_FIELD_CORRECTIONS shapes. An entry
// carries one of `CorrectionPins`.
export interface ListFieldCorrection extends CorrectionPins {
  readonly evidence: string;
  readonly replaces?: readonly string[];
  readonly alternatives?: string;
}

const ATLAS_FRAMES =
  "script_resource.cpp:CheckAtlasArguments reads a non-empty frames table, else both frame_start and frame_end with CheckFieldValue<int>";

const ATLAS_GEOMETRIES: ListFieldCorrection = {
  evidence: ATLAS_ARGUMENTS,
  binding: {
    file: ATLAS_BINDING_FILE,
    cFunction: "CheckAtlasArguments",
    contains:
      "if (num_geometries == 0) { luaL_error(L, \"Atlas requires at least one entry in the 'geometries' table\"); }",
  },
};
const ATLAS_ANIMATIONS: ListFieldCorrection = {
  evidence: `${ATLAS_ARGUMENTS}; ${ATLAS_FRAMES}`,
  binding: {
    file: ATLAS_BINDING_FILE,
    cFunction: "CheckAtlasArguments",
    contains:
      "if (num_animations == 0) { luaL_error(L, \"Atlas requires at least one entry in the 'animations' table\"); }",
  },
  replaces: ["frame_start", "frame_end"],
  alternatives: "{ frames: [number, ...number[]] } | { frame_start: number; frame_end: number }",
};

export const LIST_FIELD_CORRECTIONS: ReadonlyMap<string, ListFieldCorrection> = new Map<
  string,
  ListFieldCorrection
>([
  ...(["create_atlas", "set_atlas"] as const).flatMap((name) => [
    [`resource.${name}:param:table:geometries`, ATLAS_GEOMETRIES] as const,
    [`resource.${name}:param:table:animations`, ATLAS_ANIMATIONS] as const,
  ]),
  ["resource.atlas:member:geometries", ATLAS_GEOMETRIES],
  ["resource.atlas:member:animations", ATLAS_ANIMATIONS],
]);

// Apply LIST_FIELD_CORRECTIONS to this slot's fields. An entry keyed to this
// slot that names no field, names a field that is not a list, or replaces a
// member the field does not carry throws, so a renamed field or member cannot
// leave a stale correction looking applied. Returns a new array; never mutates
// its input.
export function applyListFieldCorrections(
  elementName: string,
  slotKind: "param" | "return" | undefined,
  slotName: string | undefined,
  fields: readonly TableField[],
  bindingEvidence: ReadonlySet<string>,
): TableField[] {
  if (slotKind !== "param" || slotName === undefined) return [...fields];
  const prefix = `${tableSlotKey(elementName, slotKind, slotName)}:`;
  const applied = new Set<string>();
  const corrected = fields.map((field): TableField => {
    const key = `${prefix}${field.name}`;
    const correction = evidencedEntry(
      "LIST_FIELD_CORRECTIONS",
      LIST_FIELD_CORRECTIONS,
      key,
      bindingEvidence,
    );
    if (correction === undefined) return field;
    applied.add(field.name);
    if (field.isList !== true) {
      throw new Error(`list-field correction names a field that is not a list: ${key}`);
    }
    const replaces = correction.replaces ?? [];
    const missing = replaces.filter(
      (name) => !(field.fields ?? []).some((member) => member.name === name),
    );
    if (missing.length > 0) {
      throw new Error(`list-field correction ${key} replaces no member: ${missing.join(", ")}`);
    }
    return {
      ...field,
      nonEmpty: true,
      ...(field.fields === undefined
        ? {}
        : { fields: field.fields.filter((member) => !replaces.includes(member.name)) }),
      ...(correction.alternatives === undefined ? {} : { alternatives: correction.alternatives }),
    };
  });
  const stale = [...LIST_FIELD_CORRECTIONS]
    .filter(
      ([key, correction]) =>
        key.startsWith(prefix) &&
        !applied.has(key.slice(prefix.length)) &&
        pinnedEntryApplies("LIST_FIELD_CORRECTIONS", key, correction, bindingEvidence),
    )
    .map(([key]) => key);
  if (stale.length > 0) {
    throw new Error(`list-field correction names no recovered field: ${stale.sort().join(", ")}`);
  }
  return corrected;
}

// Append the member TABLE_SLOT_FIELD_ADDITIONS supplies for this slot, after
// every field the parser recovered. Throws on an addition whose field the parse
// already produced: upstream has documented it, and the entry is stale.
// Returns a new array; never mutates the parser's result.
export function applyFieldAdditions(
  elementName: string,
  slotKind: "param" | "return" | undefined,
  slotName: string | undefined,
  fields: readonly TableField[],
  bindingEvidence: ReadonlySet<string>,
): TableField[] {
  if (slotKind === undefined || slotName === undefined) return [...fields];
  const key = tableSlotKey(elementName, slotKind, slotName);
  const addition = evidencedEntry(
    "TABLE_SLOT_FIELD_ADDITIONS",
    TABLE_SLOT_FIELD_ADDITIONS,
    key,
    bindingEvidence,
  );
  if (addition === undefined) return [...fields];
  for (const added of addition.fields) {
    if (fields.some((field) => field.name === added.name)) {
      throw new Error(`field addition names a recovered field: ${key}:${added.name}`);
    }
  }
  return [...fields, ...addition.fields];
}

// Pin a parser-recovered field's TS type from TABLE_FIELD_TYPE_OVERRIDES,
// leaving every other field parser-authoritative. A field the override does not
// name is returned unchanged; a field it names gains a `tsType` (emitted
// verbatim, treated as recovered by the audit). Returns a new array; never
// mutates the parser's result. Mirrors applyNestedFieldCurations.
export function applyFieldTypeOverrides(
  elementName: string,
  slotKind: "param" | "return" | undefined,
  slotName: string | undefined,
  fields: readonly TableField[],
  bindingEvidence: ReadonlySet<string>,
): TableField[] {
  if (slotKind === undefined || slotName === undefined) return [...fields];
  const prefix = `${tableSlotKey(elementName, slotKind, slotName)}:`;
  const typed = (field: TableField, path: string): TableField => {
    const key = `${prefix}${path}`;
    const override = TABLE_FIELD_TYPE_OVERRIDES.get(key);
    return override === undefined ||
      (override.binding !== undefined &&
        !bindingEvidence.has(pinEvidenceKey("TABLE_FIELD_TYPE_OVERRIDES", key)))
      ? field
      : { ...field, tsType: override.ts };
  };
  return fields.map((field) => {
    const own = typed(field, field.name);
    if (own.fields === undefined) return own;
    const parent = `${field.name}${field.isList === true ? "[]" : ""}`;
    const nested = own.fields.map((child) => typed(child, `${parent}.${child.name}`));
    return nested.every((child, i) => child === own.fields?.[i]) ? own : { ...own, fields: nested };
  });
}

/**
 * Recover a Defold `function(...)` callback-signature token into a TypeScript
 * function type. The token carries parameter names but no inner types, so each
 * param is typed `unknown`; arity and names are preserved so the callback stays
 * self-documenting on hover. Return is `void` — Defold callbacks are
 * side-effecting and the engine ignores any returned value. A param that is not
 * a valid TS identifier (e.g. the nested `function(function())`) is named
 * positionally `argN`. Returns `null` for any non-`function(...)` token, which
 * is the scope boundary both the emitter and the audit key off.
 *
 * Lives here rather than in `core-types.ts` because that module is fed verbatim
 * to typescript-to-lua as ambient source, and TSTL rejects regex literals.
 */
export function recoverCallbackSignature(token: string): string | null {
  const named = callbackTokenParameterNames(token);
  if (named === null) return null;
  return `(${named.map((n) => `${n}: unknown`).join(", ")}) => void`;
}

export function callbackTokenParameterNames(token: string): string[] | null {
  const match = /^function\((.*)\)$/.exec(token);
  if (match === null) return null;
  const body = match[1] ?? "";
  const raw = body.trim() === "" ? [] : body.split(",");
  return raw.map((param, index) => {
    const trimmed = param.trim();
    return TS_IDENTIFIER.test(trimmed) ? trimmed : `arg${index}`;
  });
}

// The trailing `([^<]*)` captures the plain prose immediately after the type
// span up to the next tag. The "is this a list?" signal ("a list of …") lives in
// that prose, never in the field name or type token.
const TABLE_FIELD =
  /<dt>\s*<code>([^<]+)<\/code>\s*<\/dt>\s*<dd>\s*<span class="type">([^<]+)<\/span>([^<]*)/g;
const LIST_PROSE = /\ba list of\b/i;
// The slot-level array signal ("an array of …" / "a list of …" / the
// records-collection "table of tables" form) lives in the prose preceding the
// field list, never in a field's own `<dd>` (that is the per-field `LIST_PROSE`
// path). `isSlotLevelList` therefore tests only the substring before the first
// `<dl>`/`<ul>`/`<li>`, so a field-internal list marker can never wrap the whole
// slot. The `tables? of tables?` clause wraps the compute/material getters whose
// return doc opens "A table of tables, where each entry …".
export const SLOT_LEVEL_LIST_PROSE = /\b(an?\s+array of|a\s+list of|tables?\s+of\s+tables?)\b/i;
export function isSlotLevelList(doc: string): boolean {
  const prefix = doc.split(/<dl>|<ul>|<li>/i)[0] ?? "";
  return SLOT_LEVEL_LIST_PROSE.test(prefix);
}
// The oracle for the fidelity audit: a records-collection return slot is any
// "array/list/collection of tables" or "table of tables" form. Intentionally
// broader than `SLOT_LEVEL_LIST_PROSE` (which names only the forms the emitter
// actually wraps) so a records-collection wording the wrap trigger stops
// recognizing re-surfaces as a counted loss, keeping the gate and the emitted
// surface coupled. Scoped to the prose before the field list, same as above.
export const RECORDS_COLLECTION_PROSE =
  /\b(an?\s+(?:array|list|collection)\s+of\s+tables?|tables?\s+of\s+tables?)\b/i;
export function isRecordsCollectionSlot(doc: string): boolean {
  const prefix = doc.split(/<dl>|<ul>|<li>/i)[0] ?? "";
  return RECORDS_COLLECTION_PROSE.test(prefix);
}
const FLATTENED_TABLE = /<li>\s*<dl>/;
// A number-list slot's element type is read from the brace form a "a list of …"
// `<dd>` ends with: `in the form {px0, py0, ..., pxn, pyn}` / `{i0, i1, ..., in}`.
// Every comma-separated token must be a numeric placeholder — an optional letter
// axis prefix then a digit (`px0`, `i2`, `0`) or the symbolic nth-index `pxn`/`un`
// — or an ellipsis; at least one must carry a digit. A brace body with quotes,
// nested braces, or plain word identifiers is not a number list and stays `Record`.
const NUMBER_LIST_BRACE = /\bin the form (?:of\s+)?\{([^}]*)\}/i;
const NUMBER_LIST_TOKEN = /^(?:[a-z]*\d+|[a-z]+n|\.\.\.|…)$/i;
function isNumberListForm(prose: string): boolean {
  const brace = NUMBER_LIST_BRACE.exec(prose);
  if (brace === null) return false;
  const body = brace[1] ?? "";
  if (/["<{]/.test(body)) return false;
  const tokens = body
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return false;
  let numeric = 0;
  for (const token of tokens) {
    if (!NUMBER_LIST_TOKEN.test(token)) return false;
    if (/\d/.test(token)) numeric += 1;
  }
  return numeric > 0;
}

// The `<ul>` typed-field shape lists a field as `<span class="type">T</span>
// <code>name</code>` — type first, name second, the reverse of the `<dl>` form.
const UL_TABLE_FIELD = /<li>\s*<span class="type">([^<]+)<\/span>\s*<code>([^<]+)<\/code>/g;
const DASH_TABLE_FIELD =
  /^\s*-\s*(?:<code>([^<]+)<\/code>|([A-Za-z_$][A-Za-z0-9_$]*))\s*<span class="type">([^<]+)<\/span>/gm;
// The code-dash shape names the field first inside a `<code>` and puts the dash
// between the name and its type span: `<code>NAME</code> - <span
// class="type">T</span>` (`sys.open_url`'s `target`). Untyped value lists in the
// same doc (`<code>_self</code> - prose`) carry no type span and never match.
const CODE_DASH_TABLE_FIELD = /<code>([^<]+)<\/code>\s*-\s*<span class="type">([^<]+)<\/span>/g;
// A cross-reference table doc carries no inline fields, only a pointer to a
// sibling element: `See <a href="…#<element.name>">…`. The capture is the
// fragment after `#` — the referenced element's full name. Non-global: a single
// match suffices and keeps `.exec` stateless.
const CROSS_REF_TABLE = /See\s+<a href="[^"]*#([^"]+)">/;
// A doc enumerating its own *typed* fields inline (`<dt>` or typed `<li>` items)
// owns its field list; a `See` anchor beside it is supplementary detail, not the
// slot's source of truth. The pure-pointer cross-reference branch fires only for
// a doc with no inline list of its own. When the inline list is an *untyped
// name-only* `<ul>` (`<li>NAME</li>`, no `<span class="type">`) the names alone
// recover nothing, so the supplementary branch adopts the referenced sibling's
// fields filtered to those names (`resource.get_atlas` lists
// `texture`/`geometries`/`animations` then points at `resource.set_atlas`).
const OWN_FIELD_LIST_MARKUP = /<dt>|<li>/;
// Plain `<li>NAME</li>` items — a bare identifier with no `<span class="type">`,
// `<code>`, or nested markup. Used to read the field *names* a supplementary
// cross-reference slot enumerates; the sibling supplies the types. Does not match
// the typed `<li>` forms `parseUlFields` handles, the flattened `<li><dl>` form,
// or multi-word prose `<li>` items.
const UL_NAME_FIELD = /<li>\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*<\/li>/g;

/**
 * Recover a `table`-typed slot's field structure from its doc HTML. Three
 * regular field shapes are recognised: the `<dl>` definition list
 * (`<dt><code>NAME</code></dt><dd><span class="type">T</span>…`), the `<ul>`
 * typed list (`<li><span class="type">T</span> <code>NAME</code>…`,
 * type-before-name), and dash-list option fields (`- NAME <span
 * class="type">T</span>` or `- <code>NAME</code> <span class="type">T</span>`,
 * name-before-type), and the code-dash form (`<code>NAME</code> - <span
 * class="type">T</span>`, name-in-code then dash then type). They all use the
 * same `<span class="type">` form `parseProperty` reads from a PROPERTY brief.
 * Returns the ordered `{ name, types }[]` (types split on `|`) when at least one
 * field matches, `null` otherwise — the boundary both the emitter and the
 * fidelity audit key off so the gate and the emitted surface cannot drift. The
 * `<dl>` form takes precedence; the `<ul>`, dash-list, and code-dash fallbacks
 * fire only when the earlier forms yield nothing.
 *
 * Lives here beside `recoverCallbackSignature` rather than in `core-types.ts`
 * because that module is fed verbatim to typescript-to-lua, which rejects regex
 * literals.
 */
export interface TableField {
  name: string;
  types: string[];
  fields?: TableField[];
  isList?: boolean;
  numberList?: boolean;
  optional?: boolean;
  // Set only by REQUIRED_FIELD_CORRECTIONS: the engine raises without the field,
  // so it keeps no `?` even on a param-side option bag.
  required?: boolean;
  // Set only by LIST_FIELD_CORRECTIONS: the engine raises on an empty list, so
  // the list emits as `[E, ...E[]]`, and its element is intersected with the
  // alternative field sets the binding accepts.
  nonEmpty?: boolean;
  alternatives?: string;
  // A hand-curated field whose faithful TS shape is not a plain token union
  // (e.g. a nested vector array, or a documented value union with an array
  // branch): inlineTableType emits this verbatim and the audit treats it as
  // recovered. Only ever set on a curation-authored field, with already-mapped
  // TS names — never from the parser — so it introduces no unmapped token.
  tsType?: string;
}

function parseUlFields(doc: string): TableField[] {
  const fields: TableField[] = [];
  for (const match of doc.matchAll(UL_TABLE_FIELD)) {
    const name = (match[2] ?? "").trim();
    const types = splitTypeTokens(match[1] ?? "");
    if (name.length > 0) fields.push({ name, types });
  }
  return fields;
}

function parseUlNames(doc: string): string[] {
  const names: string[] = [];
  for (const match of doc.matchAll(UL_NAME_FIELD)) {
    const name = (match[1] ?? "").trim();
    if (name.length > 0) names.push(name);
  }
  return names;
}

function parseDashListFields(doc: string): TableField[] {
  const fields: TableField[] = [];
  for (const match of doc.matchAll(DASH_TABLE_FIELD)) {
    const name = (match[1] ?? match[2] ?? "").trim();
    const types = splitTypeTokens(match[3] ?? "");
    if (name.length > 0) fields.push({ name, types });
  }
  return fields;
}

function parseCodeDashFields(doc: string): TableField[] {
  const fields: TableField[] = [];
  for (const match of doc.matchAll(CODE_DASH_TABLE_FIELD)) {
    const name = (match[1] ?? "").trim();
    const types = splitTypeTokens(match[2] ?? "");
    if (name.length > 0) fields.push({ name, types });
  }
  return fields;
}

function splitTypeTokens(raw: string): string[] {
  return raw
    .split("|")
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

// Resolver from a referenced element's name to that element's first
// `table`-typed param-or-return doc. Threaded into `parseTableFields` so a
// cross-reference slot can adopt the referenced sibling's already-recovered
// fields. The resolver is module-scoped, so a cross-module anchor never
// resolves (left for a later slice).
export type TableDocResolver = (elementName: string) => string | undefined;

interface TableDocSource {
  name: string;
  slots: readonly { types: readonly string[]; doc: string }[];
}

export function buildTableDocResolver(sources: readonly TableDocSource[]): TableDocResolver {
  const docByName = new Map<string, string>();
  for (const source of sources) {
    if (docByName.has(source.name)) continue;
    const tableSlot = source.slots.find((slot) => slot.types.includes("table"));
    if (tableSlot !== undefined) docByName.set(source.name, tableSlot.doc);
  }
  return (elementName) => docByName.get(elementName);
}

export function parseTableFields(
  doc: string,
  resolver?: TableDocResolver,
  slotName?: string,
): TableField[] | null {
  const fields: TableField[] = [];
  for (const match of doc.matchAll(TABLE_FIELD)) {
    const name = (match[1] ?? "").trim();
    const types = splitTypeTokens(match[2] ?? "");
    if (name.length === 0) continue;
    const field: TableField = { name, types };
    const prose = match[3] ?? "";
    if (types.includes("table") && LIST_PROSE.test(prose)) {
      field.isList = true;
      if (isNumberListForm(prose)) field.numberList = true;
    }
    fields.push(field);
  }
  if (FLATTENED_TABLE.test(doc) && fields.some((field) => isTableField(field))) {
    return groupFlattenedTableFields(fields);
  }
  // Nested recovery, scoped to the one unambiguous shape: a `<dl>` declaring a
  // single `table`-typed field whose keys sit in an immediately-following
  // top-level `<ul>` typed-field list. Attach the `<ul>` fields as that field's
  // nested shape so the slot recovers as a nested object instead of a `Record`.
  //
  // Unless the header restates the slot it describes (`window.get_safe_area`'s
  // `safe_area` return documented under a `safe_area` header): that is a
  // restatement, not a nesting level, and wrapping it emits a level the engine
  // never returns. Only a caller that knows the slot name can tell the two
  // apart, so the `<ul>` keys are returned directly when they match.
  if (fields.length === 1) {
    const only = fields[0];
    if (only && only.types.length === 1 && only.types[0] === "table") {
      const nested = parseUlFields(doc);
      if (nested.length > 0) {
        if (slotName !== undefined && slotName === only.name) return nested;
        only.fields = nested;
        return [only];
      }
    }
  }
  if (fields.length === 0) {
    for (const field of parseUlFields(doc)) fields.push(field);
  }
  if (fields.length === 0) {
    for (const field of parseDashListFields(doc)) fields.push(field);
  }
  if (fields.length === 0) {
    for (const field of parseCodeDashFields(doc)) fields.push(field);
  }
  if (fields.length > 0) return fields;
  // The direct parsers recovered nothing. If a resolver is present and the doc
  // is a cross-reference pointer, adopt the referenced element's fields. Recurse
  // without the resolver — the depth-1 / cycle guard: a referenced doc that is
  // itself only another cross-ref anchor recovers nothing.
  if (resolver !== undefined && !OWN_FIELD_LIST_MARKUP.test(doc)) {
    const ref = CROSS_REF_TABLE.exec(doc);
    const target = ref?.[1];
    if (target !== undefined) {
      const resolved = resolver(target);
      if (resolved !== undefined) return parseTableFields(resolved);
    }
  }
  // Supplementary cross-reference: an untyped name-only `<ul>` (recovered nothing
  // above) beside a `See <sibling>` pointer. Adopt the referenced sibling's
  // recovered fields, filtered to the names the own `<ul>` enumerates — the
  // filter is load-bearing: it excludes sibling fields this slot does not list,
  // so the recovery cannot raise the table-granularity loss count. One hop: the
  // sibling is resolved without the resolver (depth-1 / cycle guard).
  if (resolver !== undefined && OWN_FIELD_LIST_MARKUP.test(doc)) {
    const names = parseUlNames(doc);
    const ref = CROSS_REF_TABLE.exec(doc);
    const target = ref?.[1];
    if (names.length > 0 && target !== undefined) {
      const resolved = resolver(target);
      if (resolved !== undefined) {
        const resolvedFields = parseTableFields(resolved);
        if (resolvedFields !== null) {
          const wanted = new Set(names);
          const filtered = resolvedFields.filter((field) => wanted.has(field.name));
          if (filtered.length > 0) return filtered;
        }
      }
    }
  }
  return null;
}

function isTableField(field: TableField): boolean {
  return field.types.length === 1 && field.types[0] === "table";
}

function groupFlattenedTableFields(fields: readonly TableField[]): TableField[] {
  const grouped: TableField[] = [];
  let open: TableField | undefined;
  for (const field of fields) {
    if (isTableField(field)) {
      grouped.push(field);
      open = field;
      continue;
    }
    if (open === undefined) {
      grouped.push(field);
      continue;
    }
    open.fields ??= [];
    open.fields.push(field);
  }
  return grouped;
}

// A TYPEDEF whose aliased type the engine binding contradicts, replaced verbatim.
// Member overrides reach only a STRUCT, and these alias inline LuaLS tables.
// Each applies only while the typedef still aliases exactly its `upstream` tokens,
// in order, so a changed upstream typedef is emitted as written rather than
// shadowed; `typedef-correction-provenance.test.ts` pins every entry against the
// retained ref-docs. Keyed by the typedef's ref-doc name. An entry carries one
// of `CorrectionPins`.
export interface TypedefAliasCorrection extends CorrectionPins {
  readonly upstream: readonly string[];
  readonly ts: string;
  readonly reason: string;
}

// One arm per shape a script can build, in upstream's order, each keyed by its
// own shape-type constant.
const BULLET3D_SHAPE_ARMS = [
  ["SPHERE", "diameter: number"],
  ["BOX", "dimensions: Vector3"],
  ["CAPSULE", "diameter: number; height: number"],
  ["HULL", "vertices: Vector3[]"],
] as const;

export const TYPEDEF_ALIAS_CORRECTIONS: ReadonlyMap<string, TypedefAliasCorrection> = new Map([
  [
    "render.render_target_params",
    {
      upstream: [
        "{ type?:graphics.TEXTURE_TYPE, sample_count?:integer, [graphics.BUFFER_TYPE]:render.render_target_buffer_params }",
      ],
      ts: "{ type?: render.RenderTargetTextureType; sample_count?: number } & { [key: number]: render.RenderTargetBufferParams }",
      reason:
        'render_script.cpp:RenderScript_RenderTarget raises "Invalid render target texture type" on any `type` but graphics.TEXTURE_TYPE_2D and graphics.TEXTURE_TYPE_CUBE_MAP',
      refDoc: {
        contains:
          "Supported values are graphics.TEXTURE_TYPE_2D and graphics.TEXTURE_TYPE_CUBE_MAP.",
      },
    },
  ],
  [
    "b2d.shape_create_definition",
    {
      upstream: [
        "{ shape:b2d.shape.definition, density?:number, friction?:number, restitution?:number, material?:integer, sensor?:boolean, is_sensor?:boolean, filter?:b2d.filter }",
        "{ type:b2d.shape.SHAPE_TYPE, radius?:number, center?:vector3, center1?:vector3, center2?:vector3, v0?:vector3, v1?:vector3, v2?:vector3, v3?:vector3, hx?:number, hy?:number, angle?:number, vertices?:vector3[], density?:number, friction?:number, restitution?:number, material?:integer, sensor?:boolean, is_sensor?:boolean, filter?:b2d.filter }",
      ],
      ts: B2D_V3_SHAPE_CREATE_TS,
      reason:
        'v3/script_box2d_shape_v3.cpp:CheckShapeCreateDef reads the geometry from any non-nil `shape` and raises "Shape user_data is not supported." on any non-nil `user_data`',
      binding: B2D_V3_SHAPE_CREATE_BINDING,
    },
  ],
  [
    "bullet3d.shape.definition",
    {
      upstream: [
        "{ type:bullet3d.shape.SHAPE_TYPE, diameter:number, position?:vector3, rotation?:quaternion, target_rotation?:quaternion }",
        "{ type:bullet3d.shape.SHAPE_TYPE, dimensions:vector3, position?:vector3, rotation?:quaternion, target_rotation?:quaternion }",
        "{ type:bullet3d.shape.SHAPE_TYPE, diameter:number, height:number, position?:vector3, rotation?:quaternion, target_rotation?:quaternion }",
        "{ type:bullet3d.shape.SHAPE_TYPE, vertices:vector3[], position?:vector3, rotation?:quaternion, target_rotation?:quaternion }",
      ],
      ts: BULLET3D_SHAPE_ARMS.map(
        ([kind, fields]) =>
          `{ type: typeof bullet3d.shape.SHAPE_TYPE_${kind}; ${fields}; position?: Vector3; rotation?: Quaternion; target_rotation?: Quaternion }`,
      ).join(" | "),
      reason:
        'script_bullet3d_shape.cpp:CheckBullet3DShapeDef reads only the fields of the table\'s own `type` and raises "Unsupported shape type" on any other, a mesh included',
      binding: {
        file: "gamesys/src/gamesys/scripts/bullet3d/script_bullet3d_shape.cpp",
        cFunction: "CheckBullet3DShapeDef",
        contains: '} else { luaL_error(L, "Unsupported shape type %d.", shape_def->m_Type); }',
      },
    },
  ],
]);

// A handle the type map widens (`constant_buffer` takes named constants) keeps
// that shape, so annotating with the alias loses nothing the handle-returning
// function yields.
//
// An engine typedef that names its aliased type: a `userdata`/`number` handle the
// type map resolves (`timer_handle`, `buffer_data`) aliases that mapping, an
// unresolved one keeps the brand, and any other aliased type (a union, literals, a
// record) aliases the type itself. A handle the type map resolves to a core
// global (`vector` -> `Vector`, `resource_data` -> `Hash`) declares nothing, since
// its slots already name the global: `null`.
function typedefAlias(
  typedef: ApiTypedef,
  local: string,
  rawMapType: (token: string) => string,
  mapType: DefoldTypeMapper,
  bindingEvidence: ReadonlySet<string>,
): string | null {
  const brand = `Opaque<"${typedef.name}">`;
  const aliasOf = typedef.aliasOf ?? [];
  const correction = evidencedEntry(
    "TYPEDEF_ALIAS_CORRECTIONS",
    TYPEDEF_ALIAS_CORRECTIONS,
    typedef.name,
    bindingEvidence,
  );
  if (
    correction !== undefined &&
    aliasOf.length === correction.upstream.length &&
    aliasOf.every((token, i) => token === correction.upstream[i])
  ) {
    return `type ${local} = ${correction.ts};`;
  }
  if (aliasOf.length > 0 && !isHandleAlias(aliasOf)) {
    const armType: DefoldTypeMapper = DISCRIMINATED_MESSAGE_UNIONS.has(typedef.name)
      ? (token, position) => discriminatedMessageArm(token) ?? mapType(token, position)
      : mapType;
    return `type ${local} = ${unionFromTokens(aliasOf, armType)};`;
  }
  const mapped = rawMapType(typedef.name);
  if (mapped.startsWith(brand)) return `type ${local} = ${mapped};`;
  if (aliasOf.length > 0 && CORE_GLOBAL_TYPES.has(mapped)) return null;
  const resolved = aliasOf.length > 0 && mapped !== "unknown" && mapped !== local;
  return `type ${local} = ${resolved ? mapped : brand};`;
}

// The global types `core-types.ts` declares that the engine vocabulary maps a
// handle to.
const CORE_GLOBAL_TYPES: ReadonlySet<string> = new Set([
  "Hash",
  "Matrix4",
  "Quaternion",
  "Url",
  "Vector",
  "Vector3",
  "Vector4",
]);

function isHandleAlias(aliasOf: readonly string[]): boolean {
  return aliasOf.length === 1 && (aliasOf[0] === "userdata" || aliasOf[0] === "number");
}

// A `STRUCT` or aliasing `TYPEDEF` placed at its local path (`shape_data`,
// `on_input.action`) under the module that emits it.
interface TypeDeclaration {
  name: string;
  path: string;
  // The declaration's lines at `indent`, its keyword line led by `decl`.
  lines: (indent: string, decl: string) => string[];
  signature: string;
}

// A typedef with no aliased type keeps the flat-name rule it always had; one that
// names its aliased type, and every struct, sits at its name less the module
// prefix, nested when that local is dotted. Every leaf goes through
// `engineTypeName`, and `skip` matches a typedef by its reference local or its
// renamed path. Typedefs come before structs, each in document order.
function collectTypeDeclarations(
  module: ApiModule,
  skip: ReadonlySet<string>,
  rawMapType: (token: string) => string,
  mapType: DefoldTypeMapper,
  bindingEvidence: ReadonlySet<string>,
): TypeDeclaration[] {
  const prefix = `${module.namespace}.`;
  const out: TypeDeclaration[] = [];
  const localOf = (name: string): string | null => {
    const local = stripPrefix(name, prefix);
    return local.split(".").every((segment) => TS_IDENTIFIER.test(segment)) ? local : null;
  };
  for (const t of module.typedefs) {
    const local =
      t.aliasOf === undefined ? (TS_IDENTIFIER.test(t.name) ? t.name : null) : localOf(t.name);
    if (local === null) continue;
    const path = renamedLeaf(local);
    if (skip.has(local) || skip.has(path)) continue;
    const name = path.slice(path.lastIndexOf(".") + 1);
    const signature = typedefAlias(t, name, rawMapType, mapType, bindingEvidence);
    if (signature === null) continue;
    out.push({
      name,
      path,
      lines: (indent, decl) => [`${indent}${decl}${signature}`],
      signature,
    });
  }
  for (const struct of module.structs ?? []) {
    const local = localOf(struct.name);
    if (local === null || skip.has(local)) continue;
    out.push(structDeclaration(struct, local, mapType, module.structs ?? [], bindingEvidence));
  }
  return out;
}

export function memberCorrectionKey(struct: string, field: string): string {
  return `${struct}:member:${field}`;
}

// A member-keyed LIST_FIELD_CORRECTIONS entry over a `T[]` member: `T` with the
// replaced members omitted, rendered by the prose-field list renderer.
function correctedListMemberType(
  struct: ApiStruct,
  member: ApiStructMember,
  correction: ListFieldCorrection,
  structs: readonly ApiStruct[],
  mapType: DefoldTypeMapper,
): string {
  const key = memberCorrectionKey(struct.name, member.name);
  const element = member.type.endsWith("[]") ? member.type.slice(0, -2) : undefined;
  if (element === undefined || element.length === 0) {
    throw new Error(`list-field correction names a member that is not a list: ${key}`);
  }
  const replaces = correction.replaces ?? [];
  const elementStruct = structs.find((candidate) => candidate.name === element);
  const missing = replaces.filter(
    (name) => !(elementStruct?.members ?? []).some((candidate) => candidate.name === name),
  );
  if (missing.length > 0) {
    throw new Error(`list-field correction ${key} replaces no member: ${missing.join(", ")}`);
  }
  const mapped = mapType(element);
  const object =
    replaces.length === 0
      ? mapped
      : `Omit<${mapped}, ${replaces.map((name) => JSON.stringify(name)).join(" | ")}>`;
  return nestedFieldType(
    {
      name: member.name,
      types: [],
      isList: true,
      nonEmpty: true,
      ...(correction.alternatives === undefined ? {} : { alternatives: correction.alternatives }),
    },
    object,
  );
}

function structDeclaration(
  struct: ApiStruct,
  local: string,
  mapType: DefoldTypeMapper,
  structs: readonly ApiStruct[],
  bindingEvidence: ReadonlySet<string>,
): TypeDeclaration {
  const path = renamedLeaf(local);
  const name = path.slice(path.lastIndexOf(".") + 1);
  const memberPrefix = memberCorrectionKey(struct.name, "");
  const declared = new Set(struct.members.map((member) => member.name));
  const redundant = [...STRUCT_MEMBER_ADDITIONS.keys()].filter(
    (key) => key.startsWith(memberPrefix) && declared.has(key.slice(memberPrefix.length)),
  );
  if (redundant.length > 0) {
    throw new Error(
      `struct member addition names a declared member: ${redundant.sort().join(", ")}`,
    );
  }
  const added = [...STRUCT_MEMBER_ADDITIONS]
    .filter(
      ([key]) =>
        key.startsWith(memberPrefix) &&
        bindingEvidence.has(pinEvidenceKey("STRUCT_MEMBER_ADDITIONS", key)),
    )
    .map(([key, addition]) => ({ ...addition.member, name: key.slice(memberPrefix.length) }));
  const stale = [
    ...REQUIRED_FIELD_CORRECTIONS.keys(),
    ...[...LIST_FIELD_CORRECTIONS]
      .filter(([key, list]) =>
        pinnedEntryApplies("LIST_FIELD_CORRECTIONS", key, list, bindingEvidence),
      )
      .map(([key]) => key),
    ...[...TABLE_FIELD_TYPE_OVERRIDES]
      .filter(([key, retype]) =>
        pinnedEntryApplies("TABLE_FIELD_TYPE_OVERRIDES", key, retype, bindingEvidence),
      )
      .map(([key]) => key),
    ...OPTIONAL_MEMBER_CORRECTIONS.keys(),
  ].filter((key) => key.startsWith(memberPrefix) && !declared.has(key.slice(memberPrefix.length)));
  if (stale.length > 0) {
    throw new Error(`member-keyed field correction names no member: ${stale.sort().join(", ")}`);
  }
  const members = [...struct.members, ...added].map((member) => {
    const key = memberCorrectionKey(struct.name, member.name);
    const list = evidencedEntry(
      "LIST_FIELD_CORRECTIONS",
      LIST_FIELD_CORRECTIONS,
      key,
      bindingEvidence,
    );
    const retyped = evidencedEntry(
      "TABLE_FIELD_TYPE_OVERRIDES",
      TABLE_FIELD_TYPE_OVERRIDES,
      key,
      bindingEvidence,
    );
    const optional =
      (member.isOptional || OPTIONAL_MEMBER_CORRECTIONS.has(key)) &&
      !REQUIRED_FIELD_CORRECTIONS.has(key);
    const type =
      list !== undefined
        ? correctedListMemberType(struct, member, list, structs, mapType)
        : retyped !== undefined
          ? retyped.ts
          : member.type === ""
            ? "unknown"
            : mapType(member.type);
    return {
      doc: member.doc,
      line: `${TS_IDENTIFIER.test(member.name) ? member.name : JSON.stringify(member.name)}${optional ? "?" : ""}: ${type};`,
    };
  });
  return {
    name,
    path,
    lines: (indent, decl) => {
      const memberIndent = `${indent}${INDENT}`;
      return [
        ...summaryDocLines(struct.brief, struct.description, indent),
        `${indent}${decl}interface ${name} {`,
        ...members.flatMap((member) => [
          ...summaryDocLines(member.doc, "", memberIndent),
          `${memberIndent}${member.line}`,
        ]),
        `${indent}}`,
      ];
    },
    signature: interfaceSignature(
      name,
      members.map((member) => member.line),
    ),
  };
}

// Nested declarations join the group at their path, which is created when no
// member lives there; the flat ones are returned in name order.
function placeTypeDeclarations(
  declarations: readonly TypeDeclaration[],
  nestedRoot: Map<string, NestedGroup>,
): TypeDeclaration[] {
  const byName = (a: TypeDeclaration, b: TypeDeclaration) => a.name.localeCompare(b.name);
  const topLevel: TypeDeclaration[] = [];
  for (const declaration of declarations) {
    if (declaration.path === declaration.name) {
      topLevel.push(declaration);
      continue;
    }
    const group = nestedGroupAt(nestedRoot, declaration.path.split(".").slice(0, -1));
    group.typeDeclarations.push(declaration);
    group.typeDeclarations.sort(byName);
  }
  return topLevel.sort(byName);
}

// The mappers both emit surfaces read. `mapType` is the engine vocabulary with
// the surface's leaves, the module's own declared types, those `declaredTypes`
// names from other modules, and constant tokens branded. `rawMapType`, read only
// for a typedef's own name, leaves the declared paths out: a handle typedef
// (`editor.schema`) would otherwise map to its own path and alias itself.
function moduleTypeMappers(
  module: ApiModule,
  constantsByFqn: ReadonlyMap<string, ApiConstant>,
  options: EmitOptions | undefined,
): { rawMapType: (token: string) => string; mapType: DefoldTypeMapper } {
  const leaves = options?.typeLeaves;
  const rawMapType = options?.mapType ?? mapTypeWithVocabulary({ leaves });
  const baseMapType =
    options?.mapType ??
    mapTypeWithVocabulary({
      leaves,
      declared: new Map([...declaredTypePaths([module]), ...(options?.declaredTypes ?? [])]),
    });
  const knownConstantFqns = options?.knownConstantFqns;
  const mapType: DefoldTypeMapper = (token, position) =>
    constantsByFqn.has(token) || knownConstantFqns?.has(token)
      ? brandType(token, constantsByFqn.get(token))
      : baseMapType(token, position);
  return { rawMapType, mapType };
}

/**
 * Move each `STRUCT` and aliasing `TYPEDEF` to the module whose namespace is the
 * longest prefix of its name (`b2d.joint.revolute_definition`, declared in the
 * `b2d` doc, moves to `b2d.joint`). A name no module prefixes stays with the
 * module that declares it. A declaration the home already declares under the
 * same kind and name, or that an earlier module already routed there, is
 * dropped, so the home's own copy wins; a type sharing a value's name
 * (`resource.atlas`) is untouched. A function moves the same way (1.13.2 files
 * `bullet3d.collision_object.get_shapes` in the shape doc), since the emitter
 * declares only the functions under a module's own namespace. A moved type
 * records the module that declared it as `declaredIn`. Modules with nothing
 * moved in or out are returned as-is.
 */
export function routeTypeDeclarations(modules: readonly ApiModule[]): ApiModule[] {
  const homeOf = (name: string, declaring: string): string => {
    let home = declaring;
    let longest = -1;
    for (const { namespace } of modules) {
      if (name.startsWith(`${namespace}.`) && namespace.length > longest) {
        home = namespace;
        longest = namespace.length;
      }
    }
    return home;
  };
  const incoming = new Map<
    string,
    { structs: ApiStruct[]; typedefs: ApiTypedef[]; functions: ApiFunction[] }
  >();
  const into = (namespace: string) => {
    let bucket = incoming.get(namespace);
    if (bucket === undefined) {
      bucket = { structs: [], typedefs: [], functions: [] };
      incoming.set(namespace, bucket);
    }
    return bucket;
  };
  const kept = modules.map((module) => {
    const structs = (module.structs ?? []).filter((struct) => {
      const home = homeOf(struct.name, module.namespace);
      if (home === module.namespace) return true;
      into(home).structs.push({ ...struct, declaredIn: module.namespace });
      return false;
    });
    const typedefs = module.typedefs.filter((typedef) => {
      if (typedef.aliasOf === undefined) return true;
      const home = homeOf(typedef.name, module.namespace);
      if (home === module.namespace) return true;
      into(home).typedefs.push({ ...typedef, declaredIn: module.namespace });
      return false;
    });
    const functions = module.functions.filter((fn) => {
      const home = homeOf(fn.name, module.namespace);
      if (home === module.namespace) return true;
      into(home).functions.push(fn);
      return false;
    });
    return structs.length === (module.structs ?? []).length &&
      typedefs.length === module.typedefs.length &&
      functions.length === module.functions.length
      ? module
      : { ...module, structs, typedefs, functions };
  });
  return kept.map((module) => {
    const bucket = incoming.get(module.namespace);
    if (bucket === undefined) return module;
    const unclaimed = (names: Set<string>) => (declaration: { name: string }) => {
      if (names.has(declaration.name)) return false;
      names.add(declaration.name);
      return true;
    };
    const structNames = new Set((module.structs ?? []).map((struct) => struct.name));
    const typedefNames = new Set(module.typedefs.map((typedef) => typedef.name));
    // A function keeps every overload one doc files, so the home's own name wins
    // over another doc's copy of it without collapsing the incoming overloads.
    const functionNames = new Set(module.functions.map((fn) => fn.name));
    return {
      ...module,
      structs: [...(module.structs ?? []), ...bucket.structs.filter(unclaimed(structNames))],
      typedefs: [...module.typedefs, ...bucket.typedefs.filter(unclaimed(typedefNames))],
      functions: [
        ...module.functions,
        ...bucket.functions.filter((fn) => !functionNames.has(fn.name)),
      ],
    };
  });
}

/**
 * The TS path of every `ENUM`, `STRUCT` and aliasing `TYPEDEF` the (routed)
 * modules declare, keyed by its Lua name: the name itself when it sits under its
 * module's namespace, else that name nested under the module, with its leaf
 * through `engineTypeName` (`on_input.action` in `go` is `go.on_input.Action`).
 */
export function declaredTypePaths(modules: readonly ApiModule[]): Map<string, string> {
  const paths = new Map<string, string>();
  for (const module of modules) {
    const qualified = (name: string): string =>
      name.startsWith(`${module.namespace}.`) ? name : `${module.namespace}.${name}`;
    for (const { name } of [
      ...(module.enums ?? []),
      ...(module.structs ?? []),
      ...module.typedefs.filter((t) => t.aliasOf !== undefined),
    ]) {
      paths.set(name, renamedLeaf(qualified(name)));
    }
  }
  return paths;
}

// The TS spelling of each constant group the modules declare, keyed
// `<ns>.<GROUP>`: an `ENUM` or aliasing `TYPEDEF` one of them carries, else a
// named `CONSTANT_UNION_ALIASES` row homed in one of them.
export function constantGroupSpellings(modules: readonly ApiModule[]): Map<string, string> {
  const spellings = declaredTypePaths(modules);
  const namespaces = new Set(modules.map((module) => module.namespace));
  for (const row of CONSTANT_UNION_ALIASES) {
    if (!("name" in row) || !namespaces.has(row.home)) continue;
    const group = `${row.home}.${row.name}`;
    if (!spellings.has(group)) spellings.set(group, constantUnionSpelling(row));
  }
  return spellings;
}

// A dotted type path with its last segment through `engineTypeName`: the
// namespace segments mirror the engine's functions and stay as they are.
function renamedLeaf(path: string): string {
  const dot = path.lastIndexOf(".");
  return `${path.slice(0, dot + 1)}${engineTypeName(path.slice(dot + 1))}`;
}

export function emitDeclarations(documented: ApiModule, options?: EmitOptions): string {
  const module = withUndocumentedConstants(documented, options?.registeredConstants);
  const prefix = `${module.namespace}.`;

  const constantsByFqn = new Map(module.constants.map((c) => [c.name, c]));
  const knownConstantFqns = options?.knownConstantFqns;
  const translations = options?.translations ?? {};
  const urlParameters = options?.urlParameters ?? [];
  const bindingEvidence = options?.bindingEvidence ?? new Set<string>();
  const nilRaisingSlots = options?.nilRaisingSlots;
  const baseNotes = indexBaseNoteResolver(options?.indexBaseSource ?? "engine");
  const { rawMapType, mapType } = moduleTypeMappers(module, constantsByFqn, options);
  const constantTokens = constantSlotTokenResolver(
    module,
    new Set([...constantsByFqn.keys(), ...(knownConstantFqns ?? [])]),
    options?.withheldFunctions,
  );

  const constants = module.constants
    .map((c) => prepareConstant(c, prefix))
    .filter((entry): entry is PreparedConstant => entry !== null)
    .sort((a, b) => a.name.localeCompare(b.name));

  const variables = module.variables
    .map((v) => prepareVariable(v, prefix))
    .filter((entry): entry is PreparedVariable => entry !== null)
    .sort((a, b) => a.name.localeCompare(b.name));

  const functions = module.functions
    .filter((fn) => !isMisfiled(fn))
    .map((fn) => prepareFunction(fn, prefix))
    .filter((entry): entry is PreparedFunction => entry !== null)
    .sort((a, b) =>
      a.name === b.name
        ? a.original.parameters.length - b.original.parameters.length
        : a.name.localeCompare(b.name),
    );

  const resolver = buildTableDocResolver(
    module.functions.map((fn) => ({
      name: fn.name,
      slots: [...fn.parameters, ...fn.returnValues],
    })),
  );

  // Colon methods (`client:send`) are FUNCTION elements named `<receiver>:<method>`
  // and are NOT namespace-prefixed, so they fail the flat-identifier test in
  // prepareFunction (the colon) and are absent from `functions`. A returned handle
  // is defined entirely by these methods; emit each receiver as a method-bearing
  // interface, the same non-flat recovery the dns nested-namespace pass does one
  // container shape shallower.
  const handleGroups = collectHandleMethodGroups(module);
  const handleInterfaces = collectHandleInterfaces(
    module.namespace,
    handleGroups,
    mapType,
    resolver,
    constantTokens,
    urlParameters,
    bindingEvidence,
  );

  // A typedef that also has colon methods is emitted as a method-bearing
  // interface below, not an opaque brand alias.
  const collectedTypes = collectTypeDeclarations(
    module,
    handleTypedefNames(module.namespace, handleGroups.keys()),
    rawMapType,
    mapType,
    bindingEvidence,
  );

  // Nested members (`socket.dns.toip`, `editor.ui.COLOR.TEXT`) fail the
  // flat-identifier test in `prepareVariable`/`prepareFunction` above (the
  // stripped local has a dot), so they are absent from `variables`/`functions`.
  // `completeNestedTree` re-collects them into a tree keyed by their full leading
  // path, re-stripping against `<namespace>.<path>.` so the emitted identifier is
  // the final segment, then attaches enum aliases, places nested types and binds.
  // One or two leading identifier segments qualify; anything deeper, and any
  // non-identifier segment, stays dropped.
  const { nestedRoot, enumAliases, topLevelTypes } = completeNestedTree(
    module,
    prefix,
    collectedTypes,
  );

  // A re-export alias (`export { _x as x }`) switches the ambient namespace out
  // of its implicit-export mode, so once any alias is present every sibling
  // declaration must carry an explicit `export` keyword to stay visible. The
  // keyword is otherwise omitted to keep every alias-free module byte-identical.
  const bindings = topLevelBindings(module, prefix, nestedRoot);
  const hasAliases = bindings.size > 0;
  const decl = hasAliases ? "export " : "";

  const lines: string[] = [];
  for (const docLine of namespaceDocLines(module, translations, bindingEvidence)) {
    lines.push(docLine);
  }
  lines.push(`declare namespace ${module.namespace} {`);

  for (const declaration of topLevelTypes) lines.push(...declaration.lines(INDENT, decl));
  if (options?.ownsConstantUnionAliases !== false) {
    for (const aliasDecl of constantUnionAliasDeclarations(
      module.namespace,
      new Set(enumAliases.all.map((alias) => alias.path)),
    )) {
      lines.push(`${INDENT}${decl}${aliasDecl}`);
    }
  }
  for (const { declaration } of overloadSlotAliasDeclarations(
    [...module.functions, ...(options?.withheldFunctions ?? [])],
    collectedTypes,
    prefix,
    mapType,
    constantTokens,
    urlParameters,
    bindingEvidence,
  )) {
    lines.push(`${INDENT}${decl}${declaration}`);
  }
  for (const alias of enumAliases.topLevel) {
    lines.push(
      `${INDENT}${decl}${unionAliasDeclaration(alias.name, alias.members, alias.nilable)}`,
    );
  }
  const handleIndent = `${INDENT}${INDENT}`;
  for (const { name, members } of handleInterfaces) {
    lines.push(`${INDENT}${decl}interface ${name} extends NonTable {`);
    for (const { fn, text } of members) {
      for (const docLine of functionDocLines(
        fn.original,
        translations,
        baseNotes,
        bindingEvidence,
        handleIndent,
      )) {
        lines.push(docLine);
      }
      lines.push(`${handleIndent}${text}`);
    }
    lines.push(`${INDENT}}`);
  }
  for (const c of constants) {
    for (const docLine of summaryDocLines(c.original.brief, c.original.description, INDENT)) {
      lines.push(docLine);
    }
    const reserved = bindings.has(c.name);
    lines.push(
      `${INDENT}${reserved ? "" : decl}const ${bindings.get(c.name) ?? c.name}: ${constantType(c)};`,
    );
  }
  for (const v of variables) {
    // A reserved-name member's `_`-prefixed declaration stays un-exported so it
    // is local-only (not reachable as `ns._x`); the alias below re-exports it
    // under the public reserved name.
    const reserved = bindings.has(v.name);
    const emitName = bindings.get(v.name) ?? v.name;
    const line = emitVariable(v, emitName, mapType, bindingEvidence);
    if (line !== null) {
      for (const docLine of summaryDocLines(v.original.brief, v.original.description, INDENT)) {
        lines.push(docLine);
      }
      lines.push(`${INDENT}${reserved ? "" : decl}${line}`);
    }
  }
  const armRoleOf = box2dArmRoles(functions);
  for (const fn of functions) {
    const role = armRoleOf(fn);
    if (role === "merged") continue;
    const reserved = bindings.has(fn.name);
    const emitName = bindings.get(fn.name) ?? fn.name;
    if (role.v3 !== undefined) {
      for (const docLine of box2dArmDocLines(
        fn.original,
        role.v3.original,
        translations,
        baseNotes,
        bindingEvidence,
      )) {
        lines.push(docLine);
      }
      const line = box2dBackendSignature(
        fn,
        role.v3,
        emitName,
        mapType,
        resolver,
        constantTokens,
        urlParameters,
        bindingEvidence,
      );
      lines.push(`${INDENT}${reserved ? "" : decl}function ${line}`);
      continue;
    }
    for (const arm of callArms(fn, nilRaisingSlots, module.structs ?? [], bindingEvidence)) {
      for (const docLine of functionDocLines(fn.original, translations, baseNotes, bindingEvidence))
        lines.push(docLine);
      const line = emitFunction(
        arm,
        emitName,
        mapType,
        resolver,
        constantTokens,
        urlParameters,
        bindingEvidence,
      );
      lines.push(`${INDENT}${reserved ? "" : decl}${line}`);
    }
    const alternative = firstSlotAlternative(fn, module.namespace);
    if (alternative !== null) {
      // The overload documents its own parameters, so its hover names the base
      // of the index it takes. Its examples are the primary signature's.
      const { examples: _examples, ...overloadDoc } = alternative.original;
      for (const docLine of functionDocLines(overloadDoc, translations, baseNotes, bindingEvidence))
        lines.push(docLine);
      const overload = emitFunction(
        alternative,
        emitName,
        mapType,
        resolver,
        constantTokens,
        urlParameters,
        bindingEvidence,
      );
      lines.push(`${INDENT}${reserved ? "" : decl}${overload}`);
    }
  }

  // A reserved segment shares the binding of a same-named member, so one alias
  // line re-exports both.
  for (const [publicName, binding] of [...bindings].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`${INDENT}export { ${binding} as ${publicName} };`);
  }

  const emitNestedLevel = (
    level: ReadonlyMap<string, NestedGroup>,
    indent: string,
    outerDecl: string,
    outerBindings: ReadonlyMap<string, string>,
  ): void => {
    for (const segment of [...level.keys()].sort((a, b) => a.localeCompare(b))) {
      const group = level.get(segment) as NestedGroup;
      const bodyIndent = `${indent}${INDENT}`;
      // A reserved-name member inside a nested namespace gets the same recovery as
      // a top-level one: emitted un-exported under its scope's binding and
      // re-exported under the reserved name. The alias switches this namespace out
      // of implicit-export mode, so its siblings then need an explicit `export` to
      // stay reachable. A reserved segment is itself declared under the parent's
      // binding, merging with a same-named function, and reached through the
      // parent's alias.
      const segmentDecl = group.bindings.size > 0 ? "export " : "";
      const segmentBinding = outerBindings.get(segment);
      lines.push(
        `${indent}${segmentBinding === undefined ? outerDecl : ""}namespace ${segmentBinding ?? segment} {`,
      );
      for (const declaration of group.typeDeclarations) {
        lines.push(...declaration.lines(bodyIndent, segmentDecl));
      }
      for (const alias of group.enumAliases) {
        lines.push(
          `${bodyIndent}${segmentDecl}${unionAliasDeclaration(alias.name, alias.members, alias.nilable)}`,
        );
      }
      for (const c of group.constants) {
        for (const docLine of summaryDocLines(
          c.original.brief,
          c.original.description,
          bodyIndent,
        )) {
          lines.push(docLine);
        }
        const reserved = group.bindings.has(c.name);
        lines.push(
          `${bodyIndent}${reserved ? "" : segmentDecl}const ${group.bindings.get(c.name) ?? c.name}: ${constantType(c)};`,
        );
      }
      for (const v of group.variables) {
        const reserved = group.bindings.has(v.name);
        const emitName = group.bindings.get(v.name) ?? v.name;
        for (const docLine of summaryDocLines(
          v.original.brief,
          v.original.description,
          bodyIndent,
        )) {
          lines.push(docLine);
        }
        lines.push(
          `${bodyIndent}${reserved ? "" : segmentDecl}${emitVariable(v, emitName, mapType, bindingEvidence)}`,
        );
      }
      for (const fn of group.functions) {
        const reserved = group.bindings.has(fn.name);
        const emitName = group.bindings.get(fn.name) ?? fn.name;
        for (const docLine of functionDocLines(
          fn.original,
          translations,
          baseNotes,
          bindingEvidence,
          bodyIndent,
        )) {
          lines.push(docLine);
        }
        lines.push(
          `${bodyIndent}${reserved ? "" : segmentDecl}${emitFunction(fn, emitName, mapType, resolver, constantTokens, urlParameters, bindingEvidence)}`,
        );
      }
      for (const [publicName, binding] of [...group.bindings].sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        lines.push(`${bodyIndent}export { ${binding} as ${publicName} };`);
      }
      emitNestedLevel(group.children, bodyIndent, segmentDecl, group.bindings);
      lines.push(`${indent}}`);
    }
  };
  emitNestedLevel(nestedRoot, INDENT, decl, bindings);

  if (module.properties.length > 0) {
    const members = [...module.properties].sort((a, b) => a.name.localeCompare(b.name));
    lines.push(`${INDENT}${decl}interface ${PROPERTIES_INTERFACE} {`);
    for (const p of members) {
      for (const member of emitPropertyMembers(p, mapType, module.namespace, bindingEvidence)) {
        for (const docLine of summaryDocLines(p.brief, p.description, `${INDENT}${INDENT}`)) {
          lines.push(docLine);
        }
        lines.push(`${INDENT}${INDENT}${member}`);
      }
    }
    lines.push(`${INDENT}}`);
  }

  lines.push("}");
  if (GENERATED_CATALOG_KINDS.has(module.namespace) && module.properties.length > 0) {
    lines.push("interface SceneComponentCatalogs {");
    lines.push(`${INDENT}${module.namespace}: ${module.namespace}.${PROPERTIES_INTERFACE};`);
    lines.push("}");
  }
  return `${lines.join("\n")}\n`;
}

// One `type <alias> = <slot type>;` per `OVERLOAD_SLOT_ALIASES` slot these
// functions carry, in alias order, skipping an alias one of the module's
// top-level type `declarations` already names. The type is the one
// `emitFunction` reports for the slot, so it reads as the function's own
// signature would. The resolver spans these functions alone, leaving the
// module's own untouched.
function overloadSlotAliasDeclarations(
  functions: readonly ApiFunction[],
  declarations: readonly TypeDeclaration[],
  prefix: string,
  mapType: DefoldTypeMapper,
  constantTokens: ConstantSlotTokens,
  urlParameters: UrlParameterTable,
  bindingEvidence: ReadonlySet<string>,
): { name: string; declaration: string }[] {
  const declared = new Set(
    declarations
      .filter((declaration) => declaration.path === declaration.name)
      .map((declaration) => declaration.name),
  );
  const resolver = buildTableDocResolver(
    functions.map((fn) => ({ name: fn.name, slots: [...fn.parameters, ...fn.returnValues] })),
  );
  const types = new Map<string, string>();
  for (const fn of functions) {
    for (const [position, p] of fn.parameters.entries()) {
      const alias = OVERLOAD_SLOT_ALIASES.get(tableSlotKey(fn.name, "param", p.name));
      if (alias === undefined || declared.has(alias)) continue;
      const prepared = prepareFunction(fn, prefix);
      if (prepared === null) continue;
      const slots: Record<string, SlotType> = {};
      emitFunction(
        prepared,
        prepared.name,
        mapType,
        resolver,
        constantTokens,
        urlParameters,
        bindingEvidence,
        slots,
      );
      const slot = slots[slotKey("param", position, p.name)];
      if (slot === undefined) {
        throw new Error(`${fn.name} reports no type for its aliased slot "${p.name}"`);
      }
      const seen = types.get(alias);
      if (seen !== undefined && seen !== slot.type) {
        throw new Error(`${alias} is typed both ${seen} and ${slot.type}`);
      }
      types.set(alias, slot.type);
    }
  }
  return [...types]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, type]) => ({ name, declaration: `type ${name} = ${type};` }));
}

// A method of a handle interface: the member text the declarations print inside
// the interface, which its FUNCTION entry signs too.
interface HandleMember {
  fn: PreparedFunction;
  text: string;
  slotTypes: SlotTypes;
}

// Each handle interface a module's colon methods declare, sorted by name, with
// its methods in group order.
function collectHandleInterfaces(
  namespace: string,
  handleGroups: ReadonlyMap<string, readonly PreparedFunction[]>,
  mapType: DefoldTypeMapper,
  resolver: TableDocResolver,
  constantTokens: ConstantSlotTokens,
  urlParameters: UrlParameterTable,
  bindingEvidence: ReadonlySet<string>,
): { name: string; members: HandleMember[] }[] {
  return [...handleGroups]
    .map(([receiver, group]) => ({
      name: handleInterfaceName(namespace, receiver),
      members: group.map((fn): HandleMember => {
        const slotTypes: Record<string, SlotType> = {};
        const text = emitMethod(
          fn,
          mapType,
          resolver,
          constantTokens,
          urlParameters,
          bindingEvidence,
          slotTypes,
        );
        return { fn, text, slotTypes };
      }),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// An interface signed on one line, each member line followed by a space.
function interfaceSignature(name: string, members: readonly string[]): string {
  return `interface ${name} { ${members.map((member) => `${member} `).join("")}}`;
}

/**
 * Every documented slot's rendered TS type and optionality, keyed
 * `param|return:<position>:<raw ref-doc name>`. The position is part of the key
 * because a multi-return can carry several unnamed slots (`push.schedule`
 * renders two), which a name-only key would collapse into one. Each `type`
 * appears verbatim inside the symbol's own `tsSignature` as the slot's printed
 * operand (an interior omissible slot keeps its `| undefined` arm), and
 * `optional` is whether the name carries `?` there, so a consumer rendering a
 * slot beside that signature cannot contradict it. Returns and slots folded into
 * a rest element are never `optional`.
 */
export interface SlotType {
  readonly type: string;
  readonly optional: boolean;
}

export type SlotTypes = Readonly<Record<string, SlotType>>;

function slotKey(kind: "param" | "return", position: number, name: string): string {
  return `${kind}:${position}:${name}`;
}

/** One emitted symbol's identity paired with its rendered TS signature text. */
export interface SymbolSignature {
  readonly identity: ApiSymbolIdentity;
  readonly tsSignature: string;
  readonly slotTypes: SlotTypes;
}

/**
 * Render each emitted symbol's authoritative TS signature through the same
 * prepare/emit helpers {@link emitDeclarations} uses, keyed by the identity the
 * availability matrix joins on. This is the single declaration-backed source for
 * the shared `api-signatures.json` artifact: the same `mapType` (constant
 * branding) and table-doc resolver produce text that appears verbatim in the
 * committed `.d.ts`, and nested members come from the same
 * {@link collectNestedGroups} tree the declaration emitter walks, so neither
 * surface can decide on its own which members are nested or how deep they go.
 * The caller applies the same `skipFunctions` filter the `.d.ts` generation
 * does, so a dropped member never yields a signature. A top-level function the
 * declaration emits with a first-slot alternative overload carries one arm per
 * line, primary first, the same convention as the authored fold; its
 * `slotTypes` describe the primary arm only.
 */
export function emitSymbolSignatures(
  documented: ApiModule,
  options?: EmitOptions,
): SymbolSignature[] {
  const module = withUndocumentedConstants(documented, options?.registeredConstants);
  const prefix = `${module.namespace}.`;
  const constantsByFqn = new Map(module.constants.map((c) => [c.name, c]));
  const knownConstantFqns = options?.knownConstantFqns;
  const urlParameters = options?.urlParameters ?? [];
  const bindingEvidence = options?.bindingEvidence ?? new Set<string>();
  const nilRaisingSlots = options?.nilRaisingSlots;
  const { rawMapType, mapType } = moduleTypeMappers(module, constantsByFqn, options);
  const constantTokens = constantSlotTokenResolver(
    module,
    new Set([...constantsByFqn.keys(), ...(knownConstantFqns ?? [])]),
    options?.withheldFunctions,
  );
  const resolver = buildTableDocResolver(
    module.functions.map((fn) => ({
      name: fn.name,
      slots: [...fn.parameters, ...fn.returnValues],
    })),
  );

  const out: SymbolSignature[] = [];
  const fnIdentity = (fn: ApiFunction): ApiSymbolIdentity => ({
    namespace: module.namespace,
    kind: "FUNCTION",
    name: fn.name,
    signature: normalizedFunctionSignature(fn),
  });

  // The tree is completed and bound by `completeNestedTree`, as `emitDeclarations`
  // completes it, so each member signs under the binding its declaration carries
  // and each enum alias signs only where the declaration declares it.
  const handleGroups = collectHandleMethodGroups(module);
  const typeDeclarations = collectTypeDeclarations(
    module,
    handleTypedefNames(module.namespace, handleGroups.keys()),
    rawMapType,
    mapType,
    bindingEvidence,
  );
  const { nestedRoot, enumAliases } = completeNestedTree(module, prefix, typeDeclarations);
  const bindings = topLevelBindings(module, prefix, nestedRoot);
  const emitName = (name: string): string => bindings.get(name) ?? name;

  // A member with no call list (constant, variable, property, typedef) documents
  // no slot, so it reports an empty map rather than being absent from the ledger.
  const NO_SLOTS: SlotTypes = {};

  const preparedFunctions = module.functions.flatMap((fn) => {
    if (isMisfiled(fn)) return [];
    const prepared = prepareFunction(fn, prefix);
    return prepared === null ? [] : [prepared];
  });
  const armRoleOf = box2dArmRoles(preparedFunctions);
  for (const prepared of preparedFunctions) {
    const fn = prepared.original;
    const role = armRoleOf(prepared);
    if (role === "merged") continue;
    const slotTypes: Record<string, SlotType> = {};
    if (role.v3 !== undefined) {
      const signature = box2dBackendSignature(
        prepared,
        role.v3,
        emitName(prepared.name),
        mapType,
        resolver,
        constantTokens,
        urlParameters,
        bindingEvidence,
        slotTypes,
      );
      out.push({ identity: fnIdentity(fn), tsSignature: `function ${signature}`, slotTypes });
      continue;
    }
    const [first = prepared, ...later] = callArms(
      prepared,
      nilRaisingSlots,
      module.structs ?? [],
      bindingEvidence,
    );
    const primary = emitFunction(
      first,
      emitName(prepared.name),
      mapType,
      resolver,
      constantTokens,
      urlParameters,
      bindingEvidence,
      slotTypes,
    );
    const alternative = firstSlotAlternative(prepared, module.namespace);
    const arms = [...later, ...(alternative === null ? [] : [alternative])].map((arm) =>
      emitFunction(
        arm,
        emitName(prepared.name),
        mapType,
        resolver,
        constantTokens,
        urlParameters,
        bindingEvidence,
      ),
    );
    const tsSignature = [primary, ...arms].join("\n");
    out.push({ identity: fnIdentity(fn), tsSignature, slotTypes });
  }

  const nested = flattenNestedGroups(nestedRoot);
  for (const c of nested.constants) {
    out.push({
      identity: {
        namespace: module.namespace,
        kind: "CONSTANT",
        name: c.fqn,
        signature: "",
      },
      tsSignature: `const ${nested.declaredName(c)}: ${constantType(c)};`,
      slotTypes: NO_SLOTS,
    });
  }
  for (const v of nested.variables) {
    out.push({
      identity: {
        namespace: module.namespace,
        kind: "VARIABLE",
        name: v.original.name,
        signature: "",
      },
      tsSignature: emitVariable(v, nested.declaredName(v), mapType, bindingEvidence),
      slotTypes: NO_SLOTS,
    });
  }
  for (const fn of nested.functions) {
    const slotTypes: Record<string, SlotType> = {};
    out.push({
      identity: fnIdentity(fn.original),
      tsSignature: emitFunction(
        fn,
        nested.declaredName(fn),
        mapType,
        resolver,
        constantTokens,
        urlParameters,
        bindingEvidence,
        slotTypes,
      ),
      slotTypes,
    });
  }

  // A handle interface signs as one line, as a struct does; each member is the
  // text its method's FUNCTION entry signs.
  for (const { name, members } of collectHandleInterfaces(
    module.namespace,
    handleGroups,
    mapType,
    resolver,
    constantTokens,
    urlParameters,
    bindingEvidence,
  )) {
    for (const { fn, text, slotTypes } of members) {
      out.push({ identity: fnIdentity(fn.original), tsSignature: text, slotTypes });
    }
    out.push({
      identity: { namespace: module.namespace, kind: "TYPEDEF", name, signature: "" },
      tsSignature: interfaceSignature(
        name,
        members.map((member) => member.text),
      ),
      slotTypes: NO_SLOTS,
    });
  }

  for (const c of module.constants) {
    const prepared = prepareConstant(c, prefix);
    if (prepared === null) continue;
    out.push({
      identity: { namespace: module.namespace, kind: "CONSTANT", name: c.name, signature: "" },
      tsSignature: `const ${emitName(prepared.name)}: ${constantType(prepared)};`,
      slotTypes: NO_SLOTS,
    });
  }

  for (const v of module.variables) {
    const prepared = prepareVariable(v, prefix);
    if (prepared === null) continue;
    out.push({
      identity: { namespace: module.namespace, kind: "VARIABLE", name: v.name, signature: "" },
      tsSignature: emitVariable(prepared, emitName(prepared.name), mapType, bindingEvidence),
      slotTypes: NO_SLOTS,
    });
  }

  // A key-range property emits several members that share one type; its entry
  // carries the first, which is verbatim in the `.d.ts` and is what the `/api`
  // render layer reduces to `<placeholder>: <type>`.
  for (const p of module.properties) {
    const [firstMember = ""] = emitPropertyMembers(p, mapType, module.namespace, bindingEvidence);
    out.push({
      identity: { namespace: module.namespace, kind: "PROPERTY", name: p.name, signature: "" },
      tsSignature: firstMember,
      slotTypes: NO_SLOTS,
    });
  }

  // A struct signs as its interface on one line; each member line is verbatim in
  // the declarations.
  for (const declaration of typeDeclarations) {
    out.push({
      identity: {
        namespace: module.namespace,
        kind: "TYPEDEF",
        name: declaration.path,
        signature: "",
      },
      tsSignature: declaration.signature,
      slotTypes: NO_SLOTS,
    });
  }

  // An overload-slot alias is declared exactly where the declarations carry it,
  // so it signs from the same functions and the same declared set.
  for (const { name, declaration } of overloadSlotAliasDeclarations(
    [...module.functions, ...(options?.withheldFunctions ?? [])],
    typeDeclarations,
    prefix,
    mapType,
    constantTokens,
    urlParameters,
    bindingEvidence,
  )) {
    out.push({
      identity: { namespace: module.namespace, kind: "TYPEDEF", name, signature: "" },
      tsSignature: declaration,
      slotTypes: NO_SLOTS,
    });
  }

  // The module's constant-union aliases travel as typedefs too: a signature that
  // names one carries no member list of its own, so the docs read the members
  // from here rather than from the emitter's table.
  const ownedAliases =
    options?.ownsConstantUnionAliases === false
      ? []
      : ownedConstantUnionAliases(
          module.namespace,
          new Set(enumAliases.all.map((alias) => alias.path)),
        );
  for (const row of ownedAliases) {
    const name = engineTypeName(row.name);
    out.push({
      identity: { namespace: module.namespace, kind: "TYPEDEF", name, signature: "" },
      tsSignature: unionAliasDeclaration(name, row.members),
      slotTypes: NO_SLOTS,
    });
  }

  // An enum alias is keyed by its declared local path (`Status`, `ui.Color`),
  // as the constant-union aliases above are keyed by their declared name.
  for (const alias of enumAliases.all) {
    out.push({
      identity: {
        namespace: module.namespace,
        kind: "TYPEDEF",
        name: renamedLeaf(alias.path),
        signature: "",
      },
      tsSignature: unionAliasDeclaration(alias.name, alias.members, alias.nilable),
      slotTypes: NO_SLOTS,
    });
  }

  return out;
}

interface PreparedConstant {
  name: string;
  fqn: string;
  original: ApiConstant;
}

interface PreparedFunction {
  name: string;
  original: ApiFunction;
  // Parameter positions declared required whatever their doc says: the
  // nil-raising slots an arm of `nilRaisingArms` takes.
  required?: ReadonlySet<number>;
  // A rewrite of the mapped type at a parameter position: the fields an arm of
  // `presenceArms` requires.
  retype?: ReadonlyMap<number, (type: string) => string>;
}

interface PreparedVariable {
  name: string;
  original: ApiVariable;
}

// One level of the nested-member tree: the members declared directly under a
// segment, plus the segments declared beneath it, and the `reservedBindings` of
// that scope's member and child-segment names.
interface NestedGroup {
  constants: PreparedConstant[];
  variables: PreparedVariable[];
  functions: PreparedFunction[];
  enumAliases: EnumAlias[];
  typeDeclarations: TypeDeclaration[];
  children: Map<string, NestedGroup>;
  bindings: Map<string, string>;
}

// One `ENUM`'s union alias: `name` is the declared identifier (`Color`), `path`
// the reference's local path under the module namespace (`ui.COLOR`), `members`
// the member FQNs.
interface EnumAlias {
  name: string;
  path: string;
  members: readonly string[];
  // Members typed `<ENUM>|nil`, whose arm drops the `undefined` their `const`
  // admits, as a slot naming one does.
  nilable: ReadonlySet<string>;
}

// A stripped local carrying one or two leading identifier segments before the
// member name (`dns.toip`, `COLOR.TEXT`, `schema.integer`). Three levels deep is
// beyond anything the vendored documents describe, so it stays dropped rather
// than half-emitted.
const NESTED_MEMBER_LOCAL = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*){1,2}$/;

// The group at `segments` under `root`, creating each missing level.
function nestedGroupAt(root: Map<string, NestedGroup>, segments: readonly string[]): NestedGroup {
  let level = root;
  let group: NestedGroup | undefined;
  for (const segment of segments) {
    let next = level.get(segment);
    if (next === undefined) {
      next = {
        constants: [],
        variables: [],
        functions: [],
        enumAliases: [],
        typeDeclarations: [],
        children: new Map(),
        bindings: new Map(),
      };
      level.set(segment, next);
    }
    group = next;
    level = next.children;
  }
  return group as NestedGroup;
}

function collectNestedGroups(module: ApiModule, prefix: string): Map<string, NestedGroup> {
  const root = new Map<string, NestedGroup>();
  const groupAt = (segments: readonly string[]): NestedGroup => nestedGroupAt(root, segments);
  const pathOf = (local: string): string[] => local.split(".").slice(0, -1);

  for (const c of module.constants) {
    const local = stripPrefix(c.name, prefix);
    if (!NESTED_MEMBER_LOCAL.test(local)) continue;
    const segments = pathOf(local);
    const prepared = prepareConstant(c, `${module.namespace}.${segments.join(".")}.`);
    if (prepared === null) continue;
    groupAt(segments).constants.push(prepared);
  }
  for (const v of module.variables) {
    const local = stripPrefix(v.name, prefix);
    if (!NESTED_MEMBER_LOCAL.test(local)) continue;
    const segments = pathOf(local);
    const prepared = prepareVariable(v, `${module.namespace}.${segments.join(".")}.`);
    if (prepared === null) continue;
    groupAt(segments).variables.push(prepared);
  }
  for (const fn of module.functions) {
    const local = stripPrefix(fn.name, prefix);
    if (!NESTED_MEMBER_LOCAL.test(local)) continue;
    const segments = pathOf(local);
    const prepared = prepareFunction(fn, `${module.namespace}.${segments.join(".")}.`);
    if (prepared === null) continue;
    groupAt(segments).functions.push(prepared);
  }

  const sortLevel = (level: Map<string, NestedGroup>): void => {
    for (const group of level.values()) {
      group.constants.sort((a, b) => a.name.localeCompare(b.name));
      group.variables.sort((a, b) => a.name.localeCompare(b.name));
      group.functions.sort((a, b) =>
        a.name === b.name
          ? a.original.parameters.length - b.original.parameters.length
          : a.name.localeCompare(b.name),
      );
      sortLevel(group.children);
    }
  };
  sortLevel(root);
  return root;
}

// The one order both emit surfaces complete a module's nested tree in, so each
// member and alias signs exactly as the declaration carries it: collect the
// groups, attach enum aliases, place the nested type declarations, then bind.
// Enum aliases attach before placement, so a segment that holds only a type
// gains none. `topLevelTypes` are the declarations placement leaves at the top.
function completeNestedTree(
  module: ApiModule,
  prefix: string,
  typeDeclarations: readonly TypeDeclaration[],
): {
  nestedRoot: Map<string, NestedGroup>;
  enumAliases: { topLevel: EnumAlias[]; all: EnumAlias[] };
  topLevelTypes: TypeDeclaration[];
} {
  const nestedRoot = collectNestedGroups(module, prefix);
  const topLevelConstants = module.constants.flatMap((c) => {
    const prepared = prepareConstant(c, prefix);
    return prepared === null ? [] : [prepared];
  });
  const enumAliases = collectEnumAliases(module, topLevelConstants, nestedRoot);
  const topLevelTypes = placeTypeDeclarations(typeDeclarations, nestedRoot);
  bindNestedGroups(nestedRoot);
  return { nestedRoot, enumAliases, topLevelTypes };
}

// Fill every group's `bindings` once the tree is complete, last in
// `completeNestedTree`: `placeTypeDeclarations` can still add a segment that
// holds only a type, and a reserved one needs its parent's binding as much as a
// member does.
function bindNestedGroups(level: ReadonlyMap<string, NestedGroup>): void {
  for (const group of level.values()) {
    group.bindings = reservedBindings([
      ...group.constants.map((c) => c.name),
      ...group.variables.map((v) => v.name),
      ...group.functions.map((fn) => fn.name),
      ...group.children.keys(),
    ]);
    bindNestedGroups(group.children);
  }
}

// Every member a nested tree holds, at any depth, in the order the declaration
// emitter walks it (segments sorted, each group's own members before its
// children). Callers that need no per-segment container read the tree through
// this rather than re-deriving which members are nested and how deep.
// `declaredName` is the name a member is declared under in its own group: its
// binding there when `bindNestedGroups` gave it one, else its name.
function flattenNestedGroups(level: ReadonlyMap<string, NestedGroup>): {
  constants: PreparedConstant[];
  variables: PreparedVariable[];
  functions: PreparedFunction[];
  declaredName: (member: PreparedConstant | PreparedVariable | PreparedFunction) => string;
} {
  const constants: PreparedConstant[] = [];
  const variables: PreparedVariable[] = [];
  const functions: PreparedFunction[] = [];
  const bindingOf = new Map<PreparedConstant | PreparedVariable | PreparedFunction, string>();
  const walk = (current: ReadonlyMap<string, NestedGroup>): void => {
    for (const segment of [...current.keys()].sort((a, b) => a.localeCompare(b))) {
      const group = current.get(segment) as NestedGroup;
      constants.push(...group.constants);
      variables.push(...group.variables);
      functions.push(...group.functions);
      for (const member of [...group.constants, ...group.variables, ...group.functions]) {
        const binding = group.bindings.get(member.name);
        if (binding !== undefined) bindingOf.set(member, binding);
      }
      walk(group.children);
    }
  };
  walk(level);
  const declaredName = (member: PreparedConstant | PreparedVariable | PreparedFunction): string =>
    bindingOf.get(member) ?? member.name;
  return { constants, variables, functions, declaredName };
}

// Each `ENUM`'s union alias, placed where its name lands: a flat local
// (`STATUS`) at the top of the namespace, a nested one (`ui.COLOR`) in the
// nested group `ui`, which the tree already holds when the members are nested
// beside it. An enum is aliased only when every member is declared, so the
// alias never names a constant the module does not emit. The nested groups
// gain their aliases in place; `topLevel` and `all` are in name order.
function collectEnumAliases(
  module: ApiModule,
  topLevelConstants: readonly PreparedConstant[],
  nestedRoot: Map<string, NestedGroup>,
): { topLevel: EnumAlias[]; all: EnumAlias[] } {
  const prefix = `${module.namespace}.`;
  const declared = new Set([
    ...topLevelConstants.map((c) => c.fqn),
    ...flattenNestedGroups(nestedRoot).constants.map((c) => c.fqn),
  ]);
  const nilable = new Set(module.constants.filter((c) => c.nilable).map((c) => c.name));
  const topLevel: EnumAlias[] = [];
  const all: EnumAlias[] = [];
  const enums = [...(module.enums ?? [])].sort((a, b) =>
    renamedLeaf(a.name).localeCompare(renamedLeaf(b.name)),
  );
  for (const e of enums) {
    if (e.members.length === 0 || !e.members.every((m) => declared.has(m))) continue;
    const path = stripPrefix(e.name, prefix);
    if (TS_IDENTIFIER.test(path)) {
      const alias = { name: engineTypeName(path), path, members: e.members, nilable };
      topLevel.push(alias);
      all.push(alias);
      continue;
    }
    if (!NESTED_MEMBER_LOCAL.test(path)) continue;
    const segments = path.split(".");
    const name = segments.pop() as string;
    let level = nestedRoot;
    let group: NestedGroup | undefined;
    for (const segment of segments) {
      group = level.get(segment);
      if (group === undefined) break;
      level = group.children;
    }
    if (group === undefined) continue;
    const alias = { name: engineTypeName(name), path, members: e.members, nilable };
    group.enumAliases.push(alias);
    all.push(alias);
  }
  return { topLevel, all };
}

function prepareFunction(fn: ApiFunction, prefix: string): PreparedFunction | null {
  const stripped = stripPrefix(fn.name, prefix);
  if (!TS_IDENTIFIER.test(stripped)) return null;
  return { name: stripped, original: fn };
}

// A `<receiver>:<method>` handle method, both segments bare identifiers. Deeper
// shapes and non-identifier segments do not match and stay dropped.
export const HANDLE_METHOD_LOCAL = /^[A-Za-z_$][\w$]*:[A-Za-z_$][\w$]*$/;

// Group a module's colon-method FUNCTION elements (`client:send`) by their
// receiver segment, each method prepared so its emitted name is the final
// segment. Receivers (and the methods within each) are returned unsorted; the
// emitter sorts for a stable surface. A non-identifier segment yields no group.
export function collectHandleMethodGroups(module: ApiModule): Map<string, PreparedFunction[]> {
  const prefix = `${module.namespace}.`;
  const groups = new Map<string, PreparedFunction[]>();
  for (const fn of module.functions) {
    const local = stripPrefix(fn.name, prefix);
    if (!HANDLE_METHOD_LOCAL.test(local)) continue;
    const receiver = local.slice(0, local.indexOf(":"));
    const prepared = prepareFunction(fn, fn.name.slice(0, fn.name.lastIndexOf(":") + 1));
    if (prepared === null) continue;
    const group = groups.get(receiver) ?? [];
    group.push(prepared);
    groups.set(receiver, group);
  }
  for (const group of groups.values()) {
    group.sort((a, b) =>
      a.name === b.name
        ? a.original.parameters.length - b.original.parameters.length
        : a.name.localeCompare(b.name),
    );
  }
  return groups;
}

function prepareConstant(c: ApiConstant, prefix: string): PreparedConstant | null {
  const stripped = stripPrefix(c.name, prefix);
  if (!TS_IDENTIFIER.test(stripped)) return null;
  return { name: stripped, fqn: c.name, original: c };
}

// Where the engine registers a constant as a string: the vendored binding file,
// and either the call there whose macro pushes the literal or the
// `lua_pushstring` / `lua_pushliteral` call itself.
export type StringConstantSource =
  | { readonly binding: string; readonly macro: string; readonly call: string }
  | { readonly binding: string; readonly push: string };

const GUI_SCRIPT = "engine/gui/src/gui_script.cpp";
const IMAGE_SCRIPT = "engine/gamesys/src/gamesys/scripts/script_image.cpp";

// Constants the engine registers as strings, keyed by FQN. The ref-docs give
// constants no type, and every other constant is a number;
// `string-constant-provenance.test.ts` reds when a vendored binding stops
// pushing one as a string.
export const STRING_CONSTANTS: ReadonlyMap<string, StringConstantSource> = new Map([
  ...[
    "position",
    "rotation",
    "euler",
    "scale",
    "color",
    "outline",
    "shadow",
    "size",
    "fill_angle",
    "inner_radius",
    "leading",
    "tracking",
    "slice9",
    "arc_radius",
    "arc_angle",
  ].map((prop): [string, StringConstantSource] => {
    const name = prop.toUpperCase();
    const call = `SETPROP(${prop}, ${name})`;
    return [`gui.PROP_${name}`, { binding: GUI_SCRIPT, macro: "SETPROP", call }];
  }),
  ...(
    [
      ["TYPE_RGB", "rgb"],
      ["TYPE_RGBA", "rgba"],
      ["TYPE_LUMINANCE", "l"],
      ["TYPE_LUMINANCE_ALPHA", "la"],
    ] as const
  ).map(([name, value]): [string, StringConstantSource] => [
    `image.${name}`,
    { binding: IMAGE_SCRIPT, macro: "SETCONSTANT", call: `SETCONSTANT(${name}, "${value}")` },
  ]),
  [
    "socket._VERSION",
    {
      binding: "engine/script/src/luasocket/luasocket.c",
      push: "lua_pushstring(L, LUASOCKET_VERSION)",
    },
  ],
]);

// Documented constants the engine never registers, keyed by FQN with the
// reason, so Lua reads each as nil. `nil-constant-provenance.test.ts` pins the
// keys to the accepted `constant-missing-binding` binding verdicts.
export const NIL_CONSTANTS: ReadonlyMap<string, string> = new Map([
  [
    "render.RENDER_TARGET_DEFAULT",
    "render_script.cpp registers no such field; render.set_render_target reads the nil as the default target",
  ],
]);

// Constants the engine registers but some release's ref-doc omits, keyed by FQN
// with the doc the emit carries. A surface gains an entry only where its ref-doc
// leaves the constant out and its engine bindings register it.
// `undocumented-constant-provenance.test.ts` reds an entry no committed target
// still needs. `sameValueAs` names the documented constant the engine registers
// with the same value; where the surface declares it, the back-fill takes its
// type, so a value compares equal to either spelling. `memberOf` names the
// ref-doc `ENUM` the engine returns the constant through; the back-fill joins it
// only on a surface whose ref-doc declares that enum, so an older surface
// without one keeps a plain constant.
export const UNDOCUMENTED_CONSTANTS: ReadonlyMap<
  string,
  { readonly doc: string; readonly sameValueAs?: string; readonly memberOf?: string }
> = new Map([
  [
    "render.CONTEXT_EVENT_CONTEXT_LOST",
    {
      doc: "The rendering context was lost. Rendering is paused and all graphics resources become invalid. Passed to the `render.set_listener` callback.",
    },
  ],
  [
    "render.CONTEXT_EVENT_CONTEXT_RESTORED",
    {
      doc: "The rendering context was restored. Rendering is still paused and graphics resources are still invalid, but can be reloaded. Passed to the `render.set_listener` callback.",
    },
  ],
  [
    "window.WINDOW_EVENT_ICONFIED",
    {
      doc: "Deprecated misspelling of `window.WINDOW_EVENT_ICONIFIED`, with the same value. The engine still registers it.",
      sameValueAs: "window.WINDOW_EVENT_ICONIFIED",
    },
  ],
  [
    "liveupdate.LIVEUPDATE_NOT_INITIALIZED",
    {
      doc: "Live update is not initialized. `liveupdate.add_mount` and `liveupdate.remove_mount` return it while live update is disabled.",
      memberOf: "liveupdate.LIVEUPDATE",
    },
  ],
]);

function withUndocumentedConstants(
  module: ApiModule,
  registered: ReadonlySet<string> | undefined,
): ApiModule {
  const prefix = `${module.namespace}.`;
  const documented = new Set(module.constants.map((c) => c.name));
  const backfill: ApiConstant[] = [];
  const joined = new Map<string, string[]>();
  for (const [fqn, { doc, sameValueAs, memberOf }] of UNDOCUMENTED_CONSTANTS) {
    if (!fqn.startsWith(prefix) || fqn.slice(prefix.length).includes(".")) continue;
    if (documented.has(fqn)) continue;
    if (registered !== undefined && !registered.has(fqn)) continue;
    const aliasOf =
      sameValueAs !== undefined && documented.has(sameValueAs) ? sameValueAs : undefined;
    backfill.push({
      name: fqn,
      brief: doc,
      description: "",
      ...(aliasOf === undefined ? {} : { aliasOf }),
    });
    if (memberOf !== undefined) joined.set(memberOf, [...(joined.get(memberOf) ?? []), fqn]);
  }
  if (backfill.length === 0) return module;
  const enums = module.enums?.map((e) => {
    const members = joined.get(e.name);
    return members === undefined ? e : { ...e, members: [...e.members, ...members] };
  });
  return {
    ...module,
    constants: [...module.constants, ...backfill],
    ...(enums === undefined ? {} : { enums }),
  };
}

// `constant` is the module's own element for `fqn`, absent for a constant another
// module declares; an `ENUM` member's value type rides on it.
function brandType(fqn: string, constant?: ApiConstant): string {
  // `undefined & { __brand }` collapses to `never`, so a nil constant takes no brand.
  if (NIL_CONSTANTS.has(fqn)) return "undefined";
  const base = constant?.valueType === "string" || STRING_CONSTANTS.has(fqn) ? "string" : "number";
  return `${base} & { readonly __brand: "${fqn}" }`;
}

// A declared constant's type. A nilable `ENUM` member admits `undefined` here
// only: a slot naming it still takes the brand, as the value it is documented to
// accept.
function constantType(c: PreparedConstant): string {
  if (c.original.aliasOf !== undefined) return `typeof ${c.original.aliasOf}`;
  const brand = brandType(c.fqn, c.original);
  return c.original.nilable === true && brand !== "undefined" ? `${brand} | undefined` : brand;
}

function prepareVariable(v: ApiVariable, prefix: string): PreparedVariable | null {
  const stripped = stripPrefix(v.name, prefix);
  if (!TS_IDENTIFIER.test(stripped)) return null;
  return { name: stripped, original: v };
}

function stripPrefix(name: string, prefix: string): string {
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

// When a scope's member or nested segment is named by a TS reserved word it
// cannot be declared directly, so it is declared under an internal binding and
// re-exported by a trailing `export { _x as x }` alias. `names` are every name
// the scope declares; the result maps each reserved one to its binding:
// `_<name>`, with a further `_` while another of the scope's names or an
// earlier binding already takes it. A reserved function and a reserved segment
// of one name share one binding. Non-reserved names have no entry.
function reservedBindings(names: Iterable<string>): Map<string, string> {
  const taken = new Set(names);
  const bindings = new Map<string, string>();
  const reserved = [...taken].filter((name) => TS_RESERVED_NAMES.has(name));
  for (const name of reserved.sort((a, b) => a.localeCompare(b))) {
    let binding = `_${name}`;
    while (taken.has(binding)) binding = `_${binding}`;
    taken.add(binding);
    bindings.set(name, binding);
  }
  return bindings;
}

// The top-level scope's bindings: its prepared constant, variable and function
// names, as `emitDeclarations` prepares them, plus its nested segment names.
function topLevelBindings(
  module: ApiModule,
  prefix: string,
  nestedRoot: ReadonlyMap<string, NestedGroup>,
): Map<string, string> {
  const names = (entry: { name: string } | null): string[] => (entry === null ? [] : [entry.name]);
  return reservedBindings([
    ...module.constants.flatMap((c) => names(prepareConstant(c, prefix))),
    ...module.variables.flatMap((v) => names(prepareVariable(v, prefix))),
    ...module.functions.flatMap((fn) => (isMisfiled(fn) ? [] : names(prepareFunction(fn, prefix)))),
    ...nestedRoot.keys(),
  ]);
}

// A variable whose ref-doc states its type only in prose, keyed by FQN. Each
// entry fills a slot upstream left empty; `emit-dts.test.ts` reds once the
// default target's ref-doc types it. `ts` is the emitted type; an entry carries
// one of `CorrectionPins`.
export interface VariableTypeOverride extends CorrectionPins {
  readonly ts: string;
}

export const VARIABLE_TYPE_OVERRIDES: ReadonlyMap<string, VariableTypeOverride> = new Map([
  [
    "editor.platform",
    {
      ts: '"x86_64-win32" | "x86_64-macos" | "arm64-macos" | "x86_64-linux"',
      refDoc: {
        contains:
          'A string, either: - "x86_64-win32" - "x86_64-macos" - "arm64-macos" - "x86_64-linux"',
      },
    },
  ],
  ["editor.version", { ts: "string", refDoc: { contains: "A string, version name of Defold" } }],
  ["editor.engine_sha1", { ts: "string", refDoc: { contains: "A string, SHA1 of Defold engine" } }],
  ["editor.editor_sha1", { ts: "string", refDoc: { contains: "A string, SHA1 of Defold editor" } }],
]);

function emitVariable(
  prepared: PreparedVariable,
  name: string,
  mapType: DefoldTypeMapper,
  bindingEvidence: ReadonlySet<string>,
): string {
  const ts =
    prepared.original.types.length > 0
      ? unionFromTokens(prepared.original.types, mapType)
      : (evidencedEntry(
          "VARIABLE_TYPE_OVERRIDES",
          VARIABLE_TYPE_OVERRIDES,
          prepared.original.name,
          bindingEvidence,
        )?.ts ?? "unknown");
  return `const ${name}: ${ts};`;
}

interface SignatureParts {
  readonly positional: readonly { text: string; type: string; optional: boolean }[];
  readonly rest: ReturnType<typeof emitRestParameter> | null;
  readonly ret: { type: string; trailing: string; slots: EmittedSlot[] };
}

function signatureParts(
  prepared: PreparedFunction,
  mapType: DefoldTypeMapper,
  resolver: TableDocResolver,
  constantTokens: ConstantSlotTokens,
  urlParameters: UrlParameterTable,
  bindingEvidence: ReadonlySet<string>,
): SignatureParts {
  const original = prepared.original.parameters;
  const elementName = prepared.original.name;
  const backend = box2dBackendOf(prepared.original);
  const required = prepared.required ?? new Set<number>();
  const cutoff = Math.max(
    trailingOptionalCutoff(original, elementName),
    ...[...required].map((index) => index + 1),
  );
  const varargIndex = original.findIndex(isVarargParameter);
  const positional = (varargIndex === -1 ? original : original.slice(0, varargIndex)).map((p, i) =>
    emitParameter(
      p,
      i,
      i >= cutoff,
      mapType,
      resolver,
      constantTokens,
      elementName,
      urlParameters,
      bindingEvidence,
      backend,
      required.has(i),
      prepared.retype?.get(i),
    ),
  );
  const rest =
    varargIndex === -1
      ? null
      : emitRestParameter(
          original,
          varargIndex,
          mapType,
          resolver,
          constantTokens,
          elementName,
          urlParameters,
          bindingEvidence,
          backend,
        );
  const ret = emitReturn(
    prepared.original.returnValues,
    mapType,
    resolver,
    constantTokens,
    elementName,
    bindingEvidence,
    backend,
  );
  return { positional, rest, ret };
}

function memberSignature(
  prepared: PreparedFunction,
  name: string,
  mapType: DefoldTypeMapper,
  resolver: TableDocResolver,
  constantTokens: ConstantSlotTokens,
  urlParameters: UrlParameterTable,
  bindingEvidence: ReadonlySet<string>,
  slotSink?: Record<string, SlotType>,
): string {
  const original = prepared.original.parameters;
  const elementName = prepared.original.name;
  const { positional, rest, ret } = signatureParts(
    prepared,
    mapType,
    resolver,
    constantTokens,
    urlParameters,
    bindingEvidence,
  );
  const params = [...positional.map((p) => p.text), ...(rest ? [rest.text] : [])].join(", ");
  const predicateToken = TYPE_PREDICATES.get(elementName);
  const soleParam = original[0];
  const isPredicate =
    predicateToken !== undefined &&
    soleParam !== undefined &&
    original.length === 1 &&
    ret.type === "boolean";
  if (slotSink !== undefined) {
    for (const [i, p] of positional.entries()) {
      const raw = original[i];
      if (raw) slotSink[slotKey("param", i, raw.name)] = { type: p.type, optional: p.optional };
    }
    for (const slot of rest?.slots ?? []) {
      slotSink[slotKey("param", slot.position, slot.name)] = { type: slot.ts, optional: false };
    }
    // A predicate renders `arg is T` in place of the mapped `boolean`, so its
    // return slot has no text in the signature to stand on and is not reported.
    if (!isPredicate) {
      for (const slot of ret.slots) {
        slotSink[slotKey("return", slot.position, slot.name)] = { type: slot.ts, optional: false };
      }
    }
  }
  if (isPredicate && soleParam !== undefined && predicateToken !== undefined) {
    return `${name}(${params}): ${safeParamName(soleParam.name, 0)} is ${mapType(predicateToken)};`;
  }
  return `${name}(${params}): ${ret.type};${ret.trailing}`;
}

// One declaration for both arms of a `BOX2D_BACKEND_ARMS` query: a slot the two
// backends type alike keeps that type, and one they type apart selects by the
// project's `Box2dBackend`, an argument through `Box2dBackendInput` and a
// result through `Box2dBackendResult`.
function box2dBackendSignature(
  v2: PreparedFunction,
  v3: PreparedFunction,
  name: string,
  mapType: DefoldTypeMapper,
  resolver: TableDocResolver,
  constantTokens: ConstantSlotTokens,
  urlParameters: UrlParameterTable,
  bindingEvidence: ReadonlySet<string>,
  slotSink?: Record<string, SlotType>,
): string {
  const parts = (arm: PreparedFunction) =>
    signatureParts(arm, mapType, resolver, constantTokens, urlParameters, bindingEvidence);
  const a = parts(v2);
  const b = parts(v3);
  const fqn = v2.original.name;
  if (a.rest !== null || b.rest !== null || a.positional.length !== b.positional.length) {
    throw new Error(`${fqn}: the Box2D backend arms take different parameter lists`);
  }
  if (a.ret.trailing !== b.ret.trailing) {
    throw new Error(`${fqn}: the Box2D backend arms trail their returns differently`);
  }
  const params = a.positional.map((p, i) => {
    const q = b.positional[i] as SignatureParts["positional"][number];
    if (p.optional !== q.optional || !p.text.endsWith(p.type)) {
      throw new Error(`${fqn}: the Box2D backend arms declare parameter ${i + 1} apart`);
    }
    const type = p.type === q.type ? p.type : `Box2dBackendInput<${p.type}, ${q.type}>`;
    return { ...p, text: `${p.text.slice(0, p.text.length - p.type.length)}${type}`, type };
  });
  const result = (x: string, y: string) => (x === y ? x : `Box2dBackendResult<${x}, ${y}>`);
  const multi = a.ret.slots.length > 1;
  if (multi && a.ret.slots.length !== b.ret.slots.length) {
    throw new Error(`${fqn}: the Box2D backend arms return different slot counts`);
  }
  const slots = multi
    ? a.ret.slots.map((slot, i) => ({ ...slot, ts: result(slot.ts, b.ret.slots[i]?.ts ?? "") }))
    : a.ret.slots.map((slot) => ({ ...slot, ts: result(a.ret.type, b.ret.type) }));
  const type = multi
    ? `LuaMultiReturn<[${slots.map((slot) => slot.ts).join(", ")}]>`
    : result(a.ret.type, b.ret.type);
  if (slotSink !== undefined) {
    for (const [i, p] of params.entries()) {
      const raw = v2.original.parameters[i];
      if (raw) slotSink[slotKey("param", i, raw.name)] = { type: p.type, optional: p.optional };
    }
    for (const slot of slots) {
      slotSink[slotKey("return", slot.position, slot.name)] = { type: slot.ts, optional: false };
    }
  }
  return `${name}(${params.map((p) => p.text).join(", ")}): ${type};${a.ret.trailing}`;
}

function emitFunction(
  prepared: PreparedFunction,
  name: string,
  mapType: DefoldTypeMapper,
  resolver: TableDocResolver,
  constantTokens: ConstantSlotTokens,
  urlParameters: UrlParameterTable,
  bindingEvidence: ReadonlySet<string>,
  slotSink?: Record<string, SlotType>,
): string {
  return `function ${memberSignature(prepared, name, mapType, resolver, constantTokens, urlParameters, bindingEvidence, slotSink)}`;
}

// A colon-method member of a handle interface: identical signature machinery to a
// free function, but without the `function` keyword. `@noSelfInFile` means the
// member carries no `self` parameter.
function emitMethod(
  prepared: PreparedFunction,
  mapType: DefoldTypeMapper,
  resolver: TableDocResolver,
  constantTokens: ConstantSlotTokens,
  urlParameters: UrlParameterTable,
  bindingEvidence: ReadonlySet<string>,
  slotSink?: Record<string, SlotType>,
): string {
  return memberSignature(
    prepared,
    prepared.name,
    mapType,
    resolver,
    constantTokens,
    urlParameters,
    bindingEvidence,
    slotSink,
  );
}

// Build the indented JSDoc lines for a function from its ref-doc prose. The
// summary prefers the full `description`, falling back to the one-line `brief`;
// each `@param` name is the parameter's *emitted* name (the `arg<index>`
// fallback applies to non-identifier names and a vararg drops its dots, matching
// `emitParameter` and `emitRestParameter`) so the tag resolves on hover; a
// parameter folded into a rest element union keeps its own tag, so the prose
// documenting it survives. A single documented return becomes `@returns`; a
// multi-return function gains one only when a slot carries a classified index
// (see `multiReturnDoc`). A return authored in `RETURN_TYPE_OVERRIDES` has no
// ref-doc slot, so it gains `@returns` only for the base notes of its classified
// fields (see `overrideReturnDoc`). Returns `[]` for a fully-undocumented
// function, leaving its emission byte-identical.
function functionDocLines(
  fn: ApiFunction,
  translations: TranslationStore,
  baseNotes: IndexBaseNoteResolver,
  bindingEvidence: ReadonlySet<string>,
  indent: string = INDENT,
): string[] {
  return indentDocLines(functionDocParts(fn, translations, baseNotes, bindingEvidence), indent);
}

// The doc both arms of a `BOX2D_BACKEND_ARMS` query share: each part the two
// ref-doc elements word alike once, and each they word apart once per backend,
// labelled, so a reader on either backend finds its own prose.
function box2dArmDocLines(
  v2: ApiFunction,
  v3: ApiFunction,
  translations: TranslationStore,
  baseNotes: IndexBaseNoteResolver,
  bindingEvidence: ReadonlySet<string>,
): string[] {
  const a = functionDocParts(v2, translations, baseNotes, bindingEvidence);
  const b = functionDocParts(v3, translations, baseNotes, bindingEvidence);
  const join = box2dArmText;
  const params = (a.params ?? []).map((param, index) => ({
    name: param.name,
    doc: join(param.doc, b.params?.[index]?.doc, "; ") ?? "",
  }));
  const returns = join(a.returns, b.returns, "\n\n");
  const examples = [...(a.examples ?? []), ...(b.examples ?? [])];
  const deprecated = a.deprecated ?? b.deprecated;
  return indentDocLines(
    {
      summary: join(a.summary, b.summary, "\n\n") ?? "",
      ...(deprecated !== undefined ? { deprecated } : {}),
      ...(params.length > 0 ? { params } : {}),
      ...(returns ? { returns } : {}),
      ...(examples.length > 0 ? { examples } : {}),
    },
    INDENT,
  );
}

function functionDocParts(
  fn: ApiFunction,
  translations: TranslationStore,
  baseNotes: IndexBaseNoteResolver,
  bindingEvidence: ReadonlySet<string>,
): DocCommentParts {
  const params = fn.parameters.map((p, index) => {
    const curationNote = evidencedEntry(
      "CALLBACK_SIGNATURE_CURATIONS",
      CALLBACK_SIGNATURE_CURATIONS,
      tableSlotKey(fn.name, "param", p.name),
      bindingEvidence,
    )?.note;
    return {
      name: emittedParamName(p, index),
      doc: appendNotes(translateProseFences(htmlToDocText(p.doc), fn.name, translations), [
        ...baseNotes(fn.name, "param", p.name),
        ...(curationNote === undefined ? [] : [curationNote]),
      ]),
    };
  });
  const onlyReturn = fn.returnValues.length === 1 ? fn.returnValues[0] : undefined;
  const sparseNote = SPARSE_ARRAY_RETURNS.get(fn.name)?.note;
  const notedReturns =
    multiReturnDoc(fn, translations, baseNotes) ??
    overrideReturnDoc(fn, baseNotes, bindingEvidence);
  const lua = htmlToCodeText(fn.examples ?? "");
  // Each example resolves by its own segment hash, a single-example element's
  // one segment being the whole blob with no prose. The blob documents its
  // examples as TypeScript only when every segment has an authored body: a
  // partial resolve would drop the rest, so any miss keeps the Lua fallback.
  const segments = splitExampleSources(fn.examples ?? "");
  const resolved = lookupExampleSegments(translations, fn.name, segments);
  const exampleParts: Pick<DocCommentParts, "examples"> =
    resolved !== null
      ? {
          examples: resolved.map(({ ts: text, prose }) => ({
            text,
            lang: "ts" as const,
            ...(prose ? { prose } : {}),
          })),
        }
      : lua !== ""
        ? { examples: [{ text: lua, lang: "lua" }] }
        : {};
  const parts: DocCommentParts = {
    summary: withEngineCaveat(
      translateProseFences(
        htmlToDocText(summaryFor(fn.brief, fn.description)),
        fn.name,
        translations,
      ),
      fn.name,
      bindingEvidence,
    ),
    params,
    ...(onlyReturn
      ? {
          returns: appendNotes(
            translateProseFences(htmlToDocText(onlyReturn.doc), fn.name, translations),
            [
              ...baseNotes(fn.name, "return", onlyReturn.name),
              ...(sparseNote === undefined ? [] : [sparseNote]),
            ],
          ),
        }
      : notedReturns !== undefined
        ? { returns: notedReturns }
        : {}),
    ...exampleParts,
  };
  return parts;
}

// A multi-return function documents its tuple slot by slot, in tuple order, so
// the hover can name each classified index's base. Every other multi-return
// function keeps no `@returns`, leaving its emission byte-identical.
function multiReturnDoc(
  fn: ApiFunction,
  translations: TranslationStore,
  baseNotes: IndexBaseNoteResolver,
): string | undefined {
  if (fn.returnValues.length < 2) return undefined;
  const classified = fn.returnValues.some(
    (slot) => baseNotes(fn.name, "return", slot.name).length > 0,
  );
  if (!classified) return undefined;
  const bullets = fn.returnValues.map((slot) => {
    const doc = appendNotes(
      translateProseFences(htmlToDocText(slot.doc), fn.name, translations),
      baseNotes(fn.name, "return", slot.name),
    );
    const [first = "", ...rest] = doc.split("\n");
    return [
      `- \`${slot.name}\` — ${first}`,
      ...rest.map((line) => (line === "" ? "" : `  ${line}`)),
    ];
  });
  const names = fn.returnValues.map((slot) => slot.name).join(", ");
  return [`\`[${names}]\`:`, ...bullets.flat()].join("\n");
}

function overrideReturnDoc(
  fn: ApiFunction,
  baseNotes: IndexBaseNoteResolver,
  bindingEvidence: ReadonlySet<string>,
): string | undefined {
  if (
    fn.returnValues.length > 0 ||
    evidencedEntry("RETURN_TYPE_OVERRIDES", RETURN_TYPE_OVERRIDES, fn.name, bindingEvidence) ===
      undefined
  ) {
    return undefined;
  }
  const notes = baseNotes(fn.name, "return", OVERRIDE_RETURN_SLOT);
  return notes.length > 0 ? notes.join(" ") : undefined;
}

// Summary-only doc lines for a member that carries no params or returns
// (constants, variables, `properties` members). Reuses the same renderer and
// summary precedence as functions; returns `[]` for an undocumented member so
// its emission stays byte-identical. `indent` matches the member's own
// indentation depth (one level inside the namespace, two inside `properties`).
function summaryDocLines(brief: string, description: string, indent: string): string[] {
  return indentDocLines({ summary: htmlToDocText(summaryFor(brief, description)) }, indent);
}

function namespaceDocLines(
  module: ApiModule,
  translations: TranslationStore,
  bindingEvidence: ReadonlySet<string>,
): string[] {
  const official = summaryFor(module.brief, module.description).trim();
  const summary =
    official.length > 0
      ? translateProseFences(htmlToDocText(official), module.namespace, translations)
      : `(synthesized)\nDefold \`${module.namespace}\` API namespace.`;
  return indentDocLines(
    { summary: withEngineCaveat(summary, module.namespace, bindingEvidence) },
    "",
  );
}

// The summary followed, as its own paragraph, by the ENGINE_CAVEAT_NOTES note
// that applies to `key` on the target whose engine evidence is `bindingEvidence`.
function withEngineCaveat(
  summary: string,
  key: string,
  bindingEvidence: ReadonlySet<string>,
): string {
  const note = evidencedEntry(
    "ENGINE_CAVEAT_NOTES",
    ENGINE_CAVEAT_NOTES,
    key,
    bindingEvidence,
  )?.note;
  if (note === undefined) return summary;
  return summary.trim() === "" ? note : `${summary.trimEnd()}\n\n${note}`;
}

function indentDocLines(parts: DocCommentParts, indent: string): string[] {
  return renderDocComment(parts).map((line) => `${indent}${line}`);
}

export function isMarkedOptional(p: ApiParameter): boolean {
  return p.isOptional || p.types.includes("nil");
}

// The one optionality predicate, in two halves: the ref-doc's own marking
// (`isMarkedOptional`, which the correction provenance guards read alone to
// tell which targets still need a correction) and the OPTIONAL_SLOT_CORRECTIONS
// entries that override it. Both emitted shapes read it — the trailing `?`
// through `trailingOptionalCutoff` and the interior `| undefined` through
// `emitParameter` — so a correction threaded in here reaches both without a
// second copy of the rule. The fidelity audit reads it too, to tell which slots
// the emitted surface still makes required.
export function isDocOptional(p: ApiParameter, elementName: string): boolean {
  if (requiredSlotCorrection(p, elementName)) return false;
  if (isMarkedOptional(p)) return true;
  return OPTIONAL_SLOT_CORRECTIONS.has(tableSlotKey(elementName, "param", p.name));
}

export function trailingOptionalCutoff(
  params: readonly ApiParameter[],
  elementName: string,
): number {
  let cutoff = params.length;
  for (let i = params.length - 1; i >= 0; i -= 1) {
    const p = params[i];
    if (p && isDocOptional(p, elementName)) cutoff = i;
    else break;
  }
  return cutoff;
}

const SCENE_ADDRESS_ALIASES: Readonly<Record<string, string>> = {
  "game-object": "SceneGameObjectAddress",
  component: "SceneComponentAddress",
  either: "SceneAddress",
};

// A classified address slot keeps every mapped member except `string`, which
// becomes the matching scene-derived alias. Wrapping `mapType` rather than
// rewriting the finished union leaves `mapSlotUnion`'s member ordering and
// de-duplication in charge, so only the one token moves.
function addressMapType(mapType: DefoldTypeMapper, alias: string): DefoldTypeMapper {
  return (token, position) => (token === "string" ? alias : mapType(token, position));
}

// The slot's PARAM_TYPE_CORRECTIONS entry when it applies to the ref-doc tokens
// this target declares: its pins match, and a binding-pinned entry has its
// binding's evidence. The emitter and the URL-parameter class gate both ask this,
// so the gate judges the slot the emitter writes.
function activeParamTypeCorrection(
  elementName: string,
  name: string,
  types: readonly string[],
  bindingEvidence: ReadonlySet<string>,
): ParamTypeCorrection | undefined {
  const key = tableSlotKey(elementName, "param", name);
  const correction = PARAM_TYPE_CORRECTIONS.get(key);
  if (
    correction === undefined ||
    !pinMatches(types, correctionPins(correction)) ||
    (correction.binding !== undefined &&
      !bindingEvidence.has(pinEvidenceKey("PARAM_TYPE_CORRECTIONS", key)))
  ) {
    return undefined;
  }
  return correction;
}

// A parameter's ref-doc type tokens with its applicable PARAM_TYPE_CORRECTIONS
// entry folded in, lowercased the way the ref-doc writes them.
export function correctedParamTypeTokens(
  elementName: string,
  name: string,
  types: readonly string[],
  bindingEvidence: ReadonlySet<string>,
): readonly string[] {
  const correction = activeParamTypeCorrection(elementName, name, types, bindingEvidence);
  if (correction === undefined) return types;
  if (correction.ts !== undefined) {
    return unionMembers(correction.ts).map((member) => member.toLowerCase());
  }
  const removed = new Set((correction.removes ?? []).map((token) => token.toLowerCase()));
  const kept = types.filter((token) => !removed.has(token.toLowerCase()));
  if (correction.adds === undefined) return kept;
  const present = new Set(kept.map((token) => token.toLowerCase()));
  const added = unionMembers(correction.adds)
    .map((member) => member.toLowerCase())
    .filter((member) => !present.has(member));
  return [...kept, ...added];
}

// The mapped slot type of a parameter, without the name, `?` or `| undefined`
// decoration — so a parameter folded into a rest element union contributes its
// type alone.
function parameterType(
  p: ApiParameter,
  mapType: DefoldTypeMapper,
  resolver: TableDocResolver,
  constantTokens: ConstantSlotTokens,
  elementName: string,
  urlParameters: UrlParameterTable,
  bindingEvidence: ReadonlySet<string>,
  backend: Box2dBackend | undefined,
): string {
  const concrete = p.types.filter((t) => t !== "nil");
  // The caller supplies a parameter, so a string-keyed table in it also takes an
  // object literal. A callback inside it states its own position.
  const inputMapType: DefoldTypeMapper = (token, position = "input") => mapType(token, position);
  // The table is keyed by the *raw* ref-doc parameter name, not the emitted
  // `safeParamName` fallback.
  const alias = SCENE_ADDRESS_ALIASES[classifyUrlParameter(urlParameters, elementName, p.name)];
  const slotMapType = alias === undefined ? inputMapType : addressMapType(inputMapType, alias);
  const mapped =
    concrete.length > 0
      ? mapSlotUnion(
          concrete,
          p.doc,
          slotMapType,
          true,
          resolver,
          constantTokens,
          elementName,
          "param",
          p.name,
          bindingEvidence,
          backend,
          p.fields,
        )
      : "unknown";
  const correction = activeParamTypeCorrection(elementName, p.name, p.types, bindingEvidence);
  if (correction === undefined) return mapped;
  if (correction.ts !== undefined) return correction.ts;
  const kept =
    correction.removes === undefined ? mapped : withoutUnionMembers(mapped, correction.removes);
  if (correction.adds === undefined) return kept;
  // An added `string` on a classified address slot is the same scene-derived
  // alias a ref-doc `string` maps to.
  const adds = unionMembers(correction.adds).map((member) =>
    alias !== undefined && member === "string" ? alias : member,
  );
  if (kept === "") return adds.join(" | ");
  const present = new Set(unionMembers(kept));
  const added = adds.filter((member) => !present.has(member));
  return added.length === 0 ? kept : `${kept} | ${added.join(" | ")}`;
}

export function isFunctionTypeText(ts: string): boolean {
  let depth = 0;
  for (let i = 0; i < ts.length - 1; i++) {
    const c = ts[i];
    if (c === "(" || c === "[" || c === "{" || c === "<") depth++;
    else if (c === ")" || c === "]" || c === "}" || (c === ">" && ts[i - 1] !== "=")) depth--;
    else if (c === "=" && ts[i + 1] === ">" && depth === 0) return true;
  }
  return false;
}

// The top-level members of a rendered union, leaving nested unions inside
// brackets, braces or generics whole.
function unionMembers(union: string): string[] {
  const members: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < union.length; i++) {
    const c = union[i];
    if (c === "(" || c === "[" || c === "{" || c === "<") depth++;
    else if (c === ")" || c === "]" || c === "}" || (c === ">" && union[i - 1] !== "=")) depth--;
    else if (c === "|" && depth === 0) {
      members.push(union.slice(start, i).trim());
      start = i + 1;
    }
  }
  members.push(union.slice(start).trim());
  return members;
}

// Drops whole top-level members from a rendered union. Called only once the
// slot's pin matched, so a removal that finds nothing is a real defect.
function withoutUnionMembers(union: string, removed: readonly string[]): string {
  const members = unionMembers(union);
  const kept = members.filter((member) => !removed.includes(member));
  if (kept.length === members.length) {
    throw new Error(`withoutUnionMembers: none of ${removed.join(", ")} is a member of ${union}`);
  }
  return kept.join(" | ");
}

const VARARG_PREFIX = "...";

// Exported because the fidelity audit must ask the same question about the
// same input: what the emitted declaration accepts is the emitter's to decide.
export function isVarargParameter(p: ApiParameter): boolean {
  return p.name.startsWith(VARARG_PREFIX);
}

// A vararg's emitted name is its documented name minus the dots (`...commands`
// -> `commands`); a bare `...` carries none, so it becomes `args`.
function varargParamName(rawName: string, index: number): string {
  const named = rawName.slice(VARARG_PREFIX.length);
  return named === "" ? "args" : safeParamName(named, index);
}

function emittedParamName(p: ApiParameter, index: number): string {
  return isVarargParameter(p) ? varargParamName(p.name, index) : safeParamName(p.name, index);
}

// TS1266 forbids a positional parameter after a rest one, so every parameter
// documented *after* the vararg folds into the rest's element union — which is
// the only shape that types `editor.execute("git", "log", { out: "capture" })`,
// where upstream documents a trailing options table behind the vararg.
function emitRestParameter(
  params: readonly ApiParameter[],
  varargIndex: number,
  mapType: DefoldTypeMapper,
  resolver: TableDocResolver,
  constantTokens: ConstantSlotTokens,
  elementName: string,
  urlParameters: UrlParameterTable,
  bindingEvidence: ReadonlySet<string>,
  backend: Box2dBackend | undefined,
): { text: string; slots: EmittedSlot[] } {
  const vararg = params[varargIndex];
  if (vararg === undefined) return { text: "", slots: [] };
  const folded = params.slice(varargIndex).map((p, offset) => ({
    position: varargIndex + offset,
    name: p.name,
    ts: parameterType(
      p,
      mapType,
      resolver,
      constantTokens,
      elementName,
      urlParameters,
      bindingEvidence,
      backend,
    ),
  }));
  const members = [...new Set(folded.map((slot) => slot.ts))];
  const first = members[0] ?? "unknown";
  const element = members.length > 1 ? `(${members.join(" | ")})` : first;
  return {
    text: `...${varargParamName(vararg.name, varargIndex)}: ${element}[]`,
    slots: folded,
  };
}

// A slot's rendered type paired with the position and raw ref-doc name that
// identify it, so the signature text and the per-slot map come out of one call.
interface EmittedSlot {
  readonly position: number;
  readonly name: string;
  readonly ts: string;
}

function emitParameter(
  p: ApiParameter,
  index: number,
  optional: boolean,
  mapType: DefoldTypeMapper,
  resolver: TableDocResolver,
  constantTokens: ConstantSlotTokens,
  elementName: string,
  urlParameters: UrlParameterTable,
  bindingEvidence: ReadonlySet<string>,
  backend: Box2dBackend | undefined,
  required = false,
  retype: (type: string) => string = (type) => type,
): { text: string; type: string; optional: boolean } {
  const name = safeParamName(p.name, index);
  const ts = retype(
    parameterType(
      p,
      mapType,
      resolver,
      constantTokens,
      elementName,
      urlParameters,
      bindingEvidence,
      backend,
    ),
  );
  // An interior doc-optional param (a required param follows, so the trailing-`?`
  // projection cannot mark it) keeps its optionality as `| undefined` — TSTL
  // lowers `undefined` to `nil`, the faithful call. Trailing optionals keep the
  // `?` form; required params are untouched.
  const nilRequired = requiredSlotCorrection(p, elementName)?.nil === true;
  const interiorOptional = !optional && !required && (isDocOptional(p, elementName) || nilRequired);
  // `(a) => void | undefined` reads as a function returning `void | undefined`.
  const operand = interiorOptional && isFunctionTypeText(ts) ? `(${ts})` : ts;
  const type = `${operand}${interiorOptional ? " | undefined" : ""}`;
  return { text: `${name}${optional ? "?" : ""}: ${type}`, type, optional };
}

// A `nullable` correction rewrites only the `nil` in the declared tokens and
// leaves the rest to the ordinary mapping and its top-level `nil` projection.
function correctedReturnTokens(
  types: readonly string[],
  correction: ReturnTypeCorrection | undefined,
): readonly string[] {
  if (correction?.nullable === undefined) return types;
  const base = types.filter((token) => token !== "nil");
  return correction.nullable ? [...base, "nil"] : base;
}

function emitReturn(
  returnValues: ApiParameter[],
  mapType: DefoldTypeMapper,
  resolver: TableDocResolver,
  constantTokens: ConstantSlotTokens,
  elementName: string,
  bindingEvidence: ReadonlySet<string>,
  backend: Box2dBackend | undefined,
): { type: string; trailing: string; slots: EmittedSlot[] } {
  // An authored whole-return override is not a per-slot render, so it reports no
  // slots and leaves the consumer on its token-derived fallback.
  const override = evidencedEntry(
    "RETURN_TYPE_OVERRIDES",
    RETURN_TYPE_OVERRIDES,
    elementName,
    bindingEvidence,
  );
  if (override !== undefined) return { type: override.ts, trailing: "", slots: [] };
  // Kept beside the override lookup so the two stay visibly distinct: this one
  // contradicts a declared token rather than filling an empty `returnvalues`,
  // and it is a per-slot render, so it reports its slot.
  const listed = RETURN_TYPE_CORRECTIONS.get(elementName);
  const correction =
    listed?.binding === undefined ||
    bindingEvidence.has(pinEvidenceKey("RETURN_TYPE_CORRECTIONS", elementName))
      ? listed
      : undefined;
  if (returnValues.length === 0) return { type: "void", trailing: "", slots: [] };
  if (returnValues.length > 1) {
    // Defold multi-returns are positional and always present; each slot maps
    // straight through (unknown when the doc lists no type) into a tuple that
    // typescript-to-lua erases to `local a, b = fn()`.
    const emitted = returnValues.map((rv, index) => {
      const applied =
        correction?.slot !== undefined &&
        correction.slot === rv.name &&
        pinMatches(rv.types, correctionPins(correction))
          ? correction
          : undefined;
      const types = correctedReturnTokens(rv.types, applied);
      return {
        position: index,
        name: rv.name,
        ts:
          applied?.ts ??
          (types.length > 0
            ? mapSlotUnion(
                types,
                rv.doc,
                mapType,
                false,
                resolver,
                constantTokens,
                elementName,
                "return",
                rv.name,
                bindingEvidence,
                backend,
                rv.fields,
              )
            : "unknown"),
      };
    });
    return {
      type: `LuaMultiReturn<[${emitted.map((slot) => slot.ts).join(", ")}]>`,
      trailing: "",
      slots: emitted,
    };
  }
  const first = returnValues[0];
  if (!first) return { type: "void", trailing: "", slots: [] };
  const applied =
    correction !== undefined &&
    correction.slot === undefined &&
    pinMatches(first.types, correctionPins(correction))
      ? correction
      : undefined;
  if (applied?.ts !== undefined) {
    return {
      type: applied.ts,
      trailing: "",
      slots: [{ position: 0, name: first.name, ts: applied.ts }],
    };
  }
  const types = correctedReturnTokens(first.types, applied);
  const ts =
    types.length > 0
      ? mapSlotUnion(
          types,
          first.doc,
          mapType,
          false,
          resolver,
          constantTokens,
          elementName,
          "return",
          first.name,
          bindingEvidence,
          backend,
          first.fields,
        )
      : "unknown";
  // A LuaLS vararg return (`...`) is every value the call returns, however many.
  if (first.name === "...") {
    const type = `LuaMultiReturn<${needsArrayParens(ts) ? `(${ts})` : ts}[]>`;
    return { type, trailing: "", slots: [{ position: 0, name: first.name, ts }] };
  }
  return { type: ts, trailing: "", slots: [{ position: 0, name: first.name, ts }] };
}

// The mark upstream opens a property's description with when the engine refuses
// to write it: `go.set` raises "Unable to set the property ... since it is read
// only".
const READ_ONLY_MARK = /^\s*<span class="mark">READ ONLY<\/span>/;

// A property the engine reads but refuses to write while upstream omits the
// READ ONLY mark. `evidence` names the component source that shows the missing
// write branch. The emit throws once upstream adds the mark, so the entry is
// deleted rather than outliving the defect it corrects.
export interface ReadOnlyPropertyCorrection {
  readonly evidence: string;
}

// Keyed `<namespace>.<property>`, mirroring PROPERTY_TYPE_CORRECTIONS.
export const READ_ONLY_PROPERTY_CORRECTIONS: ReadonlyMap<string, ReadOnlyPropertyCorrection> =
  new Map([
    [
      "model.animation",
      {
        evidence:
          "comp_model.cpp:CompModelSetProperty has no animation branch, so the write falls through to the material-constant lookup and fails",
      },
    ],
  ]);

function emitPropertyMembers(
  p: ApiProperty,
  mapType: DefoldTypeMapper,
  namespace: string,
  bindingEvidence: ReadonlySet<string>,
): readonly string[] {
  const rangeKey = `${namespace}.${p.name}`;
  const keyRange = PROPERTY_KEY_RANGES.get(rangeKey);
  const keys: string[] = [];
  if (keyRange !== undefined) {
    const last =
      keyRange.engine !== undefined &&
      bindingEvidence.has(pinEvidenceKey("PROPERTY_KEY_RANGES", rangeKey))
        ? keyRange.engine.last
        : keyRange.last;
    for (let unit = keyRange.first; unit <= last; unit++) keys.push(`${keyRange.prefix}${unit}`);
  } else {
    keys.push(TS_IDENTIFIER.test(p.name) ? p.name : JSON.stringify(p.name));
  }
  const correction = evidencedEntry(
    "PROPERTY_TYPE_CORRECTIONS",
    PROPERTY_TYPE_CORRECTIONS,
    `${namespace}.${p.name}`,
    bindingEvidence,
  );
  const ts =
    correction !== undefined && pinMatches(p.types, propertyCorrectionPins(correction))
      ? correction.ts
      : p.types.length > 0
        ? unionFromTokens(p.types, mapType)
        : "unknown";
  const marked = READ_ONLY_MARK.test(p.description);
  const readOnlyCorrected = READ_ONLY_PROPERTY_CORRECTIONS.has(`${namespace}.${p.name}`);
  if (marked && readOnlyCorrected) {
    throw new Error(
      `read-only property correction ${namespace}.${p.name}: upstream marks the property READ ONLY`,
    );
  }
  const modifier = marked || readOnlyCorrected ? "readonly " : "";
  return keys.map((key) => `${modifier}${key}: ${ts};`);
}

// A function whose returned table the engine binding keys by a sparse integer,
// so the sequence its reference declares is a map with holes: `ipairs` stops at
// the first hole, and `#t` may return any border. Keyed by function name, since the return slot is named
// `table` in 1.13.0/1.13.1 and `textures` from 1.13.2. The return's `T[]` member
// emits as `LuaMap<number, T>`, which `for...of` lowers to `pairs`, and `note`
// joins its `@returns`.
export const SPARSE_ARRAY_RETURNS: ReadonlyMap<string, { note: string; reason: string }> = new Map([
  [
    "material.get_textures",
    {
      note: "Keyed by sampler slot from 1; a slot with no texture has no entry, so iterate with `for (const [slot, info] of textures)`.",
      reason:
        "script_material.cpp:Material_GetTextures pushes key i+1 only for a slot that has a texture, unlike Compute_GetTextures, which packs its keys",
    },
  ],
]);

function sparseArrayMap(ts: string, elementName: string): string {
  const members = unionMembers(ts);
  const arrays = members.filter((member) => member.endsWith("[]"));
  if (arrays.length === 0) {
    throw new Error(`SPARSE_ARRAY_RETURNS ${elementName}: the return emits no array (${ts})`);
  }
  return members
    .map((member) => {
      if (!member.endsWith("[]")) return member;
      const element = member.slice(0, -2);
      return `LuaMap<number, ${wrappedInParens(element) ? element.slice(1, -1) : element}>`;
    })
    .join(" | ");
}

function wrappedInParens(text: string): boolean {
  if (!text.startsWith("(")) return false;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i === text.length - 1;
  }
  return false;
}

// A ref-doc slot's structured `fields` (a `.script_api` callback's `parameters:`
// or a table's `fields:`) as the field list `inlineTableType` renders. A field
// flagged `is_optional` keeps that flag so a return-side or callback-argument
// table marks only it `?`; a nested table's own fields nest the same way.
function refDocTableFields(fields: readonly ApiParameter[]): TableField[] {
  return fields.map((field) => {
    const out: TableField = { name: field.name, types: field.types };
    if (field.fields !== undefined) out.fields = refDocTableFields(field.fields);
    if (field.isOptional) out.optional = true;
    return out;
  });
}

// The TS type of one documented callback argument. The engine supplies these
// values, so a table argument's fields are required unless flagged optional; a
// `self` argument is the calling script instance, typed `unknown` like the
// engine callback corrections type it.
// A `constant` argument expands to the brands its own doc names, through the
// slot's constant resolver; one whose doc names none keeps the generic brand.
function callbackArgumentType(
  field: ApiParameter,
  mapType: DefoldTypeMapper,
  constantsNamed: (doc: string) => readonly string[],
): string {
  if (field.name === "self") return "unknown";
  if (field.fields !== undefined && field.fields.length > 0) {
    if (field.types.includes("function")) {
      return callbackTypeFromFields(field.fields, mapType, constantsNamed);
    }
    if (field.types.includes("table")) {
      return inlineTableType(refDocTableFields(field.fields), mapType, false);
    }
  }
  if (field.types.includes("constant")) {
    const fqns = constantsNamed(field.doc);
    if (fqns.length > 0) {
      const others = field.types.filter((token) => token !== "constant");
      return unionFromTokens([...fqns, ...others], mapType);
    }
  }
  return field.types.length > 0 ? unionFromTokens(field.types, mapType) : "unknown";
}

// Renders a `function` slot's documented arguments as `(name: T, ...) => void`.
// Optionality follows `emitParameter`: a trailing optional run takes `?`, an
// interior optional argument takes `| undefined` because TS forbids a required
// parameter after an optional one.
function callbackTypeFromFields(
  fields: readonly ApiParameter[],
  mapType: DefoldTypeMapper,
  constantsNamed: (doc: string) => readonly string[],
): string {
  let trailingOptionalFrom = fields.length;
  while (trailingOptionalFrom > 0 && fields[trailingOptionalFrom - 1]?.isOptional === true) {
    trailingOptionalFrom--;
  }
  // The engine hands these values to the callback, so they are output.
  const outputMapType = (token: string): string => mapType(token, "output");
  const args = fields.map((field, index) => {
    const name = safeParamName(field.name, index);
    const ts = callbackArgumentType(field, outputMapType, constantsNamed);
    if (index >= trailingOptionalFrom) return `${name}?: ${ts}`;
    if (!field.isOptional) return `${name}: ${ts}`;
    const operand = isFunctionTypeText(ts) ? `(${ts})` : ts;
    return `${name}: ${operand} | undefined`;
  });
  return `(${args.join(", ")}) => void`;
}

// Up to 1.13.1 the reference writes a callback as `function(self, handle, ...)`
// and lists each parameter's type in the slot doc's `<dl>`, with a `constant`
// parameter's values in a `<ul>` after it, so a constant expands from the whole
// slot doc. A parameter takes its listed type by name; one the list leaves out
// stays `unknown`, as `recoverCallbackSignature` types it. A listed type the
// engine contradicts is retyped through TABLE_FIELD_TYPE_OVERRIDES, and stays
// `unknown` where the entry's pin cannot be checked, since the doc type is the
// one the entry exists to contradict. Undefined when the list names none of the
// token's parameters other than `self`.
function listedCallbackSignature(
  token: string,
  doc: string,
  slotKey: string,
  mapType: DefoldTypeMapper,
  bindingEvidence: ReadonlySet<string>,
  constantsNamed: (doc: string) => readonly string[],
): string | undefined {
  const names = callbackTokenParameterNames(token);
  if (names === null) return undefined;
  const listed = new Map((parseTableFields(doc) ?? []).map((field) => [field.name, field]));
  if (!names.some((name) => name !== "self" && listed.has(name))) return undefined;
  const outputMapType = (leaf: string): string => mapType(leaf, "output");
  const args = names.map((name) => {
    const key = `${slotKey}:${name}`;
    const override = TABLE_FIELD_TYPE_OVERRIDES.get(key);
    const field = listed.get(name);
    let ts: string;
    if (override !== undefined) {
      ts =
        override.binding === undefined ||
        bindingEvidence.has(pinEvidenceKey("TABLE_FIELD_TYPE_OVERRIDES", key))
          ? override.ts
          : "unknown";
    } else if (field === undefined) {
      ts = "unknown";
    } else {
      ts = callbackArgumentType(
        { name, doc, types: field.types, isOptional: false },
        outputMapType,
        constantsNamed,
      );
    }
    return `${name}: ${ts}`;
  });
  return `(${args.join(", ")}) => void`;
}

// Like `unionFromTokens`, but a `table` token whose slot doc carries a parseable
// `<dl>` field list emits an inline object type instead of the opaque `Record`
// fallback. Other tokens in the union map unchanged. `optionalFields` marks the
// recovered fields `?` for input params — a `<dl>` does not encode per-field
// optionality and an input option-bag's fields are individually omittable (the
// old `Record` accepted partial/empty objects), so a parameter's fields are
// optional while a return's fields (engine-populated, all present) stay required.
// A slot carrying structured ref-doc `fields` (a `.script_api` conversion) types
// a `table` token from them ahead of the prose parser and the curations, the
// precedence `slotFieldNames` applies, and a `function` token from them as a
// typed callback signature.
function mapSlotUnion(
  types: readonly string[],
  doc: string,
  mapType: DefoldTypeMapper,
  optionalFields: boolean,
  resolver: TableDocResolver,
  constantTokens: ConstantSlotTokens,
  elementName: string,
  slotKind: "param" | "return" | undefined,
  slotName: string | undefined,
  bindingEvidence: ReadonlySet<string>,
  backend: Box2dBackend | undefined,
  fields?: readonly ApiParameter[],
): string {
  const mapped: string[] = [];
  const seen = new Set<string>();
  const push = (ts: string): void => {
    if (seen.has(ts)) return;
    seen.add(ts);
    mapped.push(ts);
  };
  const structured = fields !== undefined && fields.length > 0 ? fields : undefined;
  for (const token of types) {
    if (token === "constant" && slotKind !== undefined && slotName !== undefined) {
      const expanded = constantTokens(elementName, slotKind, slotName, doc);
      if (expanded.length > 0) {
        for (const fqn of expanded) push(mapType(fqn));
        continue;
      }
    }
    let ts: string;
    const slotCuration =
      slotKind !== undefined && slotName !== undefined
        ? evidencedEntry(
            "TABLE_SLOT_CURATIONS",
            TABLE_SLOT_CURATIONS,
            tableSlotCurationKey(elementName, slotKind, slotName, backend),
            bindingEvidence,
          )
        : undefined;
    const lookupReturn =
      slotKind === "return" &&
      (slotCuration?.kind === "mapping" || MAPPING_TABLE_SLOTS.has(elementName));
    if (token === "table" && structured !== undefined) {
      ts = inlineTableType(refDocTableFields(structured), mapType, optionalFields);
    } else if (token === "function" && structured !== undefined) {
      ts = callbackTypeFromFields(structured, mapType, (fieldDoc) =>
        slotKind !== undefined && slotName !== undefined
          ? constantTokens(elementName, slotKind, slotName, fieldDoc)
          : [],
      );
    } else if (token === "table" || slotCuration?.retypedUpstream?.includes(token) === true) {
      const curation = slotCuration;
      const mapping =
        curation?.kind === "mapping" ? curation : MAPPING_TABLE_SLOTS.get(elementName);
      const element =
        curation?.kind === "array" ? curation.element : HOMOGENEOUS_ARRAY_SLOTS.get(elementName);
      if (mapping !== undefined) {
        let value: string;
        if (typeof mapping.value === "string") {
          // A mapping value may be a `T | U` union token (render.clear's
          // `number | vector4` clear value); split on `|` so each token maps
          // individually. A single-token value (no `|`) is unaffected.
          value = unionFromTokens(
            mapping.value.split("|").map((token) => token.trim()),
            mapType,
          );
        } else if (Array.isArray(mapping.value)) {
          value = inlineTableType(mapping.value, mapType, optionalFields);
        } else {
          const nested = mapping.value as NestedMapping;
          value = `LuaMap<${mapType(nested.key)}, ${mapType(nested.value)}>`;
        }
        // A mapping key may be a `A | B` union token too (render.clear's three
        // documented graphics.BUFFER_TYPE_* constants); split it the same way
        // the value above is split. A single-token key (no `|`) is unaffected.
        const keyTokens = mapping.key.split("|").map((token) => token.trim());
        if (slotKind === "param" && keyTokens.includes("string")) {
          // A caller builds a string-keyed parameter table as an object literal,
          // which `LuaMap` rejects; the `Record` arm admits it and TSTL lowers
          // both to the same Lua table. The `Record` arm carries the string keys,
          // so `LuaMap` keeps only the other key tokens: `LuaMap`'s key is
          // invariant, and a `LuaMap<Hash | string, V>` would reject the
          // `LuaMap<Hash, V>` a caller builds. A string-only key keeps its
          // `LuaMap` arm so an existing `LuaMap` caller stays valid.
          const otherKeys = keyTokens.filter((token) => token !== "string");
          const key = unionFromTokens(otherKeys.length > 0 ? otherKeys : keyTokens, mapType);
          ts = `LuaMap<${key}, ${value}> | ${objectLiteralArm(value)}`;
        } else {
          const map = "pairs" in mapping && mapping.pairs === true ? "ReadonlyLuaMap" : "LuaMap";
          ts = `${map}<${unionFromTokens(keyTokens, mapType)}, ${value}>`;
        }
      } else if (element !== undefined) {
        ts = arrayTypeFromTokens(element, mapType);
        if (curation?.kind === "array" && curation.pairs === true) {
          const tokens = typeof element === "string" ? [element] : element;
          ts = `${ts} | LuaPairsIterable<AnyNotNil, ${unionFromTokens(tokens, mapType)}>`;
        }
      } else if (curation?.kind === "verbatim") {
        ts = curation.ts;
      } else if (curation?.kind === "object" || curation?.kind === "array-object") {
        const fields = applyRequiredFieldCorrections(
          elementName,
          slotKind,
          slotName,
          curation.fields,
          bindingEvidence,
        );
        const object = inlineTableType(fields, mapType, optionalFields);
        ts = curation.kind === "array-object" ? `${object}[]` : object;
      } else if (curation?.kind === "keyed-object") {
        // The doc's `<dl>` describes the value shape; parse it and re-key by an
        // arbitrary name. Reusing the parser keeps the inner fields in lockstep
        // with the doc instead of a hand-listed drift-prone copy; a documented
        // array-form field is pinned via TABLE_FIELD_TYPE_OVERRIDES.
        const parsed = applyFieldOptionalityCorrections(
          elementName,
          slotKind,
          slotName,
          applyFieldTypeOverrides(
            elementName,
            slotKind,
            slotName,
            parseTableFields(doc, resolver, slotName) ?? [],
            bindingEvidence,
          ),
        );
        const object = inlineTableType(parsed, mapType, optionalFields);
        ts = `Record<string, ${object}>`;
      } else {
        const parsed = parseTableFields(doc, resolver, slotName);
        if (parsed !== null) {
          const added = applyFieldAdditions(
            elementName,
            slotKind,
            slotName,
            parsed,
            bindingEvidence,
          );
          const nested = applyNestedFieldCurations(
            elementName,
            slotKind,
            slotName,
            added,
            bindingEvidence,
          );
          const typed = applyFieldTypeOverrides(
            elementName,
            slotKind,
            slotName,
            nested,
            bindingEvidence,
          );
          const required = applyRequiredFieldCorrections(
            elementName,
            slotKind,
            slotName,
            applyFieldOptionalityCorrections(elementName, slotKind, slotName, typed),
            bindingEvidence,
          );
          const fields = applyListFieldCorrections(
            elementName,
            slotKind,
            slotName,
            required,
            bindingEvidence,
          );
          const object = inlineTableType(fields, mapType, optionalFields);
          ts = isSlotLevelList(doc) ? `${object}[]` : object;
        } else {
          ts = mapType(token);
        }
      }
    } else if (token === "nil" && slotKind === "return") {
      // A top-level ref-doc `nil` return alternative is the engine's absence
      // sentinel: project it to `undefined` (TSTL lowers `undefined` to Lua
      // `nil`) instead of the generic `unknown` fallback that would absorb the
      // concrete member. Parameters strip `nil` upstream, so this reaches only
      // return slots.
      ts = "undefined";
    } else {
      const curation =
        slotKind !== undefined && slotName !== undefined
          ? evidencedEntry(
              "CALLBACK_SIGNATURE_CURATIONS",
              CALLBACK_SIGNATURE_CURATIONS,
              tableSlotKey(elementName, slotKind, slotName),
              bindingEvidence,
            )
          : undefined;
      const listed =
        curation === undefined && slotKind !== undefined && slotName !== undefined
          ? listedCallbackSignature(
              token,
              doc,
              tableSlotKey(elementName, slotKind, slotName),
              mapType,
              bindingEvidence,
              (fieldDoc) => constantTokens(elementName, slotKind, slotName, fieldDoc),
            )
          : undefined;
      if (listed !== undefined) {
        ts = listed;
      } else if (curation === undefined) {
        ts = lookupReturn ? asLookupTable(mapType(token)) : mapType(token);
      } else if (isLualsFunctionToken(token)) {
        ts = curation.typed ?? mapType(token);
      } else {
        ts = curation.untyped;
      }
    }
    push(ts);
  }
  // A genuine `unknown` member (an `any` slot, including `any | nil`) absorbs
  // every other union member, so collapse to exactly `unknown` rather than emit
  // a redundant `T | unknown` or `unknown | undefined`.
  const joined = mapped.includes("unknown") ? "unknown" : joinUnionArms(mapped);
  return slotKind === "return" && SPARSE_ARRAY_RETURNS.has(elementName)
    ? sparseArrayMap(joined, elementName)
    : joined;
}

// A return curated as a mapping is a lookup table: a key it does not hold reads
// `nil`. A newer release's typed `table<K, V>` spelling keeps upstream's key and
// value types and reads through `LuaMap`, whose `get` includes `undefined`, as
// the curated `table` form does.
function asLookupTable(ts: string): string {
  return ts.replace(/\bLuaTable</g, "LuaMap<");
}

function tableSlotKey(elementName: string, slotKind: "param" | "return", slotName: string): string {
  return `${elementName}:${slotKind}:${slotName}`;
}

// The `TABLE_SLOT_CURATIONS` key a slot reads: a `BOX2D_BACKEND_ARMS` arm's
// slot reads `<slot key>@<backend>` where that entry exists, so the two arms of
// one query can take different shapes under one slot name.
export function tableSlotCurationKey(
  elementName: string,
  slotKind: "param" | "return",
  slotName: string,
  backend: Box2dBackend | undefined,
): string {
  const key = tableSlotKey(elementName, slotKind, slotName);
  const backendKey = `${key}@${backend}`;
  return backend !== undefined && TABLE_SLOT_CURATIONS.has(backendKey) ? backendKey : key;
}

function nestedFieldKey(
  elementName: string,
  slotKind: "param" | "return",
  slotName: string,
  fieldName: string,
): string {
  return `${tableSlotKey(elementName, slotKind, slotName)}:${fieldName}`;
}

// Inject the curated nested members of NESTED_FIELD_CURATIONS onto the matching
// top-level field of an otherwise parser-recovered slot, leaving every sibling
// parser-authoritative. A field the parser already gave nested fields is left
// alone (parser won). Returns a new array; never mutates the parser's result.
export function applyNestedFieldCurations(
  elementName: string,
  slotKind: "param" | "return" | undefined,
  slotName: string | undefined,
  fields: readonly TableField[],
  bindingEvidence: ReadonlySet<string>,
): TableField[] {
  if (slotKind === undefined || slotName === undefined) return [...fields];
  return fields.map((field) => {
    const curated = evidencedEntry(
      "NESTED_FIELD_CURATIONS",
      NESTED_FIELD_CURATIONS,
      nestedFieldKey(elementName, slotKind, slotName, field.name),
      bindingEvidence,
    );
    if (curated === undefined) return field;
    // A parsed member list keeps its members; the curation supplies the ones
    // upstream flattened to the slot's top level.
    const parsed = field.fields ?? [];
    const missing = curated.fields.filter((member) => !parsed.some((p) => p.name === member.name));
    return { ...field, fields: [...parsed, ...missing], isList: true };
  });
}

function arrayTypeFromTokens(
  element: string | readonly string[],
  mapType: DefoldTypeMapper,
): string {
  const tokens = typeof element === "string" ? [element] : element;
  return tokens.length > 1
    ? `(${unionFromTokens(tokens, mapType)})[]`
    : `${mapType(tokens[0] as string)}[]`;
}

export function inlineTableType(
  fields: readonly TableField[],
  mapType: DefoldTypeMapper,
  optionalFields: boolean,
): string {
  const members = fields.map((field) => {
    const key = TS_IDENTIFIER.test(field.name) ? field.name : JSON.stringify(field.name);
    // A field carrying recovered nested fields (the mixed `<dl>`+`<ul>` shape)
    // emits a one-level-nested inline object; every other field token maps
    // through the same machinery as a top-level slot. Deeper nesting is not
    // recovered — a nested `table` field with no nested fields stays `Record`.
    // A field whose doc reads "a list of …" emits an array of that recovered
    // element shape, but only when members were recovered — a bare `Record` with
    // no machine-readable element type is left unwrapped (no stray `[]`). A
    // number-list field carries no member shape but a machine-readable numeric
    // element type ("in the form {px0, …}"), so it emits `number[]`.
    const ts =
      field.tsType !== undefined
        ? field.tsType
        : field.fields !== undefined
          ? nestedFieldType(field, inlineTableType(field.fields, mapType, optionalFields))
          : field.numberList === true
            ? "number[]"
            : field.types.length > 0
              ? unionFromTokens(field.types, mapType)
              : "unknown";
    // A field is optional when the whole slot is param-side (optionalFields) or
    // when the curation marks that individual field optional (a return-side
    // variant field present only for some shape kinds, e.g. a b2d shape table).
    // A param-side field the engine requires stays required.
    const optional = (optionalFields && field.required !== true) || field.optional === true;
    return { key, ts, optional };
  });
  // A doc that lists a field under more than one variant names it twice, and a
  // repeated member is not valid TypeScript: it becomes one member at its first
  // position, the union of its types, optional if any occurrence is.
  const merged = new Map<string, { types: string[]; optional: boolean }>();
  for (const { key, ts, optional } of members) {
    const seen = merged.get(key);
    if (seen === undefined) {
      merged.set(key, { types: [ts], optional });
      continue;
    }
    if (!seen.types.includes(ts)) seen.types.push(ts);
    seen.optional ||= optional;
  }
  const rendered = [...merged].map(([key, { types, optional }]) => {
    const ts =
      types.length === 1
        ? types.join("")
        : types.map((type) => (type.includes("=>") ? `(${type})` : type)).join(" | ");
    return `${key}${optional ? "?" : ""}: ${ts}`;
  });
  return `{ ${rendered.join("; ")} }`;
}

function nestedFieldType(field: TableField, object: string): string {
  const element = field.alternatives === undefined ? object : `${object} & (${field.alternatives})`;
  if (field.isList !== true) return element;
  const rest = field.alternatives === undefined ? element : `(${element})`;
  return field.nonEmpty === true ? `[${element}, ...${rest}[]]` : `${rest}[]`;
}

function unionFromTokens(tokens: readonly string[], mapType: DefoldTypeMapper): string {
  const mapped: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const ts = mapType(token);
    if (seen.has(ts)) continue;
    seen.add(ts);
    mapped.push(ts);
  }
  return joinUnionArms(mapped);
}

const BRAND_ARM = /^(?:number|string) & \{ readonly __brand: "([^"]+)" \}$/;
const OPAQUE_ARM = /^Opaque<("[^"]+"(?: \| "[^"]+")*)>$/;

// Drops each `Opaque` arm whose brands are a proper subset of another `Opaque`
// arm's. `Opaque<Name>` holds `Name` in one readonly property, so a narrower
// brand set is assignable to a wider one and the narrower arm adds nothing.
// An arm of any other shape (`Opaque<"x">[]`, an intersection) is never dropped
// and never causes a drop.
function withoutSubsumedOpaqueArms(mapped: readonly string[]): string[] {
  const brandSets = mapped.map((arm) => {
    const match = OPAQUE_ARM.exec(arm);
    return match === null ? undefined : new Set((match[1] as string).split(" | "));
  });
  return mapped.filter((_, index) => {
    const own = brandSets[index];
    if (own === undefined) return true;
    return !brandSets.some(
      (other) =>
        other !== undefined && other.size > own.size && [...own].every((b) => other.has(b)),
    );
  });
}

// Joins already-mapped arms, collapsing the branded ones to their row's spelling
// when they are exactly a `CONSTANT_UNION_ALIASES` member set. The spelling takes the
// position of the first branded arm, so a mixed union keeps its reading order
// (`gui.Easing | Vector`). Arms that are not constants are untouched, and a set
// with no row keeps every arm inline.
function joinUnionArms(mapped: readonly string[]): string {
  const arms = withoutSubsumedOpaqueArms(mapped);
  const branded: string[] = [];
  for (const arm of arms) {
    const match = BRAND_ARM.exec(arm);
    if (match !== null) branded.push(match[1] as string);
  }
  const alias = constantUnionAlias(branded);
  if (alias === undefined) return arms.join(" | ");
  const out: string[] = [];
  let placed = false;
  for (const arm of arms) {
    if (BRAND_ARM.test(arm)) {
      if (placed) continue;
      out.push(constantUnionSpelling(alias));
      placed = true;
      continue;
    }
    out.push(arm);
  }
  return out.join(" | ");
}

// The messages `BuiltinMessages` declares: the reference's own and those the
// engine overlay adds.
const BUILTIN_MESSAGE_NAMES: ReadonlySet<string> = new Set([
  ...parseMessagesDoc(messagesDoc).entries.map((entry) => entry.name),
  ...MESSAGE_ENGINE_CORRECTIONS.filter((correction) => correction.kind === "add-message").map(
    (correction) => correction.name,
  ),
]);
const MESSAGE_REFERENCE = /^message\.[a-z_]+\.([a-z_]+)$/;

// The leaf vocabulary the LuaLS grammar resolves an engine type expression
// against. `message.<ns>.<name>` names a documented message payload, typed only
// when `<name>` is one `BuiltinMessages` declares.
function resolveDefoldLeaf(leaf: string): string | undefined {
  if (leaf === "nil") return "undefined";
  if (Object.hasOwn(DEFOLD_TYPE_MAP, leaf)) return DEFOLD_TYPE_MAP[leaf];
  const message = MESSAGE_REFERENCE.exec(leaf);
  const name = message?.[1];
  if (name !== undefined && BUILTIN_MESSAGE_NAMES.has(name)) return `BuiltinMessages["${name}"]`;
  return undefined;
}

// The union typedefs whose message arms each carry the engine's message-name
// hash in `type`: script_physics.cpp sets it on every `physics.set_event_listener`
// event. The same message referenced anywhere else (`physics.raycast`) has none.
const DISCRIMINATED_MESSAGE_UNIONS: ReadonlySet<string> = new Set(["physics.event"]);

function discriminatedMessageArm(token: string): string | undefined {
  const name = MESSAGE_REFERENCE.exec(token)?.[1];
  const payload = resolveDefoldLeaf(token);
  if (name === undefined || payload === undefined) return undefined;
  return `${payload} & { type: Hash<"${name}"> }`;
}

// Whole-token lookup and callback recovery run first, so the grammar sees only
// what they miss; every pre-1.13.2 token resolves before it is reached. A bare
// `table` the caller supplies takes `PlainTable`, so a value typed by an
// interface passes; elsewhere it keeps the readable record `DEFOLD_TYPE_MAP`
// holds.
function wholeTokenMapping(token: string, position?: LualsPosition): string | undefined {
  if (token === "table" && position === "input") return "PlainTable";
  if (Object.hasOwn(DEFOLD_TYPE_MAP, token)) {
    const mapped = DEFOLD_TYPE_MAP[token];
    if (typeof mapped === "string") return mapped;
  }
  return recoverCallbackSignature(token) ?? undefined;
}

/** The leaves of `token` that resolve to nothing; empty when the whole token maps. */
export function unknownDefoldTypeLeaves(token: string): string[] {
  if (token === "nil" || wholeTokenMapping(token) !== undefined) return [];
  if (token.trim() === "") return [token];
  return mapLualsExpression(token, resolveDefoldLeaf).unknowns;
}

export function isKnownDefoldTypeToken(token: string): boolean {
  return unknownDefoldTypeLeaves(token).length === 0;
}

export function defaultMapType(token: string, position?: LualsPosition): string {
  return (
    wholeTokenMapping(token, position) ?? mapLualsExpression(token, resolveDefoldLeaf, position).ts
  );
}

/**
 * The engine mapper extended with `leaves`, resolved ahead of the engine
 * vocabulary, and `declared` (Lua name -> TS path), consulted after it. A whole
 * token checks `leaves`, the engine's whole-token mapping, then `declared`; a
 * leaf inside a composite checks `leaves`, the engine leaves, then `declared`.
 * So a surface's handle brand (`editor.message`) outranks any declared path.
 */
export function mapTypeWithVocabulary(vocabulary: {
  leaves?: Readonly<Record<string, string>> | undefined;
  declared?: ReadonlyMap<string, string> | undefined;
}): DefoldTypeMapper {
  const leaves = vocabulary.leaves ?? {};
  const declared = vocabulary.declared ?? new Map<string, string>();
  if (Object.keys(leaves).length === 0 && declared.size === 0) return defaultMapType;
  const resolveLeaf = (leaf: string): string | undefined =>
    Object.hasOwn(leaves, leaf) ? leaves[leaf] : (resolveDefoldLeaf(leaf) ?? declared.get(leaf));
  return (token, position) => {
    if (Object.hasOwn(leaves, token)) return leaves[token] as string;
    return (
      wholeTokenMapping(token, position) ??
      declared.get(token) ??
      mapLualsExpression(token, resolveLeaf, position).ts
    );
  };
}
