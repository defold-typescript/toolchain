import type { ProbeCall } from "./witness";

// Engine proofs of how the Box2D creators and shape setters read an options
// variable, which escapes TypeScript's excess property check: a non-nil
// `user_data` raises in both creators, and any non-nil `shape`, `false`
// included, is read as the wrapped geometry in place of the outer table. Each
// refused call passes a variable the declaration rejects, so it carries
// `@ts-expect-error`, and must raise the binding's own message. Every creator
// call is spelled by its creator's record, and every refused creator goes
// through one path that, when the engine accepts the call, destroys what it
// made before the probe fails; each creator case proves that same path with a
// call the engine accepts. Each accepted call reads its geometry back, a
// wrapper's against an outer circle of another radius. Every creation, refusal
// and self-check requires each collider on the body to read back as it did
// before, so a cleanup that removes the body's own collider fails as surely as
// one that leaves the new one. A case runs only in a pass that declares every
// call it makes, so a backend or release without them generates none.

const BODY = "b2d.get_body(COLLISION)!";
const CIRCLE = "b2d.shape.SHAPE_TYPE_CIRCLE";
// Radii round-trip through the physics scale as floats.
const TOLERANCE = 1e-3;
const NOT_A_TABLE = "table expected, got boolean";

interface OptionCase {
  readonly name: string;
  readonly variant: string;
  readonly requires: readonly string[];
  readonly lines: readonly string[];
}

// How a case makes and inspects colliders on the body bound to `body`: `create`
// calls the creator with `definition`, `destroy` removes what a result `made`
// names by its index, `list` lists the body's colliders and `read` reads the
// geometry of the one at `index`.
interface Creator {
  readonly create: (definition: string) => string;
  readonly destroy: (made: string) => string;
  readonly list: string;
  readonly read: (index: string) => string;
}

const FIXTURES: Creator = {
  create: (definition) => `b2d.body.create_fixture(body, ${definition})`,
  destroy: (made) => `b2d.body.destroy_fixture(body, ${made}.index);`,
  list: "b2d.body.get_fixtures(body)",
  read: (index) => `b2d.fixture.get_shape(body, ${index})`,
};

const SHAPES: Creator = {
  create: (definition) => `b2d.body.create_shape(body, ${definition})`,
  destroy: (made) => `b2d.body.destroy_shape(body, ${made}.index);`,
  list: "b2d.body.get_shapes(body)",
  read: (index) => `b2d.shape.get_shape(body, ${index})`,
};

// A circle table, with `extra` fields after its geometry.
const circle = (radius: number, extra?: string) =>
  `{ type: ${CIRCLE}, radius: ${radius}${extra === undefined ? "" : `, ${extra}`} }`;

function block(lines: readonly string[]): string[] {
  return ["{", ...lines.map((line) => `  ${line}`), "}"];
}

// Declares `colliders()`, which reads every collider on the body as text: its
// type, its radius, the ends of an edge or segment and each of its vertices,
// whichever it has. Two reads of an untouched collider return the same floats,
// so equal text means the same colliders in the same order.
function colliders(creator: Creator): string[] {
  return [
    "const colliders = () => {",
    '  let text = "";',
    `  for (const info of ${creator.list}) {`,
    `    const read = ${creator.read("info.index")};`,
    '    if (text !== "") text += "; ";',
    '    text += "type " + tostring(read.type);',
    '    if ("radius" in read) text += " radius " + tostring(read.radius);',
    '    if ("v1" in read) text += " " + tostring(read.v1) + " " + tostring(read.v2);',
    '    if ("vertices" in read) {',
    '      for (const vertex of read.vertices) text += " " + tostring(vertex);',
    "    }",
    "  }",
    "  return text;",
    "};",
  ];
}

// Raises unless the body's colliders read back as `before`, naming both texts
// so a reader sees whether a collider was left or replaced.
const keepsColliders = (what: string) =>
  `if (colliders() !== before) error(${JSON.stringify(`${what}: the body's colliders read [`)} + before + "] before and [" + colliders() + "] after", 0);`;

