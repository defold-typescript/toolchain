/// <reference types="@typescript-to-lua/language-extensions" />

declare const NonTableBrand: unique symbol;
/**
 * The phantom brand of a value Lua does not hold as a plain table: engine
 * userdata (vectors, matrices, hashes, URLs, handles), Lua userdata, coroutine
 * threads, Lua file handles and functions.
 *
 * @remarks
 * The brand is an optional `unique symbol` property that exists only in the type
 * system and is erased at transpile. {@link PlainTable} rejects any value that
 * carries it, which is how an engine value is told apart from a value typed by
 * an interface.
 */
export interface NonTable {
  readonly [NonTableBrand]?: true;
}

declare global {
  interface Function {
    readonly [NonTableBrand]?: true;
  }
  interface LuaFile {
    readonly [NonTableBrand]?: true;
  }
  interface LuaThread {
    readonly [NonTableBrand]?: true;
  }
  interface LuaUserdata {
    readonly [NonTableBrand]?: true;
  }
}

/**
 * Any value Lua holds as a plain table: an object literal, a value typed by an
 * interface or a type alias, a `LuaMap`, a `LuaTable` or an array. Engine
 * userdata, Lua userdata, coroutine threads, Lua file handles and functions carry
 * the {@link NonTable} brand and are rejected.
 *
 * @remarks
 * Both arms exclude the brand, because `Readonly<T>` or `Partial<T>` of a
 * branded type keeps the brand but gains the implicit index signature the
 * `Record` arm matches. The `Record` arm stays because an object literal checked
 * against the intersection alone fails the excess-property check.
 */
export type PlainTable =
  | (Record<string, unknown> & { readonly [NonTableBrand]?: never })
  | (object & { readonly [NonTableBrand]?: never });

/**
 * A numeric vector of any size, accessed by index for reads and writes;
 * `v.length()` is its component count.
 *
 * @remarks
 * The index is 1-based and passed to Defold unchanged: `v[1]` is the first
 * component, and an index outside `1..v.length()` raises. `v.length()` compiles
 * to the Lua length operator `#v`; reading `v.length` as a field raises, since
 * the engine accepts only integer keys.
 */
export interface Vector extends NonTable {
  [index: number]: number;
  length: LuaLengthMethod<number>;
}

/**
 * A three-component vector with `x`, `y`, and `z` components.
 */
export interface Vector3 extends NonTable {
  x: number;
  y: number;
  z: number;
  add: LuaAdditionMethod<Vector3, Vector3>;
  sub: LuaSubtractionMethod<Vector3, Vector3>;
  mul: LuaMultiplicationMethod<number, Vector3>;
  div: LuaDivisionMethod<number, Vector3>;
  /**
   * @remarks
   * Prefer `v.unm()` over `-v` — TypeScript does not flag unary `-` on object
   * types and silently produces `number`. See
   * `packages/docs/guide/typescript-gotchas.md` for the full story.
   */
  unm: LuaNegationMethod<Vector3>;
}

/**
 * A four-component vector with `x`, `y`, `z`, and `w` components.
 */
export interface Vector4 extends NonTable {
  x: number;
  y: number;
  z: number;
  w: number;
  add: LuaAdditionMethod<Vector4, Vector4>;
  sub: LuaSubtractionMethod<Vector4, Vector4>;
  mul: LuaMultiplicationMethod<number, Vector4>;
  div: LuaDivisionMethod<number, Vector4>;
  /**
   * @remarks
   * Prefer `v.unm()` over `-v` — TypeScript does not flag unary `-` on object
   * types and silently produces `number`. See
   * `packages/docs/guide/typescript-gotchas.md` for the full story.
   */
  unm: LuaNegationMethod<Vector4>;
}

/**
 * A rotation quaternion with `x`, `y`, `z`, and `w` components.
 */
export interface Quaternion extends NonTable {
  x: number;
  y: number;
  z: number;
  w: number;
  mul: LuaMultiplicationMethod<Quaternion, Quaternion>;
}

/**
 * A 4x4 transformation matrix.
 */
