/** @noSelfInFile */
import type { Hash, Url, Vector3, Vector4 } from "../src/core-types";

declare global {
  /**
   * Label API documentation
   */
  namespace label {
    /**
     * Rich-text layout object
     */
    interface LayoutObject {
      /**
       * object type, currently `link` or `sprite`
       */
      type: string;
      /**
       * the object's `id` attribute, or its generated layout object id
       */
      id: Hash;
      /**
       * zero-based UTF-32 offset in the visible text
       */
      text_offset: number;
      /**
       * visible UTF-32 text length covered by the object
       */
      text_length: number;
      /**
       * local lower-left x-coordinate after arc/curve mapping
       */
      x: number;
      /**
       * local lower-left y-coordinate after arc/curve mapping
       */
      y: number;
      /**
       * local lower-left z-coordinate after curve mapping; zero for flat text and arcs
       */
      z: number;
      /**
       * resolved object width
       */
      width: number;
      /**
       * resolved object height
       */
      height: number;
      /**
       * markup attributes keyed by name
       */
      attributes: LuaTable<string, string>;
    }
    /**
     * Returns the sprites and links found in the label's current layout.
     * Each entry contains `type`, `id`, the zero-based UTF-32 `text_offset`,
     * `text_length`, resolved `x`, `y`, `z`, `width`
     * and `height`, and an `attributes` table. The position is the lower-left
     * object corner after arc/curve mapping, before applying component scale and rotation.
     * Flat text coordinates remain relative to the label's pivot. Width and height are layout dimensions.
     * Inline resource rendering is not part of this MVP; sprites use their explicit
     * dimensions or a one-em square fallback.
     *
     * @param url - the label to inspect
     * @returns layout objects in source order. **0️⃣ `text_offset` is 0-based; passed to Defold unchanged.**
     * @example
     * ```ts
     * const objects = label.get_layout_objects("#label");
     * for (const object of objects) {
     *   if (object.type === "link") {
     *     print(object.attributes.get("src"), object.text_offset, object.text_length);
     *   } else if (object.type === "sprite") {
     *     print(object.attributes.get("src"), object.x, object.y, object.width, object.height);
     *   }
     * }
     * ```
     */
    function get_layout_objects(url: SceneComponentAddress | Url): label.LayoutObject[];
    /**
     * Gets the text from a label component
     * This function is deprecated. Use `go.get("#label", "text")` instead.
     *
     * @param url - the label to get the text from
     * @returns the label text
     * @example
     * ```ts
     * export default defineScript({
     *   init() {
     *     const text = go.get<label.Properties>()("#label", "text");
     *     print(text);
     *   },
     * });
     * ```
     */
    function get_text(url: SceneComponentAddress | Url): string;
    /**
     * Maps each glyph cluster onto an ordered cubic Bezier chain in local space.
     * All text lines use the same curve, offset by their baseline distance along up.
     * Each knot has position, optional in_handle/out_handle offsets, roll_degrees
     * (default zero), and positive uniform scale (default one).
     * Only the first knot accepts up, the initial direction to transport along the
     * curve. It defaults to {0, 1, 0}; its length does not affect scale. Vectors can
     * be vector3 values or {x, y, z} tables. Handles default to zero offsets.
     * A curve overrides arc and size. Line Break wraps at the curve's length.
     * Open endpoints extrapolate their tangents. Passing nil restores arc/textbox mapping.
     * Each call copies and bakes the knots; call again when the path changes.
     *
     * @param url - label component
     * @param knots - ordered array of at least two knots, or nil to clear
     * @param options - optional table with closed (boolean, default false)
     * @example
     * ```ts
     * label.set_curve("#label", [
     *   { position: [0, 0, 0], out_handle: [80, 80, 0], up: [0, 1, 0] },
     *   { position: [240, 0, 0], in_handle: [-80, -80, 0], roll_degrees: 30, scale: 1.2 },
     * ]);
     * ```
     */
    function set_curve(url: SceneComponentAddress | Url, knots?: readonly [{ position: Vector3 | readonly [number, number, number]; in_handle?: Vector3 | readonly [number, number, number]; out_handle?: Vector3 | readonly [number, number, number]; up?: Vector3 | readonly [number, number, number]; roll_degrees?: number; scale?: number }, { position: Vector3 | readonly [number, number, number]; in_handle?: Vector3 | readonly [number, number, number]; out_handle?: Vector3 | readonly [number, number, number]; up?: undefined; roll_degrees?: number; scale?: number }, ...{ position: Vector3 | readonly [number, number, number]; in_handle?: Vector3 | readonly [number, number, number]; out_handle?: Vector3 | readonly [number, number, number]; up?: undefined; roll_degrees?: number; scale?: number }[]], options?: { closed?: boolean }): void;
    /**
     * Sets the text of a label component
     * This function is deprecated. Use `go.set("#label", "text", value)` instead.
     * This method uses the message passing that means the value will be set after `dispatch messages` step.
     * More information is available in the Application Lifecycle manual.
     *
     * @param url - the label that should have a constant set
     * @param text - the text
     * @example
     * ```ts
     * export default defineScript({
     *   init() {
     *     go.set<label.Properties>()("#label", "text", "Hello World!");
     *   },
     * });
     * ```
     */
    function set_text(url: string | Hash | Url, text: string | number): void;
    interface Properties {
      /**
       * Angular span available for text, between 0 and 360 degrees, inclusive.
       * 360 forms a full circle. Defaults to 0, which selects ordinary textbox layout. Arc layout ignores size. When
       * line_break is enabled, text wraps at the arc length (absolute radius times the absolute
       * angle in radians). Each line preserves its laid-out character spacing along
       * its own radius. A zero-radius baseline follows a straight tangent through the origin.
       * Explicit newlines and glyph-cluster size are preserved.
       */
      arc_angle: number;
      /**
       * Signed radius of the first text baseline in local units, default 100.
       * The arc is centered on the component origin. Later lines retain their layout baseline spacing.
       */
      arc_radius: number;
      /**
       * The color of the label. The type of the property is vector4.
       */
      color: Vector4;
      /**
       * The font used when rendering the label. The type of the property is hash.
       */
      font: Hash;
      /**
       * The leading of the label. This value is used to scale the line spacing of text.
       * The type of the property is number.
       */
      leading: number;
      /**
       * The line break of the label.
       * In arc layout, automatic wrapping uses the arc length instead of size.x.
       * This value is used to adjust the vertical spacing of characters in the text.
       * The type of the property is boolean.
       */
      line_break: boolean;
      /**
       * The material used when rendering the label. The type of the property is hash.
       */
      material: Hash;
      /**
       * The outline color of the label. The type of the property is vector4.
       */
      outline: Vector4;
      /**
       * The scale of the label. `go.get` returns and `go.set` takes a vector3; `go.animate` also takes a number, which sets a uniform scale.
       */
      scale: Vector3;
      /**
       * The shadow color of the label. The type of the property is vector4.
       */
      shadow: Vector4;
      /**
       * Returns the size of the label. The size will constrain the text if line break is enabled.
       * The type of the property is vector3.
       */
      size: Vector3;
      /**
       * The text of the label.
       */
      text: string;
      /**
       * The tracking of the label.
       * This value is used to adjust the vertical spacing of characters in the text.
       * The type of the property is number.
       */
      tracking: number;
    }
  }
}

export {};
