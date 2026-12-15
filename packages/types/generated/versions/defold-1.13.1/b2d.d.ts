/** @noSelfInFile */
import type { Opaque, Url } from "../../../src/core-types";

declare global {
  /**
   * Functions for interacting with Box2D.
   */
  namespace b2d {
    type B2Body = Opaque<"b2Body">;
    type B2World = Opaque<"b2World">;
    /**
     * Get the Box2D body from a collision object
     *
     * @param url - the url to the game object collision component
     * @returns the body if successful. Otherwise `nil`.
     */
    function get_body(url: SceneComponentAddress | Url): Opaque<"b2Body"> | undefined;
    /**
     * Get the Box2D version information for the active backend.
     *
     * @returns version info with fields `version`, `major`, `middle`, and `minor`
     */
    function get_version(): { version: number; major: number; middle: number; minor: number };
    /**
     * Get the Box2D world from the current collection
     *
     * @returns the world if successful. Otherwise `nil`.
     */
    function get_world(): Opaque<"b2World"> | undefined;
  }
}

export {};
