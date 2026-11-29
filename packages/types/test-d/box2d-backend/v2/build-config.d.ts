// What `defold-typescript scene-types` writes for a project whose app manifest
// links Box2D v2 on every platform.
declare global {
  interface DefoldBuildConfig {
    box2d: "v2";
  }
}

export {};
