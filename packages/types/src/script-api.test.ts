import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { EXTENSION_GOLDEN_MANIFEST } from "../scripts/extension-goldens";
import { parseDefoldApiDoc } from "./api-doc";
import { examplesHtmlToMarkdown } from "./doc-comment";
import { emitDeclarations } from "./emit-dts";
import {
  parseScriptApi,
  type RefDoc,
  type RefDocFunctionElement,
  scriptApiTableDocs,
  scriptApiToRefDoc,
} from "./script-api";

const SAMPLE = `
- name: demo
  type: table
  desc: A demo namespace.
  members:
  - name: greet
    type: function
    desc: Greet someone.
    parameters:
      - name: self
        type: object
        desc: the script self
      - name: who
        type: string
        desc: the name to greet
    returns:
      - name: message
        type: string
        desc: the greeting text
  - name: VERSION
    type: number
    desc: a module constant
`;

const BRIDGE = `
- name: bridge
  type: table
  desc: The bridge namespace.
  members:
  - name: platform
    type: table
    desc: platform sub-namespace
    members:
    - name: on
      type: function
      desc: subscribe to an event
      parameters:
        - name: self
          type: object
          desc: the script self
        - name: event
          type: string
          desc: the event name
      returns:
        - name: handle
          type: number
          desc: the subscription handle
    - name: id
      type: function
      desc: the platform id
      returns:
        - name: id
          type: string
          desc: the id string
    - name: LEVEL
      type: number
      desc: a nested constant
    - name: deep
      type: table
      desc: a second-level table that must not recurse
      members:
      - name: buried
        type: function
        desc: too deep to emit
  - name: TOP_CONST
    type: number
    desc: a top-level constant
`;

const MIXED = `
- name: mixed
  type: table
  desc: A mixed namespace.
  members:
  - name: flat_fn
    type: function
    desc: a direct function
    returns:
      - name: ok
        type: boolean
        desc: the result
  - name: sub
    type: table
    desc: a sub-namespace
    members:
    - name: nested_fn
      type: function
      desc: a nested function
`;

function functionElements(doc: RefDoc): RefDocFunctionElement[] {
  return doc.elements.filter((e): e is RefDocFunctionElement => e.type === "FUNCTION");
}

function refDoc(): RefDoc {
  return scriptApiToRefDoc(parse(SAMPLE));
}

function bridgeDoc(): RefDoc {
  return scriptApiToRefDoc(parse(BRIDGE));
}

function mixedDoc(): RefDoc {
  return scriptApiToRefDoc(parse(MIXED));
}

describe("scriptApiToRefDoc", () => {
  it("uses the top-level table name as the namespace", () => {
    expect(refDoc().info.namespace).toBe("demo");
  });

  it("maps a function member to a FUNCTION element with a namespaced name", () => {
    const fns = refDoc().elements.filter((e) => e.type === "FUNCTION");
    expect(fns).toHaveLength(1);
    expect(fns[0]?.name).toBe("demo.greet");
  });

  it("lifts each parameter's singular type into a types array", () => {
    expect(functionElements(refDoc())[0]?.parameters).toEqual([
      { name: "who", doc: "the name to greet", types: ["string"] },
    ]);
  });

  it("maps returns to returnvalues with the same singular-to-array lift", () => {
    expect(functionElements(refDoc())[0]?.returnvalues).toEqual([
      { name: "message", doc: "the greeting text", types: ["string"] },
    ]);
  });

  it("drops a leading self parameter so the emitted function honors @noSelfInFile", () => {
    expect(functionElements(refDoc())[0]?.parameters.some((p) => p.name === "self")).toBe(false);
  });

  it("carries a scalar member as a CONSTANT element", () => {
    expect(refDoc().elements.find((e) => e.name === "demo.VERSION")).toEqual({
      type: "CONSTANT",
      name: "demo.VERSION",
      brief: "a module constant",
      description: "a module constant",
      types: ["number"],
    });
  });

  it("round-trips through parseDefoldApiDoc and emitDeclarations", () => {
    const module = parseDefoldApiDoc(refDoc());
    expect(module.namespace).toBe("demo");
    expect(module.functions.map((f) => f.name)).toEqual(["demo.greet"]);
    const emitted = emitDeclarations(module);
    expect(emitted).toContain("function greet(who: string): string;");
  });

  it("parseScriptApi accepts raw YAML text", () => {
    expect(parseScriptApi(SAMPLE).info.namespace).toBe("demo");
  });

  it("adds no phantom elements to a flat input — recursion is a no-op for the built-in shape", () => {
    expect(refDoc().elements.map((e) => e.name)).toEqual(["demo.greet", "demo.VERSION"]);
  });
});

