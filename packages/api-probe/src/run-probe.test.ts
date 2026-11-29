import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

function passProjects(): Set<string> {
  return new Set(readdirSync(tmpdir()).filter((name) => name.startsWith("defold-api-probe-")));
}

let before: Set<string>;

beforeEach(() => {
  before = passProjects();
});

// By directory listing rather than by the returned path, so a pass whose build
// throws leaves nothing behind either.
afterEach(() => {
  for (const name of passProjects()) {
    if (!before.has(name)) rmSync(join(tmpdir(), name), { recursive: true, force: true });
  }
});

describe("preparePassProject", () => {
  test(
    "the v2 pass type-checks a ray hit's fixture, which only v2 writes",
    () => {
      expect(() =>
        preparePassProject(probeTarget(), "v2", { "backend_check.ts": READS_V2_FIXTURE }),
      ).not.toThrow();
    },
    PASS_TIMEOUT_MS,
  );

  test(
    "the v3 pass type-checks a capsule overlap, which only v3 builds",
    () => {
      expect(() =>
        preparePassProject(probeTarget(), "v3", { "backend_check.ts": OVERLAPS_V3_CAPSULE }),
      ).not.toThrow();
    },
    PASS_TIMEOUT_MS,
  );
});
