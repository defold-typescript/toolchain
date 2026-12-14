import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { guideFiles, parseArticleName } from "@defold-typescript/docs-render/guide-files";
import { lauxlib, lua } from "lua-wasm-bindings/dist/lua.51";
import {
  type Fence,
  failingFences,
  transpileErrors,
  writeFenceProject,
} from "../../cli/src/guide-fence-gate";
import {
  buildProofFiles,
  PROOF_VARIANTS,
  pageFences,
  pageImages,
  proofDir,
  proofIndexFiles,
  REFERENCE_IMG_DIR,
  REFERENCE_PROJECT_DIR,
  REFERENCE_SERIES,
  type ReferenceProof,
  type RuntimeProof,
  readScaffold,
  referenceProofs,
  scaffoldIds,
  seriesProofs,
  variantFiles,
} from "./reference-proofs";

const FENCE = "```";

function fence(info: string, body: string): string {
  return `${FENCE}${info.trimStart()}\n${body}\n${FENCE}`;
}

function page(...blocks: string[]): string {
  return `${blocks.join("\n\n")}\n`;
}

const SENDER_TS = 'msg.post("#", "ping");';
const SENDER_LUA = 'msg.post("#", "ping")';
const RECEIVER_TS = 'print("got");';
const RECEIVER_LUA = 'print("got")';

const TWO_PAIRS = page(
  "# Messaging",
  "<!-- proof: messaging/queue -->",
  fence(' ts title="sender.ts"', SENDER_TS),
  fence(" lua original", SENDER_LUA),
  "The receiver prints what arrives.",
  fence(' ts title="receiver.ts"', RECEIVER_TS),
  fence(" lua original", RECEIVER_LUA),
  fence(" text output", "DEBUG:SCRIPT: ping\nDEBUG:SCRIPT:\tgot it"),
  "Closing prose.",
);

function lineOf(text: string, needle: string): number {
  const index = text.indexOf(needle);
  if (index === -1) throw new Error(`no ${needle}`);
  return text.slice(0, index).split("\n").length;
}

function throwsAtLine(text: string, needle: string, article = "messaging"): void {
  expect(() => referenceProofs(article, text)).toThrow(
    new RegExp(`line ${lineOf(text, needle)}\\b`),
  );
}

function proofWith(text: string): RuntimeProof {
  const [proof] = referenceProofs("messaging", text);
  if (proof?.expect !== "run") throw new Error("no runtime proof");
  return proof;
}

