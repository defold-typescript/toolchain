import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as ts from "typescript";
import { resolveTypesPackageRoot } from "./api-registry";
import {
  type EmittedExtension,
  emitExtensionDeclarationFromDoc,
  emitExtensionDeclarations,
} from "./extension-emit";

async function emitOne(
  scriptApiYaml: string,
  source = "test.script_api",
): Promise<EmittedExtension> {
  const emitted = await emitExtensionDeclarations(scriptApiYaml, source);
  expect(emitted).toHaveLength(1);
  return emitted[0] as EmittedExtension;
}

async function parseScriptApiDoc(scriptApiYaml: string): Promise<{ info: { namespace: string } }> {
  const root = resolveTypesPackageRoot();
  if (root === null) throw new Error("@defold-typescript/types must resolve in the monorepo");
  const { scriptApiToFixtureJson } = (await import(join(root, "scripts", "sync-api-docs.ts"))) as {
    scriptApiToFixtureJson: (text: string) => string;
  };
  return JSON.parse(scriptApiToFixtureJson(scriptApiYaml));
}

const PRIMARY = `
- name: myext
  type: table
  desc: A sample native extension.
  members:
  - name: do_thing
    type: function
    desc: Does a thing.
    parameters:
      - name: self
        type: object
        desc: the script self
      - name: count
        type: number
        desc: how many times
    returns:
      - name: ok
        type: boolean
        desc: whether it worked
  - name: MAX
    type: number
    desc: a module constant
`;

const SECOND = `
- name: other
  type: table
  desc: A different extension.
  members:
  - name: ping
    type: function
    desc: Ping the service.
    parameters:
      - name: self
        type: object
        desc: the script self
`;

const DOTTED = `
- name: rive.cmd
  type: table
  desc: Rive commands.
  members:
  - name: run
    type: function
    desc: Runs a command.
`;

const ENGINE_EXTENDING = `
- name: gui
  type: table
  desc: Spine gui nodes.
  members:
  - name: new_spine_node
    type: function
    desc: Creates a spine node.
    parameters:
      - name: pos
        type: vector3
        desc: the node position
`;

const CONSTANTS_ONLY = `
- name: consts
  type: table
  desc: Constants only.
  members:
  - name: ALPHA
    type: number
    desc: the alpha constant
  - name: BETA
    type: string
    desc: the beta constant
`;

const HANDLES = `
- name: handles
  type: table
  desc: An extension exposing engine handle types.
  members:
  - name: get_node
    type: function
    desc: Returns a gui node handle.
    parameters:
      - name: self
        type: object
        desc: the script self
    returns:
      - name: n
        type: node
        desc: a gui node
  - name: fill
    type: function
    desc: Fills a buffer handle.
    parameters:
      - name: self
        type: object
        desc: the script self
      - name: buf
        type: buffer
        desc: the buffer to fill
  - name: get_texture
    type: function
    desc: Returns a texture handle.
    parameters:
      - name: self
        type: object
        desc: the script self
    returns:
      - name: t
        type: texture
        desc: a texture
  - name: get_custom
    type: function
    desc: Returns a non-engine token.
    parameters:
      - name: self
        type: object
        desc: the script self
    returns:
      - name: c
        type: somecustomhandle
        desc: a token no brand maps
`;

describe("extension handle-type brands", () => {
  test('a function returning type: node emits Opaque<"node">', async () => {
    const { contents } = await emitOne(HANDLES);
    expect(contents).toContain(': Opaque<"node">');
  });

  test('a function parameter of type: buffer emits Opaque<"buffer">', async () => {
    const { contents } = await emitOne(HANDLES);
    expect(contents).toContain('Opaque<"buffer">');
  });

  test("a type: texture token emits a third distinct brand from the shared map", async () => {
    const { contents } = await emitOne(HANDLES);
    expect(contents).toContain('Opaque<"texture">');
  });

  test("the module reads the Opaque brand ambient and imports nothing", async () => {
    const { contents } = await emitOne(HANDLES);
    expect(contents).toContain("Opaque<");
    expect(contents).not.toContain("import type");
  });

  test("a genuinely non-engine token degrades to unknown, not a fabricated brand", async () => {
    const { contents } = await emitOne(HANDLES);
    expect(contents).toContain("function get_custom(): unknown;");
    expect(contents).not.toContain("somecustomhandle");
    expect(contents).not.toContain('Opaque<"somecustomhandle">');
  });
});