// Raises unless `read` returns a circle of `radius`.
function readsRadius(read: string, radius: number, what: string): string[] {
  const message = JSON.stringify(`${what} does not read back a circle of radius ${radius}`);
  return block([
    `const read = ${read};`,
    `if (read.type !== ${CIRCLE} || !("radius" in read) || math.abs(read.radius - ${radius}) > ${TOLERANCE}) error(${message}, 0);`,
  ]);
}

const acceptance = (what: string) => `${what} was accepted`;

// Raises unless `call`, which the declaration rejects, raises `text`. When the
// engine accepts the call instead, `onAccepted` runs, with the call's result in
// `message`, before the probe fails with the acceptance message.
function refusal(
  call: string,
  why: string,
  text: string,
  what: string,
  onAccepted: readonly string[],
): string[] {
  return block([
    "const [accepted, message] = pcall(() =>",
    `  // @ts-expect-error ${why}`,
    `  ${call},`,
    ");",
    "if (accepted) {",
    ...onAccepted.map((line) => `  ${line}`),
    `  error(${JSON.stringify(acceptance(what))}, 0);`,
    "}",
    `if (!(typeof message === "string" && message.includes(${JSON.stringify(text)}))) error(${JSON.stringify(`${what} raised `)} + tostring(message), 0);`,
  ]);
}

// A refused setter, which makes nothing to clean up.
function refusesUpdate(call: string, why: string, text: string, what: string): string[] {
  return refusal(call, why, text, what, []);
}

// A refused `creator` call with `definition`: an accepted call has what it made
// destroyed before the probe fails.
function refusesCreating(
  creator: Creator,
  definition: string,
  why: string,
  text: string,
  what: string,
): string[] {
  return refusal(creator.create(definition), why, text, what, [creator.destroy("message")]);
}

// Proves `refusesCreating` with a `definition` the engine accepts and the
// declaration rejects: it must fail with the acceptance message and leave the
// body's colliders as they were, so a refused creator the engine starts
// accepting does too.
function cleansUp(creator: Creator, definition: string, what: string): string[] {
  const refused = refusesCreating(
    creator,
    definition,
    "the declaration rejects an unread key, which the binding ignores",
    "(none: the binding accepts this call)",
    what,
  );
  return block([
    "const before = colliders();",
    "const [passed, report] = pcall(() => {",
    ...refused.map((line) => `  ${line}`),
    "});",
    `if (passed) error(${JSON.stringify(`${what} passed as a refusal`)}, 0);`,
    `if (report !== ${JSON.stringify(acceptance(what))}) error(${JSON.stringify(`${what} reported `)} + tostring(report), 0);`,
    keepsColliders(what),
  ]);
}

// Runs `checks` on what `creator` made from `definition`, then destroys it
// whatever they raised, so a failed proof leaves the probe body as it found it.
function withCreated(
  creator: Creator,
  definition: string,
  what: string,
  checks: readonly string[],
): string[] {
  return [
    "const before = colliders();",
    `const created = ${creator.create(definition)};`,
    "const [proved, failure] = pcall(() => {",
    ...checks.map((line) => `  ${line}`),
    "});",
    creator.destroy("created"),
    "if (!proved) error(failure, 0);",
    keepsColliders(what),
  ];
}

// The variables every setter case passes: a bare circle, one whose bare fields
// and wrapped `shape` disagree, which must read back the wrapped radius, and a
// bare circle whose boolean `shape` the binding reads as the geometry.
function setterVariables(bare: number, outer: number, wrapped: number): string[] {
  return [
    `const bare = ${circle(bare)};`,
    `const wrapped = ${circle(outer, `shape: ${circle(wrapped)}`)};`,
    `const malformed = ${circle(outer, "shape: false")};`,
  ];
}