describe("referenceProofs", () => {
  test("reads a proof's scripts, default frame count and output lines as the page shows them", () => {
    expect(referenceProofs("messaging", TWO_PAIRS)).toEqual([
      {
        id: "messaging/queue",
        article: "messaging",
        name: "queue",
        line: lineOf(TWO_PAIRS, "<!-- proof"),
        expect: "run",
        frames: 10,
        scripts: [
          { name: "sender", line: lineOf(TWO_PAIRS, "```ts"), ts: SENDER_TS, lua: SENDER_LUA },
          {
            name: "receiver",
            line: lineOf(TWO_PAIRS, '```ts title="receiver.ts"'),
            ts: RECEIVER_TS,
            lua: RECEIVER_LUA,
          },
        ],
        output: ["DEBUG:SCRIPT: ping", "DEBUG:SCRIPT:\tgot it"],
      },
    ]);
  });

  test("reads every proof of a page in page order", () => {
    const text = page(
      "<!-- proof: messaging/first -->",
      fence(' ts title="a.ts"', "a();"),
      fence(" lua original", "a()"),
      fence(" text output", "DEBUG:SCRIPT: a"),
      "<!-- proof: messaging/second-one frames=3 -->",
      fence(' ts title="b_2.ts"', "b();"),
      fence(" lua original", "b()"),
      fence(" text output", ""),
    );
    const proofs = referenceProofs("messaging", text);
    expect(
      proofs.map((proof) => [
        proof.id,
        proof.expect === "run" ? proof.frames : undefined,
        proof.output,
      ]),
    ).toEqual([
      ["messaging/first", 10, ["DEBUG:SCRIPT: a"]],
      ["messaging/second-one", 3, []],
    ]);
  });

  test("reads a frames override", () => {
    const text = TWO_PAIRS.replace("messaging/queue", "messaging/queue frames=30");
    expect(proofWith(text).frames).toBe(30);
  });

  for (const marker of [
    "messaging/queue frames=0",
    "messaging/queue frames=x",
    "messaging/queue frames=601",
    "messaging/queue frames=1.5",
    "messaging/queue frames=3 frames=4",
    "messaging/queue foo=1",
    "messaging/queue frames",
    "messaging/Queue",
    "messaging/queue_",
    "messaging",
    "other/queue",
  ]) {
    test(`a marker reading "${marker}" throws naming its line`, () => {
      throwsAtLine(TWO_PAIRS.replace("messaging/queue", marker), "<!-- proof");
    });
  }

  test("reads a shot", () => {
    const text = TWO_PAIRS.replace("messaging/queue", "messaging/queue shot=parent-scale.png");
    expect(proofWith(text).shot).toBe("parent-scale.png");
  });

  test("reads a shot and a frames override in either order", () => {
    for (const options of ["frames=30 shot=a-2.png", "shot=a-2.png frames=30"]) {
      const proof = proofWith(TWO_PAIRS.replace("messaging/queue", `messaging/queue ${options}`));
      expect([proof.frames, proof.shot]).toEqual([30, "a-2.png"]);
    }
  });

  test("a proof with no shot has no shot property", () => {
    expect(proofWith(TWO_PAIRS)).not.toHaveProperty("shot");
  });

  for (const option of [
    "shot=Parent.png",
    "shot=parent.jpg",
    "shot=parent_scale.png",
    "shot=parent-.png",
    "shot=.png",
    "shot=img/parent.png",
    "shot=parent.png.png",
    "shot=",
    "shot",
    "shot=a.png shot=b.png",
  ]) {
    test(`a marker reading "${option}" throws naming its line and the shot`, () => {
      const text = TWO_PAIRS.replace("messaging/queue", `messaging/queue ${option}`);
      expect(() => referenceProofs("messaging", text)).toThrow(
        new RegExp(`line ${lineOf(text, "<!-- proof")}\\b[^\\n]*shot`),
      );
    });
  }

  test("two proofs on one page naming one shot throw, naming both lines", () => {
    const text = page(
      "<!-- proof: messaging/first shot=same.png -->",
      fence(' ts title="a.ts"', "a();"),
      fence(" lua original", "a()"),
      fence(" text output", ""),
      "<!-- proof: messaging/second shot=same.png -->",
      fence(' ts title="b.ts"', "b();"),
      fence(" lua original", "b()"),
      fence(" text output", ""),
    );
    const first = lineOf(text, "messaging/first");
    const second = lineOf(text, "messaging/second");
    expect(() => referenceProofs("messaging", text)).toThrow(
      new RegExp(`line ${second}\\b[^\\n]*same\\.png[^\\n]*line ${first}\\b`),
    );
  });

  test("a marker missing its colon still reads as a marker and throws", () => {
    throwsAtLine(TWO_PAIRS.replace("proof: ", "proof "), "<!-- proof");
  });

  test("a ts fence with no lua original directly after it throws", () => {
    const text = page(
      "<!-- proof: messaging/queue -->",
      fence(' ts title="sender.ts"', SENDER_TS),
      "Prose between the panes.",
      fence(" lua original", SENDER_LUA),
      fence(" text output", "DEBUG:SCRIPT: ping"),
    );
    throwsAtLine(text, "```ts");
  });

  test("a ts fence that ends the page throws", () => {
    const text = page("<!-- proof: messaging/queue -->", fence(' ts title="sender.ts"', SENDER_TS));
    throwsAtLine(text, "```ts");
  });

  test("a lua original fence with no ts fence before it throws", () => {
    const text = page(
      "<!-- proof: messaging/queue -->",
      fence(" lua original", SENDER_LUA),
      fence(" text output", "DEBUG:SCRIPT: ping"),
    );
    throwsAtLine(text, "```lua");
  });

  test("an untitled ts fence in a proof throws", () => {
    throwsAtLine(TWO_PAIRS.replace('```ts title="sender.ts"', "```ts"), "```ts\n");
  });

  for (const title of ["sender.js", "Sender.ts", "dir/sender.ts", "send-er.ts", ".ts"]) {
    test(`a ts title "${title}" throws`, () => {
      throwsAtLine(TWO_PAIRS.replace('"sender.ts"', `"${title}"`), `"${title}"`);
    });
  }

  test("a script named twice in one proof throws naming the second fence", () => {
    const text = TWO_PAIRS.replace('"receiver.ts"', '"sender.ts"');
    expect(() => referenceProofs("messaging", text)).toThrow(
      new RegExp(`line ${lineOf(text, "The receiver") + 2}\\b`),
    );
  });

  test("a proof with no output fence before the next marker throws at its marker", () => {
    const text = page(
      "<!-- proof: messaging/first -->",
      fence(' ts title="a.ts"', "a();"),
      fence(" lua original", "a()"),
      "<!-- proof: messaging/second -->",
      fence(' ts title="b.ts"', "b();"),
      fence(" lua original", "b()"),
      fence(" text output", ""),
    );
    throwsAtLine(text, "<!-- proof: messaging/first");
  });

  test("a proof with no output fence before the end of the page throws at its marker", () => {
    const text = page(
      "<!-- proof: messaging/queue -->",
      fence(' ts title="a.ts"', "a();"),
      fence(" lua original", "a()"),
    );
    throwsAtLine(text, "<!-- proof");
  });

  test("a proof with no script throws", () => {
    const text = page("<!-- proof: messaging/queue -->", fence(" text output", "x"));
    throwsAtLine(text, "<!-- proof");
  });

  test("a fence of another kind inside a proof throws", () => {
    const text = page(
      "<!-- proof: messaging/queue -->",
      fence(' ts title="a.ts"', "a();"),
      fence(" lua original", "a()"),
      fence(" lua", "b()"),
      fence(" text output", ""),
    );
    throwsAtLine(text, "```lua\n");
  });

  test("a repeated proof id throws naming the second marker", () => {
    const block = [
      "<!-- proof: messaging/queue -->",
      fence(' ts title="a.ts"', "a();"),
      fence(" lua original", "a()"),
      fence(" text output", ""),
    ];
    const text = page(...block, "Again.", ...block);
    expect(() => referenceProofs("messaging", text)).toThrow(
      new RegExp(`line ${lineOf(text, "Again.") + 2}\\b`),
    );
  });

  test("ts and lua original fences outside any proof are not proofs", () => {
    const text = page(
      fence(" ts", "untitled();"),
      fence(" lua original", "untitled()"),
      fence(' ts title="free.ts"', "free();"),
      fence(" text output", "loose"),
      "<!-- proof: messaging/queue -->",
      fence(' ts title="a.ts"', "a();"),
      fence(" lua original", "a()"),
      fence(" text output", ""),
      fence(" ts", "after();"),
      fence(" lua original", "after()"),
    );
    expect(referenceProofs("messaging", text).map((proof) => proof.id)).toEqual([
      "messaging/queue",
    ]);
  });

  test("a marker inside a code fence is not a marker", () => {
    const text = page(fence(" md", "<!-- proof: other/thing -->"));
    expect(referenceProofs("messaging", text)).toEqual([]);
  });
});

