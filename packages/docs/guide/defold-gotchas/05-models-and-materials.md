---
toc-title: Models and materials
---
# Models and materials

A model pairs a mesh with a material and sits at an offset inside its game object.

### `model.get_aabb` reads the builtin quads as flat squares, and `quad_2x2` is two units wide

Only `cube` and `sphere` span -0.5 to 0.5 on each axis. `model.get_aabb` reads `quad` as a square from -0.5 to 0.5 on x and z with no height on y, and `quad_2x2` as a square from -1 to 1.

> [!WARNING] It might seem that every builtin mesh is a unit from -0.5 to 0.5 on each axis, but in Defold the two quads are not.

<!-- proof: models-and-materials/builtin-meshes -->

Each of four objects holds a model on one builtin mesh, `/builtins/assets/gltf/<id>.gltf`, with the stage's cube material. The `reader` script reads each model's bounds at frame 3.

```ts title="reader.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame !== 3) return;
    for (const id of ["cube", "sphere", "quad", "quad_2x2"]) {
      const { min, max } = model.get_aabb(`${id}#model`);
      print(
        string.format(
          "%s: min %.2f, %.2f, %.2f, max %.2f, %.2f, %.2f",
          id,
          min.x,
          min.y,
          min.z,
          max.x,
          max.y,
          max.z,
        ),
      );
    }
  },
});
```

```lua original
function init(self)
	self.frame = 0
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame ~= 3 then
		return
	end
	for _, id in ipairs({ "cube", "sphere", "quad", "quad_2x2" }) do
		local aabb = model.get_aabb(id .. "#model")
		print(string.format(
			"%s: min %.2f, %.2f, %.2f, max %.2f, %.2f, %.2f",
			id, aabb.min.x, aabb.min.y, aabb.min.z, aabb.max.x, aabb.max.y, aabb.max.z
		))
	end
end
```

```text output
DEBUG:SCRIPT: cube: min -0.50, -0.50, -0.50, max 0.50, 0.50, 0.50
DEBUG:SCRIPT: sphere: min -0.50, -0.50, -0.50, max 0.50, 0.50, 0.50
DEBUG:SCRIPT: quad: min -0.50, 0.00, -0.50, max 0.50, 0.00, 0.50
DEBUG:SCRIPT: quad_2x2: min -1.00, 0.00, -1.00, max 1.00, 0.00, 1.00
```

**`model.get_aabb` returns a model's bounds in its own space: each mesh's bounds moved by its glTF node's translation.** It leaves out the node's rotation ([`comp_model.cpp`](https://github.com/defold/defold/blob/1.14.2/engine/gamesys/src/gamesys/components/comp_model.cpp#L3496-L3525)), and both quad files turn their node 90 degrees about x.

### The builtin meshes have no cylinder

Defold refuses to build a model on `/builtins/assets/gltf/cylinder.gltf`, since no such file exists.

> [!WARNING] It might seem that the builtins hold the usual primitives, a cylinder among them, but in Defold there is no builtin cylinder.

<!-- proof: models-and-materials/no-cylinder expect=build-error -->

```text output
the mesh '/builtins/assets/gltf/cylinder.gltf' can't be found
```

**Build on `cube`, `sphere`, `quad` or `quad_2x2`, the only meshes in the pinned tag's [builtin `gltf` folder](https://github.com/defold/defold/tree/1.14.2/engine/engine/content/builtins/assets/gltf), or bring a glTF file of your own.**

### A model's only material slot need not be named `default`

A model whose only entry is named `main` builds, reads back its material, and draws as a model with a `default` entry does. The engine logged no line about the name.

> [!WARNING] It might seem that a model's `materials` entry must be named `default`, or the model draws with no material, but in Defold an entry named `main` works as well.

<!-- proof: models-and-materials/material-name shot=material-name.png -->

The object `cube` at the origin holds the `reader` script and a model on the builtin cube whose only `materials` entry is named `main`, with the stage's cube material. A stage cube, whose entry is named `default`, stands at (2, 0, 0).

```ts title="reader.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame !== 3) return;
    print(`material: ${go.get("#model", "material")}`);
  },
});
```

```lua original
function init(self)
	self.frame = 0
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame ~= 3 then
		return
	end
	print("material: " .. tostring(go.get("#model", "material")))
