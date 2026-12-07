import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseScriptApi,
  parseScriptApiTables,
  type RefDoc,
  type RefDocElement,
  type RefDocFunctionElement,
  scriptApiTableDocs,
} from "./script-api";
import {
  applyScriptApiCorrections,
  SCRIPT_API_CORRECTIONS,
  type ScriptApiAddition,
  type ScriptApiCorrection,
  type ScriptApiReplacement,
  scriptApiSignature,
  scriptApiSurface,
} from "./script-api-corrections";

const UPSTREAM = join(import.meta.dir, "..", "fixtures", "upstream-extensions");
const SOURCES = JSON.parse(readFileSync(join(UPSTREAM, "sources.json"), "utf8")) as Record<
  string,
  { scriptApi?: string; registration?: string }
>;

// The vendored sources a correction can list: those that carry a `.script_api`.
// The registration-parity survey also vendors pins that map only their C++.
const CORRECTION_SOURCES = Object.keys(SOURCES).filter(
  (key) => SOURCES[key]?.scriptApi !== undefined,
);

function docText(source: string): string {
  const scriptApi = SOURCES[source]?.scriptApi;
  if (scriptApi === undefined) throw new Error(`no vendored .script_api for ${source}`);
  return readFileSync(join(UPSTREAM, scriptApi), "utf8");
}

// One raw doc per top-level table: a `.script_api` may declare several, and each
// lowers on its own, as the survey and the corrections read it.
function rawDocs(source: string): RefDoc[] {
  return scriptApiTableDocs(docText(source));
}

function rawDoc(source: string): RefDoc {
  const [doc, ...rest] = rawDocs(source);
  if (doc === undefined || rest.length > 0) throw new Error(`${source} is not one table`);
  return doc;
}

const IMGUI_2_14 = "github.com/defold/extension-imgui@2.14.0";
const IMGUI_3_1 = "github.com/defold/extension-imgui@3.1.1";
const PROTO = "github.com/defold/extension-proto@c9db0928cc5a452caf71d3c30cbff00b567c08d3";

// proto's `Module_methods` registers the `_totext`/`_fromtext` pair for the
// `testp2` messages only; its `.script_api` documents one for `testp3` too.
const PROTO_UNREGISTERED = ["scalars", "outer", "basic", "container", "oneof"].flatMap(
  (message) => [`proto.encode_testp3_${message}_totext`, `proto.decode_testp3_${message}_fromtext`],
);

function isFunction(element: RefDocElement): element is RefDocFunctionElement {
  return element.type === "FUNCTION";
}

function entryPinning(element: RefDocElement): ScriptApiCorrection | undefined {
  if (!isFunction(element)) return undefined;
  const signature = scriptApiSignature(element);
  return SCRIPT_API_CORRECTIONS.find(
    (entry) => entry.kind !== "add" && entry.upstream.includes(signature),
  );
}

// The table of `docs` an addition's name falls in: the one whose namespace is the
// longest dotted prefix of the name, so `onion.service.bind_atlas` falls in `onion`
// and `rive.set_font_listener` in `rive`, not `rive.cmd`.
function owningNamespace(name: string, docs: RefDoc[]): string | undefined {
  return docs
    .map(({ info }) => info.namespace)
    .filter((namespace) => name.startsWith(`${namespace}.`))
    .sort((a, b) => b.length - a.length)[0];
}

// The add entries that list a source and fall in one of its tables, in table
// order. Which table an addition belongs to is read from its `sources` and its
// name, not from the surface pin the production code matches, so a pin that misses
// its own table reds the per-source test.
function additionsListing(source: string, doc: RefDoc): ScriptApiAddition[] {
  const docs = rawDocs(source);
  return SCRIPT_API_CORRECTIONS.filter(
    (entry): entry is ScriptApiAddition =>
      entry.kind === "add" &&
      entry.sources.includes(source) &&
      owningNamespace(entry.name, docs) === doc.info.namespace,
  );
}

function addedElements(entry: ScriptApiAddition): RefDocFunctionElement[] {
  return entry.calls.map((call) => ({
    type: "FUNCTION",
    name: entry.name,
    description: entry.description,
    parameters: call.parameters,
    returnvalues: call.returnvalues,
  }));
}

