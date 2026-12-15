import { describe, expect, test } from "bun:test";
import { bindingEvidenceFor } from "../scripts/binding-pin";
import { EXTENSION_GOLDEN_MANIFEST } from "../scripts/extension-goldens";
import { loadApiTargets, MODULE_MANIFEST, VERSIONED_MODULE_MANIFEST } from "../scripts/regen";
import { vendoredTargets } from "../scripts/sync-engine-bindings";
import {
  MISFILED_DECLARATIONS,
  RETURN_FIELD_OPTIONALITY_CORRECTIONS,
  RETURN_TYPE_CORRECTIONS,
  type ReturnFieldOptionalityCorrection,
  type ReturnTypeCorrection,
} from "./emit-dts";
import { pinEvidenceKey } from "./engine-pin";
import { type ProvenanceSurface, retainedSurfaces } from "./optional-correction-provenance";
import {
  fieldCorrectionProvenance,
  returnCorrectionProvenance,
  unfiledDeclarations,
} from "./return-correction-provenance";

// `<element>:<kind>:<slot>:<field>`, the key shape both correction tables and
// `TABLE_FIELD_TYPE_OVERRIDES` use.
function splitFieldKey(key: string): {
  element: string;
  kind: string;
  slot: string;
  field: string;
} {
  const parts = key.split(":");
  if (parts.length !== 4) throw new Error(`malformed field-optionality key ${key}`);
  const [element, kind, slot, field] = parts as [string, string, string, string];
  return { element, kind, slot, field };
}

interface FakeReturn {
  readonly name?: string;
  readonly types?: readonly string[];
  readonly doc?: string;
}

interface FakeElement {
  readonly name: string;
  readonly returnvalues: readonly FakeReturn[];
}

// Raw ref-doc shape, so the fabricated inputs and the vendored fixtures enter
// the provenance functions through the same reader.
function surface(
  target: string,
  namespace: string,
  elements: readonly FakeElement[],
): ProvenanceSurface {
  return {
    target,
    namespace,
    doc: {
      info: { namespace, brief: "", description: "" },
      elements: elements.map((element) => ({
        type: "FUNCTION",
        name: element.name,
        returnvalues: element.returnvalues.map((slot) => ({
          name: "",
          doc: "",
          types: ["table"],
          ...slot,
        })),
      })),
    },
  };
}

const ADDRESS = "sys.get_ifaddrs:return:ifaddrs:address";
const ADDRESS_CORRECTION: ReturnFieldOptionalityCorrection = {
  upstream: ["string"],
  evidence: "might be nil if not available.",
};
const ADDRESS_ENTRIES: readonly [string, ReturnFieldOptionalityCorrection][] = [
  [ADDRESS, ADDRESS_CORRECTION],
];

const NEEDS_CORRECTION =
  '<span class="type">string</span> IP address. <span class="icon-attention"></span> might be <code>nil</code> if not available.';
const EVIDENCE_GONE = '<span class="type">string</span> IP address.';
const NIL_IN_TYPE_SPAN =
  '<span class="type">string | nil</span> IP address. <span class="icon-attention"></span> might be <code>nil</code> if not available.';
const RETYPED_STILL_NEEDED =
  '<span class="type">number</span> IP address. <span class="icon-attention"></span> might be <code>nil</code> if not available.';
const RETYPED_AND_RESOLVED = '<span class="type">number</span> IP address.';

function ifaddrs(addressDd: string | undefined): FakeElement {
  const fields = ['<dt><code>name</code></dt>\n<dd><span class="type">string</span> Name</dd>'];
  if (addressDd !== undefined) {
    fields.push(`<dt><code>address</code></dt>\n<dd>${addressDd}</dd>`);
  }
  return {
    name: "sys.get_ifaddrs",
    returnvalues: [
      {
        name: "ifaddrs",
        types: ["table"],
        doc: `an array of tables.\n<dl>\n${fields.join("\n")}\n</dl>`,
      },
    ],
  };
}

const GET_BODY = "b2d.get_body";
const GET_BODY_CORRECTION: ReturnTypeCorrection = {
  ts: 'Opaque<"b2Body"> | undefined',
  upstream: ["b2Body"],
  reason: "the body if successful. Otherwise nil.",
};
const GET_BODY_ENTRIES: readonly [string, ReturnTypeCorrection][] = [
  [GET_BODY, GET_BODY_CORRECTION],
];

