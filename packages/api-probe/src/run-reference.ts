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
import {
  type BobCommandResult,
  type DefoldIo,
  defaultDefoldIo,
  runBobCommand,
} from "../../cli/src/bob-command";
import { runBuild } from "../../cli/src/build";
import { targetPlatform } from "../../cli/src/debug-launcher";
import { type EngineProcess, launchEngine } from "../../cli/src/engine-launch";
import type { ApiTarget } from "../../types/scripts/regen";
import {
  type BuildProof,
  buildProofFiles,
  PROOF_COLLECTION,
  PROOF_VARIANTS,
  type ProofVariant,
  proofDir,
  proofIndexFiles,
  REFERENCE_PROJECT_DIR,
  type ReferenceProof,
  type RuntimeProof,
  readScaffold,
  variantFiles,
} from "./reference-proofs";
import { captureSpawn, type EngineHead, engineHead, stockEngine } from "./run-probe";

const COUNTED_LINE_RE = /^(DEBUG|WARNING|ERROR):(SCRIPT|GAMEOBJECT|GAMESYS): /;
const DONE_LINE = "DEBUG:SCRIPT: PROOF_DONE";
/** The line a shot proof's runner logs when the scene is ready for its capture. */
export const SHOT_LINE = "DEBUG:SCRIPT: PROOF_SHOT";

export interface ProofLog {
  /** The counted console lines before the runner's marker, in print order. */
  readonly lines: string[];
  /** Whether the runner's marker was printed. */
  readonly done: boolean;
}

/**
 * The log lines a proof's output fence holds: the script, game object and
 * component-system lines on the debug, warning and error levels, up to the
 * runner's `PROOF_DONE` line, leaving out its `PROOF_SHOT` line.
 */
export function parseProofLog(output: readonly string[]): ProofLog {
  const lines: string[] = [];
  for (const raw of output) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line === DONE_LINE) return { lines, done: true };
    if (line === SHOT_LINE) continue;
    if (COUNTED_LINE_RE.test(line)) lines.push(line);
  }
  return { lines, done: false };
}

/**
 * Whether bob's build failed the way a build proof's output fence shows: the
 * build failed, and each non-blank fence line is part of one line bob printed.
 * A part, so the fence can leave out a path bob prints that differs between
 * machines. A fence with no such line holds nothing, since every failure would
 * pass it.
 */
export function buildProofHolds(
  bob: Pick<BobCommandResult, "ok" | "output">,
  expected: readonly string[],
): boolean {
  const wanted = expected.filter((line) => line.trim() !== "");
  if (bob.ok || wanted.length === 0) return false;
  const printed = (bob.output ?? "")
    .split("\n")
    .map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
  return wanted.every((line) => printed.some((entry) => entry.includes(line)));
}

export interface ProofRun {
  readonly proof: RuntimeProof;
  readonly variant: ProofVariant;
  readonly lines: readonly string[];
  readonly done: boolean;
  readonly exitCode: number;
  /** Everything the engine printed, for a failure report. */
  readonly log: string;
}

/**
 * Whether an engine run held its runtime proof: the runner logged `PROOF_DONE`,
 * the engine exited 0, and the counted lines are exactly the proof's output
 * fence. A run killed or crashed after the marker exits nonzero and fails.
 */
export function runtimeProofHolds(run: ProofRun): boolean {
  return (
    run.done &&
    run.exitCode === 0 &&
    run.lines.length === run.proof.output.length &&
    run.lines.every((line, index) => line === run.proof.output[index])
  );
}

export interface RunReferenceOptions {
  readonly timeoutMs?: number;
  /** Called with each run as it finishes. */
  readonly progress?: (run: ProofRun) => void;
}

