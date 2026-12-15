---
toc-title: Worlds and lifecycle
---
# Worlds and lifecycle

A collection proxy loads a scene into a world of its own. Its lifecycle runs inside the loading world's frames, and only some calls cross between the two worlds.

### Loaded from `update` and enabled on `proxy_loaded`, a scene runs `init` at once and its first `update` a frame later

`level`'s `init` ran while `enable` was handled, before `main`'s `late_update` of the same frame, and `start_level` arrived right after it with no `update` run yet. `level`'s first `update` came a frame later, ahead of `main`'s.

> [!WARNING] It might seem that `enable` starts the scene on the next frame, so a message posted to it right after `enable` can arrive before its `init`, but in Defold `init` runs while `enable` is handled.

<!-- proof: worlds-and-lifecycle/enable-order frames=60 -->

`main` holds a collection proxy to `level.collection`, named `level`, whose one object `actor` runs the `actor` script. The `loader` script loads it on frame 3, and on `proxy_loaded` posts `enable` and then `start_level` to `level:/actor#actor`.

```ts title="loader.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    return { frame: 0, enabledAt: -1 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame === 3) msg.post("#proxy", "load");
    const after = self.frame - self.enabledAt;
    if (self.enabledAt >= 0 && after <= 2) print(`main: update, ${after} frame(s) after enable`);
  },
  late_update(self) {
    const after = self.frame - self.enabledAt;
    if (self.enabledAt >= 0 && after <= 2) print(`main: late_update, ${after} frame(s) after enable`);
  },
  on_message(self, message_id) {
    if (message_id === hash("proxy_loaded")) {
      msg.post("#proxy", "enable");
      msg.post("level:/actor#actor", "start_level");
      print("main: posted enable and start_level");
      self.enabledAt = self.frame;
    }
  },
});
```

```lua original
function init(self)
	self.frame = 0
	self.enabled_at = -1
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame == 3 then
		msg.post("#proxy", "load")
	end
	local after = self.frame - self.enabled_at
	if self.enabled_at >= 0 and after <= 2 then
		print("main: update, " .. after .. " frame(s) after enable")
	end
end

function late_update(self, dt)
	local after = self.frame - self.enabled_at
	if self.enabled_at >= 0 and after <= 2 then
		print("main: late_update, " .. after .. " frame(s) after enable")
	end
end

function on_message(self, message_id, message, sender)
	if message_id == hash("proxy_loaded") then
		msg.post("#proxy", "enable")
		msg.post("level:/actor#actor", "start_level")
		print("main: posted enable and start_level")
		self.enabled_at = self.frame
	end
end
```

```ts title="actor.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    print("level: init");
    return { updates: 0 };
  },
  update(self) {
    self.updates += 1;
    if (self.updates <= 2) print(`level: update ${self.updates}`);
  },
  on_message(self, message_id) {
    if (message_id === hash("start_level")) {
      print(`level: start_level after ${self.updates} update(s)`);
    }
  },
});
```

```lua original
function init(self)
	print("level: init")
	self.updates = 0
end

function update(self, dt)
	self.updates = self.updates + 1
	if self.updates <= 2 then
		print("level: update " .. self.updates)
	end
end

function on_message(self, message_id, message, sender)
	if message_id == hash("start_level") then
		print("level: start_level after " .. self.updates .. " update(s)")
	end
end
```

```text output
DEBUG:SCRIPT: main: posted enable and start_level
DEBUG:SCRIPT: level: init
DEBUG:SCRIPT: level: start_level after 0 update(s)
DEBUG:SCRIPT: main: late_update, 0 frame(s) after enable
DEBUG:SCRIPT: level: update 1
DEBUG:SCRIPT: main: update, 1 frame(s) after enable
DEBUG:SCRIPT: main: late_update, 1 frame(s) after enable
DEBUG:SCRIPT: level: update 2
DEBUG:SCRIPT: main: update, 2 frame(s) after enable
DEBUG:SCRIPT: main: late_update, 2 frame(s) after enable
```

