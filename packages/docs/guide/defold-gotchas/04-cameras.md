---
toc-title: Cameras
---
# Cameras

A camera builds its view in its collection's late update, measures zoom in window points, and is found by URL from any collection.

### Property animations step between `update` and `late_update`

A `go.animate` animation steps after `update` and before `late_update`, so `update` reads last frame's value. Here x never moved between a `late_update` and the next `update`, and always moved between `update` and `late_update`.

> [!WARNING] It might seem that a script's `update` reads the value a `go.animate` animation has reached this frame, but in Defold `update` reads last frame's value.

<!-- proof: cameras/animate-order -->

`target` is an empty object. The `watcher` script animates its x from 0 to 100 over 2 seconds and reads it in both callbacks.

```ts title="watcher.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    go.animate("target", "position.x", go.PLAYBACK_ONCE_FORWARD, 100, go.EASING_LINEAR, 2);
    return { frame: 0, updateX: 0, lateX: 0 };
  },
  update(self) {
    self.frame += 1;
    const x = go.get_position("target").x;
    if (self.frame >= 3 && self.frame <= 5) {
      print(`frame ${self.frame} update: x moved since late_update: ${x !== self.lateX}`);
    }
    self.updateX = x;
  },
  late_update(self) {
    const x = go.get_position("target").x;
    if (self.frame >= 3 && self.frame <= 5) {
      print(`frame ${self.frame} late_update: x moved since update: ${x !== self.updateX}`);
    }
    self.lateX = x;
  },
});
```

```lua original
function init(self)
	go.animate("target", "position.x", go.PLAYBACK_ONCE_FORWARD, 100, go.EASING_LINEAR, 2)
	self.frame = 0
	self.update_x = 0
	self.late_x = 0
end

function update(self, dt)
	self.frame = self.frame + 1
	local x = go.get_position("target").x
	if self.frame >= 3 and self.frame <= 5 then
		print("frame " .. self.frame .. " update: x moved since late_update: " .. tostring(x ~= self.late_x))
	end
	self.update_x = x
end

function late_update(self, dt)
	local x = go.get_position("target").x
	if self.frame >= 3 and self.frame <= 5 then
		print("frame " .. self.frame .. " late_update: x moved since update: " .. tostring(x ~= self.update_x))
	end
	self.late_x = x
end
```

```text output
DEBUG:SCRIPT: frame 3 update: x moved since late_update: false
DEBUG:SCRIPT: frame 3 late_update: x moved since update: true
DEBUG:SCRIPT: frame 4 update: x moved since late_update: false
DEBUG:SCRIPT: frame 4 late_update: x moved since update: true
DEBUG:SCRIPT: frame 5 update: x moved since late_update: false
DEBUG:SCRIPT: frame 5 late_update: x moved since update: true
```

**Read an animated value in `late_update` to get this frame's value.** Script components update at priority 200 and property animations at 250 ([`gamesys.cpp`](https://github.com/defold/defold/blob/1.14.2/engine/gamesys/src/gamesys/gamesys.cpp#L250-L252)), so every `update` runs first.

### A camera's view still holds last frame's position during its own collection's `update` and `late_update`

A camera's view is rebuilt once per frame, after `late_update`. On frame 3 the camera moved to x 3, yet `update` and `late_update` both read a view at x 2.

> [!WARNING] It might seem that once a script moves a camera object, `camera.get_view` returns the view from the new position, but in Defold the view keeps last frame's position through `late_update`.

<!-- proof: cameras/view-timing -->

`camera` is an unrotated object with a camera component, and its `mover` script sets its x to the frame number at the start of `update`. An unrotated camera's view matrix holds minus its x in `m03`.

```ts title="mover.ts"
import { defineScript } from "@defold-typescript/types";

function viewX(): number {
  return -camera.get_view("#camera").m03;
}

export default defineScript({
  init() {
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    go.set_position(vmath.vector3(self.frame, 0, 0));
    if (self.frame >= 3 && self.frame <= 5) {
      print(string.format("frame %d update: the view's x is %.1f", self.frame, viewX()));
    }
  },
  late_update(self) {
    if (self.frame >= 3 && self.frame <= 5) {
      print(string.format("frame %d late_update: the view's x is %.1f", self.frame, viewX()));
    }
  },
});
```

