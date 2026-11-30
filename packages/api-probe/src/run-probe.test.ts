import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { preparePassProject } from "./run-probe";
import { probeTarget } from "./witness";

// Each case compiles the whole probe project, which the Windows runner needs
// well past the default timeout for.
const PASS_TIMEOUT_MS = 180_000;

const READS_V2_FIXTURE = `export function readFixtures(): void {
  const world = b2d.get_world();
  if (world === undefined) return;
  const [hits] = b2d.world.cast_ray(world, vmath.vector3(0, 0, 0), vmath.vector3(1, 0, 0));
  for (const hit of hits) {
    print(hit.fixture);
  }
}
`;

const OVERLAPS_V3_CAPSULE = `export function overlapCapsule(): void {
  const world = b2d.get_world();
  if (world === undefined) return;
  b2d.world.overlap_shape(world, {
    type: b2d.shape.SHAPE_TYPE_CAPSULE,
    radius: 1,
    center1: vmath.vector3(0, 0, 0),
    center2: vmath.vector3(1, 0, 0),
  });
}
`;

let root: string;

function removePassRoot(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "run-probe-test-"));
});

// Bun runs it after a test that throws, so a pass whose build fails is removed
// as well, and nothing outside this test's own root is touched.
afterEach(() => {
  removePassRoot(root);
});

describe("preparePassProject", () => {
  test(
    "the v2 pass builds a ray hit's fixture read, which only v2 writes",
    () => {
      const cwd = preparePassProject(
        probeTarget(),
        "v2",
        { "backend_check.ts": READS_V2_FIXTURE },
        root,
      );
      expect(readdirSync(root)).toEqual([basename(cwd)]);
      expect(existsSync(join(cwd, "main", "backend_check.lua"))).toBe(true);
    },
    PASS_TIMEOUT_MS,
  );

  test(
    "the v3 pass builds a capsule overlap, which only v3 builds",
    () => {
      const cwd = preparePassProject(
        probeTarget(),
        "v3",
        { "backend_check.ts": OVERLAPS_V3_CAPSULE },
        root,
      );
      expect(readdirSync(root)).toEqual([basename(cwd)]);
      expect(existsSync(join(cwd, "main", "backend_check.lua"))).toBe(true);
    },
    PASS_TIMEOUT_MS,
  );

  test(
    "the v3 pass refuses a ray hit's fixture and leaves its project under the root",
    () => {
      expect(() =>
        preparePassProject(probeTarget(), "v3", { "backend_check.ts": READS_V2_FIXTURE }, root),
      ).toThrow(/fixture/);
      expect(readdirSync(root)).toEqual([expect.stringMatching(/^defold-api-probe-v3-/)]);
    },
    PASS_TIMEOUT_MS,
  );
});