describe("emitExtensionDeclarations", () => {
  test("reads the namespace from the doc and emits a @globalTable module with no ambient global", async () => {
    const result = await emitOne(PRIMARY);
    expect(result.namespace).toBe("myext");
    expect(result.contents).toMatchSnapshot();
    expect(result).not.toHaveProperty("deprecatedGlobal");
  });

  test("a dotted namespace emits the dotted module id", async () => {
    const result = await emitOne(DOTTED);
    expect(result.namespace).toBe("rive.cmd");
    expect(result.contents).toMatchSnapshot();
  });

  test("a namespace the engine declares emits its ambient form alone", async () => {
    const result = await emitOne(ENGINE_EXTENDING);
    expect(result.namespace).toBe("gui");
    expect(result.contents).toMatchSnapshot();
    expect(result).not.toHaveProperty("deprecatedGlobal");
  });

  test("drops the implicit self parameter from the emitted signature", async () => {
    const { contents } = await emitOne(PRIMARY);
    expect(contents).toContain("function do_thing(count: number): boolean;");
    expect(contents).not.toContain("self");
  });

  test("derives the namespace from the doc, never a caller argument", async () => {
    const result = await emitOne(SECOND);
    expect(result.namespace).toBe("other");
    expect(result.contents).toContain('declare module "other" {');
  });

  test("emits the constants of a constants-only doc and no function", async () => {
    const result = await emitOne(CONSTANTS_ONLY);
    expect(result.namespace).toBe("consts");
    expect(result.contents).toContain('declare module "consts" {');
    expect(result.contents).toContain(
      'const ALPHA: number & { readonly __brand: "consts.ALPHA" };',
    );
    expect(result.contents).toContain('const BETA: string & { readonly __brand: "consts.BETA" };');
    expect(result.contents).not.toContain("function");
    expect(result.dropped).toEqual([]);
  });

  test("the YAML wrapper adds only the per-table scriptApiToFixtureJson parse over the doc core", async () => {
    const docs = [await parseScriptApiDoc(PRIMARY), await parseScriptApiDoc(DOTTED)];
    expect(await emitExtensionDeclarations(`${PRIMARY}${DOTTED}`, "two.script_api")).toEqual([
      await emitExtensionDeclarationFromDoc(docs[0] as { info: { namespace: string } }),
      await emitExtensionDeclarationFromDoc(docs[1] as { info: { namespace: string } }),
    ]);
  });

  test("a top-level entry that is not a table declares nothing", async () => {
    const loose = "\n- name: loose\n  type: function\n  desc: A bare function.\n";
    expect(await emitExtensionDeclarations(loose, "loose.script_api")).toEqual([]);
    expect(
      (await emitExtensionDeclarations(`${loose}${PRIMARY}`, "mixed.script_api")).map(
        ({ namespace }) => namespace,
      ),
    ).toEqual(["myext"]);
  });

  test("a table that cannot be lowered names resolve and the file", async () => {
    const nameless = "\n- name: ''\n  type: table\n  members: []\n";
    await expect(
      emitExtensionDeclarations(nameless, "https://x/a.zip#ext/api/a.script_api"),
    ).rejects.toThrow(
      "resolve: https://x/a.zip#ext/api/a.script_api: scriptApiToRefDoc: top-level table is missing a `name`",
    );
  });

  test("a root that is not a list names resolve and the file", async () => {
    const mapping = "name: twin\ntype: table\nmembers:\n  - name: greet\n    type: function\n";
    await expect(
      emitExtensionDeclarations(mapping, "https://x/a.zip#ext/api/a.script_api"),
    ).rejects.toThrow(
      "resolve: https://x/a.zip#ext/api/a.script_api: scriptApiTableDocs: expected a top-level YAML list",
    );
  });
});

const COMPLETE = `
- name: ads
  type: table
  desc: An extension with a constant, an optional parameter and a callback.
  members:
  - name: MSG_LOADED
    type: number
    desc: the loaded message
  - name: load
    type: function
    desc: Load an ad.
    parameters:
      - name: self
        type: object
        desc: the script self
      - name: callback
        type: function
        desc: called when the ad resolves
        parameters:
          - name: self
            type: object
            desc: the calling script
          - name: message_id
            type: number
            desc: the message id
          - name: message
            type: table
            desc: the message payload
            fields:
              - name: code
                type: number
                desc: the error code
              - name: error
                type: string
                desc: the error text
                optional: true
      - name: tag
        type: string
        desc: an optional tag
        optional: true
`;

