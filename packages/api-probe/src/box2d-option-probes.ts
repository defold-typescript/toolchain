import type { ProbeCall } from "./witness";

// Engine proofs of how the Box2D creators and shape setters read an options
// variable, which escapes TypeScript's excess property check: a non-nil
// `user_data` raises in both creators, and any non-nil `shape`, `false`
// included, is read as the wrapped geometry in place of the outer table. Each
// refused call passes a variable the declaration rejects, so it carries
// `@ts-expect-error`, and must raise the binding's own message; each accepted
// call reads its geometry back. A case runs only in a pass that declares every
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

// A circle table, with `extra` fields after its geometry.
const circle = (radius: number, extra?: string) =>
  `{ type: ${CIRCLE}, radius: ${radius}${extra === undefined ? "" : `, ${extra}`} }`;

function block(lines: readonly string[]): string[] {
  return ["{", ...lines.map((line) => `  ${line}`), "}"];
}

// Raises unless `read` returns a circle of `radius`.
function readsRadius(read: string, radius: number, what: string): string[] {
  const message = JSON.stringify(`${what} does not read back a circle of radius ${radius}`);
  return block([
    `const read = ${read};`,
    `if (read.type !== ${CIRCLE} || !("radius" in read) || math.abs(read.radius - ${radius}) > ${TOLERANCE}) error(${message}, 0);`,
  ]);
}

// Raises unless `call`, which the declaration rejects, raises `text`.
function refuses(call: string, why: string, text: string, what: string): string[] {
  return block([
    "const [accepted, message] = pcall(() =>",
    `  // @ts-expect-error ${why}`,
    `  ${call},`,
    ");",
    `if (accepted) error(${JSON.stringify(`${what} was accepted`)}, 0);`,
    `if (!(typeof message === "string" && message.includes(${JSON.stringify(text)}))) error(${JSON.stringify(`${what} raised `)} + tostring(message), 0);`,
  ]);
}

// Runs `checks` on something `create` made, then `destroy`s it whatever they
// raised, so a failed proof leaves the probe body as it found it.
function withCreated(
  create: string,
  checks: readonly string[],
  destroy: string,
  count: string,
): string[] {
  return [
    `const before = ${count};`,
    `const created = ${create};`,
    "const [proved, failure] = pcall(() => {",
    ...checks.map((line) => `  ${line}`),
    "});",
    destroy,
    "if (!proved) error(failure, 0);",
    `if (${count} !== before) error("the proof left the body with another count", 0);`,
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

// Each case binds the probe body to `body` first.
const FIXTURE_COUNT = "b2d.body.get_fixtures(body).length";
const SHAPE_COUNT = "b2d.body.get_shapes(body).length";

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
      `const body = ${BODY};`,
      `const untagged = { shape: ${circle(4)}, user_data: undefined };`,
      `const tagged = { shape: ${circle(4)}, user_data: "tag" };`,
      ...withCreated(
        "b2d.body.create_fixture(body, untagged)",
        readsRadius(
          "b2d.fixture.get_shape(body, created.index)",
          4,
          "a fixture created with a nil user_data",
        ),
        "b2d.body.destroy_fixture(body, created.index);",
        FIXTURE_COUNT,
      ),
      ...refuses(
        "b2d.body.create_fixture(body, tagged)",
        "the binding raises on a non-nil user_data",
        "Fixture user_data is not supported.",
        "b2d.body.create_fixture with a user_data",
      ),
      `if (${FIXTURE_COUNT} !== before) error("a refused create_fixture left a fixture", 0);`,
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
      `const body = ${BODY};`,
      ...setterVariables(6, 7, 8),
      ...withCreated(
        `b2d.body.create_fixture(body, { shape: ${circle(4)} })`,
        [
          "b2d.fixture.set_shape(body, created.index, bare);",
          ...readsRadius("b2d.fixture.get_shape(body, created.index)", 6, "a bare update"),
          "b2d.fixture.set_shape(body, created.index, wrapped);",
          ...readsRadius("b2d.fixture.get_shape(body, created.index)", 8, "a wrapped update"),
          ...refuses(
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
        ],
        "b2d.body.destroy_fixture(body, created.index);",
        FIXTURE_COUNT,
      ),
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
      `const body = ${BODY};`,
      `const untaggedBare = ${circle(4, "user_data: undefined")};`,
      `const untaggedWrapped = { shape: ${circle(6)}, user_data: undefined };`,
      `const taggedBare = ${circle(4, 'user_data: "tag"')};`,
      `const taggedWrapped = { shape: ${circle(6)}, user_data: "tag" };`,
      `const malformed = ${circle(4, "shape: false")};`,
      ...block(
        withCreated(
          "b2d.body.create_shape(body, untaggedBare)",
          readsRadius(
            "b2d.shape.get_shape(created.shape_id)",
            4,
            "a bare shape created with a nil user_data",
          ),
          "b2d.body.destroy_shape(body, created.index);",
          SHAPE_COUNT,
        ),
      ),
      ...block(
        withCreated(
          "b2d.body.create_shape(body, untaggedWrapped)",
          readsRadius(
            "b2d.shape.get_shape(created.shape_id)",
            6,
            "a wrapped shape created with a nil user_data",
          ),
          "b2d.body.destroy_shape(body, created.index);",
          SHAPE_COUNT,
        ),
      ),
      `const before = ${SHAPE_COUNT};`,
      ...refuses(
        "b2d.body.create_shape(body, taggedBare)",
        "the binding raises on a non-nil user_data",
        "Shape user_data is not supported.",
        "b2d.body.create_shape with a bare user_data",
      ),
      ...refuses(
        "b2d.body.create_shape(body, taggedWrapped)",
        "the binding raises on a non-nil user_data",
        "Shape user_data is not supported.",
        "b2d.body.create_shape with a wrapped user_data",
      ),
      ...refuses(
        "b2d.body.create_shape(body, malformed)",
        "the binding reads shape: false as the wrapped geometry",
        NOT_A_TABLE,
        "b2d.body.create_shape with shape: false",
      ),
      `if (${SHAPE_COUNT} !== before) error("a refused create_shape left a shape", 0);`,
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
      `const body = ${BODY};`,
      ...setterVariables(6, 7, 8),
      ...setterVariables(10, 11, 12).map((line) => line.replace(/^const (\w+)/, "const $1ByIndex")),
      ...withCreated(
        `b2d.body.create_shape(body, ${circle(4)})`,
        [
          "b2d.shape.set_shape(created.shape_id, bare);",
          ...readsRadius("b2d.shape.get_shape(created.shape_id)", 6, "a bare update by handle"),
          "b2d.shape.set_shape(created.shape_id, wrapped);",
          ...readsRadius("b2d.shape.get_shape(created.shape_id)", 8, "a wrapped update by handle"),
          ...refuses(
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
          ...refuses(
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
        ],
        "b2d.body.destroy_shape(body, created.index);",
        SHAPE_COUNT,
      ),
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