function additionNamed(name: string): ScriptApiAddition {
  const entry = SCRIPT_API_CORRECTIONS.find(
    (candidate): candidate is ScriptApiAddition =>
      candidate.kind === "add" && candidate.name === name,
  );
  if (entry === undefined) throw new Error(`no add entry for ${name}`);
  return entry;
}

// Every element the per-element pass yields: each pinned element replaced by one
// element per call or dropped, every other element as it was.
function perElementResult(raw: RefDoc): RefDocElement[] {
  return raw.elements.flatMap((element) => {
    const entry = entryPinning(element);
    if (entry === undefined || entry.kind === "add") return [element];
    if (entry.kind === "drop") return [];
    return entry.calls.map((call) => ({
      ...element,
      name: entry.name,
      parameters: call.parameters,
      returnvalues: call.returnvalues,
    }));
  });
}

// An element a pin matches that is one of its own replace entry's calls: the
// entry keeps upstream's call and adds another, so the element is corrected.
function keptCall(element: RefDocElement): boolean {
  const entry = entryPinning(element);
  if (entry?.kind !== "replace" || !isFunction(element)) return false;
  const signature = scriptApiSignature(element);
  return entry.calls.some(
    (call) =>
      scriptApiSignature({
        ...element,
        name: entry.name,
        parameters: call.parameters,
        returnvalues: call.returnvalues,
      }) === signature,
  );
}

function replacementPinning(element: RefDocElement): ScriptApiReplacement {
  const entry = entryPinning(element);
  if (entry?.kind !== "replace")
    throw new Error(`${element.name} is not pinned by a replace entry`);
  return entry;
}

function functionNamed(
  doc: RefDoc,
  name: string,
): { index: number; element: RefDocFunctionElement } {
  const index = doc.elements.findIndex((element) => element.name === name);
  const element = doc.elements[index];
  if (element === undefined || !isFunction(element)) throw new Error(`no function ${name}`);
  return { index, element };
}

