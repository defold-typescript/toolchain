import { describe, expect, test } from "bun:test";
import { box2dConstantBackends } from "./contexts";
import {
  type Exemption,
  ExemptionValidationError,
  evaluateProbe,
  parseExemptions,
  readExemptions,
} from "./exemptions";
import type { ProbeOutcome } from "./outcome";
import { type ProbeCall, probeTarget } from "./witness";

function call(name: string, variant = "required"): ProbeCall {
  return { name, variant, kind: "go", call: `${name}()` };
}

function outcome(name: string, result: ProbeOutcome["outcome"], message = ""): ProbeOutcome {
  return { name, variant: "required", outcome: result, message };
}

function exemption(
  verdict: Exemption["verdict"],
  reason: string,
  result: Exemption["outcome"],
  message?: string,
): Exemption {
  if (result === "ok") return { outcome: result, verdict, reason };
  if (message === undefined) throw new Error(`a ${result} exemption needs its message`);
  return { outcome: result, verdict, reason, message };
}

const accepted = (result: Exemption["outcome"], message?: string): Exemption =>
  exemption("accepted", "test", result, message);

const open = (result: Exemption["outcome"], message?: string): Exemption =>
  exemption("open", "declared optional", result, message);

const unlinkedMessage = "attempt to index global 'compute' (a nil value)";

describe("evaluateProbe", () => {
  test("fails a bad argument and an engine error with no exemption", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [call("a.bad"), call("a.err")],
          outcomes: [
            { ...outcome("a.bad", "bad-argument", "bad argument #2"), slot: 2 },
            outcome("a.err", "engine-error", "missing"),
          ],
        },
      ],
      {},
    );
    expect(failures.badArguments).toEqual(["a.bad:required slot 2: bad argument #2"]);
    expect(failures.unexempted).toEqual(["a.err:required: missing"]);
  });

  test("an exemption covers only the outcome it records, keyed per Box2D pass", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v3",
          calls: [call("b2d.x"), call("b2d.y")],
          outcomes: [
            outcome("b2d.x", "engine-error", "missing"),
            outcome("b2d.y", "bad-argument", "bad argument #1"),
          ],
        },
      ],
      {
        "b2d.x:required@v3": accepted("engine-error", "missing"),
        "b2d.y:required@v3": accepted("engine-error", "missing"),
      },
    );
    expect(failures.unexempted).toEqual([]);
    expect(failures.badArguments).toEqual(["b2d.y:required@v3: bad argument #1"]);
  });

  test("an exemption for a call that now passes, or no longer exists, is stale", () => {
    const failures = evaluateProbe(
      [{ backend: "v2", calls: [call("a.ok")], outcomes: [outcome("a.ok", "ok")] }],
      {
        "a.ok:required": accepted("engine-error", "missing"),
        "a.gone:required": accepted("engine-error", "missing"),
      },
    );
    expect(failures.stale).toEqual([
      "a.ok:required: now ends ok; delete the exemption",
      "a.gone:required: no such probe call; delete the exemption",
    ]);
  });

  test("a call with no outcome names the last call that reported", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [call("a.first"), call("a.second")],
          outcomes: [outcome("a.first", "ok")],
        },
      ],
      {},
    );
    expect(failures.unreported).toEqual([
      "a.second:required: no outcome; the script died after a.first",
    ]);
  });

  test("an open exemption clears nothing and is listed as an open finding", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [call("a.bad"), call("a.err")],
          outcomes: [
            outcome("a.bad", "bad-argument", "bad argument #1"),
            outcome("a.err", "engine-error", "missing"),
          ],
        },
      ],
      {
        "a.bad:required": open("bad-argument", "bad argument #1"),
        "a.err:required": open("engine-error", "missing"),
      },
    );
    expect(failures.badArguments).toEqual(["a.bad:required: bad argument #1"]);
    expect(failures.unexempted).toEqual(["a.err:required: missing"]);
    expect(failures.openFindings).toEqual([
      "a.bad:required: declared optional",
      "a.err:required: declared optional",
    ]);
    expect(failures.stale).toEqual([]);
  });

  test("an accepted exemption whose recorded outcome changed fails the call and is stale", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [call("a.now-bad"), call("a.now-err")],
          outcomes: [
            outcome("a.now-bad", "bad-argument", "bad argument #1"),
            outcome("a.now-err", "engine-error", "missing"),
          ],
        },
      ],
      {
        "a.now-bad:required": accepted("engine-error", "missing"),
        "a.now-err:required": accepted("bad-argument", "bad argument #1"),
      },
    );
    expect(failures.badArguments).toEqual(["a.now-bad:required: bad argument #1"]);
    expect(failures.unexempted).toEqual(["a.now-err:required: missing"]);
    expect(failures.stale).toEqual([
      "a.now-bad:required: now ends bad-argument; update or delete the exemption",
      "a.now-err:required: now ends engine-error; update or delete the exemption",
    ]);
  });

  test("an open exemption for a call that now passes, or no longer exists, is stale", () => {
    const failures = evaluateProbe(
      [{ backend: "v2", calls: [call("a.ok")], outcomes: [outcome("a.ok", "ok")] }],
      {
        "a.ok:required": open("bad-argument", "bad argument #1"),
        "a.gone:required": open("engine-error", "missing"),
      },
    );
    expect(failures.stale).toEqual([
      "a.ok:required: now ends ok; delete the exemption",
      "a.gone:required: no such probe call; delete the exemption",
    ]);
  });
});

