import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { defaultDefoldIo, runBobCommand } from "../../cli/src/bob-command";
import { runBuild } from "../../cli/src/build";
import { targetPlatform } from "../../cli/src/debug-launcher";
import { launchEngine } from "../../cli/src/engine-launch";
import type { ApiTarget } from "../../types/scripts/regen";
import {
  PROOF_COLLECTION,
  PROOF_VARIANTS,
  type ProofVariant,
  proofDir,
  proofIndexFiles,
  REFERENCE_PROJECT_DIR,
  type ReferenceProof,
  readScaffold,
  variantFiles,
} from "./reference-proofs";
import { captureSpawn, engineHead, stockEngine } from "./run-probe";

const COUNTED_LINE_RE = /^(DEBUG|WARNING|ERROR):(SCRIPT|GAMEOBJECT|GAMESYS): /;
const DONE_LINE = "DEBUG:SCRIPT: PROOF_DONE";

export interface ProofLog {
  /** The counted console lines before the runner's marker, in print order. */
  readonly lines: string[];
  /** Whether the runner's marker was printed. */
  readonly done: boolean;
}

/**
 * The log lines a proof's output fence holds: the script, game object and
 * component-system lines on the debug, warning and error levels, up to the
 * runner's `PROOF_DONE` line.
 */
export function parseProofLog(output: readonly string[]): ProofLog {
  const lines: string[] = [];
  for (const raw of output) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line === DONE_LINE) return { lines, done: true };
    if (COUNTED_LINE_RE.test(line)) lines.push(line);
  }
  return { lines, done: false };
}

export interface ProofRun {
  readonly proof: ReferenceProof;
  readonly variant: ProofVariant;
  readonly lines: readonly string[];
  readonly done: boolean;
  readonly exitCode: number;
  /** Everything the engine printed, for a failure report. */
  readonly log: string;
}

export interface RunReferenceOptions {
  readonly timeoutMs?: number;
  /** Called with each run as it finishes. */
  readonly progress?: (run: ProofRun) => void;
}

function writeProject(variant: ProofVariant, proofs: readonly ReferenceProof[]): string {
  const cwd = mkdtempSync(join(tmpdir(), `defold-reference-${variant}-`));
  // Only the proofs being run are written, so a stray scaffold folder cannot break the build.
  cpSync(REFERENCE_PROJECT_DIR, cwd, {
    recursive: true,
    filter: (source) => relative(REFERENCE_PROJECT_DIR, source).split(/[\\/]/)[0] !== "proofs",
  });
  const fileSets = [
    proofIndexFiles(proofs),
    ...proofs.map((proof) =>
      variantFiles(proof, variant, readScaffold(REFERENCE_PROJECT_DIR, proof)),
    ),
  ];
  for (const files of fileSets) {
    for (const [rel, text] of files) {
      const file = join(cwd, rel);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
  }
  return cwd;
}

/**
 * The flags that boot the engine into `proof`'s collection and have it write
 * its log to `logDir/log.txt`. The engine prints debug and info lines to a
 * buffered stdout and warnings and errors to stderr, so a captured stream does
 * not keep their order; its log file holds every line in the order it was
 * logged.
 */
export function proofLaunchArgs(proof: ReferenceProof, logDir: string): string[] {
  return [
    `--config=bootstrap.main_collection=/${proofDir(proof)}/${PROOF_COLLECTION}c`,
    "--config=project.write_log=1",
    `--config=project.log_dir=${logDir}`,
  ];
}

function readLogLines(logDir: string): string[] | undefined {
  const file = join(logDir, "log.txt");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n") : undefined;
}

/**
 * Builds every proof twice, the TypeScript panes through `build` and bob and
 * the Lua panes through bob alone, with the bob and stock engine of `target`'s
 * pinned commit, then boots the engine once per proof and variant into that
 * proof's collection. A run that never logs `PROOF_DONE` comes back with
 * `done: false` rather than throwing, so every other run stays readable.
 *
 * Each launch is a separate engine process run to its exit, one at a time. A
 * stock engine started while another one holds the default service port 8001,
 * such as a game the editor left running, still reports its service on 8001
 * and logs the same lines, so the launches need no port of their own.
 */
export async function runReferenceProofs(
  target: ApiTarget,
  proofs: readonly ReferenceProof[],
  opts: RunReferenceOptions = {},
): Promise<ProofRun[]> {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const head = engineHead(target);
  const io = defaultDefoldIo();
  const dirs = new Map(PROOF_VARIANTS.map((variant) => [variant, writeProject(variant, proofs)]));

  const tsDir = dirs.get("ts") as string;
  runBuild({ cwd: tsDir, defoldVersion: head.version });
  for (const [variant, cwd] of dirs) {
    const bob = await runBobCommand({ cwd, subcommand: "build", capture: true, head, io });
    if (!bob.ok) {
      throw new Error(
        `reference: bob build of the ${variant} proofs for ${head.version} failed in ${cwd}\n${bob.output ?? ""}`,
      );
    }
  }

  const enginePath = await stockEngine(head);
  const runs: ProofRun[] = [];
  for (const proof of proofs) {
    for (const [variant, cwd] of dirs) {
      const output: string[] = [];
      const logDir = mkdtempSync(join(tmpdir(), "defold-reference-log-"));
      const exitCode = await launchEngine(
        {
          enginePath,
          projectcPath: join(cwd, "build", "default", "game.projectc"),
          target: targetPlatform(process.platform, process.arch),
          warnings: [],
        },
        {
          platform: process.platform,
          spawn: captureSpawn(cwd, output, timeoutMs),
          chmod: (path, mode) => chmodSync(path, mode),
          extraArgs: proofLaunchArgs(proof, logDir),
        },
      );
      const logged = readLogLines(logDir);
      const run: ProofRun = {
        proof,
        variant,
        ...parseProofLog(logged ?? []),
        exitCode,
        log: [...(logged ?? ["(the engine wrote no log file)"]), "--- console", ...output].join(
          "\n",
        ),
      };
      runs.push(run);
      opts.progress?.(run);
    }
  }
  return runs;
}
