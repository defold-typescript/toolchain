/**
 * `bun run --cwd packages/api-probe shoot:reference` captures each shot proof
 * of the Actual Defold Reference series from the real engine window, macOS
 * only. It builds the TypeScript variant of the shot proofs, boots the stock
 * engine of the default target (or `PROBE_TARGET`) into each one, and when the
 * runner logs `PROOF_SHOT` it pauses the engine, captures its window with
 * `screencapture`, crops the title bar off, scales the capture to 960 pixels
 * wide with `sips`, and resumes it. Each capture lands at
 * `REFERENCE_IMG_DIR/<shot>`, and a run whose console lines differ from the
 * proof's output fence, or whose engine exits nonzero, writes nothing.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { EngineProcess } from "../../cli/src/engine-launch";
import type { ApiTarget } from "../../types/scripts/regen";
import {
  REFERENCE_IMG_DIR,
  REFERENCE_PROJECT_DIR,
  type RuntimeProof,
  seriesProofs,
} from "./reference-proofs";
import { engineHead, stockEngine } from "./run-probe";
import {
  buildVariant,
  launchProof,
  type ProofRun,
  type ProofSpawn,
  runtimeProofHolds,
  SHOT_LINE,
} from "./run-reference";
import { probeTarget } from "./witness";

const GUIDE_DIR = resolve(import.meta.dir, "..", "..", "docs", "guide");
const SHOT_WIDTH = 960;
const LOG_POLL_MS = 5;
const PERMISSION_HINT =
  "Grant the terminal that runs this script the Screen Recording permission (System Settings > Privacy & Security > Screen & System Audio Recording), and keep the screen unlocked, then run it again.";

interface ToolResult {
  readonly status: number | null;
  readonly output: string;
}

function runTool(cmd: string, args: readonly string[]): ToolResult {
  const result = spawnSync(cmd, args, { encoding: "utf8" });
  if (result.error !== undefined) return { status: null, output: result.error.message };
  return { status: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim() };
}

// One line per on-screen, layer-0 window the process owns: its window number,
// width and height in points.
function windowListing(pid: number): string {
  return `import CoreGraphics
let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
for window in windows {
  guard (window[kCGWindowOwnerPID as String] as? Int) == ${pid},
        (window[kCGWindowLayer as String] as? Int) == 0,
        let number = window[kCGWindowNumber as String] as? Int,
        let bounds = window[kCGWindowBounds as String] as? [String: Any] else { continue }
  print(number, bounds["Width"] ?? 0, bounds["Height"] ?? 0)
}
`;
}

/**
 * The window number of the largest on-screen, layer-0 window in `listing`, the
 * `windowListing` output, or `undefined` when it names none.
 */
export function largestWindow(listing: string): number | undefined {
  let best: { readonly id: number; readonly area: number } | undefined;
  for (const line of listing.split("\n")) {
    const [id, width, height] = line.trim().split(/\s+/).map(Number);
    if (id === undefined || width === undefined || height === undefined) continue;
    if (![id, width, height].every(Number.isFinite)) continue;
    const area = width * height;
    if (best === undefined || area > best.area) best = { id, area };
  }
  return best?.id;
}

function engineWindow(pid: number): number {
  const listing = runTool("swift", ["-e", windowListing(pid)]);
  if (listing.status !== 0) {
    throw new Error(
      `shoot:reference: the CoreGraphics window lookup failed (exit ${listing.status})\n${listing.output}\n${PERMISSION_HINT}`,
    );
  }
  const id = largestWindow(listing.output);
  if (id === undefined) {
    throw new Error(
      `shoot:reference: the engine (pid ${pid}) has no on-screen window to capture\n${listing.output}`,
    );
  }
  return id;
}

export interface DisplaySize {
  readonly width: number;
  readonly height: number;
}

/** The `[display]` width and height `game.project` text asks the engine's window for. */
export function displaySize(gameProject: string): DisplaySize {
  let section = "";
  const size: Record<string, number> = {};
  for (const raw of gameProject.split("\n")) {
    const line = raw.trim();
    const header = /^\[(.+)\]$/.exec(line);
    if (header) {
      section = header[1] as string;
      continue;
    }
    const entry = /^(width|height)\s*=\s*(\d+)$/.exec(line);
    if (section === "display" && entry) size[entry[1] as string] = Number(entry[2]);
  }
  const { width, height } = size;
  if (width === undefined || height === undefined || width <= 0 || height <= 0) {
    throw new Error("shoot:reference: game.project sets no [display] width and height");
  }
  return { width, height };
}

