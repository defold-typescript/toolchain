/** @noSelfInFile */
import type { Hash, Url, Vector3 } from "../src/core-types";

declare global {
  /**
   * Model API documentation
   */
  namespace model {
    /**
     * Axis-aligned bounding box
     */
    interface Aabb {
      /**
       * minimum local-space bounds
       */
      min: Vector3;
      /**
       * maximum local-space bounds
       */
      max: Vector3;
    }
    /**
     * Model animation layer options
     */
    interface AnimationLayerOptions {
      /**
       * positive evaluation order; names and orders must be unique among layers on a model
       */
      order: number;
      /**
       * influence in [0, 1], defaults to 1; a zero-weight layer still advances and completes
       */
      weight?: number;
      /**
       * bone names whose subtrees are selected; omit or pass an empty array to select all bones; names must exist on each target model
       */
      bones?: (string | Hash)[];
    }
    /**
     * Model animation cancellation options
     */
    interface CancelOptions {
      /**
       * handle returned by model.animation_layer; omit to cancel all animation
       */
      layer?: number | undefined;
    }
    /**
     * Model animation playback properties
     */
    interface PlayProperties {
      /**
       * duration of a linear blend from the current animation
       */
      blend_duration?: number;
      /**
       * normalized initial animation cursor
       */
      offset?: number;
      /**
       * animation layer returned by model.animation_layer; omit to play on the base layer
       */
      layer?: number;
      /**
       * positive animation playback rate
       */
      playback_rate?: number;
    }
    /**
     * Creates an immutable layer definition, independent of any model component.
     * Reuse the returned handle in the `layer` property of model.play_anim.
     * Each model keeps its own playback cursor, crossfade and completion callback.
     * Release the definition with model.destroy_animation_layer when it is no longer
     * needed. Storing or discarding the numeric handle does not affect its lifetime.
     * Destroying a handle prevents reuse but leaves existing playback undisturbed.
     * The base animation is evaluated first, followed by layers in increasing order.
     * Layers override the pose beneath them with their weight; weights are not normalized.
     * Masks select local bone transforms, including descendants of each listed bone.
     * Bones still inherit movement from their parents. Missing animation channels use
     * the skeleton's rest transforms. Additional layers only affect skeletal animation.
     *
     * @param name - non-empty layer name
     * @param options - layer configuration, copied at creation
     * @returns opaque layer handle
     * @example
     * ```ts
     * const upper_body = model.animation_layer("upper_body", {
     *   order: 1,
     *   weight: 0.8,
     *   bones: ["spine"],
     * });
     *
     * export default defineScript({
     *   init() {
     *     model.play_anim("#model", "run", go.PLAYBACK_LOOP_FORWARD);
     *     model.play_anim("#model", "wave", go.PLAYBACK_ONCE_FORWARD, { layer: upper_body });
     *   },
     * });
     * ```
     */
    function animation_layer(name: string | Hash, options: model.AnimationLayerOptions): number;
    /**
     * Without a layer, cancels all animation, freezes the base pose and releases
     * additional layers, without invoking their completion callbacks.
     * With a layer, removes only that layer from this model. Its contribution disappears
     * on the next pose update, revealing the base and remaining layers. Their playback
     * is unaffected. The cancelled layer's completion callback is not invoked.
     * Cancelling a layer that is not attached to the model has no effect.
     * The handle remains reusable and other models using it are unaffected.
     *
     * @param url - the model for which to cancel the animation
     * @param options - optional cancellation properties
     * @example
     * ```ts
     * const upper_body = model.animation_layer("upper_body", { order: 1 });
     * model.cancel("#model", { layer: upper_body });
     * ```
     */
    function cancel(url: string | Hash | Url, options?: model.CancelOptions & { layer?: undefined }): void;
    /**
     * Without a layer, cancels all animation, freezes the base pose and releases
     * additional layers, without invoking their completion callbacks.
     * With a layer, removes only that layer from this model. Its contribution disappears
     * on the next pose update, revealing the base and remaining layers. Their playback
     * is unaffected. The cancelled layer's completion callback is not invoked.
     * Cancelling a layer that is not attached to the model has no effect.
     * The handle remains reusable and other models using it are unaffected.
     *
     * @param url - the model for which to cancel the animation
     * @param options - optional cancellation properties
     * @example
     * ```ts
     * const upper_body = model.animation_layer("upper_body", { order: 1 });
     * model.cancel("#model", { layer: upper_body });
     * ```
     */
    function cancel(url: string | Url, options?: model.CancelOptions): void;
    /**
     * Invalidates a handle returned by model.animation_layer. Further use of the
     * handle, including another destroy, raises an error. Existing animations continue
     * and keep the definition alive until cancelled or their model is destroyed/reloaded.
     * Once-mode animations retain their final pose. Cancel individual layers before
     * destroying their handle if their contribution should be removed immediately.
     * Remaining definitions are released when the script context is finalized.
     *
     * @param layer_id - opaque animation layer handle
     */
    function destroy_animation_layer(layer_id: number): void;
    /**
     * Get AABB of the whole model in local coordinate space.
     *
     * @param url - the model
     * @returns model bounds; an empty model returns zero vectors
     * @example
     * ```ts
     * model.get_aabb("#model"); // => { min = vmath.vector3(-2.5, -3.0, 0), max = vmath.vector3(1.5, 5.5, 0) }
     * model.get_aabb("#empty"); // => { min = vmath.vector3(0, 0, 0), max = vmath.vector3(0, 0, 0) }
     * ```
     */
    function get_aabb(url: SceneComponentAddress | Url): model.Aabb;
    /**
     * Returns a table of numbers with one entry per morph target on the first mesh of the model that has morph targets.
     * Values reflect the rig state at call time (after animation, and any active script override from model.set_blend_weights).
     *
     * @param url - the model component
     * @returns array of weight values, or empty table if the model has no morph targets
     * @example
     * ```ts
     * const w = model.get_blend_weights("#model");
     * w.forEach((weight, i) => {
     *   print(i + 1, weight);
     * });
     * // change the data in the table and then set the weights again
     * w[0] = 0.75;
     * w[1] = 0.25;
     * model.set_blend_weights("#model", w);
     * ```
     */
    function get_blend_weights(url: SceneComponentAddress | Url): number[];
    /**
     * Gets the id of the game object that corresponds to a model skeleton bone.
     * The returned game object can be used for parenting and transform queries.
     * This function has complexity `O(n)`, where `n` is the number of bones in the model skeleton.
     * Game objects corresponding to a model skeleton bone can not be individually deleted.
     *
     * @param url - the model to query
     * @param bone_id - id of the corresponding bone
     * @returns id of the game object
     * @example
     * ```ts
     * // The following examples assume that the model component has id "model".
     * // How to parent the game object of the calling script to the "right_hand" bone
     * // of the model in a player game object:
     * export default defineScript({
     *   init(self) {
     *     const parent = model.get_go("player#model", "right_hand");
     *     msg.post(".", "set_parent", { parent_id: parent });
     *   },
     * });
     * ```
     */
    function get_go(url: SceneComponentAddress | Url, bone_id: string | Hash): Hash;
    /**
     * Get AABB of all meshes.
     *
     * @param url - the model
     * @returns mesh bounds keyed by mesh identifier
     * @example
     * ```ts
     * model.get_mesh_aabb("#model"); // => { hash("Sword") = { min = vmath.vector3(-0.5, -0.5, 0), max = vmath.vector3(0.5, 0.5, 0) }, hash("Shield") = { min = vmath.vector3(-0.5, -0.5, -0.5), max = vmath.vector3(0.5, 0.5, 0.5) } }
     * ```
     */
    function get_mesh_aabb(url: SceneComponentAddress | Url): LuaMap<Hash, model.Aabb>;
    /**
     * Get the enabled state of a mesh
     *
     * @param url - the model
     * @param mesh_id - the id of the mesh
     * @returns true if the mesh is visible, false otherwise
     * @example
     * ```ts
     * // shared weapon data, e.g. required from your own module
     * const game = { data: { weapons: { Sword: { damage: 10 } } } };
     *
     * export default defineScript({
     *   init() {
     *     if (model.get_mesh_enabled("#model", "Sword")) {
     *       // set properties specific for the sword
     *       return { weapon_properties: game.data.weapons["Sword"] };
     *     }
     *     return { weapon_properties: undefined };
     *   },
     * });
     * ```
     */
    function get_mesh_enabled(url: SceneComponentAddress | Url, mesh_id: string | Hash): boolean;
    /**
     * Plays an animation on a model component with specified playback
     * mode and parameters.
     * With `play_properties.layer`, only playback on that layer is replaced. Other
     * layers and base playback continue independently. `blend_duration` crossfades
     * within the selected layer, or fades its influence in on first use. Once-mode
     * animations hold their final pose until replaced or cancelled. Layered completion
     * callbacks and messages include the layer name hash in `message.layer`.
     * Base playback omits this field. Callback arguments are unchanged.
     * An optional completion callback function can be provided that will be called when
     * the animation has completed playing. If no function is provided,
     * a model_animation_done message is sent to the script that started the animation.
     * The callback is not called (or message sent) if the animation is
     * cancelled with model.cancel. The callback is called (or message sent) only for
     * animations that play with the following playback modes:
     *
     * - `go.PLAYBACK_ONCE_FORWARD`
     * - `go.PLAYBACK_ONCE_BACKWARD`
     * - `go.PLAYBACK_ONCE_PINGPONG`
     *
     * @param url - the model for which to play the animation
     * @param anim_id - id of the animation to play
     * @param playback - playback mode of the animation
     * @param play_properties - optional playback properties
     * @param complete_function - function to call when the animation has completed.
     *
     * `self`
     * script_instance The current script instance.
     * `message_id`
     * hash The name of the completion message, `"model_animation_done"`.
     * `message`
     * message.model.model_animation_done Information about the completion.
     * `sender`
     * url The invoker of the callback: the model component.
     * @example
     * ```ts
     * // The following examples assume that the model has id "model".
     * // How to play the "jump" animation followed by the "run" animation:
     * const url = msg.url("#model");
     *
     * function anim_done(self: unknown, message_id: Hash, message: { animation_id: Hash }) {
     *   if (message_id === hash("model_animation_done")) {
     *     if (message.animation_id === hash("jump")) {
     *       // open animation done, chain with "run"
     *       const properties = { blend_duration: 0.2 };
     *       model.play_anim(url, "run", go.PLAYBACK_LOOP_FORWARD, properties, anim_done);
     *     }
     *   }
     * }
     *
     * export default defineScript({
     *   init(self) {
     *     const play_properties = { blend_duration: 0.1 };
     *     // first blend during 0.1 sec into the jump, then during 0.2 s into the run animation
     *     model.play_anim(url, "jump", go.PLAYBACK_ONCE_FORWARD, play_properties, anim_done);
     *   },
     * });
     * ```
     */
    function play_anim(url: SceneComponentAddress | Url, anim_id: string | Hash, playback: go.Playback, play_properties?: model.PlayProperties, complete_function?: (self: unknown, message_id: Hash, message: BuiltinMessages["model_animation_done"]) => void): void;
    /**
     * Resets a shader constant for a model component.
     * The constant must be defined in the material assigned to the model.
     * Resetting a constant through this function implies that the value defined in the material will be used.
     * Which model to reset a constant for is identified by the URL.
     *
     * @param url - the model that should have a constant reset.
     * @param constant - name of the constant.
     * @example
     * ```ts
     * model.reset_constant("#model", "tint");
     * ```
     */
    function reset_constant(url: string | Hash | Url, constant: string | Hash): void;
    /**
     * Copies numeric values from `weights` into each morph target slot for every mesh on the model that has morph targets.
     * At most as many weights are applied as each mesh has morph targets; extra entries in the table are ignored.
     * Missing weights leave the tail zero-filled for meshes with more targets than entries.
     * The override is re-applied every frame after animations run, until cleared by omitting `weights` or passing `nil`.
     * To reset the weights, use `model.set_blend_weights(url)` or `model.set_blend_weights(url, nil)`.
     *
     * @param url - the model component
     * @param weights - array of weight values (1-based indices). Omit or pass `nil` to clear the override and return morphs to animation only
     * @example
     * ```ts
     * // set the weights for the first 4 morph targets
     * model.set_blend_weights("#model", [0, 1, 0.5, 0]);
     * // clear the override, animation will continue if the weights are driven by an animation
     * model.set_blend_weights("#model"); // clear script override
     * ```
     */
    function set_blend_weights(url: SceneComponentAddress | Url, weights?: number[]): void;
    /**
     * Enable or disable visibility of a mesh
     *
     * @param url - the model
     * @param mesh_id - the id of the mesh
     * @param enabled - true if the mesh should be visible, false if it should be hideen
     * @example
     * ```ts
     * export default defineScript({
     *   init(self) {
     *     model.set_mesh_enabled("#model", "Sword", false); // hide the sword
     *     model.set_mesh_enabled("#model", "Axe", true); // show the axe
     *   },
     * });
     * ```
     */
    function set_mesh_enabled(url: SceneComponentAddress | Url, mesh_id: string | Hash, enabled: boolean): void;
    interface Properties {
      /**
       * The current animation set on the component. The type of the property is hash.
       * Pass `{ key = hash("layer_name") }` in the go.get
       * options to address a layer on this model. Omit the key to address base playback.
       * The name remains usable while the model retains the layer, even after its handle is destroyed.
       * This property is read-only; use model.play_anim to change the animation.
       */
      readonly animation: Hash;
      /**
       * The normalized animation cursor. The type of the property is number.
       * Pass `{ key = hash("layer_name") }` in the go.get
       * options to address a layer on this model. Omit the key to address base playback.
       * The name remains usable while the model retains the layer, even after its handle is destroyed.
       * Please note that model events may not fire as expected when the cursor is manipulated directly.
       * go.set accepts the same selector. Changes affect only this model's layer playback.
       */
      cursor: number;
      /**
       * The animation playback rate. A multiplier to the animation playback rate. The type of the property is number.
       * Pass `{ key = hash("layer_name") }` in the go.get
       * options to address a layer on this model. Omit the key to address base playback.
       * The name remains usable while the model retains the layer, even after its handle is destroyed.
       * go.set accepts the same selector. Changes affect only this model's layer playback.
       */
      playback_rate: number;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture0: Hash;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture1: Hash;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture2: Hash;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture3: Hash;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture4: Hash;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture5: Hash;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture6: Hash;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture7: Hash;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture8: Hash;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture9: Hash;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture10: Hash;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture11: Hash;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture12: Hash;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture13: Hash;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture14: Hash;
      /**
       * The texture hash id of the model, read and written on the texture unit the key's number names (`texture3` is unit 3).
       */
      texture15: Hash;
    }
  }
}

export {};