function getBody(types: readonly string[], doc: string): FakeElement {
  return { name: "b2d.get_body", returnvalues: [{ name: "body", types, doc }] };
}

const BODY_REASON = "the body if successful. Otherwise nil.";

describe("per-target provenance — mixed-version inputs", () => {
  test("an older target that still documents the gate keeps the field correction alive", () => {
    const old = surface("old", "sys", [ifaddrs(NEEDS_CORRECTION)]);
    const fixed = surface("new", "sys", [ifaddrs(EVIDENCE_GONE)]);
    expect(fieldCorrectionProvenance(ADDRESS_ENTRIES, [old, fixed])).toEqual([
      {
        key: ADDRESS,
        sightedIn: ["new", "old"],
        neededBy: ["old"],
        resolvedIn: ["new"],
        missingFieldIn: [],
        typeDrift: [],
      },
    ]);
  });

  test("a nil token in the field's type span resolves it the same as the prose going", () => {
    const nilTyped = surface("newNil", "sys", [ifaddrs(NIL_IN_TYPE_SPAN)]);
    expect(fieldCorrectionProvenance(ADDRESS_ENTRIES, [nilTyped])).toEqual([
      {
        key: ADDRESS,
        sightedIn: ["newNil"],
        neededBy: [],
        resolvedIn: ["newNil"],
        missingFieldIn: [],
        typeDrift: [],
      },
    ]);
  });

  test("a field correction is deletable only once no retained target needs it", () => {
    const old = surface("old", "sys", [ifaddrs(NEEDS_CORRECTION)]);
    const fixed = surface("new", "sys", [ifaddrs(EVIDENCE_GONE)]);
    const nilTyped = surface("newNil", "sys", [ifaddrs(NIL_IN_TYPE_SPAN)]);
    const resolvedOnly = fieldCorrectionProvenance(ADDRESS_ENTRIES, [fixed, nilTyped])[0];
    expect(resolvedOnly?.neededBy).toEqual([]);
    expect(resolvedOnly?.sightedIn).toEqual(["new", "newNil"]);
    expect(fieldCorrectionProvenance(ADDRESS_ENTRIES, [fixed, nilTyped, old])[0]?.neededBy).toEqual(
      ["old"],
    );
  });

  test("a target needing the correction anywhere needs it despite a resolved declaration", () => {
    const mixed = surface("mixed", "sys", [ifaddrs(EVIDENCE_GONE), ifaddrs(NEEDS_CORRECTION)]);
    expect(fieldCorrectionProvenance(ADDRESS_ENTRIES, [mixed])).toEqual([
      {
        key: ADDRESS,
        sightedIn: ["mixed"],
        neededBy: ["mixed"],
        resolvedIn: [],
        missingFieldIn: [],
        typeDrift: [],
      },
    ]);
  });

  test("the field type pin binds where the correction is needed and nowhere else", () => {
    const retyped = surface("retyped", "sys", [ifaddrs(RETYPED_STILL_NEEDED)]);
    expect(fieldCorrectionProvenance(ADDRESS_ENTRIES, [retyped])[0]).toEqual({
      key: ADDRESS,
      sightedIn: ["retyped"],
      neededBy: ["retyped"],
      resolvedIn: [],
      missingFieldIn: [],
      typeDrift: ["retyped: pinned string, found number"],
    });

    const retypedAndResolved = surface("retypedNew", "sys", [ifaddrs(RETYPED_AND_RESOLVED)]);
    expect(fieldCorrectionProvenance(ADDRESS_ENTRIES, [retypedAndResolved])[0]).toEqual({
      key: ADDRESS,
      sightedIn: ["retypedNew"],
      neededBy: [],
      resolvedIn: ["retypedNew"],
      missingFieldIn: [],
      typeDrift: [],
    });
  });

  test("a field gone from a slot the target still declares is a hard failure, never a resolution", () => {
    const dropped = surface("dropped", "sys", [ifaddrs(undefined)]);
    expect(fieldCorrectionProvenance(ADDRESS_ENTRIES, [dropped])[0]).toEqual({
      key: ADDRESS,
      sightedIn: ["dropped"],
      neededBy: [],
      resolvedIn: [],
      missingFieldIn: ["dropped"],
      typeDrift: [],
    });
  });

  // Verbatim 1.13.2 shape: the slot names a STRUCT and the field lives in its
  // members, with `?` on the name for an optional one.
  function structReturn(target: string, addressMember: string): ProvenanceSurface {
    const doc = surface(target, "sys", [
      {
        name: "sys.get_ifaddrs",
        returnvalues: [
          { name: "ifaddrs", types: ["sys.interface_info[]"], doc: "network interfaces" },
        ],
      },
    ]).doc as { elements: unknown[] };
    doc.elements.push({
      type: "STRUCT",
      name: "sys.interface_info",
      members: [
        { name: "name", doc: "Interface name.", type: "string" },
        { name: addressMember, doc: "IP address, when available.", type: "string" },
      ],
    });
    return { target, namespace: "sys", doc };
  }

  test("a field the slot's struct marks optional is resolved there", () => {
    expect(
      fieldCorrectionProvenance(ADDRESS_ENTRIES, [structReturn("new", "address?")])[0],
    ).toEqual({
      key: ADDRESS,
      sightedIn: ["new"],
      neededBy: [],
      resolvedIn: ["new"],
      missingFieldIn: [],
      typeDrift: [],
    });
  });

  test("a field the slot's struct declares required is still a hard failure", () => {
    expect(
      fieldCorrectionProvenance(ADDRESS_ENTRIES, [structReturn("new", "address")])[0]
        ?.missingFieldIn,
    ).toEqual(["new"]);
  });

  test("a field key no surface declares stays visible with no sighting", () => {
    const old = surface("old", "sys", [ifaddrs(NEEDS_CORRECTION)]);
    const noElement = "sys.no_such_function:return:ifaddrs:address";
    const noSlot = "sys.get_ifaddrs:return:nope:address";
    expect(
      fieldCorrectionProvenance(
        [
          [noElement, ADDRESS_CORRECTION],
          [noSlot, ADDRESS_CORRECTION],
        ],
        [old],
      ).map((entry) => entry.sightedIn),
    ).toEqual([[], []]);
  });

  test("an older target that still contradicts the declared return keeps the type correction alive", () => {
    const old = surface("old", "b2d", [getBody(["b2Body"], BODY_REASON)]);
    const fixed = surface("new", "b2d", [getBody(["b2Body", "nil"], BODY_REASON)]);
    expect(returnCorrectionProvenance(GET_BODY_ENTRIES, [old, fixed])).toEqual([
      {
        key: GET_BODY,
        sightedIn: ["new", "old"],
        neededBy: ["old"],
        resolvedIn: ["new"],
        unboundIn: [],
        driftedIn: [],
        typeDrift: [],
      },
    ]);
  });

  test("a target that keeps the tokens but drops the contradicting prose resolves it too", () => {
    const proseGone = surface("proseGone", "b2d", [getBody(["b2Body"], "the body.")]);
    expect(returnCorrectionProvenance(GET_BODY_ENTRIES, [proseGone])).toEqual([
      {
        key: GET_BODY,
        sightedIn: ["proseGone"],
        neededBy: [],
        resolvedIn: ["proseGone"],
        unboundIn: [],
        driftedIn: [],
        typeDrift: [],
      },
    ]);
  });

  test("a retyped return is drift, not a resolution", () => {
    const retyped = surface("retyped", "b2d", [getBody(["b2BodyId"], BODY_REASON)]);
    expect(returnCorrectionProvenance(GET_BODY_ENTRIES, [retyped])).toEqual([
      {
        key: GET_BODY,
        sightedIn: ["retyped"],
        neededBy: [],
        resolvedIn: [],
        unboundIn: [],
        driftedIn: ["retyped"],
        typeDrift: ["retyped: pinned b2Body, found b2BodyId"],
      },
    ]);
  });

  test("a retype the prose no longer contradicts is still drift", () => {
    const retyped = surface("retypedNew", "b2d", [getBody(["b2BodyId"], "the body.")]);
    expect(returnCorrectionProvenance(GET_BODY_ENTRIES, [retyped])).toEqual([
      {
        key: GET_BODY,
        sightedIn: ["retypedNew"],
        neededBy: [],
        resolvedIn: [],
        unboundIn: [],
        driftedIn: ["retypedNew"],
        typeDrift: ["retypedNew: pinned b2Body, found b2BodyId"],
      },
    ]);
  });

  test("a nil token beside a changed base does not resolve it", () => {
    const retypedNil = surface("retypedNil", "b2d", [getBody(["b2BodyId", "nil"], BODY_REASON)]);
    expect(returnCorrectionProvenance(GET_BODY_ENTRIES, [retypedNil])).toEqual([
      {
        key: GET_BODY,
        sightedIn: ["retypedNil"],
        neededBy: [],
        resolvedIn: [],
        unboundIn: [],
        driftedIn: ["retypedNil"],
        typeDrift: ["retypedNil: pinned b2Body, found b2BodyId|nil"],
      },
    ]);
  });

  test("the pinned base plus nil still resolves, whatever the token order", () => {
    const nilFirst = surface("nilFirst", "b2d", [getBody(["nil", "b2Body"], BODY_REASON)]);
    expect(returnCorrectionProvenance(GET_BODY_ENTRIES, [nilFirst])).toEqual([
      {
        key: GET_BODY,
        sightedIn: ["nilFirst"],
        neededBy: [],
        resolvedIn: ["nilFirst"],
        unboundIn: [],
        driftedIn: [],
        typeDrift: [],
      },
    ]);
  });

  test("drift outranks a needed declaration in the same target", () => {
    const mixed = surface("mixed", "b2d", [
      getBody(["b2Body"], BODY_REASON),
      getBody(["b2BodyId"], BODY_REASON),
    ]);
    expect(returnCorrectionProvenance(GET_BODY_ENTRIES, [mixed])).toEqual([
      {
        key: GET_BODY,
        sightedIn: ["mixed"],
        neededBy: [],
        resolvedIn: [],
        unboundIn: [],
        driftedIn: ["mixed"],
        typeDrift: ["mixed: pinned b2Body, found b2BodyId"],
      },
    ]);
  });

  test("recording a drifted target cannot clear it", () => {
    const old = surface("old", "b2d", [getBody(["b2Body"], BODY_REASON)]);
    const retyped = surface("retyped", "b2d", [getBody(["b2BodyId"], BODY_REASON)]);
    const provenance = returnCorrectionProvenance(GET_BODY_ENTRIES, [old, retyped]);
    expect(provenance[0]?.driftedIn).toEqual(["retyped"]);
    expect(provenance[0]?.resolvedIn).toEqual([]);
    expect(resolvedUpstreamDrift(provenance, { [GET_BODY]: ["retyped"] })).not.toEqual([]);
  });

  test("a return-type correction is deletable only once no retained target needs it", () => {
    const old = surface("old", "b2d", [getBody(["b2Body"], BODY_REASON)]);
    const fixed = surface("new", "b2d", [getBody(["b2Body", "nil"], BODY_REASON)]);
    const proseGone = surface("proseGone", "b2d", [getBody(["b2Body"], "the body.")]);
    expect(returnCorrectionProvenance(GET_BODY_ENTRIES, [fixed, proseGone])[0]?.neededBy).toEqual(
      [],
    );
    expect(
      returnCorrectionProvenance(GET_BODY_ENTRIES, [fixed, proseGone, old])[0]?.neededBy,
    ).toEqual(["old"]);
  });

  test("a return key no surface declares stays visible with no sighting", () => {
    const old = surface("old", "b2d", [getBody(["b2Body"], BODY_REASON)]);
    expect(
      returnCorrectionProvenance([["b2d.no_such_function", GET_BODY_CORRECTION]], [old]),
    ).toEqual([
      {
        key: "b2d.no_such_function",
        sightedIn: [],
        neededBy: [],
        resolvedIn: [],
        unboundIn: [],
        driftedIn: [],
        typeDrift: [],
      },
    ]);
  });
});