describe("scriptApiToRefDoc nested namespaces", () => {
  it("recurses one level into a `type: table` member as `<ns>.<sub>.<fn>`", () => {
    const names = bridgeDoc().elements.map((e) => e.name);
    expect(names).toContain("bridge.platform.on");
    expect(names).toContain("bridge.platform.id");
  });

  it("maps a nested function's parameters and returns, stripping self", () => {
    const on = functionElements(bridgeDoc()).find((e) => e.name === "bridge.platform.on");
    expect(on?.parameters).toEqual([{ name: "event", doc: "the event name", types: ["string"] }]);
    expect(on?.returnvalues).toEqual([
      { name: "handle", doc: "the subscription handle", types: ["number"] },
    ]);
  });

  it("keeps the top-level desc as the namespace brief and description", () => {
    expect(bridgeDoc().info.brief).toBe("The bridge namespace.");
    expect(bridgeDoc().info.description).toBe("The bridge namespace.");
  });

  it("carries nested and top-level constants but does not recurse a second level", () => {
    const names = bridgeDoc().elements.map((e) => e.name);
    expect(names).toContain("bridge.platform.LEVEL");
    expect(names).toContain("bridge.TOP_CONST");
    expect(names.some((n) => n.includes("buried"))).toBe(false);
  });

  it("emits both a direct function and a nested function for a mixed table", () => {
    const names = mixedDoc().elements.map((e) => e.name);
    expect(names).toContain("mixed.flat_fn");
    expect(names).toContain("mixed.sub.nested_fn");
  });
});

const CONSTANTS = `
- name: demo
  type: table
  desc: A demo namespace.
  members:
  - name: MSG_A
    type: number
    desc: the first message
  - name: greet
    type: function
    desc: Greet someone.
  - name: sub
    type: table
    desc: a sub-namespace
    members:
    - name: KIND_B
      type: string
    - name: run
      type: function
      desc: run it
    - name: deep
      type: table
      members:
      - name: BURIED
        type: number
  - name: LABEL
    type: string
    desc: a string constant
`;

describe("scriptApiToRefDoc constants", () => {
  it("emits top-level and one-level-nested scalars as CONSTANT elements in member order", () => {
    const constants = scriptApiToRefDoc(parse(CONSTANTS)).elements.filter(
      (e) => e.type === "CONSTANT",
    );
    expect(constants).toEqual([
      {
        type: "CONSTANT",
        name: "demo.MSG_A",
        brief: "the first message",
        description: "the first message",
        types: ["number"],
      },
      {
        type: "CONSTANT",
        name: "demo.sub.KIND_B",
        brief: "",
        description: "",
        types: ["string"],
      },
      {
        type: "CONSTANT",
        name: "demo.LABEL",
        brief: "a string constant",
        description: "a string constant",
        types: ["string"],
      },
    ]);
  });

  it("lists the constants in parseDefoldApiDoc's module.constants", () => {
    const module = parseDefoldApiDoc(parseScriptApi(CONSTANTS));
    expect(module.constants.map((c) => c.name)).toEqual([
      "demo.MSG_A",
      "demo.sub.KIND_B",
      "demo.LABEL",
    ]);
    expect(module.constants.map((c) => c.valueType)).toEqual([undefined, "string", "string"]);
    expect("valueType" in (module.constants[0] as object)).toBe(false);
    expect(module.functions.map((f) => f.name)).toEqual(["demo.greet", "demo.sub.run"]);
  });

  it("carries no type tokens and no valueType for a scalar declared without a type", () => {
    const untyped = `
- name: bare
  type: table
  members:
  - name: FLAG
    desc: declared with no type
`;
    const [element] = scriptApiToRefDoc(parse(untyped)).elements;
    expect(element).toEqual({
      type: "CONSTANT",
      name: "bare.FLAG",
      brief: "declared with no type",
      description: "declared with no type",
      types: [],
    });
    const [constant] = parseDefoldApiDoc(parseScriptApi(untyped)).constants;
    expect(constant?.name).toBe("bare.FLAG");
    expect("valueType" in (constant as object)).toBe(false);
  });
});