function negative(name: string, slot: number): ProbeCall {
  return {
    name,
    variant: `negative-${slot}`,
    kind: "go",
    call: `${name}({})`,
    witness: {
      slot,
      kind: "table",
      binding: "gamesys/src/x.cpp",
      expect: "raise",
      declared: false,
    },
  };
}

function negativeOutcome(
  name: string,
  slot: number,
  result: ProbeOutcome["outcome"],
  raisedAt?: number,
): ProbeOutcome {
  return {
    name,
    variant: `negative-${slot}`,
    outcome: result,
    ...(raisedAt === undefined ? {} : { slot: raisedAt }),
    message: result === "ok" ? "" : "raised",
  };
}

describe("evaluateProbe on negative calls", () => {
  test("a negative call the engine accepts is too narrow or lenient, naming the binding", () => {
    const failures = evaluateProbe(
      [{ backend: "v2", calls: [negative("a.f", 2)], outcomes: [negativeOutcome("a.f", 2, "ok")] }],
      {},
    );
    expect(failures.tooNarrow).toEqual([
      "a.f:negative-2: the engine accepts a table in slot 2; the declaration is too narrow or gamesys/src/x.cpp is lenient",
    ]);
  });

  test("a bad argument naming the call's own slot, or no slot, is the expected outcome", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [negative("a.f", 2), negative("a.g", 1)],
          outcomes: [
            negativeOutcome("a.f", 2, "bad-argument", 2),
            negativeOutcome("a.g", 1, "bad-argument"),
          ],
        },
      ],
      {},
    );
    expect(failures).toEqual({
      unreported: [],
      badArguments: [],
      unexempted: [],
      stale: [],
      openFindings: [],
      tooNarrow: [],
      acceptedRefused: [],
      misfires: [],
      returnKinds: [],
      indexSemantics: [],
      writableReadonly: [],
      omittedPayloads: [],
    });
  });

  test("a negative call raising at another slot, or an engine error, misfires", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [negative("a.f", 2), negative("a.g", 1)],
          outcomes: [
            negativeOutcome("a.f", 2, "bad-argument", 1),
            negativeOutcome("a.g", 1, "engine-error"),
          ],
        },
      ],
      {},
    );
    expect(failures.misfires).toEqual([
      "a.f:negative-2 slot 1: raised bad-argument, expected a bad argument #2: raised",
      "a.g:negative-1: raised engine-error, expected a bad argument #1: raised",
    ]);
  });

  test("an accepted ok exemption clears a lenient binding and goes stale once it raises", () => {
    const lenient = { "a.f:negative-2": accepted("ok") };
    const accepts = evaluateProbe(
      [{ backend: "v2", calls: [negative("a.f", 2)], outcomes: [negativeOutcome("a.f", 2, "ok")] }],
      lenient,
    );
    expect(accepts.tooNarrow).toEqual([]);
    expect(accepts.stale).toEqual([]);
    const raises = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [negative("a.f", 2)],
          outcomes: [negativeOutcome("a.f", 2, "bad-argument", 2)],
        },
      ],
      lenient,
    );
    expect(raises.stale).toEqual(["a.f:negative-2: now raises on its slot; delete the exemption"]);
  });
});

function acceptedCall(name: string, slot: number): ProbeCall {
  return {
    name,
    variant: `accepted-${slot}-hash`,
    kind: "go",
    call: `${name}(hash("probe"))`,
    witness: { slot, kind: "hash", binding: "gamesys/src/x.cpp", expect: "ok", declared: true },
  };
}

