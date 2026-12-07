import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import { type ApiModule, parseDefoldApiDoc } from "../src/api-doc";
import { DEFOLD_TYPE_MAP } from "../src/core-types";
import { parseScriptApi, parseScriptApiTables } from "../src/script-api";
import { MODULE_MANIFEST } from "./regen";

// The current pinned Defold release. This value and the two fixture-path
// templates below are held here rather than imported from the root release
// model because the per-package `rootDir` boundary forbids a types-package
// module importing outside its own tree; `scripts/release-model.test.ts`
// correspondence-guards these against the model so drift fails CI.
export const DEFOLD_VERSION = "1.14.1";
export const refDocUrl = (version = DEFOLD_VERSION): string =>
  `https://github.com/defold/defold/releases/download/${version}/ref-doc.zip`;

export interface SyncManifestEntry {
  readonly namespace: string;
  readonly zipEntry: string;
  readonly fixture: string;
  // Extra ref-doc.zip entries whose elements are merged into this namespace at
  // sync time. A namespace whose Lua surface is split across several upstream
  // docs (e.g. `sys`) is reassembled before parse, so the emitter still sees one
  // fixture, one namespace.
  readonly mergeEntries?: readonly string[];
  // Extract only this namespace's elements from `zipEntry` and rewrite
  // `info.namespace`. One upstream document that carries several top-level
  // namespaces (the editor apidoc) becomes one fixture per namespace.
  readonly split?: true;
}

// namespace -> ref-doc.zip entry. Entry paths do not match the namespace (gui ->
// gui_script, go -> gameobject_script, most -> scripts-script_<n> / src-script_<n>),
// so each path is confirmed against the pinned release artifact, not derived.
export const SYNC_MANIFEST: readonly SyncManifestEntry[] = [
  entry("b2d", "doc/scripts-box2d-script_box2d.cpp_doc.json"),
  // Box2D 1.13.0 documents the v2 and v3 backends separately. On-disk dotted
  // namespaces use underscores while the namespace itself stays dotted.
  entry("b2d.body", "doc/scripts-box2d-v2-script_box2d_body_v2.cpp_doc.json", undefined, [
    "doc/scripts-box2d-v3-script_box2d_body_v3.cpp_doc.json",
  ]),
  entry("b2d.chain", "doc/scripts-box2d-v3-script_box2d_chain_v3.cpp_doc.json"),
  entry("b2d.fixture", "doc/scripts-box2d-v2-script_box2d_fixture_v2.cpp_doc.json"),
  entry("b2d.joint", "doc/scripts-box2d-v2-script_box2d_joint_v2.cpp_doc.json", undefined, [
    "doc/scripts-box2d-v3-script_box2d_joint_v3.cpp_doc.json",
  ]),
  entry("b2d.shape", "doc/scripts-box2d-v2-script_box2d_shape_v2.cpp_doc.json", undefined, [
    "doc/scripts-box2d-v3-script_box2d_shape_v3.cpp_doc.json",
  ]),
  entry("b2d.world", "doc/scripts-box2d-v2-script_box2d_world_v2.cpp_doc.json", undefined, [
    "doc/scripts-box2d-v3-script_box2d_world_v3.cpp_doc.json",
  ]),
  entry("buffer", "doc/scripts-script_buffer.cpp_doc.json"),
  entry("bullet3d", "doc/scripts-bullet3d-script_bullet3d.cpp_doc.json"),
  entry(
    "bullet3d.collision_object",
    "doc/scripts-bullet3d-script_bullet3d_collision_object.cpp_doc.json",
  ),
  entry("bullet3d.constraint", "doc/scripts-bullet3d-script_bullet3d_constraint.cpp_doc.json"),
  entry("bullet3d.rigid_body", "doc/scripts-bullet3d-script_bullet3d_rigid_body.cpp_doc.json"),
  entry("bullet3d.shape", "doc/scripts-bullet3d-script_bullet3d_shape.cpp_doc.json"),
  entry("bullet3d.world", "doc/scripts-bullet3d-script_bullet3d_world.cpp_doc.json"),
  // Camera and component namespaces merge their DDF messages/properties into
  // the callable script API so release snapshots retain every declared symbol.
  entry("camera", "doc/gamesys-camera_ddf.proto_doc.json", undefined, [
    "doc/render-render_script_camera.cpp_doc.json",
  ]),
  entry("collectionfactory", "doc/scripts-script_collection_factory.cpp_doc.json"),
  entry("collectionproxy", "doc/scripts-script_collectionproxy.cpp_doc.json", undefined, [
    "doc/gamesys-collectionproxy_ddf.proto_doc.json",
  ]),
  entry("compute", "doc/scripts-script_compute.cpp_doc.json"),
  entry("crash", "doc/script_crash.cpp_doc.json"),
  entry("factory", "doc/scripts-script_factory.cpp_doc.json"),
  entry("font", "doc/scripts-script_font.cpp_doc.json"),
  entry("go", "doc/gameobject-gameobject_ddf.proto_doc.json", undefined, [
    "doc/gameobject_script.cpp_doc.json",
  ]),
  entry("graphics", "doc/src-script_graphics.cpp_doc.json"),
  entry("gui", "doc/gamesys-gui_ddf.proto_doc.json", undefined, ["doc/gui_script.cpp_doc.json"]),
  entry("html5", "doc/src-script_html5_js.cpp_doc.json"),
  entry("http", "doc/scripts-script_http.cpp_doc.json"),
  entry("image", "doc/scripts-script_image.cpp_doc.json"),
  entry("json", "doc/src-script_json.cpp_doc.json"),
  entry("label", "doc/gamesys-label_ddf.proto_doc.json", undefined, [
    "doc/scripts-script_label.cpp_doc.json",
  ]),
  entry("liveupdate", "doc/src-script_liveupdate.h_doc.json"),
  entry("material", "doc/scripts-script_material.cpp_doc.json"),
  entry("model", "doc/gamesys-model_ddf.proto_doc.json", undefined, [
    "doc/scripts-script_model.cpp_doc.json",
  ]),
  entry("msg", "doc/src-script_msg.cpp_doc.json"),
  entry("particlefx", "doc/scripts-script_particlefx.cpp_doc.json"),
  entry("physics", "doc/gamesys-physics_ddf.proto_doc.json", undefined, [
    "doc/scripts-script_physics.cpp_doc.json",
  ]),
  entry("profiler", "doc/profiler.cpp_doc.json"),
  entry("recorder", "doc/record_script_extension.cpp_doc.json"),
  entry("render", "doc/render-render_ddf.proto_doc.json", undefined, [
    "doc/render-render_script.cpp_doc.json",
  ]),
  entry("resource", "doc/scripts-script_resource.cpp_doc.json"),
  entry("socket", "doc/luasocket-luasocket.doc_h_doc.json"),
  entry("sound", "doc/scripts-script_sound.cpp_doc.json"),
  entry("sprite", "doc/gamesys-sprite_ddf.proto_doc.json", undefined, [
    "doc/scripts-script_sprite.cpp_doc.json",
  ]),
  // The sys surface spans core, gamesys, engine, and DDF documents in 1.13.0.
  entry("sys", "doc/script-script_engine.cpp_doc.json", undefined, [
    "doc/script-sys_ddf.proto_doc.json",
    "doc/scripts-script_sys_gamesys.cpp_doc.json",
    "doc/src-script_sys.cpp_doc.json",
  ]),
  entry("tilemap", "doc/scripts-script_tilemap.cpp_doc.json"),
  entry("timer", "doc/src-script_timer.cpp_doc.json"),
  entry("types", "doc/src-script_types.cpp_doc.json"),
  entry("vmath", "doc/src-script_vmath.cpp_doc.json"),
  entry("window", "doc/scripts-script_window.cpp_doc.json"),
  entry("zlib", "doc/src-script_zlib.cpp_doc.json"),
];

