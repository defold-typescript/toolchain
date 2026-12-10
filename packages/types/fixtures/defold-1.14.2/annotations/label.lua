--[[
Generated using the Defold build pipeline

./scripts/build.py build_docs
]]

---@meta
---@diagnostic disable: lowercase-global
---@diagnostic disable: missing-return
---@diagnostic disable: args-after-dots

---@class defold_api.label
---Label API documentation
label = {}

---Returns the sprites and links found in the label's current layout.
---Each entry contains `type`, `id`, the zero-based UTF-32 `text_offset`,
---`text_length`, resolved `x`, `y`, `z`, `width`
---and `height`, and an `attributes` table. The position is the lower-left
---object corner after arc/curve mapping, before applying component scale and rotation.
---Flat text coordinates remain relative to the label's pivot. Width and height are layout dimensions.
---Inline resource rendering is not part of this MVP; sprites use their explicit
---dimensions or a one-em square fallback.
---
---**Examples:**
---
---```lua
---local objects = label.get_layout_objects("#label")
---for _, object in ipairs(objects) do
---    if object.type == "link" then
---        print(object.attributes.src, object.text_offset, object.text_length)
---    elseif object.type == "sprite" then
---        print(object.attributes.src, object.x, object.y, object.width, object.height)
---    end
---end
---```
---@param url string|hash|url the label to inspect
---@return label.layout_object[] objects layout objects in source order
---
---[Open in Browser](https://defold.com/ref/label-lua#label.get_layout_objects:url)
function label.get_layout_objects(url) end

---Gets the text from a label component
---
---This function is deprecated. Use `go.get("#label", "text")` instead.
---
---**Examples:**
---
---```lua
---function init(self)
---    local text = go.get("#label", "text")
---    print(text)
---end
---```
---@param url string|hash|url the label to get the text from
---@return string text the label text
---
---[Open in Browser](https://defold.com/ref/label-lua#label.get_text:url)
function label.get_text(url) end

---Maps each glyph cluster onto an ordered cubic Bezier chain in local space.
---All text lines use the same curve, offset by their baseline distance along up.
---Each knot has position, optional in_handle/out_handle offsets, roll_degrees
---(default zero), and positive uniform scale (default one).
---Only the first knot accepts up, the initial direction to transport along the
---curve. It defaults to {0, 1, 0}; its length does not affect scale. Vectors can
---be vector3 values or {x, y, z} tables. Handles default to zero offsets.
---A curve overrides arc and size. Line Break wraps at the curve's length.
---Open endpoints extrapolate their tangents. Passing nil restores arc/textbox mapping.
---Each call copies and bakes the knots; call again when the path changes.
---
---**Examples:**
---
---```lua
---label.set_curve("#label", {
---    {position = {0, 0, 0}, out_handle = {80, 80, 0}, up = {0, 1, 0}},
---    {position = {240, 0, 0}, in_handle = {-80, -80, 0}, roll_degrees = 30, scale = 1.2},
---})
---```
---@param url string|hash|url label component
---@param knots { position:vector3|number[], in_handle?:vector3|number[], out_handle?:vector3|number[], up?:vector3|number[], roll_degrees?:number, scale?:number }[]|nil ordered array of at least two knots, or nil to clear
---@param options? { closed?:boolean } optional table with closed (boolean, default false)
---
---[Open in Browser](https://defold.com/ref/label-lua#label.set_curve:url-knots-options)
function label.set_curve(url, knots, options) end

---Sets the text of a label component
---
---This function is deprecated. Use `go.set("#label", "text", value)` instead.
---
---This method uses the message passing that means the value will be set after `dispatch messages` step.
---More information is available in the [Application Lifecycle manual](/manuals/application-lifecycle).
---
---**Examples:**
---
---```lua
---function init(self)
---    go.set("#label", "text", "Hello World!")
---end
---```
---@param url string|hash|url the label that should have a constant set
---@param text string|number the text
---
---[Open in Browser](https://defold.com/ref/label-lua#label.set_text:url-text)
function label.set_text(url, text) end