end
```

```text output
DEBUG:SCRIPT: material: hash: [/shared/cube.materialc]
```

![Figure 1. The model whose only material slot is named main (left) and a stage cube (right), drawn alike.](../img/defold-gotchas/material-name.png)

**A model with one material draws with it whatever its slot is named.** This proof covers a glTF file that names no material, as each builtin mesh's file does.

### The model material's `light` constant is a point in the world, not a direction

The `light` constant is a position. With `light` at (0, 0.2, 0), between two cubes, only their inner faces are lit, and their tops and fronts stay dark.

> [!WARNING] It might seem that `light` is the direction light comes from, so `light` at (0, 0.2, 0) lights every model from above, but in Defold it is the point the light shines from.

<!-- proof: models-and-materials/light-position shot=light-position.png -->

Cubes `left` at (-1.5, 0, 0) and `right` at (1.5, 0, 0) use `point-light.material`, a copy of the stage's cube material with `light` at (0, 0.2, 0). The `reader` script reads `light` back from `left`.

```ts title="reader.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame !== 3) return;
    const light = go.get("left#model", "light");
    if (!types.is_vector4(light)) return;
    print(string.format("left light: %.2f, %.2f, %.2f, %.2f", light.x, light.y, light.z, light.w));
  },
});
```

```lua original
function init(self)
	self.frame = 0
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame ~= 3 then
		return
	end
	local light = go.get("left#model", "light")
	print(string.format("left light: %.2f, %.2f, %.2f, %.2f", light.x, light.y, light.z, light.w))
end
```

```text output
DEBUG:SCRIPT: left light: 0.00, 0.20, 0.00, 1.00
```

![Figure 2. Two cubes with light at (0, 0.2, 0) between them: only their inner faces are lit.](../img/defold-gotchas/light-position.png)

**Put `light` where the light is, in world coordinates.** The builtin `model.vp` moves it through the view matrix as a point ([`model.vp`](https://github.com/defold/defold/blob/1.14.2/engine/engine/content/builtins/materials/model.vp#L30)), and `model.fp` lights each fragment by the direction to it ([`model.fp`](https://github.com/defold/defold/blob/1.14.2/engine/engine/content/builtins/materials/model.fp#L25-L26)).

### Tint alpha darkens a model and never makes it see-through

The cube tinted (1, 1, 1, 0.3) is drawn darker than the opaque one, and none of the red panel behind it shows through.

> [!WARNING] It might seem that a tint with alpha 0.3 fades a model, so what stands behind it shows through, but in Defold it only darkens the model.

<!-- proof: models-and-materials/tint-alpha shot=tint-alpha.png -->

A stage cube scaled to a panel, (8, 3, 0.2) at (0, 0.5, -3), stands behind cubes `opaque` at (-1.2, 0, 0) and `faded` at (1.2, 0, 0). The `painter` script tints the panel red and `faded` (1, 1, 1, 0.3) in `init`.

```ts title="painter.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    go.set("panel#model", "tint", vmath.vector4(1, 0.2, 0.2, 1));
    go.set("faded#model", "tint", vmath.vector4(1, 1, 1, 0.3));
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame !== 3) return;
    const tint = go.get("faded#model", "tint");
    if (!types.is_vector4(tint)) return;
    print(string.format("faded tint: %.2f, %.2f, %.2f, %.2f", tint.x, tint.y, tint.z, tint.w));
  },
});
```

```lua original
function init(self)
	go.set("panel#model", "tint", vmath.vector4(1, 0.2, 0.2, 1))
	go.set("faded#model", "tint", vmath.vector4(1, 1, 1, 0.3))
	self.frame = 0
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame ~= 3 then
		return
	end
	local tint = go.get("faded#model", "tint")
	print(string.format("faded tint: %.2f, %.2f, %.2f, %.2f", tint.x, tint.y, tint.z, tint.w))