const LUA_SAMPLE = `function init(self)
    if a < b and c then
        ex.run("x & y")
    end
end`;

const EXAMPLES = `
- name: ex
  type: table
  desc: The ex namespace.
  members:
  - name: run
    type: function
    desc: Run it.
    examples:
    - desc: |-
        Call it from \`init\` when a < b & c.

        \`\`\`lua
${LUA_SAMPLE.split("\n")
  .map((line) => `        ${line}`)
  .join("\n")}
        \`\`\`
    - desc: |-
        \`\`\`
        local t = { 1, 2 }
        \`\`\`
  - name: configure
    type: function
    desc: Configure it.
    examples:
    - desc: |-
        \`\`\`json
        { "enabled": true }
        \`\`\`
  - name: bare
    type: function
    desc: No examples.
`;

function exampleOf(doc: RefDoc, name: string): string | undefined {
  return functionElements(doc).find((e) => e.name === name)?.examples;
}

describe("scriptApiToRefDoc examples", () => {
  it("round-trips prose and fenced blocks through examplesHtmlToMarkdown", () => {
    const html = exampleOf(scriptApiToRefDoc(parse(EXAMPLES)), "ex.run");
    expect(html).toBeDefined();
    expect(examplesHtmlToMarkdown(html ?? "")).toBe(
      [
        "Call it from `init` when a < b & c.",
        `\`\`\`lua\n${LUA_SAMPLE}\n\`\`\``,
        "```lua\nlocal t = { 1, 2 }\n```",
      ].join("\n\n"),
    );
  });

  it("keeps a fence's own language", () => {
    const html = exampleOf(scriptApiToRefDoc(parse(EXAMPLES)), "ex.configure");
    expect(examplesHtmlToMarkdown(html ?? "")).toBe('```json\n{ "enabled": true }\n```');
  });

  it("omits the examples key when a function has none", () => {
    const elements = functionElements(scriptApiToRefDoc(parse(EXAMPLES)));
    expect(elements.find((e) => e.name === "ex.bare")).not.toHaveProperty("examples");
    expect(elements.find((e) => e.name === "ex.run")).toHaveProperty("examples");
  });
});

const UNION_TYPES = `
- name: u
  type: table
  desc: The u namespace.
  members:
  - name: plain
    type: function
    desc: single-word type
    returns:
    - name: value
      type: string
      desc: a string
  - name: spaced
    type: function
    desc: canonical spacing
    returns:
    - name: value
      type: string | nil
      desc: a string or nil
  - name: tight
    type: function
    desc: no spacing
    returns:
    - name: value
      type: string|nil
      desc: a string or nil
  - name: wide
    type: function
    desc: extra spacing and a trailing separator
    parameters:
    - name: value
      type: "string  |  nil |"
      desc: a string or nil
`;

function unionReturn(name: string): string[] | undefined {
  const doc = scriptApiToRefDoc(parse(UNION_TYPES));
  return functionElements(doc).find((e) => e.name === `u.${name}`)?.returnvalues[0]?.types;
}