// Checklist namespaces with no machine-readable doc anywhere in core
// ref-doc.zip. Currently empty: extension namespaces are not engine surfaces;
// they are typed through `resolve` from each extension's own `.script_api`.
export const UNMAPPED: ReadonlyMap<string, string> = new Map();

// A Lua script namespace is a lowercase, dot-separated identifier (`sys`,
// `b2d.body`, `bullet3d.rigid_body`). The native C/C++ SDK docs (`dmGraphics`, …), the C# bindings
// (`cs-*`), and the struct-only docs (empty `info.namespace`) fail this shape,
// so the upstream-coverage guard skips them structurally rather than listing
// each by hand — that keeps the guard self-maintaining as the SDK grows.
const LUA_NAMESPACE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;

// Lowercase-identifier namespaces that pass LUA_NAMESPACE but are intentionally
// not wired through SYNC_MANIFEST, each with a sourced reason (mirrors the
// `EMPTY_BY_UPSTREAM` allowlist shape). The upstream-coverage guard treats these
// as covered. Adding a namespace here is a deliberate, reviewed act.
export const IGNORED_UPSTREAM: ReadonlyMap<string, string> = new Map([
  ["engine", "CLI/engine env doc, not a runtime Lua namespace"],
  [
    "builtins",
    "global Defold builtins (hash/pprint/…) typed as ambient globals, not a `builtins.*` namespace",
  ],
]);

