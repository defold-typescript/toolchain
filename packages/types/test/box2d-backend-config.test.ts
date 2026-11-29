import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { typecheckSurface } from "./strict-resolution";

const FIXTURES = resolve(import.meta.dir, "..", "test-d", "box2d-backend");

// Each fixture is a project whose generated declaration says which Box2D
// backend its build links (none for `unknown`), compiled against the default
// surface, so the `b2d.world` queries are typed by that declaration alone.
describe("Box2D queries typed by the build's backend", () => {
  for (const backend of ["v2", "v3", "unknown"]) {
    test(`a ${backend} build`, () => {
      const { exitCode, output } = typecheckSurface(resolve(FIXTURES, backend, "tsconfig.json"));
      expect({ backend, output }).toEqual({ backend, output: "" });
      expect(exitCode).toBe(0);
    });
  }
});
