import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { bindingEvidenceFor } from "../scripts/binding-pin";
import {
  type BindingFunction,
  readBindingsForTarget,
  vendoredFunctionTokens,
} from "../scripts/engine-binding-extract";
import { loadApiTargets, loadTargetModules } from "../scripts/regen";
import { parseDefoldApiDoc } from "../src/api-doc";
import { COMPONENT_SLOT_KEYS, correctedParamTypeTokens } from "../src/emit-dts";
import {
  collectParameterSlots,
  parameterTypesSatisfyClass,
  type UrlParameterEntry,
  type UrlParameterSlot,
  type UrlParameterSource,
  type UrlParameterTable,
} from "../src/url-parameters";
import { enumerateDeclaredParameters, scriptHookParameters } from "./fixture-surface-enumerate";

const PACKAGE_ROOT = resolve(import.meta.dir, "..");

const table: UrlParameterTable = JSON.parse(
  readFileSync(resolve(PACKAGE_ROOT, "url-parameters.json"), "utf8"),
);

const target = loadApiTargets().find((candidate) => candidate.default === true);
if (!target) throw new Error("api-targets.json: no default target");

const sources: UrlParameterSource[] = loadTargetModules(target).map((entry) => ({
  module: parseDefoldApiDoc(entry.doc),
  ...(entry.skipFunctions ? { skipFunctions: entry.skipFunctions } : {}),
}));

// Every parameter slot, not just the address-triple ones: two class shapes now
// share the table, and `parameterTypesSatisfyClass` is what re-imposes the type
// requirement the address filter used to carry on its own.
const slots = new Map<string, UrlParameterSlot>(
  collectParameterSlots(sources).map((slot) => [`${slot.fqn}#${slot.parameter}`, slot]),
);

// The class floor is judged against what the emitter writes for the slot, so a
// correction that removes `Hash` from a component slot, or adds the `string` the
// ref-doc omits, counts. Every other assertion reads the ref-doc tokens.
const evidence = bindingEvidenceFor(target);
function correctedTypes(slot: UrlParameterSlot): readonly string[] {
  return correctedParamTypeTokens(slot.fqn, slot.parameter, slot.types, evidence);
}

const skippedFqns = new Set(
  target.modules.flatMap((module) =>
    (module.skipFunctions ?? []).map((name) => `${module.namespace}.${name}`),
  ),
);

// A config reader is named by its shape, not by a list kept here: the class
// covers a family upstream can extend, so the expected membership is read off
// the same ref-doc source the emitter consumes rather than restated. A fifth
// reader joins this set the moment it appears in the source.
// Every slot the ref-doc declares, including those a skipped function hands to
// the authored overloads, which still read a config key.
const documentedSlots = new Map<string, UrlParameterSlot>(
  collectParameterSlots(sources.map(({ module }) => ({ module }))).map((slot) => [
    `${slot.fqn}#${slot.parameter}`,
    slot,
  ]),
);

const CONFIG_READER_FQN = /^sys\.get_config_[a-z0-9_]+$/;
const configReaderSlots = [...documentedSlots.values()]
  .filter((slot) => CONFIG_READER_FQN.test(slot.fqn) && slot.parameter === "key")
  .map((slot) => `${slot.fqn}#${slot.parameter}`)
  .sort();

// The `go.property` resource constructors are named by the description every
// one of them opens with, read off the same ref-doc the config readers are, so a
// constructor a later Defold adds joins the expected set unclassified and reds.
const RESOURCE_CONSTRUCTOR_DESCRIPTION = "Constructor-like function";
const resourceConstructorSlots = sources
  .flatMap(({ module }) => module.functions)
  .filter(
    (fn) =>
      fn.name.startsWith("resource.") && fn.description.includes(RESOURCE_CONSTRUCTOR_DESCRIPTION),
  )
  .map((fn) => `${fn.name}#path`)
  .sort();

const ADDRESS_CLASSES = new Set<UrlParameterEntry["class"]>(["game-object", "component", "either"]);

const generated = table.filter((entry) => entry.source === "generated");
const authored = table.filter((entry) => entry.source !== "generated");