```lua original
local function view_x()
	return -camera.get_view("#camera").m03
end

function init(self)
	self.frame = 0
end

function update(self, dt)
	self.frame = self.frame + 1
	go.set_position(vmath.vector3(self.frame, 0, 0))
	if self.frame >= 3 and self.frame <= 5 then
		print(string.format("frame %d update: the view's x is %.1f", self.frame, view_x()))
	end
end

function late_update(self, dt)
	if self.frame >= 3 and self.frame <= 5 then
		print(string.format("frame %d late_update: the view's x is %.1f", self.frame, view_x()))
	end
end
```

```text output
DEBUG:SCRIPT: frame 3 update: the view's x is 2.0
DEBUG:SCRIPT: frame 3 late_update: the view's x is 2.0
DEBUG:SCRIPT: frame 4 update: the view's x is 3.0
DEBUG:SCRIPT: frame 4 late_update: the view's x is 3.0
DEBUG:SCRIPT: frame 5 update: the view's x is 4.0
DEBUG:SCRIPT: frame 5 late_update: the view's x is 4.0
```

**A script that reads an already-running camera in its own collection during `update` or `late_update` gets the view that camera built the previous frame.** The camera rebuilds it in its own late update, registered at priority 500 ([`gamesys.cpp`](https://github.com/defold/defold/blob/1.14.2/engine/gamesys/src/gamesys/gamesys.cpp#L265-L268)), after every script's `late_update` in that collection.

### A camera that follows in `update` lags its target by one frame

A camera that copies in `update` reads the target's position from before this frame's animation step, so `cam_u` always sat where the target was one frame earlier. `cam_l`, which copies in `late_update`, sat where the target ended the frame.

> [!WARNING] It might seem that copying the target's position to the camera in `update` keeps the camera on the target, but in Defold the camera trails it by one frame.

<!-- proof: cameras/follow-lag -->

`target` is animated as above. The `follower` script copies its position to the camera object `cam_u` in `update` and to `cam_l` in `late_update`, then checks each view on the next frame.

```ts title="follower.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    go.animate("target", "position.x", go.PLAYBACK_ONCE_FORWARD, 100, go.EASING_LINEAR, 2);
    return { frame: 0, lateX: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame >= 3 && self.frame <= 5) {
      for (const id of ["cam_u", "cam_l"]) {
        const viewX = -camera.get_view(`${id}#camera`).m03;
        print(`frame ${self.frame}: ${id} is at the target's last late_update x: ${math.abs(viewX - self.lateX) < 1e-4}`);
      }
    }
    go.set_position(go.get_position("target"), "cam_u");
  },
  late_update(self) {
    go.set_position(go.get_position("target"), "cam_l");
    self.lateX = go.get_position("target").x;
  },
});
```

```lua original
function init(self)
	go.animate("target", "position.x", go.PLAYBACK_ONCE_FORWARD, 100, go.EASING_LINEAR, 2)
	self.frame = 0
	self.late_x = 0
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame >= 3 and self.frame <= 5 then
		for _, id in ipairs({ "cam_u", "cam_l" }) do
			local view_x = -camera.get_view(id .. "#camera").m03
			print("frame " .. self.frame .. ": " .. id .. " is at the target's last late_update x: " .. tostring(math.abs(view_x - self.late_x) < 1e-4))
		end
	end
	go.set_position(go.get_position("target"), "cam_u")
end

function late_update(self, dt)
	go.set_position(go.get_position("target"), "cam_l")
	self.late_x = go.get_position("target").x
