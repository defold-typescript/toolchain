/// <reference path="../index.d.ts" />
import type { Hash, Opaque, Url } from "../src/core-types";

// Each rejected call passes arguments of the types the ref-doc names, in a shape
// the engine binding raises on. The accepted calls are the shapes it takes.

declare const id: Hash;
declare const ids: Hash[];
declare const path: string;
declare const data: string;
declare const url: Url;
declare const partial: boolean;

// go.delete (gameobject_script.cpp:Script_Delete)
go.delete();
go.delete(true);
go.delete(id);
go.delete(id, true);
go.delete(ids, false);
// @ts-expect-error a boolean id takes no second argument
go.delete(true, true);
// @ts-expect-error a nil id raises once recursive is popped
go.delete(undefined, true);

// resource.create_sound_data `partial` (script_resource.cpp:CreateSoundData)
resource.create_sound_data(path, { data });
resource.create_sound_data(path, { data, partial: false });
resource.create_sound_data(path, { data, partial: true, filesize: 1 });
// @ts-expect-error a partial chunk reads filesize with no default
resource.create_sound_data(path, { data, partial: true });
resource.create_sound_data(path, { data, partial, filesize: 1 });
// @ts-expect-error a partial that may be true reads filesize with no default
resource.create_sound_data(path, { data, partial });

// buffer.create (script_buffer.cpp:Create)
const decl = { name: hash("position"), type: buffer.VALUE_TYPE_FLOAT32, count: 3 };
const buf = buffer.create(1, [decl]);
// @ts-expect-error the binding raises on an empty declaration list
buffer.create(1, []);
declare const decls: { name: Hash; type: buffer.ValueType; count: number }[];
// @ts-expect-error a list of unknown length may be empty
buffer.create(1, decls);

// buffer.set_metadata (script_buffer.cpp:SetMetadata)
buffer.set_metadata(buf, id, [1], buffer.VALUE_TYPE_FLOAT32);
// @ts-expect-error the binding raises on empty values
buffer.set_metadata(buf, id, [], buffer.VALUE_TYPE_FLOAT32);
// @ts-expect-error 64-bit metadata raises
buffer.set_metadata(buf, id, [1], buffer.VALUE_TYPE_INT64);
// @ts-expect-error 64-bit metadata raises
buffer.set_metadata(buf, id, [1], buffer.VALUE_TYPE_UINT64);

// go.get and go.set options (gameobject_script_util.cpp:LuaToPropertyOptions)
go.get(url, "p", {});
go.get(url, "p", { index: 1 });
go.get(url, "p", { key: "k" });
go.get(url, "p", { keys: ["e"] });
go.get(url, "p", { index: 1, key: undefined });
go.set(url, "p", 1, { index: 1 });
// @ts-expect-error the options table names at most one of index, key and keys
go.get(url, "p", { index: 1, key: "k" });
// @ts-expect-error the options table names at most one of index, key and keys
go.get(url, "p", { key: "k", keys: ["e"] });
// @ts-expect-error the options table names at most one of index, key and keys
go.set(url, "p", 1, { index: 1, key: "k" });
// @ts-expect-error the options table names at most one of index, key and keys
go.set(url, "p", 1, { key: "k", keys: ["e"] });

// gui.set_curve and label.set_curve (text_curve.cpp:CheckTextCurve) raise on
// fewer than two knots, read a table vector's first three numbers, and take
// `up` on the first knot only.
declare const node: Opaque<"node">;
const origin = vmath.vector3();
const ahead = vmath.vector3(100, 0, 0);
const knotArray = [{ position: [0, 0, 0] }, { position: [100, 0, 0], roll_degrees: 15 }] as const;
gui.set_curve(node, [{ position: origin }, { position: ahead }]);
gui.set_curve(node, [
  { position: [0, 0, 0], out_handle: [40, 40, 0], up: [0, 1, 0] },
  { position: [100, 0, 0], in_handle: [60, 40, 0] },
]);
gui.set_curve(node, knotArray, { closed: true });
gui.set_curve(node, undefined);
gui.set_curve(node);
// @ts-expect-error a curve needs at least two knots
gui.set_curve(node, [{ position: origin }]);
// @ts-expect-error a table vector needs three numbers
gui.set_curve(node, [{ position: [0, 0] }, { position: ahead }]);
// @ts-expect-error only the first knot takes up
gui.set_curve(node, [{ position: origin }, { position: ahead, up: [0, 1, 0] }]);
gui.set_curve(node, [{ position: origin }, { position: ahead }, { position: origin }]);
gui.set_curve(node, [
  { position: origin },
  { position: ahead },
  // @ts-expect-error only the first knot takes up
  { position: origin, up: [0, 1, 0] },
]);
label.set_curve("#label", [{ position: origin }, { position: ahead }]);
label.set_curve("#label", [
  { position: [0, 0, 0], out_handle: [40, 40, 0], up: [0, 1, 0] },
  { position: [100, 0, 0], in_handle: [60, 40, 0] },
]);
label.set_curve("#label", knotArray, { closed: true });
label.set_curve("#label", undefined);
label.set_curve("#label");
// @ts-expect-error a curve needs at least two knots
label.set_curve("#label", [{ position: origin }]);
// @ts-expect-error a table vector needs three numbers
label.set_curve("#label", [{ position: [0, 0] }, { position: ahead }]);
// @ts-expect-error only the first knot takes up
label.set_curve("#label", [{ position: origin }, { position: ahead, up: [0, 1, 0] }]);
label.set_curve("#label", [{ position: origin }, { position: ahead }, { position: origin }]);
label.set_curve("#label", [
  { position: origin },
  { position: ahead },
  // @ts-expect-error only the first knot takes up
  { position: origin, up: [0, 1, 0] },
]);