describe("seriesProofs", () => {
  const guideDirs: string[] = [];
  afterAll(() => {
    for (const dir of guideDirs) rmSync(dir, { recursive: true, force: true });
  });

  function writeGuide(articles: Record<string, string>): string {
    const dir = mkdtempSync(join(tmpdir(), "defold-reference-guide-"));
    guideDirs.push(dir);
    mkdirSync(join(dir, REFERENCE_SERIES));
    writeFileSync(join(dir, REFERENCE_SERIES, "README.md"), "# Series\n");
    for (const [name, text] of Object.entries(articles)) {
      writeFileSync(join(dir, REFERENCE_SERIES, name), text);
    }
    return dir;
  }

  function shotProofPage(id: string, shot: string): string {
    return page(
      "# Article",
      "Opening prose.",
      `<!-- proof: ${id} shot=${shot} -->`,
      fence(' ts title="a.ts"', "a();"),
      fence(" lua original", "a()"),
      fence(" text output", ""),
    );
  }

  test("reads every article's proofs in reading order, shots included", () => {
    const dir = writeGuide({
      "01-first.md": shotProofPage("first/one", "one.png"),
      "02-second.md": shotProofPage("second/two", "two.png"),
    });
    expect(
      seriesProofs(dir).map((proof) => [proof.id, proof.expect === "run" ? proof.shot : null]),
    ).toEqual([
      ["first/one", "one.png"],
      ["second/two", "two.png"],
    ]);
  });

  test("two proofs in different articles naming one shot throw, naming each page line", () => {
    const first = shotProofPage("first/one", "same.png");
    const second = page(
      "# Second",
      "More prose.",
      "And more.",
      shotProofPage("second/two", "same.png"),
    );
    const dir = writeGuide({ "01-first.md": first, "02-second.md": second });
    expect(() => seriesProofs(dir)).toThrow(
      new RegExp(
        `02-second\\.md: line ${lineOf(second, "<!-- proof")}\\b[^\\n]*same\\.png[^\\n]*01-first\\.md[^\\n]*line ${lineOf(first, "<!-- proof")}\\b`,
      ),
    );
  });
});