describe("slot-scoped return correction provenance", () => {
  const entries: readonly [string, ReturnTypeCorrection][] = [
    [
      "gui.new_texture",
      { ts: "number | undefined", upstream: ["number"], reason: "if unsuccessful", slot: "code" },
    ],
  ];

  function newTexture(codeTypes: readonly string[], codeDoc: string): FakeElement {
    return {
      name: "gui.new_texture",
      returnvalues: [
        { name: "success", types: ["boolean"], doc: "texture creation was successful" },
        { name: "code", types: codeTypes, doc: codeDoc },
      ],
    };
  }

  test("pins and reads the named value, not the first one", () => {
    const needed = surface("t", "gui", [newTexture(["number"], "a code if unsuccessful")]);
    expect(returnCorrectionProvenance(entries, [needed])[0]).toMatchObject({
      neededBy: ["t"],
      typeDrift: [],
    });
    const fixed = surface("t", "gui", [newTexture(["number", "nil"], "a code if unsuccessful")]);
    expect(returnCorrectionProvenance(entries, [fixed])[0]).toMatchObject({
      neededBy: [],
      resolvedIn: ["t"],
    });
  });
});

describe("binding-pinned return correction provenance", () => {
  const CREATE = "factory.create";
  const BINDING = {
    file: "gamesys/src/gamesys/scripts/script_factory.cpp",
    cFunction: "FactoryComp_Create",
    contains: "lua_pushnil(L);",
  };
  const entries: readonly [string, ReturnTypeCorrection][] = [
    [
      CREATE,
      {
        nullable: true,
        upstream: ["hash"],
        reason: "script_factory.cpp:FactoryComp_Create pushes nil when the spawn fails",
        binding: BINDING,
      },
    ],
  ];
  const holds = new Map([["bound", new Set([pinEvidenceKey("RETURN_TYPE_CORRECTIONS", CREATE)])]]);

  function create(types: readonly string[]): FakeElement {
    return {
      name: CREATE,
      returnvalues: [{ name: "id", types, doc: "the id of the spawned game object" }],
    };
  }

  test("needed where the pin holds and the tokens match, whatever the prose says", () => {
    const bound = surface("bound", "factory", [create(["hash"])]);
    expect(returnCorrectionProvenance(entries, [bound], holds)).toEqual([
      {
        key: CREATE,
        sightedIn: ["bound"],
        neededBy: ["bound"],
        resolvedIn: [],
        unboundIn: [],
        driftedIn: [],
        typeDrift: [],
      },
    ]);
  });

  test("drift where the tokens no longer match the pin", () => {
    const retyped = surface("bound", "factory", [create(["number"])]);
    expect(returnCorrectionProvenance(entries, [retyped], holds)[0]).toMatchObject({
      neededBy: [],
      unboundIn: [],
      driftedIn: ["bound"],
      typeDrift: ["bound: pinned hash, found number"],
    });
  });

  test("unbound, not drift, where the binding lacks the pin and the tokens changed", () => {
    const unpinned = surface("unpinned", "factory", [create(["number"])]);
    const evidence = new Map([...holds, ["unpinned", new Set<string>()]]);
    expect(returnCorrectionProvenance(entries, [unpinned], evidence)).toEqual([
      {
        key: CREATE,
        sightedIn: ["unpinned"],
        neededBy: [],
        resolvedIn: [],
        unboundIn: ["unpinned"],
        driftedIn: [],
        typeDrift: [],
      },
    ]);
  });

  test("unbound where the target's binding does not show the pin", () => {
    const bound = surface("bound", "factory", [create(["hash"])]);
    const unpinned = surface("unpinned", "factory", [create(["hash"])]);
    const evidence = new Map([...holds, ["unpinned", new Set<string>()]]);
    expect(returnCorrectionProvenance(entries, [bound, unpinned], evidence)[0]).toMatchObject({
      neededBy: ["bound"],
      resolvedIn: [],
      unboundIn: ["unpinned"],
    });
  });

  test("a target with no evidence at all is unbound, never needed", () => {
    const bound = surface("bound", "factory", [create(["hash"])]);
    expect(returnCorrectionProvenance(entries, [bound])[0]).toMatchObject({
      neededBy: [],
      unboundIn: ["bound"],
    });
  });

  test("resolved where upstream already declares the nil", () => {
    const fixed = surface("bound", "factory", [create(["hash", "nil"])]);
    expect(returnCorrectionProvenance(entries, [fixed], holds)[0]).toMatchObject({
      neededBy: [],
      resolvedIn: ["bound"],
      unboundIn: [],
    });
  });

  test("a non-nullable correction resolves once upstream drops the nil", () => {
    const HEADER = "image.get_astc_header";
    const header: readonly [string, ReturnTypeCorrection][] = [
      [
        HEADER,
        {
          nullable: false,
          upstream: ["image.astc_header", "nil"],
          reason: "raises instead of returning nil",
          binding: {
            file: "gamesys/src/gamesys/scripts/script_image.cpp",
            cFunction: "Image_GetAstcHeader",
            lacks: "lua_pushnil(L);",
          },
        },
      ],
    ];
    const evidence = new Map([["t", new Set([pinEvidenceKey("RETURN_TYPE_CORRECTIONS", HEADER)])]]);
    const returning = (types: readonly string[]) =>
      surface("t", "image", [{ name: HEADER, returnvalues: [{ name: "header", types }] }]);
    expect(
      returnCorrectionProvenance(header, [returning(["image.astc_header", "nil"])], evidence)[0],
    ).toMatchObject({ neededBy: ["t"], resolvedIn: [] });
    expect(
      returnCorrectionProvenance(header, [returning(["image.astc_header"])], evidence)[0],
    ).toMatchObject({ neededBy: [], resolvedIn: ["t"] });
  });

  test("a replacing correction stays needed where the pin holds, nil or not", () => {
    const RAYCAST = "physics.raycast";
    const raycast: readonly [string, ReturnTypeCorrection][] = [
      [
        RAYCAST,
        {
          ts: "{ group: Hash } | undefined",
          upstream: ["table", "nil"],
          reason: "pushes each hit without a request_id",
          binding: {
            file: "gamesys/src/gamesys/scripts/script_physics.cpp",
            cFunction: "Physics_RayCast",
            lacks: '"request_id"',
          },
        },
      ],
    ];
    const evidence = new Map([
      ["t", new Set([pinEvidenceKey("RETURN_TYPE_CORRECTIONS", RAYCAST)])],
    ]);
    const returning = (types: readonly string[]) =>
      surface("t", "physics", [{ name: RAYCAST, returnvalues: [{ name: "result", types }] }]);
    expect(
      returnCorrectionProvenance(raycast, [returning(["table", "nil"])], evidence)[0],
    ).toMatchObject({ neededBy: ["t"], resolvedIn: [], driftedIn: [] });
    expect(
      returnCorrectionProvenance(raycast, [returning(["physics.hit", "nil"])], evidence)[0],
    ).toMatchObject({ neededBy: [], resolvedIn: [], driftedIn: ["t"] });
  });
});

