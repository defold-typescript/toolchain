// Editor scripts are loaded by the Defold *editor*, not the runtime engine: the
// editor `require`s the emitted chunk and reads the hooks table it returns. That
// makes them a fourth, disjoint script kind — lowered to a chunk-level
// `return <hooks table>` rather than the runtime kinds' flat top-level globals.
//
// The typed `editor.*` global (`get`/`transact`/`command`) and the walled
// `@defold-typescript/types/editor-script` entrypoint ship alongside this file,
// as do the editor VM's own `http`/`json`/`zip`/`zlib`/`tilemap.tiles`
// libraries and the `editor.ui.*`, `editor.prefs.*`, and `localization.*`
// surfaces.

import type { Opaque } from "./core-types";

/**
 * What the editor addresses a node by: either a resource path (e.g.
 * `"/main/game.script"`) or an internal node id the editor hands to the script.
 * This is the argument `editor.get` and the `editor.tx.*` builders take.
 */
export type EditorNode = string | Opaque<"userdata">;

/**
 * An editor UI location a command can be offered in: a menubar menu (`"Edit"`,
 * `"View"`, `"Project"`, `"Debug"`, `"Help"`), the `"Bundle"` menu, a pane's
 * context menu (`"Assets"`, `"Outline"`), or a view's context menu (`"Code"`,
 * `"Scene"`).
 */
// Spelled here rather than read from the generated `editor.command.Location`,
// which older targets do not declare; the editor-script proof holds the two equal.
export type EditorCommandLocation =
  | "Assets"
  | "Bundle"
  | "Code"
  | "Debug"
  | "Edit"
  | "Help"
  | "Outline"
  | "Project"
  | "Scene"
  | "View";

/**
 * Declares a command's context: what the editor resolves before calling the
 * command's hooks, and therefore which members its opts bag carries. Every key
 * is optional; a command that declares none receives an empty bag. The editor
 * calls the hooks only when every declared key resolves.
 */
export interface EditorCommandQuery {
  /**
   * The current selection. `type` picks the selection source, `cardinality`
   * picks between the first selected item and all of them.
   */
  selection?: { type: "resource" | "outline" | "scene"; cardinality: "one" | "many" };
  /** The active editor view, requested by the kind of view it must be. */
  active_view?: { type: "code" | "scene" | "html" | "form" };
  /**
   * Set to `true` to receive the command argument as `opts.argument`. Only
   * commands in the `"Bundle"` location receive one.
   */
  argument?: true;
}

// The branches of `Q` that declare key `K`. The naked `Q` distributes the test
// over a union query, where `keyof Q` would keep only the keys every branch shares.
type QueryArms<Q, K extends keyof EditorCommandQuery> = Q extends unknown
  ? K extends keyof Q
    ? Q
    : never
  : never;

// One opts member for query key `K`: absent when no branch of `Q` declares the
// key, required when every branch guarantees it (an optional key fails the
// one-tuple test), optional otherwise.
type QueryMember<Q, K extends keyof EditorCommandQuery, V> = [QueryArms<Q, K>] extends [never]
  ? Record<never, never>
  : [Q] extends [{ [P in K]: unknown }]
    ? { [P in K]: V }
    : { [P in K]?: V };

// Every cardinality a declaring branch of `Q` asks for. The check type is not a
// naked parameter, so inference collects across the union instead of
// distributing, and a branch that declares `selection?: never` adds none.
type SelectionCardinality<Q> =
  QueryArms<Q, "selection"> extends { selection?: { cardinality: infer C } } ? C : never;

/**
 * The opts bag the editor populates for a command whose query is `Q` — the
 * members `Q` declared, and no others.
 *
 * A member is absent when no branch of `Q` declares its key, required when every
 * branch guarantees it (a literal query, whose `const` inference makes every
 * written key required), and optional when some branch may omit it, as a value
 * typed `EditorCommandQuery` or a union whose branches request different keys
 * does. A selection is a list when every declaring branch asks for `"many"`, one
 * node when every one asks for `"one"`, and either otherwise. `argument` is an
 * optional `unknown`: the editor passes `nil` outside the `"Bundle"` menu. The
 * cardinality test is wrapped in a one-tuple so a union (or `never`) does not
 * distribute across the conditional.
 */
export type EditorCommandOpts<Q extends EditorCommandQuery> = QueryMember<
  Q,
  "selection",
  [SelectionCardinality<Q>] extends ["many"]
    ? EditorNode[]
    : [SelectionCardinality<Q>] extends ["one"]
      ? EditorNode
      : EditorNode | EditorNode[]
> &
  QueryMember<Q, "active_view", Opaque<"userdata">> &
  ([QueryArms<Q, "argument">] extends [never] ? Record<never, never> : { argument?: unknown });