describe("scriptApiToRefDoc pipe-separated types", () => {
  it("splits a union type into one token per alternative", () => {
    expect(unionReturn("spaced")).toEqual(["string", "nil"]);
  });

  it("parses irregular spacing identically", () => {
    expect(unionReturn("tight")).toEqual(["string", "nil"]);
    const wide = functionElements(scriptApiToRefDoc(parse(UNION_TYPES))).find(
      (e) => e.name === "u.wide",
    );
    expect(wide?.parameters[0]?.types).toEqual(["string", "nil"]);
  });

  it("leaves a single-word type as a one-element array", () => {
    expect(unionReturn("plain")).toEqual(["string"]);
  });

  // The `.script_api` sources behind the committed extension-golden fixtures are
  // not committed, so the offline guard that the split moves no frozen golden runs
  // over the emitted fixtures: none of them carries a pipe-bearing type token,
  // therefore none of them can re-emit differently once `|` is split.
  // Engine ref-doc fixtures from 1.13.2 carry LuaLS expressions, whose `|` sits
  // inside a composite token (`table<string|hash, V>`) and never reaches this split.
  it("no committed extension-golden fixture carries a pipe-bearing type token", () => {
    const offenders: string[] = [];
    for (const entry of EXTENSION_GOLDEN_MANIFEST) {
      const elements = (entry.doc as { elements?: unknown }).elements;
      if (!Array.isArray(elements)) continue;
      for (const element of elements as RefDocFunctionElement[]) {
        const slots = [...(element.parameters ?? []), ...(element.returnvalues ?? [])];
        for (const slot of slots) {
          for (const token of slot.types ?? []) {
            if (token.includes("|"))
              offenders.push(`${entry.namespace}: ${element.name} -> ${token}`);
          }
        }
      }
    }
    expect(EXTENSION_GOLDEN_MANIFEST.length).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });
});

const LIST_TYPES = `
- name: l
  type: table
  desc: list-typed slots
  members:
  - name: share
    type: function
    desc: share content
    parameters:
    - name: options
      type: [table, string]
      desc: a table or a config entry id
    - name: mixed
      type: [string | nil, number]
      desc: a list entry spelling a union
    - name: plain
      type: string
      desc: a scalar type
`;

describe("parseScriptApi list-valued types", () => {
  const share = functionElements(parseScriptApi(LIST_TYPES)).find((e) => e.name === "l.share");

  it("reads a YAML list type as one token per entry", () => {
    expect(share?.parameters[0]?.types).toEqual(["table", "string"]);
  });

  it("still splits a pipe union inside a list entry", () => {
    expect(share?.parameters[1]?.types).toEqual(["string", "nil", "number"]);
  });

  it("leaves a scalar type unchanged", () => {
    expect(share?.parameters[2]?.types).toEqual(["string"]);
  });
});

const NESTED = `
- name: ads
  type: table
  desc: The ads namespace.
  members:
  - name: set_callback
    type: function
    desc: Set the callback.
    parameters:
    - name: self
      type: object
      desc: the script self
    - name: callback
      type: function
      desc: the callback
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
        - name: event
          type: number
          desc: the event kind
        - name: code
          type: number
          desc: the error code
          optional: true
    - name: tag
      type: string
      desc: an optional tag
      optional: true
    returns:
    - name: result
      type: table
      desc: the result
      fields:
      - name: ok
        type: boolean
        desc: whether it worked
      - name: note
        type: string
        desc: a note
        optional: true
`;

function setCallback(): RefDocFunctionElement | undefined {
  return functionElements(scriptApiToRefDoc(parse(NESTED))).find(
    (e) => e.name === "ads.set_callback",
  );
}

