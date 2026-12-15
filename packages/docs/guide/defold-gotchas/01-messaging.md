---
toc-title: Messaging
---
# Messaging

`msg.post` queues a message instead of calling the receiver, and this article follows a message from the post to its delivery. For how TypeScript types a message and its payload, see [Messages](../messages.md).

### `msg.post` returns before the message arrives

`msg.post` only queues the message. The receiver's `on_message` runs after the posting function has returned.

> [!WARNING] It might seem that `msg.post` runs the receiver's `on_message` before it returns, like a function call, but in Defold the call returns first.

<!-- proof: messaging/queue -->

```ts title="queue.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    msg.post("#", "ping");
    print("msg.post returned");
  },
  on_message(self, message_id) {
    if (message_id === hash("ping")) print("ping arrived");
  },
});
```

```lua original
function init(self)
	msg.post("#", "ping")
	print("msg.post returned")
end

function on_message(self, message_id, message, sender)
	if message_id == hash("ping") then
		print("ping arrived")
	end
end
```

```text output
DEBUG:SCRIPT: msg.post returned
DEBUG:SCRIPT: ping arrived
```

**Code after `msg.post` never sees what the receiver does with the message.** To get an answer, have the receiver post one back.

### `"."` reaches every component of the object, `"#"` only the calling script

`"."` is the calling game object, and a message to an object reaches each of its components. `"#"` is the calling component alone.

> [!WARNING] It might seem that `"."` and `"#"` are two spellings of "this script", but in Defold only `"#"` means the calling script.

<!-- proof: messaging/dot-and-hash -->

The object holds two script components. Only `first` posts.

```ts title="first.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    msg.post(".", "hello", { via: "." });
    msg.post("#", "hello", { via: "#" });
  },
  on_message(self, message_id, message) {
    print(`first got the message sent to ${message.via}`);
  },
});
```

```lua original
function init(self)
	msg.post(".", "hello", { via = "." })
	msg.post("#", "hello", { via = "#" })
end

function on_message(self, message_id, message, sender)
	print("first got the message sent to " .. message.via)
end
```

```ts title="second.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  on_message(self, message_id, message) {
    print(`second got the message sent to ${message.via}`);
  },
});
```

```lua original
function on_message(self, message_id, message, sender)
	print("second got the message sent to " .. message.via)
end
```

```text output
DEBUG:SCRIPT: first got the message sent to .
DEBUG:SCRIPT: second got the message sent to .
DEBUG:SCRIPT: first got the message sent to #
```

**Post to `"#"` to reach only the calling script.** Post to `"."` only when every component of the object should get the message.

### A message posted from `on_message` can arrive in the same frame

Each message of the chain below arrives in the frame the first one was posted in.

> [!WARNING] It might seem that a message posted while handling another one waits for the next frame, but in Defold it can arrive in the same frame.

<!-- proof: messaging/chain -->

```ts title="chain.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame === 1) msg.post("#", "hop", { n: 1 });
  },
  on_message(self, message_id, message) {
    const n = message.n as number;
    print(`hop ${n} arrived in frame ${self.frame}`);
    if (n < 3) msg.post("#", "hop", { n: n + 1 });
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
		msg.post("#", "hop", { n = 1 })
	end
end

function on_message(self, message_id, message, sender)
	print("hop " .. message.n .. " arrived in frame " .. self.frame)
	if message.n < 3 then
		msg.post("#", "hop", { n = message.n + 1 })
	end
end
```

```text output
DEBUG:SCRIPT: hop 1 arrived in frame 1
DEBUG:SCRIPT: hop 2 arrived in frame 1
DEBUG:SCRIPT: hop 3 arrived in frame 1
```

**A reply to a message can arrive in the same frame as the message.** Do not use a message round trip to wait for the next frame.

### The payload is a copy, in both directions

`msg.post` copies the table when it is posted. The sender's later change and the receiver's change each stay on their own side.

> [!WARNING] It might seem that the receiver gets the sender's table, so a change on one side shows on the other, but in Defold each side holds its own copy.

<!-- proof: messaging/payload-copy -->

```ts title="payload.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    const sent = { count: 1 };
    msg.post("#", "count", sent);
    sent.count = 2;
    return { sent };
  },
  on_message(self, message_id, message) {
    print(`received count ${message.count}`);
    message.count = 3;
    print(`sender's table count ${self.sent.count}`);
  },
});
```

```lua original
function init(self)
	self.sent = { count = 1 }
	msg.post("#", "count", self.sent)
	self.sent.count = 2
end

function on_message(self, message_id, message, sender)
	print("received count " .. message.count)
	message.count = 3
	print("sender's table count " .. self.sent.count)
