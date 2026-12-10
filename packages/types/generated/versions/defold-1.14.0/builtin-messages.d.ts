import type { Hash, Matrix4, Vector3, Vector4 } from "../../../src/core-types";

declare global {
  interface BuiltinMessages {
    /** @deprecated since 1.13.0 */
    acquire_camera_focus: Record<string, never>;
    acquire_input_focus: Record<string, never>;
    animation_done: { current_tile: number; id: Hash };
    apply_force: { force: Vector3; position: Vector3 };
    async_load: Record<string, never>;
    clear_color: { color: Vector4 };
    collision_event: { a: { position: Vector3; id: Hash; group: Hash }; b: { position: Vector3; id: Hash; group: Hash } };
    collision_response: { other_id: Hash; other_position: Vector3; other_group: Hash; own_group: Hash; group: Hash };
    contact_point_event: { applied_impulse: number; distance: number; a: { position: Vector3; instance_position: Vector3; normal: Vector3; relative_velocity: Vector3; mass: number; id: Hash; group: Hash }; b: { position: Vector3; instance_position: Vector3; normal: Vector3; relative_velocity: Vector3; mass: number; id: Hash; group: Hash } };
    contact_point_response: { position: Vector3; normal: Vector3; relative_velocity: Vector3; distance: number; applied_impulse: number; life_time: number; mass: number; other_mass: number; other_id: Hash; other_position: Vector3; other_group: Hash; own_group: Hash; group: Hash };
    disable: Record<string, never>;
    draw_debug_text: { position: Vector3; text: string; color: Vector4 };
    draw_line: { start_point: Vector3; end_point: Vector3; color: Vector4 };
    enable: Record<string, never>;
    exit: { code: number };
    final: Record<string, never>;
    init: Record<string, never>;
    layout_changed: { id: Hash; previous_id: Hash };
    load: Record<string, never>;
    model_animation_done: { animation_id: Hash; playback: go.Playback; layer?: Hash };
    pause_sound: { pause?: boolean };
    play_animation: { id: Hash; offset?: number; playback_rate?: number };
    play_sound: { delay?: number; gain?: number; play_id?: number; start_time?: number; start_frame?: number; pan?: number; speed?: number };
    proxy_error: { code: number };
    proxy_loaded: Record<string, never>;
    proxy_loading: { progress: number };
    proxy_ready: Record<string, never>;
    proxy_unloaded: Record<string, never>;
    ray_cast_missed: { request_id: number };
    ray_cast_response: { fraction: number; position: Vector3; normal: Vector3; id: Hash; group: Hash; request_id: number };
    reboot: { arg1?: string; arg2?: string; arg3?: string; arg4?: string; arg5?: string; arg6?: string; arg7?: string; arg8?: string };
    /** @deprecated since 1.13.0 */
    release_camera_focus: Record<string, never>;
    release_input_focus: Record<string, never>;
    resize: { height: number; width: number };
    resume_rendering: Record<string, never>;
    set_camera: { aspect_ratio: number; fov: number; near_z: number; far_z: number; orthographic_projection?: number; orthographic_zoom?: number; orthographic_mode?: camera.OrthoMode };
    set_gain: { gain?: number; play_id?: number };
    set_pan: { pan?: number; play_id?: number };
    set_parent: { parent_id?: Hash; keep_world_transform?: 0 | 1 };
    set_time_step: { factor: number; mode: collectionproxy.TimeStepMode };
    set_update_frequency: { frequency: number };
    set_view_projection: { id: Hash; view: Matrix4; projection: Matrix4 };
    set_vsync: { swap_interval: number };
    sound_done: { play_id: number };
    sound_stopped: { play_id: number };
    stop_sound: { play_id?: number };
    text_object_clicked: { id: Hash; type: Hash; src: string };
    text_object_hovered: { id: Hash; type: Hash; src: string };
    text_object_unhovered: { id: Hash; type: Hash; src: string };
    toggle_physics_debug: Record<string, never>;
    toggle_profile: Record<string, never>;
    trigger_event: { enter: boolean; a: { id: Hash; group: Hash }; b: { id: Hash; group: Hash } };
    trigger_response: { other_id: Hash; enter: boolean; other_group: Hash; own_group: Hash; group: Hash };
    unload: Record<string, never>;
    window_resized: { height: number; width: number };
  }
  type BuiltinMessageId = keyof BuiltinMessages;
}

export {};