end
```

```text output
DEBUG:SCRIPT: frame 3: cam_u is at the target's last late_update x: false
DEBUG:SCRIPT: frame 3: cam_l is at the target's last late_update x: true
DEBUG:SCRIPT: frame 4: cam_u is at the target's last late_update x: false
DEBUG:SCRIPT: frame 4: cam_l is at the target's last late_update x: true
DEBUG:SCRIPT: frame 5: cam_u is at the target's last late_update x: false
DEBUG:SCRIPT: frame 5: cam_l is at the target's last late_update x: true
```

**Move a camera that follows an object in `late_update`.** The view it builds next then holds the target's final position for the frame.

### Orthographic zoom 1 shows one world unit per window point, and `window.get_size` counts pixels

At zoom 1 an orthographic camera shows one world unit per point of the window as it is now. On the macOS display with scale 2 this proof ran on, the 800 by 600 window showed 800 by 600 units while `window.get_size` returned 1600 by 1200.

> [!WARNING] It might seem that at zoom 1 an orthographic camera shows as many world units as `window.get_size` returns, or as `display.width` asks for, but in Defold it counts window points, and `window.get_size` counts pixels.

<!-- proof: cameras/zoom-units frames=30 high-dpi -->

`camera` holds an orthographic camera in `ORTHO_MODE_FIXED` at zoom 1, in a project whose `display.width` and `display.height` are 960 and 540. The engine runs with `display.high_dpi = 1`, a window point is `window.get_size` divided by `window.get_display_scale`, and `2 / m00` of an orthographic projection is the width it shows.

```ts title="reader.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    window.set_size(800, 600);
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame !== 10) return;
    const [width, height] = window.get_size();
    const scale = window.get_display_scale();
    const pointsWidth = width / scale;
    const pointsHeight = height / scale;
    const differs =
      math.abs(pointsWidth - sys.get_config_int("display.width")) > 1 &&
      math.abs(pointsHeight - sys.get_config_int("display.height")) > 1;
    print(`the window in points differs from display.width and display.height: ${differs}`);
    const projection = camera.get_projection("#camera");
    print(string.format("visible width / window width in points: %.3f", 2 / projection.m00 / pointsWidth));
    print(string.format("visible height / window height in points: %.3f", 2 / projection.m11 / pointsHeight));
  },
});
```

```lua original
function init(self)
	window.set_size(800, 600)
	self.frame = 0
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame ~= 10 then
		return
	end
	local width, height = window.get_size()
	local scale = window.get_display_scale()
	local points_width = width / scale
	local points_height = height / scale
	local differs = math.abs(points_width - sys.get_config_int("display.width")) > 1
		and math.abs(points_height - sys.get_config_int("display.height")) > 1
	print("the window in points differs from display.width and display.height: " .. tostring(differs))
	local projection = camera.get_projection("#camera")
	print(string.format("visible width / window width in points: %.3f", 2 / projection.m00 / points_width))
	print(string.format("visible height / window height in points: %.3f", 2 / projection.m11 / points_height))
end
```

```text output
DEBUG:SCRIPT: the window in points differs from display.width and display.height: true
DEBUG:SCRIPT: visible width / window width in points: 1.000
DEBUG:SCRIPT: visible height / window height in points: 1.000
```

**Divide `window.get_size` by `window.get_display_scale` before comparing it with world units.** On macOS `window.set_size` takes points, so this window was 800 points wide.

### `ORTHO_MODE_AUTO_FIT` zooms by the smaller window-to-design ratio, `ORTHO_MODE_AUTO_COVER` by the larger

An auto zoom takes both ratios, the window's width in points over `display.width` and its height over `display.height`, and the window's shape picks which one each mode follows. In a window narrower than the 960 by 540 design, `fit` followed the width ratio and `cover` the height ratio; in a wider one they swapped.

> [!WARNING] It might seem that an auto zoom scales the view by one fixed rule, such as the window's width over `display.width`, but in Defold the window's shape picks the ratio.

<!-- proof: cameras/auto-zoom frames=40 high-dpi -->

`fit` and `cover` are orthographic cameras at zoom 1 in the same 960 by 540 project, and the window is resized to 800 by 600, then to 800 by 300. Each camera's zoom is the window's width in points over the width `2 / m00` its projection shows.

```ts title="sizer.ts"
import { defineScript } from "@defold-typescript/types";

function shape(xRatio: number, yRatio: number): string {
  if (xRatio < yRatio - 1e-3) return "narrower than";
  if (xRatio > yRatio + 1e-3) return "wider than";
  return "the same shape as";
}

function axis(zoom: number, xRatio: number, yRatio: number): string {
  const followsWidth = math.abs(zoom - xRatio) < 1e-4;
  const followsHeight = math.abs(zoom - yRatio) < 1e-4;
  if (followsWidth && followsHeight) return "both ratios";
  if (followsWidth) return "the width ratio";
  if (followsHeight) return "the height ratio";
  return "neither ratio";
}

