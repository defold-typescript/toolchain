/** @noSelfInFile */
import type { Opaque, Vector3 } from "../src/core-types";

declare global {
  /**
   * Functions for interacting with native Box2D joints.
   */
  namespace b2d.joint {
    type B2Joint = Opaque<"b2Joint">;
    /**
     * Box2D distance-joint definition
     */
    interface DistanceDefinition {
      /**
       * Local anchor on the first body (Box2D v2).
       */
      local_anchor_a?: Vector3;
      /**
       * Local anchor on the second body (Box2D v2).
       */
      local_anchor_b?: Vector3;
      /**
       * Local joint frame on the first body (Box2D v3).
       */
      local_frame_a?: Partial<b2d.Transform>;
      /**
       * Local joint frame on the second body (Box2D v3).
       */
      local_frame_b?: Partial<b2d.Transform>;
      /**
       * Rest length.
       */
      length?: number;
      /**
       * Minimum length.
       */
      min_length?: number;
      /**
       * Maximum length.
       */
      max_length?: number;
      /**
       * Whether the spring is enabled.
       */
      enable_spring?: boolean;
      /**
       * Spring frequency in hertz.
       */
      hertz?: number;
      /**
       * Legacy spring frequency alias.
       */
      frequency?: number;
      /**
       * Spring damping ratio.
       */
      damping_ratio?: number;
      /**
       * Legacy spring damping-ratio alias.
       */
      damping?: number;
      /**
       * Whether length limits are enabled.
       */
      enable_limit?: boolean;
      /**
       * Whether the motor is enabled.
       */
      enable_motor?: boolean;
      /**
       * Maximum motor force.
       */
      max_motor_force?: number;
      /**
       * Motor speed.
       */
      motor_speed?: number;
      /**
       * Whether connected bodies collide.
       */
      collide_connected?: boolean;
    }
    type FilterDefinition = {};
    /**
     * Box2D friction-joint definition
     */
    interface FrictionDefinition {
      /**
       * Local anchor on the first body.
       */
      local_anchor_a?: Vector3;
      /**
       * Local anchor on the second body.
       */
      local_anchor_b?: Vector3;
      /**
       * Maximum friction force.
       */
      max_force?: number;
      /**
       * Maximum friction torque.
       */
      max_torque?: number;
      /**
       * Whether connected bodies collide.
       */
      collide_connected?: boolean;
    }
    /**
     * Box2D gear-joint definition
     */
    interface GearDefinition {
      /**
       * Gear ratio.
       */
      ratio?: number;
      /**
       * Whether connected bodies collide.
       */
      collide_connected?: boolean;
    }
    /**
     * Box2D motor-joint definition
     */
    interface MotorDefinition {
      /**
       * Local joint frame on the first body.
       */
      local_frame_a?: Partial<b2d.Transform>;
      /**
       * Local joint frame on the second body.
       */
      local_frame_b?: Partial<b2d.Transform>;
      /**
       * Target relative linear velocity.
       */
      linear_velocity?: Vector3;
      /**
       * Target relative angular velocity in radians per second.
       */
      angular_velocity?: number;
      /**
       * Maximum velocity motor force. Defaults to zero.
       */
      max_velocity_force?: number;
      /**
       * Maximum velocity motor torque. Defaults to zero.
       */
      max_velocity_torque?: number;
      /**
       * Linear spring frequency.
       */
      linear_hertz?: number;
      /**
       * Linear spring damping ratio.
       */
      linear_damping_ratio?: number;
      /**
       * Maximum spring force. Defaults to zero.
       */
      max_spring_force?: number;
      /**
       * Angular spring frequency.
       */
      angular_hertz?: number;
      /**
       * Angular spring damping ratio.
       */
      angular_damping_ratio?: number;
      /**
       * Maximum spring torque. Defaults to zero.
       */
      max_spring_torque?: number;
      /**
       * Whether connected bodies collide.
       */
      collide_connected?: boolean;
    }
    /**
     * Box2D v2 mouse-joint definition
     */
    interface MouseDefinition {
      /**
       * Target position.
       */
      target?: Vector3;
      /**
       * Maximum force.
       */
      max_force?: number;
      /**
       * Spring frequency in hertz.
       */
      hertz?: number;
      /**
       * Legacy spring frequency alias.
       */
      frequency?: number;
      /**
       * Spring damping ratio.
       */
      damping_ratio?: number;
      /**
       * Legacy spring damping-ratio alias.
       */
      damping?: number;
      /**
       * Whether connected bodies collide.
       */
      collide_connected?: boolean;
    }
    /**
     * Box2D prismatic-joint definition
     */
    interface PrismaticDefinition {
      /**
       * Local anchor on the first body (Box2D v2).
       */
      local_anchor_a?: Vector3;
      /**
       * Local anchor on the second body (Box2D v2).
       */
      local_anchor_b?: Vector3;
      /**
       * Local joint frame on the first body (Box2D v3). Its x-axis defines the translation or suspension axis.
       */
      local_frame_a?: Partial<b2d.Transform>;
      /**
       * Local joint frame on the second body (Box2D v3). Relative frame angles replace reference_angle.
       */
      local_frame_b?: Partial<b2d.Transform>;
      /**
       * Local translation axis on the first body (Box2D v2).
       */
      local_axis_a?: Vector3;
      /**
       * Reference angle (Box2D v2).
       */
      reference_angle?: number;
      /**
       * Whether the spring is enabled.
       */
      enable_spring?: boolean;
      /**
       * Spring frequency in hertz.
       */
      hertz?: number;
      /**
       * Legacy spring frequency alias.
       */
      frequency?: number;
      /**
       * Spring damping ratio.
       */
      damping_ratio?: number;
      /**
       * Legacy spring damping-ratio alias.
       */
      damping?: number;
      /**
       * Whether translation limits are enabled.
       */
      enable_limit?: boolean;
      /**
       * Lower translation limit.
       */
      lower_translation?: number;
      /**
       * Upper translation limit.
       */
      upper_translation?: number;
      /**
       * Whether the motor is enabled.
       */
      enable_motor?: boolean;
      /**
       * Maximum motor force.
       */
      max_motor_force?: number;
      /**
       * Motor speed.
       */
      motor_speed?: number;
      /**
       * Whether connected bodies collide.
       */
      collide_connected?: boolean;
    }
    /**
     * Box2D pulley-joint definition
     */
    interface PulleyDefinition {
      /**
       * First ground anchor.
       */
      ground_anchor_a?: Vector3;
      /**
       * Second ground anchor.
       */
      ground_anchor_b?: Vector3;
      /**
       * Local anchor on the first body.
       */
      local_anchor_a?: Vector3;
      /**
       * Local anchor on the second body.
       */
      local_anchor_b?: Vector3;
      /**
       * First segment length.
       */
      length_a?: number;
      /**
       * Second segment length.
       */
      length_b?: number;
      /**
       * Pulley ratio.
       */
      ratio?: number;
      /**
       * Whether connected bodies collide.
       */
      collide_connected?: boolean;
    }
    /**
     * Box2D revolute-joint definition
     */
    interface RevoluteDefinition {
      /**
       * Local anchor on the first body (Box2D v2).
       */
      local_anchor_a?: Vector3;
      /**
       * Local anchor on the second body (Box2D v2).
       */
      local_anchor_b?: Vector3;
      /**
       * Local joint frame on the first body (Box2D v3).
       */
      local_frame_a?: Partial<b2d.Transform>;
      /**
       * Local joint frame on the second body (Box2D v3). Relative frame angles replace reference_angle.
       */
      local_frame_b?: Partial<b2d.Transform>;
      /**
       * Reference angle (Box2D v2).
       */
      reference_angle?: number;
      /**
       * Whether the spring is enabled.
       */
      enable_spring?: boolean;
      /**
       * Spring frequency in hertz.
       */
      hertz?: number;
      /**
       * Legacy spring frequency alias.
       */
      frequency?: number;
      /**
       * Spring damping ratio.
       */
      damping_ratio?: number;
      /**
       * Legacy spring damping-ratio alias.
       */
      damping?: number;
      /**
       * Whether angular limits are enabled.
       */
      enable_limit?: boolean;
      /**
       * Lower angular limit.
       */
      lower_angle?: number;
      /**
       * Upper angular limit.
       */
      upper_angle?: number;
      /**
       * Whether the motor is enabled.
       */
      enable_motor?: boolean;
      /**
       * Maximum motor torque.
       */
      max_motor_torque?: number;
      /**
       * Motor speed.
       */
      motor_speed?: number;
      /**
       * Whether connected bodies collide.
       */
      collide_connected?: boolean;
    }
    /**
     * Box2D rope-joint definition
     */
    interface RopeDefinition {
      /**
       * Local anchor on the first body.
       */
      local_anchor_a?: Vector3;
      /**
       * Local anchor on the second body.
       */
      local_anchor_b?: Vector3;
      /**
       * Maximum rope length.
       */
      max_length?: number;
      /**
       * Whether connected bodies collide.
       */
      collide_connected?: boolean;
    }
    /**
     * Box2D weld-joint definition
     */
    interface WeldDefinition {
      /**
       * Local anchor on the first body (Box2D v2).
       */
      local_anchor_a?: Vector3;
      /**
       * Local anchor on the second body (Box2D v2).
       */
      local_anchor_b?: Vector3;
      /**
       * Local joint frame on the first body (Box2D v3).
       */
      local_frame_a?: Partial<b2d.Transform>;
      /**
       * Local joint frame on the second body (Box2D v3). Relative frame angles replace reference_angle.
       */
      local_frame_b?: Partial<b2d.Transform>;
      /**
       * Reference angle (Box2D v2).
       */
      reference_angle?: number;
      /**
       * Legacy spring frequency in hertz.
       */
      hertz?: number;
      /**
       * Legacy spring frequency.
       */
      frequency?: number;
      /**
       * Legacy spring damping ratio.
       */
      damping_ratio?: number;
      /**
       * Legacy spring damping-ratio alias.
       */
      damping?: number;
      /**
       * Linear spring frequency in hertz.
       */
      linear_hertz?: number;
      /**
       * Angular spring frequency in hertz.
       */
      angular_hertz?: number;
      /**
       * Linear damping ratio.
       */
      linear_damping_ratio?: number;
      /**
       * Angular damping ratio.
       */
      angular_damping_ratio?: number;
      /**
       * Whether connected bodies collide.
       */
      collide_connected?: boolean;
    }
    /**
     * Box2D wheel-joint definition
     */
    interface WheelDefinition {
      /**
       * Local anchor on the first body (Box2D v2).
       */
      local_anchor_a?: Vector3;
      /**
       * Local anchor on the second body (Box2D v2).
       */
      local_anchor_b?: Vector3;
      /**
       * Local joint frame on the first body (Box2D v3). Its x-axis defines the translation or suspension axis.
       */
      local_frame_a?: Partial<b2d.Transform>;
      /**
       * Local joint frame on the second body (Box2D v3).
       */
      local_frame_b?: Partial<b2d.Transform>;
      /**
       * Local suspension axis on the first body (Box2D v2).
       */
      local_axis_a?: Vector3;
      /**
       * Whether the spring is enabled.
       */
      enable_spring?: boolean;
      /**
       * Spring frequency in hertz.
       */
      hertz?: number;
      /**
       * Legacy spring frequency alias.
       */
      frequency?: number;
      /**
       * Spring damping ratio.
       */
      damping_ratio?: number;
      /**
       * Legacy spring damping-ratio alias.
       */
      damping?: number;
      /**
       * Whether translation limits are enabled.
       */
      enable_limit?: boolean;
      /**
       * Lower translation limit.
       */
      lower_translation?: number;
      /**
       * Upper translation limit.
       */
      upper_translation?: number;
      /**
       * Whether the motor is enabled.
       */
      enable_motor?: boolean;
      /**
       * Maximum motor torque.
       */
      max_motor_torque?: number;
      /**
       * Motor speed.
       */
      motor_speed?: number;
      /**
       * Whether connected bodies collide.
       */
      collide_connected?: boolean;
    }
    type JointType = typeof b2d.joint.JOINT_TYPE_DISTANCE | typeof b2d.joint.JOINT_TYPE_FILTER | typeof b2d.joint.JOINT_TYPE_FRICTION | typeof b2d.joint.JOINT_TYPE_GEAR | typeof b2d.joint.JOINT_TYPE_MOTOR | typeof b2d.joint.JOINT_TYPE_MOUSE | typeof b2d.joint.JOINT_TYPE_PRISMATIC | typeof b2d.joint.JOINT_TYPE_PULLEY | typeof b2d.joint.JOINT_TYPE_REVOLUTE | typeof b2d.joint.JOINT_TYPE_ROPE | typeof b2d.joint.JOINT_TYPE_UNKNOWN | typeof b2d.joint.JOINT_TYPE_WELD | typeof b2d.joint.JOINT_TYPE_WHEEL;
    type LimitState = typeof b2d.joint.LIMIT_STATE_AT_LOWER | typeof b2d.joint.LIMIT_STATE_AT_UPPER | typeof b2d.joint.LIMIT_STATE_EQUAL | typeof b2d.joint.LIMIT_STATE_INACTIVE;
    /**
     * Distance joint type.
     */
    const JOINT_TYPE_DISTANCE: number & { readonly __brand: "b2d.joint.JOINT_TYPE_DISTANCE" };
    /**
     * Filter joint type.
     */
    const JOINT_TYPE_FILTER: number & { readonly __brand: "b2d.joint.JOINT_TYPE_FILTER" };
    /**
     * Friction joint type.
     */
    const JOINT_TYPE_FRICTION: number & { readonly __brand: "b2d.joint.JOINT_TYPE_FRICTION" };
    /**
     * Gear joint type.
     */
    const JOINT_TYPE_GEAR: number & { readonly __brand: "b2d.joint.JOINT_TYPE_GEAR" };
    /**
     * Motor joint type.
     */
    const JOINT_TYPE_MOTOR: number & { readonly __brand: "b2d.joint.JOINT_TYPE_MOTOR" };
    /**
     * Mouse joint type.
     */
    const JOINT_TYPE_MOUSE: number & { readonly __brand: "b2d.joint.JOINT_TYPE_MOUSE" };
    /**
     * Prismatic joint type.
     */
    const JOINT_TYPE_PRISMATIC: number & { readonly __brand: "b2d.joint.JOINT_TYPE_PRISMATIC" };
    /**
     * Pulley joint type.
     */
    const JOINT_TYPE_PULLEY: number & { readonly __brand: "b2d.joint.JOINT_TYPE_PULLEY" };
    /**
     * Revolute joint type.
     */
    const JOINT_TYPE_REVOLUTE: number & { readonly __brand: "b2d.joint.JOINT_TYPE_REVOLUTE" };
    /**
     * Rope joint type.
     */
    const JOINT_TYPE_ROPE: number & { readonly __brand: "b2d.joint.JOINT_TYPE_ROPE" };
    /**
     * Unknown joint type.
     */
    const JOINT_TYPE_UNKNOWN: number & { readonly __brand: "b2d.joint.JOINT_TYPE_UNKNOWN" };
    /**
     * Weld joint type.
     */
    const JOINT_TYPE_WELD: number & { readonly __brand: "b2d.joint.JOINT_TYPE_WELD" };
    /**
     * Wheel joint type.
     */
    const JOINT_TYPE_WHEEL: number & { readonly __brand: "b2d.joint.JOINT_TYPE_WHEEL" };
    /**
     * At lower limit state.
     */
    const LIMIT_STATE_AT_LOWER: number & { readonly __brand: "b2d.joint.LIMIT_STATE_AT_LOWER" };
    /**
     * At upper limit state.
     */
    const LIMIT_STATE_AT_UPPER: number & { readonly __brand: "b2d.joint.LIMIT_STATE_AT_UPPER" };
    /**
     * Equal limits state.
     */
    const LIMIT_STATE_EQUAL: number & { readonly __brand: "b2d.joint.LIMIT_STATE_EQUAL" };
    /**
     * Inactive limit state.
     */
    const LIMIT_STATE_INACTIVE: number & { readonly __brand: "b2d.joint.LIMIT_STATE_INACTIVE" };
    /**
     * Create a distance joint.
     *
     * @param body_a - first body
     * @param body_b - second body
     * @param definition - optional joint definition
     * @returns created joint
     */
    function create_distance(body_a: Opaque<"b2Body">, body_b: Opaque<"b2Body">, definition?: b2d.joint.DistanceDefinition): Opaque<"b2Joint">;
    /**
     * Create a filter joint.
     *
     * @param body_a - first body
     * @param body_b - second body
     * @param definition - optional definition table
     * @returns created joint
     */
    function create_filter(body_a: Opaque<"b2Body">, body_b: Opaque<"b2Body">, definition?: b2d.joint.FilterDefinition): Opaque<"b2Joint">;
    /**
     * Create a friction joint.
     *
     * @param body_a - first body
     * @param body_b - second body
     * @param definition - optional joint definition
     * @returns created joint
     */
    function create_friction(body_a: Opaque<"b2Body">, body_b: Opaque<"b2Body">, definition?: b2d.joint.FrictionDefinition): Opaque<"b2Joint">;
    /**
     * Create a gear joint.
     *
     * @param joint1 - first revolute or prismatic joint
     * @param joint2 - second revolute or prismatic joint
     * @param definition - optional joint definition
     * @returns created joint
     */
    function create_gear(joint1: Opaque<"b2Joint">, joint2: Opaque<"b2Joint">, definition?: b2d.joint.GearDefinition): Opaque<"b2Joint">;
    /**
     * Create a motor joint.
     *
     * @param body_a - first body
     * @param body_b - second body
     * @param definition - optional joint definition
     * @returns created joint
     */
    function create_motor(body_a: Opaque<"b2Body">, body_b: Opaque<"b2Body">, definition?: b2d.joint.MotorDefinition): Opaque<"b2Joint">;
    /**
     * Create a mouse joint.
     *
     * @param body_a - first body
     * @param body_b - second body
     * @param definition - optional joint definition
     * @returns created joint
     */
    function create_mouse(body_a: Opaque<"b2Body">, body_b: Opaque<"b2Body">, definition?: b2d.joint.MouseDefinition): Opaque<"b2Joint">;
    /**
     * Create a prismatic joint.
     *
     * @param body_a - first body
     * @param body_b - second body
     * @param definition - optional joint definition
     * @returns created joint
     */
    function create_prismatic(body_a: Opaque<"b2Body">, body_b: Opaque<"b2Body">, definition?: b2d.joint.PrismaticDefinition): Opaque<"b2Joint">;
    /**
     * Create a pulley joint.
     *
     * @param body_a - first body
     * @param body_b - second body
     * @param definition - optional joint definition
     * @returns created joint
     */
    function create_pulley(body_a: Opaque<"b2Body">, body_b: Opaque<"b2Body">, definition?: b2d.joint.PulleyDefinition): Opaque<"b2Joint">;
    /**
     * Create a revolute joint.
     *
     * @param body_a - first body
     * @param body_b - second body
     * @param definition - optional joint definition
     * @returns created joint
     */
    function create_revolute(body_a: Opaque<"b2Body">, body_b: Opaque<"b2Body">, definition?: b2d.joint.RevoluteDefinition): Opaque<"b2Joint">;
    /**
     * Create a rope joint.
     *
     * @param body_a - first body
     * @param body_b - second body
     * @param definition - optional joint definition
     * @returns created joint
     */
    function create_rope(body_a: Opaque<"b2Body">, body_b: Opaque<"b2Body">, definition?: b2d.joint.RopeDefinition): Opaque<"b2Joint">;
    /**
     * Create a weld joint.
     *
     * @param body_a - first body
     * @param body_b - second body
     * @param definition - optional joint definition
     * @returns created joint
     */
    function create_weld(body_a: Opaque<"b2Body">, body_b: Opaque<"b2Body">, definition?: b2d.joint.WeldDefinition): Opaque<"b2Joint">;
    /**
     * Create a wheel joint.
     *
     * @param body_a - first body
     * @param body_b - second body
     * @param definition - optional joint definition
     * @returns created joint
     */
    function create_wheel(body_a: Opaque<"b2Body">, body_b: Opaque<"b2Body">, definition?: b2d.joint.WheelDefinition): Opaque<"b2Joint">;
    /**
     * Destroy a joint created by `b2d.joint`.
     *
     * @param joint - joint
     */
    function destroy(joint: Opaque<"b2Joint">): void;
    /**
     * Enable or disable joint limits.
     *
     * @param joint - prismatic or revolute joint
     * @param enable - true to enable limits
     */
    function enable_limit(joint: Opaque<"b2Joint">, enable: boolean): void;
    /**
     * Enable or disable the joint motor.
     *
     * @param joint - prismatic, revolute, or wheel joint
     * @param enable - true to enable the motor
     */
    function enable_motor(joint: Opaque<"b2Joint">, enable: boolean): void;
    /**
     * Enable or disable joint spring behavior.
     *
     * @param joint - distance, prismatic, revolute, or wheel joint
     * @param enable - true to enable the spring
     */
    function enable_spring(joint: Opaque<"b2Joint">, enable: boolean): void;
    /**
     * Get the world anchor on body A.
     *
     * @param joint - joint
     * @returns world anchor
     */
    function get_anchor_a(joint: Opaque<"b2Joint">): Vector3;
    /**
     * Get the world anchor on body B.
     *
     * @param joint - joint
     * @returns world anchor
     */
    function get_anchor_b(joint: Opaque<"b2Joint">): Vector3;
    /**
     * Get weld or motor joint angular damping ratio.
     *
     * @param joint - weld or motor joint
     * @returns damping ratio
     */
    function get_angular_damping_ratio(joint: Opaque<"b2Joint">): number;
    /**
     * Get weld or motor joint angular frequency.
     *
     * @param joint - weld or motor joint
     * @returns frequency in hertz
     */
    function get_angular_hertz(joint: Opaque<"b2Joint">): number;
    /**
     * Get motor joint angular velocity.
     *
     * @param joint - motor joint
     * @returns angular velocity
     */
    function get_angular_velocity(joint: Opaque<"b2Joint">): number;
    /**
     * Get the first body connected to a joint.
     *
     * @param joint - joint
     * @returns body A
     */
    function get_body_a(joint: Opaque<"b2Joint">): Opaque<"b2Body">;
    /**
     * Get the second body connected to a joint.
     *
     * @param joint - joint
     * @returns body B
     */
    function get_body_b(joint: Opaque<"b2Joint">): Opaque<"b2Body">;
    /**
     * Get whether connected bodies can collide.
     *
     * @param joint - joint
     * @returns true if connected bodies can collide
     */
    function get_collide_connected(joint: Opaque<"b2Joint">): boolean;
    /**
     * Get the stiffness of an individual joint constraint (Box2D v3).
     *
     * @param joint - joint
     */
    function get_constraint_tuning(joint: Opaque<"b2Joint">): LuaMultiReturn<[number, number]>;
    /**
     * Get the current distance joint length.
     *
     * @param joint - distance joint
     * @returns current length in project units
     */
    function get_current_length(joint: Opaque<"b2Joint">): number;
    /**
     * Get spring damping ratio.
     *
     * @param joint - distance, mouse, weld, or wheel joint
     * @returns damping ratio
     */
    function get_damping_ratio(joint: Opaque<"b2Joint">): number;
    /**
     * Get spring frequency.
     *
     * @param joint - distance, mouse, weld, or wheel joint
     * @returns frequency in hertz
     */
    function get_frequency(joint: Opaque<"b2Joint">): number;
    /**
     * Get pulley ground anchor A.
     *
     * @param joint - pulley joint
     * @returns world anchor
     */
    function get_ground_anchor_a(joint: Opaque<"b2Joint">): Vector3;
    /**
     * Get pulley ground anchor B.
     *
     * @param joint - pulley joint
     * @returns world anchor
     */
    function get_ground_anchor_b(joint: Opaque<"b2Joint">): Vector3;
    /**
     * Alias for `b2d.joint.get_frequency`.
     *
     * @param joint - distance, mouse, weld, or wheel joint
     * @returns frequency in hertz
     */
    function get_hertz(joint: Opaque<"b2Joint">): number;
    /**
     * Get revolute joint angle.
     *
     * @param joint - revolute joint
     * @returns angle in radians
     */
    function get_joint_angle(joint: Opaque<"b2Joint">): number;
    /**
     * Get joint speed.
     *
     * @param joint - prismatic, revolute, or wheel joint
     * @returns joint speed
     */
    function get_joint_speed(joint: Opaque<"b2Joint">): number;
    /**
     * Get joint translation.
     *
     * @param joint - prismatic or wheel joint
     * @returns translation in project units
     */
    function get_joint_translation(joint: Opaque<"b2Joint">): number;
    /**
     * Get the first joint connected to a gear joint.
     *
     * @param joint - gear joint
     * @returns first connected joint
     */
    function get_joint1(joint: Opaque<"b2Joint">): Opaque<"b2Joint">;
    /**
     * Get the second joint connected to a gear joint.
     *
     * @param joint - gear joint
     * @returns second connected joint
     */
    function get_joint2(joint: Opaque<"b2Joint">): Opaque<"b2Joint">;
    /**
     * Get the distance joint length.
     *
     * @param joint - distance joint
     * @returns length in project units
     */
    function get_length(joint: Opaque<"b2Joint">): number;
    /**
     * Get pulley segment length A.
     *
     * @param joint - pulley joint
     * @returns length in project units
     */
    function get_length_a(joint: Opaque<"b2Joint">): number;
    /**
     * Get pulley segment length B.
     *
     * @param joint - pulley joint
     * @returns length in project units
     */
    function get_length_b(joint: Opaque<"b2Joint">): number;
    /**
     * Get rope limit state.
     *
     * @param joint - rope joint
     * @returns one of the `LIMIT_STATE_*` constants
     */
    function get_limit_state(joint: Opaque<"b2Joint">): b2d.joint.LimitState;
    /**
     * Get weld or motor joint linear damping ratio.
     *
     * @param joint - weld or motor joint
     * @returns damping ratio
     */
    function get_linear_damping_ratio(joint: Opaque<"b2Joint">): number;
    /**
     * Get weld or motor joint linear frequency.
     *
     * @param joint - weld or motor joint
     * @returns frequency in hertz
     */
    function get_linear_hertz(joint: Opaque<"b2Joint">): number;
    /**
     * Get motor joint linear velocity.
     *
     * @param joint - motor joint
     * @returns linear velocity
     */
    function get_linear_velocity(joint: Opaque<"b2Joint">): Vector3;
    /**
     * Get the local anchor on body A.
     *
     * @param joint - joint
     * @returns local anchor
     */
    function get_local_anchor_a(joint: Opaque<"b2Joint">): Vector3;
    /**
     * Get the local anchor on body B.
     *
     * @param joint - joint
     * @returns local anchor
     */
    function get_local_anchor_b(joint: Opaque<"b2Joint">): Vector3;
    /**
     * Get the local axis on body A.
     *
     * @param joint - prismatic or wheel joint
     * @returns local axis
     */
    function get_local_axis_a(joint: Opaque<"b2Joint">): Vector3;
    /**
     * Get the local frame on body A.
     *
     * @param joint - joint
     * @returns Local frame with position (vector3) and angle (radians).
     */
    function get_local_frame_a(joint: Opaque<"b2Joint">): b2d.Transform;
    /**
     * Get the local frame on body B.
     *
     * @param joint - joint
     * @returns Local frame with position (vector3) and angle (radians).
     */
    function get_local_frame_b(joint: Opaque<"b2Joint">): b2d.Transform;
    /**
     * Get the lower joint limit.
     *
     * @param joint - prismatic or revolute joint
     * @returns lower limit
     */
    function get_lower_limit(joint: Opaque<"b2Joint">): number;
    /**
     * Get maximum force.
     *
     * @param joint - mouse or friction joint
     * @returns maximum force
     */
    function get_max_force(joint: Opaque<"b2Joint">): number;
    /**
     * Get rope maximum length.
     *
     * @param joint - rope joint
     * @returns maximum length in project units
     */
    function get_max_length(joint: Opaque<"b2Joint">): number;
    /**
     * Get maximum motor force.
     *
     * @param joint - prismatic joint
     * @returns maximum motor force
     */
    function get_max_motor_force(joint: Opaque<"b2Joint">): number;
    /**
     * Get maximum motor torque.
     *
     * @param joint - revolute or wheel joint
     * @returns maximum motor torque
     */
    function get_max_motor_torque(joint: Opaque<"b2Joint">): number;
    /**
     * Get motor joint max spring force.
     *
     * @param joint - motor joint
     * @returns max spring force
     */
    function get_max_spring_force(joint: Opaque<"b2Joint">): number;
    /**
     * Get motor joint max spring torque.
     *
     * @param joint - motor joint
     * @returns max spring torque
     */
    function get_max_spring_torque(joint: Opaque<"b2Joint">): number;
    /**
     * Get maximum torque.
     *
     * @param joint - friction joint
     * @returns maximum torque
     */
    function get_max_torque(joint: Opaque<"b2Joint">): number;
    /**
     * Get motor joint max velocity force.
     *
     * @param joint - motor joint
     * @returns max velocity force
     */
    function get_max_velocity_force(joint: Opaque<"b2Joint">): number;
    /**
     * Get maximum torque.
     *
     * @param joint - motor joint
     * @returns maximum torque
     */
    function get_max_velocity_torque(joint: Opaque<"b2Joint">): number;
    /**
     * Get the distance joint minimum length.
     *
     * @param joint - distance joint
     * @returns minimum length in project units
     */
    function get_min_length(joint: Opaque<"b2Joint">): number;
    /**
     * Get current motor force.
     *
     * @param joint - distance or prismatic joint
     * @returns motor force
     */
    function get_motor_force(joint: Opaque<"b2Joint">): number;
    /**
     * Get current motor force.
     *
     * @param joint - prismatic joint
     * @param inv_dt - inverse time step
     * @returns motor force
     */
    function get_motor_force(joint: Opaque<"b2Joint">, inv_dt?: number): number;
    /**
     * Get motor speed.
     *
     * @param joint - prismatic, revolute, or wheel joint
     * @returns motor speed
     */
    function get_motor_speed(joint: Opaque<"b2Joint">): number;
    /**
     * Get current motor torque.
     *
     * @param joint - revolute or wheel joint
     * @returns motor torque
     */
    function get_motor_torque(joint: Opaque<"b2Joint">): number;
    /**
     * Get current motor torque.
     *
     * @param joint - revolute or wheel joint
     * @param inv_dt - inverse time step
     * @returns motor torque
     */
    function get_motor_torque(joint: Opaque<"b2Joint">, inv_dt?: number): number;
    /**
     * Get the target for a mouse joint.
     *
     * @param joint - mouse joint
     * @returns world target
     */
    function get_mouse_target(joint: Opaque<"b2Joint">): Vector3;
    /**
     * Get joint ratio.
     *
     * @param joint - pulley or gear joint
     * @returns joint ratio
     */
    function get_ratio(joint: Opaque<"b2Joint">): number;
    /**
     * Get reaction force.
     *
     * @param joint - joint
     * @returns reaction force
     */
    function get_reaction_force(joint: Opaque<"b2Joint">): Vector3;
    /**
     * Get reaction force.
     *
     * @param joint - joint
     * @param inv_dt - inverse time step
     * @returns reaction force
     */
    function get_reaction_force(joint: Opaque<"b2Joint">, inv_dt?: number): Vector3;
    /**
     * Get reaction torque.
     *
     * @param joint - joint
     * @returns reaction torque
     */
    function get_reaction_torque(joint: Opaque<"b2Joint">): number;
    /**
     * Get reaction torque.
     *
     * @param joint - joint
     * @param inv_dt - inverse time step
     * @returns reaction torque
     */
    function get_reaction_torque(joint: Opaque<"b2Joint">, inv_dt?: number): number;
    /**
     * Get the reference angle.
     *
     * @param joint - prismatic, revolute, or weld joint
     * @returns reference angle in radians
     */
    function get_reference_angle(joint: Opaque<"b2Joint">): number;
    /**
     * Alias for `b2d.joint.get_damping_ratio`.
     *
     * @param joint - distance, mouse, weld, or wheel joint
     * @returns damping ratio
     */
    function get_spring_damping_ratio(joint: Opaque<"b2Joint">): number;
    /**
     * Get spring frequency.
     *
     * @param joint - distance, prismatic, revolute, or wheel joint
     * @returns frequency in hertz
     */
    function get_spring_hertz(joint: Opaque<"b2Joint">): number;
    /**
     * Get the joint type.
     *
     * @param joint - joint
     * @returns one of the `JOINT_TYPE_*` constants
     */
    function get_type(joint: Opaque<"b2Joint">): b2d.joint.JointType;
    /**
     * Get the upper joint limit.
     *
     * @param joint - prismatic or revolute joint
     * @returns upper limit
     */
    function get_upper_limit(joint: Opaque<"b2Joint">): number;
    /**
     * Get the world owning a joint.
     *
     * @param joint - joint
     * @returns owning world
     */
    function get_world(joint: Opaque<"b2Joint">): Opaque<"b2World">;
    /**
     * Get whether the joint is active.
     *
     * @param joint - joint
     * @returns true if the joint is active
     */
    function is_active(joint: Opaque<"b2Joint">): boolean;
    /**
     * Get whether joint limits are enabled.
     *
     * @param joint - prismatic or revolute joint
     * @returns true if limits are enabled
     */
    function is_limit_enabled(joint: Opaque<"b2Joint">): boolean;
    /**
     * Get whether the joint motor is enabled.
     *
     * @param joint - prismatic, revolute, or wheel joint
     * @returns true if the motor is enabled
     */
    function is_motor_enabled(joint: Opaque<"b2Joint">): boolean;
    /**
     * Get whether joint spring behavior is enabled.
     *
     * @param joint - distance, prismatic, revolute, or wheel joint
     * @returns true if the spring is enabled
     */
    function is_spring_enabled(joint: Opaque<"b2Joint">): boolean;
    /**
     * Validate a joint handle.
     *
     * @param joint - joint
     * @returns true if the joint handle still refers to a live Box2D joint
     */
    function is_valid(joint: Opaque<"b2Joint">): boolean;
    /**
     * Set weld or motor joint angular damping ratio.
     *
     * @param joint - weld or motor joint
     * @param ratio - damping ratio
     */
    function set_angular_damping_ratio(joint: Opaque<"b2Joint">, ratio: number): void;
    /**
     * Set weld or motor joint angular frequency.
     *
     * @param joint - weld or motor joint
     * @param hertz - frequency in hertz
     */
    function set_angular_hertz(joint: Opaque<"b2Joint">, hertz: number): void;
    /**
     * Set motor joint angular velocity.
     *
     * @param joint - motor joint
     * @param value - angular velocity
     */
    function set_angular_velocity(joint: Opaque<"b2Joint">, value: number): void;
    /**
     * Set whether connected bodies can collide.
     *
     * @param joint - joint
     * @param collide - true if connected bodies can collide
     */
    function set_collide_connected(joint: Opaque<"b2Joint">, collide: boolean): void;
    /**
     * Replaces world-wide joint tuning in Box2D 3.2.
     *
     * @param joint - joint
     * @param hertz - constraint frequency in hertz
     * @param damping_ratio - constraint damping ratio
     */
    function set_constraint_tuning(joint: Opaque<"b2Joint">, hertz: number, damping_ratio: number): void;
    /**
     * Set spring damping ratio.
     *
     * @param joint - distance, mouse, weld, or wheel joint
     * @param ratio - damping ratio
     */
    function set_damping_ratio(joint: Opaque<"b2Joint">, ratio: number): void;
    /**
     * Set spring frequency.
     *
     * @param joint - distance, mouse, weld, or wheel joint
     * @param frequency - frequency in hertz
     */
    function set_frequency(joint: Opaque<"b2Joint">, frequency: number): void;
    /**
     * Alias for `b2d.joint.set_frequency`.
     *
     * @param joint - distance, mouse, weld, or wheel joint
     * @param hertz - frequency in hertz
     */
    function set_hertz(joint: Opaque<"b2Joint">, hertz: number): void;
    /**
     * Set the distance joint length.
     *
     * @param joint - distance joint
     * @param length - length in project units
     */
    function set_length(joint: Opaque<"b2Joint">, length: number): void;
    /**
     * Set the distance joint length range.
     *
     * @param joint - distance joint
     * @param min_length - minimum length in project units
     * @param max_length - maximum length in project units
     */
    function set_length_range(joint: Opaque<"b2Joint">, min_length: number, max_length: number): void;
    /**
     * Set joint limits.
     *
     * @param joint - prismatic or revolute joint
     * @param lower - lower limit
     * @param upper - upper limit
     */
    function set_limits(joint: Opaque<"b2Joint">, lower: number, upper: number): void;
    /**
     * Set weld or motor joint linear damping ratio.
     *
     * @param joint - weld or motor joint
     * @param ratio - damping ratio
     */
    function set_linear_damping_ratio(joint: Opaque<"b2Joint">, ratio: number): void;
    /**
     * Set weld or motor joint linear frequency.
     *
     * @param joint - weld or motor joint
     * @param hertz - frequency in hertz
     */
    function set_linear_hertz(joint: Opaque<"b2Joint">, hertz: number): void;
    /**
     * Set motor joint linear velocity.
     *
     * @param joint - motor joint
     * @param value - linear velocity
     */
    function set_linear_velocity(joint: Opaque<"b2Joint">, value: Vector3): void;
    /**
     * Set the local frame on body A.
     *
     * @param joint - joint
     * @param frame - Local frame with optional position (vector3) and angle (radians). Omitted fields are preserved.
     */
    function set_local_frame_a(joint: Opaque<"b2Joint">, frame: Partial<b2d.Transform>): void;
    /**
     * Set the local frame on body B.
     *
     * @param joint - joint
     * @param frame - Local frame with optional position (vector3) and angle (radians). Omitted fields are preserved.
     */
    function set_local_frame_b(joint: Opaque<"b2Joint">, frame: Partial<b2d.Transform>): void;
    /**
     * Set maximum force.
     *
     * @param joint - mouse or friction joint
     * @param force - maximum force
     */
    function set_max_force(joint: Opaque<"b2Joint">, force: number): void;
    /**
     * Set rope maximum length.
     *
     * @param joint - rope joint
     * @param length - maximum length in project units
     */
    function set_max_length(joint: Opaque<"b2Joint">, length: number): void;
    /**
     * Set maximum motor force.
     *
     * @param joint - prismatic joint
     * @param force - maximum motor force
     */
    function set_max_motor_force(joint: Opaque<"b2Joint">, force: number): void;
    /**
     * Set maximum motor torque.
     *
     * @param joint - revolute or wheel joint
     * @param torque - maximum motor torque
     */
    function set_max_motor_torque(joint: Opaque<"b2Joint">, torque: number): void;
    /**
     * Set motor joint max spring force.
     *
     * @param joint - motor joint
     * @param value - max spring force
     */
    function set_max_spring_force(joint: Opaque<"b2Joint">, value: number): void;
    /**
     * Set motor joint max spring torque.
     *
     * @param joint - motor joint
     * @param value - max spring torque
     */
    function set_max_spring_torque(joint: Opaque<"b2Joint">, value: number): void;
    /**
     * Set maximum torque.
     *
     * @param joint - friction joint
     * @param torque - maximum torque
     */
    function set_max_torque(joint: Opaque<"b2Joint">, torque: number): void;
    /**
     * Set motor joint max velocity force.
     *
     * @param joint - motor joint
     * @param value - max velocity force
     */
    function set_max_velocity_force(joint: Opaque<"b2Joint">, value: number): void;
    /**
     * Set maximum torque.
     *
     * @param joint - motor joint
     * @param torque - maximum torque
     */
    function set_max_velocity_torque(joint: Opaque<"b2Joint">, torque: number): void;
    /**
     * Set the distance joint minimum length.
     *
     * @param joint - distance joint
     * @param length - minimum length in project units
     */
    function set_min_length(joint: Opaque<"b2Joint">, length: number): void;
    /**
     * Set motor speed.
     *
     * @param joint - prismatic, revolute, or wheel joint
     * @param speed - motor speed
     */
    function set_motor_speed(joint: Opaque<"b2Joint">, speed: number): void;
    /**
     * Set the target for a mouse joint.
     *
     * @param joint - mouse joint
     * @param target - world target
     */
    function set_mouse_target(joint: Opaque<"b2Joint">, target: Vector3): void;
    /**
     * Set gear joint ratio.
     *
     * @param joint - gear joint
     * @param ratio - gear ratio
     */
    function set_ratio(joint: Opaque<"b2Joint">, ratio: number): void;
    /**
     * Alias for `b2d.joint.set_damping_ratio`.
     *
     * @param joint - distance, mouse, weld, or wheel joint
     * @param ratio - damping ratio
     */
    function set_spring_damping_ratio(joint: Opaque<"b2Joint">, ratio: number): void;
    /**
     * Set spring frequency.
     *
     * @param joint - distance, prismatic, revolute, or wheel joint
     * @param hertz - frequency in hertz
     */
    function set_spring_hertz(joint: Opaque<"b2Joint">, hertz: number): void;
    /**
     * Wake the bodies connected to a joint.
     *
     * @param joint - joint
     */
    function wake_bodies(joint: Opaque<"b2Joint">): void;
  }
}

export {};