end
```

```text output
DEBUG:SCRIPT: faded tint: 1.00, 1.00, 1.00, 0.30
```

![Figure 3. The opaque cube (left) and the cube with tint alpha 0.3 (right) in front of a red panel: the right one is darker, and no red shows through it.](../img/defold-gotchas/tint-alpha.png)

**On the builtin model material, tint alpha only scales the color toward black.** Its `model.fp` multiplies the color by the tint's alpha and writes alpha 1 ([`model.fp`](https://github.com/defold/defold/blob/1.14.2/engine/engine/content/builtins/materials/model.fp#L20-L29)).

### `go.animate` drives a model's `tint` constant

`go.animate` animates `tint` like `position`. `tint.y` read lower each frame on its way from 1 to 0, and the completion callback read (1, 0, 0, 1).

> [!WARNING] It might seem that `tint` is a material constant, not a game object property, so `go.animate` cannot move it, but in Defold it can.

<!-- proof: models-and-materials/tint-animate frames=120 -->

`cube` is a stage cube, and the `animator` script animates its `tint` to (1, 0, 0, 1) over 0.5 seconds. From frame 3 its `late_update` reads `tint.y`, since the animation steps before `late_update` ([Cameras](./04-cameras.md#property-animations-step-between-update-and-late_update)).

```ts title="animator.ts"
import { defineScript } from "@defold-typescript/types";

function readTint(): Vector4 {
  const tint = go.get("cube#model", "tint");
  if (!types.is_vector4(tint)) throw new Error("the tint is not a vector4");
  return tint;
}

export default defineScript({
  init() {
    go.animate(
      "cube#model",
      "tint",
      go.PLAYBACK_ONCE_FORWARD,
      vmath.vector4(1, 0, 0, 1),
      go.EASING_LINEAR,
      0.5,
      0,
      () => {
        const tint = readTint();
        print(string.format("done: tint %.2f, %.2f, %.2f, %.2f", tint.x, tint.y, tint.z, tint.w));
      },
    );
    return { frame: 0, lastY: 0 };
  },
  update(self) {
    self.frame += 1;
  },
  late_update(self) {
    if (self.frame < 3) return;
    const y = readTint().y;
    if (self.frame > 3 && self.frame <= 6) {
      print(`frame ${self.frame}: tint.y fell since frame ${self.frame - 1} and is above 0: ${y < self.lastY && y > 0}`);
    }
    self.lastY = y;
  },
});
```

```lua original
function init(self)
	go.animate("cube#model", "tint", go.PLAYBACK_ONCE_FORWARD, vmath.vector4(1, 0, 0, 1), go.EASING_LINEAR, 0.5, 0, function()
		local tint = go.get("cube#model", "tint")
		print(string.format("done: tint %.2f, %.2f, %.2f, %.2f", tint.x, tint.y, tint.z, tint.w))
	end)
	self.frame = 0
	self.last_y = 0
end

function update(self, dt)
	self.frame = self.frame + 1
end

function late_update(self, dt)
	if self.frame < 3 then
		return
	end
	local y = go.get("cube#model", "tint").y
	if self.frame > 3 and self.frame <= 6 then
		print("frame " .. self.frame .. ": tint.y fell since frame " .. (self.frame - 1) .. " and is above 0: " .. tostring(y < self.last_y and y > 0))
	end
	self.last_y = y
