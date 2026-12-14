import { beforeAll, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { PROOF_VARIANTS, seriesProofs } from "./reference-proofs";
import { engineHead } from "./run-probe";
import { type ProofRun, runReferenceProofs } from "./run-reference";
import { probeTarget } from "./witness";

const GUIDE_DIR = resolve(import.meta.dir, "..", "..", "docs", "guide");
const RUN_TIMEOUT_MS = 900_000;

const target = probeTarget();
const proofs = seriesProofs(GUIDE_DIR);

describe(`Actual Defold Reference proofs in the Defold ${engineHead(target).version} engine`, () => {
  let runs: ProofRun[] = [];

  beforeAll(async () => {
    runs = await runReferenceProofs(target, proofs, {
      progress: (run) =>
        console.log(`${run.proof.id} (${run.variant}): ${run.done ? "done" : "NOT DONE"}`),
    });
  }, RUN_TIMEOUT_MS);

  test("the series has proofs to run", () => {
    expect(proofs.length).toBeGreaterThan(0);
  });

  for (const proof of proofs) {
    for (const variant of PROOF_VARIANTS) {
      test(`${proof.id} with the ${variant === "ts" ? "TypeScript" : "Lua"} panes prints its output fence`, () => {
        const run = runs.find((entry) => entry.proof.id === proof.id && entry.variant === variant);
        if (run === undefined) throw new Error(`${proof.id} (${variant}) did not run`);
        if (!run.done || JSON.stringify(run.lines) !== JSON.stringify(proof.output)) {
          console.log(`--- ${proof.id} (${variant}), exit ${run.exitCode}\n${run.log}`);
        }
        expect(run.done).toBe(true);
        expect(run.lines).toEqual(proof.output);
      });
    }
  }
});