describe("misfiled declaration provenance", () => {
  const misfiled = {
    name: "b2d.body.get_world_center",
    returnvalues: [{ name: "angle", types: ["number"] }],
  };
  const own = {
    name: "b2d.body.get_world_center",
    returnvalues: [{ name: "center", types: ["vector3"] }],
  };
  const key = "b2d.body.get_world_center:angle";

  test("a key is unfiled once no target declares the misfiled return", () => {
    expect(unfiledDeclarations([key], [surface("t", "b2d.body", [own, misfiled])])).toEqual([]);
    expect(unfiledDeclarations([key], [surface("t", "b2d.body", [own])])).toEqual([key]);
  });

  test("every committed entry is still filed by some retained target", () => {
    // A red here means upstream dropped or moved the misfiled declaration:
    // delete the MISFILED_DECLARATIONS entry.
    expect(unfiledDeclarations([...MISFILED_DECLARATIONS.keys()], SURFACES)).toEqual([]);
  });
});

const DEFAULT_TARGET = loadApiTargets().find((candidate) => candidate.default === true);
if (!DEFAULT_TARGET) throw new Error("api-targets.json: no default target");

// Every runtime module regen emits, in the default target and every older
// generated one, plus the extension goldens `resolve` reproduces, since both
// correction tables are global and reach them all.
const SURFACES = retainedSurfaces(
  DEFAULT_TARGET.id,
  MODULE_MANIFEST,
  VERSIONED_MODULE_MANIFEST,
  EXTENSION_GOLDEN_MANIFEST,
);

