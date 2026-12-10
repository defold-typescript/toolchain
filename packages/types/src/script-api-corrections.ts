import { fnv1a64 } from "./fnv1a";
import type { RefDoc, RefDocElement, RefDocFunctionElement, RefDocParameter } from "./script-api";

/**
 * One call the registering C++ accepts: the slots it reads and the values it
 * pushes. A parameter typed with `nil` and without `is_optional` must be passed
 * and may be `nil`.
 */
export interface ScriptApiCall {
  parameters: RefDocParameter[];
  returnvalues: RefDocParameter[];
}

/**
 * A `.script_api` function element whose documented name or slots contradict the
 * extension's C++, and the element that C++ registers in its place.
 */
export interface ScriptApiReplacement {
  kind: "replace";
  /** `github.com/<owner>/<repo>@<ref>`, each vendored under `fixtures/upstream-extensions/`. */
  sources: string[];
  /** `scriptApiSignature` of each documented element the entry replaces. */
  upstream: string[];
  name: string;
  /**
   * One element per call, in order. A slot the C++ lets a call omit but raises
   * on when passed `nil` is absent from one call and required in the next,
   * never `is_optional`.
   */
  calls: [ScriptApiCall, ...ScriptApiCall[]];
  /**
   * Evidence that the C++ registers the function: the `luaL_reg` entry that names
   * it, and lines quoted from the C function that entry binds.
   * `script-api-corrections-provenance.test.ts` proves the lines occur there; it
   * does not compare `calls` with them.
   */
  binding: { registered: string; body: string[] };
}

/** A `.script_api` function element the extension's C++ registers under no
 * name, so the field a game would call is `nil`. */
export interface ScriptApiDrop {
  kind: "drop";
  /** `github.com/<owner>/<repo>@<ref>`, each vendored under `fixtures/upstream-extensions/`. */
  sources: string[];
  /** The `scriptApiSignature` pins of the one documented element the entry drops. */
  upstream: string[];
}

/**
 * A function the extension's C++ registers that its `.script_api` omits, declared
 * after every documented element.
 */
export interface ScriptApiAddition {
  kind: "add";
  /** `github.com/<owner>/<repo>@<ref>`, each vendored under `fixtures/upstream-extensions/`. */
  sources: string[];
  /**
   * `scriptApiSurface` of each raw doc the entry was triaged on, so the entry goes
   * inert once upstream documents a different set of functions.
   */
  surfaces: string[];
  name: string;
  description: string;
  /** One element per call, in order, as for a replace entry. */
  calls: [ScriptApiCall, ...ScriptApiCall[]];
  /**
   * Evidence that the C++ registers the function: the `luaL_reg` entry that names
   * it, and lines quoted from the C function that entry binds.
   * `script-api-corrections-provenance.test.ts` proves the lines occur there; it
   * does not compare `calls` with them.
   */
  binding: { registered: string; body: string[] };
}

/** One entry of `SCRIPT_API_CORRECTIONS`: an element to replace, to drop, or to add. */
export type ScriptApiCorrection = ScriptApiReplacement | ScriptApiDrop | ScriptApiAddition;

function slotSignature(slot: RefDocParameter): string {
  const optional = slot.is_optional === "True" ? "?" : "";
  const fields = slot.fields === undefined ? "" : `{${slot.fields.map(slotSignature).join(", ")}}`;
  return `${slot.name}${optional}: ${slot.types.join("|")}${fields}`;
}

/**
 * `<name>(<param>[?]: <types joined by |>, ...) -> (<return>: <types>, ...)`, with a
 * slot's nested fields in braces after its types: the part of a function element
 * a correction replaces, so an entry pins exactly the element it was triaged on.
 */
export function scriptApiSignature(element: RefDocFunctionElement): string {
  const parameters = element.parameters.map(slotSignature).join(", ");
  const returns = element.returnvalues.map(slotSignature).join(", ");
  return `${element.name}(${parameters}) -> (${returns})`;
}

/**
 * A hash of the doc's namespace and the sorted `scriptApiSignature` of every
 * function element: the documented surface an add entry was triaged on. Prose
 * edits leave it unchanged; a function added, removed, renamed or retyped
 * changes it.
 */
export function scriptApiSurface(doc: RefDoc): string {
  const signatures = doc.elements
    .filter((element): element is RefDocFunctionElement => element.type === "FUNCTION")
    .map(scriptApiSignature)
    .sort();
  return fnv1a64([doc.info.namespace, ...signatures].join("\n"));
}

function slot(name: string, types: string[], doc: string, optional = false): RefDocParameter {
  return optional ? { name, doc, types, is_optional: "True" } : { name, doc, types };
}

const IMGUI_2_14 = "github.com/defold/extension-imgui@2.14.0";
const IMGUI_3_1 = "github.com/defold/extension-imgui@3.1.1";
const ADPF = "github.com/defold/extension-adpf@5d64f0249109295d3019e457c5228806050ee871";
const PROTO = "github.com/defold/extension-proto@c9db0928cc5a452caf71d3c30cbff00b567c08d3";
const FUSION = "github.com/defold/extension-photon-fusion@1.0";
const IAP = "github.com/defold/extension-iap@8.4.1";
const MPEG = "github.com/defold/extension-videoplayer-mpeg@1.1.1";
const REALTIME = "github.com/defold/extension-photon-realtime@1.0.0";
const STEAM = "github.com/defold/extension-steam@1.15.0";
const STEAM_SURFACE = "1c7cadc3ffd11c88";
const ONION = "github.com/defold/extension-onion-runtime@ad12c4bba8dd286cb39be1151dfc5abcd8d87f70";
const ONION_SURFACE = "ae1a8c64cb05f1de";
const RIVE = "github.com/defold/extension-rive@13.1.0";
const RIVE_SURFACE = "9431043887d3bb0c";

const DRAG_DROP_FLAGS = "`ImGuiDragDropFlags` bits; `0` when left out.";

const TEXT_GETSIZE_TEXT = [
  slot("text", ["string"], "The text to measure."),
  slot("font_size", ["number"], "The font size to measure it at."),
];
const TEXT_GETSIZE_SIZE = [
  slot("width", ["number"], "The text's width."),
  slot("height", ["number"], "The text's height."),
];

const IMGUI_LABEL = slot("label", ["string"], "The widget's label.");
const IMGUI_MIN = slot("min", ["number"], "The lowest value.");
const IMGUI_MAX = slot("max", ["number"], "The highest value.");
const IMGUI_PRECISION = slot(
  "precision",
  ["number"],
  "The number of decimals shown; `6` when left out.",
  true,
);
const IMGUI_MOUSE_BUTTON = slot("button", ["number"], "An `imgui.MOUSEBUTTON_*` button.");
const IMGUI_PUSHED = slot("pushed", ["boolean"], "`true` on the frame the button is clicked.");
const IMGUI_GLYPH_RANGES = slot(
  "glyph_ranges",
  ["number"],
  "An `imgui.GLYPH_RANGES_*` set of glyphs to load; imgui's default set when left out or `nil`.",
  true,
);
const IMGUI_FONT_INDEX = slot(
  "font_index",
  ["number", "nil"],
  "The font's id for `imgui.font_push`, or `nil` when the font fails to load.",
);
const IMGUI_IMAGE_ID = slot("texture_id", ["number"], "A texture id `imgui.image_load` returned.");
// `imgui_ImageLoad` and `imgui_ImageLoadData` push three `nil`s when stb_image
// cannot decode the image or `imgui_ImageInternalLoad` fails.
const IMGUI_LOADED_IMAGE = [
  slot(
    "texture_id",
    ["number", "nil"],
    "The texture id, or `nil` when the image cannot be loaded.",
  ),
  slot("width", ["number", "nil"], "The image's width, or `nil` when the image cannot be loaded."),
  slot(
    "height",
    ["number", "nil"],
    "The image's height, or `nil` when the image cannot be loaded.",
  ),
];
const IMGUI_COND = slot(
  "cond",
  ["number"],
  "An `imgui.COND_*` condition; `imgui.COND_NONE` when left out.",
  true,
);
const IMGUI_POPUP_OPEN = slot(
  "result",
  ["boolean"],
  "`true` while the popup is open; then call `imgui.end_popup`.",
);

// `imgui_InputFloat` and `imgui_InputDouble` read `step` only when it is a
// number, `step_fast` only when both are, and `precision_count` only when all
// three are.
const IMGUI_INPUT_STEPS = [
  slot(
    "step",
    ["number"],
    "How much the `-` and `+` buttons change the value; `0.01` when left out.",
    true,
  ),
  slot(
    "step_fast",
    ["number"],
    "How much the `-` and `+` buttons change the value while Ctrl is held; `1` when left out. Read only when `step` is a number.",
    true,
  ),
  slot(
    "precision_count",
    ["number"],
    "The number of decimals shown; `6` when left out. Read only when `step` and `step_fast` are numbers.",
    true,
  ),
];

const IMGUI_INPUT_STEPS_BODY = [
  "if (lua_isnumber(L, 3))",
  "if (lua_isnumber(L, 4))",
  "if (lua_isnumber(L, 5))",
  "lua_pushboolean(L, changed);",
  "lua_pushnumber(L, value);",
  "lua_pushnil(L);",
];

const COLLAPSING_HEADER_LABEL = slot("label", ["string"], "The header's label.");
const COLLAPSING_HEADER_VISIBLE = slot(
  "visible",
  ["boolean", "nil"],
  "A boolean shows a close button, and `false` hides the header; `nil` shows no close button.",
);
const COLLAPSING_HEADER_OPEN = slot("open", ["boolean"], "`true` while the header is expanded.");

function imguiFlags(kind: string): RefDocParameter {
  return slot("flags", ["number"], `\`${kind}\` bits; \`0\` when left out.`, true);
}

function imguiShown(names: string[]): RefDocParameter[] {
  return names.map((name) => slot(name, ["number"], "The value the widget shows."));
}

// An imgui input, drag or slider widget pushes whether the user changed it this
// frame, then each edited value, or `nil` for each when nothing changed.
function imguiChangedCall(parameters: RefDocParameter[], edited: string[]): ScriptApiCall {
  return {
    parameters,
    returnvalues: [
      slot("changed", ["boolean"], "`true` when the user changed the value this frame."),
      ...edited.map((name) =>
        slot(name, ["number", "nil"], "The edited value when `changed` is `true`, else `nil`."),
      ),
    ],
  };
}