describe("applyScriptApiCorrections", () => {
  for (const source of CORRECTION_SOURCES) {
    it(`replaces each element of ${source} a replace entry pins with one element per call, keeping upstream's prose and place, omits each a drop entry pins, and appends each addition listing it, table by table`, () => {
      let corrected = 0;
      for (const raw of rawDocs(source)) {
        const additions = additionsListing(source, raw);
        const expected = [...perElementResult(raw), ...additions.flatMap(addedElements)];
        const pinned = raw.elements.flatMap((element) => entryPinning(element) ?? []);
        corrected += pinned.length + additions.length;

        const { doc, applied } = applyScriptApiCorrections(raw);

        expect(doc.info).toEqual(raw.info);
        expect(doc.elements).toEqual(expected);
        expect(applied).toEqual([...pinned, ...additions]);
      }
      expect(corrected).toBeGreaterThan(0);
    });
  }

  it("leaves an element whose documented signature differs from every pin untouched", () => {
    const raw = rawDoc(IMGUI_2_14);
    const { index, element } = functionNamed(raw, "imgui.begin_drag_drop_source");
    const entry = replacementPinning(element);
    const [flags, ...rest] = element.parameters;
    if (flags === undefined) throw new Error("imgui.begin_drag_drop_source has no flags slot");
    const retyped: RefDocFunctionElement = {
      ...element,
      parameters: [{ ...flags, types: ["string"] }, ...rest],
    };
    raw.elements[index] = retyped;

    const { doc, applied } = applyScriptApiCorrections(raw);

    expect(doc.elements.filter(({ name }) => name === element.name)).toEqual([retyped]);
    expect(applied).not.toContain(entry);
  });

  it("never gives two elements the same name", () => {
    const raw = rawDoc(IMGUI_2_14);
    const { element } = functionNamed(raw, "imgui.end_drag_drop_target");
    const entry = replacementPinning(element);
    raw.elements.push({ ...element, name: entry.name });

    const { doc, applied } = applyScriptApiCorrections(raw);

    expect(doc.elements.filter(({ name }) => name === element.name)).toEqual([element]);
    expect(applied).not.toContain(entry);
  });

  it("corrects only the first of two elements that document the same pinned signature", () => {
    const raw = rawDoc(IMGUI_2_14);
    const { element } = functionNamed(raw, "imgui.end_drag_drop_target");
    const entry = replacementPinning(element);
    raw.elements.push({ ...element });

    const { doc, applied } = applyScriptApiCorrections(raw);

    expect(doc.elements.filter(({ name }) => name === entry.name)).toHaveLength(1);
    expect(doc.elements.filter(({ name }) => name === element.name)).toEqual([element]);
    expect(doc.elements.at(-1)).toEqual(element);
    expect(applied.filter((candidate) => candidate === entry)).toHaveLength(1);
  });

  it("drops proto's ten testp3 text functions and keeps every other element, in order", () => {
    const raw = rawDoc(PROTO);
    const unregistered = new Set(PROTO_UNREGISTERED);
    const documented = raw.elements.filter(({ name }) => unregistered.has(name));
    expect(documented.map(({ name }) => name).sort()).toEqual([...PROTO_UNREGISTERED].sort());

    const { doc, applied } = applyScriptApiCorrections(raw);

    expect(doc.info).toEqual(raw.info);
    expect(doc.elements).toEqual(raw.elements.filter(({ name }) => !unregistered.has(name)));
    expect(applied.map((entry) => entry.kind)).toEqual(PROTO_UNREGISTERED.map(() => "drop"));
    expect(applied).toEqual(documented.flatMap((element) => entryPinning(element) ?? []));
  });

  it("leaves an element a drop entry pinned in place once one slot is retyped", () => {
    const raw = rawDoc(PROTO);
    const { index, element } = functionNamed(raw, "proto.encode_testp3_scalars_totext");
    const entry = entryPinning(element);
    expect(entry?.kind).toBe("drop");
    const [msg, ...rest] = element.parameters;
    if (msg === undefined) throw new Error("proto.encode_testp3_scalars_totext has no msg slot");
    const retyped: RefDocFunctionElement = {
      ...element,
      parameters: [{ ...msg, types: ["string"] }, ...rest],
    };
    raw.elements[index] = retyped;

    const { doc, applied } = applyScriptApiCorrections(raw);

    expect(doc.elements.filter(({ name }) => name === element.name)).toEqual([retyped]);
    expect(applied).not.toContain(entry);
  });

  it("drops every element that documents a signature a drop entry pins", () => {
    const raw = rawDoc(PROTO);
    const { element } = functionNamed(raw, "proto.decode_testp3_oneof_fromtext");
    expect(entryPinning(element)?.kind).toBe("drop");
    raw.elements.push({ ...element });

    const { doc } = applyScriptApiCorrections(raw);

    expect(doc.elements.filter(({ name }) => name === element.name)).toEqual([]);
  });

  for (const source of [IMGUI_2_14, IMGUI_3_1]) {
    it(`appends one imgui.image_free element to ${source}, after every documented element and every replacement`, () => {
      const raw = rawDoc(source);
      expect(raw.elements.some(({ name }) => name === "imgui.image_free")).toBe(false);
      const entry = additionNamed("imgui.image_free");

      const { doc, applied } = applyScriptApiCorrections(raw);

      const added = doc.elements.at(-1);
      if (added === undefined || !isFunction(added)) throw new Error("no element appended");
      expect(scriptApiSignature(added)).toBe("imgui.image_free(texture_id: number) -> ()");
      expect(added).toEqual({
        type: "FUNCTION",
        name: "imgui.image_free",
        description: entry.description,
        parameters: entry.calls[0].parameters,
        returnvalues: entry.calls[0].returnvalues,
      });
      expect(doc.elements.slice(0, -1)).toEqual(perElementResult(raw));
      expect(applied.filter((candidate) => candidate === entry)).toHaveLength(1);
    });
  }

  it("skips an addition when the doc already has an element bearing its name", () => {
    const raw = rawDoc(IMGUI_2_14);
    const entry = additionNamed("imgui.image_free");
    // A constant keeps the documented functions, and so the surface, unchanged:
    // only the name can stop the addition.
    const constant: RefDocElement = {
      type: "CONSTANT",
      name: "imgui.image_free",
      brief: "",
      description: "",
      types: ["number"],
    };
    const surface = scriptApiSurface(raw);
    raw.elements.push(constant);
    expect(scriptApiSurface(raw)).toBe(surface);

    const { doc, applied } = applyScriptApiCorrections(raw);

    expect(doc.elements.filter(({ name }) => name === "imgui.image_free")).toEqual([constant]);
    expect(applied).not.toContain(entry);
  });

  it("skips an addition once a documented function's slot is retyped, since the surface differs", () => {
    const raw = rawDoc(IMGUI_2_14);
    const entry = additionNamed("imgui.image_free");
    const index = raw.elements.findIndex(
      (element) =>
        isFunction(element) && element.parameters.length > 0 && entryPinning(element) === undefined,
    );
    const element = raw.elements[index];
    if (element === undefined || !isFunction(element)) throw new Error("no unpinned function");
    const [first, ...rest] = element.parameters;
    if (first === undefined) throw new Error(`${element.name} has no slot`);
    raw.elements[index] = {
      ...element,
      parameters: [{ ...first, types: [...first.types, "hash"] }, ...rest],
    };

    const { doc, applied } = applyScriptApiCorrections(raw);

    expect(doc.elements.some(({ name }) => name === "imgui.image_free")).toBe(false);
    expect(applied).not.toContain(entry);
  });
});

