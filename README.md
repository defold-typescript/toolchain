<!-- Generated from packages/docs/guide/README.md by `bun run readme:sync`. Do not edit directly. -->

# defold-typescript

<p align="center">
  <img src="packages/docs/guide/logo-ver-classic.png" alt="defold-typescript logo" width="128" height="128">
</p>

[![npm](https://img.shields.io/npm/v/@defold-typescript/cli)](https://www.npmjs.com/package/@defold-typescript/cli)
[![Changelog](https://img.shields.io/badge/changelog-latest-1f6feb)](https://defold-typescript.github.io/toolchain/changelog)
[![GitHub repo](https://img.shields.io/badge/github-repo-181717?logo=github&logoColor=white)](https://github.com/defold-typescript/toolchain)
[![CI](https://img.shields.io/github/actions/workflow/status/defold-typescript/toolchain/ci.yml?branch=main)](https://github.com/defold-typescript/toolchain/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-defold--typescript.github.io-1f6feb)](https://defold-typescript.github.io/toolchain/)

Build your [Defold](https://defold.com/) game in [TypeScript](https://www.typescriptlang.org/) and get VSCode's full editor experience — autocomplete, inline type errors, and safe refactors — across the whole Defold API, while still shipping the plain [Lua](https://www.lua.org/) the engine runs.

> Defold versions supported: 1.12.4, 1.13.0, 1.13.1, 1.13.2, 1.14.0, 1.14.1, 1.14.2

> [!NOTE]
> **Want to help shape v1.0?** Nothing is locked in yet, and the project ships often — see the [changelog](https://defold-typescript.github.io/toolchain/changelog). Use it on a real project and [open an issue](https://github.com/defold-typescript/toolchain/issues) about whatever you hit: a missing or mistyped API, a rough edge in the tooling, docs that left your coding agent guessing, or what you would want built next. Pull requests stay closed until the release.

- **The full Defold API, typed** — every module and namespace is typed from the official reference, so `go`, `gui`, `vmath`, `msg`, and the rest autocomplete and type-check as you write, with the reference documentation rendered into the hover text.
- **Compiles to plain Lua** — your TypeScript runs through the battle-tested [TypeScriptToLua](https://typescripttolua.github.io/) (TSTL) compiler down to the Lua Defold already runs: no engine fork, no proprietary runtime, no lock-in.
- **Typed scripts end to end** — `self`, `on_message`, and `on_input` payloads are typed through `defineScript`, `defineGuiScript`, and `defineRenderScript`, and an editor property [declared in `defineScript`'s `properties` field](https://defold-typescript.github.io/toolchain/script-lifecycle#script-properties-on-self) lands on `self` with its own type while the toolchain emits the `go.property` registration for you; `defineEditorScript` types the editor extensions themselves.
- **The editor completes what your project declares** — game-object paths, component ids, node ids, animation ids, resource paths, `game.project` config keys, and input action ids are read from your own project files and offered inside the string that needs them.
- **Pin the API to the engine you ship** — lock a project to a [Defold release](https://defold-typescript.github.io/toolchain/pinning-defold-target) so the types match the runtime you build against, and [wall](https://defold-typescript.github.io/toolchain/wall) a directory to one script kind so its files see only the surface that kind really has.
- **Community libraries, typed on demand** — declare a supported library as a dependency and [`resolve`](https://defold-typescript.github.io/toolchain/resolve) materializes its types, for pure-Lua libraries such as `druid`, `monarch` and `gooey` as well as native extensions; each one is maintained in [library data](https://defold-typescript.github.io/library-data/) against a pinned upstream rather than scraped at install time.
- **Hierarchical state machines, built in** — [`hsm`](https://defold-typescript.github.io/toolchain/state-machines) is a typed Hierarchical State Machine library that ships with the toolchain, with no separate install: nested states, timers, history, and parallel regions drive game flow and per-object behavior, while events, their payloads, the context, and every state path are checked at compile time and the editor suggests paths and event types as you type; a [hands-on tutorial](https://defold-typescript.github.io/toolchain/state-machines-tutorial) starts from zero, and [`view`](https://defold-typescript.github.io/toolchain/view) runs a machine from source in your browser.
- **Entity systems, built in** — [`ecs`](https://defold-typescript.github.io/toolchain/entity-systems) is a typed port of tiny-ecs that ships with the toolchain and compiles to plain Lua with no `lualib_bundle`: systems run one loop over every entity whose components match their filter, the compiler knows which components each system's entities have, a [bridge to `hsm`](https://defold-typescript.github.io/toolchain/ecs-and-hsm) lets a state's hooks move an entity in and out of systems, and a [hands-on tutorial](https://defold-typescript.github.io/toolchain/entity-systems-tutorial) starts from zero.
- **Fits new and existing projects** — scaffold from scratch, or add the TypeScript surface to a project that already has `game.project` and adopt type safety gradually, one script at a time alongside your existing Lua.
  - **Preserves your project layout** — TypeScript blends into the existing project structure without creating a wrapper folder.
- **Built for the real loop** — `watch` recompiles beside the Defold editor, live transpile diagnostics surface errors inline, and source maps let you set breakpoints in your `.ts`; [`--hot-reload`](https://defold-typescript.github.io/toolchain/watch#hot-reload) pushes each successful rebuild into the running game, whose runtime errors arrive in your terminal naming the `.ts` line that threw.

This guide shows how to scaffold a project, write TypeScript that the toolchain compiles to Lua, and look up the language-and-toolchain quirks you will hit along the way.

The sections below mirror the top navigation; each lists the pages in its left-sidebar order. The repository `README.md` is generated from this file so the GitHub landing page and docs homepage stay aligned.

## Get started

- [Is this for me?](https://defold-typescript.github.io/toolchain/is-this-for-me) — why a TypeScript toolchain still pays off when an agent writes the code: edits checked across scripts and scenes, engine facts typed into the API, and results an agent can read.
- [Getting started](https://defold-typescript.github.io/toolchain/getting-started) — install Bun, scaffold a new project with `bunx @defold-typescript/cli@latest init path/to/project`, add TypeScript to an existing Defold project with `init .`, write a one-screen script, and build to Lua with `bunx @defold-typescript/cli build`.
- [Editor setup](https://defold-typescript.github.io/toolchain/editor-setup) — open the project in VSCode, use the generated `tsconfig.json`, and run `bunx @defold-typescript/cli watch` beside the Defold editor.
- [Defold editor](https://defold-typescript.github.io/toolchain/defold-editor) — install Defold, open the generated project folder, attach a compiled script (`.ts.script`, `.ts.gui_script`, or `.ts.render_script`) to its game object, GUI scene, or render pipeline, and run the game (TypeScript is transpiled to Lua by the CLI, not the editor).

## Guides

### Tutorials

- [Build Tetris](https://defold-typescript.github.io/toolchain/tetris-tutorial) — build a complete Tetris game from scratch: write TypeScript, compile it to Lua, and wire the scene in the Defold editor, seeing the whole workflow end to end.
- [Vectors and rotations](https://defold-typescript.github.io/toolchain/vectors-tutorial) — the math behind movement, one game problem at a time: positions, vectors, speed, dt, rotation, the dot product, and local versus world space, ending with a ship that drifts through space.
- [State machines, one click at a time](https://defold-typescript.github.io/toolchain/state-machines-tutorial) — a hands-on first look at `hsm` for readers who have never used a state machine: one robot buddy machine grows lesson by lesson, each change shown as a diff, with live diagrams you drive with buttons, from two states through every `hsm` feature to a second machine on its own game object.
- [Entity systems, one system at a time](https://defold-typescript.github.io/toolchain/entity-systems-tutorial) — a hands-on first look at `ecs` for readers who have never used an entity system: one night garden of fireflies grows lesson by lesson, each change shown as a diff, from a first world through every `ecs` feature to a state machine in each firefly.
- [Actual Defold Reference](https://defold-typescript.github.io/toolchain/actual-defold-reference) — corrections to engine beliefs that sound right, starting with messaging; every claim is a proof run in the engine in both TypeScript and Lua.

### TypeScript

- [TypeScript vs Lua](https://defold-typescript.github.io/toolchain/typescript-vs-lua) — the Lua-developer on-ramp: a cheat sheet that translates syntax, tables, modules, and the standard library from Lua to the TypeScript the toolchain expects.
- [TypeScript gotchas](https://defold-typescript.github.io/toolchain/typescript-gotchas) — the canonical catalog of TS / [TypeScriptToLua](https://typescripttolua.github.io/) (TSTL) / Defold sharp edges: what each symptom looks like, why the toolchain behaves that way, and the workaround to reach for — from unary minus on a vector silently producing `number` to npm packages not resolving at all.
- [Data structures](https://defold-typescript.github.io/toolchain/data-structures) — what's built in for Defold: `Array`, tuple, `Map`, `Set`, `WeakMap`, `WeakSet`, object record, and `class`, each with its Lua lowering and `lualib` cost, plus the not-available list (regex, `BigInt`, `LinkedList`) and what to reach for instead.
- [Lua table constructs](https://defold-typescript.github.io/toolchain/lua-table-constructs) — how to write a table the engine reads by constant key, such as `render.clear`'s buffer table: why the object literal doesn't compile, the checked `LuaMap` route and the inline cast, and the mapped type that looks like the fix but silently accepts a wrong key.

### Core concepts

- [Script lifecycle](https://defold-typescript.github.io/toolchain/script-lifecycle) — type `self`, `on_message`, and `on_input` payloads with `defineScript`, `defineGuiScript`, and `defineRenderScript`.
- [Messages](https://defold-typescript.github.io/toolchain/messages) — the `BuiltinMessages` catalog, `msg.post` send-side payload narrowing, and the `isMessage` / `onMessage` receive-side helpers.
- [Where script state lives](https://defold-typescript.github.io/toolchain/script-state) — the four state tiers — per-instance `self`, a shared module local, a cross-script module singleton, and VM-global `declare global` — each grounded in the emitted Lua.
- [Vector math](https://defold-typescript.github.io/toolchain/vector-math) — the method-form arithmetic surface (`add`, `sub`, `mul`, `div`, `unm`) on `Vector3`, `Vector4`, `Quaternion`, and `Matrix4`, plus why you cannot write `v3 + v3`.
- [Editor scripts](https://defold-typescript.github.io/toolchain/editor-scripts) — extend the Defold editor with `defineEditorScript`; the `<name>.ts.editor_script` artifact, auto-load discovery, and the `EditorCommand` shape.
- [State machines](https://defold-typescript.github.io/toolchain/state-machines) — import the typed `hsm` library from `@defold-typescript/types/hsm`, learn how its events, transitions and timers run, define machines in plain modules, run one instance per object on `self`, and turn Defold messages and engine callbacks into typed events.
- [Entity systems](https://defold-typescript.github.io/toolchain/entity-systems) — import the typed `ecs` library from `@defold-typescript/types/ecs`: entities as plain tables, filters that narrow components, the four system factories, the order one world update runs in, and running a world from a script.
- [ecs and hsm together](https://defold-typescript.github.io/toolchain/ecs-and-hsm) — one table as both an entity and a machine's `ctx`: `member`, `join`, `leave` and `tickMachines` move entities in and out of systems from state hooks, and when a membership change shows.

### CLI

- [init](https://defold-typescript.github.io/toolchain/init) — scaffold a new Defold project with a TypeScript surface, or add TypeScript to an existing project; the two modes, the `--template` / `--force` flags, and the starter templates.
- [init-agents](https://defold-typescript.github.io/toolchain/init-agents) — write the agent contract (`AGENTS.md` + `CLAUDE.md`) into a project that has none, or restore a managed block you edited away; what the block carries, why re-runs never clobber your own notes, and how it differs from the contract `init` and `upgrade` already keep current.
- [upgrade](https://defold-typescript.github.io/toolchain/upgrade) — move the project to the latest toolchain with one verb (`bunx @defold-typescript/cli@latest upgrade`, or its `update` synonym): what it re-scaffolds, why it never clobbers your own scripts, what it does to an existing `defold-target` pin, and the `--json` envelope to read.
- [set-target](https://defold-typescript.github.io/toolchain/set-target) — write the `defold-target` pin: a fixed version, a release channel (`stable`/`beta`/`alpha`), or `--detected` to sync it to the detected Defold editor, with the typo caught at write time rather than at build time.
- [watch](https://defold-typescript.github.io/toolchain/watch) — the incremental rebuild loop: recompile Lua on every save beside the Defold editor, push each successful rebuild into the running game with `--hot-reload`, and re-resolve the extension surface on `game.project` changes.
- [reload](https://defold-typescript.github.io/toolchain/reload) — push one reload into the running game and read the editor console for a bounded window, so a script learns whether an error surfaced there instead of trusting the editor's "queued" response.
- [build](https://defold-typescript.github.io/toolchain/build) — one-shot transpile of every `src/`[^src-root] TypeScript file to Lua, plus the headless `defold` subcommand that drives `bob` to build and bundle the project.
- [run](https://defold-typescript.github.io/toolchain/run) — launch the compiled project from `build/default` (or a native-extension `dmengine`) with no transpile and no Bob, forwarding engine args after `--` and propagating the engine exit code.
- [bob](https://defold-typescript.github.io/toolchain/bob) — drive Defold's headless `bob.jar` build tool: the `resolve`/`build`/`bundle`/`status`/`run` subcommands, the sha-keyed jar cache, Java resolution, and target selection.
- [wall](https://defold-typescript.github.io/toolchain/wall) — opt-in per-directory API walls that narrow a single-kind source directory to its script-kind surface, in interactive and flag forms.
- [resolve](https://defold-typescript.github.io/toolchain/resolve) — generate importable TypeScript modules from your `game.project` native-extension dependencies, with pin/drift detection and a `--frozen` lockfile mode.
- [scene-types](https://defold-typescript.github.io/toolchain/scene-types) — generate the scene-address declaration from your `.collection`/`.go` files so game-object paths and component ids complete in the editor; how `build` and `watch` keep it current, how `init` and `upgrade` wire it into your program, and why it can never reject an address.
- [view](https://defold-typescript.github.io/toolchain/view) — run a file's state machines and entity worlds in a local browser viewer from source: active states highlighted in the code, systems with their entities and timings, events, Play and Step, an editable ctx, a log, and live reload on every save.
- [library](https://defold-typescript.github.io/toolchain/library) — check a directory of library data the way this CLI reads it: the reader, the print of every module, and one compile of the printed declarations, native declarations and usage examples against this CLI's engine types, with one `<library>: <check>: <message>` line per problem and a non-zero exit.

### Toolchain & workflow

- [Transpile diagnostics](https://defold-typescript.github.io/toolchain/transpile-diagnostics) — the scaffolded `@defold-typescript/tstl-plugin` language-service plugin that surfaces TypeScript-to-Lua transpile errors live in the editor as suggestions, marks missing JavaScript globals as errors, and never blocks `tsc --noEmit`.
- [Debugging](https://defold-typescript.github.io/toolchain/debugging) — step through `.ts` source with breakpoints via the Local Lua Debugger and the scaffolded Bun launch path (no shell, Windows-native), resolving through the emitted `<name>.ts.script.map`.
- [Agent runbooks](https://defold-typescript.github.io/toolchain/agent-runbooks) — harness-neutral procedures for driving the CLI from an automated agent: scaffold a project, [install the agent contract](https://defold-typescript.github.io/toolchain/agent-runbooks#install-the-agent-contract), regenerate extension types, [add and attach a script](https://defold-typescript.github.io/toolchain/agent-runbooks#add-a-script) (build, wire the compiled component, verify), and fix the Lua output over the `--json` envelope, gating on `ok`.
- [Helper scripts](https://defold-typescript.github.io/toolchain/helper-scripts) — where build, codegen, and maintenance scripts live: a project-root `/scripts` folder run with Bun, typed by their own `scripts/tsconfig.json`, kept off the Lua build path and out of the Defold-typed `src/` surface.
- [Test with Bun](https://defold-typescript.github.io/toolchain/testing) — where a test goes (next to its module, or in `src/test/` when it needs Bun's runtime), how to write and type-check it, and how to test game logic without the engine.
- [Terminal output](https://defold-typescript.github.io/toolchain/terminal-output) — how failure lines read (`defold-typescript <command>: error: <message>`), when the `error` word is colored, and how `--no-color`, `NO_COLOR`, `TERM=dumb`, and `--json` turn color off.

### Project configuration

- [Pinning the Defold target](https://defold-typescript.github.io/toolchain/pinning-defold-target) — keep the default latest surface, or pin a fixed version or release channel (`stable`/`beta`/`alpha`) whose API surface is generated on the fly and materialized into a project-local `.defold-types/<version>@<toolchain>/`.
- [Upgrading the toolchain](https://defold-typescript.github.io/toolchain/upgrading) — move the project to the latest toolchain with one verb (`bunx @defold-typescript/cli@latest upgrade`, or its `update` synonym): what it re-scaffolds, why it never clobbers your own scripts, what it does to an existing `defold-target` pin.
- [Upgrading Defold versions](https://defold-typescript.github.io/toolchain/upgrading-defold-versions) — move a project between pinned surfaces, with a section per release.
- [Native extensions](https://defold-typescript.github.io/toolchain/extensions) — declare an extension in `game.project` `[dependencies]`, then run [`resolve`](https://defold-typescript.github.io/toolchain/resolve) to generate a `@globalTable` module per `.script_api` table into a gitignored `.defold-types/extensions/` surface, and import it by its namespace.
- [Shipping types with a library](https://defold-typescript.github.io/toolchain/shipping-library-types) — for library authors: put `.d.ts` files in a root `types/` folder, use `@defold-typescript/types` names, choose the module or global form, check the result with [`resolve`](https://defold-typescript.github.io/toolchain/resolve#types-a-library-ships), which installs them ahead of every other surface, and start from the curated types with [`export-types`](https://defold-typescript.github.io/toolchain/shipping-library-types#starting-from-the-curated-types).
- Adding a library to the library data: the library docs site covers [LuaLS library types](https://defold-typescript.github.io/library-data/guides/authoring-luals-library-types), [forked library types](https://defold-typescript.github.io/library-data/guides/authoring-forked-library-types) and [refreshing library pins](https://defold-typescript.github.io/library-data/guides/refreshing-library-pins).

### Migration

- [API docs vs `ts-defold-types`](https://defold-typescript.github.io/toolchain/api-docs-vs-ts-defold) — a factual, dimension-by-dimension comparison of the JSDoc that `@defold-typescript/types` and `ts-defold-types` emit (Markdown conversion, dash params, grid-aligned multi-line docs, branded constants, the `@example` trade-off), with a picker for which surface fits your project.
- [Migrating from `ts-defold`](https://defold-typescript.github.io/toolchain/migrating-from-ts-defold) — move a project off the `@ts-defold/*` stack: the package/tooling map, the step-by-step port via `init` add-TypeScript mode and a `tsconfig.json` reconcile, and the type-surface differences you will hit.

### Releases

- [Changelog](https://defold-typescript.github.io/toolchain/changelog) — what changed in each published toolchain version (`vX.Y.Z` tag), reverse-chronological with `Added` / `Improved` / `Fixed` and a `Breaking` lead line where behavior changed incompatibly; the latest releases per-patch, older ones rolled up per minor.

## Reference

- [API](https://defold-typescript.github.io/toolchain/api) — the generated `@defold-typescript/types` reference: every documented Defold namespace, grouped alphabetically as cards (site-only; built from the typed surface the toolchain ships).
- [Lua standard library](https://defold-typescript.github.io/toolchain/api/base) — the pure-Lua / LuaJIT reference category (`base`, `bit`, …). Types are owned by the `lua-types` dependency the `lua-stdlib-globals` goal adopted; `@defold-typescript/types` does not re-emit them as generated namespaces.
- **For AI agents** — machine-readable docs per [llmstxt.org](https://llmstxt.org/):
    * [`llms.txt`](https://defold-typescript.github.io/toolchain/llms.txt) is the map (start here)
    * [`llms-full.txt`](https://defold-typescript.github.io/toolchain/llms-full.txt) is the full corpus (grep it, never read it whole). The same pair ships into a consumer's `node_modules/@defold-typescript/docs/` on install.
    * [`init-agents`](https://defold-typescript.github.io/toolchain/init-agents) wires them up — it writes the managed `AGENTS.md` / `CLAUDE.md` block that points your agent at both files and at the runbooks, so a fresh session orients from the project's own documentation instead of from training-data recall.

## Credits

Language and platform logos come from [Devicon](https://github.com/devicons/devicon), MIT License, Copyright (c) 2015 konpa ([license](https://github.com/devicons/devicon/blob/master/LICENSE)). Other interface icons come from [Phosphor Icons](https://github.com/phosphor-icons/core), MIT License, Copyright (c) 2023 Phosphor Icons ([license](https://github.com/phosphor-icons/core/blob/main/LICENSE)). Logos are trademarks of their respective owners and indicate compatibility only.

[^src-root]: `src/` is this guide's shorthand and the scaffold's default, not a fixed location. Your source roots are the `include` globs in `tsconfig.json` — `["src/**/*.ts"]` out of the box, and any list of folders you set; `build` and `watch` compile exactly what those globs match, and ignore `exclude`.