describe("scriptApiToRefDoc nested slots", () => {
  it("maps a callback's parameters to fields in order, keeping its self", () => {
    const callback = setCallback()?.parameters.find((p) => p.name === "callback");
    expect(callback?.fields?.map((f) => f.name)).toEqual(["self", "message_id", "message"]);
    expect(callback?.fields?.[1]).toEqual({
      name: "message_id",
      doc: "the message id",
      types: ["number"],
    });
  });

  it("nests a table's fields two levels deep and maps returns the same way", () => {
    const element = setCallback();
    const message = element?.parameters
      .find((p) => p.name === "callback")
      ?.fields?.find((f) => f.name === "message");
    expect(message?.fields?.map((f) => f.name)).toEqual(["event", "code"]);
    expect(element?.returnvalues[0]?.fields?.map((f) => f.name)).toEqual(["ok", "note"]);
  });

  it("marks an optional slot and leaves the key off a required one", () => {
    const element = setCallback();
    expect(element?.parameters.find((p) => p.name === "tag")?.is_optional).toBe("True");
    expect(element?.parameters.find((p) => p.name === "callback")).not.toHaveProperty(
      "is_optional",
    );
  });

  it("marks optional top-level and nested slots, and parseDefoldApiDoc reads both", () => {
    const fn = parseDefoldApiDoc(parseScriptApi(NESTED)).functions[0];
    const [callback, tag] = fn?.parameters ?? [];
    expect(tag).toMatchObject({ name: "tag", isOptional: true });
    expect(callback?.isOptional).toBe(false);
    const message = callback?.fields?.[2];
    expect(message?.name).toBe("message");
    expect(message?.fields?.map((f) => [f.name, f.isOptional])).toEqual([
      ["event", false],
      ["code", true],
    ]);
    expect(fn?.returnValues[0]?.fields?.map((f) => [f.name, f.isOptional])).toEqual([
      ["ok", false],
      ["note", true],
    ]);
  });

  it("still drops a top-level self while keeping a callback's own", () => {
    expect(setCallback()?.parameters.map((p) => p.name)).toEqual(["callback", "tag"]);
  });
});

const DIALECTS = `
- name: dia
  type: table
  desc: Upstream dialects.
  members:
  - name: get
    type: function
    desc: members instead of parameters
    members:
    - name: callback
      type: function
      desc: the callback
  - name: open
    type: function
    desc: params instead of parameters
    params:
    - name: url
      type: string
      desc: the url
  - name: both
    type: function
    desc: parameters wins over members
    parameters:
    - name: first
      type: string
      desc: the canonical slot
    members:
    - name: second
      type: string
      desc: the alias slot
  - name: count_list
    type: function
    desc: return as a list
    return:
    - name: count
      type: number
      desc: the count
  - name: count_single
    type: function
    desc: return as a single mapping
    return:
      type: number
      desc: the count
  - name: returns_single
    type: function
    desc: returns as a single mapping
    returns:
      type: number
      desc: the count
  - name: parameters_single
    type: function
    desc: parameters as a single mapping
    parameters:
      name: value
      type: number
      desc: the value
  - name: configure
    type: function
    desc: a table slot with members
    parameters:
    - name: options
      type: table
      desc: the options
      members:
      - name: timeout
        type: number
        desc: the timeout
  - name: set_mode
    type: function
    desc: an enum-typed slot
    parameters:
    - name: mode
      type: enum
      desc: one of the dia.MODE_* constants
  - name: purchase
    type: function
    desc: a required placeholder suffix
    parameters:
    - name: project_id (REQUIRED)
      type: number
      desc: the project
  - name: None
    type: function
    desc: generator artifact
  - name: int JoinRandomRoom
    type: function
    desc: generator artifact with a C return type
  - name: sub
    type: table
    desc: a sub-namespace
    members:
    - name: None
      type: function
      desc: generator artifact one level deep
    - name: int JoinRandomRoom
      type: function
      desc: generator artifact one level deep
    - name: valid
      type: function
      desc: a real nested function
`;

function dialect(name: string) {
  return functionElements(scriptApiToRefDoc(parse(DIALECTS))).find((e) => e.name === `dia.${name}`);
}

