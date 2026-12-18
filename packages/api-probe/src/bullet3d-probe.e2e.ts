import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { defaultDefoldIo, runBobCommand } from "../../cli/src/bob-command";
import { runBuild } from "../../cli/src/build";
import { targetPlatform } from "../../cli/src/debug-launcher";
import { CURRENT_STABLE_DEFOLD_VERSION } from "../../cli/src/defold-version";
import { launchEngine } from "../../cli/src/engine-launch";
import { captureSpawn, engineHead, stockEngine } from "./run-probe";
import { probeTarget } from "./witness";

const PROJECT_DIR = resolve(import.meta.dir, "..", "bullet3d-project");
const DONE_MARKER = "BULLET3D_PROBE_DONE";
const FAIL_PREFIX = "BULLET3D_PROBE_FAIL\t";
const SETUP_TIMEOUT_MS = 900_000;
const ENGINE_TIMEOUT_MS = 120_000;

// The stable release, not PROBE_TARGET: 1.13.1 and older ship no Bullet3D
// bindings, and `runBuild` types the project with the shipped default surface.
const target = probeTarget(`defold-${CURRENT_STABLE_DEFOLD_VERSION}`);
const head = engineHead(target);

describe(`Bullet3D in the stock Defold ${head.version} engine`, () => {
  const cwd = mkdtempSync(join(tmpdir(), "defold-bullet3d-probe-"));
  let bobLog = "";
  let engineLog: string[] = [];
  let exitCode: number | undefined;

  beforeAll(async () => {
    if (target.default !== true) {
      throw new Error(`bullet3d-probe: ${target.id} is not the shipped default declaration target`);
    }
    cpSync(PROJECT_DIR, cwd, { recursive: true });
    runBuild({ cwd, defoldVersion: head.version });
    const bob = await runBobCommand({
      cwd,
      subcommand: "build",
      capture: true,
      head,
      io: defaultDefoldIo(),
    });
    bobLog = bob.output ?? "";
    if (!bob.ok) throw new Error(`bullet3d-probe: bob build failed in ${cwd}\n${bobLog}`);
    const output: string[] = [];
    engineLog = output;
    exitCode = await launchEngine(
      {
        enginePath: await stockEngine(head),
        projectcPath: join(cwd, "build", "default", "game.projectc"),
        target: targetPlatform(process.platform, process.arch),
        warnings: [],
      },
      {
        platform: process.platform,
        spawn: captureSpawn(cwd, output, ENGINE_TIMEOUT_MS),
        chmod: (path, mode) => chmodSync(path, mode),
      },
    );
  }, SETUP_TIMEOUT_MS);

  afterAll(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  test("every proof passes and the engine exits 0 after one completion marker", () => {
    const result = {
      failures: engineLog
        .filter((line) => line.includes(FAIL_PREFIX))
        .map((line) => line.slice(line.indexOf(FAIL_PREFIX) + FAIL_PREFIX.length)),
      markers: engineLog.filter((line) => line.includes(DONE_MARKER)).length,
      exitCode,
    };
    if (result.markers !== 1 || result.exitCode !== 0) {
      console.log(`bob:\n${bobLog}\nengine:\n${engineLog.join("\n")}`);
    }
    expect(result).toEqual({ failures: [], markers: 1, exitCode: 0 });
  });
});