describe("url-parameters.json generated entries", () => {
  test("every entry still resolves to a live slot", () => {
    const missing = generated
      .filter((entry) => !slots.has(`${entry.fqn}#${entry.parameter}`))
      .map((entry) => `${entry.fqn}#${entry.parameter}`);
    expect(missing).toEqual([]);
  });

  test("every entry's class is one the slot's corrected types can carry", () => {
    const mismatched: string[] = [];
    for (const entry of generated) {
      const key = `${entry.fqn}#${entry.parameter}`;
      const slot = slots.get(key);
      if (!slot) continue;
      const types = correctedTypes(slot);
      if (!parameterTypesSatisfyClass(types, entry.class)) {
        mismatched.push(`${key}: ${entry.class} on ${JSON.stringify(types)}`);
      }
    }
    expect(mismatched).toEqual([]);
  });

  test("the node-id class is recorded against the one slot that carries it", () => {
    const nodeIds = table
      .filter((entry) => entry.class === "gui-node")
      .map((entry) => `${entry.fqn}#${entry.parameter}`);
    expect(nodeIds).toEqual(["gui.get_node#id"]);
    expect(slots.get("gui.get_node#id")?.types).toEqual(["string", "hash"]);
  });

  test("the animation-id class is recorded against the three slots that carry it", () => {
    const animations = table
      .filter((entry) => entry.class === "animation")
      .map((entry) => `${entry.fqn}#${entry.parameter}`);
    expect(animations).toEqual([
      "sprite.play_flipbook#id",
      "gui.play_flipbook#animation",
      "model.play_anim#anim_id",
    ]);
    expect(slots.get("sprite.play_flipbook#id")?.types).toEqual(["string", "hash"]);
    expect(slots.get("gui.play_flipbook#animation")?.types).toEqual(["string", "hash"]);
    expect(slots.get("model.play_anim#anim_id")?.types).toEqual(["string", "hash"]);
  });

  test("every animation entry names exactly one live scope companion", () => {
    // The companion is what scopes the candidate set. A typo here would not fail
    // anything at runtime — it would silently disable every suggestion — so the
    // name is checked against the same slot universe the classes are. The two
    // companions are alternatives, not a pair: an entry naming both would leave
    // the plugin's class arm with no discriminator to dispatch on.
    const unresolved: string[] = [];
    for (const entry of table.filter((candidate) => candidate.class === "animation")) {
      const key = `${entry.fqn}#${entry.parameter}`;
      const named = [entry.addressParameter, entry.nodeParameter].filter(
        (name) => name !== undefined,
      );
      if (named.length !== 1) {
        unresolved.push(
          `${key}: an animation entry must name exactly one of addressParameter/nodeParameter, not ${named.length}`,
        );
        continue;
      }
      const companionName = named[0] as string;
      const companion = slots.get(`${entry.fqn}#${companionName}`);
      if (!companion) {
        unresolved.push(`${key}: ${entry.fqn} declares no ${companionName} parameter`);
        continue;
      }
      if (entry.addressParameter !== undefined) {
        const companionTypes = correctedTypes(companion);
        if (!parameterTypesSatisfyClass(companionTypes, "component")) {
          unresolved.push(
            `${key}: ${companionName} is ${JSON.stringify(companionTypes)}, which cannot address a component`,
          );
        }
        continue;
      }
      // A gui node object, not a `string | hash` node *id*: the scope is read
      // off the scene that owns the script, so the companion must be the node
      // handle the call operates on rather than anything a class shape covers.
      if (!companion.types.some((token) => token.toLowerCase() === "node")) {
        unresolved.push(
          `${key}: ${companionName} is ${JSON.stringify(companion.types)}, which is not a gui node`,
        );
      }
    }
    expect(unresolved).toEqual([]);
  });

  test("the resource-path class covers every go.property resource constructor the ref-doc declares", () => {
    // Guard against an upstream rewording that stops the shape matching and turns
    // this into a comparison of two empty sets.
    expect(resourceConstructorSlots.length).toBeGreaterThan(0);
    const resourcePaths = table
      .filter((entry) => entry.class === "resource-path")
      .map((entry) => `${entry.fqn}#${entry.parameter}`)
      .sort();
    expect(resourcePaths).toEqual(resourceConstructorSlots);
    for (const key of resourceConstructorSlots) {
      expect(documentedSlots.has(key)).toBe(true);
    }
  });

  test("the config-key class covers every config reader the ref-doc declares", () => {
    // Guard against a namespace change that stops the shape matching and turns
    // this into a comparison of two empty sets.
    expect(configReaderSlots.length).toBeGreaterThan(0);
    const configKeys = table
      .filter((entry) => entry.class === "config-key")
      .map((entry) => `${entry.fqn}#${entry.parameter}`)
      .sort();
    expect(configKeys).toEqual(configReaderSlots);
    for (const key of configReaderSlots) {
      expect(documentedSlots.get(key)?.types).toEqual(["string"]);
    }
  });

  test("every resource-path extension reads in its own function's ref-doc example", () => {
    // The parameter doc says *resource path* without saying which kind, so the
    // only refutable evidence for the extension is the example the ref-doc
    // writes. Matching the path-ending form pins `.png` to `/texture.png"` and
    // not to a `.pngsomething` mentioned in prose.
    const unproven: string[] = [];
    for (const entry of table.filter((candidate) => candidate.class === "resource-path")) {
      const key = `${entry.fqn}#${entry.parameter}`;
      const slot = slots.get(key);
      if (!slot) continue;
      for (const extension of entry.resourceExtensions ?? []) {
        if (!slot.examples.includes(`${extension}&quot;`)) {
          unproven.push(`${key}: no example ends a path with ${extension}`);
        }
      }
    }
    expect(unproven).toEqual([]);
  });

  test("every resource-path entry declares the extensions it accepts", () => {
    expect(
      table
        .filter(
          (entry) =>
            entry.class === "resource-path" && (entry.resourceExtensions?.length ?? 0) === 0,
        )
        .map((entry) => `${entry.fqn}#${entry.parameter}`),
    ).toEqual([]);
  });

  test("only a resource-path entry carries accepted extensions", () => {
    expect(
      table
        .filter(
          (entry) => entry.class !== "resource-path" && entry.resourceExtensions !== undefined,
        )
        .map((entry) => `${entry.fqn}#${entry.parameter}`),
    ).toEqual([]);
  });

  test("the action-id class is recorded against the one slot that carries it", () => {
    const actionIds = table
      .filter((entry) => entry.class === "action-id")
      .map((entry) => `${entry.fqn}#${entry.parameter}`);
    expect(actionIds).toEqual(["hash#s"]);
    // Hand-authored, not generated: `hash` is a prefixless global the ref-doc
    // ships no entry for, so the authored-entry rule above is what proves the
    // slot exists at all.
    const entry = table.find((candidate) => candidate.class === "action-id");
    expect(entry?.source).toBe("src/engine-globals.d.ts");
    expect(entry?.evidence).toBeUndefined();
  });

  test("every action-id entry names the parameter its call must be compared against", () => {
    // Without the scope the class would offer action ids inside every
    // `hash("…")` a project writes, so a missing name is a silent widening
    // rather than a failure.
    expect(
      table
        .filter((entry) => entry.class === "action-id" && entry.comparedParameter === undefined)
        .map((entry) => `${entry.fqn}#${entry.parameter}`),
    ).toEqual([]);
  });

  test("only an action-id entry carries a compared parameter", () => {
    expect(
      table
        .filter((entry) => entry.class !== "action-id" && entry.comparedParameter !== undefined)
        .map((entry) => `${entry.fqn}#${entry.parameter}`),
    ).toEqual([]);
  });

  test("every compared parameter still names a parameter of the shipped on_input hook", () => {
    // The name is what scopes the class, and it is the name the shipped hook
    // signature — and the `@example` under it — teaches users to write. A
    // lifecycle rename leaves the two disagreeing with nothing else to catch it.
    const hookParameters = scriptHookParameters(
      readFileSync(resolve(PACKAGE_ROOT, "src/lifecycle.ts"), "utf8"),
      "on_input",
    );
    expect(hookParameters.length).toBeGreaterThan(0);
    const unresolved = table
      .filter(
        (entry) =>
          entry.comparedParameter !== undefined &&
          !hookParameters.includes(entry.comparedParameter),
      )
      .map((entry) => `${entry.fqn}#${entry.parameter}: ${entry.comparedParameter}`);
    expect(unresolved).toEqual([]);
  });

  test("only an animation entry carries a scope companion", () => {
    expect(
      table
        .filter(
          (entry) =>
            entry.class !== "animation" &&
            (entry.addressParameter !== undefined || entry.nodeParameter !== undefined),
        )
        .map((entry) => `${entry.fqn}#${entry.parameter}`),
    ).toEqual([]);
  });

  test("every entry's recorded evidence still reads in the ref-doc prose", () => {
    const stale: string[] = [];
    for (const entry of generated) {
      const key = `${entry.fqn}#${entry.parameter}`;
      const slot = slots.get(key);
      if (!slot) continue;
      if (entry.evidence === undefined || !slot.doc.includes(entry.evidence)) {
        stale.push(`${key}: ${JSON.stringify(entry.evidence)} not in ${JSON.stringify(slot.doc)}`);
      }
    }
    expect(stale).toEqual([]);
  });

  test("every address-class entry records a socket scope", () => {
    // Presence only. The next test checks each `same-world` judgment against
    // the vendored binding source; what the engine does at runtime is still
    // a prose judgment argued in the PRD, and nothing here verifies it.
    expect(
      table
        .filter((entry) => ADDRESS_CLASSES.has(entry.class) && entry.socketScope === undefined)
        .map((entry) => `${entry.fqn}#${entry.parameter}`),
    ).toEqual([]);
  });

  test("no same-world slot's binding looks a collection up by socket", () => {
    // `GetCollectionByHash` is how a binding finds the world a URL's socket
    // names. A `same-world` slot whose binding calls it reaches that world, so
    // the cross-world check would warn about correct code.
    const SOCKET_LOOKUP = "GetCollectionByHash";
    const vendoringTargets = loadApiTargets().filter(
      (candidate) => (candidate.source ?? null) === null,
    );
    const contradicted: string[] = [];
    const lookingUp: string[] = [];
    let checked = 0;
    for (const vendoring of vendoringTargets) {
      const bindingsByFqn = new Map<string, BindingFunction[]>();
      for (const fn of readBindingsForTarget(vendoring.id).functions) {
        const fqn = `${fn.namespace}.${fn.name}`;
        bindingsByFqn.set(fqn, [...(bindingsByFqn.get(fqn) ?? []), fn]);
      }
      for (const entry of table.filter((candidate) => candidate.socketScope !== undefined)) {
        const bindings = bindingsByFqn.get(entry.fqn) ?? [];
        if (entry.socketScope === "same-world") checked += bindings.length;
        const looksUp = bindings.some((fn) =>
          vendoredFunctionTokens(vendoring.id, fn.file, fn.cFunction)?.includes(SOCKET_LOOKUP),
        );
        if (!looksUp) continue;
        const key = `${vendoring.id}:${entry.fqn}#${entry.parameter}`;
        lookingUp.push(key);
        if (entry.socketScope === "same-world") contradicted.push(key);
      }
    }
    // Against a pass over nothing: the probe must read bindings at all, and
    // must find the lookup somewhere, or a tokenizer change that splits the
    // name would leave every judgment unchecked.
    expect(vendoringTargets.length).toBeGreaterThan(0);
    expect(checked).toBeGreaterThan(0);
    expect(lookingUp.length).toBeGreaterThan(0);
    expect(contradicted).toEqual([]);
  });

  test("no other class records a socket scope", () => {
    expect(
      table
        .filter((entry) => !ADDRESS_CLASSES.has(entry.class) && entry.socketScope !== undefined)
        .map((entry) => `${entry.fqn}#${entry.parameter}`),
    ).toEqual([]);
  });

  test("the message-passing slot is the recorded cross-world one", () => {
    // The polarity anchor: every assertion above derives both sides from the
    // table's own `class` field, so a wholesale inversion of the populated
    // values would pass them all unchanged.
    const crossWorld = table
      .filter((entry) => entry.socketScope === "cross-world")
      .map((entry) => `${entry.fqn}#${entry.parameter}`);
    expect(crossWorld).toContain("msg.post#receiver");
    expect(crossWorld).not.toContain("go.get_position#id");
  });

  test("the component class covers exactly the slots the component-lookup corrections pin", () => {
    const component = table.filter((entry) => entry.class === "component");
    expect(component.map((entry) => `${entry.fqn}:param:${entry.parameter}`).sort()).toEqual(
      [...COMPONENT_SLOT_KEYS].sort(),
    );
    expect(
      component
        .filter((entry) => entry.socketScope !== "same-world")
        .map((entry) => `${entry.fqn}#${entry.parameter}`),
    ).toEqual([]);
  });

  test("no entry names a function the target hands to the authored overloads", () => {
    expect(
      generated.filter((entry) => skippedFqns.has(entry.fqn)).map((entry) => entry.fqn),
    ).toEqual([]);
  });
});