// The binding-pinned keys whose pin holds in each vendored target's engine
// source; a surface absent here shows no binding evidence.
const BINDING_EVIDENCE = new Map(
  vendoredTargets().map((target) => [target.id, bindingEvidenceFor(target)] as const),
);

// Corrections some retained target already documents correctly while an older
// one still needs them, each with the targets that resolved it. An upstream fix
// in one target lands here instead of deleting a correction older targets still
// pay for.
const FIELD_CORRECTIONS_RESOLVED_UPSTREAM: Record<string, readonly string[]> = {
  "sys.get_ifaddrs:return:ifaddrs:address": [
    "defold-1.13.2",
    "defold-1.14.0",
    "defold-1.14.1",
    "defold-1.14.2",
  ],
  "sys.get_ifaddrs:return:ifaddrs:mac": [
    "defold-1.13.2",
    "defold-1.14.0",
    "defold-1.14.1",
    "defold-1.14.2",
  ],
};
const RETURN_CORRECTIONS_RESOLVED_UPSTREAM: Record<string, readonly string[]> = {
  "b2d.body.get_name": ["defold-1.13.2", "defold-1.14.0", "defold-1.14.1", "defold-1.14.2"],
  "b2d.body.get_next": ["defold-1.13.2", "defold-1.14.0", "defold-1.14.1", "defold-1.14.2"],
  "b2d.get_body": ["defold-1.13.2", "defold-1.14.0", "defold-1.14.1", "defold-1.14.2"],
  "b2d.get_world": ["defold-1.13.2", "defold-1.14.0", "defold-1.14.1", "defold-1.14.2"],
};