**Post a scene's first message right after `enable`: it arrives after every `init` and before the first `update`.** `main` handled `proxy_loaded` between its own `update` and `late_update`, and the `enable` it posted called `dmGameObject::Init` at once ([`comp_collection_proxy.cpp`](https://github.com/defold/defold/blob/1.14.2/engine/gamesys/src/gamesys/components/comp_collection_proxy.cpp#L707-L720)). The proxy updates the scene only from its own next update on ([`CompCollectionProxyUpdate`](https://github.com/defold/defold/blob/1.14.2/engine/gamesys/src/gamesys/components/comp_collection_proxy.cpp#L424-L460)), so the first `update` came a frame later. `Init` hands out the scene's queued messages as soon as its objects' `init` has run ([`gameobject.cpp`](https://github.com/defold/defold/blob/1.14.2/engine/gameobject/src/gameobject/gameobject.cpp#L2382-L2384)).

### `unload` alone still runs an enabled scene's `final`

Round 1 posted `unload` alone, and `level`'s `final` ran before `proxy_unloaded` arrived. Round 2 posted `disable`, `final` and `unload`, and `final` ran once, also before `proxy_unloaded` arrived.

> [!WARNING] It might seem that `unload` frees the scene without running `final`, so `disable` and `final` must be posted first for its cleanup to run, but in Defold `unload` alone runs an enabled scene's `final`.

<!-- proof: worlds-and-lifecycle/unload-final frames=120 -->

`main` loads and unloads `level` twice through one proxy, and `level`'s `actor` script prints only from `init` and `final`. Each round enables `level` on `proxy_loaded` and unloads it two frames later, round 1 with `unload` alone.

```ts title="loader.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    return { frame: 0, round: 0, unloadAt: -1 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame === 3) {
      self.round = 1;
      msg.post("#proxy", "load");
      print("main: round 1 loads");
    }
    if (self.frame === self.unloadAt) {
      if (self.round === 1) {
        msg.post("#proxy", "unload");
        print("main: round 1 posts unload alone");
      } else {
        msg.post("#proxy", "disable");
        msg.post("#proxy", "final");
        msg.post("#proxy", "unload");
        print("main: round 2 posts disable, final, unload");
      }
    }
  },
  on_message(self, message_id) {
    if (message_id === hash("proxy_loaded")) {
      msg.post("#proxy", "enable");
      self.unloadAt = self.frame + 2;
      print(`main: round ${self.round} loaded, posts enable`);
    } else if (message_id === hash("proxy_unloaded")) {
      print(`main: round ${self.round} unloaded`);
      if (self.round === 1) {
        self.round = 2;
        msg.post("#proxy", "load");
        print("main: round 2 loads");
      }
    }
  },
});
```

```lua original
function init(self)
	self.frame = 0
	self.round = 0
	self.unload_at = -1
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame == 3 then
		self.round = 1
		msg.post("#proxy", "load")
		print("main: round 1 loads")
	end
	if self.frame == self.unload_at then
		if self.round == 1 then
			msg.post("#proxy", "unload")
			print("main: round 1 posts unload alone")
		else
			msg.post("#proxy", "disable")
			msg.post("#proxy", "final")
			msg.post("#proxy", "unload")
			print("main: round 2 posts disable, final, unload")
		end
	end
end

function on_message(self, message_id, message, sender)
	if message_id == hash("proxy_loaded") then
		msg.post("#proxy", "enable")
		self.unload_at = self.frame + 2
		print("main: round " .. self.round .. " loaded, posts enable")
	elseif message_id == hash("proxy_unloaded") then
		print("main: round " .. self.round .. " unloaded")
		if self.round == 1 then
			self.round = 2
			msg.post("#proxy", "load")
			print("main: round 2 loads")
		end
	end
end
```

```ts title="actor.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    print("level: init");
  },
  final() {
    print("level: final");
  },
});
```

```lua original
function init(self)
	print("level: init")
end

function final(self)
	print("level: final")
end
```

