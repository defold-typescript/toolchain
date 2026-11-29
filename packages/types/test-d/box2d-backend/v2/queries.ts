import type { Opaque } from "../../../src/core-types";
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

// v2/script_box2d_world_v2.cpp's PushCastHit sets `fixture` and `shape` to one
// fixture table, and the overlaps push fixture tables.
void b2d.world.cast_ray(world, origin, east)[0][0]?.fixture.index;
const [rays] = b2d.world.cast_ray(world, origin, east);
const [casts] = b2d.world.cast_shape(world, box, east);
for (const hits of [rays, casts]) {
  for (const hit of hits) {
    const fixture: Equal<typeof hit.fixture.index, number> = true;
    void fixture;
    // @ts-expect-error a v2 hit's shape is its fixture table, which has no shape_id
    void hit.shape.shape_id;
  }
}
const closest = b2d.world.cast_ray_closest(world, origin, east);
if (closest !== undefined) {
  const fixture: Equal<typeof closest.fixture.index, number> = true;
  void fixture;
}
const [boxes] = b2d.world.overlap_aabb(world, bounds);
const [shapes] = b2d.world.overlap_shape(world, box);
for (const infos of [boxes, shapes]) {
  for (const info of infos) {
    const children: Equal<typeof info.child_count, number> = true;
    void children;
    // @ts-expect-error a v2 overlap returns fixture tables, which have no shape_id
    void info.shape_id;
  }
}

// v2's CheckShapeDef builds a box, a polygon, a circle, an edge and a chain, and
// sets no SHAPE_TYPE_CAPSULE or SHAPE_TYPE_SEGMENT.
for (const shape of [box, polygon, circle, chain] as const) {
  b2d.world.overlap_shape(world, shape);
  b2d.world.cast_shape(world, shape, east);
}
// @ts-expect-error v2 builds no capsule
b2d.world.overlap_shape(world, capsule);
// @ts-expect-error v2 builds no capsule
b2d.world.cast_shape(world, capsule, east);
// @ts-expect-error v2 builds no SHAPE_TYPE_SEGMENT segment
b2d.world.overlap_shape(world, segment);

// The backend comes from the build, never from a type argument.
// @ts-expect-error the queries take no type argument
b2d.world.cast_ray<"v3">(world, origin, east);
