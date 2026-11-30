/// <reference path="../index.d.ts" />

// The binding builds a fresh value of the argument's kind, so the return is that kind, never a literal or a refinement.

import type { Quaternion, Vector3, Vector4 } from "../src/core-types";
import type { Equal } from "./type-assert";

declare const v3: Vector3;
declare const v4: Vector4;
declare const q: Quaternion;
declare const nv: number | Vector3;
declare const tagged: Vector3 & { readonly tag: "pos" };
declare const vq: Vector3 | Quaternion;
declare const refinedV4: Vector4 & { readonly x: 100 };
declare const refinedQ: Quaternion & { readonly w: 1 };

const clampLiteral = vmath.clamp(100, 0, 1);
const clampV3 = vmath.clamp(v3, 0, 1);
const clampV4 = vmath.clamp(v4, 0, 1);
const clampUnion = vmath.clamp(nv, 0, 1);
const clampV3Bounds = vmath.clamp(v3, v3, v3);
const normalizeTagged = vmath.normalize(tagged);
const normalizeQ = vmath.normalize(q);
const normalizeV4 = vmath.normalize(v4);
const normalizeUnion = vmath.normalize(vq);
const clampRefinedV4 = vmath.clamp(refinedV4, 0, 1);
const normalizeRefinedQ = vmath.normalize(refinedQ);

const _clampLiteral: Equal<typeof clampLiteral, number> = true;
const _clampV3: Equal<typeof clampV3, Vector3> = true;
const _clampV4: Equal<typeof clampV4, Vector4> = true;
const _clampUnion: Equal<typeof clampUnion, number | Vector3> = true;
const _clampV3Bounds: Equal<typeof clampV3Bounds, Vector3> = true;
const _normalizeTagged: Equal<typeof normalizeTagged, Vector3> = true;
const _normalizeQ: Equal<typeof normalizeQ, Quaternion> = true;
const _normalizeV4: Equal<typeof normalizeV4, Vector4> = true;
const _normalizeUnion: Equal<typeof normalizeUnion, Vector3 | Quaternion> = true;
const _clampRefinedV4: Equal<typeof clampRefinedV4, Vector4> = true;
const _normalizeRefinedQ: Equal<typeof normalizeRefinedQ, Quaternion> = true;

// biome-ignore lint/suspicious/noExplicitAny: an untyped argument keeps its untyped return
declare const untyped: any;
const clampAny = vmath.clamp(untyped, 0, 1);
const _clampAny: Equal<typeof clampAny, typeof untyped> = true;

function normalizeInGeneric<V extends Vector3>(v: V): Vector3 {
  return vmath.normalize(v);
}
normalizeInGeneric(tagged);