// Return corrections a retained target retypes and fixes in the same change: its
// new tokens declare the `nil` and a precise type, so the pin gate leaves the
// correction inert there and that target emits upstream's type. Each pair is
// checked by hand against the target's emit; a retype that still gets the slot
// wrong gains a `retypedUpstream` pin instead.
const RETURN_CORRECTIONS_RETYPED_FIXED: Record<string, readonly string[]> = {
  "b2d.shape.ray_cast": ["defold-1.13.2", "defold-1.14.0", "defold-1.14.1", "defold-1.14.2"],
  "b2d.world.cast_ray_closest": [
    "defold-1.13.2",
    "defold-1.14.0",
    "defold-1.14.1",
    "defold-1.14.2",
  ],
  "gui.new_texture": ["defold-1.13.2", "defold-1.14.0", "defold-1.14.1", "defold-1.14.2"],
};

interface LifecycleVerdict {
  readonly key: string;
  readonly neededBy: readonly string[];
  readonly resolvedIn: readonly string[];
}

// Both classes record the same two-way fact, so they share the comparison: a
// still-needed correction whose resolved set is not the recorded one reds,
// naming both sets and both outcomes.
function resolvedUpstreamDrift(
  provenance: readonly LifecycleVerdict[],
  recorded: Record<string, readonly string[]>,
): string[] {
  const needed = provenance.filter((entry) => entry.neededBy.length > 0);
  const keys = new Set([
    ...needed.filter((entry) => entry.resolvedIn.length > 0).map((entry) => entry.key),
    ...Object.keys(recorded),
  ]);
  const drift: string[] = [];
  for (const key of keys) {
    const entry = needed.find((candidate) => candidate.key === key);
    const resolvedIn = entry?.resolvedIn ?? [];
    if (resolvedIn.join("\n") === [...(recorded[key] ?? [])].sort().join("\n")) continue;
    drift.push(
      `${key}: already documented in ${resolvedIn.join(", ")}, still needed by ${(entry?.neededBy ?? []).join(", ")} — record it; delete the correction once no retained target needs it`,
    );
  }
  return drift;
}