// Pure-Lua / LuaJIT surfaces Defold documents (https://defold.com/ref/stable/base-lua/,
// `bit-lua`) whose TypeScript types are owned by the `lua-types` dependency the
// `lua-stdlib-globals` goal adopted — `lua-types/special/jit-only.d.ts` declares
// `declare namespace bit { ... }` and `lua-types/core/global.d.ts` carries the
// base globals. Re-emitting them as generated Defold namespaces would collide
// (`declare namespace bit` duplicates; base globals are top-level globals, not
// a `base.*` namespace). LUA_STDLIB_MANIFEST vendors the same ref-doc JSON
// `SYNC_MANIFEST` carries, but the docs-site is the only consumer — `regen.ts`
// / `MODULE_MANIFEST` never read it, so no `generated/<ns>.d.ts` is produced.
export const LUA_STDLIB_MANIFEST: readonly SyncManifestEntry[] = [
  entry("base", "doc/lua_base.doc_h_doc.json"),
  entry("bit", "doc/src-script_bitop.cpp_doc.json"),
  // Core Lua stdlib docs. The 1.13.0 release names these `doc/lua_<ns>.doc_h_doc.json`
  // (confirmed against the pinned ref-doc.zip, not derived — the naming drifted from
  // the 1.9.8 `doc/<ns>_doc.json` form). Typed by the lua-types dependency, so docs-only.
  entry("math", "doc/lua_math.doc_h_doc.json"),
  entry("os", "doc/lua_os.doc_h_doc.json"),
  entry("string", "doc/lua_string.doc_h_doc.json"),
  entry("table", "doc/lua_table.doc_h_doc.json"),
  entry("coroutine", "doc/lua_coroutine.doc_h_doc.json"),
  // Sandboxed-runtime stdlib surfaces. Defold sandboxes the Lua VM, but the pinned
  // 1.13.0 ref-doc.zip documents all three with real function elements; types stay
  // owned by lua-types (core/{debug,io}.d.ts + core/modules.d.ts for `package`).
  entry("debug", "doc/lua_debug.doc_h_doc.json"),
  entry("io", "doc/lua_io.doc_h_doc.json"),
  entry("package", "doc/lua_package.doc_h_doc.json"),
];

// The editor-scripting API. It runs in the Defold *editor's* Lua VM, not the
// game runtime, so it is deliberately not a `MODULE_MANIFEST` citizen: that
// manifest drives every runtime kind's universal import set, the per-version
// targets, `api-availability.json` / `api-signatures.json` and the docs-site API
// pages, none of which describe the editor. It still syncs and emits through the
// same machinery (`EDITOR_MODULE_MANIFEST` in regen.ts writes
// `generated/editor.d.ts`), reached only through the `editor-script` kind index.
export const EDITOR_MANIFEST: readonly SyncManifestEntry[] = [
  entry("editor", "doc/editor.apidoc_doc.json"),
];

// The non-`editor.*` namespaces the same editor apidoc carries. Each is split
// out of that one document into its own fixture; the `editor` entry above keeps
// vendoring the document whole, so `editor_doc.json` is unaffected.
//
// Deliberately absent from `COVERAGE_MANIFEST`, `UPSTREAM_MAPPED_NAMESPACES`
// and `syncedDocs`: these exist only in the editor VM, so marking them mapped
// would tell the upstream-coverage guard the *runtime* covers `zip`, `pprint`
// and `tilemap.tiles` and silently suppress a future real miss. Fixture paths
// are explicit because the default would collide with the unrelated runtime
// `http_doc.json` / `json_doc.json` / `zlib_doc.json`.
export const EDITOR_VM_MANIFEST: readonly SyncManifestEntry[] = [
  editorVm("http"),
  editorVm("image"),
  editorVm("json"),
  editorVm("localization"),
  editorVm("zip"),
  editorVm("zlib"),
  editorVm("pprint"),
  editorVm("tilemap.tiles"),
];

function editorVm(namespace: string): SyncManifestEntry {
  return {
    namespace,
    zipEntry: "doc/editor.apidoc_doc.json",
    fixture: `fixtures/defold-${DEFOLD_VERSION}/editor_${namespace.replace(/\./g, "_")}_doc.json`,
    split: true,
  };
}

function entry(
  namespace: string,
  zipEntry: string,
  fixture: string = `fixtures/defold-1.14.1/${namespace.replace(/\./g, "_")}_doc.json`,
  mergeEntries?: readonly string[],
): SyncManifestEntry {
  return { namespace, zipEntry, fixture, ...(mergeEntries ? { mergeEntries } : {}) };
}

// Every vendored fixture set the coverage report audits, and the namespaces it
// counts as reached from upstream. Composed once here so the `--check` run and
// the guard over it cannot disagree about which sets are in scope.
export const COVERAGE_MANIFEST: readonly { readonly namespace: string }[] = [
  ...SYNC_MANIFEST,
  ...EDITOR_MANIFEST,
];

export const UPSTREAM_MAPPED_NAMESPACES: ReadonlySet<string> = new Set(
  [...SYNC_MANIFEST, ...LUA_STDLIB_MANIFEST, ...EDITOR_MANIFEST].map((e) => e.namespace),
);

