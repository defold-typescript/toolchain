import { beforeAll, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { PROOF_VARIANTS, seriesProofs } from "./reference-proofs";
import { engineHead } from "./run-probe";
import {
  type BuildProofRun,
  type ProofRun,
  runBuildProofs,
  runReferenceProofs,
  runtimeProofHolds,
} from "./run-reference";
import { probeTarget } from "./witness";

const GUIDE_DIR = resolve(import.meta.dir, "..", "..", "docs", "guide");
const RUN_TIMEOUT_MS = 900_000;

const target = probeTarget();
const proofs = seriesProofs(GUIDE_DIR);

describe(`Actual Defold Reference proofs in the Defold ${engineHead(target).version} engine`, () => {
  let runs: ProofRun[] = [];
  let builds: BuildProofRun[] = [];

  beforeAll(async () => {
    runs = await runReferenceProofs(target, proofs, {
      progress: (run) =>
        console.log(`${run.proof.id} (${run.variant}): ${run.done ? "done" : "NOT DONE"}`),
    });
    builds = await runBuildProofs(target, proofs, {
      progress: (run) =>
        console.log(`${run.proof.id} (bob): ${run.holds ? "holds" : "DOES NOT HOLD"}`),
    });
  }, RUN_TIMEOUT_MS);

  test("the series has proofs to run", () => {
    expect(proofs.length).toBeGreaterThan(0);
  });

  for (const proof of proofs) {
    if (proof.expect === "build-error") {
      test(`${proof.id} fails the bob build with its output fence`, () => {
        const run = builds.find((entry) => entry.proof.id === proof.id);
        if (run === undefined) throw new Error(`${proof.id} was not built`);
        if (!run.holds) {
          console.log(`--- ${proof.id} (bob), exit ${run.bob.exitCode}\n${run.bob.output ?? ""}`);
        }
        expect(run.bob.ok).toBe(false);
        expect(run.holds).toBe(true);
      });
      continue;
    }
    for (const variant of PROOF_VARIANTS) {
      test(`${proof.id} with the ${variant === "ts" ? "TypeScript" : "Lua"} panes prints its output fence and exits 0`, () => {
        const run = runs.find((entry) => entry.proof.id === proof.id && entry.variant === variant);
        if (run === undefined) throw new Error(`${proof.id} (${variant}) did not run`);
        if (!runtimeProofHolds(run)) {
          console.log(`--- ${proof.id} (${variant}), exit ${run.exitCode}\n${run.log}`);
        }
        expect(run.done).toBe(true);
        expect(run.exitCode).toBe(0);
        expect(run.lines).toEqual(proof.output);
      });
    }
  }
});