end
```

```text output
DEBUG:SCRIPT: received count 1
DEBUG:SCRIPT: sender's table count 2
```

**Put everything the receiver needs in the payload when you post.** A change made to the table afterward is not sent.

### A message to an object deleted the same frame still arrives

The deleted object stays until the end of the frame. A message posted after `go.delete` in the same frame is delivered before `final` runs, and the same post a frame later logs an error.

> [!WARNING] It might seem that once `go.delete` has run, messages to the object are dropped, but in Defold a message posted in the same frame still arrives.

<!-- proof: messaging/deleted-receiver -->

```ts title="deleter.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    return { frame: 0 };
  },
  update(self) {
    self.frame += 1;
    if (self.frame === 1) {
      go.delete("target");
      msg.post("target", "ping");
      print("deleted target, then posted ping to it");
    }
    if (self.frame === 2) {
      msg.post("target", "ping");
      print("posted ping to target a frame later");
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
		go.delete("target")
		msg.post("target", "ping")
		print("deleted target, then posted ping to it")
	end
	if self.frame == 2 then
		msg.post("target", "ping")
		print("posted ping to target a frame later")
	end
end
```

```ts title="target.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  on_message(self, message_id) {
    if (message_id === hash("ping")) print("target got ping");
  },
  final() {
    print("target final");
  },
});
```

```lua original
function on_message(self, message_id, message, sender)
	if message_id == hash("ping") then
		print("target got ping")
	end
end

function final(self)
	print("target final")
end
```

```text output
DEBUG:SCRIPT: deleted target, then posted ping to it
DEBUG:SCRIPT: target got ping
DEBUG:SCRIPT: target final
DEBUG:SCRIPT: posted ping to target a frame later
ERROR:GAMEOBJECT: Instance '/target' could not be found when dispatching message 'ping' sent from main:/deleter#deleter
```

**An object you delete still handles the messages of that frame.** If it must not, have it check a flag it sets itself.

### A missing object logs an error, a missing collection raises

A missing object in a loaded collection passes `msg.post` and logs an error when the message is dispatched. A collection that does not exist makes `msg.post` itself raise.

> [!WARNING] It might seem that `msg.post` to a receiver that does not exist raises an error you can catch, but in Defold only a missing collection raises.

<!-- proof: messaging/missing-receiver -->

```ts title="sender.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    const [objectOk] = pcall(() => msg.post("nobody", "ping"));
    print(`msg.post to a missing object raised: ${!objectOk}`);
    const [collectionOk, collectionError] = pcall(() => msg.post("elsewhere:/nobody", "ping"));
    print(`msg.post to a missing collection raised: ${!collectionOk}`);
    print(collectionError);
  },
});
```

```lua original
function init(self)
	local object_ok = pcall(msg.post, "nobody", "ping")
	print("msg.post to a missing object raised: " .. tostring(not object_ok))
	local collection_ok, collection_error = pcall(msg.post, "elsewhere:/nobody", "ping")
	print("msg.post to a missing collection raised: " .. tostring(not collection_ok))
	print(collection_error)
end
```

```text output
DEBUG:SCRIPT: msg.post to a missing object raised: false
DEBUG:SCRIPT: msg.post to a missing collection raised: true
DEBUG:SCRIPT: Could not find socket 'elsewhere' when sending message 'ping' from 'main:/main#sender' to 'elsewhere:/nobody'.
ERROR:GAMEOBJECT: Instance '/nobody' could not be found when dispatching message 'ping' sent from main:/main#sender
```

**`pcall` around `msg.post` catches a wrong collection, never a wrong object id.** Watch the console for the dispatch error.

### A message posted from `init` arrives after the receiver's `init` and before its first `update`

`b`'s `init` ran between `a`'s post and the delivery, and the message arrived before `b`'s first `update`.

> [!WARNING] It might seem that a message posted from `init` can reach an object whose `init` has not run yet, but in Defold the receiver's `init` runs first.

<!-- proof: messaging/post-from-init -->

The collection holds two objects, `a` and `b`, one script each.

```ts title="a.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    msg.post("b", "hello");
    print("a posted hello to b");
  },
});
```

```lua original
function init(self)
	msg.post("b", "hello")
	print("a posted hello to b")
end
```

```ts title="b.ts"
import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {
    print("b init");
    return { updates: 0 };
  },
  update(self) {
    self.updates += 1;
    if (self.updates === 1) print("b first update");
  },
  on_message(self, message_id) {
    if (message_id === hash("hello")) print(`b got hello after ${self.updates} updates`);
  },
});
```

```lua original
function init(self)
	print("b init")
	self.updates = 0
end

function update(self, dt)
	self.updates = self.updates + 1
	if self.updates == 1 then
		print("b first update")
	end
end

function on_message(self, message_id, message, sender)
	if message_id == hash("hello") then
		print("b got hello after " .. self.updates .. " updates")
	end
end
```

```text output
DEBUG:SCRIPT: a posted hello to b
DEBUG:SCRIPT: b init
DEBUG:SCRIPT: b got hello after 0 updates
DEBUG:SCRIPT: b first update
```

**A post from `init` waited for the receiver's `init`, even though that `init` ran after the post.** It also arrived before the receiver's first `update`.
