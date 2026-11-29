/// <reference path="../index.d.ts" />

import type { Opaque } from "../src/core-types";

declare const world: Opaque<"b2World">;
declare const body: Opaque<"b2Body">;

const origin = vmath.vector3(0, 0, 0);
const east = vmath.vector3(1, 0, 0);
const box = { type: b2d.shape.SHAPE_TYPE_BOX, hx: 1, hy: 1 };
const polygon = { type: b2d.shape.SHAPE_TYPE_POLYGON, vertices: [origin, east, east] };

// CheckShapeDef takes the box branch on `hx` or `hy` alone, so a polygon input
// takes the box form or the vertex form, never both. Each mixed shape is a
// local, which no excess-property check covers, so only the arms refuse it.
const polygonWithHx = { type: b2d.shape.SHAPE_TYPE_POLYGON, vertices: [origin], hx: 1 };
const polygonWithHy = { type: b2d.shape.SHAPE_TYPE_POLYGON, vertices: [origin], hy: 1 };
const boxWithVertices = { type: b2d.shape.SHAPE_TYPE_BOX, hx: 1, hy: 1, vertices: [origin] };
// @ts-expect-error a vertex polygon takes no hx
b2d.world.overlap_shape(world, polygonWithHx);
// @ts-expect-error a vertex polygon takes no hy
b2d.world.overlap_shape(world, polygonWithHy);
// @ts-expect-error a box takes no vertices
b2d.world.overlap_shape(world, boxWithVertices);
// @ts-expect-error a vertex polygon takes no hx
b2d.body.create_fixture(body, { shape: polygonWithHx });
// @ts-expect-error a box takes no vertices
b2d.body.create_fixture(body, { shape: boxWithVertices });
// @ts-expect-error a vertex polygon takes no hx
b2d.body.create_shape(body, polygonWithHx);
// @ts-expect-error a box takes no vertices
b2d.body.create_shape(body, boxWithVertices);

// CheckShapeDef reads `vertices` when neither `hx` nor `hy` is set, and raises
// when it is missing.
const polygonWithoutForm = { type: b2d.shape.SHAPE_TYPE_POLYGON };
// @ts-expect-error a polygon needs vertices or hx and hy
b2d.world.overlap_shape(world, polygonWithoutForm);
// @ts-expect-error a polygon needs vertices or hx and hy
b2d.body.create_fixture(body, { shape: polygonWithoutForm });
// @ts-expect-error a polygon needs vertices or hx and hy
b2d.body.create_shape(body, polygonWithoutForm);
for (const shape of [box, polygon] as const) {
  b2d.body.create_fixture(body, { shape });
  b2d.body.create_shape(body, shape);
}