end
```

```text output
DEBUG:SCRIPT: frame 4: tint.y fell since frame 3 and is above 0: true
DEBUG:SCRIPT: frame 5: tint.y fell since frame 4 and is above 0: true
DEBUG:SCRIPT: frame 6: tint.y fell since frame 5 and is above 0: true
DEBUG:SCRIPT: done: tint 1.00, 0.00, 0.00, 1.00
```

**Animate a model's `tint` with `go.animate` on the model's URL, as any other property.** `go.get` returns it as the wide property value, so the TypeScript pane narrows it with `types.is_vector4`.

### A material lit only by `ambient_light()` and `diffuse_lambert` draws black in a scene with no light resource

A custom material that calls `ambient_light()` and `diffuse_lambert` builds and draws, but the cube is black. The scene holds no light resource, and the same `light` constant lights the stage cube beside it.

> [!WARNING] It might seem that a custom material that calls `ambient_light()` and `diffuse_lambert` from `lighting.glsl` is lit like the builtin one, by its `light` constant, but in Defold it draws black in a scene with no light resource.

<!-- proof: models-and-materials/lighting-include shot=lighting-include.png -->

The stage cube `reference` stands at (-1.2, 0, 0), and `lit` at (1.2, 0, 0) uses `lit.material`, the stage's cube material with the fragment program `lit.fp`. `lit.fp` is the builtin `model.fp` with `#include "/builtins/materials/lighting.glsl"`, an input `in highp mat4 var_view;`, and the color `color.rgb * clamp(ambient_light() + diffuse_lambert(var_normal, var_position.xyz, var_view), 0.0, 1.0)`.

```ts title="reader.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame !== 3) return;
    print(`lit material: ${go.get("lit#model", "material")}`);
  },
});
```

```lua original
function init(self)
	self.frame = 0
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame ~= 3 then
		return
	end
	print("lit material: " .. tostring(go.get("lit#model", "material")))
end
```

```text output
DEBUG:SCRIPT: lit material: hash: [/proofs/models-and-materials/lighting-include/lit.materialc]
```

![Figure 4. A stage cube (left) and the cube drawn with lit.material (right), black with no light resource in the scene.](../img/defold-gotchas/lighting-include.png)