describe("scriptApiToRefDoc upstream dialects", () => {
  it("reads function slots from members: and params:", () => {
    expect(dialect("get")?.parameters).toEqual([
      { name: "callback", doc: "the callback", types: ["function"] },
    ]);
    expect(dialect("open")?.parameters).toEqual([
      { name: "url", doc: "the url", types: ["string"] },
    ]);
  });

  it("reads only parameters: when an alias key is also present", () => {
    expect(dialect("both")?.parameters.map((p) => p.name)).toEqual(["first"]);
  });

  it("reads return: as a list and as a single mapping", () => {
    for (const name of ["count_list", "count_single", "returns_single"]) {
      const returns = dialect(name)?.returnvalues ?? [];
      expect(returns).toHaveLength(1);
      expect(returns[0]?.types).toEqual(["number"]);
    }
    expect(dialect("parameters_single")?.parameters).toEqual([
      { name: "value", doc: "the value", types: ["number"] },
    ]);
  });

  it("emits a single-mapping return as the function's return type", () => {
    const module = parseDefoldApiDoc(parseScriptApi(DIALECTS));
    const emitted = emitDeclarations(module);
    expect(emitted).toContain("function count_single(): number;");
  });

  it("carries a table slot's members: as fields", () => {
    const options = dialect("configure")?.parameters[0];
    expect(options?.fields).toEqual([{ name: "timeout", doc: "the timeout", types: ["number"] }]);
  });

  it("skips placeholder function names at both levels and keeps valid siblings", () => {
    const names = functionElements(scriptApiToRefDoc(parse(DIALECTS))).map((e) => e.name);
    expect(names.filter((name) => name.includes("None") || name.includes(" "))).toEqual([]);
    expect(names).toContain("dia.get");
    expect(names).toContain("dia.sub.valid");
  });

  it("strips a (REQUIRED) suffix without marking the slot optional", () => {
    const slot = dialect("purchase")?.parameters[0];
    expect(slot).toEqual({ name: "project_id", doc: "the project", types: ["number"] });
  });

  it("reads an enum type as the core constant token", () => {
    expect(dialect("set_mode")?.parameters[0]?.types).toEqual(["constant"]);
  });
});

const BRACKETED = `
- name: brk
  type: table
  desc: Bracketed optional slots.
  members:
  - name: open_file
    type: function
    desc: an omissible options table before a callback
    parameters:
    - name: "[options]"
      type: table
      desc: the options
    - name: callback
      type: function
      desc: the callback
    returns:
    - name: request_id
      type: number
      desc: the request id
    examples:
    - desc: |-
        \`\`\`lua
        brk.open_file({}, function() end)
        \`\`\`
  - name: save_file
    type: function
    desc: an omissible slot after two required ones
    parameters:
    - name: filename
      type: string
      desc: the file name
    - name: data
      type: string
      desc: the data
    - name: "[options]"
      type: table
      desc: the options
    - name: callback
      type: function
      desc: the callback
  - name: trim
    type: function
    desc: a trailing bracketed slot
    parameters:
    - name: value
      type: string
      desc: the value
    - name: "[chars]"
      type: string
      desc: the characters to trim
  - name: seed
    type: function
    desc: an unquoted bracketed slot
    parameters:
    - name: value
      type: number
      desc: the seed
    - name: [stream]
      type: number
      desc: the stream
  - name: configure
    type: function
    desc: a bracketed table field
    parameters:
    - name: settings
      type: table
      desc: the settings
      fields:
      - name: "[timeout]"
        type: number
        desc: the timeout
  - name: pick
    type: function
    desc: an explicit optional slot before a required one
    parameters:
    - name: size
      type: string
      desc: the size
      optional: true
    - name: callback
      type: function
      desc: the callback
`;

function bracketed(name: string): RefDocFunctionElement[] {
  return functionElements(scriptApiToRefDoc(parse(BRACKETED))).filter(
    (e) => e.name === `brk.${name}`,
  );
}

function slotNames(element: RefDocFunctionElement | undefined): string[] {
  return element?.parameters.map((p) => p.name) ?? [];
}

