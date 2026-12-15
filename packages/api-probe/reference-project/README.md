# Defold Gotchas: adding an article

The [Defold Gotchas](../../docs/guide/defold-gotchas/README.md) is a guide series on places where Defold behaves differently than you might expect. Every claim in it is proven by this project: each proof runs in the stock engine of the default target, once with the TypeScript panes built by `build` and once with the Lua panes as written, and both runs must print the article's output fence.

## Evidence rule

A lead is a belief worth testing: a friction-log entry, a Defold manual page, a forum answer, or our own reading of engine source. A lead decides what to test, never what to write.

- Write each entry's heading, statement and output fence from what the passing proof printed.
- A lead the engine contradicts is written as what the engine showed.
- A lead no proof here can establish stays out of the series. It stays under its article goal's **Leads**, with one line naming the capability a proof would need.
- A source link may follow a proven claim to explain why it holds.

## Article shape

An article is `packages/docs/guide/defold-gotchas/NN-<slug>.md`, one topic, with `toc-title` frontmatter and one `###` entry per behavior. It opens with one or two sentences on how the topic works in Defold; how the entries were proven is never stated to the reader. Each heading states the behavior the proof showed. An entry reads, in order:

1. A statement of what Defold did in the proof, then a one-sentence `> [!WARNING] It might seem that <the reading the proof contradicts>, but in Defold <what happens instead>.`
2. The proof marker, then the script panes, then the output fence (below).
3. At most two sentences of rule, the first in bold.

Keep paragraphs to two sentences, use a 3D scene wherever one is needed (2D basics are out of scope), and write US spelling with no em dashes or emoji. Name Defold as what builds, refuses or runs, never the tool behind it: a build result reads "Defold refuses to build …", and a sentence that must name bob links it as [bob](https://defold.com/manuals/bob/). The TypeScript and Lua panes are each idiomatic and print identical lines. Catch an expected raise with `pcall` and print its outcome, never a Lua error trace: its path and line differ between the panes.

## Proof grammar

````md
<!-- proof: <article>/<name> -->

```ts title="<script>.ts"
...
```

```lua original
...
```

```text output
DEBUG:SCRIPT: ...
```
````

- The marker sits on its own line. `<article>` is the article's slug (`messaging` in `01-messaging.md`), `<name>` is kebab-case, an optional ` frames=<n>` (1 to 600, default 10) sets how many frames the run lasts, and an optional ` shot=<name>.png` takes a capture of the engine window (see Shots below).
- An optional ` high-dpi` (no value) boots that proof's engine with `display.high_dpi = 1`, where the project sets 0, asking for a window with as many pixels per point as the display scale. On macOS the pinned engine's window has that many with either value. Print only values that read the same at any display scale.
- One or more pairs follow: a `ts title="<script>.ts"` fence (`<script>` in snake_case) and a `lua original` fence directly after it, with only blank lines between, so the docs site shows them as two tabs. Prose may sit between pairs.
- Exactly one `text output` fence ends the proof. It holds the lines the engine logs on the `DEBUG`, `WARNING` and `ERROR` levels from the `SCRIPT`, `GAMEOBJECT` and `GAMESYS` channels, prefixes kept, in the order they were logged.
- A proof prints nothing that depends on the machine: no absolute paths, display scale, OS-granted window size, or wall-clock time. Keep its output to frames well before the last one.

### Build proofs

A claim about what a file may contain has no runtime output, so bob proves it instead of the engine:

````md
<!-- proof: <article>/<name> expect=build-error -->

```text output
ERROR: proofs/<article>/<name>/<file>:0: ...
```
````

- The marker takes `expect=build-error` and no other key. No script pane follows it: describe the scaffold in the entry's prose.
- The output fence holds at least one line. Each line must be part of one line bob prints, so a fence may leave out the part of a line that would differ between machines.
- The harness first builds the project with no scaffold, which must pass. It then builds a copy holding only this proof's scaffold, reached from the bootstrap collection through `proof.collection`, and the proof holds when that build fails with every fence line in bob's output.

### Shots

A claim that reads better as a picture shows a capture of the real engine window:

- Add ` shot=<name>.png` to a runtime proof's marker, with `<name>` kebab-case and unused by any other proof in the series. Embed the capture in the same entry as `![Figure N. ...](../img/defold-gotchas/<name>.png)`.
- The runner logs `PROOF_SHOT` once the proof's frames have passed, then holds the scene for 30 more frames before it ends the run. The harness leaves that line out of the output, so the fence does not show it.
- `bun run --cwd packages/api-probe shoot:reference` captures every shot (macOS only). It runs each shot proof's TypeScript build, pauses the engine at `PROOF_SHOT`, captures its window with `screencapture`, and writes the PNG at 960 pixels wide to `packages/docs/guide/img/defold-gotchas/`. It needs the Screen Recording permission for the terminal and an unlocked screen, and it keeps no capture from a run that exited nonzero or did not print the proof's output fence.
- Review every PNG by eye before committing it; captures are never compared pixel by pixel. `bun test` fails when a shot's PNG is missing, on a PNG no shot takes, and when an article does not show each of its shots or shows a capture none of its proofs takes. An article shows a shot only as the docs site renders it under a subpath deploy base, so an image inside an HTML comment or a fence, or one linked by a root-absolute `/img/...` path, does not count.

## Scaffold layout

Each proof has a folder `proofs/<article>/<name>/` holding `proof.collection` and any `.go` files it needs. A build proof's folder references no `.ts.script`, since the proof shows no pane. Script components reference `/proofs/<article>/<name>/<script>.ts.script`, one for each pane of the proof and nothing else. Each pane's script component sits in a file `proof.collection` reaches: the collection itself, an instance's prototype, a sub-collection, or a factory's prototype. The offline check refuses a pane only an unreached file references. Name the collection `main`, so the URLs the engine logs read like a typical project.

A 3D scene reuses two shared files, neither of which prints anything. `shared/stage.collection`, added as a collection instance, holds a perspective camera at (0, 3, 10) looking at the origin, which the default render script draws through. `shared/cube.go`, used as a prototype, is the builtin unit cube with a white texture and `shared/cube.material`, the builtin model material with its light moved to (30, 80, 55) so every cube is lit from the same side.

The harness writes the panes, appends a `proof_runner` instance (the id is reserved) that ends the run after the proof's frames, and generates `proof_runner/index.collection`, the bootstrap collection whose collection proxies put every proof in the bob build. It then boots the engine into each `proof.collection` in turn.

## Numbering

An article takes the next free `NN` when its step is planned; numbers are never reserved ahead. The docs site serves `NN-<slug>.md` at `/defold-gotchas/<slug>`, so a renumbered article keeps its route.

## Commands

- `bun test packages/api-probe/src/reference-proofs.test.ts` checks, without an engine, that every proof parses, every scaffold runs exactly its proof's scripts, every `ts` fence type-checks and transpiles, and every Lua pane compiles in Lua 5.1.
- `bun test packages/api-probe/src/reference-shots.test.ts` checks every shot against the articles as the docs site renders them and against the PNGs on disk (see Shots).
- `bun run --cwd packages/api-probe test:probe:reference` runs every runtime proof in the engine in both languages, each run exiting 0 with exactly its output fence, and builds every build proof with bob. It needs Java, a display, and network access to the Defold archive. `PROBE_TARGET=defold-<version>` selects another target.
- `bun run --cwd packages/api-probe shoot:reference` writes the PNG of every shot proof (macOS only; see Shots). It takes `PROBE_TARGET` the same way.

A red engine run means the claim is wrong for the engine: rewrite the entry's prose and output together, never the output alone.