describe("pageImages", () => {
  test("reads each image's source and page line, outside fences only", () => {
    const text = page(
      "# Title",
      "![Figure 1. A cube.](../img/actual-defold-reference/cube.png)",
      fence(" md", "![not an image](../img/actual-defold-reference/fenced.png)"),
      "Text with ![inline](a.png#max-width=300) and ![two](b.svg#inline) images.",
      "[a link](../img/actual-defold-reference/link.png) is not an image.",
    );
    expect(pageImages(text)).toEqual([
      { src: "../img/actual-defold-reference/cube.png", line: lineOf(text, "![Figure 1") },
      { src: "a.png#max-width=300", line: lineOf(text, "Text with") },
      { src: "b.svg#inline", line: lineOf(text, "Text with") },
    ]);
  });
});

const BUILD_MARKER = "<!-- proof: what-goes-where/go-holds-no-objects expect=build-error -->";
const BUILD_OUTPUT = "ERROR: holder.go:0: unknown fields\n1:1:\tPrototypeDesc.instances";
const BUILD_PAGE = page(
  "# What goes where",
  BUILD_MARKER,
  fence(" text output", BUILD_OUTPUT),
  "Closing prose.",
);

function buildThrowsAtLine(text: string, needle: string, message: RegExp): void {
  expect(() => referenceProofs("what-goes-where", text)).toThrow(
    new RegExp(`line ${lineOf(text, needle)}\\b[^\\n]*${message.source}`),
  );
}

describe("referenceProofs build proofs", () => {
  test("an expect=build-error marker and its output fence read as a build proof with no scripts", () => {
    expect(referenceProofs("what-goes-where", BUILD_PAGE)).toEqual([
      {
        id: "what-goes-where/go-holds-no-objects",
        article: "what-goes-where",
        name: "go-holds-no-objects",
        line: lineOf(BUILD_PAGE, "<!-- proof"),
        expect: "build-error",
        scripts: [],
        output: ["ERROR: holder.go:0: unknown fields", "1:1:\tPrototypeDesc.instances"],
      },
    ]);
  });

  test("a build proof and a runtime proof on one page each keep their kind", () => {
    const text = page(
      BUILD_MARKER,
      fence(" text output", BUILD_OUTPUT),
      "<!-- proof: what-goes-where/ids frames=3 -->",
      fence(' ts title="a.ts"', "a();"),
      fence(" lua original", "a()"),
      fence(" text output", "DEBUG:SCRIPT: a"),
    );
    expect(
      referenceProofs("what-goes-where", text).map((proof) => [proof.id, proof.expect]),
    ).toEqual([
      ["what-goes-where/go-holds-no-objects", "build-error"],
      ["what-goes-where/ids", "run"],
    ]);
  });

  test("a build proof with a ts and lua pair throws at the ts fence", () => {
    const text = page(
      BUILD_MARKER,
      fence(' ts title="a.ts"', "a();"),
      fence(" lua original", "a()"),
      fence(" text output", BUILD_OUTPUT),
    );
    buildThrowsAtLine(text, "```ts", /build proof/);
  });

  for (const option of ["frames=3", "shot=holder.png"]) {
    for (const marker of [
      `what-goes-where/go-holds-no-objects expect=build-error ${option}`,
      `what-goes-where/go-holds-no-objects ${option} expect=build-error`,
    ]) {
      test(`a build proof marker reading "${marker}" throws naming the build proof`, () => {
        const text = BUILD_PAGE.replace(
          "what-goes-where/go-holds-no-objects expect=build-error",
          marker,
        );
        buildThrowsAtLine(text, "<!-- proof", /build proof[^\n]*takes no/);
      });
    }
  }

  for (const marker of [
    "what-goes-where/go-holds-no-objects expect=run",
    "what-goes-where/go-holds-no-objects expect=",
    "what-goes-where/go-holds-no-objects expect",
    "what-goes-where/go-holds-no-objects expect=build-error expect=build-error",
  ]) {
    test(`a marker reading "${marker}" throws naming its line`, () => {
      const text = BUILD_PAGE.replace(
        "what-goes-where/go-holds-no-objects expect=build-error",
        marker,
      );
      buildThrowsAtLine(text, "<!-- proof", /expect/);
    });
  }

  for (const [label, body] of [
    ["an empty", ""],
    ["a blank-lines-only", " \n\t\n"],
  ]) {
    test(`a build proof with ${label} output fence throws, since any failure would pass it`, () => {
      const text = page(BUILD_MARKER, fence(" text output", body as string));
      buildThrowsAtLine(text, "<!-- proof", /build proof[^\n]*output/);
    });
  }

  test("a build proof with no output fence throws at its marker", () => {
    buildThrowsAtLine(page(BUILD_MARKER, "Prose only."), "<!-- proof", /output/);
  });

  test("a runtime proof with no script still throws", () => {
    const text = page("<!-- proof: what-goes-where/ids -->", fence(" text output", "x"));
    buildThrowsAtLine(text, "<!-- proof", /no script/);
  });
});