function acceptedOutcome(
  name: string,
  slot: number,
  result: ProbeOutcome["outcome"],
  raisedAt?: number,
): ProbeOutcome {
  return { ...negativeOutcome(name, slot, result, raisedAt), variant: `accepted-${slot}-hash` };
}

describe("evaluateProbe on accepted calls", () => {
  test("an accepted call ending ok passes", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [acceptedCall("a.f", 1)],
          outcomes: [acceptedOutcome("a.f", 1, "ok")],
        },
      ],
      {},
    );
    expect(Object.values(failures).flat()).toEqual([]);
  });

  test("a bad argument at its own slot is a kind the binding refuses, naming the binding", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [acceptedCall("a.f", 2), acceptedCall("a.g", 1)],
          outcomes: [
            acceptedOutcome("a.f", 2, "bad-argument", 2),
            acceptedOutcome("a.g", 1, "bad-argument"),
          ],
        },
      ],
      {},
    );
    expect(failures.acceptedRefused).toEqual([
      "a.f:accepted-2-hash: gamesys/src/x.cpp refuses a hash in slot 2, a kind the extractor reads as accepted: raised",
      "a.g:accepted-1-hash: gamesys/src/x.cpp refuses a hash in slot 1, a kind the extractor reads as accepted: raised",
    ]);
    expect(failures.misfires).toEqual([]);
    expect(failures.badArguments).toEqual([]);
  });

  test("an engine error, or a bad argument at another slot, misfires", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [acceptedCall("a.f", 2), acceptedCall("a.g", 1)],
          outcomes: [
            acceptedOutcome("a.f", 2, "bad-argument", 1),
            acceptedOutcome("a.g", 1, "engine-error"),
          ],
        },
      ],
      {},
    );
    expect(failures.misfires).toEqual([
      "a.f:accepted-2-hash slot 1: raised bad-argument, expected ok: raised",
      "a.g:accepted-1-hash: raised engine-error, expected ok: raised",
    ]);
    expect(failures.acceptedRefused).toEqual([]);
    expect(failures.unexempted).toEqual([]);
  });

  test("an accepted exemption clears the exact outcome it records; one recording ok is stale", () => {
    const calls = [acceptedCall("a.f", 1), acceptedCall("a.g", 1), acceptedCall("a.h", 1)];
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls,
          outcomes: [
            acceptedOutcome("a.f", 1, "engine-error"),
            acceptedOutcome("a.g", 1, "bad-argument", 1),
            acceptedOutcome("a.h", 1, "ok"),
          ],
        },
      ],
      {
        "a.f:accepted-1-hash": accepted("engine-error", "raised"),
        "a.g:accepted-1-hash": accepted("engine-error", "raised"),
        "a.h:accepted-1-hash": accepted("ok"),
      },
    );
    expect(failures.misfires).toEqual([]);
    expect(failures.acceptedRefused).toEqual([
      "a.g:accepted-1-hash: gamesys/src/x.cpp refuses a hash in slot 1, a kind the extractor reads as accepted: raised",
    ]);
    expect(failures.stale).toEqual([
      "a.g:accepted-1-hash: now ends bad-argument; update or delete the exemption",
      "a.h:accepted-1-hash: ok is the expected outcome; delete the exemption",
    ]);
  });

  test("an accepted call failing like its exempted positive call inherits the exemption", () => {
    const unlinked = "main/probe_go.ts.script:12: attempt to index global 'compute' (a nil value)";
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [call("compute.get_samplers"), acceptedCall("compute.get_samplers", 1)],
          outcomes: [
            outcome("compute.get_samplers", "engine-error", unlinked),
            {
              ...acceptedOutcome("compute.get_samplers", 1, "engine-error"),
              message: unlinked.replace(":12:", ":40:"),
            },
          ],
        },
      ],
      { "compute.get_samplers:required": accepted("engine-error", unlinkedMessage) },
    );
    expect(failures.misfires).toEqual([]);
    expect(failures.unexempted).toEqual([]);
  });
});

