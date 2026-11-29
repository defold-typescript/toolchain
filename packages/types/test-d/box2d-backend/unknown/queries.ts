import type { Opaque, Vector3 } from "../../../src/core-types";
import type { Equal } from "../../type-assert";

// No `DefoldBuildConfig` augmentation: the project's platforms do not all link
// one backend, so a query promises only what both backends do.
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
const edge = { type: b2d.shape.SHAPE_TYPE_EDGE, v1: origin, v2: east };

const backend: Equal<Box2dBackend, "unknown"> = true;
void backend;

// Both backends build a box, a polygon, a circle and an edge.
for (const shape of [box, polygon, circle, edge] as const) {
  b2d.world.overlap_shape(world, shape);
  b2d.world.cast_shape(world, shape, east);
}
// @ts-expect-error v2 builds no capsule
b2d.world.overlap_shape(world, capsule);
// @ts-expect-error v2 builds no capsule
b2d.world.cast_shape(world, capsule, east);
// @ts-expect-error v2 builds no SHAPE_TYPE_SEGMENT segment
b2d.world.overlap_shape(world, segment);
// @ts-expect-error v3 queries take no chain
b2d.world.overlap_shape(world, chain);
// @ts-expect-error v3 queries take no chain
b2d.world.cast_shape(world, chain, east);

// Both backends write a hit's point, normal and fraction; only v2 writes its
// fixture, and the shape table each writes differs.
const [rays] = b2d.world.cast_ray(world, origin, east);
const [casts] = b2d.world.cast_shape(world, box, east);
for (const hits of [rays, casts]) {
  for (const hit of hits) {
    const point: Equal<typeof hit.point, Vector3> = true;
    const fraction: Equal<typeof hit.fraction, number> = true;
    void [point, fraction];
    // @ts-expect-error only a v2 hit carries a fixture
    void hit.fixture;
    // @ts-expect-error only a v3 hit's shape carries a shape_id
    void hit.shape.shape_id;
  }
}
const closest = b2d.world.cast_ray_closest(world, origin, east);
if (closest !== undefined) {
  const normal: Equal<typeof closest.normal, Vector3> = true;
  void normal;
  // @ts-expect-error only a v2 hit carries a fixture
  void closest.fixture;
}
const [boxes] = b2d.world.overlap_aabb(world, bounds);
const [shapes] = b2d.world.overlap_shape(world, box);
for (const infos of [boxes, shapes]) {
  for (const info of infos) {
    const friction: Equal<typeof info.friction, number> = true;
    void friction;
    // @ts-expect-error only a v3 overlap returns shape tables
    void info.shape_id;
    // @ts-expect-error only a v2 overlap returns fixture tables, which name their body
    void info.body;
  }
}

// The backend comes from the build, never from a type argument.
// @ts-expect-error the queries take no type argument
b2d.world.cast_ray<"v3">(world, origin, east);