const COLLECTION = `name: "queue"
instances {
  id: "sender"
  prototype: "/proofs/messaging/queue/sender.go"
}
embedded_instances {
  id: "receiver"
  data: "components {\\n  id: \\"script\\"\\n  component: \\"/proofs/messaging/queue/receiver.ts.script\\"\\n}\\n"
}
scale_along_z: 0
`;

const SENDER_GO = `components {
  id: "script"
  component: "/proofs/messaging/queue/sender.ts.script"
}
`;

const SCAFFOLD: ReadonlyMap<string, string> = new Map([
  ["proofs/messaging/queue/proof.collection", COLLECTION],
  ["proofs/messaging/queue/sender.go", SENDER_GO],
]);

const BUILD_DIR = "proofs/what-goes-where/go-holds-no-objects";

const BUILD_SCAFFOLD: ReadonlyMap<string, string> = new Map([
  [
    `${BUILD_DIR}/proof.collection`,
    `name: "main"
instances {
  id: "holder"
  prototype: "/${BUILD_DIR}/holder.go"
}
scale_along_z: 0
`,
  ],
  [
    `${BUILD_DIR}/holder.go`,
    `instances {
  id: "child"
  prototype: "/${BUILD_DIR}/child.go"
}
`,
  ],
  [
    `${BUILD_DIR}/child.go`,
    `components {
  id: "child"
  component: "/${BUILD_DIR}/child.script"
}
`,
  ],
  [`${BUILD_DIR}/child.script`, 'print("child")\n'],
]);

function buildProof(): ReferenceProof {
  const [proof] = referenceProofs("what-goes-where", BUILD_PAGE);
  if (proof === undefined) throw new Error("no build proof");
  return proof;
}

function runnerInstance(frames: number, shot = false): string {
  const shotOverride = shot
    ? `    properties {
      id: "shot"
      value: "1"
      type: PROPERTY_TYPE_NUMBER
    }
`
    : "";
  return `instances {
  id: "proof_runner"
  prototype: "/proof_runner/runner.go"
  component_properties {
    id: "runner"
    properties {
      id: "frames"
      value: "${frames}"
      type: PROPERTY_TYPE_NUMBER
    }
${shotOverride}  }
}
`;
}