describe("return field-optionality correction provenance", () => {
  const entries = [...RETURN_FIELD_OPTIONALITY_CORRECTIONS.entries()];
  const provenance = fieldCorrectionProvenance(entries, SURFACES);

  test("the correction set is non-empty and every entry names a return slot", () => {
    expect(entries.length).toBeGreaterThan(0);
    const misKeyed = entries
      .filter(([key]) => splitFieldKey(key).kind !== "return")
      .map(([key]) => key);
    expect(misKeyed).toEqual([]);
  });

  test("every entry resolves to a real return slot in some retained target", () => {
    const unresolved = provenance.filter((entry) => entry.sightedIn.length === 0).map((e) => e.key);
    expect(unresolved).toEqual([]);
  });

  test("every correction is still needed by some retained target", () => {
    // A red here means upstream fixed the gate in every retained target: delete
    // the RETURN_FIELD_OPTIONALITY_CORRECTIONS entry, never re-pin it, once no
    // retained target needs it. Kept after the fix, the entry would silently
    // outlive the evidence that justified it.
    const redundant = provenance
      .filter(
        (entry) =>
          entry.sightedIn.length > 0 &&
          entry.neededBy.length === 0 &&
          entry.missingFieldIn.length === 0,
      )
      .map(
        (entry) =>
          `${entry.key}: every retained target (${entry.resolvedIn.join(", ")}) now documents it — delete the correction`,
      );
    expect(redundant).toEqual([]);
  });

  test("no retained target has dropped a field a correction still names", () => {
    // Separate from the deletion signal above: a field gone from a slot the
    // target still declares makes `applyFieldOptionalityCorrections` throw
    // there, so regen breaks rather than re-widening.
    const stale = provenance
      .filter((entry) => entry.missingFieldIn.length > 0)
      .map(
        (entry) =>
          `${entry.key}: no longer documented in ${entry.missingFieldIn.join(", ")} — applyFieldOptionalityCorrections throws for that target`,
      );
    expect(stale).toEqual([]);
  });

  test("the field type pin holds wherever the correction is needed", () => {
    expect(provenance.flatMap((entry) => entry.typeDrift)).toEqual([]);
  });

  test("the corrections a retained target already documents are exactly the recorded ones", () => {
    expect(resolvedUpstreamDrift(provenance, FIELD_CORRECTIONS_RESOLVED_UPSTREAM)).toEqual([]);
  });

  test("every entry states the evidence it rests on", () => {
    const unexplained = entries
      .filter(([, correction]) => correction.evidence.trim().length === 0)
      .map(([key]) => key);
    expect(unexplained).toEqual([]);
  });
});

