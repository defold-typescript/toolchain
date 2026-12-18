import { defineScript } from "@defold-typescript/types";

const DONE_MARKER = "BULLET3D_PROBE_DONE";
const FAIL_PREFIX = "BULLET3D_PROBE_FAIL\t";
const TOLERANCE = 1e-4;

// The compound object's position in probe.collection.
const COMPOUND_POSITION = vmath.vector3(10, 20, 30);

const GENERIC_REJECTION =
  "Field 'use_linear_reference_frame_a' is ineffective for generic 6-DOF constraints with the bundled Bullet solver.";
const SPRING_REJECTION =
  "Field 'use_linear_reference_frame_a' is ineffective for generic spring 6-DOF constraints with the bundled Bullet solver.";

const corner = vmath.vector3(0, 0, 0);
const rotation = vmath.quat();
const frameA = { frame_a_position: corner, frame_a_rotation: rotation };
const frames = { ...frameA, frame_b_position: corner, frame_b_rotation: rotation };
const sliderFrames = { ...frames, use_linear_reference_frame_a: false };

function check(ok: boolean, what: string): void {
  if (!ok) error(what, 0);
}

function near(actual: number, expected: number): boolean {
  return math.abs(actual - expected) <= TOLERANCE;
}

function expectRejected(ok: boolean, message: unknown, text: string, what: string): void {
  check(!ok, `${what} accepted use_linear_reference_frame_a = false`);
  check(
    typeof message === "string" && message.includes(text),
    `${what} raised ${tostring(message)}, not: ${text}`,
  );
}

function destroyConnecting(
  constraint: bullet3d.constraint.BtTypedConstraint,
  bodyA: Opaque<"btRigidBody">,
  bodyB: Opaque<"btRigidBody"> | undefined,
  what: string,
): void {
  check(bullet3d.constraint.is_valid(constraint), `${what} is not a live constraint`);
  const actualA = bullet3d.constraint.get_body_a(constraint);
  check(actualA === bodyA, `${what} connects body A ${tostring(actualA)}`);
  const actualB = bullet3d.constraint.get_body_b(constraint);
  check(actualB === bodyB, `${what} connects body B ${tostring(actualB)}`);
  bullet3d.constraint.destroy(constraint);
}

function proveShapeIndices(compound: Opaque<"btRigidBody">): void {
  check(bullet3d.collision_object.get_shape_count(compound) === 2, "the compound has two shapes");
  const box = bullet3d.collision_object.get_shape(compound, 1);
  check(bullet3d.shape.get_type(box) === bullet3d.shape.SHAPE_TYPE_BOX, "shape 1 is the box");
  check(bullet3d.shape.get_index(box) === 1, "the box reads back index 1");
  const sphere = bullet3d.collision_object.get_shape(compound, 2);
  check(
    bullet3d.shape.get_type(sphere) === bullet3d.shape.SHAPE_TYPE_SPHERE,
    "shape 2 is the sphere",
  );
  check(bullet3d.shape.get_index(sphere) === 2, "the sphere reads back index 2");
  const [ok, message] = pcall(() => bullet3d.collision_object.get_shape(compound, 0));
  check(!ok, "shape index 0 is rejected");
  check(
    typeof message === "string" &&
      message.includes("shape_index must be an integer between 1 and 2."),
    `shape index 0 raised ${tostring(message)}`,
  );
}

function proveWorldTransform(compound: Opaque<"btRigidBody">): void {
  const [position, orientation] = bullet3d.collision_object.get_world_transform(compound);
  check(types.is_vector3(position), "the first result is a vector3");
  check(types.is_quat(orientation), "the second result is a quaternion");
  check(
    near(position.x, COMPOUND_POSITION.x) &&
      near(position.y, COMPOUND_POSITION.y) &&
      near(position.z, COMPOUND_POSITION.z),
    `the position is ${tostring(position)}`,
  );
  const sign = orientation.w < 0 ? -1 : 1;
  check(
    near(orientation.x, 0) &&
      near(orientation.y, 0) &&
      near(orientation.z, 0) &&
      near(orientation.w * sign, 1),
    `the rotation is ${tostring(orientation)}`,
  );
}

function proveConstraints(a: Opaque<"btRigidBody">, b: Opaque<"btRigidBody">): void {
  destroyConnecting(
    bullet3d.constraint.create_generic_6dof(a, undefined, frameA),
    a,
    undefined,
    "one-body generic 6-DOF",
  );
  destroyConnecting(
    bullet3d.constraint.create_generic_6dof(a, b, {
      ...frames,
      use_linear_reference_frame_a: undefined,
    }),
    a,
    b,
    "two-body generic 6-DOF",
  );
  destroyConnecting(
    bullet3d.constraint.create_generic_6dof_spring(a, b, frames),
    a,
    b,
    "generic spring 6-DOF",
  );

  const slider = bullet3d.constraint.create_slider(a, b, sliderFrames);
  check(
    bullet3d.constraint.get_use_linear_reference_frame_a(slider) === false,
    "the slider reads use_linear_reference_frame_a back as false",
  );
  destroyConnecting(slider, a, b, "slider");

  const [oneBodyOk, oneBodyMessage] = pcall(() => {
    // @ts-expect-error the generic 6-DOF binding raises on any use_linear_reference_frame_a
    bullet3d.constraint.create_generic_6dof(a, undefined, sliderFrames);
  });
  expectRejected(oneBodyOk, oneBodyMessage, GENERIC_REJECTION, "one-body generic 6-DOF");
  const [twoBodyOk, twoBodyMessage] = pcall(() => {
    // @ts-expect-error the generic 6-DOF binding raises on any use_linear_reference_frame_a
    bullet3d.constraint.create_generic_6dof(a, b, sliderFrames);
  });
  expectRejected(twoBodyOk, twoBodyMessage, GENERIC_REJECTION, "two-body generic 6-DOF");
  const [springOk, springMessage] = pcall(() => {
    // @ts-expect-error the generic spring 6-DOF binding raises on any use_linear_reference_frame_a
    bullet3d.constraint.create_generic_6dof_spring(a, b, sliderFrames);
  });
  expectRejected(springOk, springMessage, SPRING_REJECTION, "generic spring 6-DOF");
}

export default defineScript({
  init() {
    return { ran: false };
  },
  update(self) {
    if (self.ran) return;
    const compound = bullet3d.get_rigid_body("/compound#collisionobject");
    const partner = bullet3d.get_rigid_body("/partner#collisionobject");
    if (compound === undefined || partner === undefined) return;
    self.ran = true;
    const [ok, message] = pcall(() => {
      proveShapeIndices(compound);
      proveWorldTransform(compound);
      proveConstraints(compound, partner);
    });
    if (!ok) {
      print(`${FAIL_PREFIX}${tostring(message)}`);
      sys.exit(1);
      return;
    }
    print(DONE_MARKER);
    sys.exit(0);
  },
});