describe("scriptApiSurface", () => {
  function firstFunctionIndex(doc: RefDoc): number {
    const index = doc.elements.findIndex(
      (element) => isFunction(element) && element.parameters.length > 0,
    );
    if (index < 0) throw new Error("no function with a slot");
    return index;
  }

  it("stays the same, and keeps an addition live, when an element's description changes", () => {
    const raw = rawDoc(IMGUI_2_14);
    const surface = scriptApiSurface(raw);
    const index = firstFunctionIndex(raw);
    const element = raw.elements[index] as RefDocFunctionElement;
    raw.elements[index] = { ...element, description: `${element.description} Reworded.` };

    expect(scriptApiSurface(raw)).toBe(surface);
    const { doc } = applyScriptApiCorrections(raw);
    expect(doc.elements.filter(({ name }) => name === "imgui.image_free")).toHaveLength(1);
  });

  it("changes when a slot's types change", () => {
    const raw = rawDoc(IMGUI_2_14);
    const surface = scriptApiSurface(raw);
    const index = firstFunctionIndex(raw);
    const element = raw.elements[index] as RefDocFunctionElement;
    const [first, ...rest] = element.parameters;
    if (first === undefined) throw new Error(`${element.name} has no slot`);
    raw.elements[index] = {
      ...element,
      parameters: [{ ...first, types: ["thread"] }, ...rest],
    };

    expect(scriptApiSurface(raw)).not.toBe(surface);
  });

  it("changes when the namespace changes", () => {
    const raw = rawDoc(IMGUI_2_14);
    const surface = scriptApiSurface(raw);

    expect(scriptApiSurface({ ...raw, info: { ...raw.info, namespace: "imgui2" } })).not.toBe(
      surface,
    );
  });
});

describe("parseScriptApi and parseScriptApiTables apply the corrections", () => {
  for (const source of CORRECTION_SOURCES) {
    it(`declares no pinned element but a kept call, and each addition once per call, for ${source}, table by table`, () => {
      const pinned = (doc: RefDoc) =>
        doc.elements.filter((element) => entryPinning(element) !== undefined);
      const raws = rawDocs(source);
      const parsedTables = parseScriptApiTables(docText(source));
      expect(parsedTables).toHaveLength(raws.length);
      let corrected = 0;
      for (const [index, raw] of raws.entries()) {
        const additions = additionsListing(source, raw);
        corrected += pinned(raw).length + additions.length;

        const parsed = parsedTables[index] as RefDoc;

        expect(pinned(parsed).filter((element) => !keptCall(element))).toEqual([]);
        for (const entry of additions) {
          expect(parsed.elements.filter(({ name }) => name === entry.name)).toEqual(
            addedElements(entry),
          );
        }
      }
      expect(corrected).toBeGreaterThan(0);
    });
  }

  it("declares none of proto's ten testp3 text functions", () => {
    const declared = parseScriptApi(docText(PROTO)).elements.map(({ name }) => name);
    expect(declared.length).toBeGreaterThan(0);
    expect(declared.filter((name) => PROTO_UNREGISTERED.includes(name))).toEqual([]);
  });
});