describe("return-type correction provenance", () => {
  const entries = [...RETURN_TYPE_CORRECTIONS.entries()];
  const provenance = returnCorrectionProvenance(entries, SURFACES, BINDING_EVIDENCE);

  test("the correction set is non-empty and every entry resolves to a real return", () => {
    expect(entries.length).toBeGreaterThan(0);
    const unresolved = provenance.filter((entry) => entry.sightedIn.length === 0).map((e) => e.key);
    expect(unresolved).toEqual([]);
  });

  test("the return type pin holds wherever the correction applies", () => {
    const unrecorded = provenance.flatMap((entry) => {
      const fixedIn = RETURN_CORRECTIONS_RETYPED_FIXED[entry.key] ?? [];
      return entry.typeDrift.filter(
        (message) => !fixedIn.some((target) => message.startsWith(`${target}: `)),
      );
    });
    expect(unrecorded).toEqual([]);
  });

  test("every recorded retyped fix is a target that still retypes the pin", () => {
    const stale = Object.entries(RETURN_CORRECTIONS_RETYPED_FIXED).flatMap(([key, targets]) => {
      const driftedIn = provenance.find((entry) => entry.key === key)?.driftedIn ?? [];
      return targets
        .filter((target) => !driftedIn.includes(target))
        .map((target) => `${key}: ${target} no longer retypes the pinned return — drop the record`);
    });
    expect(stale).toEqual([]);
  });

  test("every correction is still needed by some retained target", () => {
    // A red here means every retained target now declares the nil or dropped the
    // contradicting prose *with the pinned base intact*: delete the
    // RETURN_TYPE_CORRECTIONS entry, never re-pin it, once no retained target
    // needs it. A target that retyped the base is drift, not a resolution — the
    // pin assertion above reports it, and it is excluded here so a pending drift
    // never reads as a deletion demand.
    const redundant = provenance
      .filter(
        (entry) =>
          entry.sightedIn.length > 0 && entry.neededBy.length === 0 && entry.driftedIn.length === 0,
      )
      .map((entry) =>
        entry.unboundIn.length > 0
          ? `${entry.key}: its binding pin holds on no retained target (${entry.unboundIn.join(", ")}) — re-verify against the binding`
          : `${entry.key}: every retained target (${entry.resolvedIn.join(", ")}) now documents it — delete the correction`,
      );
    expect(redundant).toEqual([]);
  });

  test("the returns a retained target already documents are exactly the recorded ones", () => {
    expect(resolvedUpstreamDrift(provenance, RETURN_CORRECTIONS_RESOLVED_UPSTREAM)).toEqual([]);
  });

  test("every correction states why it overrides upstream", () => {
    const unexplained = entries
      .filter(([, correction]) => correction.reason.trim().length === 0)
      .map(([key]) => key);
    expect(unexplained).toEqual([]);
  });
});
