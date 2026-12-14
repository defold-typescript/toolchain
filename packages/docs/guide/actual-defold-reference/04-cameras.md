---
toc-title: Cameras
---
# Cameras

A camera builds its view at a fixed point in the frame, measures zoom in window points, and is found by URL from any collection. Each entry below was run in the engine in both languages, and the figure is a capture of the engine window.

### Property animations step between `update` and `late_update`

**Looks right:** a script's `update` reads the value a `go.animate` animation has reached this frame.

**Actually:** the animation steps after `update` and before `late_update`, so `update` reads last frame's value. Here x never moved between a `late_update` and the next `update`, and always moved between `update` and `late_update`.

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

### A camera's view still holds last frame's position during `update` and `late_update`

**Looks right:** once a script moves a camera object, `camera.get_view` returns the view from the new position.

**Actually:** the view is rebuilt once per frame, after `late_update`. On frame 3 the camera moved to x 3, yet `update` and `late_update` both read a view at x 2.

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

**Within a frame, `camera.get_view` returns the view the previous frame built.** The camera rebuilds it in its own late update, registered at priority 500 ([`gamesys.cpp`](https://github.com/defold/defold/blob/1.14.2/engine/gamesys/src/gamesys/gamesys.cpp#L265-L268)), after every script's `late_update`.

### A camera that follows in `update` lags its target by one frame

**Looks right:** copying the target's position to the camera in `update` keeps the camera on the target.

**Actually:** `update` copies the position from before this frame's animation step, so `cam_u` always sat where the target was one frame earlier. `cam_l`, which copies in `late_update`, sat where the target ended the frame.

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

**Looks right:** at zoom 1 an orthographic camera shows as many world units as `window.get_size` returns, or as `display.width` asks for.

**Actually:** it shows one unit per point of the window as it is now. On a display with scale 2, the 800 by 600 window showed 800 by 600 units while `window.get_size` returned 1600 by 1200.

<!-- proof: cameras/zoom-units frames=30 high-dpi -->

`camera` holds an orthographic camera in `ORTHO_MODE_FIXED` at zoom 1, in a project whose `display.width` and `display.height` are 960 and 540. The engine runs with `display.high_dpi = 1`, and `2 / m00` of an orthographic projection is the width it shows.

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
    const projection = camera.get_projection("#camera");
    const visibleWidth = 2 / projection.m00;
    const visibleHeight = 2 / projection.m11;
    const [width, height] = window.get_size();
    const scale = window.get_display_scale();
    print(string.format("visible width / window width in points: %.3f", visibleWidth / (width / scale)));
    print(string.format("visible height / window height in points: %.3f", visibleHeight / (height / scale)));
    print(string.format("visible width / display.width: %.3f", visibleWidth / sys.get_config_int("display.width")));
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
	local projection = camera.get_projection("#camera")
	local visible_width = 2 / projection.m00
	local visible_height = 2 / projection.m11
	local width, height = window.get_size()
	local scale = window.get_display_scale()
	print(string.format("visible width / window width in points: %.3f", visible_width / (width / scale)))
	print(string.format("visible height / window height in points: %.3f", visible_height / (height / scale)))
	print(string.format("visible width / display.width: %.3f", visible_width / sys.get_config_int("display.width")))
end
```

```text output
DEBUG:SCRIPT: visible width / window width in points: 1.000
DEBUG:SCRIPT: visible height / window height in points: 1.000
DEBUG:SCRIPT: visible width / display.width: 0.833
```

**Divide `window.get_size` by `window.get_display_scale` before comparing it with world units.** `window.set_size` takes points, so the window here is 800 points wide on any display.

### `ORTHO_MODE_AUTO_FIT` zooms by the smaller window-to-design ratio, `ORTHO_MODE_AUTO_COVER` by the larger

**Looks right:** an auto zoom scales the view by one fixed rule, such as the window's width over `display.width`.

**Actually:** it takes both ratios, the window's width in points over `display.width` and its height over `display.height`. For 800 by 600 against 960 by 540 they are 0.833 and 1.111: `fit` zoomed by 0.833 and `cover` by 1.111.

<!-- proof: cameras/auto-zoom frames=30 high-dpi -->

`fit` and `cover` are orthographic cameras at zoom 1 in the same 960 by 540 project, and the window is resized to 800 by 600 points.

```ts title="sizer.ts"
import { defineScript } from "@defold-typescript/types";

function whichRatio(zoom: number, a: number, b: number): string {
  if (math.abs(zoom - math.min(a, b)) < 1e-4) return "the smaller";
  if (math.abs(zoom - math.max(a, b)) < 1e-4) return "the larger";
  return "neither";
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
    if (self.frame !== 10) return;
    const [width, height] = window.get_size();
    const scale = window.get_display_scale();
    const xRatio = width / scale / sys.get_config_int("display.width");
    const yRatio = height / scale / sys.get_config_int("display.height");
    print(`the window's aspect differs from the design's: ${math.abs(xRatio - yRatio) > 1e-4}`);
    for (const id of ["fit", "cover"]) {
      const zoom = camera.get_orthographic_auto_zoom(`${id}#camera`);
      print(`${id} zoom is ${whichRatio(zoom, xRatio, yRatio)} window-to-design ratio`);
    }
  },
});
```

```lua original
local function which_ratio(zoom, a, b)
	if math.abs(zoom - math.min(a, b)) < 1e-4 then
		return "the smaller"
	end
	if math.abs(zoom - math.max(a, b)) < 1e-4 then
		return "the larger"
	end
	return "neither"
