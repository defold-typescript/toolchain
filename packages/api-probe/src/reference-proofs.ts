/**
 * The proofs of the Actual Defold Reference guide series. A runtime proof is a
 * `<!-- proof: <article>/<name>[ frames=<n>][ shot=<name>.png] -->` marker line,
 * then one or more script pairs (a `ts title="<script>.ts"` fence and the
 * `lua original` fence right after it), then one `text output` fence holding the
 * console lines the engine prints. Its scaffold, under
 * `reference-project/proofs/<article>/<name>/`, holds the `proof.collection` the
 * scripts run in. A shot names the capture of the engine window that
 * `shoot:reference` takes when the proof's frames have passed. A build proof is a
 * `<!-- proof: <article>/<name> expect=build-error -->` marker line and one
 * `text output` fence holding lines bob prints when the scaffold fails to build.
 * `packages/api-probe/reference-project/README.md` is the contributor recipe.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { guideFiles, parseArticleName } from "@defold-typescript/docs-render/guide-files";
import { fenceTitle } from "../../cli/src/guide-steps";

export const REFERENCE_SERIES = "actual-defold-reference";
export const REFERENCE_PROJECT_DIR = resolve(import.meta.dir, "..", "reference-project");
/** The guide's image folder for the series, where each shot's capture lives. */
export const REFERENCE_IMG_DIR = resolve(
  import.meta.dir,
  "..",
  "..",
  "docs",
  "guide",
  "img",
  REFERENCE_SERIES,
);
export const PROOF_RUNNER_ID = "proof_runner";
export const PROOF_COLLECTION = "proof.collection";
export const DEFAULT_FRAMES = 10;
export const MAX_FRAMES = 600;

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHOT_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.png$/;
const IMAGE_RE = /!\[[^\]]*\]\(\s*([^)\s]+)/g;
const SCRIPT_TITLE_RE = /^([a-z0-9_]+)\.ts$/;
const MARKER_START_RE = /^<!--\s*proof\b/;
const MARKER_RE = /^<!-- proof: (\S+)((?: \S+)*) -->$/;
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FRAMES_RE = /^[1-9]\d*$/;
// A script reference as a scaffold file spells it, bare or inside an escaped
// embedded-instance string.
const TS_SCRIPT_REF_RE = /[^"\\\s]+\.ts\.script/g;
const RESERVED_ID_RE = new RegExp(`\\bid:\\s*\\\\?"${PROOF_RUNNER_ID}\\\\?"`);

export interface ReferenceScript {
  /** The `<script>` of the pane's `<script>.ts` title. */
  readonly name: string;
  /** The 1-based page line of the pane's `ts` fence. */
  readonly line: number;
  readonly ts: string;
  readonly lua: string;
}

interface ProofBase {
  /** `<article>/<name>`. */
  readonly id: string;
  readonly article: string;
  readonly name: string;
  /** The 1-based page line of the marker. */
  readonly line: number;
}

/** A proof whose scripts run in the engine and must print its output fence. */
export interface RuntimeProof extends ProofBase {
  readonly expect: "run";
  /** How many frames the runner lets pass before it ends the run. */
  readonly frames: number;
  /**
   * The file name of the capture `shoot:reference` takes of the engine window
   * once the proof's frames have passed, under `REFERENCE_IMG_DIR`.
   */
  readonly shot?: string;
  readonly scripts: readonly ReferenceScript[];
  /** The output fence's lines, as the engine must print them. */
  readonly output: readonly string[];
}

/** A proof whose scaffold bob must refuse to build. */
export interface BuildProof extends ProofBase {
  readonly expect: "build-error";
  readonly scripts: readonly [];
  /** The output fence's lines, each part of a line bob prints as it fails. */
  readonly output: readonly string[];
}

export type ReferenceProof = RuntimeProof | BuildProof;
export type ProofExpect = ReferenceProof["expect"];

type Token =
  | { readonly kind: "marker"; readonly text: string; readonly line: number }
  | { readonly kind: "prose"; readonly text: string; readonly line: number }
  | { readonly kind: "fence"; readonly info: string; readonly body: string; readonly line: number };

// The page's top-level blocks that matter to a proof: marker lines, fences, and
// any other non-blank line, which separates two fences. A marker inside a fence
// is fence text.
function tokenize(text: string): Token[] {
  const lines = text.split("\n");
  const tokens: Token[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const open = FENCE_OPEN_RE.exec(line);
    if (open) {
      const marker = open[1] as string;
      const close = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`);
      let end = i + 1;
      while (end < lines.length && !close.test(lines[end] as string)) end++;
      tokens.push({
        kind: "fence",
        info: (open[2] as string).trim(),
        body: lines.slice(i + 1, end).join("\n"),
        line: i + 1,
      });
      i = end;
      continue;
    }
    const trimmed = line.trim();
    if (trimmed === "") continue;
    tokens.push(
      MARKER_START_RE.test(trimmed)
        ? { kind: "marker", text: trimmed, line: i + 1 }
        : { kind: "prose", text: line, line: i + 1 },
    );
  }
  return tokens;
}

export interface PageImage {
  /** The image's `src` as written, any `#` hint kept. */
  readonly src: string;
  /** The 1-based page line it sits on. */
  readonly line: number;
}

/** Every inline `![alt](src)` image of `page` outside a fence, in page order. */
export function pageImages(page: string): PageImage[] {
  return tokenize(page).flatMap((token) =>
    token.kind === "prose"
      ? [...token.text.matchAll(IMAGE_RE)].map((match) => ({
          src: match[1] as string,
          line: token.line,
        }))
      : [],
  );
}

export interface PageFence {
  /** The info string after the opening backticks. */
  readonly info: string;
  readonly body: string;
  /** The 1-based page line of the opening line. */
  readonly line: number;
}

/** Every fenced block of `page`, in page order, as `referenceProofs` reads them. */
export function pageFences(page: string): PageFence[] {
  return tokenize(page).flatMap((token) =>
    token.kind === "fence" ? [{ info: token.info, body: token.body, line: token.line }] : [],
  );
}

function infoWords(info: string): string[] {
  return info.split(/\s+/).filter((word) => word.length > 0);
}

function isPairFence(info: string): boolean {
  const [lang, variant] = infoWords(info);
  return lang === "lua" && variant === "original";
}

function isOutputFence(info: string): boolean {
  const [lang, variant] = infoWords(info);
  return lang === "text" && variant === "output";
}

function isTsFence(info: string): boolean {
  return infoWords(info)[0] === "ts";
}

interface Draft {
  readonly article: string;
  readonly name: string;
  readonly line: number;
  readonly expect: ProofExpect;
  readonly frames: number;
  readonly shot: string | undefined;
  readonly scripts: ReferenceScript[];
}

const BUILD_ERROR = "build-error";

/**
 * Every proof on the page of the series article whose route slug is `article`,
 * in page order. A malformed proof throws naming its page line; `ts` and
 * `lua original` fences outside a proof are left alone.
 */
export function referenceProofs(article: string, page: string): ReferenceProof[] {
  const fail = (line: number, message: string): never => {
    throw new Error(`${article}: line ${line}: ${message}`);
  };

  const parseMarker = (text: string, line: number): Draft => {
    const match = MARKER_RE.exec(text);
    if (!match) {
      return fail(
        line,
        `proof marker must read "<!-- proof: <article>/<name>[ frames=<n>][ shot=<name>.png] -->" or "<!-- proof: <article>/<name> expect=build-error -->"`,
      );
    }
    const id = match[1] as string;
    const slash = id.indexOf("/");
    const markerArticle = slash === -1 ? id : id.slice(0, slash);
    const name = slash === -1 ? "" : id.slice(slash + 1);
    if (slash === -1) fail(line, `proof id ${id} is not <article>/<name>`);
    if (markerArticle !== article) {
      fail(line, `proof ${id} names article ${markerArticle}, but it sits in ${article}`);
    }
    if (!NAME_RE.test(name)) fail(line, `proof name ${name} is not kebab-case`);
    const options = new Map<string, string | undefined>();
    for (const option of infoWords(match[2] as string)) {
      const eq = option.indexOf("=");
      const key = eq === -1 ? option : option.slice(0, eq);
      if (options.has(key)) fail(line, `proof ${id} repeats ${key}`);
      options.set(key, eq === -1 ? undefined : option.slice(eq + 1));
    }
    let expect: ProofExpect = "run";
    if (options.has("expect")) {
      if (options.get("expect") !== BUILD_ERROR) {
        fail(line, `proof ${id} expect must be ${BUILD_ERROR}, the only kind a marker names`);
      }
      expect = "build-error";
      for (const key of options.keys()) {
        if (key !== "expect") {
          fail(line, `build proof ${id} takes no ${key}: bob builds it and nothing runs it`);
        }
      }
    }
    let frames = DEFAULT_FRAMES;
    let shot: string | undefined;
    for (const [key, value] of options) {
      if (key === "expect") continue;
      if (key === "shot") {
        if (value === undefined || !SHOT_RE.test(value)) {
          fail(line, `proof ${id} shot must name a kebab-case <name>.png file`);
        }
        shot = value;
        continue;
      }
      if (key !== "frames") fail(line, `proof ${id} has an unknown key ${key}`);
      if (value === undefined || !FRAMES_RE.test(value) || Number(value) > MAX_FRAMES) {
        fail(line, `proof ${id} frames must be an integer from 1 to ${MAX_FRAMES}`);
      }
      frames = Number(value);
    }
    return { article, name, line, expect, frames, shot, scripts: [] };
  };

  const proofs: ReferenceProof[] = [];
  const seen = new Map<string, number>();
  const shots = new Map<string, number>();
  let current: Draft | undefined;
  let pending: { readonly name: string; readonly ts: string; readonly line: number } | undefined;

  for (const token of tokenize(page)) {
    if (pending !== undefined) {
      if (token.kind === "fence" && isPairFence(token.info)) {
        current?.scripts.push({
          name: pending.name,
          line: pending.line,
          ts: pending.ts,
          lua: token.body,
        });
        pending = undefined;
        continue;
      }
      fail(
        pending.line,
        `ts fence ${pending.name}.ts has no "lua original" fence directly after it`,
      );
    }
    if (token.kind === "marker") {
      if (current !== undefined) {
        fail(current.line, `proof ${current.article}/${current.name} has no "text output" fence`);
      }
      current = parseMarker(token.text, token.line);
      const id = `${current.article}/${current.name}`;
      const earlier = seen.get(id);
      if (earlier !== undefined) {
        fail(token.line, `proof ${id} repeats the proof at line ${earlier}`);
      }
      seen.set(id, token.line);
      if (current.shot !== undefined) {
        const shotLine = shots.get(current.shot);
        if (shotLine !== undefined) {
          fail(
            token.line,
            `proof ${id} names shot ${current.shot}, already named by the proof at line ${shotLine}`,
          );
        }
        shots.set(current.shot, token.line);
      }
      continue;
    }
    if (current === undefined || token.kind === "prose") continue;
    if (isTsFence(token.info) && current.expect === "build-error") {
      fail(
        token.line,
        `build proof ${current.article}/${current.name} shows a script pane, but nothing runs it`,
      );
    }
    if (isTsFence(token.info)) {
      const title = fenceTitle(token.info);
      if (title === undefined) fail(token.line, `ts fence in a proof has no title="<script>.ts"`);
      const script = SCRIPT_TITLE_RE.exec(title ?? "")?.[1];
      if (script === undefined) {
        return fail(
          token.line,
          `ts fence title ${title} is not <script>.ts with a snake_case script`,
        );
      }
      if (current.scripts.some((entry) => entry.name === script)) {
        fail(token.line, `proof ${current.article}/${current.name} shows ${title} twice`);
      }
      pending = { name: script, ts: token.body, line: token.line };
      continue;
    }
    if (isPairFence(token.info)) fail(token.line, `"lua original" fence has no ts fence before it`);
    if (!isOutputFence(token.info)) {
      fail(
        token.line,
        `fence "${token.info}" is neither a script pane nor the "text output" fence`,
      );
    }
    const base = {
      id: `${current.article}/${current.name}`,
      article: current.article,
      name: current.name,
      line: current.line,
      output: token.body === "" ? [] : token.body.split("\n"),
    };
    if (current.expect === "build-error") {
      if (base.output.every((outputLine) => outputLine.trim() === "")) {
        fail(
          current.line,
          `build proof ${base.id} has an empty output fence, so any bob failure would pass it`,
        );
      }
      proofs.push({ ...base, expect: "build-error", scripts: [] });
    } else {
      if (current.scripts.length === 0) fail(current.line, `proof ${base.id} has no script`);
      proofs.push({
        ...base,
        expect: "run",
        frames: current.frames,
        ...(current.shot !== undefined ? { shot: current.shot } : {}),
        scripts: current.scripts,
      });
    }
    current = undefined;
  }
  if (pending !== undefined) {
    fail(pending.line, `ts fence ${pending.name}.ts has no "lua original" fence directly after it`);
  }
  if (current !== undefined) {
    fail(current.line, `proof ${current.article}/${current.name} has no "text output" fence`);
  }
  return proofs;
}

/** The project-relative folder holding a proof's scaffold. */
export function proofDir(proof: Pick<ReferenceProof, "article" | "name">): string {
  return `proofs/${proof.article}/${proof.name}`;
}

export type ProofVariant = "ts" | "lua";
export const PROOF_VARIANTS: readonly ProofVariant[] = ["ts", "lua"];

function runnerProperty(id: string, value: number): string {
  return `    properties {
      id: "${id}"
      value: "${value}"
      type: PROPERTY_TYPE_NUMBER
    }
`;
}

// A shot proof's runner signals the capture at its last frame, then holds the
// scene before it ends the run.
function runnerInstance(proof: RuntimeProof): string {
  const shot = proof.shot === undefined ? "" : runnerProperty("shot", 1);
  return `instances {
  id: "${PROOF_RUNNER_ID}"
  prototype: "/proof_runner/runner.go"
  component_properties {
    id: "runner"
${runnerProperty("frames", proof.frames)}${shot}  }
}
`;
}

const RESOURCE_PATH_RE = /\/[^"\\\s]+/g;

// The scaffold files the engine can load from `collectionRel`: the collection,
// then every scaffold file whose `/<path>` a reached file spells, bare or inside
// an escaped embedded string (an instance's prototype, a sub-collection, a
// factory's prototype).
function reachedFiles(collectionRel: string, scaffold: ReadonlyMap<string, string>): Set<string> {
  const reached = new Set([collectionRel]);
  const pending = [collectionRel];
  for (let rel = pending.pop(); rel !== undefined; rel = pending.pop()) {
    for (const [path] of (scaffold.get(rel) ?? "").matchAll(RESOURCE_PATH_RE)) {
      const target = path.slice(1);
      if (!scaffold.has(target) || reached.has(target)) continue;
      reached.add(target);
      pending.push(target);
    }
  }
  return reached;
}

/**
 * The files that make `proof` runnable in a copy of the reference project, by
 * forward-slash path under its root. The `ts` variant writes each TypeScript
 * pane as `<script>.ts`, for `build` to compile to the `<script>.ts.script` the
 * scaffold references; the `lua` variant writes each Lua pane as
 * `<script>.script` and points the scaffold's references there. Both append the
 * runner instance, which ends the run after the proof's frames; a shot proof's
 * runner first prints `PROOF_SHOT` and holds the scene for the capture. Every pane must
 * be referenced from a scaffold file `proof.collection` reaches, and no
 * scaffold file may reference a script the proof does not show.
 */
export function variantFiles(
  proof: ReferenceProof,
  variant: ProofVariant,
  scaffold: ReadonlyMap<string, string>,
): Map<string, string> {
  if (proof.expect !== "run") {
    throw new Error(`proof ${proof.id}: a build proof has no panes for the engine to run`);
  }
  const dir = proofDir(proof);
  const collectionRel = `${dir}/${PROOF_COLLECTION}`;
  const fail = (message: string): never => {
    throw new Error(`proof ${proof.id}: ${message}`);
  };
  if (!scaffold.has(collectionRel)) fail(`its scaffold has no ${collectionRel}`);

  const scriptRefs = new Map(
    proof.scripts.map((script) => [`/${dir}/${script.name}.ts.script`, 0]),
  );
  const reached = reachedFiles(collectionRel, scaffold);
  for (const [rel, text] of scaffold) {
    if (!rel.startsWith(`${dir}/`)) fail(`scaffold file ${rel} is outside ${dir}/`);
    if (RESERVED_ID_RE.test(text)) {
      fail(`scaffold file ${rel} uses the reserved id ${PROOF_RUNNER_ID}`);
    }
    for (const [ref] of text.matchAll(TS_SCRIPT_REF_RE)) {
      const count = scriptRefs.get(ref);
      if (count === undefined) {
        fail(`scaffold file ${rel} references ${ref}, a script the proof does not show`);
      }
      if (reached.has(rel)) scriptRefs.set(ref, (count ?? 0) + 1);
    }
  }
  for (const [ref, count] of scriptRefs) {
    if (count === 0) fail(`no scaffold file reachable from ${PROOF_COLLECTION} references ${ref}`);
  }

  const files = new Map<string, string>();
  for (const [rel, text] of scaffold) {
    const pointed =
      variant === "ts"
        ? text
        : text.replace(TS_SCRIPT_REF_RE, (ref) => `${ref.slice(0, -".ts.script".length)}.script`);
    files.set(rel, rel === collectionRel ? `${pointed}${runnerInstance(proof)}` : pointed);
  }
  for (const script of proof.scripts) {
    const rel = `${dir}/${script.name}${variant === "ts" ? ".ts" : ".script"}`;
    if (files.has(rel)) fail(`scaffold file ${rel} is in the way of the ${script.name} pane`);
    files.set(rel, `${variant === "ts" ? script.ts : script.lua}\n`);
  }
  return files;
}

/**
 * The files a build proof adds to a copy of the reference project: its
 * scaffold as written, and a bootstrap index whose one collection proxy reaches
 * its `proof.collection`, since bob builds only what the bootstrap collection
 * reaches. A build proof shows no pane, so its scaffold references no
 * TypeScript script.
 */
export function buildProofFiles(
  proof: ReferenceProof,
  scaffold: ReadonlyMap<string, string>,
): Map<string, string> {
  if (proof.expect !== "build-error") {
    throw new Error(`proof ${proof.id}: not a build proof, so the engine runs it`);
  }
  const dir = proofDir(proof);
  const fail = (message: string): never => {
    throw new Error(`build proof ${proof.id}: ${message}`);
  };
  if (!scaffold.has(`${dir}/${PROOF_COLLECTION}`)) {
    fail(`its scaffold has no ${dir}/${PROOF_COLLECTION}`);
  }
  for (const [rel, text] of scaffold) {
    if (!rel.startsWith(`${dir}/`)) fail(`scaffold file ${rel} is outside ${dir}/`);
    if (RESERVED_ID_RE.test(text)) {
      fail(`scaffold file ${rel} uses the reserved id ${PROOF_RUNNER_ID}`);
    }
    const ref = text.match(TS_SCRIPT_REF_RE)?.[0];
    if (ref !== undefined) {
      fail(`scaffold file ${rel} references ${ref}, but a build proof shows no pane`);
    }
  }
  return new Map([...scaffold, ...proofIndexFiles([proof])]);
}

/** The bootstrap collection `game.project` names, written beside the runner. */
export const PROOF_INDEX_COLLECTION = "proof_runner/index.collection";

/**
 * The bootstrap collection of a reference project and the game object it
 * holds: one collection proxy per proof. bob builds only what the bootstrap
 * collection reaches, so the proxies are what put every proof's collection in
 * the build, ready for the engine to boot into. Nothing loads them.
 */
export function proofIndexFiles(proofs: readonly ReferenceProof[]): Map<string, string> {
  const proxies = proofs.map(
    (proof, index) => `embedded_components {
  id: "proof_${index + 1}"
  type: "collectionproxy"
  data: "collection: \\"/${proofDir(proof)}/${PROOF_COLLECTION}\\"\\n"
}
`,
  );
  return new Map([
    [
      PROOF_INDEX_COLLECTION,
      `name: "index"
instances {
  id: "index"
  prototype: "/proof_runner/index.go"
}
scale_along_z: 0
`,
    ],
    ["proof_runner/index.go", proxies.join("")],
  ]);
}

function readTree(root: string, rel: string, into: Map<string, string>): void {
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const child = `${rel}/${entry.name}`;
    if (entry.isDirectory()) readTree(root, child, into);
    else into.set(child, readFileSync(join(root, child), "utf8"));
  }
}

/** Every file of `proof`'s scaffold in the project at `projectDir`, by forward-slash path. */
export function readScaffold(projectDir: string, proof: ReferenceProof): Map<string, string> {
  const files = new Map<string, string>();
  readTree(projectDir, proofDir(proof), files);
  return files;
}

/** The `<article>/<name>` of every scaffold folder under the project's `proofs/`. */
export function scaffoldIds(projectDir: string): string[] {
  const proofsDir = join(projectDir, "proofs");
  const ids: string[] = [];
  for (const article of readdirSync(proofsDir, { withFileTypes: true })) {
    if (!article.isDirectory() || article.name.startsWith(".")) continue;
    for (const name of readdirSync(join(proofsDir, article.name), { withFileTypes: true })) {
      if (name.isDirectory() && !name.name.startsWith("."))
        ids.push(`${article.name}/${name.name}`);
    }
  }
  return ids.sort();
}

/**
 * Every proof of the series' articles under the guide at `guideDir`, in
 * reading order. Each article's proofs carry its route slug as their article;
 * the series index holds none. Two proofs naming one shot throw, even in
 * different articles, since both captures would land in one file.
 */
export function seriesProofs(guideDir: string): ReferenceProof[] {
  const proofs: ReferenceProof[] = [];
  const shots = new Map<string, { readonly file: string; readonly proof: ReferenceProof }>();
  for (const file of guideFiles(guideDir)) {
    if (!file.startsWith(`${REFERENCE_SERIES}/`)) continue;
    const text = readFileSync(join(guideDir, file), "utf8");
    const article = parseArticleName(file.slice(REFERENCE_SERIES.length + 1));
    if (article === undefined) {
      const line = text.split("\n").findIndex((entry) => MARKER_START_RE.test(entry.trim()));
      if (line !== -1) {
        throw new Error(`${file}: line ${line + 1}: the series index holds no proofs`);
      }
      continue;
    }
    for (const proof of referenceProofs(article.slug, text)) {
      if (proof.expect === "run" && proof.shot !== undefined) {
        const earlier = shots.get(proof.shot);
        if (earlier !== undefined) {
          throw new Error(
            `${file}: line ${proof.line}: proof ${proof.id} names shot ${proof.shot}, already named by proof ${earlier.proof.id} at ${earlier.file} line ${earlier.proof.line}`,
          );
        }
        shots.set(proof.shot, { file, proof });
      }
      proofs.push(proof);
    }
  }
  return proofs;
}