/**
 * The rows of a `pixelWidth` x `pixelHeight` window capture that hold the
 * engine's drawing, whose aspect is `display`'s: the bottom rows, under the
 * title bar.
 */
export function contentCrop(
  pixelWidth: number,
  pixelHeight: number,
  display: DisplaySize,
): { readonly height: number; readonly offsetY: number } {
  const height = Math.round((pixelWidth * display.height) / display.width);
  if (height <= 0 || height > pixelHeight) {
    throw new Error(
      `shoot:reference: a ${pixelWidth}x${pixelHeight} capture cannot hold a ${display.width}:${display.height} drawing`,
    );
  }
  return { height, offsetY: pixelHeight - height };
}

function pixelSize(file: string): { readonly width: number; readonly height: number } {
  const info = runTool("sips", ["-g", "pixelWidth", "-g", "pixelHeight", file]);
  const width = Number(/pixelWidth:\s*(\d+)/.exec(info.output)?.[1]);
  const height = Number(/pixelHeight:\s*(\d+)/.exec(info.output)?.[1]);
  if (info.status !== 0 || !(width > 0) || !(height > 0)) {
    throw new Error(`shoot:reference: sips could not read the size of ${file}\n${info.output}`);
  }
  return { width, height };
}

function sips(args: readonly string[], out: string, what: string): void {
  const result = runTool("sips", [...args, "--out", out]);
  if (result.status !== 0 || !existsSync(out)) {
    throw new Error(
      `shoot:reference: sips could not ${what} (exit ${result.status})\n${result.output}`,
    );
  }
}

function capture(pid: number, dest: string, display: DisplaySize): void {
  const id = engineWindow(pid);
  const dir = mkdtempSync(join(tmpdir(), "defold-reference-shot-"));
  const raw = join(dir, "window.png");
  const shot = runTool("screencapture", ["-x", "-o", `-l${id}`, raw]);
  if (shot.status !== 0 || !existsSync(raw)) {
    throw new Error(
      `shoot:reference: screencapture of window ${id} failed (exit ${shot.status})\n${shot.output}\n${PERMISSION_HINT}`,
    );
  }
  const pixels = pixelSize(raw);
  const crop = contentCrop(pixels.width, pixels.height, display);
  const content = join(dir, "content.png");
  const cropped = runTool("swift", ["-e", cropProgram(raw, content, crop)]);
  if (cropped.status !== 0 || !existsSync(content)) {
    throw new Error(
      `shoot:reference: could not crop the title bar off the capture of window ${id} (exit ${cropped.status})\n${cropped.output}`,
    );
  }
  sips(["--resampleWidth", String(SHOT_WIDTH), content], dest, `scale the capture of window ${id}`);
}

// Writes the rows `crop` names of the PNG at `from` to `to`. `sips` ignores
// `--cropOffset` and crops around the center, which keeps the title bar.
function cropProgram(
  from: string,
  to: string,
  crop: { readonly height: number; readonly offsetY: number },
): string {
  return `import Foundation
import CoreGraphics
import ImageIO
guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: ${JSON.stringify(from)}) as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
      let rows = image.cropping(to: CGRect(x: 0, y: ${crop.offsetY}, width: image.width, height: ${crop.height})),
      let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: ${JSON.stringify(to)}) as CFURL, "public.png" as CFString, 1, nil)
else { exit(1) }
CGImageDestinationAddImage(dest, rows, nil)
exit(CGImageDestinationFinalize(dest) ? 0 : 1)
`;
}

function logHasShot(logDir: string): boolean {
  const file = join(logDir, "log.txt");
  if (!existsSync(file)) return false;
  return readFileSync(file, "utf8")
    .split("\n")
    .some((line) => (line.endsWith("\r") ? line.slice(0, -1) : line) === SHOT_LINE);
}