describe("emitExtensionDeclarations complete surface", () => {
  test("emits the constant, the optional parameter and the typed callback, dropping nothing", async () => {
    const result = await emitOne(COMPLETE);
    expect(result.contents).toMatch(/const MSG_LOADED: /);
    expect(result.contents).toContain(
      "function load(callback: (self: unknown, message_id: number, message: { code: number; error?: string }) => void, tag?: string): void;",
    );
    expect(result.dropped).toEqual([]);
  });
});

const IMGUI_REPO = "github.com/defold/extension-imgui";
const IMGUI_2_14 = `${IMGUI_REPO}@2.14.0`;
const IMGUI_3_1 = `${IMGUI_REPO}@3.1.1`;

const DRAG_DROP_USAGE = `
imgui.begin_dragdrop_source();
imgui.begin_dragdrop_source(0);
imgui.begin_dragdrop_source(undefined);
imgui.accept_dragdrop_payload("type");
imgui.accept_dragdrop_payload("type", 0);
imgui.accept_dragdrop_payload("type", undefined);
`;

const TEXT_GETSIZE_USAGE = `
declare const maybe: number | undefined;
const measured: LuaMultiReturn<[number, number]> = imgui.text_getsize("text", 12);
const measuredWith: LuaMultiReturn<[number, number]> = imgui.text_getsize("text", 12, 1);
// @ts-expect-error
imgui.text_getsize("text", 12, undefined);
// @ts-expect-error
imgui.text_getsize("text", 12, maybe);
export { measured, measuredWith };
`;

const FAILING_CALLS_USAGE = `
const tabs: boolean = imgui.begin_tab_bar("tabs");
// @ts-expect-error
imgui.begin_tab_bar();
imgui.button("b");
imgui.button("b", 10, 20);
// @ts-expect-error
imgui.button("b", 10);
// @ts-expect-error
imgui.button("b", undefined, undefined);
const [changed, x] = imgui.input_int2("v", 1, 2);
const c: boolean = changed;
const xs: number | undefined = x;
// @ts-expect-error
const xn: number = x;
imgui.open_popup("id");
// @ts-expect-error
const popup: boolean = imgui.open_popup("id");
imgui.collapsing_header("h");
imgui.collapsing_header("h", undefined, 0);
// @ts-expect-error
imgui.collapsing_header("h", true, undefined);
export { tabs, c, xs, xn, popup };
`;

const REFUSED_CALLS_USAGE = `
imgui.pop_style_color();
imgui.pop_style_color(2);
imgui.pop_style_color(undefined);
imgui.pop_style_var();
imgui.set_next_window_pos(0, 0);
imgui.set_next_window_pos(0, 0, undefined, 0.5, 0.5);
imgui.set_next_window_size(100, 50);
imgui.set_next_window_collapsed(true);
imgui.set_style(undefined);
// @ts-expect-error
imgui.set_style();
const focused: boolean = imgui.is_window_focused();
const opened: boolean = imgui.begin_popup("id");
const modal: boolean = imgui.begin_popup_modal("id");
const context: boolean = imgui.begin_popup_context_item();
imgui.begin_popup_context_item("id");
// @ts-expect-error
imgui.begin_popup_context_item(undefined);
const [intChanged, edited] = imgui.input_int("v", 1);
const ic: boolean = intChanged;
const es: number | undefined = edited;
// @ts-expect-error
const en: number = edited;
// @ts-expect-error
imgui.input_int("v", 1, 1);
imgui.input_float("f", 1);
imgui.input_float("f", 1, 0.1, 1, 3);
// @ts-expect-error
imgui.input_float("f", 1, 0.1, 1, 3, 0);
imgui.input_double("d", 1);
// @ts-expect-error
imgui.input_double("d", 1, 0.1, 1, 3, 0);
export { focused, opened, modal, context, ic, es, en };
`;

const STYLE_VAR_USAGE = `
declare const padding: Vector3;
declare const plainStyleVar: number;
imgui.push_style_var(imgui.STYLEVAR_ALPHA, 0.5);
imgui.push_style_var(imgui.STYLEVAR_WINDOWPADDING, padding);
// @ts-expect-error
imgui.push_style_var(imgui.STYLEVAR_ALPHA, padding);
// @ts-expect-error
imgui.push_style_var(imgui.STYLEVAR_WINDOWPADDING, 4);
// @ts-expect-error
imgui.push_style_var(plainStyleVar, 0.5);
`;

