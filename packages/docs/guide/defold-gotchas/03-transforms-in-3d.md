---
toc-title: Transforms in 3D
---
# Transforms in 3D

A child takes on its parent's rotation and scale as well as its position.

### A parent's rotation and scale move its child, not only its position

The parent's scale and rotation apply to the child's local position before the parent's position is added. Here the child lands at (1, 0, 0), not at (4, 1.5, 0).

> [!WARNING] It might seem that a child's world position is its parent's position plus its own local position, but in Defold the parent's rotation and scale apply first.

<!-- proof: transforms-in-3d/world-matrix -->

`parent` sits at (3, 1, 0), turned 180 degrees about z and scaled 2. It holds `child` at a local (1, 0.5, 0).

```ts title="reader.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    print(`parent position ${go.get_position("parent")}`);
    print(`parent rotation ${go.get_rotation("parent")}`);
    print(`parent scale ${go.get_scale("parent")}`);
    print(`child position ${go.get_position("child")}`);
    print(`child world position ${go.get_world_position("child")}`);
  },
});
```

```lua original
function init(self)
	print("parent position " .. tostring(go.get_position("parent")))
	print("parent rotation " .. tostring(go.get_rotation("parent")))
	print("parent scale " .. tostring(go.get_scale("parent")))
	print("child position " .. tostring(go.get_position("child")))
	print("child world position " .. tostring(go.get_world_position("child")))
end
```

```text output
DEBUG:SCRIPT: parent position vmath.vector3(3, 1, 0)
DEBUG:SCRIPT: parent rotation vmath.quat(0, 0, 1, 0)
DEBUG:SCRIPT: parent scale vmath.vector3(2, 2, 2)
DEBUG:SCRIPT: child position vmath.vector3(1, 0.5, 0)
DEBUG:SCRIPT: child world position vmath.vector3(1, 0, 0)
```

