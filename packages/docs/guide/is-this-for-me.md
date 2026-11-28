---
toc-title: Is this for me?
---
# Is this for me?

**"If a coding agent writes my scripts, why add TypeScript?"** For what happens *after* the edit. You can ask the agent to run `build`, fix what it reports, and run it again. A change in one script can surface a type error in another script the agent never opened, before you start the game.

Lua already has checks. Defold's build catches syntax and resource errors. The Lua language server (LuaLS) infers types and reads your annotations, and tests cover the behavior you exercise.

The defold-typescript build adds a type check of your TypeScript game sources, with types for Defold's message payloads and engine return values. It emits the Lua Defold already runs. There's no engine fork, and your other scripts can stay in Lua.

## What would you catch before pressing Play?

Each example shows one mistake: a stale message field, an unchecked spawn, an argument you need to omit, or a renamed component. Where both languages are shown, **TypeScript** comes first and **Lua** second, as tabs on the docs site.

In the TypeScript snippets, `@ts-expect-error` suppresses a deliberate type error. Remove the comment to see what `build` rejects.

### A renamed message field

You ask your agent to rename `count` to `amount`. It updates the sender but misses the handler in another script. What does `message.count` read now? In Lua it's `nil`, and that read alone reports nothing. In TypeScript, the agent edits the message's [shared declaration](./messages.md#declaring-your-own-messages) too, and the build points to the stale read in `logic.ts`:

```ts
// messages.d.ts, after the agent's edit
declare global {
  interface CustomMessages {
    spawn_wave: { amount: number }; // was { count: number }
  }
}
export {};

// spawner.ts, after the agent's edit
msg.post("/logic#logic", "spawn_wave", { amount: 3 });

// logic.ts, which the agent did not open
export default defineScript({
  on_message: onMessage({
    spawn_wave(self, message) {
      // @ts-expect-error rejected: Property 'count' does not exist on type '{ amount: number; }'
      const count = message.count;
    },
  }),
});
```

```lua original
-- spawner.script, after the agent's edit
msg.post("/logic#logic", "spawn_wave", { amount = 3 })

-- logic.script, which the agent did not open
function on_message(self, message_id, message)
  if message_id == hash("spawn_wave") then
    local count = message.count -- nil, and nothing reports it
  end
end
```

The agent can fix `logic.ts` by reading `message.amount` without reproducing the wave in-game. The same declaration catches a sender that still passes `{ count: 3 }`. That works because the sender uses the literal id `"spawn_wave"` and the receiver uses a typed handler such as `onMessage`. Passing a `Hash` for the message id skips the send-side payload check.

### A spawn that fails

Say you spawn an enemy from a game-object script and tell it to start. If the spawn returns `nil`, where does `start` go? The engine may log why the spawn failed, but `msg.post` doesn't raise an error for the `nil` receiver. It delivers `start` to the spawner itself. TypeScript sees a `Hash | undefined` and flags the unchecked `id` even if every spawn in your last playtest worked:

```ts
function spawnEnemy(position: Vector3): void {
  const id = factory.create("#enemy_factory", position);
  // @ts-expect-error rejected: `id` is undefined when the spawn fails
  msg.post(id, "start");
}
```

```lua original
local id = factory.create("#enemy_factory", position)
msg.post(id, "start")
```

**TypeScript fix:** Send `start` only after you have an id.

```ts
function spawnEnemy(position: Vector3): void {
  const id = factory.create("#enemy_factory", position);
  if (id !== undefined) {
    msg.post(id, "start");
  }
}
```

### An argument that must be left out

You want to reuse a fade with or without a delay. In Lua, `gui.animate` accepts an omitted `delay` but raises when you pass `nil`. The TypeScript declaration allows a number or no sixth argument, so the build rejects a value that might be `undefined`:

```ts
function fadeIn(delay: number | undefined): void {
  const node = gui.get_node("box");
  const white = vmath.vector4(1, 1, 1, 1);
  // @ts-expect-error rejected: passing `nil` as `delay` raises in the engine
  gui.animate(node, gui.PROP_COLOR, white, gui.EASING_LINEAR, 0.5, delay);
}
```

```lua original
gui.animate(node, gui.PROP_COLOR, white, gui.EASING_LINEAR, 0.5, delay)
```

**TypeScript fix:** Leave out the sixth argument when there is no delay.

```ts
function fadeIn(delay: number | undefined): void {
  const node = gui.get_node("box");
  const white = vmath.vector4(1, 1, 1, 1);
  if (delay === undefined) {
    gui.animate(node, gui.PROP_COLOR, white, gui.EASING_LINEAR, 0.5);
  } else {
    gui.animate(node, gui.PROP_COLOR, white, gui.EASING_LINEAR, 0.5, delay);
  }
}
```

That distinction comes from Defold's engine code, not from TypeScript itself. See [TypeScript gotchas](./typescript-gotchas.md) for other surprises in Defold and Lua.

### A component renamed in the editor

This time you didn't change a script. You renamed a component on `/hero` in the Defold editor. Do you have to run the game to find the stale `"/hero#sprite"`? With [`watch`](./watch.md) running, a scene save can trigger a warning for that literal in a supported call such as `msg.post`:

```text
defold-typescript watch: warning: src/level.ts: the game object "/hero" declares no component with the id "sprite" (it declares "body", "collisionobject"), so this address cannot resolve at runtime
```

The check reads your `.go` and `.collection` files. When it can tell which object the address names, it checks that object's components; otherwise it looks for the id anywhere in the project. If the scene data is incomplete, it says the check didn't run. A quiet terminal doesn't prove that every address will resolve.

## What can you hand back to the agent?

- **A build result it can read.** `build --json` gives the agent one JSON object. A transpile failure includes an `errors` list with messages and source locations where available; a setup failure may have only an `error` message. The [agent runbooks](./agent-runbooks.md#fix-the-lua-output) show the loop.
- **The Defold API you're targeting.** [Pin your Defold version](./pinning-defold-target.md). Once the target's declarations are loaded, the build can reject a call copied from a newer Defold example if the function isn't in your version.
- **Docs that match your toolchain version.** [`init-agents`](./init-agents.md) writes an `AGENTS.md` that points your agent to the installed docs, so it doesn't have to guess which instructions apply.
- **Runtime feedback without copying the console.** With the project open in the Defold editor, [`watch`](./watch.md) streams game errors to the terminal and maps them back to `.ts` where it can. For a one-off check after building, [`reload`](./reload.md) requests a reload and reports the errors it observes during a short console window. It can't report errors from code you haven't exercised yet.

## Try it on one script

If LuaLS and your tests already give you the feedback you need, keep using Lua. TypeScript adds a build step and [has its own runtime gotchas](./typescript-gotchas.md). It's worth trying when you keep finding mistakes late, especially when an edit crosses scripts or scenes.

1. [Add TypeScript to your existing project](./getting-started.md#add-typescript-to-an-existing-project), or [start with a fresh scaffold](./getting-started.md#scaffold-a-project).
2. Convert one game-object script. After building, [point the game object's script component at the generated `.ts.script`](./defold-editor.md#attach-a-script-to-a-game-object). Leave the rest of the project alone.
3. Try a deliberate mistake: add `go.set_position("not a vector")` inside the script's `init` callback. Ask your agent to run `bunx @defold-typescript/cli build --json`, find the offending line, and remove it. No game run is needed for that check.

Then play the game. The build can tell you that a value isn't a `Vector3`; it can't tell you whether the movement feels right.