describe("evaluateProbe on a negative call its function's exemption covers", () => {
  const unlinked = "main/probe_go.ts.script:12: attempt to index global 'compute' (a nil value)";

  test("a negative call failing like its exempted positive call inherits the exemption", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [call("compute.get_samplers"), negative("compute.get_samplers", 1)],
          outcomes: [
            outcome("compute.get_samplers", "engine-error", unlinked),
            {
              ...negativeOutcome("compute.get_samplers", 1, "engine-error"),
              message: unlinked.replace(":12:", ":40:"),
            },
          ],
        },
      ],
      { "compute.get_samplers:required": accepted("engine-error", unlinkedMessage) },
    );
    expect(failures.misfires).toEqual([]);
    expect(failures.unexempted).toEqual([]);
  });

  test("a different message, or an ok positive call, inherits nothing", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [call("compute.get_samplers"), negative("compute.get_samplers", 1)],
          outcomes: [
            outcome("compute.get_samplers", "engine-error", unlinked),
            { ...negativeOutcome("compute.get_samplers", 1, "engine-error"), message: "other" },
          ],
        },
      ],
      { "compute.get_samplers:required": accepted("engine-error", unlinkedMessage) },
    );
    expect(failures.misfires).toEqual([
      "compute.get_samplers:negative-1: raised engine-error, expected a bad argument #1: other",
    ]);
  });
});

describe("evaluateProbe on an exemption's recorded message", () => {
  const notFound = "main/probe_go.ts.script:7: Could not find component '/nope'";
  const disabled = "main/probe_go.ts.script:7: the component is disabled";
  const badKind = "main/probe_go.ts.script:9: bad argument #1 to 'play' (hash expected, got table)";

  test("an outcome whose message contains the recorded message is exempted", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [call("a.err"), call("a.bad")],
          outcomes: [
            outcome("a.err", "engine-error", notFound),
            { ...outcome("a.bad", "bad-argument", badKind), slot: 1 },
          ],
        },
      ],
      {
        "a.err:required": accepted("engine-error", "Could not find component"),
        "a.bad:required": accepted("bad-argument", "(hash expected, got table)"),
      },
    );
    expect(Object.values(failures).flat()).toEqual([]);
  });

  test("the same outcome under another message fails, naming the key and both messages", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [call("a.err"), call("a.bad")],
          outcomes: [
            outcome("a.err", "engine-error", disabled),
            { ...outcome("a.bad", "bad-argument", badKind), slot: 1 },
          ],
        },
      ],
      {
        "a.err:required": accepted("engine-error", "Could not find component"),
        "a.bad:required": accepted("bad-argument", "(vector3 expected, got table)"),
      },
    );
    expect(failures.stale).toEqual([
      `a.err:required: now raises "${disabled}", not the recorded "Could not find component"; update or delete the exemption`,
      `a.bad:required: now raises "${badKind}", not the recorded "(vector3 expected, got table)"; update or delete the exemption`,
    ]);
    expect(failures.unexempted).toEqual([`a.err:required: ${disabled}`]);
    expect(failures.badArguments).toEqual([`a.bad:required slot 1: ${badKind}`]);
  });

  test("a witness call raising another message than its exemption records misfires", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [acceptedCall("a.f", 1)],
          outcomes: [{ ...acceptedOutcome("a.f", 1, "engine-error"), message: disabled }],
        },
      ],
      { "a.f:accepted-1-hash": accepted("engine-error", "Could not find component") },
    );
    expect(failures.stale).toEqual([
      `a.f:accepted-1-hash: now raises "${disabled}", not the recorded "Could not find component"; update or delete the exemption`,
    ]);
    expect(failures.misfires).toEqual([
      `a.f:accepted-1-hash: raised engine-error, expected ok: ${disabled}`,
    ]);
  });

  test("a negative call inherits nothing from an exemption whose message no longer matches", () => {
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [call("a.f"), negative("a.f", 1)],
          outcomes: [
            outcome("a.f", "engine-error", disabled),
            { ...negativeOutcome("a.f", 1, "engine-error"), message: disabled },
          ],
        },
      ],
      { "a.f:required": accepted("engine-error", "Could not find component") },
    );
    expect(failures.misfires).toEqual([
      `a.f:negative-1: raised engine-error, expected a bad argument #1: ${disabled}`,
    ]);
  });
});

describe("evaluateProbe on index probes", () => {
  test("an index probe that raises is an index semantics failure, not an engine error", () => {
    const probe: ProbeCall = {
      name: "go.set",
      variant: "index-options-index",
      kind: "go",
      call: "{}",
      index: "go.set:param:options:index",
    };
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [probe],
          outcomes: [
            {
              name: "go.set",
              variant: "index-options-index",
              outcome: "engine-error",
              message: "{ index: 0 } missed the first element",
            },
          ],
        },
      ],
      {},
    );
    expect(failures.indexSemantics).toEqual([
      "go.set:index-options-index (go.set:param:options:index): { index: 0 } missed the first element",
    ]);
    expect(failures.unexempted).toEqual([]);
  });
});