describe("variantFiles", () => {
  const proof = proofWith(TWO_PAIRS.replace("messaging/queue", "messaging/queue frames=7"));

  test("the lua variant writes the Lua panes and points the scaffold at them", () => {
    const files = variantFiles(proof, "lua", SCAFFOLD);
    expect([...files.keys()].sort()).toEqual([
      "proofs/messaging/queue/proof.collection",
      "proofs/messaging/queue/receiver.script",
      "proofs/messaging/queue/sender.go",
      "proofs/messaging/queue/sender.script",
    ]);
    expect(files.get("proofs/messaging/queue/sender.script")).toBe(`${SENDER_LUA}\n`);
    expect(files.get("proofs/messaging/queue/receiver.script")).toBe(`${RECEIVER_LUA}\n`);
    expect(files.get("proofs/messaging/queue/sender.go")).toBe(
      SENDER_GO.replace("sender.ts.script", "sender.script"),
    );
    expect(files.get("proofs/messaging/queue/proof.collection")).toBe(
      COLLECTION.replace("receiver.ts.script", "receiver.script") + runnerInstance(7),
    );
  });

  test("the ts variant writes the TypeScript panes and leaves the scaffold's references", () => {
    const files = variantFiles(proof, "ts", SCAFFOLD);
    expect([...files.keys()].sort()).toEqual([
      "proofs/messaging/queue/proof.collection",
      "proofs/messaging/queue/receiver.ts",
      "proofs/messaging/queue/sender.go",
      "proofs/messaging/queue/sender.ts",
    ]);
    expect(files.get("proofs/messaging/queue/sender.ts")).toBe(`${SENDER_TS}\n`);
    expect(files.get("proofs/messaging/queue/receiver.ts")).toBe(`${RECEIVER_TS}\n`);
    expect(files.get("proofs/messaging/queue/sender.go")).toBe(SENDER_GO);
    expect(files.get("proofs/messaging/queue/proof.collection")).toBe(
      COLLECTION + runnerInstance(7),
    );
  });

  test("a scaffold with no proof.collection throws", () => {
    const scaffold = new Map(SCAFFOLD);
    scaffold.delete("proofs/messaging/queue/proof.collection");
    expect(() => variantFiles(proof, "ts", scaffold)).toThrow(/proof\.collection/);
  });

  for (const variant of PROOF_VARIANTS) {
    test(`a shot proof's runner instance overrides shot to 1 in the ${variant} variant`, () => {
      const shotProof = proofWith(
        TWO_PAIRS.replace("messaging/queue", "messaging/queue frames=7 shot=queue.png"),
      );
      const collection = variantFiles(shotProof, variant, SCAFFOLD).get(
        "proofs/messaging/queue/proof.collection",
      );
      expect(collection?.endsWith(runnerInstance(7, true))).toBe(true);
    });

    test(`a proof with no shot gets no shot override in the ${variant} variant`, () => {
      const collection = variantFiles(proof, variant, SCAFFOLD).get(
        "proofs/messaging/queue/proof.collection",
      );
      expect(collection?.endsWith(runnerInstance(7))).toBe(true);
      expect(collection).not.toContain('id: "shot"');
    });
  }

  for (const variant of PROOF_VARIANTS) {
    test(`a build proof throws in the ${variant} variant, since it has no panes to run`, () => {
      const build = buildProof();
      expect(() => variantFiles(build, variant, BUILD_SCAFFOLD)).toThrow(/build proof/);
    });
  }

  test("a scaffold that never references one of the proof's scripts throws", () => {
    const scaffold = new Map(SCAFFOLD);
    scaffold.set("proofs/messaging/queue/sender.go", "");
    expect(() => variantFiles(proof, "lua", scaffold)).toThrow(/sender/);
  });

  test("a scaffold that references a script the proof does not show throws", () => {
    const scaffold = new Map(SCAFFOLD);
    scaffold.set(
      "proofs/messaging/queue/extra.go",
      SENDER_GO.replace("sender.ts.script", "extra.ts.script"),
    );
    expect(() => variantFiles(proof, "lua", scaffold)).toThrow(/extra/);
  });

  test("a scaffold that references another proof's script throws", () => {
    const scaffold = new Map(SCAFFOLD);
    scaffold.set(
      "proofs/messaging/queue/sender.go",
      SENDER_GO.replace("/queue/sender.ts.script", "/other/sender.ts.script"),
    );
    expect(() => variantFiles(proof, "lua", scaffold)).toThrow(/other/);
  });

  test("a scaffold that uses the reserved runner id throws", () => {
    const scaffold = new Map(SCAFFOLD);
    scaffold.set(
      "proofs/messaging/queue/proof.collection",
      COLLECTION.replace('id: "sender"', 'id: "proof_runner"'),
    );
    expect(() => variantFiles(proof, "ts", scaffold)).toThrow(/proof_runner/);
  });

  test("a scaffold file outside the proof's folder throws", () => {
    const scaffold = new Map(SCAFFOLD);
    scaffold.set("proofs/messaging/other/thing.go", "");
    expect(() => variantFiles(proof, "ts", scaffold)).toThrow(/other\/thing\.go/);
  });

  test("a scaffold file in the way of a script pane throws", () => {
    const scaffold = new Map(SCAFFOLD);
    scaffold.set("proofs/messaging/queue/sender.script", "");
    expect(() => variantFiles(proof, "lua", scaffold)).toThrow(/sender\.script/);
  });

  const SENDER_INSTANCE = `instances {
  id: "sender"
  prototype: "/proofs/messaging/queue/sender.go"
}
`;

  for (const variant of PROOF_VARIANTS) {
    test(`a pane referenced only by a file proof.collection never reaches throws in the ${variant} variant`, () => {
      const collection = COLLECTION.replace(SENDER_INSTANCE, "");
      expect(collection).not.toContain("sender");
      const scaffold = new Map(SCAFFOLD);
      scaffold.set("proofs/messaging/queue/proof.collection", collection);
      expect(() => variantFiles(proof, variant, scaffold)).toThrow(
        /reachable[^\n]*\/proofs\/messaging\/queue\/sender\.ts\.script/,
      );
    });
  }

  test("a pane reached through a sub-collection and a factory prototype counts", () => {
    const collection = COLLECTION.replace(
      SENDER_INSTANCE,
      `collection_instances {
  id: "sub"
  collection: "/proofs/messaging/queue/sub.collection"
}
`,
    );
    const spawner = `embedded_components {
  id: "factory"
  type: "factory"
  data: "prototype: \\"/proofs/messaging/queue/sender.go\\"\\n"
}
`;
    const scaffold = new Map([
      ["proofs/messaging/queue/proof.collection", collection],
      [
        "proofs/messaging/queue/sub.collection",
        `name: "sub"
instances {
  id: "spawner"
  prototype: "/proofs/messaging/queue/spawner.go"
}
scale_along_z: 0
`,
      ],
      ["proofs/messaging/queue/spawner.go", spawner],
      ["proofs/messaging/queue/sender.go", SENDER_GO],
    ]);
    const files = variantFiles(proof, "lua", scaffold);
    expect(files.get("proofs/messaging/queue/sender.go")).toBe(
      SENDER_GO.replace("sender.ts.script", "sender.script"),
    );
  });
});