export interface Matrix4 extends NonTable {
  m00: number;
  m01: number;
  m02: number;
  m03: number;
  m10: number;
  m11: number;
  m12: number;
  m13: number;
  m20: number;
  m21: number;
  m22: number;
  m23: number;
  m30: number;
  m31: number;
  m32: number;
  m33: number;
  /**
   * The first column. A read returns a new `Vector4`, so writing one of its
   * fields changes nothing; assigning a whole `Vector4` sets the column.
   */
  get c0(): Readonly<Vector4>;
  set c0(value: Vector4);
  /**
   * The second column. A read returns a new `Vector4`, so writing one of its
   * fields changes nothing; assigning a whole `Vector4` sets the column.
   */
  get c1(): Readonly<Vector4>;
  set c1(value: Vector4);
  /**
   * The third column. A read returns a new `Vector4`, so writing one of its
   * fields changes nothing; assigning a whole `Vector4` sets the column.
   */
  get c2(): Readonly<Vector4>;
  set c2(value: Vector4);
  /**
   * The fourth column. A read returns a new `Vector4`, so writing one of its
   * fields changes nothing; assigning a whole `Vector4` sets the column.
   */
  get c3(): Readonly<Vector4>;
  set c3(value: Vector4);
  mul: LuaMultiplicationMethod<Matrix4, Matrix4> &
    LuaMultiplicationMethod<Vector4, Vector4> &
    LuaMultiplicationMethod<number, Matrix4>;
}

/**
 * An array constant read back from a constant buffer: the engine's 1-based
 * proxy over the constant's slots, not a Lua table.
 *
 * @remarks
 * `cb.lights[1]` reads the first slot and an index below 1 raises. The proxy
 * has no length, so it does not support `#` or `.length`; assign a whole new
 * array (`cb.lights = [a, b]`) to change how many slots the constant holds.
 */
export interface ConstantArray<T> extends NonTable {
  [index: number]: T;
}

declare const HashBrand: unique symbol;
declare const HashSource: unique symbol;
/**
 * An opaque, branded handle to a *hashed name*: hold it and pass it back to the
 * engine API, but never inspect or construct it. Defold uses it in place of a
 * string for game-object and component ids, resource paths, input-action names,
 * material/animation/constant names, and the `socket`, `path`, and `fragment` of
 * every {@link Url}; you obtain one from the global `hash(name)` function (or
 * receive it back from the engine) and pass it straight to the API, never
 * assembling its bits by hand.
 *
 * @remarks
 * The brand is a phantom `unique symbol` property (`[HashBrand]: "Hash"`) that
 * exists only in the type system and is erased at transpile — at runtime a
 * `Hash` is the engine's opaque hash value, not an object carrying that key.
 * Because the symbol is not exported, consumer code cannot fabricate a `Hash`;
 * the only sources are `hash()` and the engine. That nominal branding is what
 * stops a bare `string` or `number` from standing in where the API expects an
 * already-hashed name. Many engine functions also accept a plain `string` and
 * hash it for you, but a value already typed `Hash` is passed through as-is.
 *
 * Hashing is one-way: the original string cannot be recovered from a `Hash`.
 * `hash_to_hex(h)` renders it as a hexadecimal string for logging, and `pprint`
 * shows it as `hash: [0x…]`. Two hashes are equal exactly when they name the
 * same thing, so a `Hash` is safe to compare, store, and use as a table key.
 *
 * The `S` parameter records the string `hash()` was called with, so a tool can
 * *read* an address back out of `const SPRITE = hash("#sprite")`. `go.set` and
 * `go.animate` read a property key's name from it, so `hash("rotation")` takes
 * what `"rotation"` takes. `S` defaults to `string`, and a bare `Hash` names
 * nothing, so it keeps the wide value. Its phantom member is optional, so `Hash`
 * and `Hash<"#sprite">` stay assignable to each other in both directions.
 */
export interface Hash<S extends string = string> extends NonTable {
  readonly [HashBrand]: "Hash";
  // Method syntax, and load-bearing: a method's parameters are compared
  // bivariantly, which is what keeps `Hash` and `Hash<"#sprite">` assignable in
  // *both* directions. Written as a plain optional property (`?: S`) the
  // parameter would be covariant, and passing a bare `Hash` where a sourced one
  // is expected would start failing — the one thing this type must never do.
  [HashSource]?(source: S): void;
}