// `imgui_Button` and `imgui_ButtonImage` read `width` and `height` with
// `luaL_checkinteger` once a call passes a second argument, so a call passes
// both or neither, and never `nil`.
function imguiSizedButton(
  first: RefDocParameter,
  width: string,
  height: string,
): [ScriptApiCall, ScriptApiCall] {
  return [
    { parameters: [first], returnvalues: [IMGUI_PUSHED] },
    {
      parameters: [first, slot("width", ["number"], width), slot("height", ["number"], height)],
      returnvalues: [IMGUI_PUSHED],
    },
  ];
}

const IMGUI_SIZED_BUTTON_BODY = [
  "if(argc > 1)",
  "int width = luaL_checkinteger(L, 2);",
  "int height = luaL_checkinteger(L, 3);",
];

// The two `case` groups of `imgui_PushStyleVar`'s `switch`, in source order: the
// first reads slot 2 with `luaL_checknumber`, the second with
// `dmScript::CheckVector3`.
const IMGUI_SCALAR_STYLE_VARS = [
  "imgui.STYLEVAR_ALPHA",
  "imgui.STYLEVAR_DISABLEDALPHA",
  "imgui.STYLEVAR_WINDOWROUNDING",
  "imgui.STYLEVAR_WINDOWBORDERSIZE",
  "imgui.STYLEVAR_CHILDROUNDING",
  "imgui.STYLEVAR_CHILDBORDERSIZE",
  "imgui.STYLEVAR_POPUPROUNDING",
  "imgui.STYLEVAR_POPUPBORDERSIZE",
  "imgui.STYLEVAR_FRAMEROUNDING",
  "imgui.STYLEVAR_FRAMEBORDERSIZE",
  "imgui.STYLEVAR_INDENTSPACING",
  "imgui.STYLEVAR_SCROLLBARSIZE",
  "imgui.STYLEVAR_SCROLLBARROUNDING",
  "imgui.STYLEVAR_GRABMINSIZE",
  "imgui.STYLEVAR_GRABROUNDING",
  "imgui.STYLEVAR_TABROUNDING",
  "imgui.STYLEVAR_TABBORDERSIZE",
  "imgui.STYLEVAR_TABBARBORDERSIZE",
  "imgui.STYLEVAR_TABLEANGLEDHEADERSANGLE",
  "imgui.STYLEVAR_SEPARATORTEXTBORDERSIZE",
];
const IMGUI_VECTOR_STYLE_VARS = [
  "imgui.STYLEVAR_WINDOWPADDING",
  "imgui.STYLEVAR_WINDOWMINSIZE",
  "imgui.STYLEVAR_WINDOWTITLEALIGN",
  "imgui.STYLEVAR_FRAMEPADDING",
  "imgui.STYLEVAR_ITEMSPACING",
  "imgui.STYLEVAR_ITEMINNERSPACING",
  "imgui.STYLEVAR_CELLPADDING",
  "imgui.STYLEVAR_TABLEANGLEDHEADERSTEXTALIGN",
  "imgui.STYLEVAR_BUTTONTEXTALIGN",
  "imgui.STYLEVAR_SELECTABLETEXTALIGN",
  "imgui.STYLEVAR_SEPARATORTEXTALIGN",
  "imgui.STYLEVAR_SEPARATORTEXTPADDING",
];

function protoDrop(signature: string): ScriptApiDrop {
  return { kind: "drop", sources: [PROTO], upstream: [signature] };
}

const ONION_MODEL = slot("url", ["string", "hash", "url"], "The Onion model.");

// The C++ fills each info table through an `Onion::Script_Fill*` function no
// vendored file defines, so its fields are unknown.
function onionInfo(
  name: string,
  description: string,
  parameters: RefDocParameter[],
  result: RefDocParameter,
  binding: ScriptApiAddition["binding"],
): ScriptApiAddition {
  return {
    kind: "add",
    sources: [ONION],
    surfaces: [ONION_SURFACE],
    name,
    description,
    calls: [{ parameters, returnvalues: [result] }],
    binding,
  };
}

function onionCommand(
  name: string,
  description: string,
  parameters: RefDocParameter[],
  binding: ScriptApiAddition["binding"],
): ScriptApiAddition {
  return {
    kind: "add",
    sources: [ONION],
    surfaces: [ONION_SURFACE],
    name,
    description,
    calls: [{ parameters, returnvalues: [] }],
    binding,
  };
}

/**
 * One rive listener setter. `description` keeps the setter's C++ doc comment in
 * `script_rive.cpp`; `events` and `data` come from the handlers of its listener
 * class in the vendored `script_rive_listeners.cpp`, which call the stored
 * callback. Every `callback` slot carries `RIVE_LISTENER_CALLBACK`, because that
 * comment's `@param callback` line names events the dispatch code may never
 * deliver.
 */
interface RiveListener {
  name: string;
  /** The setter's C++ doc comment, and a sentence when rive calls the callback for fewer events than the class handles. */
  description: string;
  /** The events the class's handlers deliver to Lua, in source order. */
  events: string[];
  /** The fields the delivered events set, each doc naming the events that set it. */
  data: RefDocParameter[];
  registered: string;
  listener: string;
}

/**
 * Each listener setter hands slot 1 to `SetListenerCallback`, which clears the
 * listener on `nil` and otherwise passes the slot to `dmScript::CreateCallback`,
 * which raises unless it is a function: an absent slot is not `nil`, so the
 * callback must be passed and may be `nil`.
 *
 * Every listener entry passes the Rive callback dispatch check before it lands
 * or changes. In the vendored `script_rive_listeners.cpp`, read every `on*`
 * handler of the class its `listener` global instantiates (`script_rive.cpp`).
 * An event is listed exactly when its handler calls `SetupCallback` and
 * `InvokeCallback`, by the `dmHashString64` id it passes; `event` is `hash`
 * because `SetupCallback` pushes it with `dmScript::PushHash`. `data` lists
 * exactly the fields the listed handlers set with `lua_setfield(L, -2, ...)`,
 * including those set by the `Push*` helpers they call, each typed as pushed.
 * The `callback` slot's doc is `RIVE_LISTENER_CALLBACK`, which names no event,
 * and the setter's description names no event outside the list. No test
 * performs it.
 */
function riveListener(listener: RiveListener): ScriptApiAddition {
  const [first] = listener.events;
  const eventDoc =
    first === undefined
      ? "Rive `13.1.0` calls this callback for no event."
      : `${listener.events.length === 1 ? "The event" : "One of"} ${listener.events
          .map((event) => `\`${event}\``)
          .join(", ")}, as a hash: compare it with \`hash("${first}")\`, not a string.`;
  const data = slot("data", ["table"], "The fields the event sets.");
  return {
    kind: "add",
    sources: [RIVE],
    surfaces: [RIVE_SURFACE],
    name: listener.name,
    description: listener.description,
    calls: [
      {
        parameters: [
          {
            ...slot("callback", ["function(self, event, data)", "nil"], RIVE_LISTENER_CALLBACK),
            fields: [
              slot("self", ["object"], "The calling script instance."),
              slot("event", ["hash"], eventDoc),
              listener.data.length === 0 ? data : { ...data, fields: listener.data },
            ],
          },
        ],
        returnvalues: [],
      },
    ],
    binding: {
      registered: listener.registered,
      body: [`return SetListenerCallback(L, &${listener.listener});`],
    },
  };
}

const RIVE_UNCALLED = "Rive `13.1.0` stores the callback but calls it for no event.";

const RIVE_LISTENER_CALLBACK =
  "The function to store as this listener, or `nil` to clear the stored one. Pass one or the other: leaving the argument out raises an error.";

/**
 * Elements whose `.script_api` names a function the extension's C++ never
 * registers, or misstates its slots. A replace entry puts what the C++
 * registers in the element's place; a drop entry, for a function the C++ does
 * not register under any name, leaves it out. An entry applies only to an
 * element whose `scriptApiSignature` equals one of its pins, so it goes inert
 * once upstream documents the element differently. An add entry declares a
 * function the C++ registers that the doc omits, and applies only to a doc whose
 * `scriptApiSurface` equals one of its pins.
 *
 * Every replace or add entry passes the binding signature review before it
 * lands or changes. Read the C function `binding.registered` binds and every
 * helper it hands a slot to or pushes through. Check against `calls` each
 * parameter's type, whether a call may leave it out (`is_optional`, or a second
 * call), whether it may be `nil` (a `nil` type), and the values pushed on every
 * return path, a path that pushes nothing included. No test performs it.
 */