describe("scriptApiToRefDoc bracketed slots", () => {
  it("adds a form without a bracketed slot that a required slot follows, before the full form", () => {
    const forms = bracketed("open_file");
    expect(forms.map(slotNames)).toEqual([["callback"], ["options", "callback"]]);
    const [omitted, full] = forms;
    expect(full?.parameters[0]?.is_optional).toBe("True");
    for (const form of forms) {
      for (const slot of form.parameters) {
        expect(slot.name).not.toMatch(/[[\]]/);
      }
      expect(form.parameters.find((p) => p.name === "callback")).not.toHaveProperty("is_optional");
    }
    expect(omitted).not.toHaveProperty("examples");
    expect(full?.examples).toBeDefined();
  });

  it("keeps the required slots ahead of the bracketed one in both forms", () => {
    const forms = bracketed("save_file");
    expect(forms.map(slotNames)).toEqual([
      ["filename", "data", "callback"],
      ["filename", "data", "options", "callback"],
    ]);
    expect(forms[1]?.parameters[2]?.is_optional).toBe("True");
  });

  it("converts a trailing bracketed slot to one optional slot", () => {
    const forms = bracketed("trim");
    expect(forms).toHaveLength(1);
    expect(forms[0]?.parameters[1]).toEqual({
      name: "chars",
      doc: "the characters to trim",
      types: ["string"],
      is_optional: "True",
    });
  });

  it("reads an unquoted bracketed slot, which YAML parses as a one-item list, as optional", () => {
    const forms = bracketed("seed");
    expect(forms).toHaveLength(1);
    expect(forms[0]?.parameters[1]).toEqual({
      name: "stream",
      doc: "the stream",
      types: ["number"],
      is_optional: "True",
    });
  });

  it("converts a bracketed table field to an optional field", () => {
    const field = bracketed("configure")[0]?.parameters[0]?.fields?.[0];
    expect(field).toEqual({
      name: "timeout",
      doc: "the timeout",
      types: ["number"],
      is_optional: "True",
    });
  });

  it("gives an explicit optional slot no form without it", () => {
    const forms = bracketed("pick");
    expect(forms).toHaveLength(1);
    expect(forms[0]?.parameters[0]?.is_optional).toBe("True");
    expect(forms[0]?.parameters[1]).not.toHaveProperty("is_optional");
  });

  it("emits both call forms as overloads", () => {
    const emitted = emitDeclarations(parseDefoldApiDoc(parseScriptApi(BRACKETED)));
    const lines = emitted
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("function open_file("));
    expect(lines).toEqual([
      "function open_file(callback: (...args: unknown[]) => unknown): number;",
      "function open_file(options: PlainTable | undefined, callback: (...args: unknown[]) => unknown): number;",
    ]);
  });
});

