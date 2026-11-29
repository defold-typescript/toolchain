import type { Opaque, Vector3 } from "../../../src/core-types";
import type { Equal } from "../../type-assert";

declare const world: Opaque<"b2World">;
declare const bounds: b2d.Aabb;

const origin = vmath.vector3(0, 0, 0);
const east = vmath.vector3(1, 0, 0);
const box = { type: b2d.shape.SHAPE_TYPE_BOX, hx: 1, hy: 1 };
const polygon = { type: b2d.shape.SHAPE_TYPE_POLYGON, vertices: [origin, east, east] };
const circle = { type: b2d.shape.SHAPE_TYPE_CIRCLE, radius: 1 };
const capsule = { type: b2d.shape.SHAPE_TYPE_CAPSULE, radius: 1, center1: origin, center2: east };
const chain = { type: b2d.shape.SHAPE_TYPE_CHAIN, vertices: [origin, east], loop: false };
const segment = { type: b2d.shape.SHAPE_TYPE_SEGMENT, v1: origin, v2: east };

// v3/script_box2d_world_v3.cpp's PushCastHit sets `shape` from PushShapeInfo and
// no `fixture`; the overlaps push shape tables.
// @ts-expect-error a v3 hit carries no fixture
void b2d.world.cast_ray(world, origin, east)[0][0]?.fixture;
const [rays] = b2d.world.cast_ray(world, origin, east);
const [casts] = b2d.world.cast_shape(world, box, east);
for (const hits of [rays, casts]) {
  for (const hit of hits) {
    const shapeId: Equal<typeof hit.shape.shape_id, Opaque<"b2Shape">> = true;
    const point: Equal<typeof hit.point, Vector3> = true;
    const fraction: Equal<typeof hit.fraction, number> = true;
    void [shapeId, point, fraction];
  }
}
const closest = b2d.world.cast_ray_closest(world, origin, east);
if (closest !== undefined) {
  const shapeId: Equal<typeof closest.shape.shape_id, Opaque<"b2Shape">> = true;
  void shapeId;
  // @ts-expect-error a v3 hit carries no fixture
  void closest.fixture;
}
const [boxes] = b2d.world.overlap_aabb(world, bounds);
const [shapes] = b2d.world.overlap_shape(world, box);
for (const infos of [boxes, shapes]) {
  for (const info of infos) {
    const shapeId: Equal<typeof info.shape_id, Opaque<"b2Shape">> = true;
    void shapeId;
  }
}

// v3's CheckShapeDef builds a box, a polygon, a circle, a capsule and a segment,
// and raises "Unsupported shape type" on a chain.
for (const shape of [box, polygon, circle, capsule, segment] as const) {
  b2d.world.overlap_shape(world, shape);
  b2d.world.cast_shape(world, shape, east);
}
// @ts-expect-error v3 queries take no chain
b2d.world.overlap_shape(world, chain);
// @ts-expect-error v3 queries take no chain
b2d.world.cast_shape(world, chain, east);

// The backend comes from the build, never from a type argument.
// @ts-expect-error the queries take no type argument
b2d.world.cast_ray<"v3">(world, origin, east);