// A temp copy of the reference project with no scaffold in it, then `fileSets`.
// Only the proofs a build is for are written, so a stray scaffold folder, or a
// build proof's scaffold that must fail, cannot break it.
function writeProject(label: string, fileSets: readonly ReadonlyMap<string, string>[]): string {
  const cwd = mkdtempSync(join(tmpdir(), `defold-reference-${label}-`));
  cpSync(REFERENCE_PROJECT_DIR, cwd, {
    recursive: true,
    filter: (source) => relative(REFERENCE_PROJECT_DIR, source).split(/[\\/]/)[0] !== "proofs",
  });
  for (const files of fileSets) {
    for (const [rel, text] of files) {
      const file = join(cwd, rel);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
  }
  return cwd;
}

function writeVariantProject(variant: ProofVariant, proofs: readonly RuntimeProof[]): string {
  return writeProject(variant, [
    proofIndexFiles(proofs),
    ...proofs.map((proof) =>
      variantFiles(proof, variant, readScaffold(REFERENCE_PROJECT_DIR, proof)),
    ),
  ]);
}

/**
 * The flags that boot the engine into `proof`'s collection and have it write
 * its log to `logDir/log.txt`. The engine prints debug and info lines to a
 * buffered stdout and warnings and errors to stderr, so a captured stream does
 * not keep their order; its log file holds every line in the order it was
 * logged. A `high-dpi` proof also turns on `display.high_dpi`, which the
 * project leaves off for every other proof.
 */
export function proofLaunchArgs(proof: ReferenceProof, logDir: string): string[] {
  return [
    `--config=bootstrap.main_collection=/${proofDir(proof)}/${PROOF_COLLECTION}c`,
    "--config=project.write_log=1",
    `--config=project.log_dir=${logDir}`,
    ...(proof.expect === "run" && proof.highDpi ? ["--config=display.high_dpi=1"] : []),
  ];
}

function readLogLines(logDir: string): string[] | undefined {
  const file = join(logDir, "log.txt");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n") : undefined;
}

/**
 * Writes a copy of the reference project holding `proofs` in `variant` and
 * builds it with the bob of `head`, the TypeScript panes through `build` first,
 * returning the copy's folder. Throws when bob fails.
 */
export async function buildVariant(
  head: EngineHead,
  variant: ProofVariant,
  proofs: readonly RuntimeProof[],
  io: DefoldIo = defaultDefoldIo(),
): Promise<string> {
  const cwd = writeVariantProject(variant, proofs);
  if (variant === "ts") runBuild({ cwd, defoldVersion: head.version });
  const bob = await runBobCommand({ cwd, subcommand: "build", capture: true, head, io });
  if (!bob.ok) {
    throw new Error(
      `reference: bob build of the ${variant} proofs for ${head.version} failed in ${cwd}\n${bob.output ?? ""}`,
    );
  }
  return cwd;
}

/** What starts the engine of one proof launch, given its command line. */
export type ProofSpawn = (
  argv: string[],
  launch: {
    readonly cwd: string;
    /** The folder the engine writes its `log.txt` to. */
    readonly logDir: string;
    /** Collects the console lines the engine prints, for a failure report. */
    readonly output: string[];
    readonly timeoutMs: number;
  },
) => EngineProcess;

const defaultProofSpawn: ProofSpawn = (argv, launch) =>
  captureSpawn(launch.cwd, launch.output, launch.timeoutMs)(argv);

export interface LaunchProofOptions {
  readonly timeoutMs?: number;
  /** Starts the engine; by default a child whose console output is kept. */
  readonly spawn?: ProofSpawn;
}

/**
 * Boots the engine at `enginePath` into `proof`'s collection in the project
 * `cwd`, which `buildVariant` built for `variant`, and reads its log once it
 * exits. A run that never logs `PROOF_DONE` comes back with `done: false`.
 */
export async function launchProof(
  enginePath: string,
  cwd: string,
  proof: RuntimeProof,
  variant: ProofVariant,
  opts: LaunchProofOptions = {},
): Promise<ProofRun> {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const spawn = opts.spawn ?? defaultProofSpawn;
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
      spawn: (argv) => spawn(argv, { cwd, logDir, output, timeoutMs }),
      chmod: (path, mode) => chmodSync(path, mode),
      extraArgs: proofLaunchArgs(proof, logDir),
    },
  );
  const logged = readLogLines(logDir);
  return {
    proof,
    variant,
    ...parseProofLog(logged ?? []),
    exitCode,
    log: [...(logged ?? ["(the engine wrote no log file)"]), "--- console", ...output].join("\n"),
  };
}

/**
 * Builds every runtime proof twice, the TypeScript panes through `build` and
 * bob and the Lua panes through bob alone, with the bob and stock engine of
 * `target`'s pinned commit, then boots the engine once per proof and variant
 * into that proof's collection. Build proofs are left to `runBuildProofs`. A
 * run that never logs `PROOF_DONE` comes back with `done: false` rather than
 * throwing, so every other run stays readable.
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
  const head = engineHead(target);
  const io = defaultDefoldIo();
  const runtime = proofs.filter((proof): proof is RuntimeProof => proof.expect === "run");
  const dirs = new Map<ProofVariant, string>();
  for (const variant of PROOF_VARIANTS) {
    dirs.set(variant, await buildVariant(head, variant, runtime, io));
  }

  const enginePath = await stockEngine(head);
  const runs: ProofRun[] = [];
  for (const proof of runtime) {
    for (const [variant, cwd] of dirs) {
      const run = await launchProof(enginePath, cwd, proof, variant, {
        ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
      });
      runs.push(run);
      opts.progress?.(run);
    }
  }
  return runs;
}

export interface BuildProofRun {
  readonly proof: BuildProof;
  readonly bob: BobCommandResult;
  /** Whether bob failed the way the proof's output fence shows. */
  readonly holds: boolean;
}

export interface RunBuildProofsOptions {
  /** Called with each build as it finishes. */
  readonly progress?: (run: BuildProofRun) => void;
}

/**
 * Builds each build proof's scaffold alone with the bob of `target`'s pinned
 * commit, in a copy of the reference project that holds no other scaffold.
 * A control build of the same project without any scaffold runs first and
 * must pass, so a failure can come only from the scaffold; it throws when the
 * control fails, since no build proof could then hold. Runtime proofs are left
 * to `runReferenceProofs`.
 */
export async function runBuildProofs(
  target: ApiTarget,
  proofs: readonly ReferenceProof[],
  opts: RunBuildProofsOptions = {},
): Promise<BuildProofRun[]> {
  const builds = proofs.filter((proof): proof is BuildProof => proof.expect === "build-error");
  if (builds.length === 0) return [];
  const head = engineHead(target);
  const io = defaultDefoldIo();
  const bob = (cwd: string) => runBobCommand({ cwd, subcommand: "build", capture: true, head, io });

  const controlDir = writeProject("build-control", [proofIndexFiles([])]);
  const control = await bob(controlDir);
  if (!control.ok) {
    throw new Error(
      `reference: the build-proof project with no scaffold does not build for ${head.version} in ${controlDir}, so no build proof can hold\n${control.output ?? ""}`,
    );
  }

  const runs: BuildProofRun[] = [];
  for (const proof of builds) {
    const cwd = writeProject(`build-${proof.name}`, [
      buildProofFiles(proof, readScaffold(REFERENCE_PROJECT_DIR, proof)),
    ]);
    const result = await bob(cwd);
    const run: BuildProofRun = {
      proof,
      bob: result,
      holds: buildProofHolds(result, proof.output),
    };
    runs.push(run);
    opts.progress?.(run);
  }
  return runs;
}