```text output
DEBUG:SCRIPT: main: round 1 loads
DEBUG:SCRIPT: main: round 1 loaded, posts enable
DEBUG:SCRIPT: level: init
DEBUG:SCRIPT: main: round 1 posts unload alone
DEBUG:SCRIPT: level: final
DEBUG:SCRIPT: main: round 1 unloaded
DEBUG:SCRIPT: main: round 2 loads
DEBUG:SCRIPT: main: round 2 loaded, posts enable
DEBUG:SCRIPT: level: init
DEBUG:SCRIPT: main: round 2 posts disable, final, unload
DEBUG:SCRIPT: level: final
DEBUG:SCRIPT: main: round 2 unloaded
```

**Cleanup in `final` ran once in each round: `unload` ran it in round 1, and in round 2 the `final` message ran it first and `unload` did not run it again.** Deleting the collection on `unload` ([`DeleteCollection`](https://github.com/defold/defold/blob/1.14.2/engine/gameobject/src/gameobject/gameobject.cpp#L997-L1010)) runs `final` only on objects still marked initialized ([`FinalCollection`](https://github.com/defold/defold/blob/1.14.2/engine/gameobject/src/gameobject/gameobject.cpp#L2447-L2465)), and in round 2 the `final` message had cleared that mark as it ran `final` ([`FinalInstance`](https://github.com/defold/defold/blob/1.14.2/engine/gameobject/src/gameobject/gameobject.cpp#L2431-L2445)).

### `go.exists` sees into another world, while `go.set_position`, `go.get` and `go.delete` raise there

`go.exists("level:/target")` returned `false` before the load, `true` from `proxy_loaded` on, and `false` again after the unload, and never raised. On the same object `go.set_position`, `go.get` and `go.delete` raised, like `go.get_position` in [the cameras entry](./04-cameras.md#camera-reads-a-camera-in-another-collection-which-go-refuses), and so did `go.get_position` from `level` back into `main`, while `ping` arrived.

> [!WARNING] It might seem that, like every other `go.*` function, `go.exists` cannot look into another collection, but in Defold it can.

<!-- proof: worlds-and-lifecycle/world-reach frames=60 -->

`main` loads a `level` collection whose one object `target` runs the `target` script. The `loader` script checks `target` before the load, on `proxy_loaded`, two frames after `enable`, and on `proxy_unloaded`, and tries the other calls on it two frames after `enable`.

```ts title="loader.ts"
import { defineScript } from "@defold-typescript/types";

function attempt(call: string, f: () => unknown): void {
  const [ok, value] = pcall(f);
  print(`main: ${call} returned ${ok}, ${value}`);
}

export default defineScript({
  init() {
    return { frame: 0, enabledAt: -1, pingedAt: -1 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame === 3) {
      attempt('before load, go.exists("level:/target")', () => go.exists("level:/target"));
      msg.post("#proxy", "load");
    }
    if (self.enabledAt >= 0 && self.frame === self.enabledAt + 2) {
      attempt('two frames after enable, go.exists("level:/target")', () => go.exists("level:/target"));
      attempt('go.exists("level:/missing")', () => go.exists("level:/missing"));
      attempt('go.get_position("level:/target")', () => go.get_position("level:/target"));
      attempt('go.set_position(vmath.vector3(1, 0, 0), "level:/target")', () =>
        go.set_position(vmath.vector3(1, 0, 0), "level:/target"),
      );
      attempt('go.get("level:/target", "position")', () => go.get("level:/target", "position"));
      attempt('go.delete("level:/target")', () => go.delete("level:/target"));
      msg.post("level:/target#target", "ping");
      print("main: posted ping to level:/target#target");
      self.pingedAt = self.frame;
    }
    if (self.pingedAt >= 0 && self.frame === self.pingedAt + 2) {
      msg.post("#proxy", "disable");
      msg.post("#proxy", "final");
      msg.post("#proxy", "unload");
    }
  },
  on_message(self, message_id) {
    if (message_id === hash("proxy_loaded")) {
      attempt('on proxy_loaded, go.exists("level:/target")', () => go.exists("level:/target"));
      msg.post("#proxy", "enable");
      self.enabledAt = self.frame;
    } else if (message_id === hash("proxy_unloaded")) {
      attempt('on proxy_unloaded, go.exists("level:/target")', () => go.exists("level:/target"));
    }
  },
});
```

```lua original
local function attempt(call, f, ...)
	local ok, value = pcall(f, ...)
	print("main: " .. call .. " returned " .. tostring(ok) .. ", " .. tostring(value))
end

function init(self)
	self.frame = 0
	self.enabled_at = -1
	self.pinged_at = -1
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame == 3 then
		attempt('before load, go.exists("level:/target")', go.exists, "level:/target")
		msg.post("#proxy", "load")
	end
	if self.enabled_at >= 0 and self.frame == self.enabled_at + 2 then
		attempt('two frames after enable, go.exists("level:/target")', go.exists, "level:/target")
		attempt('go.exists("level:/missing")', go.exists, "level:/missing")
		attempt('go.get_position("level:/target")', go.get_position, "level:/target")
		attempt('go.set_position(vmath.vector3(1, 0, 0), "level:/target")', go.set_position, vmath.vector3(1, 0, 0), "level:/target")
		attempt('go.get("level:/target", "position")', go.get, "level:/target", "position")
		attempt('go.delete("level:/target")', go.delete, "level:/target")
		msg.post("level:/target#target", "ping")
		print("main: posted ping to level:/target#target")
		self.pinged_at = self.frame
	end
	if self.pinged_at >= 0 and self.frame == self.pinged_at + 2 then
		msg.post("#proxy", "disable")
		msg.post("#proxy", "final")
		msg.post("#proxy", "unload")
	end
end

function on_message(self, message_id, message, sender)
	if message_id == hash("proxy_loaded") then
		attempt('on proxy_loaded, go.exists("level:/target")', go.exists, "level:/target")
		msg.post("#proxy", "enable")
		self.enabled_at = self.frame
	elseif message_id == hash("proxy_unloaded") then
		attempt('on proxy_unloaded, go.exists("level:/target")', go.exists, "level:/target")
	end
end
```

```ts title="target.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  on_message(self, message_id, message, sender) {
    if (message_id === hash("ping")) {
      print(`level: ping from ${sender}`);
      const [ok, value] = pcall(() => go.get_position("main:/main"));
      print(`level: go.get_position("main:/main") returned ${ok}, ${value}`);
    }
  },
});
```

```lua original
function on_message(self, message_id, message, sender)
	if message_id == hash("ping") then
		print("level: ping from " .. tostring(sender))
		local ok, value = pcall(go.get_position, "main:/main")
		print("level: go.get_position(\"main:/main\") returned " .. tostring(ok) .. ", " .. tostring(value))
	end
end
```

```text output
DEBUG:SCRIPT: main: before load, go.exists("level:/target") returned true, false
DEBUG:SCRIPT: main: on proxy_loaded, go.exists("level:/target") returned true, true
DEBUG:SCRIPT: main: two frames after enable, go.exists("level:/target") returned true, true
DEBUG:SCRIPT: main: go.exists("level:/missing") returned true, false
DEBUG:SCRIPT: main: go.get_position("level:/target") returned false, function called can only access instances within the same collection.
DEBUG:SCRIPT: main: go.set_position(vmath.vector3(1, 0, 0), "level:/target") returned false, function called can only access instances within the same collection.
DEBUG:SCRIPT: main: go.get("level:/target", "position") returned false, go.get can only access instances within the same collection.
DEBUG:SCRIPT: main: go.delete("level:/target") returned false, function called can only access instances within the same collection.
DEBUG:SCRIPT: main: posted ping to level:/target#target
DEBUG:SCRIPT: level: ping from url: [main:/main#loader]
DEBUG:SCRIPT: level: go.get_position("main:/main") returned false, function called can only access instances within the same collection.
DEBUG:SCRIPT: main: on proxy_unloaded, go.exists("level:/target") returned true, false
```

**Check a proxied object with `go.exists`, and act on it with `msg.post`.** `Script_Exists` looks a URL up in the collection its socket names ([`gameobject_script.cpp`](https://github.com/defold/defold/blob/1.14.2/engine/gameobject/src/gameobject/gameobject_script.cpp#L2376-L2391)), and answers `false` for a socket no loaded collection holds.