// Each case binds the probe body to `body` and declares `colliders()` first.
const header = (creator: Creator) => [`const body = ${BODY};`, ...colliders(creator)];

const CASES: readonly OptionCase[] = [
  {
    name: "b2d.body.create_fixture",
    variant: "user-data-nil-only",
    requires: [
      "b2d.get_body",
      "b2d.body.create_fixture",
      "b2d.body.destroy_fixture",
      "b2d.body.get_fixtures",
      "b2d.fixture.get_shape",
    ],
    lines: [
      ...header(FIXTURES),
      `const untagged = { shape: ${circle(4)}, user_data: undefined };`,
      `const tagged = { shape: ${circle(4)}, user_data: "tag" };`,
      ...block(
        withCreated(
          FIXTURES,
          "untagged",
          "a fixture created with a nil user_data",
          readsRadius(
            "b2d.fixture.get_shape(body, created.index)",
            4,
            "a fixture created with a nil user_data",
          ),
        ),
      ),
      "const before = colliders();",
      ...refusesCreating(
        FIXTURES,
        "tagged",
        "the binding raises on a non-nil user_data",
        "Fixture user_data is not supported.",
        "b2d.body.create_fixture with a user_data",
      ),
      keepsColliders("a refused create_fixture"),
      ...cleansUp(
        FIXTURES,
        `{ shape: ${circle(4)}, note: "spare" }`,
        "b2d.body.create_fixture with an unread key",
      ),
    ],
  },
  {
    name: "b2d.fixture.set_shape",
    variant: "shape-bare-or-wrapped",
    requires: [
      "b2d.get_body",
      "b2d.body.create_fixture",
      "b2d.body.destroy_fixture",
      "b2d.body.get_fixtures",
      "b2d.fixture.get_shape",
      "b2d.fixture.set_shape",
    ],
    lines: [
      ...header(FIXTURES),
      ...setterVariables(6, 7, 8),
      ...withCreated(FIXTURES, `{ shape: ${circle(4)} }`, "a fixture updated by its index", [
        "b2d.fixture.set_shape(body, created.index, bare);",
        ...readsRadius("b2d.fixture.get_shape(body, created.index)", 6, "a bare update"),
        "b2d.fixture.set_shape(body, created.index, wrapped);",
        ...readsRadius("b2d.fixture.get_shape(body, created.index)", 8, "a wrapped update"),
        ...refusesUpdate(
          "b2d.fixture.set_shape(body, created.index, malformed)",
          "the binding reads shape: false as the wrapped geometry",
          NOT_A_TABLE,
          "b2d.fixture.set_shape with shape: false",
        ),
        ...readsRadius(
          "b2d.fixture.get_shape(body, created.index)",
          8,
          "a refused update left the fixture changed: it",
        ),
      ]),
    ],
  },
  {
    name: "b2d.body.create_shape",
    variant: "user-data-nil-only",
    requires: [
      "b2d.get_body",
      "b2d.body.create_shape",
      "b2d.body.destroy_shape",
      "b2d.body.get_shapes",
      "b2d.shape.get_shape",
    ],
    lines: [
      ...header(SHAPES),
      `const untaggedBare = ${circle(4, "user_data: undefined")};`,
      `const untaggedWrapped = ${circle(5, `shape: ${circle(6)}, user_data: undefined`)};`,
      `const taggedBare = ${circle(4, 'user_data: "tag"')};`,
      `const taggedWrapped = { shape: ${circle(6)}, user_data: "tag" };`,
      `const malformed = ${circle(4, "shape: false")};`,
      ...block(
        withCreated(SHAPES, "untaggedBare", "a bare shape created with a nil user_data", [
          ...readsRadius(
            "b2d.shape.get_shape(created.shape_id)",
            4,
            "a bare shape created with a nil user_data",
          ),
        ]),
      ),
      ...block(
        withCreated(SHAPES, "untaggedWrapped", "a wrapped shape created with a nil user_data", [
          ...readsRadius(
            "b2d.shape.get_shape(created.shape_id)",
            6,
            "a wrapped shape created with a nil user_data read the outer circle of radius 5 instead: it",
          ),
        ]),
      ),
      "const before = colliders();",
      ...refusesCreating(
        SHAPES,
        "taggedBare",
        "the binding raises on a non-nil user_data",
        "Shape user_data is not supported.",
        "b2d.body.create_shape with a bare user_data",
      ),
      ...refusesCreating(
        SHAPES,
        "taggedWrapped",
        "the binding raises on a non-nil user_data",
        "Shape user_data is not supported.",
        "b2d.body.create_shape with a wrapped user_data",
      ),
      ...refusesCreating(
        SHAPES,
        "malformed",
        "the binding reads shape: false as the wrapped geometry",
        NOT_A_TABLE,
        "b2d.body.create_shape with shape: false",
      ),
      keepsColliders("a refused create_shape"),
      ...cleansUp(SHAPES, circle(4, 'note: "spare"'), "b2d.body.create_shape with an unread key"),
    ],
  },
  {
    name: "b2d.shape.set_shape",
    variant: "shape-bare-or-wrapped",
    requires: [
      "b2d.get_body",
      "b2d.body.create_shape",
      "b2d.body.destroy_shape",
      "b2d.body.get_shapes",
      "b2d.shape.get_shape",
      "b2d.shape.set_shape",
    ],
    lines: [
      ...header(SHAPES),
      ...setterVariables(6, 7, 8),
      ...setterVariables(10, 11, 12).map((line) => line.replace(/^const (\w+)/, "const $1ByIndex")),
      ...withCreated(SHAPES, circle(4), "a shape updated by handle and by index", [
        "b2d.shape.set_shape(created.shape_id, bare);",
        ...readsRadius("b2d.shape.get_shape(created.shape_id)", 6, "a bare update by handle"),
        "b2d.shape.set_shape(created.shape_id, wrapped);",
        ...readsRadius("b2d.shape.get_shape(created.shape_id)", 8, "a wrapped update by handle"),
        ...refusesUpdate(
          "b2d.shape.set_shape(created.shape_id, malformed)",
          "the binding reads shape: false as the wrapped geometry",
          NOT_A_TABLE,
          "b2d.shape.set_shape by handle with shape: false",
        ),
        ...readsRadius(
          "b2d.shape.get_shape(created.shape_id)",
          8,
          "a refused update by handle left the shape changed: it",
        ),
        "b2d.shape.set_shape(body, created.index, bareByIndex);",
        ...readsRadius(
          "b2d.shape.get_shape(body, created.index)",
          10,
          "a bare update by body and index",
        ),
        "b2d.shape.set_shape(body, created.index, wrappedByIndex);",
        ...readsRadius(
          "b2d.shape.get_shape(body, created.index)",
          12,
          "a wrapped update by body and index",
        ),
        ...refusesUpdate(
          "b2d.shape.set_shape(body, created.index, malformedByIndex)",
          "the binding reads shape: false as the wrapped geometry",
          NOT_A_TABLE,
          "b2d.shape.set_shape by body and index with shape: false",
        ),
        ...readsRadius(
          "b2d.shape.get_shape(body, created.index)",
          12,
          "a refused update by body and index left the shape changed: it",
        ),
      ]),
    ],
  },
];

// The calls of every case whose calls `functions`, the functions a pass
// declares on its backend, all include.
export function box2dOptionProbes(functions: ReadonlySet<string>): ProbeCall[] {
  return CASES.filter((entry) => entry.requires.every((fqn) => functions.has(fqn))).map(
    (entry) => ({
      name: entry.name,
      variant: entry.variant,
      kind: "go",
      call: ["{", ...entry.lines.map((line) => `      ${line}`), "    }"].join("\n"),
    }),
  );
}
