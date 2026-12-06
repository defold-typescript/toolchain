import type { RefDoc, RefDocElement, RefDocFunctionElement, RefDocParameter } from "./script-api";

/** One call the registering C++ accepts: the slots it reads and the values it pushes. */
export interface ScriptApiCall {
  parameters: RefDocParameter[];
  returnvalues: RefDocParameter[];
}

/**
 * A `.script_api` function element whose documented name or slots contradict the
 * extension's C++, and the element that C++ registers in its place.
 */
export interface ScriptApiCorrection {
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
   * Text the registering C++ contains: the `luaL_reg` entry that names the Lua
   * function, and lines of the C function it registers that read or push each
   * corrected slot.
   */
  binding: { registered: string; body: string[] };
}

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

function slot(name: string, types: string[], doc: string, optional = false): RefDocParameter {
  return optional ? { name, doc, types, is_optional: "True" } : { name, doc, types };
}

const IMGUI_2_14 = "github.com/defold/extension-imgui@2.14.0";
const IMGUI_3_1 = "github.com/defold/extension-imgui@3.1.1";
const ADPF = "github.com/defold/extension-adpf@5d64f0249109295d3019e457c5228806050ee871";

const DRAG_DROP_FLAGS = "`ImGuiDragDropFlags` bits; `0` when left out.";

const TEXT_GETSIZE_TEXT = [
  slot("text", ["string"], "The text to measure."),
  slot("font_size", ["number"], "The font size to measure it at."),
];
const TEXT_GETSIZE_SIZE = [
  slot("width", ["number"], "The text's width."),
  slot("height", ["number"], "The text's height."),
];

/**
 * Elements whose `.script_api` names a function the extension's C++ never
 * registers, or misstates its slots, each replaced by what the C++ registers.
 * An entry applies only to an element whose `scriptApiSignature` equals one of
 * its pins, so it goes inert once upstream documents the element differently.
 */
export const SCRIPT_API_CORRECTIONS: readonly ScriptApiCorrection[] = [
  {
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
    sources: [IMGUI_2_14],
    upstream: [
      "imgui.text_get_size(text: string, font_size: number, fontid?: number) -> (width: number, height: number)",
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
];

function copySlot(slot: RefDocParameter): RefDocParameter {
  const copy: RefDocParameter = { ...slot, types: [...slot.types] };
  if (slot.fields !== undefined) copy.fields = slot.fields.map(copySlot);
  return copy;
}

/**
 * Replace each function element whose `scriptApiSignature` equals an entry's
 * pin with one element per call of the entry, under its name and with its
 * slots, keeping the element's prose and its place. A replacement that would
 * give the entry's name to an element some other element already bears is
 * skipped. Every other element is returned as it was.
 */
export function applyScriptApiCorrections(doc: RefDoc): {
  doc: RefDoc;
  applied: ScriptApiCorrection[];
} {
  const elements: RefDocElement[] = [];
  const applied: ScriptApiCorrection[] = [];
  doc.elements.forEach((element, index) => {
    const entry = element.type === "FUNCTION" ? pinningEntry(element) : undefined;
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
  return { doc: { ...doc, elements }, applied };
}

function pinningEntry(element: RefDocFunctionElement): ScriptApiCorrection | undefined {
  const signature = scriptApiSignature(element);
  return SCRIPT_API_CORRECTIONS.find((candidate) => candidate.upstream.includes(signature));
}