const RETURN_NIL_USAGE = `
const [textChanged, text] = imgui.input_text("t", "x");
const textChangedFlag: boolean = textChanged;
const textOrNil: string | undefined = text;
// @ts-expect-error
const textOnly: string = text;
const [loadedId] = imgui.image_load("a.png");
const loadedOrNil: number | undefined = loadedId;
// @ts-expect-error
const loadedOnly: number = loadedId;
const [dataId] = imgui.image_load_data("a.png", "d", 1);
const dataOrNil: number | undefined = dataId;
// @ts-expect-error
const dataOnly: number = dataId;
export { textChangedFlag, textOrNil, textOnly, loadedOrNil, loadedOnly, dataOrNil, dataOnly };
`;

const MOUSE_POS_USAGE = `
const [mx, my]: LuaMultiReturn<[number, number]> = imgui.get_mouse_pos();
export { mx, my };
`;

function imguiUsage(source: string): string {
  const shared =
    DRAG_DROP_USAGE +
    TEXT_GETSIZE_USAGE +
    FAILING_CALLS_USAGE +
    REFUSED_CALLS_USAGE +
    STYLE_VAR_USAGE +
    RETURN_NIL_USAGE;
  const body = source === IMGUI_3_1 ? shared + MOUSE_POS_USAGE : shared;
  return `import * as imgui from "imgui";\n${body}`;
}

function usageDiagnostics(
  typesRoot: string,
  dir: string,
  declarationFiles: readonly string[],
  usage: string,
): string[] {
  const usagePath = join(dir, "usage.ts");
  writeFileSync(usagePath, usage);
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    target: ts.ScriptTarget.ESNext,
    lib: ["lib.esnext.d.ts"],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  };
  const program = ts.createProgram(
    [usagePath, join(typesRoot, "index.d.ts"), ...declarationFiles.map((file) => join(dir, file))],
    options,
    ts.createCompilerHost(options),
  );
  const sourceFile = program.getSourceFile(usagePath);
  return [
    ...program.getSyntacticDiagnostics(sourceFile),
    ...program.getSemanticDiagnostics(sourceFile),
  ].map((d) => `TS${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`);
}