declare const OpaqueBrand: unique symbol;
/**
 * A nominal, branded handle to a value the engine owns and manages — a GUI node,
 * a texture, a render target, a physics body, a socket, and so on: hold it and
 * pass it back to the API, but never inspect or construct it. You get one back
 * from an engine function, keep it in a variable, and pass it to the other
 * functions that act on that resource; treat it as an opaque ticket, meaningful
 * to the engine, not a value you read or assemble yourself.
 *
 * @remarks
 * Why a dedicated type? Each kind of handle is its own brand, so the compiler
 * keeps them apart: `Opaque<"node">` and `Opaque<"texture">` are different
 * types, and passing a texture where a node is expected is a compile error,
 * exactly as a wrong primitive would be. The brand is a phantom `unique symbol`
 * property that lives only in the type system and is erased at transpile — at
 * runtime the value is whatever the engine hands out: usually its userdata, but a
 * plain number for render-target and texture handles (`render.render_target`,
 * the `handle` field of `resource.get_texture_info`). The brand exists only at
 * compile time either way. Because the symbol is never exported, your code
 * cannot fabricate a handle or inspect or construct one; the engine API is the
 * only source.
 *
 * The handle kinds modeled today:
 * - GUI & rendering: `Opaque<"node">`, `Opaque<"texture">`,
 *   `Opaque<"render_target">`, `Opaque<"constant">`, `Opaque<"constant_buffer">`
 * - Buffers: `Opaque<"buffer">`, `Opaque<"bufferstream">`
 * - Sockets are not brands: `socket.socket_client`, `socket.socket_server`,
 *   `socket.socket_master`, `socket.socket_connected` and
 *   `socket.socket_unconnected` are interfaces carrying each handle's methods
 * - Box2D physics: `Opaque<"b2Body">`, `Opaque<"b2World">`
 * - Generic: `Opaque<"userdata">`
 *
 * A buffer's `buf.length()` compiles to `#buf` and returns its element count.
 *
 * @example
 * Handles always come back from the engine — for instance:
 * ```ts
 * const node = gui.get_node("button");          // Opaque<"node">
 * const rt = render.render_target("rt", opts);  // Opaque<"render_target">
 * const cb = render.constant_buffer();          // Opaque<"constant_buffer">
 * const buf = resource.load_buffer(path);       // Opaque<"buffer">
 * const stream = buffer.get_stream(buf, "rgb"); // Opaque<"bufferstream">
 * const world = b2d.get_world();                // Opaque<"b2World">
 * const [conn] = socket.tcp();                  // a "master" socket handle
 * function update(self: ...) {}                 // self is Opaque<"userdata">
 * ```
 *
 * Contrast with a `LuaTable` alias, which says the opposite — "inspect freely,
 * the shape just isn't modeled." An `Opaque` says "do not look inside; this
 * value is meaningful only to the engine."
 */
export interface Opaque<Name extends string> extends NonTable {
  readonly [OpaqueBrand]: Name;
}

/**
 * A message-passing address with `socket`, `path`, and `fragment` components.
 *
 * @remarks
 * Each field is writable and takes a `Hash` or a string, which the engine
 * hashes. Every field reads `undefined` when unset, so narrow it before use. A
 * socket-only address (`msg.url("main:")`) has no `path`. `socket` is unset on
 * the `sender` of an engine message posted with no sender, such as
 * `ray_cast_response` and `ray_cast_missed` from `physics.raycast_async`,
 * `animation_done` from a `model.play_anim` with no callback, and
 * `window_resized` in a render script, and after `url.socket = undefined`.
 * Assigning `undefined` clears any of the three fields.
 */
export interface Url extends NonTable {
  get socket(): Hash | undefined;
  set socket(value: Hash | string | undefined);
  get path(): Hash | undefined;
  set path(value: Hash | string | undefined);
  get fragment(): Hash | undefined;
  set fragment(value: Hash | string | undefined);
}

// The receiver of each socket handle's colon methods (`client:send`) and the one
// name its method-bearing interface takes inside `namespace socket` on every
// target: the PascalCase name of the 1.13.2 TYPEDEF (`socket_client`). Older
// references name the TYPEDEF after the receiver, so both spellings resolve to
// the same interface.
export const SOCKET_HANDLE_NAMES = {
  client: "SocketClient",
  connected: "SocketConnected",
  master: "SocketMaster",
  server: "SocketServer",
  unconnected: "SocketUnconnected",
} as const;

export type SocketHandleReceiver = keyof typeof SOCKET_HANDLE_NAMES;

const BUFFER_TYPE = 'Opaque<"buffer"> & { length: LuaLengthMethod<number> }';
const BUFFERSTREAM_TYPE =
  'Opaque<"bufferstream"> & { [index: number]: number; length: LuaLengthMethod<number> }';