/**
 * A single command an editor script contributes: a label, the editor UI
 * locations it appears in (e.g. `"Edit"`, `"Assets"`, `"Outline"`, `"View"`),
 * and optional `active`/`run` hooks the editor calls with the context bag its
 * own `query` declared.
 *
 * The editor calls `active`/`run` as plain functions, so they must emit no
 * leading self parameter. `@noSelf` has to sit here, on the enclosing
 * interface: TSTL resolves a hook's self context from its contextual signature,
 * and the property-signature branch consults only this interface — it returns
 * before `noImplicitSelf` or a file-level `@noSelfInFile` is ever considered.
 *
 * @noSelf
 */
export interface EditorCommand<Q extends EditorCommandQuery = EditorCommandQuery> {
  /**
   * Menu/label text shown for the command: a plain string, or a message from
   * `localization.message` that the editor localizes.
   */
  label: string | Opaque<"message">;
  /** Editor UI locations the command is offered in. */
  locations: EditorCommandLocation[];
  /**
   * A dot-separated identifier (e.g. `"my-extension.do-stuff"`) a user can bind
   * a keyboard shortcut to.
   */
  id?: string;
  /**
   * Declares the command's context arguments; the editor passes the resolved
   * values to `active`/`run` as exactly the matching opts members.
   */
  query?: Q;
  /**
   * Called to decide whether the command is currently enabled. Omit to always
   * enable. Should be fast — the editor may call it on key/mouse events.
   */
  active?: (opts: EditorCommandOpts<Q>) => boolean;
  /** Called when the user invokes the command. */
  run?: (opts: EditorCommandOpts<Q>) => void;
}

/**
 * A command as it sits in a `get_commands` list: the same shape with its query
 * erased. The hooks take `never`, the one parameter type every concrete opts
 * bag is assignable *from* under parameter contravariance — so a `"one"` and a
 * `"many"` command coexist in a single array while each keeps its own precise
 * typing at its `defineEditorCommand` call site.
 */
export interface EditorCommandEntry {
  /** Menu/label text shown for the command, or a localization message. */
  label: string | Opaque<"message">;
  /** Editor UI locations the command is offered in. */
  locations: EditorCommandLocation[];
  /** A dot-separated identifier a user can bind a keyboard shortcut to. */
  id?: string;
  /** Declares the command's context arguments. */
  query?: EditorCommandQuery;
  /** Called to decide whether the command is currently enabled. */
  active?: (opts: never) => boolean;
  /** Called when the user invokes the command. */
  run?: (opts: never) => void;
}

/**
 * Type a single editor command so its `active`/`run` hooks receive exactly the
 * opts members its own `query` declared. At runtime this is an identity
 * function — it returns `command` unchanged; its only job is typing, and the
 * transpiler emits the table literal it wraps.
 *
 * @param command - the command to type and return.
 * @returns the same `command`, typed as a query-erased list entry.
 * @example
 * ```ts
 * export default defineEditorScript({
 *   get_commands: () => [
 *     defineEditorCommand({
 *       label: "Git History",
 *       locations: ["Assets"],
 *       query: { selection: { type: "resource", cardinality: "one" } },
 *       run: (opts) => print(editor.get(opts.selection, "path")),
 *     }),
 *   ],
 * });
 * ```
 */
// The `Record<never, never>` default (not `Record<string, never>`, whose `keyof`
// is `string` and would match every presence test) gives a command that declares
// no query an empty opts bag.
export function defineEditorCommand<const Q extends EditorCommandQuery = Record<never, never>>(
  command: EditorCommand<Q>,
): EditorCommandEntry {
  return command as EditorCommandEntry;
}

/**
 * The hooks table an editor script returns. Every hook is optional; the editor
 * calls the ones present. Only the keystone hooks are typed here.
 */
export interface EditorScriptModule {
  /** Returns the commands this script contributes to the editor. */
  get_commands?: () => EditorCommandEntry[];
  /** Returns language-server descriptors this script contributes. */
  get_language_servers?: () => unknown[];
}

/**
 * Type an editor script's hooks table. At runtime this is an identity function —
 * it returns `module` unchanged; its only job is typing. The transpiler's
 * `editor-script-erasure` pass rewrites the top-level `export default
 * defineEditorScript({...})` into a chunk-level `return { ... }` (the shape the
 * editor loads) and erases this import — zero runtime cost.
 *
 * @param module - the editor-script hooks table to type and return.
 * @returns the same `module` object, now typed (identity at runtime).
 * @example
 * ```ts
 * export default defineEditorScript({
 *   get_commands: () => [
 *     { label: "Say Hi", locations: ["Edit"], run: () => print("hi") },
 *   ],
 * });
 * ```
 */
export function defineEditorScript<T extends EditorScriptModule>(
  // Intersecting the non-module keys with `never` rejects an unknown hook key on
  // a fresh object literal, while the `T` return keeps the call an identity over
  // its exact argument type (a bare `<T extends ...>` would silently absorb the
  // extra key into `T` and accept it).
  module: T & Record<Exclude<keyof T, keyof EditorScriptModule>, never>,
): T {
  return module;
}
