// What `defold-typescript scene-types` writes for a project whose app manifest
// links Box2D v3 on every platform.
declare global {
  interface DefoldBuildConfig {
    box2d: "v3";
  }
}

export {};
