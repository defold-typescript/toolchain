import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  COMPARED_TARGETS,
  changedEvidence,
  comparedNamespaces,
  diffAll,
  diffFunction,
  diffTarget,
  type Mismatch,
  mergeBindings,
  mismatchKey,
  readVerdicts,
  SHARED_SCOPE,
  scopedKey,
  seedVerdicts,
  type Verdict,
  writeVerdicts,
} from "./engine-binding-diff";
import type { BindingFunction, BindingSlot } from "./engine-binding-extract";
import { readBindingsForTarget } from "./engine-binding-extract";
import {
  type DeclaredFunction,
  type DeclaredSlot,
  readDeclaredSurface,
  surfaceProgram,
} from "./lua-kind";

function bslot(index: number, overrides: Partial<BindingSlot> = {}): BindingSlot {
  return { index, kinds: ["number"], optional: false, fields: [], ...overrides };
}

function binding(overrides: Partial<BindingFunction> = {}): BindingFunction {
  const slots = overrides.slots ?? [bslot(1)];
  return {
    namespace: "test",
    name: "fn",
    cFunction: "Test_Fn",
    file: "test.cpp",
    minArgs: slots.filter((s) => !s.optional).length,
    maxArgs: slots.length,
    slots,
    returns: { count: 0, kinds: [] },
    manual: [],
    ...overrides,
  };
}

function dslot(index: number, overrides: Partial<DeclaredSlot> = {}): DeclaredSlot {
  return {
    index,
    kinds: ["number"],
    optional: false,
    acceptsNil: false,
    fields: null,
    ...overrides,
  };
}

function declared(overrides: Partial<DeclaredFunction> = {}): DeclaredFunction {
  const slots = overrides.slots ?? [dslot(1)];
  return {
    name: "test.fn",
    minArgs: slots.filter((s) => !s.optional).length,
    maxArgs: slots.length,
    slots,
    returnCounts: [0],
    returnSlots: [],
    returnNil: [],
    ...overrides,
  };
}

function rules(found: readonly Mismatch[]): string[] {
  return found.map(mismatchKey).sort();
}