describe("buildProofFiles", () => {
  test("writes the scaffold as it is and an index whose one proxy reaches proof.collection", () => {
    const build = buildProof();
    expect(buildProofFiles(build, BUILD_SCAFFOLD)).toEqual(
      new Map([...BUILD_SCAFFOLD, ...proofIndexFiles([build])]),
    );
    expect(proofIndexFiles([build]).get("proof_runner/index.go")).toContain(
      `/${BUILD_DIR}/proof.collection`,
    );
  });

  test("a runtime proof throws", () => {
    const proof = proofWith(TWO_PAIRS);
    expect(() => buildProofFiles(proof, SCAFFOLD)).toThrow(/not a build proof/);
  });

  test("a scaffold with no proof.collection throws", () => {
    const scaffold = new Map(BUILD_SCAFFOLD);
    scaffold.delete(`${BUILD_DIR}/proof.collection`);
    expect(() => buildProofFiles(buildProof(), scaffold)).toThrow(/proof\.collection/);
  });

  test("a scaffold file outside the proof's folder throws", () => {
    const scaffold = new Map(BUILD_SCAFFOLD);
    scaffold.set("proofs/what-goes-where/other/thing.go", "");
    expect(() => buildProofFiles(buildProof(), scaffold)).toThrow(/other\/thing\.go/);
  });

  test("a scaffold that references a TypeScript script throws, since a build proof shows no pane", () => {
    const scaffold = new Map(BUILD_SCAFFOLD);
    scaffold.set(
      `${BUILD_DIR}/child.go`,
      (BUILD_SCAFFOLD.get(`${BUILD_DIR}/child.go`) as string).replace(
        "child.script",
        "child.ts.script",
      ),
    );
    expect(() => buildProofFiles(buildProof(), scaffold)).toThrow(/child\.ts\.script/);
  });

  test("a scaffold that uses the reserved runner id throws", () => {
    const scaffold = new Map(BUILD_SCAFFOLD);
    scaffold.set(
      `${BUILD_DIR}/proof.collection`,
      (BUILD_SCAFFOLD.get(`${BUILD_DIR}/proof.collection`) as string).replace(
        'id: "holder"',
        'id: "proof_runner"',
      ),
    );
    expect(() => buildProofFiles(buildProof(), scaffold)).toThrow(/proof_runner/);
  });
});

describe("proofIndexFiles", () => {
  test("gives the bootstrap collection one collection proxy per proof, so bob builds each one", () => {
    const text = page(
      "<!-- proof: messaging/first -->",
      fence('ts title="a.ts"', "a();"),
      fence("lua original", "a()"),
      fence("text output", ""),
      "<!-- proof: messaging/second -->",
      fence('ts title="b.ts"', "b();"),
      fence("lua original", "b()"),
      fence("text output", ""),
    );
    const files = proofIndexFiles(referenceProofs("messaging", text));
    expect(files).toEqual(
      new Map([
        [
          "proof_runner/index.collection",
          `name: "index"
instances {
  id: "index"
  prototype: "/proof_runner/index.go"
}
scale_along_z: 0
`,
        ],
        [
          "proof_runner/index.go",
          `embedded_components {
  id: "proof_1"
  type: "collectionproxy"
  data: "collection: \\"/proofs/messaging/first/proof.collection\\"\\n"
}
embedded_components {
  id: "proof_2"
  type: "collectionproxy"
  data: "collection: \\"/proofs/messaging/second/proof.collection\\"\\n"
}
`,
        ],
      ]),
    );
  });
});

const GUIDE_DIR = resolve(import.meta.dir, "..", "..", "docs", "guide");
const LUA_OK = 0;

interface SeriesArticle {
  readonly file: string;
  readonly slug: string;
  readonly text: string;
  readonly proofs: readonly ReferenceProof[];
}

const articles: SeriesArticle[] = guideFiles(GUIDE_DIR).flatMap((file) => {
  const article = file.startsWith(`${REFERENCE_SERIES}/`)
    ? parseArticleName(file.slice(REFERENCE_SERIES.length + 1))
    : undefined;
  if (article === undefined) return [];
  const text = readFileSync(join(GUIDE_DIR, file), "utf8");
  return [{ file, slug: article.slug, text, proofs: referenceProofs(article.slug, text) }];
});
const proofs = seriesProofs(GUIDE_DIR);