function report(label: string): void {
  const [width, height] = window.get_size();
  const scale = window.get_display_scale();
  const pointsWidth = width / scale;
  const xRatio = pointsWidth / sys.get_config_int("display.width");
  const yRatio = height / scale / sys.get_config_int("display.height");
  print(`${label}: ${shape(xRatio, yRatio)} the design`);
  for (const id of ["fit", "cover"]) {
    const projection = camera.get_projection(`${id}#camera`);
    const zoom = pointsWidth / (2 / projection.m00);
    print(`${label}: ${id} zoom follows ${axis(zoom, xRatio, yRatio)}`);
  }
}

export default defineScript({
  init() {
    camera.set_orthographic_mode("fit#camera", camera.ORTHO_MODE_AUTO_FIT);
    camera.set_orthographic_mode("cover#camera", camera.ORTHO_MODE_AUTO_COVER);
    window.set_size(800, 600);
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame === 10) {
      report("first window");
      window.set_size(800, 300);
    } else if (self.frame === 20) {
      report("second window");
    }
  },
});
```

```lua original
local function shape(x_ratio, y_ratio)
	if x_ratio < y_ratio - 1e-3 then
		return "narrower than"
	end
	if x_ratio > y_ratio + 1e-3 then
		return "wider than"
	end
	return "the same shape as"
end

local function axis(zoom, x_ratio, y_ratio)
	local follows_width = math.abs(zoom - x_ratio) < 1e-4
	local follows_height = math.abs(zoom - y_ratio) < 1e-4
	if follows_width and follows_height then
		return "both ratios"
	end
	if follows_width then
		return "the width ratio"
	end
	if follows_height then
		return "the height ratio"
	end
	return "neither ratio"
end

local function report(label)
	local width, height = window.get_size()
	local scale = window.get_display_scale()
	local points_width = width / scale
	local x_ratio = points_width / sys.get_config_int("display.width")
	local y_ratio = height / scale / sys.get_config_int("display.height")
	print(label .. ": " .. shape(x_ratio, y_ratio) .. " the design")
	for _, id in ipairs({ "fit", "cover" }) do
		local projection = camera.get_projection(id .. "#camera")
		local zoom = points_width / (2 / projection.m00)
		print(label .. ": " .. id .. " zoom follows " .. axis(zoom, x_ratio, y_ratio))
	end
end

function init(self)
	camera.set_orthographic_mode("fit#camera", camera.ORTHO_MODE_AUTO_FIT)
	camera.set_orthographic_mode("cover#camera", camera.ORTHO_MODE_AUTO_COVER)
	window.set_size(800, 600)
	self.frame = 0
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame == 10 then
		report("first window")
		window.set_size(800, 300)
	elseif self.frame == 20 then
		report("second window")
	end
end
```

```text output
DEBUG:SCRIPT: first window: narrower than the design
DEBUG:SCRIPT: first window: fit zoom follows the width ratio
DEBUG:SCRIPT: first window: cover zoom follows the height ratio
DEBUG:SCRIPT: second window: wider than the design
DEBUG:SCRIPT: second window: fit zoom follows the height ratio
DEBUG:SCRIPT: second window: cover zoom follows the width ratio
```

**Use `ORTHO_MODE_AUTO_FIT` when the whole design area must stay on screen, and `ORTHO_MODE_AUTO_COVER` when no border may show.** The smaller ratio scales the design area to fit inside the window, the larger to cover it.

### A proxy's camera is listed and enabled from `proxy_loaded` on, before its collection is enabled

`level`'s camera is in the `camera.get_cameras` list, with `camera.get_enabled` true, as soon as `proxy_loaded` arrives and before `enable` is posted. It is gone by `proxy_unloaded`.

> [!WARNING] It might seem that `camera.get_cameras` lists only the cameras of enabled collections, but in Defold a loaded proxy's camera is listed before the proxy is enabled.

<!-- proof: cameras/live-cameras frames=60 -->

`main` holds a collection proxy to `level.collection`, named `level`, whose one object `camera` has a camera component. The script loads it on frame 3, enables it on `proxy_loaded`, and unloads it the frame after.

```ts title="loader.ts"
import { defineScript } from "@defold-typescript/types";