end

function init(self)
	camera.set_orthographic_mode("fit#camera", camera.ORTHO_MODE_AUTO_FIT)
	camera.set_orthographic_mode("cover#camera", camera.ORTHO_MODE_AUTO_COVER)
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
	local x_ratio = width / scale / sys.get_config_int("display.width")
	local y_ratio = height / scale / sys.get_config_int("display.height")
	print("the window's aspect differs from the design's: " .. tostring(math.abs(x_ratio - y_ratio) > 1e-4))
	for _, id in ipairs({ "fit", "cover" }) do
		local zoom = camera.get_orthographic_auto_zoom(id .. "#camera")
		print(id .. " zoom is " .. which_ratio(zoom, x_ratio, y_ratio) .. " window-to-design ratio")
	end
end
```

```text output
DEBUG:SCRIPT: the window's aspect differs from the design's: true
DEBUG:SCRIPT: fit zoom is the smaller window-to-design ratio
DEBUG:SCRIPT: cover zoom is the larger window-to-design ratio
```

**Use `ORTHO_MODE_AUTO_FIT` when the whole design area must stay on screen, and `ORTHO_MODE_AUTO_COVER` when no border may show.** The smaller ratio scales the design area to fit inside the window, the larger to cover it.

### A proxy's camera is listed and enabled from `proxy_loaded` on, before its collection is enabled

**Looks right:** `camera.get_cameras` lists only the cameras of enabled collections.

**Actually:** `level`'s camera is in the list, with `camera.get_enabled` true, as soon as `proxy_loaded` arrives and before `enable` is posted. It is gone by `proxy_unloaded`.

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

**Looks right:** like `go.*`, the `camera.*` functions reach only the caller's collection.

**Actually:** `main` read the view of `level:/camera#camera`, while `go.get_position` on the same object raised. After the unload, the same `camera.get_view` call raised `Camera 'level:/camera#camera' not found.`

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

**Looks right:** with two cameras in a collection, the default render script draws through the first one, or needs a custom render script for a perspective camera.

**Actually:** it drew through `stage/camera`, the last of the two enabled cameras in the list, so the cubes stand side by side as they do from the front. It drew the perspective scene with no custom render script.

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

![Figure 1. The scene as the default render script drew it, through the stage's front camera: the two cubes side by side.](../img/actual-defold-reference/default-render-camera.png)

**With several enabled cameras, the default render script draws through the last one `camera.get_cameras` lists ([`default.render_script`](https://github.com/defold/defold/blob/1.14.2/engine/engine/content/builtins/render/default.render_script#L126-L141)).** That order is not the collection file's: the file names the stage's camera first, and the list put it last.
