/// <reference path="../index.d.ts" />
import type { Opaque } from "../src/core-types";
import type { Equal } from "./type-assert";

declare const body: Opaque<"b2Body">;
declare const shapeId: Opaque<"b2Shape">;

const origin = vmath.vector3(0, 0, 0);
const east = vmath.vector3(1, 0, 0);
const box = { type: b2d.shape.SHAPE_TYPE_BOX, hx: 1, hy: 1 };
const polygon = { type: b2d.shape.SHAPE_TYPE_POLYGON, vertices: [origin, east, east] };
const circle = { type: b2d.shape.SHAPE_TYPE_CIRCLE, radius: 1 };
const capsule = {
  type: b2d.shape.SHAPE_TYPE_CAPSULE,
  radius: 1,
  center1: origin,
  center2: east,
};
const chain = { type: b2d.shape.SHAPE_TYPE_CHAIN, vertices: [origin, east], loop: false };

// Box2D v2: v2/script_box2d_*_v2.cpp's CheckShapeDef reads box, polygon, circle,
// edge (with ghost vertices) and chain.
for (const shape of [box, polygon, circle, chain] as const) {
  b2d.body.create_fixture(body, { shape });
  b2d.fixture.set_shape(body, 1, shape);
}
b2d.body.create_fixture(body, {
  shape: { type: b2d.shape.SHAPE_TYPE_EDGE, v1: origin, v2: east, v0: origin, v3: east },
});
b2d.fixture.set_shape(body, 1, { type: b2d.shape.SHAPE_TYPE_EDGE, v1: origin, v2: east });
// @ts-expect-error v2 has no capsule
b2d.body.create_fixture(body, { shape: capsule });
// @ts-expect-error v2 has no capsule
b2d.fixture.set_shape(body, 1, capsule);
b2d.fixture.set_shape(body, 1, {
  // @ts-expect-error v2 names an edge SHAPE_TYPE_EDGE, never SHAPE_TYPE_SEGMENT
  type: b2d.shape.SHAPE_TYPE_SEGMENT,
  v1: origin,
  v2: east,
});

// Box2D v3: v3/script_box2d_shape_v3.cpp's CheckShapeDef reads box, polygon,
// circle, capsule and segment; a chain is built with b2d.body.create_chain.
for (const shape of [box, polygon, circle, capsule] as const) {
  b2d.body.create_shape(body, shape);
  b2d.body.create_shape(body, { shape });
  b2d.shape.set_shape(shapeId, shape);
}
for (const type of [b2d.shape.SHAPE_TYPE_SEGMENT, b2d.shape.SHAPE_TYPE_EDGE] as const) {
  b2d.body.create_shape(body, { type, v1: origin, v2: east });
  b2d.shape.set_shape(shapeId, { type, v1: origin, v2: east });
}
// @ts-expect-error v3 creates a chain with b2d.body.create_chain, not create_shape
b2d.body.create_shape(body, chain);
// @ts-expect-error v3 creates a chain with b2d.body.create_chain, not create_shape
b2d.body.create_shape(body, { shape: chain });
// @ts-expect-error v3 set_shape takes no chain
b2d.shape.set_shape(shapeId, chain);
b2d.body.create_shape(body, {
  ...circle,
  is_sensor: true,
  density: 1,
  friction: 0.5,
  restitution: 0.1,
  material: 0,
  filter: { category_bits: 1, mask_bits: 0xffff, group_index: 0 },
});
b2d.body.create_shape(body, { shape: box, sensor: true });

// Both creators raise on any non-nil `user_data`: v2/script_box2d_fixture_v2.cpp's
// CheckFixtureDef and v3/script_box2d_shape_v3.cpp's CheckShapeCreateDef. A
// variable escapes excess property checking, so the creation tables declare the
// field as undefined.
const taggedFixture = { shape: circle, user_data: "tag" };
const untaggedFixture = { shape: circle, user_data: undefined };
b2d.body.create_fixture(body, untaggedFixture);
// @ts-expect-error the v2 binding raises "Fixture user_data is not supported."
b2d.body.create_fixture(body, taggedFixture);
const _fixtureDefinition: b2d.FixtureDefinition = untaggedFixture;
// @ts-expect-error the named v2 definition takes no user_data either
const _taggedFixtureDefinition: b2d.FixtureDefinition = taggedFixture;

