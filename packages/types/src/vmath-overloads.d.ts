/** @noSelfInFile */

import type { Quaternion, Vector, Vector3, Vector4 } from "./core-types";

/**
 * The kind of a vmath argument, distributed over a union of kinds: the binding
 * builds a fresh value of the argument's kind, so neither a literal nor a
 * caller's refinement survives. An `any` argument stays `any`.
 */
type VmathKind<T> = 0 extends 1 & T
  ? T
  : T extends number
    ? number
    : T extends Vector4
      ? Vector4
      : T extends Quaternion
        ? Quaternion
        : T extends Vector3
          ? Vector3
          : never;

declare global {
  namespace vmath {
    /**
     * Clamp input value to be in range of [min, max]. In case if input value has vector3|vector4 type
     * return new vector3|vector4 with clamped value at every vector's element.
     * Min/max arguments can be vector3|vector4. In that case clamp excuted per every vector's element
     *
     * @param value - Input value or vector of values
     * @param min - Min value(s) border
     * @param max - Max value(s) border
     * @returns Clamped value or vector
     */
    function clamp<T extends number | Vector3 | Vector4>(
      value: T,
      min: number,
      max: number,
    ): VmathKind<T>;
    /**
     * Clamp input value to be in range of [min, max]. In case if input value has vector3|vector4 type
     * return new vector3|vector4 with clamped value at every vector's element.
     * Min/max arguments can be vector3|vector4. In that case clamp excuted per every vector's element
     *
     * @param value - Input value or vector of values
     * @param min - Min value(s) border
     * @param max - Max value(s) border
     * @returns Clamped value or vector
     */
    function clamp(value: Vector3, min: number | Vector3, max: number | Vector3): Vector3;
    /**
     * Clamp input value to be in range of [min, max]. In case if input value has vector3|vector4 type
     * return new vector3|vector4 with clamped value at every vector's element.
     * Min/max arguments can be vector3|vector4. In that case clamp excuted per every vector's element
     *
     * @param value - Input value or vector of values
     * @param min - Min value(s) border
     * @param max - Max value(s) border
     * @returns Clamped value or vector
     */
    function clamp(value: Vector4, min: number | Vector4, max: number | Vector4): Vector4;
    /**
     * Linearly interpolate between two vectors. The function
     * treats the vectors as positions and interpolates between
     * the positions in a straight line. Lerp is useful to describe
     * transitions from one place to another over time.
     * The function does not clamp t between 0 and 1.
     *
     * @param t - interpolation parameter, 0-1
     * @param v1 - vector to lerp from
     * @param v2 - vector to lerp to
     * @returns the lerped vector
     */
    function lerp(t: number, v1: Vector3, v2: Vector3): Vector3;
    /**
     * Linearly interpolate between two vectors. The function
     * treats the vectors as positions and interpolates between
     * the positions in a straight line. Lerp is useful to describe
     * transitions from one place to another over time.
     * The function does not clamp t between 0 and 1.
     *
     * @param t - interpolation parameter, 0-1
     * @param v1 - vector to lerp from
     * @param v2 - vector to lerp to
     * @returns the lerped vector
     */
    function lerp(t: number, v1: Vector4, v2: Vector4): Vector4;
    /**
     * Linearly interpolate between two quaternions. Linear
     * interpolation of rotations are only useful for small
     * rotations. For interpolations of arbitrary rotations,
     * vmath.slerp yields much better results.
     * The function does not clamp t between 0 and 1.
     *
     * @param t - interpolation parameter, 0-1
     * @param q1 - quaternion to lerp from
     * @param q2 - quaternion to lerp to
     * @returns the lerped quaternion
     */
    function lerp(t: number, q1: Quaternion, q2: Quaternion): Quaternion;
    /**
     * Linearly interpolate between two values. Lerp is useful
     * to describe transitions from one value to another over time.
     * The function does not clamp t between 0 and 1.
     *
     * @param t - interpolation parameter, 0-1
     * @param n1 - number to lerp from
     * @param n2 - number to lerp to
     * @returns the lerped number
     */
    function lerp(t: number, n1: number, n2: number): number;
    /**
     * Converts euler angles in degrees into a quaternion, reading the x, y and z
     * angles from a vector3.
     * The error is guaranteed to be less than 0.001.
     *
     * @param v - vector3 with euler angles in degrees
     * @returns quaternion describing an equivalent rotation (231 (YZX) rotation sequence)
     */
    function euler_to_quat(v: Vector3): Quaternion;
    /**
     * Converts euler angles (x, y, z) in degrees into a quaternion.
     * The error is guaranteed to be less than 0.001.
     *
     * @param x - rotation around x-axis in degrees
     * @param y - rotation around y-axis in degrees
     * @param z - rotation around z-axis in degrees
     * @returns quaternion describing an equivalent rotation (231 (YZX) rotation sequence)
     */
    function euler_to_quat(x: number, y: number, z: number): Quaternion;
    /**
     * Performs an element wise multiplication between two vectors of the same type
     * The returned value is a vector defined as (e.g. for a vector3):
     * `v = vmath.mul_per_elem(a, b) = vmath.vector3(a.x * b.x, a.y * b.y, a.z * b.z)`
     *
     * @param v1 - first vector
     * @param v2 - second vector
     * @returns multiplied vector
     */
    function mul_per_elem(v1: Vector3, v2: Vector3): Vector3;
    /**
     * Performs an element wise multiplication between two vectors of the same type
     * The returned value is a vector defined as (e.g. for a vector3):
     * `v = vmath.mul_per_elem(a, b) = vmath.vector3(a.x * b.x, a.y * b.y, a.z * b.z)`
     *
     * @param v1 - first vector
     * @param v2 - second vector
     * @returns multiplied vector
     */
    function mul_per_elem(v1: Vector4, v2: Vector4): Vector4;
    /**
     * The returned value is a scalar defined as:
     * `P ⋅ Q = |P| |Q| cos θ`
     * where θ is the angle between the vectors P and Q.
     *
     * - If the dot product is positive then the angle between the vectors is below 90 degrees.
     * - If the dot product is zero the vectors are perpendicular (at right-angles to each other).
     * - If the dot product is negative then the angle between the vectors is more than 90 degrees.
     *
     * Both vectors must have the same type: a vector3 paired with a vector4 raises.
     *
     * @param v1 - first vector
     * @param v2 - second vector
     * @returns dot product
     * @example
     * ```ts
     * const vector1 = vmath.vector3(1, 0, 0);
     * const vector2 = vmath.vector3(0, 1, 0);
     *
     * if (vmath.dot(vector1, vector2) === 0) {
     *   // The two vectors are perpendicular (at right-angles to each other)
     *   // ...
     * }
     * ```
     */
    function dot(v1: Vector3, v2: Vector3): number;
    /**
     * The returned value is a scalar defined as:
     * `P ⋅ Q = |P| |Q| cos θ`
     * where θ is the angle between the vectors P and Q.
     *
     * - If the dot product is positive then the angle between the vectors is below 90 degrees.
     * - If the dot product is zero the vectors are perpendicular (at right-angles to each other).
     * - If the dot product is negative then the angle between the vectors is more than 90 degrees.
     *
     * Both vectors must have the same type: a vector3 paired with a vector4 raises.
     *
     * @param v1 - first vector
     * @param v2 - second vector
     * @returns dot product
     * @example
     * ```ts
     * const vector1 = vmath.vector3(1, 0, 0);
     * const vector2 = vmath.vector3(0, 1, 0);
     *
     * if (vmath.dot(vector1, vector2) === 0) {
     *   // The two vectors are perpendicular (at right-angles to each other)
     *   // ...
     * }
     * ```
     */
    function dot(v1: Vector4, v2: Vector4): number;
    /**
     * Normalizes a vector, i.e. returns a new vector with the same
     * direction as the input vector, but with length 1.
     * The length of the vector must be above 0, otherwise a
     * division-by-zero will occur.
     *
     * @param v1 - vector to normalize
     * @returns new normalized vector
     */
    function normalize<T extends Vector3 | Vector4 | Quaternion>(v1: T): VmathKind<T>;
    /**
     * Spherically interpolates between two vectors. The difference to
     * lerp is that slerp treats the vectors as directions instead of
     * positions in space.
     * The direction of the returned vector is interpolated by the angle
     * and the magnitude is interpolated between the magnitudes of the
     * from and to vectors.
     * Slerp is computationally more expensive than lerp.
     * The function does not clamp t between 0 and 1.
     *
     * @param t - interpolation parameter, 0-1
     * @param v1 - vector to slerp from
     * @param v2 - vector to slerp to
     * @returns the slerped vector
     */
    function slerp(t: number, v1: Vector3, v2: Vector3): Vector3;
    /**
     * Spherically interpolates between two vectors. The difference to
     * lerp is that slerp treats the vectors as directions instead of
     * positions in space.
     * The direction of the returned vector is interpolated by the angle
     * and the magnitude is interpolated between the magnitudes of the
     * from and to vectors.
     * Slerp is computationally more expensive than lerp.
     * The function does not clamp t between 0 and 1.
     *
     * @param t - interpolation parameter, 0-1
     * @param v1 - vector to slerp from
     * @param v2 - vector to slerp to
     * @returns the slerped vector
     */
    function slerp(t: number, v1: Vector4, v2: Vector4): Vector4;
    /**
     * Slerp travels the torque-minimal path maintaining constant
     * velocity, which means it travels along the straightest path along
     * the rounded surface of a sphere. Slerp is useful for interpolation
     * of rotations.
     * The function does not clamp t between 0 and 1.
     *
     * @param t - interpolation parameter, 0-1
     * @param q1 - quaternion to slerp from
     * @param q2 - quaternion to slerp to
     * @returns the slerped quaternion
     */
    function slerp(t: number, q1: Quaternion, q2: Quaternion): Quaternion;
    /**
     * Creates an empty vector. The engine raises on an explicit nil, so this
     * form takes no argument at all.
     *
     * @returns new vector
     */
    function vector(): Vector;
    /**
     * Creates a vector of arbitrary size. The vector is initialized
     * with numeric values from a table.
     * The table values are converted to floating point
     * values. If a value cannot be converted, a 0 is stored in that
     * value position in the vector.
     *
     * @param t - table of numbers
     * @returns new vector
     * @example
     * ```ts
     * // How to create a vector with custom data to be used for animation easing:
     * const values = [0, 0.5, 0];
     * const vec = vmath.vector(values);
     * print(vec); // => vmath.vector (size: 3)
     * print(vec[2]); // => 0.5
     * ```
     */
    function vector(t: number[]): Vector;
  }
}