// Starts the engine as `captureSpawn` does, and captures its window once its
// log holds the runner's shot line. The engine is stopped while the capture
// runs, so the scene cannot move on and the hold cannot run out under it.
function shotSpawn(dest: string, display: DisplaySize): ProofSpawn {
  return (argv, launch): EngineProcess => {
    const [cmd, ...args] = argv;
    if (cmd === undefined) throw new Error("shoot:reference: empty engine command");
    const child: ChildProcess = spawn(cmd, args, {
      cwd: launch.cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let pending = "";
    const onData = (chunk: Buffer) => {
      pending += chunk.toString("utf8");
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      launch.output.push(...lines);
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    let failure: unknown;
    let captured = false;
    const poll = setInterval(() => {
      if (captured || child.pid === undefined || !logHasShot(launch.logDir)) return;
      captured = true;
      clearInterval(poll);
      child.kill("SIGSTOP");
      try {
        capture(child.pid, dest, display);
      } catch (error) {
        failure = error;
        child.kill("SIGKILL");
      } finally {
        child.kill("SIGCONT");
      }
    }, LOG_POLL_MS);
    const timer = setTimeout(() => child.kill("SIGKILL"), launch.timeoutMs);
    const exited = new Promise<number>((resolveExit, reject) => {
      child.on("error", reject);
      child.on("close", (code) => {
        clearTimeout(timer);
        clearInterval(poll);
        if (pending.length > 0) launch.output.push(pending);
        if (failure !== undefined) reject(failure);
        else if (!captured) {
          reject(
            new Error(
              `shoot:reference: the engine exited before its runner logged ${SHOT_LINE}\n${launch.output.join("\n")}`,
            ),
          );
        } else resolveExit(code ?? 1);
      });
    });
    return { kill: (signal) => void child.kill(signal), exited };
  };
}

/**
 * Captures every shot proof of the series in the engine of `target`, writing
 * `REFERENCE_IMG_DIR/<shot>` for each; returns the files written. Throws on
 * any platform but macOS, and on the first proof whose run fails, exits
 * nonzero, or prints lines other than its output fence.
 */
export async function shootReference(target: ApiTarget, guideDir = GUIDE_DIR): Promise<string[]> {
  if (process.platform !== "darwin") {
    throw new Error(
      `shoot:reference: captures need macOS (screencapture and CoreGraphics), not ${process.platform}`,
    );
  }
  const proofs = seriesProofs(guideDir).filter(
    (proof): proof is RuntimeProof & { readonly shot: string } =>
      proof.expect === "run" && proof.shot !== undefined,
  );
  if (proofs.length === 0) return [];
  const head = engineHead(target);
  const cwd = await buildVariant(head, "ts", proofs);
  const enginePath = await stockEngine(head);
  const display = displaySize(readFileSync(join(REFERENCE_PROJECT_DIR, "game.project"), "utf8"));
  mkdirSync(REFERENCE_IMG_DIR, { recursive: true });
  const written: string[] = [];
  for (const proof of proofs) {
    const staged = join(mkdtempSync(join(tmpdir(), "defold-reference-shot-")), proof.shot);
    const run = await launchProof(enginePath, cwd, proof, "ts", {
      spawn: shotSpawn(staged, display),
    });
    written.push(keepShot(run, staged, join(REFERENCE_IMG_DIR, proof.shot)));
  }
  return written;
}

/**
 * Copies the capture staged during `run` to `dest` and returns `dest`, only
 * when the run held its proof (`runtimeProofHolds`); otherwise throws with the
 * run's exit code and log, and `dest` keeps whatever it held.
 */
export function keepShot(run: ProofRun, staged: string, dest: string): string {
  if (!runtimeProofHolds(run)) {
    const printed =
      JSON.stringify(run.lines) === JSON.stringify(run.proof.output)
        ? "printed its output fence"
        : "did not print its output fence";
    throw new Error(
      `shoot:reference: ${run.proof.id} did not hold its proof (exit ${run.exitCode}, PROOF_DONE ${run.done ? "logged" : "not logged"}, ${printed}), so its capture is not kept\n${run.log}`,
    );
  }
  copyFileSync(staged, dest);
  return dest;
}

if (import.meta.main) {
  for (const file of await shootReference(probeTarget())) console.log(`wrote ${file}`);
}