describe("evaluateProbe on returns", () => {
  test("an ok positive call whose values differ from its declared returns fails", () => {
    const returning: ProbeCall = {
      ...call("go.get_id"),
      returns: { kinds: [["hash"]], variadic: false },
    };
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [returning],
          outcomes: [{ ...outcome("go.get_id", "ok"), returns: ["number"] }],
        },
      ],
      {},
    );
    expect(failures.returnKinds).toEqual(["go.get_id:required: value 1 is number, declared hash"]);
  });
});

describe("evaluateProbe on property writes and received messages", () => {
  test("a set of a readonly property must raise, and one the engine accepts fails", () => {
    const set = (name: string): ProbeCall => ({ ...call(name, "set"), readonlySet: true });
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [set("sprite.Properties.a"), set("sprite.Properties.b")],
          outcomes: [
            { ...outcome("sprite.Properties.a", "ok"), variant: "set" },
            { ...outcome("sprite.Properties.b", "engine-error", "read only"), variant: "set" },
          ],
        },
      ],
      {},
    );
    expect(failures.writableReadonly).toEqual([
      "sprite.Properties.a:set: the engine accepts a write to a property declared readonly",
    ]);
    expect(failures.unexempted).toEqual([]);
  });

  test("an exemption on a write to a readonly property clears nothing and is stale", () => {
    const set: ProbeCall = { ...call("sprite.Properties.b", "set"), readonlySet: true };
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [set],
          outcomes: [
            { ...outcome("sprite.Properties.b", "engine-error", "read only"), variant: "set" },
          ],
        },
      ],
      { "sprite.Properties.b:set": accepted("engine-error", "read only") },
    );
    expect(failures.stale).toEqual([
      "sprite.Properties.b:set: a write to a readonly property must raise, so no exemption applies; delete the exemption",
    ]);
  });

  test("an incoming message the probe project does not trigger may go unreported", () => {
    const incoming = (id: string, triggered: boolean): ProbeCall => ({
      ...call(`message.${id}`, "receive"),
      message: { id, direction: "incoming", triggered },
    });
    const failures = evaluateProbe(
      [
        {
          backend: "v2",
          calls: [incoming("proxy_loaded", true), incoming("ray_cast_missed", false)],
          outcomes: [],
        },
      ],
      {},
    );
    expect(failures.unreported).toEqual([
      "message.proxy_loaded:receive: no outcome; the script died before any call reported",
    ]);
  });
});

