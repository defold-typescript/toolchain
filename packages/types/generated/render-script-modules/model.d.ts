/** @noSelfInFile */
import type { Hash, Vector3 } from "../../src/core-types";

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