describe("url-parameters.json hand-authored entries", () => {
  test("every entry names a file that declares the parameter", () => {
    const unresolved: string[] = [];
    for (const entry of authored) {
      const path = resolve(PACKAGE_ROOT, entry.source);
      if (!existsSync(path)) {
        unresolved.push(`${entry.fqn}#${entry.parameter}: no such file ${entry.source}`);
        continue;
      }
      const declared = enumerateDeclaredParameters(readFileSync(path, "utf8"), entry.source);
      const parameters = declared.get(entry.fqn);
      if (!parameters) {
        unresolved.push(
          `${entry.fqn}#${entry.parameter}: ${entry.source} declares no ${entry.fqn}`,
        );
        continue;
      }
      if (!parameters.has(entry.parameter)) {
        unresolved.push(
          `${entry.fqn}#${entry.parameter}: ${entry.source} declares ${entry.fqn}(${[...parameters].join(", ")})`,
        );
      }
    }
    expect(unresolved).toEqual([]);
  });
});

describe("url-parameters.json shape", () => {
  test("no two entries share an fqn + parameter key", () => {
    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const entry of table) {
      const key = `${entry.fqn}#${entry.parameter}`;
      if (seen.has(key)) duplicates.push(key);
      seen.add(key);
    }
    expect(duplicates).toEqual([]);
  });
});