describe("scriptApiTableDocs", () => {
  const UPSTREAM = join(import.meta.dir, "..", "fixtures", "upstream-extensions");
  const SOURCES = JSON.parse(readFileSync(join(UPSTREAM, "sources.json"), "utf8")) as Record<
    string,
    { scriptApi?: string }
  >;

  function vendoredDoc(key: string): string {
    const scriptApi = SOURCES[key]?.scriptApi;
    if (scriptApi === undefined) throw new Error(`no vendored .script_api for ${key}`);
    return readFileSync(join(UPSTREAM, scriptApi), "utf8");
  }

  const namespaces = (docs: RefDoc[]): string[] => docs.map((doc) => doc.info.namespace);

  it("lowers rive's vendored .script_api into its rive and rive.cmd tables", () => {
    const text = vendoredDoc("github.com/defold/extension-rive@13.1.0");
    expect(() => scriptApiToRefDoc(parse(text))).toThrow("found multiple");

    expect(namespaces(scriptApiTableDocs(text))).toEqual(["rive", "rive.cmd"]);
  });

  it("lowers a single-table vendored .script_api to its one table", () => {
    const text = vendoredDoc(
      "github.com/defold/extension-onion-runtime@ad12c4bba8dd286cb39be1151dfc5abcd8d87f70",
    );

    expect(namespaces(scriptApiTableDocs(text))).toEqual(["onion"]);
  });

  // The canonical form opens on the `-` of its first item: a leading newline
  // would let `yaml` read a byte order mark before it unaided.
  const BLOCK = [
    "- name: twin",
    "  type: table",
    "  members:",
    "  - name: greet",
    "    type: function",
    "- name: twin.cmd",
    "  type: table",
    "  members:",
    "  - name: send",
    "    type: function",
    "",
  ].join("\n");

  it("lowers the column-0 block form to one doc per table, in file order", () => {
    const docs = scriptApiTableDocs(BLOCK);

    expect(namespaces(docs)).toEqual(["twin", "twin.cmd"]);
    expect(docs.map((doc) => doc.elements.map((element) => element.name))).toEqual([
      ["twin.greet"],
      ["twin.cmd.send"],
    ]);
  });

  const VARIANTS: [string, string][] = [
    [
      "a root list indented two spaces",
      BLOCK.split("\n")
        .map((line) => (line === "" ? line : `  ${line}`))
        .join("\n"),
    ],
    [
      "bare dash item lines",
      [
        "-",
        "  name: twin",
        "  type: table",
        "  members:",
        "  - name: greet",
        "    type: function",
        "-",
        "  name: twin.cmd",
        "  type: table",
        "  members:",
        "  - name: send",
        "    type: function",
        "",
      ].join("\n"),
    ],
    ["CRLF line endings", BLOCK.replaceAll("\n", "\r\n")],
    [
      "a one-line flow-style root list",
      "[{name: twin, type: table, members: [{name: greet, type: function}]}, {name: twin.cmd, type: table, members: [{name: send, type: function}]}]\n",
    ],
    [
      "a multi-line flow-style root list",
      [
        "[",
        "  {name: twin, type: table, members: [{name: greet, type: function}]},",
        "  {name: twin.cmd, type: table, members: [{name: send, type: function}]}",
        "]",
        "",
      ].join("\n"),
    ],
    ["a byte order mark before the first dash", `﻿${BLOCK}`],
    [
      "a byte order mark before a first table with flow-style members",
      [
        "﻿- name: twin",
        "  type: table",
        "  members: [{name: greet, type: function}]",
        "- name: twin.cmd",
        "  type: table",
        "  members:",
        "  - name: send",
        "    type: function",
        "",
      ].join("\n"),
    ],
  ];

  it.each(VARIANTS)("lowers %s the same as the block form", (_label, text) => {
    expect(scriptApiTableDocs(text)).toEqual(scriptApiTableDocs(BLOCK));
  });

  it.each([
    ["an empty file", ""],
    ["a comment-only file", "# only a comment\n"],
    ["a list holding only a function entry", "- name: greet\n  type: function\n"],
    ["a blank file", "\n  \n"],
    ["a byte order mark before a comment", "﻿# only a comment\n"],
  ])("declares nothing for %s", (_label, text) => {
    expect(scriptApiTableDocs(text)).toEqual([]);
  });

  it.each([
    ["null", "null\n"],
    ["~", "~\n"],
    ["Null", "Null\n"],
    ["!!null", "!!null\n"],
    ["null after a comment", "# a comment\nnull\n"],
    ["~ after a byte order mark", "﻿~\n"],
    ["a document marker with no node", "---\n"],
  ])("throws on a root written as %s", (_label, text) => {
    expect(() => scriptApiTableDocs(text)).toThrow(
      "scriptApiTableDocs: expected a top-level YAML list",
    );
  });

  it("throws the YAML error for a multi-document stream", () => {
    const text = "- name: a\n  type: table\n---\n- name: b\n  type: table\n";

    expect(() => scriptApiTableDocs(text)).toThrow("Source contains multiple documents");
  });

  it("throws on a root that is a mapping, not a list", () => {
    const text = [
      "name: twin",
      "type: table",
      "members:",
      "  - name: greet",
      "    type: function",
      "",
    ].join("\n");

    expect(() => scriptApiTableDocs(text)).toThrow("expected a top-level YAML list");
  });
});

describe("parseScriptApi root", () => {
  it.each([
    ["an empty file", ""],
    ["an explicit null", "~\n"],
  ])("throws on %s", (_label, text) => {
    expect(() => parseScriptApi(text)).toThrow("scriptApiToRefDoc: expected a top-level YAML list");
  });
});

describe("parseScriptApi byte order mark", () => {
  it("reads a mark directly before the first dash as the text without it", () => {
    expect(parseScriptApi(`﻿${SAMPLE.trimStart()}`)).toEqual(parseScriptApi(SAMPLE));
  });
});
