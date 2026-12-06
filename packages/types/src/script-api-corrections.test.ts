import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import {
  parseScriptApi,
  type RefDoc,
  type RefDocElement,
  type RefDocFunctionElement,
  scriptApiToRefDoc,
} from "./script-api";
import {
  applyScriptApiCorrections,
  SCRIPT_API_CORRECTIONS,
  type ScriptApiCorrection,
  scriptApiSignature,
} from "./script-api-corrections";

const UPSTREAM = join(import.meta.dir, "..", "fixtures", "upstream-extensions");
const SOURCES = JSON.parse(readFileSync(join(UPSTREAM, "sources.json"), "utf8")) as Record<
  string,
  { scriptApi: string; registration: string }
>;

function sourceKey(repo: string): string {
  const key = Object.keys(SOURCES).find((source) => source.startsWith(`${repo}@`));
  if (key === undefined) throw new Error(`no vendored source for ${repo}`);
  return key;
}

function docText(source: string): string {
  const entry = SOURCES[source];
  if (entry === undefined) throw new Error(`no vendored source ${source}`);
  return readFileSync(join(UPSTREAM, entry.scriptApi), "utf8");
}

function rawDoc(source: string): RefDoc {
  return scriptApiToRefDoc(parse(docText(source)));
}

const IMGUI_2_14 = "github.com/defold/extension-imgui@2.14.0";
const ADPF = sourceKey("github.com/defold/extension-adpf");

function isFunction(element: RefDocElement): element is RefDocFunctionElement {
  return element.type === "FUNCTION";
}

function entryPinning(element: RefDocElement): ScriptApiCorrection | undefined {
  if (!isFunction(element)) return undefined;
  const signature = scriptApiSignature(element);
  return SCRIPT_API_CORRECTIONS.find((entry) => entry.upstream.includes(signature));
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
  it("replaces a pinned element in place with the entry's name and slots, keeping upstream's prose", () => {
    const raw = rawDoc(ADPF);
    const expected = raw.elements.map((element) => {
      const entry = entryPinning(element);
      if (entry === undefined) return element;
      return {
        ...element,
        name: entry.name,
        parameters: entry.parameters,
        returnvalues: entry.returnvalues,
      };
    });
    const pinned = raw.elements.flatMap((element) => entryPinning(element) ?? []);
    expect(pinned.length).toBeGreaterThan(0);

    const { doc, applied } = applyScriptApiCorrections(raw);

    expect(doc.info).toEqual(raw.info);
    expect(doc.elements).toEqual(expected);
    expect(applied).toEqual(pinned);
  });

  it("leaves an element whose documented signature differs from every pin untouched", () => {
    const raw = rawDoc(IMGUI_2_14);
    const { index, element } = functionNamed(raw, "imgui.begin_drag_drop_source");
    const entry = entryPinning(element);
    expect(entry).toBeDefined();
    const [flags, ...rest] = element.parameters;
    if (flags === undefined) throw new Error("imgui.begin_drag_drop_source has no flags slot");
    const retyped: RefDocFunctionElement = {
      ...element,
      parameters: [{ ...flags, types: ["string"] }, ...rest],
    };
    raw.elements[index] = retyped;

    const { doc, applied } = applyScriptApiCorrections(raw);

    expect(doc.elements[index]).toEqual(retyped);
    expect(applied).not.toContain(entry);
  });

  it("never gives two elements the same name", () => {
    const raw = rawDoc(IMGUI_2_14);
    const { index, element } = functionNamed(raw, "imgui.end_drag_drop_target");
    const entry = entryPinning(element);
    if (entry === undefined) throw new Error("imgui.end_drag_drop_target is not pinned");
    raw.elements.push({ ...element, name: entry.name });

    const { doc, applied } = applyScriptApiCorrections(raw);

    expect(doc.elements[index]).toEqual(element);
    expect(applied).not.toContain(entry);
  });

  it("corrects only the first of two elements that document the same pinned signature", () => {
    const raw = rawDoc(IMGUI_2_14);
    const { index, element } = functionNamed(raw, "imgui.end_drag_drop_target");
    const entry = entryPinning(element);
    if (entry === undefined) throw new Error("imgui.end_drag_drop_target is not pinned");
    raw.elements.push({ ...element });

    const { doc, applied } = applyScriptApiCorrections(raw);

    expect(doc.elements[index]?.name).toBe(entry.name);
    expect(doc.elements.at(-1)).toEqual(element);
    expect(applied.filter((candidate) => candidate === entry)).toHaveLength(1);
  });
});

describe("parseScriptApi applies the corrections", () => {
  for (const source of Object.keys(SOURCES)) {
    it(`declares no pinned element for ${source}`, () => {
      const pinned = (doc: RefDoc) =>
        doc.elements.filter((element) => entryPinning(element) !== undefined);
      expect(pinned(rawDoc(source)).length).toBeGreaterThan(0);
      expect(pinned(parseScriptApi(docText(source)))).toEqual([]);
    });
  }
});