export const SCRIPT_API_CORRECTIONS: readonly ScriptApiCorrection[] = [
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.begin_drag_drop_source(flags: number) -> (result: boolean)"],
    name: "imgui.begin_dragdrop_source",
    calls: [
      {
        parameters: [slot("flags", ["number"], DRAG_DROP_FLAGS, true)],
        returnvalues: [
          slot(
            "result",
            ["boolean"],
            "`true` while the last item is dragged; then call `imgui.set_dragdrop_payload` and `imgui.end_dragdrop_source`.",
          ),
        ],
      },
    ],
    binding: {
      registered: '{"begin_dragdrop_source", imgui_BeginDragDropSource}',
      body: ["if (lua_isnumber(L, 1))"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.end_drag_drop_source() -> ()"],
    name: "imgui.end_dragdrop_source",
    calls: [
      {
        parameters: [],
        returnvalues: [],
      },
    ],
    binding: { registered: '{"end_dragdrop_source", imgui_EndDragDropSource}', body: [] },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.begin_drag_drop_target() -> (result: boolean)"],
    name: "imgui.begin_dragdrop_target",
    calls: [
      {
        parameters: [],
        returnvalues: [
          slot(
            "result",
            ["boolean"],
            "`true` while a payload is dragged over the last item; then call `imgui.accept_dragdrop_payload` and `imgui.end_dragdrop_target`.",
          ),
        ],
      },
    ],
    binding: { registered: '{"begin_dragdrop_target", imgui_BeginDragDropTarget}', body: [] },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.end_drag_drop_target() -> ()"],
    name: "imgui.end_dragdrop_target",
    calls: [
      {
        parameters: [],
        returnvalues: [],
      },
    ],
    binding: { registered: '{"end_dragdrop_target", imgui_EndDragDropTarget}', body: [] },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.set_drag_drop_payload(type: string, payload: string) -> (result: boolean)"],
    name: "imgui.set_dragdrop_payload",
    calls: [
      {
        parameters: [
          slot("type", ["string"], "The payload type, a name of at most 32 characters."),
          slot("payload", ["string"], "The payload data."),
        ],
        returnvalues: [
          slot("result", ["boolean"], "`true` once a target has accepted the payload."),
        ],
      },
    ],
    binding: { registered: '{"set_dragdrop_payload", imgui_SetDragDropPayload}', body: [] },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.accept_drag_drop_payload(type: string, flags: number) -> (payload: string)"],
    name: "imgui.accept_dragdrop_payload",
    calls: [
      {
        parameters: [
          slot("type", ["string"], "The payload type to accept."),
          slot("flags", ["number"], DRAG_DROP_FLAGS, true),
        ],
        returnvalues: [
          slot(
            "payload",
            ["string", "nil"],
            "The payload data, or `nil` when no payload of `type` was dropped on the target.",
          ),
        ],
      },
    ],
    binding: {
      registered: '{"accept_dragdrop_payload", imgui_AcceptDragDropPayload}',
      body: ["if (lua_isnumber(L, 2))", "lua_pushnil(L);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.text_get_size(text: string, font_size: number, fontid?: number) -> (width: number, height: number)",
      "imgui.text_getsize(text: string, font_size: number, fontid?: number) -> (width: number, height: number)",
    ],
    name: "imgui.text_getsize",
    calls: [
      { parameters: TEXT_GETSIZE_TEXT, returnvalues: TEXT_GETSIZE_SIZE },
      {
        parameters: [
          ...TEXT_GETSIZE_TEXT,
          slot(
            "fontid",
            ["number"],
            "The font to measure it with; the call without it measures with font 0.",
          ),
        ],
        returnvalues: TEXT_GETSIZE_SIZE,
      },
    ],
    binding: {
      registered: '{"text_getsize", imgui_TextGetSize}',
      body: ["if(argc > 2)", "fontid = luaL_checkinteger(L, 3);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14],
    upstream: ["imgui.draw_progress_bar(progress: number, xsize: number, ysize: number) -> ()"],
    name: "imgui.draw_progress",
    calls: [
      {
        parameters: [
          slot("progress", ["number"], "The filled fraction, from `0` to `1`."),
          slot("xsize", ["number"], "The bar's width."),
          slot("ysize", ["number"], "The bar's height."),
        ],
        returnvalues: [],
      },
    ],
    binding: { registered: '{"draw_progress", imgui_DrawProgressBar}', body: [] },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.want_capture_mouse() -> ()", "imgui.want_mouse_input() -> ()"],
    name: "imgui.want_mouse_input",
    calls: [
      {
        parameters: [],
        returnvalues: [
          slot(
            "want_mouse",
            ["boolean"],
            "`true` when imgui uses the mouse input, so the game should not.",
          ),
        ],
      },
    ],
    binding: {
      registered: '{"want_mouse_input", imgui_WantCaptureMouse}',
      body: ["lua_pushboolean(L, io.WantCaptureMouse);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.want_capture_keyboard() -> ()", "imgui.want_keyboard_input() -> ()"],
    name: "imgui.want_keyboard_input",
    calls: [
      {
        parameters: [],
        returnvalues: [
          slot(
            "want_keyboard",
            ["boolean"],
            "`true` when imgui uses the keyboard input, so the game should not.",
          ),
        ],
      },
    ],
    binding: {
      registered: '{"want_keyboard_input", imgui_WantCaptureKeyboard}',
      body: ["lua_pushboolean(L, io.WantCaptureKeyboard);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.want_capture_text() -> ()", "imgui.want_text_input() -> ()"],
    name: "imgui.want_text_input",
    calls: [
      {
        parameters: [],
        returnvalues: [
          slot("want_text", ["boolean"], "`true` while an imgui text field takes text input."),
        ],
      },
    ],
    binding: {
      registered: '{"want_text_input", imgui_WantCaptureText}',
      body: ["lua_pushboolean(L, io.WantTextInput);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.begin_child(title: string, width: number, border: number, flags: number) -> (result: bool)",
    ],
    name: "imgui.begin_child",
    calls: [
      {
        parameters: [
          slot("title", ["string"], "The child window's id."),
          slot("width", ["number"], "The child window's width."),
          slot("height", ["number"], "The child window's height."),
          slot("border", ["number"], "`1` draws a border; none when left out.", true),
          imguiFlags("ImGuiWindowFlags"),
        ],
        returnvalues: [
          slot(
            "result",
            ["boolean"],
            "`true` when the child window is visible; call `imgui.end_child` either way.",
          ),
        ],
      },
    ],
    binding: {
      registered: '{"begin_child", imgui_BeginChild}',
      body: [
        "float height = luaL_checknumber(L, 3);",
        "if (lua_isnumber(L, 4)) border = luaL_checkinteger(L, 4) == 1;",
        "if (lua_isnumber(L, 5)) flags = luaL_checknumber(L, 5);",
        "lua_pushboolean(L, result);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.begin_popup(id: string, flags: number) -> (result: boolean)"],
    name: "imgui.begin_popup",
    calls: [
      {
        parameters: [
          slot("id", ["string"], "The id `imgui.open_popup` opened the popup with."),
          imguiFlags("ImGuiWindowFlags"),
        ],
        returnvalues: [IMGUI_POPUP_OPEN],
      },
    ],
    binding: {
      registered: '{"begin_popup", imgui_BeginPopup}',
      body: [
        "const char* id = luaL_checkstring(L, 1);",
        "if (lua_isnumber(L, 2)) flags = luaL_checknumber(L, 2);",
        "lua_pushboolean(L, result);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.begin_popup_context_item(id: string) -> (result: boolean)"],
    name: "imgui.begin_popup_context_item",
    calls: [
      { parameters: [], returnvalues: [IMGUI_POPUP_OPEN] },
      {
        parameters: [
          slot("id", ["string"], "The popup's id; the call without it uses the last item's id."),
        ],
        returnvalues: [IMGUI_POPUP_OPEN],
      },
    ],
    binding: {
      registered: '{"begin_popup_context_item", imgui_BeginPopupContextItem}',
      body: [
        "int stack = lua_gettop(L);",
        "if(stack == 1){",
        "const char* id = luaL_checkstring(L, 1);",
        "bool result = ImGui::BeginPopupContextItem();",
        "lua_pushboolean(L, result);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.begin_popup_modal(id: string, flags: number) -> (result: boolean)"],
    name: "imgui.begin_popup_modal",
    calls: [
      {
        parameters: [
          slot(
            "id",
            ["string"],
            "The id `imgui.open_popup` opened the popup with, which is also its title.",
          ),
          imguiFlags("ImGuiWindowFlags"),
        ],
        returnvalues: [IMGUI_POPUP_OPEN],
      },
    ],
    binding: {
      registered: '{"begin_popup_modal", imgui_BeginPopupModal}',
      body: [
        "const char* name = luaL_checkstring(L, 1);",
        "if (lua_isnumber(L, 2)) flags = luaL_checknumber(L, 2);",
        "lua_pushboolean(L, result);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.begin_tab_bar() -> ()"],
    name: "imgui.begin_tab_bar",
    calls: [
      {
        parameters: [slot("id", ["string"], "The tab bar's id.")],
        returnvalues: [
          slot(
            "open",
            ["boolean"],
            "`true` when the tab bar is visible; then call `imgui.end_tab_bar`.",
          ),
        ],
      },
    ],
    binding: {
      registered: '{"begin_tab_bar", imgui_BeginTabBar}',
      body: ["const char* id = luaL_checkstring(L, 1);", "lua_pushboolean(L, result);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.begin_tab_item() -> ()"],
    name: "imgui.begin_tab_item",
    calls: [
      {
        parameters: [
          slot("label", ["string"], "The tab's label."),
          slot(
            "open",
            ["boolean"],
            "A boolean shows a close button, and `false` hides the tab; no close button when left out.",
            true,
          ),
          imguiFlags("ImGuiTabItemFlags"),
        ],
        returnvalues: [
          slot(
            "selected",
            ["boolean"],
            "`true` while the tab is selected; then call `imgui.end_tab_item`.",
          ),
          slot("open", ["boolean"], "`false` once the user clicks the tab's close button."),
        ],
      },
    ],
    binding: {
      registered: '{"begin_tab_item", imgui_BeginTabItem}',
      body: [
        "const char* label = luaL_checkstring(L, 1);",
        "if (lua_isboolean(L, 2))",
        "if (lua_isnumber(L, 3))",
        "lua_pushboolean(L, result);",
        "lua_pushboolean(L, open);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.begin_window(title: string, is_open: boolean, flags: number) -> (result: bool, is_open: bool)",
    ],
    name: "imgui.begin_window",
    calls: [
      {
        parameters: [
          slot("title", ["string"], "The window's title, which also identifies it."),
          slot(
            "is_open",
            ["boolean"],
            "`true` shows a close button; `false` or leaving it out shows none.",
            true,
          ),
          imguiFlags("ImGuiWindowFlags"),
        ],
        returnvalues: [
          slot(
            "result",
            ["boolean"],
            "`false` while the window is collapsed or hidden; call `imgui.end_window` either way.",
          ),
          slot("is_open", ["boolean"], "`false` once the user clicks the close button."),
        ],
      },
    ],
    binding: {
      registered: '{"begin_window", imgui_Begin}',
      body: [
        "if (lua_isboolean(L, 2) && lua_toboolean(L, 2))",
        "if (lua_isnumber(L, 3))",
        "lua_pushboolean(L, result);",
        "lua_pushboolean(L, is_open);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.button(text: string, width?: number, height?: number) -> (pushed: boolean)"],
    name: "imgui.button",
    calls: imguiSizedButton(
      slot("text", ["string"], "The button's label."),
      "The button's width; the call without a size fits the button to its label.",
      "The button's height.",
    ),
    binding: { registered: '{"button", imgui_Button}', body: IMGUI_SIZED_BUTTON_BODY },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.button_arrow(label: string, direction: number) -> (pushed: bool)"],
    name: "imgui.button_arrow",
    calls: [
      {
        parameters: [
          slot("label", ["string"], "The button's id."),
          slot("direction", ["number"], "An `imgui.DIR_*` direction for the arrow."),
        ],
        returnvalues: [IMGUI_PUSHED],
      },
    ],
    binding: {
      registered: '{"button_arrow", imgui_ButtonArrow}',
      body: ["lua_pushboolean(L, pushed);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.button_image(texture_id: number, width?: number, height?: number) -> (pushed: boolean)",
    ],
    name: "imgui.button_image",
    calls: imguiSizedButton(
      IMGUI_IMAGE_ID,
      "The image's width; the call without a size draws it `0` by `0`.",
      "The image's height.",
    ),
    binding: { registered: '{"button_image", imgui_ButtonImage}', body: IMGUI_SIZED_BUTTON_BODY },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.collapsing_header(label: string, visible: boolean, flags: number) -> (open: bool)",
    ],
    name: "imgui.collapsing_header",
    calls: [
      { parameters: [COLLAPSING_HEADER_LABEL], returnvalues: [COLLAPSING_HEADER_OPEN] },
      {
        parameters: [COLLAPSING_HEADER_LABEL, COLLAPSING_HEADER_VISIBLE],
        returnvalues: [COLLAPSING_HEADER_OPEN],
      },
      {
        parameters: [
          COLLAPSING_HEADER_LABEL,
          COLLAPSING_HEADER_VISIBLE,
          slot("flags", ["number"], "`ImGuiTreeNodeFlags` bits."),
        ],
        returnvalues: [COLLAPSING_HEADER_OPEN],
      },
    ],
    binding: {
      registered: '{"collapsing_header", imgui_CollapsingHeader}',
      body: [
        "if (argc >= 2)",
        "if (lua_isboolean(L, 2))",
        "else if (!lua_isnil(L, 2))",
        "if (argc >= 3)",
        "flags = luaL_checkint(L, 3);",
        "lua_pushboolean(L, result);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.color_edit4(label: string, color: vec4, flags: number) -> ()"],
    name: "imgui.color_edit4",
    calls: [
      {
        parameters: [
          IMGUI_LABEL,
          slot(
            "color",
            ["vector4"],
            "The color to edit, as red, green, blue and alpha; the call writes the edit back into it.",
          ),
          imguiFlags("ImGuiColorEditFlags"),
        ],
        returnvalues: [],
      },
    ],
    binding: {
      registered: '{"color_edit4", imgui_ColorEdit4}',
      body: [
        "dmVMath::Vector4* color = dmScript::CheckVector4(L, 2);",
        "if (lua_isnumber(L, 3))",
        "return 0;",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.drag_float(label: string, value: number, speed: number, min: number, max: number, precision: number) -> (value: number)",
    ],
    name: "imgui.drag_float",
    calls: [
      imguiChangedCall(
        [
          IMGUI_LABEL,
          ...imguiShown(["value"]),
          slot("speed", ["number"], "How much the value changes per pixel dragged."),
          IMGUI_MIN,
          IMGUI_MAX,
          IMGUI_PRECISION,
        ],
        ["value"],
      ),
    ],
    binding: {
      registered: '{"drag_float", imgui_DragFloat}',
      body: [
        "if (lua_isnumber(L, 6))",
        "lua_pushboolean(L, changed);",
        "lua_pushnumber(L, value);",
        "lua_pushnil(L);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.font_add_ttf_data(ttf_data: string, font_size: number, font_pixels: number, glyph_ranges: string) -> (font_index: number)",
      "imgui.font_add_ttf_data(ttf_data: string, data_size: number, font_size: number, font_pixels: number, glyph_ranges: number) -> (font_index: number)",
    ],
    name: "imgui.font_add_ttf_data",
    calls: [
      {
        parameters: [
          slot("ttf_data", ["string"], "The contents of a TTF font file."),
          slot("data_size", ["number"], "The number of bytes of `ttf_data` to load."),
          slot("font_size", ["number"], "Required but unused; `font_pixels` sets the size."),
          slot("font_pixels", ["number"], "The font's size in pixels."),
          IMGUI_GLYPH_RANGES,
        ],
        returnvalues: [IMGUI_FONT_INDEX],
      },
    ],
    binding: {
      registered: '{"font_add_ttf_data", imgui_FontAddTTFData}',
      body: [
        "int ttf_data_size = luaL_checknumber(L, 2);",
        "float font_size = luaL_checknumber(L, 3);",
        "int font_pixels = luaL_checknumber(L, 4);",
        "const ImWchar* glyph_ranges = LuaToGlyphRanges(L, 5);",
        "lua_pushinteger(L, index);",
        "lua_pushnil(L);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.font_add_ttf_file(filename: string, font_size: number, glyph_ranges: string) -> (font_index: number)",
    ],
    name: "imgui.font_add_ttf_file",
    calls: [
      {
        parameters: [
          slot("filename", ["string"], "The path of a TTF font file on disk."),
          slot("font_size", ["number"], "The font's size in pixels."),
          IMGUI_GLYPH_RANGES,
        ],
        returnvalues: [IMGUI_FONT_INDEX],
      },
    ],
    binding: {
      registered: '{"font_add_ttf_file", imgui_FontAddTTFFile}',
      body: [
        "const ImWchar* glyph_ranges = LuaToGlyphRanges(L, 3);",
        "lua_pushinteger(L, index);",
        "lua_pushnil(L);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.get_frame_height() -> ()"],
    name: "imgui.get_frame_height",
    calls: [
      {
        parameters: [],
        returnvalues: [
          slot(
            "height",
            ["number"],
            "The height of a framed widget, such as a button or an input.",
          ),
        ],
      },
    ],
    binding: {
      registered: '{"get_frame_height", imgui_GetFrameHeight}',
      body: ["lua_pushnumber(L, ImGui::GetFrameHeight());"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_3_1],
    upstream: ["imgui.get_mouse_pos() -> ()"],
    name: "imgui.get_mouse_pos",
    calls: [
      {
        parameters: [],
        returnvalues: [
          slot("x", ["number"], "The mouse's x position, in screen pixels."),
          slot("y", ["number"], "The mouse's y position, in screen pixels."),
        ],
      },
    ],
    binding: {
      registered: '{"get_mouse_pos", imgui_GetMousePos}',
      body: ["lua_pushnumber(L, pos.x);", "lua_pushnumber(L, pos.y);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_3_1],
    upstream: ["imgui.get_scroll_max_y() -> ()"],
    name: "imgui.get_scroll_max_y",
    calls: [
      {
        parameters: [],
        returnvalues: [
          slot("max_y", ["number"], "The largest vertical scroll offset of the current window."),
        ],
      },
    ],
    binding: {
      registered: '{"get_scroll_max_y", imgui_GetScrollMaxY}',
      body: ["lua_pushnumber(L, ImGui::GetScrollMaxY());"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_3_1],
    upstream: ["imgui.get_scroll_y() -> ()"],
    name: "imgui.get_scroll_y",
    calls: [
      {
        parameters: [],
        returnvalues: [slot("y", ["number"], "The vertical scroll offset of the current window.")],
      },
    ],
    binding: {
      registered: '{"get_scroll_y", imgui_GetScrollY}',
      body: ["lua_pushnumber(L, ImGui::GetScrollY());"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.image_get(texture_id: number) -> (texture_id: number, width: number, Image: height)",
    ],
    name: "imgui.image_get",
    calls: [
      {
        parameters: [IMGUI_IMAGE_ID],
        returnvalues: [
          slot(
            "texture_id",
            ["number", "nil"],
            "The texture id, or `nil` when no loaded image has it.",
          ),
          slot(
            "width",
            ["number", "nil"],
            "The image's width, or `nil` when no loaded image has the id.",
          ),
          slot(
            "height",
            ["number", "nil"],
            "The image's height, or `nil` when no loaded image has the id.",
          ),
        ],
      },
    ],
    binding: {
      registered: '{"image_get", imgui_ImageGet}',
      body: [
        "lua_pushinteger(L, image.tid);",
        "lua_pushinteger(L, image.w);",
        "lua_pushinteger(L, image.h);",
        "lua_pushnil(L);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.image_load(filename: string) -> (texture_id: number, width: number, height: number)",
    ],
    name: "imgui.image_load",
    calls: [
      {
        parameters: [
          slot(
            "filename",
            ["string"],
            "The image file to load. A name already loaded returns that image without reading the file again.",
          ),
        ],
        returnvalues: IMGUI_LOADED_IMAGE,
      },
    ],
    binding: {
      registered: '{"image_load", imgui_ImageLoad}',
      body: [
        "image.data = stbi_load(filename, &image.w, &image.h, NULL, STBI_rgb_alpha);",
        "if (!imgui_ImageInternalLoad(filename, &image))",
        "lua_pushnil(L);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.image_load_data(filename: string, data: string, data_length: number) -> (texture_id: number, width: number, height: number)",
    ],
    name: "imgui.image_load_data",
    calls: [
      {
        parameters: [
          slot(
            "filename",
            ["string"],
            "The name to load the image under. A name already loaded returns that image without reading `data`.",
          ),
          slot("data", ["string"], "The encoded image bytes."),
          slot("data_length", ["number"], "How many bytes of `data` to decode."),
        ],
        returnvalues: IMGUI_LOADED_IMAGE,
      },
    ],
    binding: {
      registered: '{"image_load_data", imgui_ImageLoadData}',
      body: [
        "image.data = stbi_load_from_memory( strdata, lendata, &image.w, &image.h, NULL, STBI_rgb_alpha);",
        "if (!imgui_ImageInternalLoad(filename, &image))",
        "lua_pushnil(L);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.input_double(label: string, value: number, step: number, step_fast: number, precision_count: number, flags?: number) -> (changed: boolean, value: number)",
    ],
    name: "imgui.input_double",
    calls: [
      imguiChangedCall([IMGUI_LABEL, ...imguiShown(["value"]), ...IMGUI_INPUT_STEPS], ["value"]),
    ],
    binding: { registered: '{"input_double", imgui_InputDouble}', body: IMGUI_INPUT_STEPS_BODY },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.input_float(label: string, value: number, step: number, step_fast: number, precision_count: number, flags?: number) -> (changed: boolean, value: number)",
    ],
    name: "imgui.input_float",
    calls: [
      imguiChangedCall([IMGUI_LABEL, ...imguiShown(["value"]), ...IMGUI_INPUT_STEPS], ["value"]),
    ],
    binding: { registered: '{"input_float", imgui_InputFloat}', body: IMGUI_INPUT_STEPS_BODY },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.input_float3(label: string, v1: number, v2: number, v3: number) -> (v1: number, v2: number, v3: number)",
    ],
    name: "imgui.input_float3",
    calls: [imguiChangedCall([IMGUI_LABEL, ...imguiShown(["v1", "v2", "v3"])], ["v1", "v2", "v3"])],
    binding: {
      registered: '{"input_float3", imgui_InputFloat3}',
      body: ["lua_pushboolean(L, changed);", "lua_pushnumber(L, v[2]);", "lua_pushnil(L);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.input_float4(label: string, v1: number, v2: number, v3: number, v4: number) -> (v1: number, v2: number, v3: number, v4: number)",
    ],
    name: "imgui.input_float4",
    calls: [
      imguiChangedCall(
        [IMGUI_LABEL, ...imguiShown(["v1", "v2", "v3", "v4"])],
        ["v1", "v2", "v3", "v4"],
      ),
    ],
    binding: {
      registered: '{"input_float4", imgui_InputFloat4}',
      body: ["lua_pushboolean(L, changed);", "lua_pushnumber(L, v[3]);", "lua_pushnil(L);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.input_int(label: string, value: number, flags?: number) -> (changed: boolean, value: number)",
    ],
    name: "imgui.input_int",
    calls: [imguiChangedCall([IMGUI_LABEL, ...imguiShown(["value"])], ["value"])],
    binding: {
      registered: '{"input_int", imgui_InputInt}',
      body: [
        "int value = luaL_checkinteger(L, 2);",
        "bool changed = ImGui::InputInt(label, &value);",
        "lua_pushinteger(L, value);",
        "lua_pushnil(L);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.input_int2(label: string, v1: number, v2: number) -> (v1: number, v2: number)",
    ],
    name: "imgui.input_int2",
    calls: [imguiChangedCall([IMGUI_LABEL, ...imguiShown(["v1", "v2"])], ["v1", "v2"])],
    binding: {
      registered: '{"input_int2", imgui_InputInt2}',
      body: ["lua_pushboolean(L, changed);", "lua_pushnumber(L, v[1]);", "lua_pushnil(L);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.input_int4(label: string, v1: number, v2: number, v3: number, v4: number) -> (v1: number, v2: number, v3: number, v4: number)",
    ],
    name: "imgui.input_int4",
    calls: [
      imguiChangedCall(
        [IMGUI_LABEL, ...imguiShown(["v1", "v2", "v3", "v4"])],
        ["v1", "v2", "v3", "v4"],
      ),
    ],
    binding: {
      registered: '{"input_int4", imgui_InputInt4}',
      body: ["lua_pushboolean(L, changed);", "lua_pushnumber(L, v[3]);", "lua_pushnil(L);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.input_text(label: string, text: string, flags?: number) -> (changed: boolean, text: string)",
    ],
    name: "imgui.input_text",
    calls: [
      {
        parameters: [
          IMGUI_LABEL,
          slot("text", ["string"], "The text the field shows."),
          imguiFlags("ImGuiInputTextFlags"),
        ],
        returnvalues: [
          slot("changed", ["boolean"], "`true` when the user changed the text this frame."),
          slot("text", ["string", "nil"], "The edited text when `changed` is `true`, else `nil`."),
        ],
      },
    ],
    binding: {
      registered: '{"input_text", imgui_InputText}',
      body: [
        "bool changed = ImGui::InputText(label, g_imgui_TextBuffer, TEXTBUFFER_SIZE, flags);",
        "lua_pushstring(L, g_imgui_TextBuffer);",
        "lua_pushnil(L);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.is_item_clicked() -> (clicked: boolean)"],
    name: "imgui.is_item_clicked",
    calls: [
      {
        parameters: [IMGUI_MOUSE_BUTTON],
        returnvalues: [
          slot("clicked", ["boolean"], "`true` on the frame `button` clicks the last item."),
        ],
      },
    ],
    binding: {
      registered: '{"is_item_clicked", imgui_IsItemClicked}',
      body: ["uint32_t button = luaL_checknumber(L, 1);", "lua_pushboolean(L, clicked);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.is_item_double_clicked() -> (double_clicked: boolean)"],
    name: "imgui.is_item_double_clicked",
    calls: [
      {
        parameters: [IMGUI_MOUSE_BUTTON],
        returnvalues: [
          slot(
            "double_clicked",
            ["boolean"],
            "`true` on the frame `button` double-clicks the last item.",
          ),
        ],
      },
    ],
    binding: {
      registered: '{"is_item_double_clicked", imgui_IsItemDoubleClicked}',
      body: [
        "uint32_t button = luaL_checknumber(L, 1);",
        "lua_pushboolean(L, clicked && double_clicked);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_3_1],
    upstream: ["imgui.is_mouse_down() -> ()"],
    name: "imgui.is_mouse_down",
    calls: [
      {
        parameters: [IMGUI_MOUSE_BUTTON],
        returnvalues: [slot("down", ["boolean"], "`true` while `button` is held down.")],
      },
    ],
    binding: {
      registered: '{"is_mouse_down", imgui_IsMouseDown}',
      body: ["uint32_t button = luaL_checknumber(L, 1);", "lua_pushboolean(L, down);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.is_window_appearing() -> (result: bool)"],
    name: "imgui.is_window_appearing",
    calls: [
      {
        parameters: [],
        returnvalues: [
          slot("result", ["boolean"], "`true` on the frame the current window appears."),
        ],
      },
    ],
    binding: {
      registered: '{"is_window_appearing", imgui_IsWindowAppearing}',
      body: ["lua_pushboolean(L, appearing);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.is_window_focused(flags: number) -> (focused: boolean)"],
    name: "imgui.is_window_focused",
    calls: [
      {
        parameters: [imguiFlags("ImGuiFocusedFlags")],
        returnvalues: [slot("focused", ["boolean"], "`true` while the current window has focus.")],
      },
    ],
    binding: {
      registered: '{"is_window_focused", imgui_IsWindowFocused}',
      body: [
        "if (lua_isnumber(L, 1))",
        "flags = luaL_checkint(L, 1);",
        "lua_pushboolean(L, focused);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.is_window_hovered() -> (result: bool)"],
    name: "imgui.is_window_hovered",
    calls: [
      {
        parameters: [],
        returnvalues: [
          slot("result", ["boolean"], "`true` while the mouse is over the current window."),
        ],
      },
    ],
    binding: {
      registered: '{"is_window_hovered", imgui_IsWindowHovered}',
      body: ["lua_pushboolean(L, hovered);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.open_popup(id: string, flags: number) -> (result: boolean)"],
    name: "imgui.open_popup",
    calls: [
      {
        parameters: [
          slot("id", ["string"], "The id of the popup to open."),
          imguiFlags("ImGuiPopupFlags"),
        ],
        returnvalues: [],
      },
    ],
    binding: {
      registered: '{"open_popup", imgui_OpenPopup}',
      body: ["if (lua_isnumber(L, 2)) flags = luaL_checknumber(L, 2);", "return 0;"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.pop_style_color(count: number) -> ()"],
    name: "imgui.pop_style_color",
    calls: [
      {
        parameters: [
          slot(
            "count",
            ["number"],
            "How many of the colors `imgui.push_style_color` pushed to pop; `1` when left out.",
            true,
          ),
        ],
        returnvalues: [],
      },
    ],
    binding: {
      registered: '{"pop_style_color", imgui_PopStyleColor}',
      body: [
        "if (lua_isnumber(L, 1))",
        "count = luaL_checkint(L, 1);",
        "ImGui::PopStyleColor(count);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.pop_style_var(count: number) -> ()"],
    name: "imgui.pop_style_var",
    calls: [
      {
        parameters: [
          slot(
            "count",
            ["number"],
            "How many of the style variables `imgui.push_style_var` pushed to pop; `1` when left out.",
            true,
          ),
        ],
        returnvalues: [],
      },
    ],
    binding: {
      registered: '{"pop_style_var", imgui_PopStyleVar}',
      body: [
        "if (lua_isnumber(L, 1))",
        "count = luaL_checkint(L, 1);",
        "ImGui::PopStyleVar(count);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.push_style_var(style_var: number, value: None) -> ()"],
    name: "imgui.push_style_var",
    calls: [
      {
        parameters: [
          slot(
            "style_var",
            IMGUI_SCALAR_STYLE_VARS,
            "An `imgui.STYLEVAR_*` style variable that holds one value, such as `imgui.STYLEVAR_ALPHA`.",
          ),
          slot("value", ["number"], "The style variable's value."),
        ],
        returnvalues: [],
      },
      {
        parameters: [
          slot(
            "style_var",
            IMGUI_VECTOR_STYLE_VARS,
            "An `imgui.STYLEVAR_*` style variable that holds two values, such as `imgui.STYLEVAR_WINDOWPADDING`.",
          ),
          slot("value", ["vector3"], "A `vmath.vector3` whose x and y set the two values."),
        ],
        returnvalues: [],
      },
    ],
    binding: {
      registered: '{"push_style_var", imgui_PushStyleVar}',
      body: [
        "case ImGuiStyleVar_Alpha:",
        "float val_float = luaL_checknumber(L, 2);",
        "case ImGuiStyleVar_WindowPadding:",
        "dmVMath::Vector3* val_vec3 = dmScript::CheckVector3(L, 2);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_3_1],
    upstream: ["imgui.render_to_texture() -> ()"],
    name: "imgui.render_to_texture",
    calls: [
      {
        parameters: [],
        returnvalues: [
          slot(
            "texture",
            ["number"],
            "The texture handle to bind with `render.enable_texture`, or `0` when nothing was drawn since the last render.",
          ),
        ],
      },
    ],
    binding: {
      registered: '{"render_to_texture", imgui_RenderToTexture}',
      body: ["lua_pushnumber(L, (double) texture);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.set_next_window_collapsed(collapsed: boolean, cond: number) -> ()"],
    name: "imgui.set_next_window_collapsed",
    calls: [
      {
        parameters: [
          slot("collapsed", ["boolean"], "`true` collapses the next window; `false` expands it."),
          IMGUI_COND,
        ],
        returnvalues: [],
      },
    ],
    binding: {
      registered: '{"set_next_window_collapsed", imgui_SetNextWindowCollapsed}',
      body: [
        "bool collapsed = lua_toboolean(L, 1);",
        "if (lua_isnumber(L, 2))",
        "cond = luaL_checkint(L, 2);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_3_1],
    upstream: ["imgui.set_next_window_content_size() -> ()"],
    name: "imgui.set_next_window_content_size",
    calls: [
      {
        parameters: [
          slot("width", ["number"], "The next window's content width."),
          slot("height", ["number"], "The next window's content height."),
        ],
        returnvalues: [],
      },
    ],
    binding: {
      registered: '{"set_next_window_content_size", imgui_SetNextWindowContentSize}',
      body: [
        "float width  = (float)luaL_checknumber(L, 1);",
        "float height = (float)luaL_checknumber(L, 2);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.set_next_window_pos(x: number, y: number, cond: number, pivot_x: number, pivot_y: number) -> ()",
    ],
    name: "imgui.set_next_window_pos",
    calls: [
      {
        parameters: [
          slot("x", ["number"], "The next window's horizontal position."),
          slot("y", ["number"], "The next window's vertical position."),
          IMGUI_COND,
          slot(
            "pivot_x",
            ["number"],
            "The fraction of the window's width placed at `x`: `0` its left edge, `0.5` its center; `0` when left out. Read only with `pivot_y`.",
            true,
          ),
          slot(
            "pivot_y",
            ["number"],
            "The fraction of the window's height placed at `y`: `0` its top edge, `0.5` its center; `0` when left out. Read only with `pivot_x`.",
            true,
          ),
        ],
        returnvalues: [],
      },
    ],
    binding: {
      registered: '{"set_next_window_pos", imgui_SetNextWindowPos}',
      body: [
        "float x = luaL_checknumber(L, 1);",
        "float y = luaL_checknumber(L, 2);",
        "if (lua_isnumber(L, 3))",
        "if (lua_isnumber(L, 4) && lua_isnumber(L, 5))",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_3_1],
    upstream: ["imgui.set_next_window_scroll() -> ()"],
    name: "imgui.set_next_window_scroll",
    calls: [
      {
        parameters: [
          slot("x", ["number"], "The next window's horizontal scroll offset."),
          slot("y", ["number"], "The next window's vertical scroll offset."),
        ],
        returnvalues: [],
      },
    ],
    binding: {
      registered: '{"set_next_window_scroll", imgui_SetNextWindowScroll}',
      body: [
        "float x = (float)luaL_checknumber(L, 1);",
        "float y = (float)luaL_checknumber(L, 2);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.set_next_window_size(width: number, height: number, cond: number) -> ()"],
    name: "imgui.set_next_window_size",
    calls: [
      {
        parameters: [
          slot("width", ["number"], "The next window's width."),
          slot("height", ["number"], "The next window's height."),
          IMGUI_COND,
        ],
        returnvalues: [],
      },
    ],
    binding: {
      registered: '{"set_next_window_size", imgui_SetNextWindowSize}',
      body: [
        "float width = luaL_checknumber(L, 1);",
        "float height = luaL_checknumber(L, 2);",
        "if (lua_isnumber(L, 3))",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_3_1],
    upstream: ["imgui.set_scroll_y() -> ()"],
    name: "imgui.set_scroll_y",
    calls: [
      {
        parameters: [
          slot("y", ["number"], "The vertical scroll offset to give the current window."),
        ],
        returnvalues: [],
      },
    ],
    binding: {
      registered: '{"set_scroll_y", imgui_SetScrollY}',
      body: ["float y = luaL_checknumber(L, 1);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.set_style(style: table) -> ()"],
    name: "imgui.set_style",
    calls: [
      {
        parameters: [
          slot(
            "style",
            ["table", "nil"],
            "The `ImGuiStyle` fields to set, keyed by field name such as `Alpha` or `WindowPadding`, or `nil` to change nothing. Leaving the argument out raises an error.",
          ),
        ],
        returnvalues: [],
      },
    ],
    binding: {
      registered: '{"set_style", imgui_SetStyle}',
      body: ["if (lua_isnil(L, 1)) {", "return 0;", "luaL_checktype(L, 1, LUA_TTABLE);"],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.slider_float(label: string, value: number, min: number, max: number, precision: number) -> (value: number)",
    ],
    name: "imgui.slider_float",
    calls: [
      imguiChangedCall(
        [IMGUI_LABEL, ...imguiShown(["value"]), IMGUI_MIN, IMGUI_MAX, IMGUI_PRECISION],
        ["value"],
      ),
    ],
    binding: {
      registered: '{"slider_float", imgui_SliderFloat}',
      body: [
        "if (lua_isnumber(L, 5))",
        "lua_pushboolean(L, changed);",
        "lua_pushnumber(L, value);",
        "lua_pushnil(L);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.slider_float3(label: string, value1: number, value2: number, value3: number, min: number, max: number, precision: number) -> (value1: number, value2: number, value3: number)",
    ],
    name: "imgui.slider_float3",
    calls: [
      imguiChangedCall(
        [
          IMGUI_LABEL,
          ...imguiShown(["value1", "value2", "value3"]),
          IMGUI_MIN,
          IMGUI_MAX,
          IMGUI_PRECISION,
        ],
        ["value1", "value2", "value3"],
      ),
    ],
    binding: {
      registered: '{"slider_float3", imgui_SliderFloat3}',
      body: [
        "if (lua_isnumber(L, 7))",
        "lua_pushboolean(L, changed);",
        "lua_pushnumber(L, v[2]);",
        "lua_pushnil(L);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: [
      "imgui.slider_float4(label: string, value1: number, value2: number, value3: number, value4: number, min: number, max: number, precision: number) -> (value1: number, value2: number, value3: number, value4: number)",
    ],
    name: "imgui.slider_float4",
    calls: [
      imguiChangedCall(
        [
          IMGUI_LABEL,
          ...imguiShown(["value1", "value2", "value3", "value4"]),
          IMGUI_MIN,
          IMGUI_MAX,
          IMGUI_PRECISION,
        ],
        ["value1", "value2", "value3", "value4"],
      ),
    ],
    binding: {
      registered: '{"slider_float4", imgui_SliderFloat4}',
      body: [
        "if (lua_isnumber(L, 8))",
        "lua_pushboolean(L, changed);",
        "lua_pushnumber(L, v[3]);",
        "lua_pushnil(L);",
      ],
    },
  },
  {
    kind: "replace",
    sources: [IMGUI_2_14, IMGUI_3_1],
    upstream: ["imgui.tree_node(text: string, flags: number) -> ()"],
    name: "imgui.tree_node",
    calls: [
      {
        parameters: [
          slot("text", ["string"], "The node's label."),
          imguiFlags("ImGuiTreeNodeFlags"),
        ],
        returnvalues: [
          slot(
            "open",
            ["boolean"],
            "`true` while the node is open. On `true`, call `imgui.tree_pop` after the node's contents, unless `flags` includes `imgui.TREENODE_NO_TREE_PUSH_ON_OPEN`, which opens the node without pushing it.",
          ),
        ],
      },
    ],
    binding: {
      registered: '{"tree_node", imgui_TreeNode}',
      body: ["if (lua_isnumber(L, 2))", "lua_pushboolean(L, result);"],
    },
  },
  {
    kind: "replace",
    sources: [ADPF],
    upstream: ["adpf.hint.initialize(target_fps_nanos: number) -> (available: boolean)"],
    name: "adpf.hint.init",
    calls: [
      {
        parameters: [
          slot("target_fps_nanos", ["number"], "The target frame time, in nanoseconds."),
        ],
        returnvalues: [
          slot(
            "available",
            ["boolean"],
            "`true` when the PerformanceHintManager API is available on the device.",
          ),
        ],
      },
    ],
    binding: {
      registered: '{"init", PerformanceHint_Init}',
      body: ["lua_pushboolean(L, available);"],
    },
  },
  {
    kind: "replace",
    sources: [ADPF],
    upstream: ["adpf.thermal.initialize(available: boolean) -> ()"],
    name: "adpf.thermal.init",
    calls: [
      {
        parameters: [],
        returnvalues: [
          slot(
            "available",
            ["number"],
            "`1` when the Thermal API is available on the device and `0` otherwise; both are truthy in Lua.",
          ),
        ],
      },
    ],
    binding: { registered: '{"init", Thermal_Init}', body: ["lua_pushnumber(L, available);"] },
  },
  {
    kind: "replace",
    sources: [MPEG],
    upstream: ["mpeg.open(video: buffer|string) -> (handle: number, err: string)"],
    name: "mpeg.open",
    calls: [
      {
        parameters: [
          slot(
            "video",
            ["buffer", "string"],
            "The video data: a string, or a buffer whose `data` stream holds it. Ownership of the buffer is not transferred.",
          ),
          // The C++ takes an explicit `nil` here but raises when the slot is left
          // out, so the slot carries a `nil` type without `is_optional`: it must be
          // passed and may be `nil`.
          slot(
            "options",
            ["table", "nil"],
            "The decoder options: `loop` and `audio`, each a boolean, or `nil` for none. Leaving it out raises once the data holds an MPEG stream.",
          ),
        ],
        returnvalues: [
          slot(
            "handle",
            ["number", "false"],
            "The video handle to use in later calls, or `false` when the data holds no MPEG video or audio stream.",
          ),
          slot(
            "err",
            ["string", "nil"],
            "`nil` when the video opened, else `No MPEG video or audio streams found`.",
          ),
        ],
      },
    ],
    binding: {
      registered: '{"open", Open}',
      body: [
        "CreateVideo(plm, 0x0, L, 2);",
        "lua_pushboolean(L, 0);",
        'lua_pushstring(L, "No MPEG video or audio streams found");',
        "PushVideo(L, video);",
        "lua_pushnil(L);",
      ],
    },
  },
  // proto's `Module_methods` registers the `_totext`/`_fromtext` pair for the
  // `testp2` messages only; its `.script_api` documents one for `testp3` too.
  protoDrop("proto.encode_testp3_scalars_totext(msg: table) -> (msg: string)"),
  protoDrop("proto.decode_testp3_scalars_fromtext(msg: string) -> (msg: table)"),
  protoDrop("proto.encode_testp3_outer_totext(msg: table) -> (msg: string)"),
  protoDrop("proto.decode_testp3_outer_fromtext(msg: string) -> (msg: table)"),
  protoDrop("proto.encode_testp3_basic_totext(msg: table) -> (msg: string)"),
  protoDrop("proto.decode_testp3_basic_fromtext(msg: string) -> (msg: table)"),
  protoDrop("proto.encode_testp3_container_totext(msg: table) -> (msg: string)"),
  protoDrop("proto.decode_testp3_container_fromtext(msg: string) -> (msg: table)"),
  protoDrop("proto.encode_testp3_oneof_totext(msg: table) -> (msg: string)"),
  protoDrop("proto.decode_testp3_oneof_fromtext(msg: string) -> (msg: table)"),
  {
    kind: "add",
    sources: [FUSION],
    surfaces: ["64077633bae49ec2"],
    name: "fusion.pop_log_event",
    description:
      "Takes the oldest Defold log message the extension has queued; debug messages are not queued. Returns `nil` for every value when the queue is empty.",
    calls: [
      {
        parameters: [],
        returnvalues: [
          slot(
            "message",
            ["string", "nil"],
            "The formatted log message, or `nil` when the queue is empty.",
          ),
          slot(
            "severity",
            ["number", "nil"],
            "Its log severity, or `nil` when the queue is empty.",
          ),
          slot("domain", ["string", "nil"], "Its log domain, or `nil` when the queue is empty."),
        ],
      },
    ],
    binding: {
      registered: '{ "pop_log_event", PopLogEvent }',
      body: [
        "lua_pushnil(L);",
        "lua_pushstring(L, event->m_FormattedString);",
        "lua_pushinteger(L, event->m_Severity);",
        "lua_pushstring(L, event->m_Domain);",
      ],
    },
  },
  {
    kind: "add",
    sources: [IAP],
    surfaces: ["8344d5c5c886c367"],
    name: "iap.process_pending_transactions",
    description:
      "Processes the transactions the store still holds as pending. Does nothing on HTML5.",
    calls: [{ parameters: [], returnvalues: [] }],
    binding: {
      registered: '{"process_pending_transactions", IAP_ProcessPendingTransactions}',
      body: ["return 0;"],
    },
  },
  {
    kind: "add",
    sources: [IMGUI_2_14, IMGUI_3_1],
    surfaces: ["cd117d2ffaebc442", "61db9e199a4232a4"],
    name: "imgui.image_free",
    description:
      "Frees a texture loaded with `imgui.image_load`. An id that names no loaded texture is ignored.",
    calls: [
      {
        parameters: [slot("texture_id", ["number"], "The texture id `imgui.image_load` returned.")],
        returnvalues: [],
      },
    ],
    binding: { registered: '{"image_free", imgui_ImageFree}', body: ["luaL_checkinteger(L, 1);"] },
  },
  {
    kind: "add",
    sources: [MPEG],
    surfaces: ["886e4081a55b356e"],
    name: "mpeg.stream",
    description:
      "Opens a video that decodes from its internal stream buffer, which `mpeg.write` fills.",
    calls: [
      {
        // The C++ takes an explicit `nil` here but raises when the slot is left
        // out, so the slot carries a `nil` type without `is_optional`: it must be
        // passed and may be `nil`.
        parameters: [
          slot(
            "options",
            ["table", "nil"],
            "The decoder options: `loop` and `audio`, each a boolean, or `nil` for none. Leaving it out raises.",
          ),
        ],
        returnvalues: [
          slot("handle", ["number"], "The video handle. Use in subsequent calls."),
          slot("err", ["nil"], "Always `nil`."),
        ],
      },
    ],
    binding: {
      registered: '{"stream", Stream}',
      body: ["CreateVideo(plm, streambuffer, L, 1);", "PushVideo(L, video);", "lua_pushnil(L);"],
    },
  },
  {
    kind: "add",
    sources: [REALTIME],
    surfaces: ["ad4ebe0e272cf931"],
    name: "realtime.join_random_room",
    description:
      "Joins a random room. `join_options` may set `custom_room_properties`, `max_players`, `matchmaking_mode`, `lobby_name`, `lobby_type`, `sql_lobby_filter` and `expected_users`.",
    calls: [
      {
        parameters: [
          slot(
            "join_options",
            ["table"],
            "The matchmaking options; when it is left out or not a table, the defaults apply.",
            true,
          ),
        ],
        returnvalues: [],
      },
    ],
    binding: {
      registered: '{ "join_random_room", JoinRandomRoom }',
      body: ["check_joinroomoptions(L, 1, &joinRoomOptions);", "return 0;"],
    },
  },
  {
    kind: "add",
    sources: [STEAM],
    surfaces: [STEAM_SURFACE],
    name: "steam.apps_is_subscribed_app",
    description: "Takes AppID and checks if the user is subscribed to a specified app.",
    calls: [
      {
        parameters: [slot("app_id", ["number"], "The app's AppID.")],
        returnvalues: [
          slot(
            "installed",
            ["boolean", "nil"],
            "`true` when the user is subscribed to the app; `nil` when Steam is not initialized.",
          ),
        ],
      },
    ],
    binding: {
      registered: '{ "apps_is_subscribed_app", SteamApps_IsSubscribedApp}',
      body: [
        "if (!g_SteamApps) return 0;",
        "luaL_checknumber(L, 1);",
        "lua_pushboolean(L, installed);",
      ],
    },
  },
  {
    kind: "add",
    sources: [STEAM],
    surfaces: [STEAM_SURFACE],
    name: "steam.user_stats_request_current_stats",
    description: "Does nothing except log that it is no longer needed.",
    calls: [{ parameters: [], returnvalues: [] }],
    binding: {
      registered: '{ "user_stats_request_current_stats", SteamUserStats_RequestCurrentStats }',
      body: ['dmLogInfo("SteamUserStats_RequestCurrentStats is no longer needed");', "return 0;"],
    },
  },
  onionInfo(
    "onion.get_symbol_groups_info",
    "Returns a new table the Onion runtime fills with the loaded symbol groups' info.",
    [],
    slot("symbol_groups", ["table"], "The symbol groups' info."),
    {
      registered: '{"get_symbol_groups_info",           GetSymbolGroupsInfo}',
      body: ["lua_newtable(L);", "Onion::Script_FillSymbolGroupsInfo(L);", "return 1;"],
    },
  ),
  onionInfo(
    "onion.get_entities_info",
    "Returns a new table the Onion runtime fills with the loaded entities' info.",
    [],
    slot("entities", ["table"], "The entities' info."),
    {
      registered: '{"get_entities_info",                GetEntitiesInfo}',
      body: ["lua_newtable(L);", "Onion::Script_FillEntitiesInfo(L);", "return 1;"],
    },
  ),
  onionInfo(
    "onion.get_animations_info",
    "Returns a new table the Onion runtime fills with the info of an entity's animations.",
    [slot("entity", ["string", "hash"], "Id of the entity.")],
    slot("animations", ["table"], "The entity's animations' info."),
    {
      registered: '{"get_animations_info",              GetAnimationsInfo}',
      body: [
        "dmhash_t hash_entity_name = dmScript::CheckHashOrString(L, 1);",
        "Onion::Script_FillAnimationsFromEntityInfo(L, hash_entity_name);",
        "return 1;",
      ],
    },
  ),
  onionInfo(
    "onion.get_current_frame_id",
    "Returns the id of the frame an Onion model shows.",
    [ONION_MODEL],
    slot("frame_id", ["number"], "The current frame id."),
    {
      registered: '{"get_current_frame_id",             GetCurrentFrameId}',
      body: [
        "dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);",
        "uint32_t result = Onion::ComponentGetCurrentFrameId(component);",
        "lua_pushinteger(L, result);",
      ],
    },
  ),
  onionInfo(
    "onion.get_number_frames",
    "Returns how many frames an Onion model has.",
    [ONION_MODEL],
    slot("frames", ["number"], "The number of frames."),
    {
      registered: '{"get_number_frames",                GetNumberFrames}',
      body: [
        "dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);",
        "uint32_t result = Onion::ComponentGetNumberFrames(component);",
        "lua_pushinteger(L, result);",
      ],
    },
  ),
  onionCommand(
    "onion.service.event_debug_draw_listner",
    "Registers the callback the Onion runtime calls to debug draw. Only the first call registers one; a later call logs an error and keeps it.",
    [slot("callback", ["function"], "The debug draw callback.")],
    {
      registered: '{"event_debug_draw_listner",    EventDebugDrawListner}',
      body: [
        'dmLogError("Callback event_debug_draw_listner already registered.");',
        "luaL_checktype(L, 1, LUA_TFUNCTION);",
        "return 0;",
      ],
    },
  ),
  onionCommand("onion.service.release_storage", "Releases the Onion runtime's storage.", [], {
    registered: '{"release_storage",             ReleaseStorage}',
    body: ["Onion::ReleaseStorage();", "return 0;"],
  }),
  onionCommand(
    "onion.service.load_symbol_group",
    "Loads a symbol group from a buffer's bytes. Nothing is loaded when the bytes cannot be read.",
    [slot("buffer", ["buffer"], "The symbol group data.")],
    {
      registered: '{"load_symbol_group",           LoadSymbolGroup}',
      body: [
        "dmBuffer::HBuffer buffer = dmScript::CheckBufferUnpack(L, 1);",
        "Onion::LoadSymbolGroupResource(UNKNOWN_FILENAME, data, size);",
        "return 0;",
      ],
    },
  ),
  onionCommand(
    "onion.service.load_anim",
    "Loads an animation from a buffer's bytes. Nothing is loaded when the bytes cannot be read.",
    [slot("buffer", ["buffer"], "The animation data.")],
    {
      registered: '{"load_anim",                   LoadAnim}',
      body: [
        "dmBuffer::HBuffer buffer = dmScript::CheckBufferUnpack(L, 1);",
        "Onion::LoadAnimResource(UNKNOWN_FILENAME, data, size);",
        "return 0;",
      ],
    },
  ),
  onionCommand(
    "onion.service.bind_atlas",
    "Binds an atlas to the Onion runtime.",
    [slot("atlas", ["string", "hash"], "The atlas name.")],
    {
      registered: '{"bind_atlas",                  BindAtlas}',
      body: [
        "dmhash_t hash_atlas_name = dmScript::CheckHashOrString(L, 1);",
        "Onion::BindAtlasResource(hash_atlas_name);",
        "return 0;",
      ],
    },
  ),
  onionCommand(
    "onion.service.set_frame_force",
    "Forces an Onion model to a frame.",
    [
      ONION_MODEL,
      slot("frame", ["number"], "The frame to force; `-1` when left out or not a number.", true),
    ],
    {
      registered: '{"set_frame_force",             SetFrameForce}',
      body: [
        "int32_t frame = -1;",
        "if (lua_isnumber(L, 2))",
        "Onion::ComponentSetFrameForce(component, frame);",
        "return 0;",
      ],
    },
  ),
  onionCommand(
    "onion.service.set_first_frame_force_all",
    "Sets the first-frame force on every Onion model.",
    [],
    {
      registered: '{"set_first_frame_force_all",   SetFirstFrameForceAll}',
      body: ["Onion::SetFirstFrameForceAllComponents();", "return 0;"],
    },
  ),
  onionCommand(
    "onion.service.unset_first_frame_force_all",
    "Clears the first-frame force on every Onion model.",
    [],
    {
      registered: '{"unset_first_frame_force_all", UnsetFirstFrameForceAll}',
      body: ["Onion::UnsetFirstFrameForceAllComponents();", "return 0;"],
    },
  ),
  onionInfo(
    "onion.service.get_statistics",
    "Returns a new table the Onion runtime fills with an entity's animation statistics at a frame.",
    [
      slot("entity", ["string", "hash"], "Id of the entity."),
      slot("animation", ["string", "hash"], "Id of the animation."),
      slot("frame", ["number"], "The frame; `0` when left out or not a number.", true),
    ],
    slot("statistics", ["table"], "The animation's statistics."),
    {
      registered: '{"get_statistics",              GetStatistics}',
      body: [
        "dmhash_t hash_entity_name    = dmScript::CheckHashOrString(L, 1);",
        "dmhash_t hash_animation_name = dmScript::CheckHashOrString(L, 2);",
        "if (lua_isnumber(L, 3))",
        "Onion::Script_FillStatistics(L, hash_entity_name, hash_animation_name, frame);",
        "return 1;",
      ],
    },
  ),
  riveListener({
    name: "rive.set_artboard_listener",
    description:
      "Sets or clears the artboard listener callback. Rive `13.1.0` calls it only when a state machine is instantiated.",
    events: ["onStateMachineInstantiated"],
    data: [
      slot(
        "artboard",
        ["ArtboardHandle"],
        "Handle of the artboard; set on `onStateMachineInstantiated`.",
      ),
      slot(
        "stateMachine",
        ["StateMachineHandle"],
        "Handle of the instantiated state machine; set on `onStateMachineInstantiated`.",
      ),
    ],
    registered: '{"set_artboard_listener",           Script_SetArtboardListener}',
    listener: "g_ArtboardListener",
  }),
  riveListener({
    name: "rive.set_state_machine_listener",
    description: `Sets or clears the state machine listener callback. ${RIVE_UNCALLED}`,
    events: [],
    data: [],
    registered: '{"set_state_machine_listener",      Script_SetStateMachineListener}',
    listener: "g_StateMachineListener",
  }),
  riveListener({
    name: "rive.set_view_model_instance_listener",
    description: "Sets or clears the view model instance listener callback.",
    events: [
      "onViewModelInstanceViewModelNameReceived",
      "onViewModelInstanceError",
      "onViewModelDeleted",
      "onViewModelDataReceived",
      "onViewModelListSizeReceived",
      "onViewModelListCleared",
    ],
    data: [
      slot(
        "viewModel",
        ["ViewModelInstanceHandle"],
        "Handle of the view model instance; set on every event.",
      ),
      slot(
        "viewModelName",
        ["string"],
        "Name of the instance's view model; set on `onViewModelInstanceViewModelNameReceived`.",
      ),
      slot("error", ["string"], "Error message; set on `onViewModelInstanceError`."),
      slot(
        "path",
        ["string"],
        "Path of the property or list; set on `onViewModelDataReceived`, `onViewModelListSizeReceived` and `onViewModelListCleared`.",
      ),
      slot(
        "type",
        ["number"],
        "The property's `rive::DataType` as a number; set on `onViewModelDataReceived`.",
      ),
      slot(
        "value",
        ["boolean", "number", "string"],
        "The property's value; set on `onViewModelDataReceived` as a `boolean` for a boolean property, a `number` for a number, integer or color property, and a `string` for an enum or string property, and not set for any other property type.",
      ),
      slot("size", ["number"], "Size of the list; set on `onViewModelListSizeReceived`."),
    ],
    registered: '{"set_view_model_instance_listener",Script_SetViewModelInstanceListener}',
    listener: "g_ViewModelInstanceListener",
  }),
  riveListener({
    name: "rive.set_render_image_listener",
    description: `Sets or clears the render image listener callback. ${RIVE_UNCALLED}`,
    events: [],
    data: [],
    registered: '{"set_render_image_listener",       Script_SetRenderImageListener}',
    listener: "g_RenderImageListener",
  }),
  riveListener({
    name: "rive.set_audio_source_listener",
    description: `Sets or clears the audio source listener callback. ${RIVE_UNCALLED}`,
    events: [],
    data: [],
    registered: '{"set_audio_source_listener",       Script_SetAudioSourceListener}',
    listener: "g_AudioSourceListener",
  }),
  riveListener({
    name: "rive.set_font_listener",
    description: `Sets or clears the font listener callback. ${RIVE_UNCALLED}`,
    events: [],
    data: [],
    registered: '{"set_font_listener",               Script_SetFontListener}',
    listener: "g_FontListener",
  }),
  {
    kind: "add",
    sources: [RIVE],
    surfaces: [RIVE_SURFACE],
    name: "rive.debug_set_blit_mode",
    description:
      "Turns the extension's debug blit mode on or off. A debug toggle the extension leaves undocumented; its C++ calls it a mode where all bets are off.",
    calls: [
      {
        parameters: [slot("enabled", ["boolean"], "`true` to turn blit mode on.")],
        returnvalues: [],
      },
    ],
    binding: {
      registered: '{"debug_set_blit_mode",     Script_DebugSetBlitMode}',
      body: ["if (!lua_isboolean(L, 1))", "CompRiveDebugSetBlitMode(value);", "return 0;"],
    },
  },
];

/**
 * `<name>:param:<slot>` for each parameter of a replace or add entry's `calls`
 * typed with `nil` and without `is_optional`: a slot the call must pass and may
 * pass as `nil`. The emitter reads the `nil` type as omissible, so it consults
 * this set to keep the slot required.
 */
export const SCRIPT_API_NIL_REQUIRED_SLOTS: ReadonlySet<string> = new Set(
  SCRIPT_API_CORRECTIONS.flatMap((entry) =>
    entry.kind === "drop"
      ? []
      : entry.calls.flatMap((call) =>
          call.parameters
            .filter((p) => p.types.includes("nil") && p.is_optional !== "True")
            .map((p) => `${entry.name}:param:${p.name}`),
        ),
  ),
);

function copySlot(slot: RefDocParameter): RefDocParameter {
  const copy: RefDocParameter = { ...slot, types: [...slot.types] };
  if (slot.fields !== undefined) copy.fields = slot.fields.map(copySlot);
  return copy;
}

/**
 * Correct each function element whose `scriptApiSignature` equals an entry's
 * pin, the first such entry deciding. A replace entry puts one element per call
 * in its place, under the entry's name and with its slots, keeping the
 * element's prose; a replacement that would give the entry's name to an
 * element some other element already bears is skipped. A drop entry leaves the
 * element out. Then each add entry whose `surfaces` include the raw doc's surface
 * appends one element per call, in table order, unless an element of the result
 * already bears its name. `applied` lists a replace or drop entry once per
 * element it corrected and an add entry once. Every other element is returned as
 * it was.
 */
export function applyScriptApiCorrections(doc: RefDoc): {
  doc: RefDoc;
  applied: ScriptApiCorrection[];
} {
  const elements: RefDocElement[] = [];
  const applied: ScriptApiCorrection[] = [];
  doc.elements.forEach((element, index) => {
    const entry = element.type === "FUNCTION" ? pinningEntry(element) : undefined;
    if (entry?.kind === "drop") {
      applied.push(entry);
      return;
    }
    const bearsName = (other: RefDocElement) => other.name === entry?.name;
    if (
      element.type !== "FUNCTION" ||
      entry === undefined ||
      doc.elements.some((other, at) => at !== index && bearsName(other)) ||
      elements.some(bearsName)
    ) {
      elements.push(element);
      return;
    }
    for (const call of entry.calls) {
      elements.push({
        ...element,
        name: entry.name,
        parameters: call.parameters.map(copySlot),
        returnvalues: call.returnvalues.map(copySlot),
      });
    }
    applied.push(entry);
  });
  const surface = scriptApiSurface(doc);
  for (const entry of SCRIPT_API_CORRECTIONS) {
    if (entry.kind !== "add" || !entry.surfaces.includes(surface)) continue;
    if (elements.some((element) => element.name === entry.name)) continue;
    for (const call of entry.calls) {
      elements.push({
        type: "FUNCTION",
        name: entry.name,
        description: entry.description,
        parameters: call.parameters.map(copySlot),
        returnvalues: call.returnvalues.map(copySlot),
      });
    }
    applied.push(entry);
  }
  return { doc: { ...doc, elements }, applied };
}

function pinningEntry(
  element: RefDocFunctionElement,
): ScriptApiReplacement | ScriptApiDrop | undefined {
  const signature = scriptApiSignature(element);
  return SCRIPT_API_CORRECTIONS.find(
    (candidate): candidate is ScriptApiReplacement | ScriptApiDrop =>
      candidate.kind !== "add" && candidate.upstream.includes(signature),
  );
}