**`ambient_light()` and `diffuse_lambert` take no light from the `light` constant.** They read only the `LightBuffer` uniform ([`lighting.glsl`](https://github.com/defold/defold/blob/1.14.2/engine/engine/content/builtins/materials/lighting.glsl#L34-L39)), which held no light here, and `lit.fp` lights the color by them alone and never reads `var_light`, the point [`model.vp`](https://github.com/defold/defold/blob/1.14.2/engine/engine/content/builtins/materials/model.vp#L30) builds from `light`.

### A model's position and rotation in its game object turn with the object

A model's position and rotation in its game object are an offset under the object's transform. A model placed at (2, 0, 0) and turned 45 degrees, in an object turned 60 degrees about z, is drawn at (1, 1.73, 0) turned 105 degrees, while `model.get_aabb` reads it as the plain unit cube.

> [!WARNING] It might seem that a model component's position and rotation in its game object apply in world space, or not at all at runtime, but in Defold they turn with the object.

<!-- proof: models-and-materials/component-offset shot=component-offset.png -->

`reference` is a stage cube at the origin. `holder`, also at the origin and turned 60 degrees about z, holds a model whose component position is (2, 0, 0) and whose component rotation is 45 degrees about z.

```ts title="reader.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame !== 3) return;
    const { min, max } = model.get_aabb("holder#model");
    print(
      string.format(
        "holder aabb: min %.2f, %.2f, %.2f, max %.2f, %.2f, %.2f",
        min.x,
        min.y,
        min.z,
        max.x,
        max.y,
        max.z,
      ),
    );
  },
});
```

```lua original
function init(self)
	self.frame = 0
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame ~= 3 then
		return
	end
	local aabb = model.get_aabb("holder#model")
	print(string.format(
		"holder aabb: min %.2f, %.2f, %.2f, max %.2f, %.2f, %.2f",
		aabb.min.x, aabb.min.y, aabb.min.z, aabb.max.x, aabb.max.y, aabb.max.z
	))
end
```

```text output
DEBUG:SCRIPT: holder aabb: min -0.50, -0.50, -0.50, max 0.50, 0.50, 0.50
```

![Figure 5. The stage cube at the origin and, up and to the right, the holder's model: placed at (2, 0, 0) and turned 45 degrees in an object turned 60 degrees, it is drawn at (1, 1.73, 0) turned 105 degrees, a square 15 degrees off the stage cube's edges; the component's 45-degree turn alone would stand it on a corner.](../img/defold-gotchas/component-offset.png)

**A component's position and rotation are local to its game object, so the object's transform moves and turns them.** `model.get_aabb` leaves both out.

### Setting `euler` turns about x, then z, then y, and can leave the rotation non-unit

The rotation `euler` sets is the product `y * z * x` of the three axis turns, which turns about x first, then z, then y. For (30, 40, 50) that rotation is 0.9996 long, so it matches only once normalized.

> [!WARNING] It might seem that `euler` (30, 40, 50) turns the object about x, y and z in that order, and that `go.get_rotation()` then returns a unit quaternion, but in Defold the order is x, z, y and the result is not unit length.

<!-- proof: models-and-materials/euler-order -->

The `turned` script sets its object's `euler` to (30, 40, 50) at frame 3, then compares `go.get_rotation()`, normalized, with the six products of the axis turns. Two quaternions are one rotation when the absolute value of their dot product exceeds `1 - 1e-6`, since `q` and `-q` turn alike.

```ts title="turned.ts"
import { defineScript } from "@defold-typescript/types";

type Axis = "x" | "y" | "z";

const ORDERS: [Axis, Axis, Axis][] = [
  ["x", "y", "z"],
  ["x", "z", "y"],
  ["y", "x", "z"],
  ["y", "z", "x"],
  ["z", "x", "y"],
  ["z", "y", "x"],
];

function sameRotation(a: Quaternion, b: Quaternion): boolean {
  return math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w) > 1 - 1e-6;
}

export default defineScript({
  init() {
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame !== 3) return;
    go.set(".", "euler", vmath.vector3(30, 40, 50));
    const rotation = go.get_rotation();
    print(string.format("its length is %.4f", vmath.length(rotation)));
    const unit = vmath.normalize(rotation);
    const turns: Record<Axis, Quaternion> = {
      x: vmath.quat_rotation_x(math.rad(30)),
      y: vmath.quat_rotation_y(math.rad(40)),
      z: vmath.quat_rotation_z(math.rad(50)),
    };
    for (const [a, b, c] of ORDERS) {
      if (sameRotation(unit, turns[a].mul(turns[b]).mul(turns[c]))) {
        print(`the rotation is ${a} * ${b} * ${c}`);
      }
    }
    const euler = go.get(".", "euler");
    print(string.format("euler reads %.1f, %.1f, %.1f", euler.x, euler.y, euler.z));
  },
});
```

```lua original
local ORDERS = {
	{ "x", "y", "z" },
	{ "x", "z", "y" },
	{ "y", "x", "z" },
	{ "y", "z", "x" },
	{ "z", "x", "y" },
	{ "z", "y", "x" },
}

local function same_rotation(a, b)
	return math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w) > 1 - 1e-6
end

function init(self)
	self.frame = 0
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame ~= 3 then
		return
	end
	go.set(".", "euler", vmath.vector3(30, 40, 50))
	local rotation = go.get_rotation()
	print(string.format("its length is %.4f", vmath.length(rotation)))
	local unit = vmath.normalize(rotation)
	local turns = {
		x = vmath.quat_rotation_x(math.rad(30)),
		y = vmath.quat_rotation_y(math.rad(40)),
		z = vmath.quat_rotation_z(math.rad(50)),
	}
	for _, order in ipairs(ORDERS) do
		local a, b, c = order[1], order[2], order[3]
		if same_rotation(unit, turns[a] * turns[b] * turns[c]) then
			print("the rotation is " .. a .. " * " .. b .. " * " .. c)
		end
	end
	local euler = go.get(".", "euler")
	print(string.format("euler reads %.1f, %.1f, %.1f", euler.x, euler.y, euler.z))
end
```

```text output
DEBUG:SCRIPT: its length is 0.9996
DEBUG:SCRIPT: the rotation is y * z * x
DEBUG:SCRIPT: euler reads 30.0, 40.0, 50.0
```

**Read `euler` as the turn `y * z * x`, and normalize a rotation it sets before comparing it.** `EulerToQuat` builds that sequence from table-based sines and cosines and never normalizes it ([`vmath.h`](https://github.com/defold/defold/blob/1.14.2/engine/dlib/src/dmsdk/dlib/vmath.h#L196-L238)).