// Convert a raw single-table `.script_api` YAML doc to the core ref-doc JSON
// string the `script-api` library lane reads. The result is byte-compared by the
// same drift semantics core fixtures use.
export function scriptApiToFixtureJson(text: string): string {
  return JSON.stringify(parseScriptApi(text));
}

// Convert every top-level table of a raw `.script_api` YAML doc to its own core
// ref-doc JSON string, the form the extension survey pages and `resolve` read.
// The JSON round trip drops `undefined` fields as `scriptApiToFixtureJson` does.
export function scriptApiTablesToFixtureJson(text: string): string[] {
  return parseScriptApiTables(text).map((doc) => JSON.stringify(doc));
}

// The types-api-coverage `What` checklist in vision.md lists every namespace as
// a backtick-quoted token on the "Concrete breadth checklist" line. Reading it
// here keeps SYNC_MANIFEST + UNMAPPED honest against the source of truth: the
// coverage test fails if the checklist gains a namespace neither maps.
export function parseChecklistNamespaces(visionMarkdown: string): string[] {
  const start = visionMarkdown.indexOf("Concrete breadth checklist");
  if (start === -1) return [];
  const lineEnd = visionMarkdown.indexOf("\n", start);
  const line = visionMarkdown.slice(start, lineEnd === -1 ? undefined : lineEnd);
  const afterParen = line.slice(line.indexOf("):") + 2);
  const shipped = afterParen.indexOf("Currently shipped");
  const segment = shipped === -1 ? afterParen : afterParen.slice(0, shipped);
  const namespaces: string[] = [];
  const seen = new Set<string>();
  for (const match of segment.matchAll(/`([^`]+)`/g)) {
    const token = match[1] as string;
    if (!/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)*$/.test(token) || seen.has(token)) continue;
    seen.add(token);
    namespaces.push(token);
  }
  return namespaces;
}

export interface ZipAccessor {
  has(entry: string): boolean;
  read(entry: string): string;
  // Surfaces the same entry set `has` is built from, so the extension-archive
  // resolver can hand the list to the pure `locateScriptApis` / `classifyExtension`.
  entries(): string[];
}

// What `readZip` returns beyond the ref-doc seam, for the extension-archive
// resolver, which pins a dependency by what this exposes.
export interface ZipArchive extends ZipAccessor {
  // An entry's bytes as stored, for a file that is not UTF-8 text or whose
  // exact content is hashed.
  bytes(entry: string): Uint8Array;
  // The archive comment, `""` when there is none. A GitHub archive carries the
  // commit it was packed from here, as `git archive` writes it.
  comment(): string;
}

const ZIP_LOCAL_HEADER_SIGNATURE = 0x04034b50;
const ZIP_CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const ZIP_END_RECORD_SIGNATURE = 0x06054b50;
const ZIP_END_RECORD_SIZE = 22;
const ZIP_MAX_COMMENT_SIZE = 0xffff;
const ZIP_METHOD_STORED = 0;
const ZIP_METHOD_DEFLATE = 8;
const ZIP64_MARKER = 0xffffffff;

interface ZipDirectoryEntry {
  readonly method: number;
  readonly compressedSize: number;
  readonly localHeaderOffset: number;
}

// The directory an end record names must run exactly up to that record.
function readCentralDirectory(
  bytes: Buffer,
  endRecord: number,
  path: string,
): Map<string, ZipDirectoryEntry> | Error {
  const count = bytes.readUInt16LE(endRecord + 10);
  const directorySize = bytes.readUInt32LE(endRecord + 12);
  const directoryOffset = bytes.readUInt32LE(endRecord + 16);
  if (count === 0xffff || directoryOffset === ZIP64_MARKER) {
    return new Error(`${path}: zip64 archives are not supported`);
  }
  const disagrees = new Error(
    `${path}: central directory disagrees with its end-of-central-directory record`,
  );
  if (directoryOffset + directorySize !== endRecord) {
    return disagrees;
  }
  const entries = new Map<string, ZipDirectoryEntry>();
  let cursor = directoryOffset;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > endRecord) {
      return disagrees;
    }
    if (bytes.readUInt32LE(cursor) !== ZIP_CENTRAL_HEADER_SIGNATURE) {
      return new Error(`${path}: central directory entry ${index} has no header signature`);
    }
    const method = bytes.readUInt16LE(cursor + 10);
    const compressedSize = bytes.readUInt32LE(cursor + 20);
    const uncompressedSize = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const extraLength = bytes.readUInt16LE(cursor + 30);
    const commentLength = bytes.readUInt16LE(cursor + 32);
    const localHeaderOffset = bytes.readUInt32LE(cursor + 42);
    if (
      compressedSize === ZIP64_MARKER ||
      uncompressedSize === ZIP64_MARKER ||
      localHeaderOffset === ZIP64_MARKER
    ) {
      return new Error(`${path}: zip64 archives are not supported`);
    }
    const next = cursor + 46 + nameLength + extraLength + commentLength;
    if (next > endRecord) {
      return disagrees;
    }
    const name = bytes.toString("utf8", cursor + 46, cursor + 46 + nameLength);
    entries.set(name, { method, compressedSize, localHeaderOffset });
    cursor = next;
  }
  if (cursor !== endRecord) {
    return disagrees;
  }
  return entries;
}

// Walks the central directory, which is the archive's own index: every entry
// an archiver listed, directory entries included, in archive order. Found from
// the end record, which sits in the last 22 bytes unless a comment follows it.
// A comment may itself contain an end record, so a candidate counts only when
// its own comment length reaches exactly to the end of the archive and it
// describes a central directory ending at it. When no candidate does, the
// nearest one's own defect is reported. The comment is everything after the
// record that counted.
function readZipDirectory(
  bytes: Buffer,
  path: string,
): { entries: Map<string, ZipDirectoryEntry>; comment: string } {
  const earliest = Math.max(0, bytes.length - ZIP_END_RECORD_SIZE - ZIP_MAX_COMMENT_SIZE);
  let nearestDefect: Error | undefined;
  for (let at = bytes.length - ZIP_END_RECORD_SIZE; at >= earliest; at--) {
    if (
      bytes.readUInt32LE(at) === ZIP_END_RECORD_SIGNATURE &&
      at + ZIP_END_RECORD_SIZE + bytes.readUInt16LE(at + 20) === bytes.length
    ) {
      const directory = readCentralDirectory(bytes, at, path);
      if (!(directory instanceof Error)) {
        return {
          entries: directory,
          comment: bytes.toString("utf8", at + ZIP_END_RECORD_SIZE, bytes.length),
        };
      }
      nearestDefect ??= directory;
    }
  }
  if (nearestDefect !== undefined) {
    throw nearestDefect;
  }
  throw new Error(`${path}: no end-of-central-directory record, not a zip archive`);
}

// Parses the archive itself rather than shelling out to `unzip`, which a stock
// Windows machine does not have: the CLI opens extension archives through this
// under Node and Bun on every OS.
export function readZip(path: string): ZipArchive {
  const bytes = readFileSync(path);
  const { entries, comment } = readZipDirectory(bytes, path);
  const entryBytes = (name: string): Buffer => {
    const entry = entries.get(name);
    if (entry === undefined) {
      throw new Error(`no entry ${name} in ${path}`);
    }
    const { localHeaderOffset, compressedSize, method } = entry;
    if (bytes.readUInt32LE(localHeaderOffset) !== ZIP_LOCAL_HEADER_SIGNATURE) {
      throw new Error(`${path}: local header of ${name} has no signature`);
    }
    const nameLength = bytes.readUInt16LE(localHeaderOffset + 26);
    const extraLength = bytes.readUInt16LE(localHeaderOffset + 28);
    const start = localHeaderOffset + 30 + nameLength + extraLength;
    const data = bytes.subarray(start, start + compressedSize);
    if (method === ZIP_METHOD_STORED) {
      return data;
    }
    if (method === ZIP_METHOD_DEFLATE) {
      return inflateRawSync(data);
    }
    throw new Error(`${path}: entry ${name} uses unsupported compression method ${method}`);
  };
  return {
    has: (name) => entries.has(name),
    entries: () => [...entries.keys()],
    read: (name) => entryBytes(name).toString("utf8"),
    bytes: (name) => new Uint8Array(entryBytes(name)),
    comment: () => comment,
  };
}

export async function downloadZip(version = DEFOLD_VERSION): Promise<ZipAccessor> {
  const url = refDocUrl(version);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`download failed: ${url} -> ${res.status} ${res.statusText}`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const dir = mkdtempSync(join(tmpdir(), "defold-ref-doc-"));
  const zipPath = join(dir, "ref-doc.zip");
  writeFileSync(zipPath, bytes);
  return readZip(zipPath);
}

export interface ExtractedFixture {
  namespace: string;
  fixture: string;
  contents: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Concatenate the `elements` of every doc into the first doc, deduping exact
// API signatures with first occurrence winning, and keep the first doc's
// `info`. Function signatures include parameters and returns because the same
// namespace can expose backend-specific overloads under one function name.
export function mergeApiDocs(docs: readonly unknown[]): unknown {
  const first = docs[0];
  const seen = new Set<string>();
  const elements: unknown[] = [];
  for (const doc of docs) {
    if (!isRecord(doc) || !Array.isArray(doc.elements)) continue;
    const info = isRecord(doc.info) ? doc.info : null;
    const namespace = info && typeof info.namespace === "string" ? info.namespace : "";
    for (const element of doc.elements) {
      const key = apiElementIdentity(namespace, element);
      if (key !== null) {
        if (seen.has(key)) continue;
        seen.add(key);
      }
      elements.push(element);
    }
  }
  return isRecord(first) ? { ...first, elements } : { elements };
}

export function apiElementIdentity(namespace: string, element: unknown): string | null {
  if (!isRecord(element) || typeof element.name !== "string" || typeof element.type !== "string") {
    return null;
  }
  const base = `${namespace}\0${element.type}\0${element.name}`;
  if (element.type !== "FUNCTION") return base;
  return `${base}\0${normalizedArguments(element.parameters)}\0${normalizedArguments(element.returnvalues)}`;
}

function normalizedArguments(value: unknown): string {
  if (!Array.isArray(value)) return "[]";
  return JSON.stringify(
    value.map((argument) => {
      if (!isRecord(argument)) return argument;
      const types = Array.isArray(argument.types)
        ? argument.types.filter((type): type is string => typeof type === "string").sort()
        : [];
      return {
        types,
        ...(argument.is_optional === undefined ? {} : { is_optional: argument.is_optional }),
      };
    }),
  );
}

// Segment-wise ownership: `pprint` owns `pprint` and `pprint.x` but never
// `pprintx`, and `tilemap.tiles` never claims `tilemap.set_tile`.
function ownsElement(name: string, namespace: string): boolean {
  return name === namespace || name.startsWith(`${namespace}.`);
}

function splitNamespace(contents: string, namespace: string): string {
  const doc = JSON.parse(contents);
  const elements = (Array.isArray(doc.elements) ? doc.elements : []).filter(
    (element: unknown) =>
      isRecord(element) && typeof element.name === "string" && ownsElement(element.name, namespace),
  );
  return JSON.stringify({ ...doc, info: { ...doc.info, namespace }, elements });
}

export function extractFixtures(
  zip: ZipAccessor,
  manifest: readonly SyncManifestEntry[] = SYNC_MANIFEST,
): ExtractedFixture[] {
  return manifest.map((item) => {
    const sources = [item.zipEntry, ...(item.mergeEntries ?? [])];
    for (const source of sources) {
      if (!zip.has(source)) {
        throw new Error(`zip is missing entry ${source} for namespace ${item.namespace}`);
      }
    }
    const merged =
      item.mergeEntries === undefined
        ? zip.read(item.zipEntry)
        : JSON.stringify(mergeApiDocs(sources.map((source) => JSON.parse(zip.read(source)))));
    const contents = item.split ? splitNamespace(merged, item.namespace) : merged;
    return { namespace: item.namespace, fixture: item.fixture, contents };
  });
}

// Since 1.13.2 the ref-doc zip ships LuaLS annotation files beside the JSON:
// `doc/<namespace>.lua` for the game runtime and `doc/<namespace>.editor_script`
// for the editor VM. They are vendored verbatim, never parsed at sync time.
const ANNOTATION_ENTRY = /^doc\/([^/]+\.(?:lua|editor_script))$/;

export function extractAnnotationFixtures(zip: ZipAccessor): ExtractedFixture[] {
  const out: ExtractedFixture[] = [];
  for (const zipEntry of [...zip.entries()].sort()) {
    const file = ANNOTATION_ENTRY.exec(zipEntry)?.[1];
    if (file === undefined) continue;
    out.push({ namespace: file, fixture: `annotations/${file}`, contents: zip.read(zipEntry) });
  }
  return out;
}

export type FixtureSyncStatus = "clean" | "drift" | "created";

export interface FixtureSyncResult {
  namespace: string;
  fixture: string;
  status: FixtureSyncStatus;
}

export interface SyncOptions {
  fixturesRoot?: string;
  check?: boolean;
  manifest?: readonly SyncManifestEntry[];
  format?: (raw: string) => string;
}

const PACKAGE_ROOT = resolve(import.meta.dirname, "..");

function canonicalJson(raw: string): string {
  return JSON.stringify(JSON.parse(raw));
}

function biomeFormatJson(raw: string): string {
  const out = Bun.spawnSync(["bunx", "biome", "format", "--stdin-file-path=fixture.json"], {
    stdin: Buffer.from(raw),
  });
  if (out.exitCode !== 0) {
    throw new Error(`biome format failed: ${out.stderr.toString()}`);
  }
  return out.stdout.toString();
}

export function syncFixtures(zip: ZipAccessor, options: SyncOptions = {}): FixtureSyncResult[] {
  const manifest = options.manifest ?? SYNC_MANIFEST;
  return syncExtractedFixtures(extractFixtures(zip, manifest), options);
}

// Compare/write a set of already-extracted fixtures against disk. Shared by
// the core (zip) and extension (`.script_api`) sync paths so both honor the
// identical created/clean/drift + format-on-write semantics. A non-JSON fixture
// (a vendored annotation file) compares and writes byte-for-byte.
export function syncExtractedFixtures(
  items: readonly ExtractedFixture[],
  options: Omit<SyncOptions, "manifest"> = {},
): FixtureSyncResult[] {
  const root = options.fixturesRoot ?? PACKAGE_ROOT;
  const check = options.check ?? false;
  const format = options.format ?? biomeFormatJson;
  const results: FixtureSyncResult[] = [];
  for (const item of items) {
    const path = resolve(root, item.fixture);
    const json = item.fixture.endsWith(".json");
    const existing = readFixtureOrNull(path);
    const status: FixtureSyncStatus =
      existing === null
        ? "created"
        : (
              json
                ? canonicalJson(existing) === canonicalJson(item.contents)
                : existing === item.contents
            )
          ? "clean"
          : "drift";
    if (!check && status !== "clean") {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, json ? format(item.contents) : item.contents);
    }
    results.push({ namespace: item.namespace, fixture: item.fixture, status });
  }
  return results;
}

function readFixtureOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

export interface SyncedDoc {
  namespace: string;
  doc: unknown;
}

export interface UpstreamNamespace {
  namespace: string;
  functionCount: number;
  zipEntry: string;
}

export interface UnmappedUpstreamNamespace {
  namespace: string;
  zipEntry: string;
}

export interface CoverageReport {
  wired: string[];
  fixtureOnly: string[];
  missingMapping: string[];
  unknownTypeTokens: { namespace: string; tokens: string[] }[];
  // Function-bearing Lua namespaces present in the zip but neither mapped nor
  // allowlisted — the next `font`-style miss. The `--check` path fails when this
  // is non-empty.
  unmappedUpstream: UnmappedUpstreamNamespace[];
}

export interface CoverageInput {
  manifest: readonly { namespace: string }[];
  moduleManifest: readonly { namespace: string }[];
  unmapped: ReadonlyMap<string, string>;
  syncedDocs: readonly SyncedDoc[];
  // Every function-bearing namespace the zip itself exposes (from
  // collectUpstreamNamespaces). Absent in pure-fixture callers that don't audit
  // upstream coverage, in which case unmappedUpstream is empty.
  upstream?: readonly UpstreamNamespace[];
  upstreamMapped?: ReadonlySet<string>;
  ignoredUpstream?: ReadonlyMap<string, string>;
}

// The Lua docs of a zip, grouped by the namespace each one declares. Entry names
// belong to one release (`label` is one entry in 1.9.8 and two in 1.14.0), so
// the declared namespace picks the docs. Entries are read in sorted order
// because `mergeApiDocs` keeps the first doc's `info` and the docs' element
// order; only `.json` entries are read because each read of a real zip is one
// `unzip -p` process.
export function groupDocsByNamespace(
  zip: ZipAccessor,
): Map<string, { entry: string; doc: Record<string, unknown> }[]> {
  const grouped = new Map<string, { entry: string; doc: Record<string, unknown> }[]>();
  for (const entry of [...zip.entries()].sort()) {
    if (!entry.endsWith(".json")) continue;
    const raw = zip.read(entry);
    let doc: unknown;
    try {
      doc = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!isRecord(doc)) continue;
    const namespace = isRecord(doc.info) ? doc.info.namespace : undefined;
    if (typeof namespace !== "string" || !LUA_NAMESPACE.test(namespace)) continue;
    const group = grouped.get(namespace) ?? [];
    group.push({ entry, doc });
    grouped.set(namespace, group);
  }
  return grouped;
}

// Enumerate every `doc/*.json` zip entry, reading its `info.namespace` and the
// count of FUNCTION elements. Only function-bearing docs are returned, so
// message-only / struct-only docs never reach the coverage guard.
export function collectUpstreamNamespaces(zip: ZipAccessor): UpstreamNamespace[] {
  const out: UpstreamNamespace[] = [];
  for (const zipEntry of zip.entries()) {
    if (!/^doc\/.*\.json$/.test(zipEntry)) continue;
    let doc: unknown;
    try {
      doc = JSON.parse(zip.read(zipEntry));
    } catch {
      continue;
    }
    if (!isRecord(doc)) continue;
    const info = doc.info;
    const namespace = isRecord(info) && typeof info.namespace === "string" ? info.namespace : "";
    const elements = Array.isArray(doc.elements) ? doc.elements : [];
    let functionCount = 0;
    for (const element of elements) {
      if (isRecord(element) && element.type === "FUNCTION") functionCount += 1;
    }
    if (functionCount > 0) out.push({ namespace, functionCount, zipEntry });
  }
  return out;
}

export function buildCoverageReport(input: CoverageInput): CoverageReport {
  const wiredSet = new Set(input.moduleManifest.map((e) => e.namespace));
  const wired: string[] = [];
  const fixtureOnly: string[] = [];
  for (const item of input.manifest) {
    (wiredSet.has(item.namespace) ? wired : fixtureOnly).push(item.namespace);
  }
  const missingMapping = [...input.unmapped.keys()];

  const unknownTypeTokens: { namespace: string; tokens: string[] }[] = [];
  for (const synced of input.syncedDocs) {
    const module = parseDefoldApiDoc(synced.doc);
    const tokens = collectUnknownTokens(module);
    if (tokens.length > 0) {
      unknownTypeTokens.push({ namespace: synced.namespace, tokens });
    }
  }

  const mapped = input.upstreamMapped ?? new Set<string>();
  const ignored = input.ignoredUpstream ?? new Map<string, string>();
  const flagged = new Map<string, string>();
  for (const item of input.upstream ?? []) {
    if (
      !LUA_NAMESPACE.test(item.namespace) ||
      mapped.has(item.namespace) ||
      ignored.has(item.namespace) ||
      flagged.has(item.namespace)
    ) {
      continue;
    }
    flagged.set(item.namespace, item.zipEntry);
  }
  const unmappedUpstream = [...flagged]
    .map(([namespace, zipEntry]) => ({ namespace, zipEntry }))
    .sort((a, b) => a.namespace.localeCompare(b.namespace));

  return { wired, fixtureOnly, missingMapping, unknownTypeTokens, unmappedUpstream };
}

function collectUnknownTokens(module: ApiModule): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const consider = (types: readonly string[]) => {
    for (const token of types) {
      if (Object.hasOwn(DEFOLD_TYPE_MAP, token) || seen.has(token)) continue;
      seen.add(token);
      out.push(token);
    }
  };
  for (const fn of module.functions) {
    for (const param of fn.parameters) consider(param.types);
    for (const ret of fn.returnValues) consider(ret.types);
  }
  for (const variable of module.variables) consider(variable.types);
  return out;
}

function printReport(results: FixtureSyncResult[], report: CoverageReport, check: boolean): void {
  const verb = check ? "checked" : "synced";
  console.log(`${verb} ${results.length} mapped fixture(s) from Defold ${DEFOLD_VERSION}`);
  for (const status of ["created", "drift", "clean"] as const) {
    const names = results.filter((r) => r.status === status).map((r) => r.namespace);
    if (names.length > 0) console.log(`  ${status}: ${names.join(", ")}`);
  }

  console.log("\ncoverage");
  console.log(`  wired (${report.wired.length}): ${report.wired.join(", ")}`);
  console.log(`  fixture-only (${report.fixtureOnly.length}): ${report.fixtureOnly.join(", ")}`);
  console.log(
    `  missing-mapping (${report.missingMapping.length}): ${report.missingMapping.join(", ")}`,
  );

  if (report.unknownTypeTokens.length > 0) {
    console.log("\nunknown type tokens (would emit `unknown`)");
    for (const { namespace, tokens } of report.unknownTypeTokens) {
      console.log(`  ${namespace}: ${tokens.join(", ")}`);
    }
  }

  if (report.unmappedUpstream.length > 0) {
    console.log(
      "\nunmapped upstream namespaces (function-bearing, neither mapped nor allowlisted)",
    );
    for (const { namespace, zipEntry } of report.unmappedUpstream) {
      console.log(`  ${namespace}: ${zipEntry}`);
    }
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const zipPath = args.find((a) => !a.startsWith("--"));
  const zip = zipPath ? readZip(zipPath) : await downloadZip();

  const coreFixtures = extractFixtures(zip);
  const luaStdlibFixtures = extractFixtures(zip, LUA_STDLIB_MANIFEST);
  const editorFixtures = extractFixtures(zip, EDITOR_MANIFEST);
  const editorVmFixtures = extractFixtures(zip, EDITOR_VM_MANIFEST);
  const annotationFixtures = extractAnnotationFixtures(zip);
  const results = [
    ...syncExtractedFixtures(coreFixtures, { check }),
    ...syncExtractedFixtures(luaStdlibFixtures, { check }),
    ...syncExtractedFixtures(editorFixtures, { check }),
    ...syncExtractedFixtures(editorVmFixtures, { check }),
    ...syncExtractedFixtures(annotationFixtures, {
      check,
      fixturesRoot: resolve(PACKAGE_ROOT, `fixtures/defold-${DEFOLD_VERSION}`),
    }),
  ];
  const syncedDocs = coreFixtures.map((f) => ({
    namespace: f.namespace,
    doc: JSON.parse(f.contents),
  }));
  const report = buildCoverageReport({
    manifest: COVERAGE_MANIFEST,
    moduleManifest: MODULE_MANIFEST,
    unmapped: UNMAPPED,
    syncedDocs,
    upstream: collectUpstreamNamespaces(zip),
    upstreamMapped: UPSTREAM_MAPPED_NAMESPACES,
    ignoredUpstream: IGNORED_UPSTREAM,
  });
  printReport(results, report, check);

  if (check && (results.some((r) => r.status === "drift") || report.unmappedUpstream.length > 0)) {
    process.exitCode = 1;
  }
}
