/// <reference path="../index.d.ts" />

import type { Opaque } from "../src/core-types";

// Declarations the engine's own Lua bindings contradict: each accepted form
// below is one the binding reads without raising, and each rejected form is one
// the binding raises on.

declare const body: Opaque<"b2Body">;
declare const shapeHandle: Opaque<"b2Shape">;
declare const massHandle: Opaque<"b2MassData">;
declare const maybeNumbers: number[] | undefined;

const box = { type: b2d.shape.SHAPE_TYPE_BOX, hx: 1, hy: 1 } as const;

// v3 CheckFilterData starts from b2DefaultFilter() and reads each field only
// when it is not nil. A non-looping chain needs at least two vertices.
b2d.body.create_chain(body, {
  vertices: [vmath.vector3(0, 0, 0), vmath.vector3(1, 0, 0)],
  filter: { mask_bits: 1 },
});

// The v2 fixture filter reads every field unguarded.
// @ts-expect-error
b2d.body.create_fixture(body, { shape: box, filter: { mask_bits: 1 } });

// GetResourceHashCallback pushes each entry with lua_pushlstring.
const resourceIds: string[] = collectionproxy.get_resources("#proxy");
void resourceIds;
// @ts-expect-error
const resourceHashes: Hash[] = collectionproxy.get_resources("#proxy");
void resourceHashes;

// Vector_new makes an empty vector only when lua_gettop(L) == 0, else checks
// argument 1 is a table.
vmath.vector();
vmath.vector([1, 2]);
// @ts-expect-error
vmath.vector(undefined);
// @ts-expect-error
vmath.vector(maybeNumbers);

// The v2 fixture definition reads is_sensor when sensor is absent.
b2d.body.create_fixture(body, { shape: box, is_sensor: true });

// CheckBufferOrString takes a buffer or a string.
const soundBuffer = buffer.create(4, [
  { name: hash("data"), type: buffer.VALUE_TYPE_UINT8, count: 1 },
]);
resource.create_sound_data("/sound.oggc", { data: soundBuffer });
resource.create_sound_data("/sound.oggc", { data: "raw bytes" });
// @ts-expect-error
resource.create_sound_data("/sound.oggc", { data: 1 });

// CheckFixtureDef and CheckMassData raise on a non-table argument.
// @ts-expect-error
b2d.body.set_mass_data(body, massHandle);
// @ts-expect-error
b2d.body.create_fixture(body, shapeHandle, 1);
b2d.body.set_mass_data(body, { mass: 1, center: vmath.vector3(), inertia: 1 });
b2d.body.create_fixture(body, { shape: box, density: 1 });

// RenderScript_DisableTexture reads a number as a texture unit and anything else
// with CheckHashOrString, so a texture handle, a number at runtime, picks a unit.
declare const tex: Opaque<"texture">;
render.disable_texture(0);
render.disable_texture("albedo");
render.disable_texture(hash("albedo"));
// @ts-expect-error
render.disable_texture(tex);

// GetBytes reads only argument 1 and returns every byte of the buffer.
const bytes: string = buffer.get_bytes(soundBuffer);
void bytes;
buffer.get_bytes(soundBuffer, hash("position"));

// LuaCloneTree and LuaGetTree push their result table before testing argument 1
// with lua_isnil, so nil selects the whole scene and an absent argument raises.
gui.clone_tree(undefined);
gui.get_tree(undefined);
// @ts-expect-error
gui.clone_tree();
// @ts-expect-error
gui.get_tree();

// AddMountAsync and RemoveMountSync return NOT_INITIALIZED while live update is disabled.
const notInitialized: liveupdate.LiveUpdate = liveupdate.LIVEUPDATE_NOT_INITIALIZED;
void notInitialized;
const unmounted = liveupdate.remove_mount("pack") === liveupdate.LIVEUPDATE_NOT_INITIALIZED;
void unmounted;

// GetLocalFrame starts from the joint's current frame, or the definition's
// default, and replaces position and angle only when each is present.
// PushLocalFrame always writes both fields.
declare const joint: Opaque<"b2Joint">;
b2d.joint.set_local_frame_a(joint, { angle: 0 });
b2d.joint.set_local_frame_b(joint, { position: vmath.vector3() });
b2d.joint.set_local_frame_a(joint, { position: vmath.vector3(), angle: 0 });
// @ts-expect-error
b2d.joint.set_local_frame_a(joint, { angel: 0 });
b2d.joint.create_revolute(body, body, {
  local_frame_a: { angle: 0 },
  local_frame_b: { position: vmath.vector3() },
});
b2d.joint.create_motor(body, body, {
  local_frame_a: { angle: 0 },
  local_frame_b: { position: vmath.vector3() },
});
const framePosition: Vector3 = b2d.joint.get_local_frame_a(joint).position;
const frameAngle: number = b2d.joint.get_local_frame_b(joint).angle;
void framePosition;
void frameAngle;