describe("imgui corrections as resolve declares them", () => {
  const typesRoot = resolveTypesPackageRoot();
  if (typesRoot === null) throw new Error("@defold-typescript/types must resolve in the monorepo");
  const upstream = join(typesRoot, "fixtures", "upstream-extensions");
  const sources = JSON.parse(readFileSync(join(upstream, "sources.json"), "utf8")) as Record<
    string,
    { scriptApi: string }
  >;
  const refs = Object.keys(sources).filter((key) => key.startsWith(`${IMGUI_REPO}@`));

  test("vendors both imgui refs the usage below is written for", () => {
    expect(refs).toContain(IMGUI_2_14);
    expect(refs).toContain(IMGUI_3_1);
  });

  for (const source of refs) {
    test(`${source} type-checks the calls its C++ accepts and refuses the ones it raises on`, async () => {
      const entry = sources[source];
      if (entry === undefined) throw new Error(`no vendored source ${source}`);
      const { namespace, contents } = await emitOne(
        readFileSync(join(upstream, entry.scriptApi), "utf8"),
        source,
      );
      expect(namespace).toBe("imgui");
      const dir = mkdtempSync(join(tmpdir(), "imgui-emit-"));
      try {
        const coreTypes = join(typesRoot, "src", "core-types").replace(/\\/g, "/");
        writeFileSync(
          join(dir, "imgui.d.ts"),
          contents.replaceAll('"../src/core-types"', JSON.stringify(coreTypes)),
        );
        expect(usageDiagnostics(typesRoot, dir, ["imgui.d.ts"], imguiUsage(source))).toEqual([]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 60_000);
  }
});

const MPEG_1_1_1 = "github.com/defold/extension-videoplayer-mpeg@1.1.1";

const MPEG_STREAM_USAGE = `import * as mpeg from "mpeg";
const [handle, err] = mpeg.stream(undefined);
const id: number = handle;
const none: undefined = err;
mpeg.stream({});
mpeg.stream({ loop: true, audio: false });
// @ts-expect-error
mpeg.stream();
// @ts-expect-error
mpeg.stream(123);
export { id, none };
`;

const MPEG_OPEN_USAGE = `import * as mpeg from "mpeg";
declare const bytes: string;
declare const data: ReturnType<typeof buffer.create>;
const [handle, err] = mpeg.open(bytes, undefined);
mpeg.open(data, { loop: true, audio: false });
// @ts-expect-error
mpeg.open(bytes);
// @ts-expect-error
mpeg.open(bytes, 123);
// @ts-expect-error
mpeg.close(handle);
if (handle !== false) mpeg.close(handle);
const message: string | undefined = err;
// @ts-expect-error
const always: string = err;
// @ts-expect-error
const opened: undefined = err;
export { message, always, opened };
`;

describe("mpeg corrections as resolve declares them", () => {
  const typesRoot = resolveTypesPackageRoot();
  if (typesRoot === null) throw new Error("@defold-typescript/types must resolve in the monorepo");
  const upstream = join(typesRoot, "fixtures", "upstream-extensions");
  const sources = JSON.parse(readFileSync(join(upstream, "sources.json"), "utf8")) as Record<
    string,
    { scriptApi?: string }
  >;

  const mpegUsageDiagnostics = async (usage: string): Promise<string[]> => {
    const scriptApi = sources[MPEG_1_1_1]?.scriptApi;
    if (scriptApi === undefined) throw new Error(`no vendored .script_api for ${MPEG_1_1_1}`);
    const { namespace, contents } = await emitOne(
      readFileSync(join(upstream, scriptApi), "utf8"),
      MPEG_1_1_1,
    );
    expect(namespace).toBe("mpeg");
    const dir = mkdtempSync(join(tmpdir(), "mpeg-emit-"));
    try {
      const coreTypes = join(typesRoot, "src", "core-types").replace(/\\/g, "/");
      writeFileSync(
        join(dir, "mpeg.d.ts"),
        contents.replaceAll('"../src/core-types"', JSON.stringify(coreTypes)),
      );
      return usageDiagnostics(typesRoot, dir, ["mpeg.d.ts"], usage);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  test("mpeg.stream takes an options table or undefined and refuses a number or a call without it", async () => {
    expect(await mpegUsageDiagnostics(MPEG_STREAM_USAGE)).toEqual([]);
  }, 60_000);

  test("mpeg.open requires options, and returns false and a message when the data holds no MPEG stream", async () => {
    expect(await mpegUsageDiagnostics(MPEG_OPEN_USAGE)).toEqual([]);
  }, 60_000);
});

const RIVE_13_1_0 = "github.com/defold/extension-rive@13.1.0";

const RIVE_USAGE = `import * as rive from "rive";
import * as cmd from "rive.cmd";
rive.debug_set_blit_mode(true);
rive.set_artboard_listener(undefined);
rive.set_artboard_listener((_self, _event, _data) => {});
// @ts-expect-error
rive.set_artboard_listener();
// @ts-expect-error
rive.debug_set_blit_mode(1);
const instance: unknown = cmd.referenceListViewModelInstance(undefined, "items", 0);
// @ts-expect-error
cmd.referenceListViewModelInstance(undefined, "items", "0");
export { instance };
`;

describe("rive as resolve declares it", () => {
  const typesRoot = resolveTypesPackageRoot();
  if (typesRoot === null) throw new Error("@defold-typescript/types must resolve in the monorepo");
  const upstream = join(typesRoot, "fixtures", "upstream-extensions");
  const sources = JSON.parse(readFileSync(join(upstream, "sources.json"), "utf8")) as Record<
    string,
    { scriptApi?: string }
  >;

  test("declares rive and rive.cmd, with the corrected listener setters and blit mode", async () => {
    const scriptApi = sources[RIVE_13_1_0]?.scriptApi;
    if (scriptApi === undefined) throw new Error(`no vendored .script_api for ${RIVE_13_1_0}`);
    const emitted = await emitExtensionDeclarations(
      readFileSync(join(upstream, scriptApi), "utf8"),
      RIVE_13_1_0,
    );
    expect(emitted.map(({ namespace }) => namespace)).toEqual(["rive", "rive.cmd"]);
    const dir = mkdtempSync(join(tmpdir(), "rive-emit-"));
    try {
      const coreTypes = join(typesRoot, "src", "core-types").replace(/\\/g, "/");
      for (const { namespace, contents } of emitted) {
        writeFileSync(
          join(dir, `${namespace}.d.ts`),
          contents.replaceAll('"../src/core-types"', JSON.stringify(coreTypes)),
        );
      }
      expect(usageDiagnostics(typesRoot, dir, ["rive.d.ts", "rive.cmd.d.ts"], RIVE_USAGE)).toEqual(
        [],
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