describe("the Actual Defold Reference series", () => {
  test("has proofs, each id once across its articles", () => {
    expect(proofs.length).toBeGreaterThan(0);
    const ids = proofs.map((proof) => proof.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(articles.flatMap((article) => article.proofs.map((proof) => proof.id))).toEqual(ids);
  });

  test("gives every runtime proof a scaffold that runs exactly its scripts", () => {
    for (const proof of proofs) {
      if (proof.expect !== "run") continue;
      const scaffold = readScaffold(REFERENCE_PROJECT_DIR, proof);
      for (const variant of PROOF_VARIANTS) {
        expect(() => variantFiles(proof, variant, scaffold)).not.toThrow();
      }
    }
  });

  test("gives every build proof a scaffold that builds alone and runs no pane", () => {
    for (const proof of proofs) {
      if (proof.expect !== "build-error") continue;
      expect(() =>
        buildProofFiles(proof, readScaffold(REFERENCE_PROJECT_DIR, proof)),
      ).not.toThrow();
    }
  });

  test("keeps no scaffold folder without a proof", () => {
    expect(scaffoldIds(REFERENCE_PROJECT_DIR)).toEqual(proofs.map((proof) => proof.id).sort());
  });

  test("shows each article's shots in that article, and no capture a proof does not take", () => {
    const prefix = `../img/${REFERENCE_SERIES}/`;
    const declared: Record<string, string[]> = {};
    const shown: Record<string, string[]> = {};
    for (const article of articles) {
      declared[article.file] = article.proofs
        .flatMap((proof) =>
          proof.expect === "run" && proof.shot !== undefined ? [proof.shot] : [],
        )
        .sort();
      const linked = pageImages(article.text)
        .map((image) => image.src.split("#")[0] as string)
        .filter((src) => src.startsWith(prefix) && src.endsWith(".png"))
        .map((src) => src.slice(prefix.length));
      shown[article.file] = [...new Set(linked)].sort();
    }
    expect(shown).toEqual(declared);
  });

  test("keeps a capture on disk for every shot, and no other capture", () => {
    const linkedDir = join(GUIDE_DIR, REFERENCE_SERIES, `../img/${REFERENCE_SERIES}`);
    expect(REFERENCE_IMG_DIR).toBe(linkedDir);
    const shots = proofs
      .flatMap((proof) => (proof.expect === "run" && proof.shot !== undefined ? [proof.shot] : []))
      .sort();
    const captures = existsSync(linkedDir)
      ? readdirSync(linkedDir)
          .filter((name) => name.endsWith(".png"))
          .sort()
      : [];
    expect(captures).toEqual(shots);
  });

  describe("every ts fence", () => {
    const fences: Fence[] = articles.flatMap((article) => {
      const proofLines = new Map(
        article.proofs.flatMap((proof) =>
          proof.scripts.map((script) => [script.line, `${proofDir(proof)}/${script.name}.ts`]),
        ),
      );
      return pageFences(article.text)
        .filter((fence) => fence.info.split(/\s+/)[0] === "ts")
        .map((fence, index) => ({
          label: `${article.file}:${fence.line}`,
          rel: proofLines.get(fence.line) ?? `${article.slug}/guide-fence-${index}.ts`,
          body: fence.body,
        }));
    });
    const project = writeFenceProject(fences, { tmpPrefix: "defold-reference-fences-" });
    afterAll(() => rmSync(project.root, { recursive: true, force: true }));

    test("type-checks against the shipped declarations", () => {
      expect(fences.length).toBeGreaterThan(0);
      expect(failingFences(fences, project)).toEqual({});
    });

    test("transpiles", () => {
      expect(transpileErrors(project)).toEqual([]);
    });
  });

  test("has Lua panes that compile in Lua 5.1", () => {
    const failures: string[] = [];
    let count = 0;
    for (const article of articles) {
      for (const fence of pageFences(article.text)) {
        const [lang, variant] = fence.info.split(/\s+/);
        if (lang !== "lua" || variant !== "original") continue;
        count++;
        const L = lauxlib.luaL_newstate();
        try {
          if (lauxlib.luaL_loadstring(L, fence.body) !== LUA_OK) {
            failures.push(`${article.file}:${fence.line}: ${lua.lua_tostring(L, -1)}`);
          }
        } finally {
          lua.lua_close(L);
        }
      }
    }
    expect(count).toBeGreaterThan(0);
    expect(failures).toEqual([]);
  });
});