describe("parseExemptions", () => {
  const valid: Exemption = {
    outcome: "engine-error",
    verdict: "accepted",
    reason: "engine",
    message: "Could not find",
  };
  const ok = { outcome: "ok", verdict: "accepted", reason: "lenient binding" };

  function parseEntry(entry: unknown): () => unknown {
    return () => parseExemptions(JSON.stringify({ "a.call:required": entry }));
  }

  test("a valid file round-trips to the same record", () => {
    const record: Record<string, Exemption> = {
      "a.call:required": valid,
      "b.call:optional@v3": { ...valid, verdict: "open" },
      "c.call:negative-1": { outcome: "ok", verdict: "accepted", reason: "lenient binding" },
    };
    expect(parseExemptions(JSON.stringify(record))).toEqual(record);
  });

  test.each([
    ["verdict Accepted", { ...valid, verdict: "Accepted" }],
    ["verdict missing", { outcome: valid.outcome, reason: valid.reason }],
    ["outcome denied", { ...valid, outcome: "denied" }],
    ["empty reason", { ...valid, reason: "" }],
    ["blank reason", { ...valid, reason: "   " }],
    ["extra field", { ...valid, note: "x" }],
    ["string entry", "accepted"],
  ])("rejects an entry with %s, naming its key", (_label, entry) => {
    expect(parseEntry(entry)).toThrow(ExemptionValidationError);
    expect(parseEntry(entry)).toThrow("a.call:required");
  });

  test.each([
    ["an engine-error exemption without a message", { ...valid, message: undefined }],
    [
      "a bad-argument exemption without a message",
      { ...valid, outcome: "bad-argument", message: undefined },
    ],
    ["an empty message", { ...valid, message: "" }],
    ["a blank message", { ...valid, outcome: "bad-argument", message: "  " }],
    ["a message that is not a string", { ...valid, message: 3 }],
  ])("rejects %s, naming its key", (_label, entry) => {
    expect(parseEntry(entry)).toThrow(ExemptionValidationError);
    expect(parseEntry(entry)).toThrow("a.call:required");
    expect(parseEntry(entry)).toThrow("message");
  });

  test("rejects a message on an ok exemption, naming its key", () => {
    expect(parseEntry(ok)).not.toThrow();
    expect(parseEntry({ ...ok, message: "raised" })).toThrow(ExemptionValidationError);
    expect(parseEntry({ ...ok, message: "raised" })).toThrow("a.call:required");
    expect(parseEntry({ ...ok, message: "raised" })).toThrow("message");
  });

  test("rejects a top level that is not an object", () => {
    expect(() => parseExemptions(JSON.stringify([valid]))).toThrow(ExemptionValidationError);
  });

  function parseKey(key: string, entry: unknown = valid): () => unknown {
    return () => parseExemptions(JSON.stringify({ [key]: entry }));
  }

  test.each(["b2d.shape.SHAPE_TYPE_CAPSULE:constant", "b2d.joint.JOINT_TYPE_GEAR:constant@v3"])(
    "accepts an engine error for %s, which the other Box2D backend leaves absent",
    (key) => {
      expect(parseExemptions(JSON.stringify({ [key]: valid }))).toEqual({ [key]: valid });
    },
  );

  test.each([
    "gui.PIVOT_N:constant",
    "render.RENDER_TARGET_DEFAULT:constant",
    "graphics.TEXTURE_FORMAT_RGB16F:constant",
    "material.CONSTANT_TYPE_VIEW:constant",
  ])("rejects an exemption for the ordinary constant %s, naming its key", (key) => {
    expect(parseKey(key)).toThrow(ExemptionValidationError);
    expect(parseKey(key)).toThrow(key);
  });

  test.each(["b2d.body.B2_DYNAMIC_BODY:constant", "b2d.body.B2_DYNAMIC_BODY:constant@v3"])(
    "rejects %s, a constant both Box2D backends register, naming its key",
    (key) => {
      expect(parseKey(key)).toThrow(ExemptionValidationError);
      expect(parseKey(key)).toThrow(key);
    },
  );

  test.each([
    ["b2d.joint.JOINT_TYPE_GEAR:constant", "v2"],
    ["b2d.shape.SHAPE_TYPE_CAPSULE:constant@v3", "v3"],
  ])("rejects %s in the pass whose backend registers it", (key, backend) => {
    expect(parseKey(key)).toThrow(ExemptionValidationError);
    expect(parseKey(key)).toThrow(key);
    expect(parseKey(key)).toThrow(`the ${backend} backend registers it`);
  });

  test("rejects every constant both Box2D backends register, in either pass", () => {
    const shared = [...box2dConstantBackends(probeTarget().id)]
      .filter(([, backends]) => backends.size === 2)
      .map(([fqn]) => fqn);
    expect(shared).toContain("b2d.body.B2_DYNAMIC_BODY");
    const accepted = shared
      .flatMap((fqn) => [`${fqn}:constant`, `${fqn}:constant@v3`])
      .filter((key) => {
        try {
          parseKey(key)();
          return true;
        } catch {
          return false;
        }
      });
    expect(accepted).toEqual([]);
  });

  test("rejects a constant exemption for an unknown backend, naming its key", () => {
    const key = "b2d.joint.JOINT_TYPE_GEAR:constant@v4";
    expect(parseKey(key)).toThrow(ExemptionValidationError);
    expect(parseKey(key)).toThrow(key);
  });

  test.each([
    ["ok", ok],
    ["bad-argument", { ...valid, outcome: "bad-argument" }],
  ])("rejects a Box2D constant exemption recording %s", (_result, entry) => {
    const key = "b2d.shape.SHAPE_TYPE_CAPSULE:constant";
    expect(parseKey(key, entry)).toThrow(ExemptionValidationError);
    expect(parseKey(key, entry)).toThrow(key);
    expect(parseKey(key, entry)).toThrow("a constant exemption records engine-error");
  });
});

describe("committed probe-exemptions.json", () => {
  test("records only accepted exemptions", () => {
    const verdicts = new Set(Object.values(readExemptions()).map((e) => e.verdict));
    expect([...verdicts]).toEqual(["accepted"]);
  });
});
