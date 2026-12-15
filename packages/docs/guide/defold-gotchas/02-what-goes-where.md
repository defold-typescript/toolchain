---
toc-title: What goes where
---
# What goes where

A collection holds game objects, and a game object holds components. For how TypeScript types ids and URLs, see [Scene types](../scene-types.md).

![Figure 1. What the proofs below showed: a collection holds game objects and collection instances, declares a child under its parent, and a collection instance leaves only a prefix on its objects' ids.](../img/defold-gotchas/what-goes-where.svg#inline)

### A `.go` file holds components, never another game object

Defold refuses to build a `.go` file holding an `instances` block. A game object file has no field for other objects.

> [!WARNING] It might seem that a `.go` file can nest a child game object, the way a collection places one, but in Defold only a collection holds game objects.

<!-- proof: what-goes-where/go-holds-no-objects expect=build-error -->

```text output
ERROR: proofs/what-goes-where/go-holds-no-objects/holder.go:0: 'com.dynamo.bob.CompileExceptionError: 1:1: Input contains unknown fields and/or extensions:
1:1:	dmGameObjectDDF.PrototypeDesc.instances'
```

**Nest game objects in a collection, never in a `.go` file.** A collection is also where a child is declared under its parent.

### A collection holds game objects, never a component

Defold refuses to build a collection holding a `components` block. A script runs only as a component of a game object.

> [!WARNING] It might seem that a collection can hold a script directly, for logic that belongs to no object, but in Defold every script needs a game object.

<!-- proof: what-goes-where/collection-holds-no-components expect=build-error -->

```text output
ERROR: proofs/what-goes-where/collection-holds-no-components/proof.collection:0: 'com.dynamo.bob.CompileExceptionError: 2:1: Input contains unknown fields and/or extensions:
2:1:	dmGameObjectDDF.CollectionDesc.components'
```

**Give collection-wide logic a game object of its own to run in.**

### A nested collection leaves only a prefix on its objects' ids

Nothing is created for the collection instance `level`. Its id only prefixes the ids of the objects it holds.

> [!WARNING] It might seem that a collection instance is an object at runtime, a parent its objects hang from, but in Defold it leaves nothing behind but that prefix.

<!-- proof: what-goes-where/collection-is-a-prefix -->

The bootstrap collection `main` holds the collection instance `level`, whose collection holds the object `hero`.

```ts title="hero.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    print(`my id is ${go.get_id()}`);
    print(`my url is ${msg.url()}`);
    print(`an object with id /level exists: ${go.exists("/level")}`);
    print(`my parent is ${go.get_parent()}`);
  },
});
```

```lua original
function init(self)
	print("my id is " .. tostring(go.get_id()))
	print("my url is " .. tostring(msg.url()))
	print("an object with id /level exists: " .. tostring(go.exists("/level")))
	print("my parent is " .. tostring(go.get_parent()))
end
```

```text output
DEBUG:SCRIPT: my id is hash: [/level/hero]
DEBUG:SCRIPT: my url is url: [main:/level/hero#hero]
DEBUG:SCRIPT: an object with id /level exists: false
DEBUG:SCRIPT: my parent is nil
```

**A collection instance is a path, not an object.** Its objects get no parent from it.

### A relative id resolves inside the caller's collection

The same script in two instances of one collection names two different objects. A relative id is joined to the caller's own collection path.

> [!WARNING] It might seem that `go.get_id("cube")` finds the one object named `cube`, but in Defold it finds the `cube` in the caller's own collection.

<!-- proof: what-goes-where/relative-ids -->

The collection `pair` holds the objects `probe` and `cube`. `main` holds two instances of it, `a` and `b`.

```ts title="probe.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    print(`${go.get_id()} resolves "cube" to ${go.get_id("cube")}`);
  },
});
```

```lua original
function init(self)
	print(tostring(go.get_id()) .. " resolves \"cube\" to " .. tostring(go.get_id("cube")))
end
```

```text output
DEBUG:SCRIPT: hash: [/a/probe] resolves "cube" to hash: [/a/cube]
DEBUG:SCRIPT: hash: [/b/probe] resolves "cube" to hash: [/b/cube]
```

**A script in a collection names its siblings by relative id, wherever the collection is placed.**

### `factory.create` returns one id, `collectionfactory.create` a table of them

`factory.create` returns a new id on each call. `collectionfactory.create` returns a table from each id in the prototype collection to the id it was given.

> [!WARNING] It might seem that both factories return the id of what they spawned, but in Defold `collectionfactory.create` returns a table of ids.

<!-- proof: what-goes-where/spawned-ids -->

The object holds the script, a factory of an empty `.go`, and a collection factory of a collection holding `leader` and `member`.

```ts title="spawner.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    print(`factory.create returned ${factory.create("#factory")}`);
    print(`factory.create returned ${factory.create("#factory")}`);
    const ids = collectionfactory.create("#collectionfactory");
    let count = 0;
    for (const [_id] of ids) count += 1;
    print(`collectionfactory.create returned ${count} ids`);
    print(`/leader became ${ids.get(hash("/leader"))}`);
    print(`/member became ${ids.get(hash("/member"))}`);
  },
});
```

```lua original
function init(self)
	print("factory.create returned " .. tostring(factory.create("#factory")))
	print("factory.create returned " .. tostring(factory.create("#factory")))
	local ids = collectionfactory.create("#collectionfactory")
	local count = 0
	for _ in pairs(ids) do
		count = count + 1
	end
	print("collectionfactory.create returned " .. count .. " ids")
	print("/leader became " .. tostring(ids[hash("/leader")]))
	print("/member became " .. tostring(ids[hash("/member")]))
end
```

```text output
DEBUG:SCRIPT: factory.create returned hash: [/instance0]
DEBUG:SCRIPT: factory.create returned hash: [/instance1]
DEBUG:SCRIPT: collectionfactory.create returned 2 ids
DEBUG:SCRIPT: /leader became hash: [/collection0/leader]
DEBUG:SCRIPT: /member became hash: [/collection0/member]
```

**Find a spawned object in that table by its id in the prototype collection, as a hash.**

### An instance in a collection overrides its script properties, not its model's `material`

The collection overrides the script property `speed`, the model's `material` and the model's `create_go_bones`, and the project builds with all three. `speed` changes and `material` does not. A script cannot read `create_go_bones`, so this run does not show whether that override applied.

> [!WARNING] It might seem that a `.go` placed in a collection can override any field of its components, like a model's material, but in Defold the `material` override builds and changes nothing.

<!-- proof: what-goes-where/instance-overrides -->

The object `box` holds the script and a cube model with the builtin `model.material`. The collection sets `speed` to 5, `material` to the builtin `model_lit.material`, and `create_go_bones` to true.

```ts title="box.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  properties: { speed: 1 },
  init(self) {
    print(`speed is ${self.speed}`);
    print(`material is ${go.get("#model", "material")}`);
    const [ok, message] = pcall(() => go.get("#model", "create_go_bones"));
    print(`create_go_bones read: ${ok}, ${message}`);
  },
});
```

```lua original
go.property("speed", 1)

function init(self)
	print("speed is " .. self.speed)
	print("material is " .. tostring(go.get("#model", "material")))
	local ok, message = pcall(go.get, "#model", "create_go_bones")
	print("create_go_bones read: " .. tostring(ok) .. ", " .. tostring(message))
end
```

```text output
DEBUG:SCRIPT: speed is 5
DEBUG:SCRIPT: material is hash: [/builtins/materials/model.materialc]
DEBUG:SCRIPT: create_go_bones read: false, '/box#model' does not have any property called 'create_go_bones'
```

**The script property took the override and the model's `material` did not.** The `material` override built and was dropped, with nothing in the log.

### Deleting a root parent without `recursive` drops its child at its local position

Deleting `parent` without `recursive` leaves its child alive with no parent. `parent` has no parent of its own, so the child's local position becomes its world position: it jumps from x 11 to x 1.

> [!WARNING] It might seem that `go.delete` on a parent takes its children with it, or leaves them where they stand, but in Defold the child stays and moves.

<!-- proof: what-goes-where/delete-parent -->

`parent`, a root object at x 10, holds `child` at a local x of 1. `group`, also a root object, holds `member`.

```ts title="deleter.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame === 1) {
      print(`child world position ${go.get_world_position("child")}`);
      go.delete("parent");
      go.delete("group", true);
      print("deleted parent, and group with recursive");
    }
    if (self.frame === 2) {
      print(`child exists: ${go.exists("child")}`);
      print(`child world position ${go.get_world_position("child")}`);
      print(`child's parent: ${go.get_parent("child")}`);
      print(`member exists: ${go.exists("member")}`);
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
	if self.frame == 1 then
		print("child world position " .. tostring(go.get_world_position("child")))
		go.delete("parent")
		go.delete("group", true)
		print("deleted parent, and group with recursive")
	end
	if self.frame == 2 then
		print("child exists: " .. tostring(go.exists("child")))
		print("child world position " .. tostring(go.get_world_position("child")))
		print("child's parent: " .. tostring(go.get_parent("child")))
		print("member exists: " .. tostring(go.exists("member")))
	end
end
```

```text output
DEBUG:SCRIPT: child world position vmath.vector3(11, 0, 0)
DEBUG:SCRIPT: deleted parent, and group with recursive
DEBUG:SCRIPT: child exists: true
DEBUG:SCRIPT: child world position vmath.vector3(1, 0, 0)
DEBUG:SCRIPT: child's parent: nil
DEBUG:SCRIPT: member exists: false
```

**Pass `true` as `go.delete`'s second argument to delete the children with the parent.** A child that a root parent leaves behind keeps its local position, now measured from the world origin.

### A spawn has no parent, and `go.set_parent` applies after it returns

A spawned object has no parent, while a child declared in the collection has one. Right after `go.set_parent`, `go.get_parent` still reads nil; the first `update` reads the new parent.

> [!WARNING] It might seem that a spawned object is parented to the object whose factory spawned it, and that `go.set_parent` changes the parent before it returns, but in Defold neither holds.

<!-- proof: what-goes-where/parents -->

The collection declares `child` under `parent`. The `spawner` object holds the script and a factory of an empty `.go`.

```ts title="spawner.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    print(`child's parent: ${go.get_parent("child")}`);
    const spawned = factory.create("#factory");
    print(`the spawn's parent: ${go.get_parent(spawned)}`);
    go.set_parent(spawned, "parent");
    print(`right after go.set_parent: ${go.get_parent(spawned)}`);
    return { spawned, frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame === 1) print(`in the first update: ${go.get_parent(self.spawned)}`);
  },
});
```

```lua original
function init(self)
	print("child's parent: " .. tostring(go.get_parent("child")))
	self.spawned = factory.create("#factory")
	print("the spawn's parent: " .. tostring(go.get_parent(self.spawned)))
	go.set_parent(self.spawned, "parent")
	print("right after go.set_parent: " .. tostring(go.get_parent(self.spawned)))
	self.frame = 0
end

function update(self, dt)
	self.frame = self.frame + 1
	if self.frame == 1 then
		print("in the first update: " .. tostring(go.get_parent(self.spawned)))
	end
end
```

```text output
DEBUG:SCRIPT: child's parent: hash: [/parent]
DEBUG:SCRIPT: the spawn's parent: nil
DEBUG:SCRIPT: right after go.set_parent: nil
DEBUG:SCRIPT: in the first update: hash: [/parent]
```

**`go.set_parent` does not change the parent before it returns.** Here the new parent showed in the first `update`; the factory's own object never was the parent.