**A child's world transform is its parent's world transform applied to its own.** The local (1, 0.5, 0) is scaled to (2, 1, 0), turned to (-2, -1, 0), then moved by (3, 1, 0); [`gameobject.cpp`](https://github.com/defold/defold/blob/1.14.2/engine/gameobject/src/gameobject/gameobject.cpp#L3127-L3167) multiplies the two matrices.

### Scaling a parent moves its children apart

Each child's offset from the parent is scaled too. Under the parent at scale 2, the children sit 2.5 units from it instead of 1.25.

> [!WARNING] It might seem that scaling a parent makes its children bigger where they stand, but in Defold they also move apart.

<!-- proof: transforms-in-3d/spread shot=parent-scale.png -->

The cubes `small` at x -4 and `big` at x 2.5 each hold two cubes at a local x of -1.25 and 1.25. Only `big` is scaled, by 2.

```ts title="reader.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    for (const id of ["/small_left", "/small_right", "/big_left", "/big_right"]) {
      const local = go.get_position(id);
      const world = go.get_world_position(id);
      print(`${id}: local x ${local.x}, world x ${world.x}`);
    }
  },
});
```

```lua original
function init(self)
	for _, id in ipairs({ "/small_left", "/small_right", "/big_left", "/big_right" }) do
		local pos = go.get_position(id)
		local world = go.get_world_position(id)
		print(id .. ": local x " .. pos.x .. ", world x " .. world.x)
	end
end
```

```text output
DEBUG:SCRIPT: /small_left: local x -1.25, world x -5.25
DEBUG:SCRIPT: /small_right: local x 1.25, world x -2.75
DEBUG:SCRIPT: /big_left: local x -1.25, world x 0
DEBUG:SCRIPT: /big_right: local x 1.25, world x 5
```

![Figure 1. The two groups as the engine drew them: parent scale 1 on the left, parent scale 2 on the right.](../img/defold-gotchas/parent-scale.png)

**Parent scale multiplies a child's local position as well as its size.** To grow a child where it stands, scale the child.

### A non-uniform parent scale shears a rotated child, and `go.get_world_scale` cannot show it

Under a parent scaled (2, 1, 1), a child turned 45 degrees about z is drawn sheared: its square faces become rhombuses. `go.get_world_scale` reports 1.581 on x and y, which describes neither the stretch nor the shear.

> [!WARNING] It might seem that under a parent scaled (2, 1, 1) a rotated child keeps its shape and reports a world scale of (2, 1, 1), but in Defold it shears and reports neither.

<!-- proof: transforms-in-3d/shear shot=non-uniform-scale.png -->

The cube `even` at x -3 is unscaled, and the cube `wide` at x 3 is scaled (2, 1, 1). Each holds a cube 1.5 above it, turned 45 degrees about z, with no scale of its own.

```ts title="reader.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    for (const id of ["even", "even_child", "wide", "wide_child"]) {
      const scale = go.get_world_scale(id);
      print(string.format("%s: world scale %.3f, %.3f, %.3f", id, scale.x, scale.y, scale.z));
    }
  },
});
```

```lua original
function init(self)
	for _, id in ipairs({ "even", "even_child", "wide", "wide_child" }) do
		local scale = go.get_world_scale(id)
		print(string.format("%s: world scale %.3f, %.3f, %.3f", id, scale.x, scale.y, scale.z))
	end
end
```

```text output
DEBUG:SCRIPT: even: world scale 1.000, 1.000, 1.000
DEBUG:SCRIPT: even_child: world scale 1.000, 1.000, 1.000
DEBUG:SCRIPT: wide: world scale 2.000, 1.000, 1.000
DEBUG:SCRIPT: wide_child: world scale 1.581, 1.581, 1.000
```

![Figure 2. The rotated child under the unscaled parent (left) and under the parent scaled (2, 1, 1) (right).](../img/defold-gotchas/non-uniform-scale.png)

**Keep a parent's scale uniform when its children rotate.** `go.get_world_scale` returns the length of each axis of the world matrix ([`gameobject.cpp`](https://github.com/defold/defold/blob/1.14.2/engine/gameobject/src/gameobject/gameobject.cpp#L3914-L3917)), and no scale rebuilds a sheared shape.

### `go.set_parent` keeps the local position unless told to keep the world one

By default `go.set_parent` keeps the local position, so `plain` jumps from (2, 0, 0) to (4, 2, 0). With `true` as the third argument, `kept` stays at (-2, 0, 0) and gets a new local position instead.

> [!WARNING] It might seem that giving an object a new parent leaves it where it stands, but in Defold it does so only with `true` as the third argument.

<!-- proof: transforms-in-3d/keep-world-transform -->

`parent` sits at (0, 2, 0) with scale 2. `plain` and `kept` start with no parent.

```ts title="reader.ts"
import { defineScript } from "@defold-typescript/types";

function show(when: string): void {
  for (const id of ["plain", "kept"]) {
    print(`${id} ${when}: position ${go.get_position(id)}, world position ${go.get_world_position(id)}`);
  }
}

export default defineScript({
  init() {
    show("before");
    go.set_parent("plain", "parent");
    go.set_parent("kept", "parent", true);
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame === 1) show("after");
  },
});
```

```lua original
local function show(when)
	for _, id in ipairs({ "plain", "kept" }) do
		print(id .. " " .. when .. ": position " .. tostring(go.get_position(id)) .. ", world position " .. tostring(go.get_world_position(id)))
	end
end

function init(self)
	show("before")
	go.set_parent("plain", "parent")
	go.set_parent("kept", "parent", true)
	self.frame = 0
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame == 1 then
		show("after")
	end
end
```

```text output
DEBUG:SCRIPT: plain before: position vmath.vector3(2, 0, 0), world position vmath.vector3(2, 0, 0)
DEBUG:SCRIPT: kept before: position vmath.vector3(-2, 0, 0), world position vmath.vector3(-2, 0, 0)
DEBUG:SCRIPT: plain after: position vmath.vector3(2, 0, 0), world position vmath.vector3(4, 2, 0)
DEBUG:SCRIPT: kept after: position vmath.vector3(-1, -1, 0), world position vmath.vector3(-2, 0, 0)
```

**Pass `true` as `go.set_parent`'s third argument to keep an object where it stands.** Either way the new parent applies after the call returns, as [What goes where](./02-what-goes-where.md#a-spawn-has-no-parent-and-goset_parent-applies-after-it-returns) shows.

### A world position read in the same frame misses a move until `go.update_world_transform`

Right after `go.set_position` moves a parent, `go.get_world_position` on its child still returns (1, 0, 0), the position before the move. `go.update_world_transform` on the child brings it up to date at once.

> [!WARNING] It might seem that the child's world position follows its parent's move at once, but in Defold it reads the old position until `go.update_world_transform` runs.

<!-- proof: transforms-in-3d/same-frame -->

`parent` sits at the origin and holds `child` at a local x of 1.

```ts title="reader.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame === 1) {
      go.set_position(vmath.vector3(5, 0, 0), "parent");
      print(`after go.set_position: ${go.get_world_position("child")}`);
      go.update_world_transform("child");
      print(`after go.update_world_transform: ${go.get_world_position("child")}`);
    }
    if (self.frame === 2) print(`next frame: ${go.get_world_position("child")}`);
  },
});
```

```lua original
function init(self)
	self.frame = 0
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame == 1 then
		go.set_position(vmath.vector3(5, 0, 0), "parent")
		print("after go.set_position: " .. tostring(go.get_world_position("child")))
		go.update_world_transform("child")
		print("after go.update_world_transform: " .. tostring(go.get_world_position("child")))
	end
	if self.frame == 2 then
		print("next frame: " .. tostring(go.get_world_position("child")))
	end
end
```

```text output
DEBUG:SCRIPT: after go.set_position: vmath.vector3(1, 0, 0)
DEBUG:SCRIPT: after go.update_world_transform: vmath.vector3(6, 0, 0)
DEBUG:SCRIPT: next frame: vmath.vector3(6, 0, 0)
```

**Call `go.update_world_transform` before a world read that must see a move made this frame.** Here one call on the child picked up its parent's move.