function show(when: string): void {
  const names: string[] = [];
  for (const url of camera.get_cameras()) names.push(`${url} enabled ${camera.get_enabled(url)}`);
  print(`${when}: ${names.length > 0 ? names.join(", ") : "none"}`);
}

export default defineScript({
  init() {
    return { frame: 0, enabledAt: -1 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame === 3) {
      show("before load");
      msg.post("#proxy", "load");
    }
    if (self.enabledAt > 0 && self.frame === self.enabledAt + 1) {
      show("the frame after enable");
      msg.post("#proxy", "disable");
      msg.post("#proxy", "final");
      msg.post("#proxy", "unload");
    }
  },
  on_message(self, message_id) {
    if (message_id === hash("proxy_loaded")) {
      show("on proxy_loaded");
      msg.post("#proxy", "enable");
      self.enabledAt = self.frame;
    } else if (message_id === hash("proxy_unloaded")) {
      show("on proxy_unloaded");
    }
  },
});
```

```lua original
local function show(when)
	local names = {}
	for _, url in ipairs(camera.get_cameras()) do
		names[#names + 1] = tostring(url) .. " enabled " .. tostring(camera.get_enabled(url))
	end
	print(when .. ": " .. (#names > 0 and table.concat(names, ", ") or "none"))
end

function init(self)
	self.frame = 0
	self.enabled_at = -1
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame == 3 then
		show("before load")
		msg.post("#proxy", "load")
	end
	if self.enabled_at > 0 and self.frame == self.enabled_at + 1 then
		show("the frame after enable")
		msg.post("#proxy", "disable")
		msg.post("#proxy", "final")
		msg.post("#proxy", "unload")
	end
end

function on_message(self, message_id, message, sender)
	if message_id == hash("proxy_loaded") then
		show("on proxy_loaded")
		msg.post("#proxy", "enable")
		self.enabled_at = self.frame
	elseif message_id == hash("proxy_unloaded") then
		show("on proxy_unloaded")
	end
end
```

```text output
DEBUG:SCRIPT: before load: none
DEBUG:SCRIPT: on proxy_loaded: url: [level:/camera#camera] enabled true
DEBUG:SCRIPT: the frame after enable: url: [level:/camera#camera] enabled true
DEBUG:SCRIPT: on proxy_unloaded: none
```

**A loaded collection's camera counts as live before the collection is enabled.** The default render script draws through the last enabled camera in this list, as [the last entry](#the-default-render-script-draws-through-the-last-enabled-camera-cameraget_cameras-lists) shows.

### `camera.*` reads a camera in another collection, which `go.*` refuses

From `main`, `camera.get_view` read the view of `level:/camera#camera`, while `go.get_position` on the same object raised. After the unload, the same `camera.get_view` call raised `Camera 'level:/camera#camera' not found.`

> [!WARNING] It might seem that, like `go.*`, the `camera.*` functions reach only the caller's collection, but in Defold `camera.get_view` reads a camera in another collection.

<!-- proof: cameras/proxy-urls frames=60 -->

`main` loads the same `level` collection through a proxy, and `level`'s camera object runs a script of its own. Once `level` is enabled, both read the camera.

```ts title="loader.ts"
import { defineScript } from "@defold-typescript/types";

const CAMERA = "level:/camera#camera";

export default defineScript({
  init() {
    return { frame: 0, enabledAt: -1 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame === 3) msg.post("#proxy", "load");
    if (self.enabledAt > 0 && self.frame === self.enabledAt + 6) {
      const [viewOk] = pcall(() => camera.get_view(CAMERA));
      print(`main: camera.get_view("${CAMERA}") succeeded: ${viewOk}`);
      const [positionOk] = pcall(() => go.get_position("level:/camera"));
      print(`main: go.get_position("level:/camera") succeeded: ${positionOk}`);
      msg.post("#proxy", "disable");
      msg.post("#proxy", "final");
      msg.post("#proxy", "unload");
    }
  },
  on_message(self, message_id) {
    if (message_id === hash("proxy_loaded")) {
      msg.post("#proxy", "enable");
      self.enabledAt = self.frame;
    } else if (message_id === hash("proxy_unloaded")) {
      const [ok, error] = pcall(() => camera.get_view(CAMERA));
      print(`main, after unload: camera.get_view("${CAMERA}") returned ${ok}, ${error}`);
    }
  },
});
```

```lua original
local CAMERA = "level:/camera#camera"

function init(self)
	self.frame = 0
	self.enabled_at = -1
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame == 3 then
		msg.post("#proxy", "load")
	end
	if self.enabled_at > 0 and self.frame == self.enabled_at + 6 then
		local view_ok = pcall(camera.get_view, CAMERA)
		print("main: camera.get_view(\"" .. CAMERA .. "\") succeeded: " .. tostring(view_ok))
		local position_ok = pcall(go.get_position, "level:/camera")
		print("main: go.get_position(\"level:/camera\") succeeded: " .. tostring(position_ok))
		msg.post("#proxy", "disable")
		msg.post("#proxy", "final")
		msg.post("#proxy", "unload")
	end
end

function on_message(self, message_id, message, sender)
	if message_id == hash("proxy_loaded") then
		msg.post("#proxy", "enable")
		self.enabled_at = self.frame
	elseif message_id == hash("proxy_unloaded") then
		local ok, err = pcall(camera.get_view, CAMERA)
		print("main, after unload: camera.get_view(\"" .. CAMERA .. "\") returned " .. tostring(ok) .. ", " .. tostring(err))
	end
end
```

```ts title="level.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame === 2) {
      const [ok] = pcall(() => camera.get_view("#camera"));
      print(`level: camera.get_view("#camera") succeeded: ${ok}`);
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
	if self.frame == 2 then
		local ok = pcall(camera.get_view, "#camera")
		print("level: camera.get_view(\"#camera\") succeeded: " .. tostring(ok))
	end
end
```

```text output
DEBUG:SCRIPT: level: camera.get_view("#camera") succeeded: true
DEBUG:SCRIPT: main: camera.get_view("level:/camera#camera") succeeded: true
DEBUG:SCRIPT: main: go.get_position("level:/camera") succeeded: false
DEBUG:SCRIPT: main, after unload: camera.get_view("level:/camera#camera") returned false, Camera 'level:/camera#camera' not found.
```

**A camera URL is looked up among every live camera, whichever collection calls.** `CheckRenderCamera` resolves it in the render context, not in the caller's collection ([`render_script_camera.cpp`](https://github.com/defold/defold/blob/1.14.2/engine/render/src/render/render_script_camera.cpp#L51-L82)).

### The default render script draws through the last enabled camera `camera.get_cameras` lists

With two enabled cameras, the default render script drew through `stage/camera`, the last one in the list, so the cubes stand side by side as they do from the front. It drew the perspective scene with no custom render script.

> [!WARNING] It might seem that with two cameras in a collection the default render script draws through the first one, or needs a custom render script for a perspective camera, but in Defold it draws through the last one, perspective included.

<!-- proof: cameras/default-render shot=default-render-camera.png -->

The scene is `shared/stage.collection`, whose perspective camera sits at (0, 3, 10) looking at the origin, and a second perspective camera `side_camera` at (10, 3, 0) looking at the origin. Two cubes stand at the origin and at (2, 0, 0), side by side from the front and one behind the other from the side.

```ts title="lister.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame !== 3) return;
    for (const url of camera.get_cameras()) {
      print(`${url} enabled: ${camera.get_enabled(url)}`);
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
	for _, url in ipairs(camera.get_cameras()) do
		print(tostring(url) .. " enabled: " .. tostring(camera.get_enabled(url)))
	end
end
```

```text output
DEBUG:SCRIPT: url: [main:/side_camera#camera] enabled: true
DEBUG:SCRIPT: url: [main:/stage/camera#camera] enabled: true
```

![Figure 1. The scene as the default render script drew it, through the stage's front camera: the two cubes side by side.](../img/defold-gotchas/default-render-camera.png)

**With several enabled cameras, the default render script draws through the last one `camera.get_cameras` lists ([`default.render_script`](https://github.com/defold/defold/blob/1.14.2/engine/engine/content/builtins/render/default.render_script#L126-L141)).** That order is not the collection file's: the file names the stage's camera first, and the list put it last.