const taggedBare = { ...circle, user_data: "tag" };
const taggedWrapped = { shape: circle, user_data: "tag" };
const untaggedBare = { ...circle, user_data: undefined };
const untaggedWrapped = { shape: circle, user_data: undefined };
b2d.body.create_shape(body, untaggedBare);
b2d.body.create_shape(body, untaggedWrapped);
// @ts-expect-error the v3 binding raises "Shape user_data is not supported."
b2d.body.create_shape(body, taggedBare);
// @ts-expect-error the v3 binding raises "Shape user_data is not supported."
b2d.body.create_shape(body, taggedWrapped);
const _bareDefinition: b2d.ShapeCreateDefinition = untaggedBare;
const _wrappedDefinition: b2d.ShapeCreateDefinition = untaggedWrapped;
// @ts-expect-error the named v3 definition takes no user_data either
const _taggedBareDefinition: b2d.ShapeCreateDefinition = taggedBare;
// @ts-expect-error the named v3 definition takes no user_data either
const _taggedWrappedDefinition: b2d.ShapeCreateDefinition = taggedWrapped;
const _sameCreation: Equal<b2d.ShapeCreateDefinition, Parameters<typeof b2d.body.create_shape>[1]> =
  true;
// Only absent or undefined: a guard widened to any other type fails these.
const _fixtureUserData: Equal<
  Parameters<typeof b2d.body.create_fixture>[1]["user_data"],
  undefined
> = true;
const _shapeUserData: Equal<Parameters<typeof b2d.body.create_shape>[1]["user_data"], undefined> =
  true;
const _fixtureDefinitionUserData: Equal<b2d.FixtureDefinition["user_data"], undefined> = true;
const _shapeDefinitionUserData: Equal<b2d.ShapeCreateDefinition["user_data"], undefined> = true;

// The v3 creator and both setters read `definition.shape` whenever it is not
// nil (CheckShapeCreateDef, and each backend's CheckShapeUpdateDef), so a bare
// shape carrying a non-table `shape` raises, while a wrapper of the backend's
// geometry is read in place of the outer table.
const malformed = { ...circle, shape: false };
const bareNil = { ...circle, shape: undefined };
const wrapped = { shape: circle };
// @ts-expect-error the v3 binding reads `shape: false` as the wrapped geometry
b2d.body.create_shape(body, malformed);
// @ts-expect-error the v2 binding reads `shape: false` as the wrapped geometry
b2d.fixture.set_shape(body, 1, malformed);
// @ts-expect-error the v3 binding reads `shape: false` as the wrapped geometry
b2d.shape.set_shape(shapeId, malformed);
// @ts-expect-error the v3 binding reads `shape: false` as the wrapped geometry
b2d.shape.set_shape(body, 1, malformed);
b2d.body.create_shape(body, bareNil);
b2d.fixture.set_shape(body, 1, bareNil);
b2d.shape.set_shape(shapeId, bareNil);
b2d.shape.set_shape(body, 1, bareNil);
b2d.body.create_shape(body, wrapped);
b2d.fixture.set_shape(body, 1, wrapped);
b2d.shape.set_shape(shapeId, wrapped);
b2d.shape.set_shape(body, 1, wrapped, true);
// The named creation types leave user_data optional.
const _omittedFixture: b2d.FixtureDefinition = wrapped;
const _omittedBare: b2d.ShapeCreateDefinition = bareNil;
const _omittedWrapped: b2d.ShapeCreateDefinition = wrapped;
const wrappedCapsule = { shape: capsule };
const wrappedChain = { shape: chain };
// @ts-expect-error v2 has no capsule, wrapped or not
b2d.fixture.set_shape(body, 1, wrappedCapsule);
// @ts-expect-error v3 set_shape takes no chain, wrapped or not
b2d.shape.set_shape(shapeId, wrappedChain);
// @ts-expect-error v3 set_shape takes no chain, wrapped or not
b2d.shape.set_shape(body, 1, wrappedChain);
// A key the binding never reads is ignored, so a variable carrying one passes.
const noted = { ...circle, note: "spare" };
const notedFixture = { shape: circle, note: "spare" };
b2d.body.create_fixture(body, notedFixture);
b2d.body.create_shape(body, noted);
b2d.fixture.set_shape(body, 1, noted);
b2d.shape.set_shape(shapeId, noted);

