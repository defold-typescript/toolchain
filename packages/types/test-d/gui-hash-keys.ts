/// <reference path="../index.d.ts" />

// A hash names the property its string names: gui_script.cpp LuaSet resolves either through GetPropertyDesc.

import type { Hash, Matrix4, Opaque, Quaternion, Vector4 } from "../src/core-types";
import type { Equal } from "./type-assert";

declare const node: Opaque<"node">;

type WideRead = number | Vector4 | Quaternion | Matrix4 | number[] | Vector4[] | Matrix4[];

// @ts-expect-error `position` takes a vector, not a number
gui.set(node, hash("position"), 1);
// @ts-expect-error `rotation` takes only a quat
gui.set(node, hash("rotation"), vmath.vector4());
gui.set(node, hash("position"), vmath.vector3());
gui.set(node, hash("rotation"), vmath.quat());

const positionByName = gui.get(node, "position");
const positionByHash = gui.get(node, hash("position"));
const _position: Equal<typeof positionByHash, typeof positionByName> = true;
const rotationByName = gui.get(node, "rotation");
const rotationByHash = gui.get(node, hash("rotation"));
const _rotation: Equal<typeof rotationByHash, typeof rotationByName> = true;

// @ts-expect-error `rotation` animates only to a quat
gui.animate(node, hash("rotation"), 1, gui.EASING_LINEAR, 1);
// @ts-expect-error `rotation` animates only to a quat
gui.animate(
  node,
  hash("rotation"),
  1,
  gui.EASING_LINEAR,
  1,
  0,
  undefined,
  gui.PLAYBACK_ONCE_FORWARD,
);

declare const k: "position" | Hash<"rotation">;
// @ts-expect-error `position` refuses a quat
gui.set(node, k, vmath.quat());

declare const h: Hash;
gui.set(node, h, 1);
const wide = gui.get(node, h);
const _wide: Equal<typeof wide, WideRead> = true;
gui.set(node, h, vmath.vector4(), { index: 1 });

declare const mixed: "position" | Hash;
const mixedRead = gui.get(node, mixed);
const _mixed: Equal<typeof mixedRead, WideRead> = true;

declare const flag: boolean;

// A hash of several names takes only a value every name accepts.
// @ts-expect-error `rotation` refuses a vector3
gui.set(node, hash(flag ? "position" : "rotation"), vmath.vector3());
// @ts-expect-error `position` refuses a quat
gui.set(node, hash(flag ? "position" : "rotation"), vmath.quat());
// @ts-expect-error `rotation` animates only to a quat
gui.animate(node, hash(flag ? "position" : "rotation"), vmath.vector3(), gui.EASING_LINEAR, 1);
// @ts-expect-error `rotation` animates only to a quat
gui.animate(
  node,
  hash(flag ? "position" : "rotation"),
  vmath.vector3(),
  gui.EASING_LINEAR,
  1,
  0,
  undefined,
  gui.PLAYBACK_ONCE_FORWARD,
);
// @ts-expect-error `position` animates to a number or a vector, not a quat
gui.animate(node, hash(flag ? "position" : "rotation"), vmath.quat(), gui.EASING_LINEAR, 1);
// @ts-expect-error `position` animates to a number or a vector, not a quat
gui.animate(
  node,
  hash(flag ? "position" : "rotation"),
  vmath.quat(),
  gui.EASING_LINEAR,
  1,
  0,
  undefined,
  gui.PLAYBACK_ONCE_FORWARD,
);
gui.set(node, hash(flag ? "position" : "scale"), vmath.vector3());
gui.animate(node, hash(flag ? "position" : "scale"), 1, gui.EASING_LINEAR, 1);

// gui_script.cpp LuaGet returns before it reads an options table, and LuaSet ignores one on a node property.
const positionByHashWithOptions = gui.get(node, hash("position"), {});
const _positionByHashWithOptions: Equal<typeof positionByHashWithOptions, Vector4> = true;
const positionByNameWithIndex = gui.get(node, "position", { index: 1 });
const _positionByNameWithIndex: Equal<typeof positionByNameWithIndex, Vector4> = true;
gui.set(node, hash("position"), vmath.vector3(), {});
gui.set(node, gui.PROP_ROTATION, vmath.quat(), {});
// @ts-expect-error `position` takes a vector, not a number
gui.set(node, hash("position"), 1, {});
// gui_script.cpp LuaGet returns before it reads argument 3 on a node property, so a nil there is ignored.
const positionByNameUndefined = gui.get(node, "position", undefined);
const _positionByNameUndefined: Equal<typeof positionByNameUndefined, Vector4> = true;
declare const forwarded: gui.PropertyOptions | undefined;
const positionByHashForwarded = gui.get(node, hash("position"), forwarded);
const _positionByHashForwarded: Equal<typeof positionByHashForwarded, Vector4> = true;
// gameobject_script_util.cpp LuaToPropertyOptions raises on a nil options table.
// @ts-expect-error an options table, when passed, is a table
gui.set(node, "position", vmath.vector3(), undefined);
// @ts-expect-error a material constant's options table, when passed, is a table
gui.get(node, hash("tint"), undefined);
// @ts-expect-error a key that may name a material constant takes a table, when passed
gui.get(node, mixed, undefined);
const mixedReadWithOptions = gui.get(node, mixed, {});
const _mixedWithOptions: Equal<typeof mixedReadWithOptions, WideRead> = true;
declare const maybeConstant: Hash<keyof gui.NodeProperties | "tint">;
// @ts-expect-error a hash that may name a material constant takes a table, when passed
gui.get(node, maybeConstant, undefined);
const maybeConstantRead = gui.get(node, maybeConstant);
const _maybeConstant: Equal<typeof maybeConstantRead, WideRead> = true;
const maybeConstantReadWithOptions = gui.get(node, maybeConstant, {});
const _maybeConstantWithOptions: Equal<typeof maybeConstantReadWithOptions, WideRead> = true;
declare const nodeOnly: Hash<"position" | "scale">;
const nodeOnlyUndefined = gui.get(node, nodeOnly, undefined);
const _nodeOnlyUndefined: Equal<typeof nodeOnlyUndefined, Vector4> = true;

// A hash that may name a node property or a material constant takes neither form.
declare const positionOrTint: Hash<"position" | "tint">;
// @ts-expect-error a hash that may name a node property or a material constant takes neither form
gui.set(node, positionOrTint, vmath.vector4());
// @ts-expect-error a hash that may name a node property or a material constant takes neither form
gui.animate(node, positionOrTint, vmath.vector4(), gui.EASING_LINEAR, 1);
// @ts-expect-error a hash that may name a node property or a material constant takes neither form
gui.set(node, maybeConstant, vmath.vector4());
// Only the wide overload takes a Matrix4, so a hash of material-constant names writes one.
declare const constantsOnly: Hash<"tint" | "tint_array">;
gui.set(node, constantsOnly, vmath.matrix4());

const tintWithIndex = gui.get(node, hash("tint"), { index: 1 });
const _tintWithIndex: Equal<typeof tintWithIndex, WideRead> = true;