export const DEFOLD_TYPE_MAP: Readonly<Record<string, string>> = {
  number: "number",
  int: "number",
  integer: "number",
  float: "number",
  string: "string",
  boolean: "boolean",
  table: "Record<string | number, unknown>",
  function: "(...args: unknown[]) => unknown",
  vector: "Vector",
  vector3: "Vector3",
  vector4: "Vector4",
  quaternion: "Quaternion",
  matrix4: "Matrix4",
  // Authored-README shorthand for `vmath.matrix4`; absent from every engine
  // ref-doc, which a core-types.test.ts guard keeps true as releases import.
  matrix: "Matrix4",
  "vmath.vector3": "Vector3",
  "vmath.vector4": "Vector4",
  "vmath.matrix4": "Matrix4",
  hash: "Hash",
  url: "Url",
  node: 'Opaque<"node">',
  texture: 'Opaque<"texture">',
  render_target: 'Opaque<"render_target">',
  constant: 'Opaque<"constant">',
  constant_buffer:
    'Opaque<"constant_buffer"> & { [name: string]: Vector4 | Matrix4 | ConstantArray<Vector4> | ConstantArray<Matrix4> }',
  buffer: BUFFER_TYPE,
  bufferstream: BUFFERSTREAM_TYPE,
  userdata: 'Opaque<"userdata">',
  // Vocabulary, not a shipped brand: no current ref-doc fixture types a slot
  // `resource`, so nothing hand-written may name `Opaque<"resource">`. Kept so a
  // future upstream slot carrying the token emits a handle rather than `unknown`.
  resource: 'Opaque<"resource">',
  b2World: 'Opaque<"b2World">',
  b2Body: 'Opaque<"b2Body">',
  b2Chain: 'Opaque<"b2Chain">',
  b2Shape: 'Opaque<"b2Shape">',
  b2Joint: 'Opaque<"b2Joint">',
  b2ContactEdge: 'Opaque<"b2ContactEdge">',
  b2MassData: 'Opaque<"b2MassData">',
  b2Transform: 'Opaque<"b2Transform">',
  // bullet3d's collision-object functions also take a rigid body (its docs say
  // so), so that handle's brand admits both; a rigid-body slot keeps its own.
  btCollisionObject: 'Opaque<"btCollisionObject" | "btRigidBody">',
  btRigidBody: 'Opaque<"btRigidBody">',
  b2BodyType:
    '(number & { readonly __brand: "b2d.body.B2_DYNAMIC_BODY" }) | (number & { readonly __brand: "b2d.body.B2_KINEMATIC_BODY" }) | (number & { readonly __brand: "b2d.body.B2_STATIC_BODY" })',
  // socket handle types resolve to the method-bearing `interface Socket<Receiver>`
  // emitted inside `namespace socket`, not opaque brands — the documented
  // colon methods (`client:send`, …) make each handle structurally distinct.
  client: SOCKET_HANDLE_NAMES.client,
  connected: SOCKET_HANDLE_NAMES.connected,
  master: SOCKET_HANDLE_NAMES.master,
  server: SOCKET_HANDLE_NAMES.server,
  unconnected: SOCKET_HANDLE_NAMES.unconnected,
  any: "unknown",
  // 1.13.2 renames of the leaves above, same slots. Upstream declares each only as
  // a `userdata`/`number` handle TYPEDEF, so each keeps its 1.13.1 mapping, with
  // three exceptions: `script_instance` is the untyped `self` a callback recovery
  // emits, `resource_data` (1.13.1 `resource`, only in the hand-authored
  // `go.get`/`go.set`/`go.property` slots) is a path hash, and `render_predicate`
  // (1.13.1 `number`) is the userdata `render.predicate` returns and
  // render_script.cpp:RenderScriptPredicate_Check reads.
  buffer_data: BUFFER_TYPE,
  buffer_stream: BUFFERSTREAM_TYPE,
  script_instance: "unknown",
  resource_data: "Hash",
  timer_handle: "number",
  render_predicate: 'Opaque<"render_predicate">',
  socket_client: SOCKET_HANDLE_NAMES.client,
  socket_connected: SOCKET_HANDLE_NAMES.connected,
  socket_master: SOCKET_HANDLE_NAMES.master,
  socket_server: SOCKET_HANDLE_NAMES.server,
  socket_unconnected: SOCKET_HANDLE_NAMES.unconnected,
} as const;