// World queries read the kinds their backend builds: b2d-query-shape-inputs.ts.

// Each backend's PushShape writes a box as a polygon with `vertices`, and only the
// kinds it builds.
const read2 = b2d.fixture.get_shape(body, 1);
// @ts-expect-error a box reads back as a polygon
const _box2 = read2.type === b2d.shape.SHAPE_TYPE_BOX;
switch (read2.type) {
  // @ts-expect-error a box reads back as a polygon
  case b2d.shape.SHAPE_TYPE_BOX:
  // @ts-expect-error v2 writes an edge as SHAPE_TYPE_EDGE
  case b2d.shape.SHAPE_TYPE_SEGMENT:
  case b2d.shape.SHAPE_TYPE_CIRCLE:
  case b2d.shape.SHAPE_TYPE_EDGE:
  case b2d.shape.SHAPE_TYPE_POLYGON:
  case b2d.shape.SHAPE_TYPE_CHAIN:
    break;
}
// The engine writes no hx, so no arm declares it, even as optional.
type DeclaresHx<T> = T extends unknown ? ("hx" extends keyof T ? T : never) : never;
const _hx2: Equal<DeclaresHx<typeof read2>, never> = true;
if ("vertices" in read2) {
  const _vertices2: Vector3[] = read2.vertices;
}
b2d.fixture.set_shape(body, 1, read2);

// Each form is checked alone: a merged array lets one form's arms stand in for the other's.
{
  const read3 = b2d.shape.get_shape(shapeId);
  // @ts-expect-error a box reads back as a polygon
  const _box3 = read3.type === b2d.shape.SHAPE_TYPE_BOX;
  // @ts-expect-error v3 writes both segment kinds as SHAPE_TYPE_SEGMENT
  const _edge3 = read3.type === b2d.shape.SHAPE_TYPE_EDGE;
  switch (read3.type) {
    // @ts-expect-error a box reads back as a polygon
    case b2d.shape.SHAPE_TYPE_BOX:
    // @ts-expect-error v3 writes both segment kinds as SHAPE_TYPE_SEGMENT
    case b2d.shape.SHAPE_TYPE_EDGE:
    // @ts-expect-error v3 writes a chain as its segments
    case b2d.shape.SHAPE_TYPE_CHAIN:
    case b2d.shape.SHAPE_TYPE_CIRCLE:
    case b2d.shape.SHAPE_TYPE_CAPSULE:
    case b2d.shape.SHAPE_TYPE_SEGMENT:
    case b2d.shape.SHAPE_TYPE_POLYGON:
      break;
  }
  if ("v1" in read3) {
    const _ghost3: Vector3 | undefined = read3.v0;
  }
  b2d.shape.set_shape(shapeId, read3);
}
{
  const read3 = b2d.shape.get_shape(body, 1);
  // @ts-expect-error a box reads back as a polygon
  const _box3 = read3.type === b2d.shape.SHAPE_TYPE_BOX;
  // @ts-expect-error v3 writes both segment kinds as SHAPE_TYPE_SEGMENT
  const _edge3 = read3.type === b2d.shape.SHAPE_TYPE_EDGE;
  switch (read3.type) {
    // @ts-expect-error a box reads back as a polygon
    case b2d.shape.SHAPE_TYPE_BOX:
    // @ts-expect-error v3 writes both segment kinds as SHAPE_TYPE_SEGMENT
    case b2d.shape.SHAPE_TYPE_EDGE:
    // @ts-expect-error v3 writes a chain as its segments
    case b2d.shape.SHAPE_TYPE_CHAIN:
    case b2d.shape.SHAPE_TYPE_CIRCLE:
    case b2d.shape.SHAPE_TYPE_CAPSULE:
    case b2d.shape.SHAPE_TYPE_SEGMENT:
    case b2d.shape.SHAPE_TYPE_POLYGON:
      break;
  }
  if ("v1" in read3) {
    const _ghost3: Vector3 | undefined = read3.v0;
  }
  b2d.shape.set_shape(shapeId, read3);
}