describe("diffFunction", () => {
  test("agreeing shapes report nothing", () => {
    expect(diffFunction(binding(), declared())).toEqual([]);
  });

  test("arity compares both bounds", () => {
    const found = diffFunction(
      binding(),
      declared({ slots: [dslot(1), dslot(2, { optional: true })] }),
    );
    expect(found).toEqual([
      { name: "test.fn", rule: "arity", extracted: "1..1", declared: "1..2" },
    ]);
  });

  test("equal maximum arity does not hide a different minimum", () => {
    const found = diffFunction(
      binding({ slots: [bslot(1), bslot(2, { optional: true })] }),
      declared({ minArgs: 2, slots: [dslot(1), dslot(2, { optional: true })] }),
    );
    expect(found).toEqual([
      { name: "test.fn", rule: "arity", extracted: "1..2", declared: "2..2" },
    ]);
  });

  test("a declared kind the binding does not accept is too loose", () => {
    const found = diffFunction(
      binding(),
      declared({ slots: [dslot(1, { kinds: ["hash", "number"] })] }),
    );
    expect(found).toEqual([
      {
        name: "test.fn",
        rule: "too-loose",
        slot: "1",
        extracted: "number",
        declared: "hash|number",
      },
    ]);
  });

  test("an accepted kind the declaration leaves out is too narrow; hash beside string counts", () => {
    const found = diffFunction(
      binding({ slots: [bslot(1, { kinds: ["hash", "string"] })] }),
      declared({ slots: [dslot(1, { kinds: ["string"] })] }),
    );
    expect(found).toEqual([
      {
        name: "test.fn",
        rule: "too-narrow",
        slot: "1",
        extracted: "hash|string",
        declared: "string",
      },
    ]);
  });

  test("Lua's number and string coercion is never a mismatch", () => {
    expect(
      diffFunction(
        binding({ slots: [bslot(1, { kinds: ["string"] })] }),
        declared({ slots: [dslot(1, { kinds: ["number", "string"] })] }),
      ),
    ).toEqual([]);
    expect(
      diffFunction(
        binding({ slots: [bslot(1, { kinds: ["number"] })] }),
        declared({ slots: [dslot(1, { kinds: ["number", "string"] })] }),
      ),
    ).toEqual([]);
  });

  test("a declared any is reported as too loose whenever the binding names a kind", () => {
    const found = diffFunction(binding(), declared({ slots: [dslot(1, { kinds: "any" })] }));
    expect(rules(found)).toEqual(["test.fn:too-loose:1"]);
    expect(found[0]?.declared).toBe("any");
  });

  test("optionality is compared from each side", () => {
    const optionalInEngine = diffFunction(
      binding({ slots: [bslot(1), bslot(2, { optional: true })] }),
      declared({ slots: [dslot(1), dslot(2)] }),
    );
    expect(optionalInEngine).toEqual([
      { name: "test.fn", rule: "arity", extracted: "1..2", declared: "2..2" },
      {
        name: "test.fn",
        rule: "optional-as-required",
        slot: "2",
        extracted: "optional",
        declared: "required",
      },
    ]);
    const requiredInEngine = diffFunction(
      binding({ slots: [bslot(1), bslot(2)] }),
      declared({ slots: [dslot(1), dslot(2, { optional: true })] }),
    );
    expect(requiredInEngine).toEqual([
      { name: "test.fn", rule: "arity", extracted: "2..2", declared: "1..2" },
      {
        name: "test.fn",
        rule: "required-as-optional",
        slot: "2",
        extracted: "required",
        declared: "optional",
      },
    ]);
  });

  test("table fields are compared by name in both directions", () => {
    const found = diffFunction(
      binding({ slots: [bslot(1, { kinds: ["table"], fields: ["a", "c"] })] }),
      declared({ slots: [dslot(1, { kinds: ["table"], fields: ["a", "b"] })] }),
    );
    expect(rules(found)).toEqual(["test.fn:field-undeclared:1.c", "test.fn:field-unread:1.b"]);
  });

  test("a return count outside every declared signature is a mismatch", () => {
    const found = diffFunction(
      binding({ returns: { count: 2, kinds: [["number"], ["number"]] } }),
      declared({ returnCounts: [1] }),
    );
    expect(found).toEqual([
      { name: "test.fn", rule: "return-count", extracted: "2", declared: "1" },
    ]);
  });

  // The return findings of a binding returning `returns` against a declaration
  // agreeing on its slots and giving one signature the `returnSlots`.
  const returnFindings = (
    returns: BindingFunction["returns"],
    returnSlots: DeclaredFunction["returnSlots"],
    returnNil: DeclaredFunction["returnNil"] = returnSlots.map(() => false),
  ) =>
    diffFunction(
      binding({ returns }),
      declared({ returnCounts: [returnSlots.length], returnSlots, returnNil }),
    ).filter((m) => m.rule === "return-kind" || m.rule === "return-nil");

  test("a pushed kind the declared return position leaves out is a return-kind mismatch", () => {
    expect(
      returnFindings({ count: 2, kinds: [["boolean"], ["number"]] }, [["boolean"], ["string"]]),
    ).toEqual([
      { name: "test.fn", rule: "return-kind", slot: "2", extracted: "number", declared: "string" },
    ]);
    expect(returnFindings({ count: 1, kinds: [["number"]] }, [["boolean", "string"]])).toEqual([
      {
        name: "test.fn",
        rule: "return-kind",
        slot: "1",
        extracted: "number",
        declared: "boolean|string",
      },
    ]);
  });

  test("a declared any return position the binding pushes into is a return-kind mismatch", () => {
    expect(
      returnFindings({ count: 2, kinds: [["boolean"], ["number", "nil"]] }, [["boolean"], "any"]),
    ).toEqual([
      { name: "test.fn", rule: "return-kind", slot: "2", extracted: "number", declared: "any" },
    ]);
  });

  test("return kinds agreeing once nil is removed report nothing", () => {
    expect(
      returnFindings(
        { count: 2, kinds: [["boolean"], ["number", "nil"]] },
        [["boolean"], ["number"]],
        [false, true],
      ),
    ).toEqual([]);
  });

  test("a nil the binding may push and the declaration omits is a return-nil mismatch", () => {
    expect(
      returnFindings({ count: 2, kinds: [["boolean"], ["number", "nil"]] }, [
        ["boolean"],
        ["number"],
      ]),
    ).toEqual([
      { name: "test.fn", rule: "return-nil", slot: "2", extracted: "nil", declared: "non-nil" },
    ]);
  });

  test("a nil the declaration gives and the binding never pushes is a return-nil mismatch", () => {
    expect(
      returnFindings(
        { count: 2, kinds: [["boolean"], ["number"]] },
        [["boolean"], ["number"]],
        [true, false],
      ),
    ).toEqual([
      { name: "test.fn", rule: "return-nil", slot: "1", extracted: "non-nil", declared: "nil" },
    ]);
  });

  test("an untracked, dynamic, nil-only, past-the-end or any return position is not compared", () => {
    expect(
      returnFindings(
        {
          count: 2,
          kinds: [[], ["nil", "number"]],
          manual: [{ position: 1, reason: "helper Push pushes under a branch" }],
        },
        [["number"], "any"],
        [true, false],
      ).filter((m) => m.rule === "return-nil"),
    ).toEqual([]);
    expect(returnFindings({ count: "dynamic", kinds: [["nil", "number"]] }, [["string"]])).toEqual(
      [],
    );
    expect(
      returnFindings(
        { count: 2, kinds: [["boolean"], ["nil"]] },
        [["boolean"], ["string"]],
        [false, true],
      ),
    ).toEqual([]);
    expect(
      diffFunction(
        binding({ returns: { count: 2, kinds: [["number"], ["nil", "string"]] } }),
        declared({ returnCounts: [1], returnSlots: [["number"]], returnNil: [false] }),
      ),
    ).toEqual([{ name: "test.fn", rule: "return-count", extracted: "2", declared: "1" }]);
  });

  test("an omittable slot that raises on nil, declared to accept nil, is a mismatch", () => {
    const found = diffFunction(
      binding({ slots: [bslot(1), bslot(2, { optional: true, nilRaises: true })] }),
      declared({ slots: [dslot(1), dslot(2, { optional: true, acceptsNil: true })] }),
    );
    expect(found).toEqual([
      { name: "test.fn", rule: "nil-raises", slot: "2", extracted: "absent only", declared: "nil" },
    ]);
    expect(rules(found)).toEqual(["test.fn:nil-raises:2"]);
  });

  test("an omittable slot that raises on nil, declared absent but never nil, agrees", () => {
    const found = diffFunction(
      binding({ slots: [bslot(1), bslot(2, { optional: true, nilRaises: true })] }),
      declared({ slots: [dslot(1), dslot(2, { optional: true, acceptsNil: false })] }),
    );
    expect(found).toEqual([]);
  });

  test("a declared nil agrees with a slot that does not raise on nil", () => {
    const found = diffFunction(
      binding({ slots: [bslot(1), bslot(2, { optional: true })] }),
      declared({ slots: [dslot(1), dslot(2, { optional: true, acceptsNil: true })] }),
    );
    expect(found).toEqual([]);
  });

  test("a manual slot is recorded once and never compared", () => {
    const found = diffFunction(
      binding({ slots: [bslot(1, { kinds: ["hash"], manual: "lua_type switch" })] }),
      declared({ slots: [dslot(1, { kinds: ["string"] })] }),
    );
    expect(found).toEqual([
      {
        name: "test.fn",
        rule: "manual",
        slot: "1",
        extracted: "lua_type switch",
        declared: "string",
      },
    ]);
  });
});

describe("diffTarget", () => {
  test("functions and constants missing on either side, within the compared namespaces", () => {
    const found = diffTarget(
      {
        functions: [binding({ name: "bound" }), binding({ namespace: "other", name: "ignored" })],
        constants: new Map([
          ["test", ["BOUND_ONLY", "SHARED"]],
          ["other", ["IGNORED"]],
        ]),
      },
      {
        functions: new Map([["test.declared", declared({ name: "test.declared" })]]),
        constants: new Set(["test.DECLARED_ONLY", "test.SHARED"]),
        unmapped: [],
      },
      ["test"],
    );
    expect(rules(found)).toEqual([
      "test.BOUND_ONLY:constant-missing-declaration",
      "test.DECLARED_ONLY:constant-missing-binding",
      "test.bound:missing-declaration",
      "test.declared:missing-binding",
    ]);
  });

  test("duplicate bindings of one function merge before the diff", () => {
    const merged = mergeBindings([
      binding({ slots: [bslot(1, { kinds: ["number"] })] }),
      binding({ slots: [bslot(1, { kinds: ["hash"] }), bslot(2, { optional: true })] }),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.slots).toEqual([
      bslot(1, { kinds: ["hash", "number"] }),
      bslot(2, { optional: true }),
    ]);
    expect(merged[0]?.maxArgs).toBe(2);
  });

  test("a nil only one variant returns reaches the return comparison, in either order", () => {
    const plain = binding({ returns: { count: 1, kinds: [["number"]] } });
    const nullable = binding({ returns: { count: 1, kinds: [["nil", "number"]] } });
    const surface = {
      functions: new Map([
        ["test.fn", declared({ returnCounts: [1], returnSlots: [["number"]], returnNil: [false] })],
      ]),
      constants: new Set<string>(),
      unmapped: [],
    };
    for (const variants of [
      [plain, nullable],
      [nullable, plain],
    ]) {
      const [merged] = mergeBindings(variants);
      expect(merged?.returns.kinds.map((kinds) => [...kinds].sort())).toEqual([["nil", "number"]]);
      expect(
        rules(diffTarget({ functions: variants, constants: new Map() }, surface, ["test"])),
      ).toEqual(["test.fn:return-nil:1"]);
    }
  });

  test("a return position one variant leaves untracked stays untracked once merged", () => {
    const untracked = binding({
      returns: {
        count: 1,
        kinds: [[]],
        manual: [{ position: 1, reason: "helper Push pushes under a branch" }],
      },
    });
    const tracked = binding({ returns: { count: 1, kinds: [["number"]] } });
    for (const variants of [
      [untracked, tracked],
      [tracked, untracked],
    ]) {
      expect(mergeBindings(variants)[0]?.returns).toEqual({
        count: 1,
        kinds: [[]],
        manual: [{ position: 1, reason: "helper Push pushes under a branch" }],
      });
    }
  });

  test("a slot any variant omits merges optional in either order", () => {
    const one = binding({ slots: [bslot(1)] });
    const two = binding({
      slots: [bslot(1), bslot(2, { kinds: ["table"], fields: ["x"], manual: "no kind check" })],
    });
    const forward = mergeBindings([one, two]);
    const backward = mergeBindings([two, one]);
    for (const merged of [forward, backward]) {
      expect(merged).toHaveLength(1);
      expect(merged[0]?.slots[1]).toEqual({
        index: 2,
        kinds: ["table"],
        optional: true,
        fields: ["x"],
        manual: "no kind check",
      });
      expect(merged[0]?.minArgs).toBe(1);
      expect(merged[0]?.maxArgs).toBe(2);
    }
    expect(forward[0]?.slots).toEqual(backward[0]?.slots);
  });

  test("a merged slot raises on nil only when every variant's does", () => {
    const raising = binding({ slots: [bslot(1), bslot(2, { optional: true, nilRaises: true })] });
    const accepting = binding({ slots: [bslot(1), bslot(2, { optional: true })] });
    const shorter = binding({ slots: [bslot(1)] });
    expect(mergeBindings([raising, raising])[0]?.slots[1]?.nilRaises).toBe(true);
    for (const pair of [
      [raising, accepting],
      [accepting, raising],
      [raising, shorter],
      [shorter, raising],
    ]) {
      expect(mergeBindings(pair)[0]?.slots[1]?.nilRaises).toBeUndefined();
    }
  });

  test("duplicate variants taking one or two arguments differ from a declaration requiring two", () => {
    const one = binding({ slots: [bslot(1)] });
    const two = binding({ slots: [bslot(1), bslot(2)] });
    const surface = {
      functions: new Map([["test.fn", declared({ slots: [dslot(1), dslot(2)] })]]),
      constants: new Set<string>(),
      unmapped: [],
    };
    const diff = (functions: BindingFunction[]) =>
      diffTarget({ functions, constants: new Map() }, surface, ["test"]);
    const forward = diff([one, two]);
    const backward = diff([two, one]);
    expect(rules(forward)).toEqual(["test.fn:arity", "test.fn:optional-as-required:2"]);
    expect(forward).toEqual(backward);
  });
});

const narrow: Mismatch = {
  name: "test.fn",
  rule: "too-narrow",
  slot: "1",
  extracted: "hash|string",
  declared: "string",
};
const manual: Mismatch = {
  name: "test.fn",
  rule: "manual",
  slot: "2",
  extracted: "lua_type switch",
  declared: "string",
};
const found = (...mismatches: Mismatch[]) =>
  new Map(mismatches.map((m) => [scopedKey(SHARED_SCOPE, m), m]));

describe("seedVerdicts", () => {
  const judgedAs = (scope: string, verdict: "accepted" | "manual", m: Mismatch) => ({
    [scopedKey(scope, m)]: {
      verdict,
      reason: "judged",
      extracted: m.extracted,
      declared: m.declared,
    } satisfies Verdict,
  });
  const judged = (verdict: "accepted" | "manual", m: Mismatch): Record<string, Verdict> =>
    judgedAs(SHARED_SCOPE, verdict, m);

  test.each([
    ["accepted", narrow],
    ["manual", manual],
  ] as const)("keeps %s verdict whose finding is unchanged", (verdict, m) => {
    const prior = judged(verdict, m);
    expect(seedVerdicts(found(m), prior)).toEqual(prior);
  });

  test.each([
    ["accepted", "extracted", { ...narrow, extracted: "number|string" }],
    ["accepted", "declared", { ...narrow, declared: "hash" }],
    ["manual", "extracted", { ...manual, extracted: "lua_type switch; luaL_checkinteger" }],
    ["manual", "declared", { ...manual, declared: "hash|string" }],
  ] as const)(
    "reopens %s verdict whose %s changed, recording the new finding",
    (verdict, _field, now) => {
      const key = scopedKey(SHARED_SCOPE, now);
      const prior = judged(verdict, now.rule === "manual" ? manual : narrow);
      expect(seedVerdicts(found(now), prior)).toEqual({
        [key]: { verdict: "open", extracted: now.extracted, declared: now.declared },
      });
    },
  );

  test("a reopened manual verdict stays open when seeded again", () => {
    const now = { ...manual, extracted: "lua_type switch; luaL_checkinteger" };
    const reopened = seedVerdicts(found(now), judged("manual", manual));
    expect(seedVerdicts(found(now), reopened)).toEqual(reopened);
    expect(reopened[scopedKey(SHARED_SCOPE, now)]?.verdict).toBe("open");
  });

  test("a new finding records its evidence: manual for an unread slot, open otherwise", () => {
    expect(seedVerdicts(found(narrow, manual), {})).toEqual({
      [scopedKey(SHARED_SCOPE, manual)]: {
        verdict: "manual",
        reason: "lua_type switch",
        extracted: "lua_type switch",
        declared: "string",
      },
      [scopedKey(SHARED_SCOPE, narrow)]: {
        verdict: "open",
        extracted: "hash|string",
        declared: "string",
      },
    });
  });

  test.each([
    ["accepted", narrow, { ...narrow, extracted: "number|string" }],
    ["manual", manual, { ...manual, extracted: "lua_type switch; luaL_checkinteger" }],
  ] as const)(
    "a shared %s verdict split by one target's change keeps the unchanged target and reopens the changed one",
    (verdict, m, changed) => {
      const prior = judged(verdict, m);
      const findings = new Map([
        [scopedKey("defold-1.13.0", m), m],
        [scopedKey("defold-1.14.1", changed), changed],
      ]);
      const seeded = seedVerdicts(findings, prior);
      expect(seeded).toEqual({
        ...judgedAs("defold-1.13.0", verdict, m),
        [scopedKey("defold-1.14.1", changed)]: {
          verdict: "open",
          extracted: changed.extracted,
          declared: changed.declared,
        },
      });
      expect(seedVerdicts(findings, seeded)).toEqual(seeded);
    },
  );

  const everyTarget = (verdict: "accepted" | "manual", m: Mismatch): Record<string, Verdict> =>
    Object.assign({}, ...COMPARED_TARGETS.map((target) => judgedAs(target.id, verdict, m)));

  test.each([
    ["accepted", narrow],
    ["manual", manual],
  ] as const)(
    "a shared %s finding inherits per-target verdicts judged alike on every compared target",
    (verdict, m) => {
      expect(seedVerdicts(found(m), everyTarget(verdict, m))).toEqual(judged(verdict, m));
    },
  );

  test.each([
    ["accepted", narrow],
    ["manual", manual],
  ] as const)(
    "a shared %s finding reopens when a compared target holds no verdict of its own",
    (verdict, m) => {
      expect(COMPARED_TARGETS.length).toBeGreaterThan(1);
      const [missing] = COMPARED_TARGETS;
      const { [scopedKey(missing?.id ?? "", m)]: _dropped, ...judgedElsewhere } = everyTarget(
        verdict,
        m,
      );
      const prior = { ...judgedElsewhere, ...judgedAs("defold-0.0.0", verdict, m) };
      expect(seedVerdicts(found(m), prior)).toEqual({
        [scopedKey(SHARED_SCOPE, m)]: {
          verdict: "open",
          extracted: m.extracted,
          declared: m.declared,
        },
      });
    },
  );

  test.each([
    ["evidence", { extracted: "lua_type switch; luaL_checkinteger" }],
    ["reason", { reason: "other" }],
  ] as const)(
    "per-target verdicts merging into a shared key reopen when the last compared target differs in %s",
    (_field, change) => {
      const last = COMPARED_TARGETS.at(-1)?.id ?? "";
      const lastKey = scopedKey(last, manual);
      const all = everyTarget("manual", manual);
      const prior = { ...all, [lastKey]: { ...all[lastKey], ...change } as Verdict };
      expect(seedVerdicts(found(manual), prior)).toEqual({
        [scopedKey(SHARED_SCOPE, manual)]: {
          verdict: "open",
          extracted: manual.extracted,
          declared: manual.declared,
        },
      });
    },
  );
});

describe("writeVerdicts", () => {
  const dir = mkdtempSync(join(tmpdir(), "engine-binding-verdicts-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test.each([
    [
      "an entry fails validation",
      JSON.stringify({
        "*:test.fn:too-narrow:1": { verdict: "accepted", reason: "r", extracted: "hash|string" },
        "*:test.fn:manual:2": {
          verdict: "manual",
          reason: "judged",
          extracted: "lua_type switch",
          declared: "string",
        },
      }),
      /\*:test\.fn:too-narrow:1 records no declared/,
    ],
    ["the file is not valid JSON", '{ "*:test.fn:manual:2": ', SyntaxError],
  ] as const)("refuses to write when %s, leaving the file as it was", async (name, text, error) => {
    const path = join(dir, `${name.replaceAll(" ", "-")}.json`);
    writeFileSync(path, text);
    await expect(writeVerdicts(found(narrow, manual), path)).rejects.toThrow(error);
    expect(readFileSync(path, "utf8")).toBe(text);
  });

  test("writes the seeded verdicts when no file exists", async () => {
    const path = join(dir, "absent.json");
    expect(await writeVerdicts(found(narrow, manual), path)).toBe(2);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(seedVerdicts(found(narrow, manual), {}));
  }, 30_000);
});

describe("changedEvidence", () => {
  test("names each verdict whose finding now shows other values, on any target", () => {
    const findings = new Map<string, Mismatch>([
      [
        "*:test.fn:too-narrow:1",
        { name: "test.fn", rule: "too-narrow", slot: "1", extracted: "hash", declared: "string" },
      ],
      [
        "defold-1.11.0:test.fn:arity",
        { name: "test.fn", rule: "arity", extracted: "1..1", declared: "1..3" },
      ],
      [
        "defold-1.12.0:test.fn:manual:2",
        {
          name: "test.fn",
          rule: "manual",
          slot: "2",
          extracted: "switch; check",
          declared: "hash",
        },
      ],
      [
        "defold-1.12.0:test.fn:arity",
        { name: "test.fn", rule: "arity", extracted: "1..1", declared: "1..2" },
      ],
    ]);
    const verdicts: Record<string, Verdict> = {
      "*:test.fn:too-narrow:1": {
        verdict: "accepted",
        reason: "r",
        extracted: "hash",
        declared: "string",
      },
      "defold-1.11.0:test.fn:arity": {
        verdict: "accepted",
        reason: "r",
        extracted: "1..1",
        declared: "1..2",
      },
      "defold-1.12.0:test.fn:manual:2": {
        verdict: "manual",
        reason: "switch",
        extracted: "switch",
        declared: "hash",
      },
      "defold-1.12.0:test.fn:arity": { verdict: "open", extracted: "1..2", declared: "1..2" },
      "defold-1.12.0:test.fn:gone": {
        verdict: "accepted",
        reason: "r",
        extracted: "a",
        declared: "b",
      },
    };
    expect(changedEvidence(verdicts, findings)).toEqual([
      "defold-1.11.0:test.fn:arity: recorded 1..1 / 1..2, now 1..1 / 1..3",
      "defold-1.12.0:test.fn:manual:2: recorded switch / hash, now switch; check / hash",
      "defold-1.12.0:test.fn:arity: recorded 1..2 / 1..2, now 1..1 / 1..2",
    ]);
  });
});

describe("declared slot fields", () => {
  const target = COMPARED_TARGETS.find((candidate) => candidate.default === true);
  if (!target) throw new Error("api-targets.json: the default target is not compared");
  const surface = readDeclaredSurface(surfaceProgram(target), ["b2d.body", "buffer", "vmath"]);

  function declaredSlot(name: string, index: number): DeclaredSlot {
    const slot = surface.functions.get(name)?.slots.find((candidate) => candidate.index === index);
    if (!slot) throw new Error(`${name} slot ${index} is not declared on the default surface`);
    return slot;
  }

  test("reads Box2D shape creation fields from intersected options", () => {
    const { kinds, fields } = declaredSlot("b2d.body.create_shape", 2);
    expect(kinds).toEqual(["table"]);
    expect(fields).toEqual(expect.arrayContaining(["friction", "radius", "shape", "user_data"]));
  });

  test("a branded buffer handle and an array name no fields", () => {
    expect(declaredSlot("buffer.get_bytes", 1)).toMatchObject({ kinds: ["buffer"], fields: null });
    expect(declaredSlot("vmath.vector", 1)).toMatchObject({ kinds: ["table"], fields: null });
  });
});

describe("engine binding verdict gate", () => {
  const { mismatches, unmapped } = diffAll();
  const verdicts = readVerdicts();

  test("every declared slot type maps to a Lua kind", () => {
    expect(unmapped).toEqual([]);
  });

  test("every mismatch has a verdict", () => {
    const missing = [...mismatches]
      .filter(([key]) => !(key in verdicts))
      .map(([key, m]) => `${key} (extracted ${m.extracted}, declared ${m.declared})`);
    if (missing.length > 0) {
      throw new Error(
        `record a verdict in packages/types/scripts/engine-binding-verdicts.json for:\n${missing.join("\n")}`,
      );
    }
  });

  test("every verdict still has its mismatch", () => {
    const stale = Object.keys(verdicts).filter((key) => !mismatches.has(key));
    if (stale.length > 0) {
      throw new Error(`the mismatch is gone; delete the verdict:\n${stale.join("\n")}`);
    }
  });

  test("records no open binding mismatch", () => {
    // Every engine disagreement is corrected in the declarations or accepted
    // with a named reason; a new mismatch seeds as open and reds here.
    const open = Object.entries(verdicts)
      .filter(([, v]) => v.verdict === "open")
      .map(([key, v]) => `${key} (extracted ${v.extracted}, declared ${v.declared})`);
    expect(open).toEqual([]);
  });

  test("declares no slot whose explicit nil raises as taking nil", () => {
    // Such a slot splits into a call without it and a call requiring it: by
    // `targetBindingOptions` in a generated module, by hand in an authored one.
    // Accepting the mismatch would ship a `?` that TSTL fills with nil.
    const nilRaising = [...new Set([...mismatches.keys(), ...Object.keys(verdicts)])].filter(
      (key) => key.includes(":nil-raises:"),
    );
    expect(nilRaising).toEqual([]);
  });

  test("accepted and manual verdicts name a reason", () => {
    const bare = Object.entries(verdicts)
      .filter(([, v]) => v.verdict !== "open" && !(v.reason ?? "").trim())
      .map(([key]) => key);
    expect(bare).toEqual([]);
  });

  test("every verdict still carries the evidence it was judged on", () => {
    const changed = changedEvidence(verdicts, mismatches);
    if (changed.length > 0) {
      throw new Error(`re-triage these changed mismatches:\n${changed.join("\n")}`);
    }
  });

  test("every manual binding slot has a manual verdict naming it", () => {
    const uncovered: string[] = [];
    for (const target of COMPARED_TARGETS) {
      const namespaces = new Set(comparedNamespaces(target));
      const bindings = mergeBindings(readBindingsForTarget(target.id).functions);
      for (const fn of bindings) {
        if (!namespaces.has(fn.namespace)) continue;
        for (const slot of fn.slots) {
          if (slot.manual === undefined) continue;
          const suffix = `${fn.namespace}.${fn.name}:manual:${slot.index}`;
          const verdict = verdicts[`${target.id}:${suffix}`] ?? verdicts[`*:${suffix}`];
          if (verdict?.verdict !== "manual") uncovered.push(`${target.id}:${suffix}`);
        }
      }
    }
    expect(uncovered).toEqual([]);
  });
});
