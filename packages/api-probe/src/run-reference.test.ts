import { describe, expect, test } from "bun:test";
import type { BobCommandResult } from "../../cli/src/bob-command";
import { referenceProofs } from "./reference-proofs";
import { buildProofHolds, parseProofLog, proofLaunchArgs } from "./run-reference";

function bobResult(exitCode: number, output: string | undefined): BobCommandResult {
  return {
    ok: exitCode === 0,
    subcommand: "build",
    exitCode,
    argv: ["java", "-jar", "bob.jar", "build"],
    defoldVersion: "1.14.2",
    defoldChannel: null,
    defoldSha: "6e41e89fcfe6b560631b4387edbe3740c398f73c",
    ...(output !== undefined ? { output } : {}),
  };
}

const BOB_FAILURE = [
  " 87% Building",
  "ERROR: proofs/what-goes-where/go-holds-no-objects/holder.go:0: 'com.dynamo.bob.CompileExceptionError: 1:1: Input contains unknown fields and/or extensions:",
  "1:1:\tdmGameObjectDDF.PrototypeDesc.instances'",
  "",
  "2026-12-13 23:12:13 SEVERE  1:1: Input contains unknown fields and/or extensions:",
].join("\n");

const EXPECTED = [
  "ERROR: proofs/what-goes-where/go-holds-no-objects/holder.go:0: 'com.dynamo.bob.CompileExceptionError: 1:1: Input contains unknown fields and/or extensions:",
  "1:1:\tdmGameObjectDDF.PrototypeDesc.instances'",
];

describe("buildProofHolds", () => {
  test("holds when bob failed and every expected line is part of an output line", () => {
    expect(buildProofHolds(bobResult(1, BOB_FAILURE), EXPECTED)).toBe(true);
  });

  test("holds when an expected line leaves out the part of a bob line that names a temp path", () => {
    const output = BOB_FAILURE.replace("ERROR: proofs/", "ERROR: /tmp/defold-build-x1/proofs/");
    expect(
      buildProofHolds(
        bobResult(1, output),
        EXPECTED.map((line) => line.slice(7)),
      ),
    ).toBe(true);
  });

  test("holds when bob's lines end in a carriage return", () => {
    expect(buildProofHolds(bobResult(1, BOB_FAILURE.replaceAll("\n", "\r\n")), EXPECTED)).toBe(
      true,
    );
  });

  test("does not hold when bob succeeded, even with the expected lines in its output", () => {
    expect(buildProofHolds(bobResult(0, BOB_FAILURE), EXPECTED)).toBe(false);
  });

  test("does not hold when bob failed but one expected line is in no output line", () => {
    const other = BOB_FAILURE.replace("PrototypeDesc.instances", "CollectionDesc.components");
    expect(buildProofHolds(bobResult(1, other), EXPECTED)).toBe(false);
  });

  test("does not hold when an expected line spans two output lines", () => {
    expect(buildProofHolds(bobResult(1, BOB_FAILURE), [EXPECTED.join("\n")])).toBe(false);
  });

  test("does not hold when bob failed with no captured output", () => {
    expect(buildProofHolds(bobResult(1, undefined), EXPECTED)).toBe(false);
  });

  test("does not hold with no expected line, so no failure can pass for the one shown", () => {
    expect(buildProofHolds(bobResult(1, BOB_FAILURE), [])).toBe(false);
  });
});

const STARTUP = [
  "INFO:DLIB: Log server started on port 50123",
  "INFO:ENGINE: Defold Engine 1.14.2 (6e41e89)",
  "INFO:ENGINE: Loading data from: build/default",
];

describe("parseProofLog", () => {
  test("counts script, gameobject and gamesys lines up to the runner's marker", () => {
    const log = [
      ...STARTUP,
      "DEBUG:SCRIPT: posted",
      "WARNING:GRAPHICS: a driver note",
      "ERROR:GAMEOBJECT: Instance '/gone' could not be found when dispatching message 'ping'",
      "DEBUG:SCRIPT: frame\t1",
      "INFO:SCRIPT: not a counted channel",
      "WARNING:GAMESYS: a component note",
      "DEBUG:SCRIPT: PROOF_DONE",
      "DEBUG:SCRIPT: after the marker",
      "INFO:ENGINE: shutting down",
    ];
    expect(parseProofLog(log)).toEqual({
      lines: [
        "DEBUG:SCRIPT: posted",
        "ERROR:GAMEOBJECT: Instance '/gone' could not be found when dispatching message 'ping'",
        "DEBUG:SCRIPT: frame\t1",
        "WARNING:GAMESYS: a component note",
      ],
      done: true,
    });
  });

  test("a run that never reaches the marker is not done and keeps every counted line", () => {
    const log = [...STARTUP, "DEBUG:SCRIPT: one", "ERROR:SCRIPT: two", "INFO:ENGINE: bye"];
    expect(parseProofLog(log)).toEqual({
      lines: ["DEBUG:SCRIPT: one", "ERROR:SCRIPT: two"],
      done: false,
    });
  });

  test("drops the runner's shot marker and keeps counting after it", () => {
    const log = [
      ...STARTUP,
      "DEBUG:SCRIPT: before",
      "DEBUG:SCRIPT: PROOF_SHOT\r",
      "DEBUG:SCRIPT: during the hold",
      "DEBUG:SCRIPT: PROOF_DONE",
    ];
    expect(parseProofLog(log)).toEqual({
      lines: ["DEBUG:SCRIPT: before", "DEBUG:SCRIPT: during the hold"],
      done: true,
    });
  });

  test("a carriage return before the line end is not part of the line", () => {
    expect(parseProofLog(["DEBUG:SCRIPT: one\r", "DEBUG:SCRIPT: PROOF_DONE\r"])).toEqual({
      lines: ["DEBUG:SCRIPT: one"],
      done: true,
    });
  });

  test("a counted prefix in the middle of a line does not count it", () => {
    expect(parseProofLog(["note DEBUG:SCRIPT: one", "DEBUG:SCRIPTS: two"])).toEqual({
      lines: [],
      done: false,
    });
  });
});

function markedProof(marker: string) {
  const page = [
    `<!-- proof: cameras/zoom${marker} -->`,
    "",
    '```ts title="zoom.ts"',
    'print("zoom");',
    "```",
    "",
    "```lua original",
    'print("zoom")',
    "```",
    "",
    "```text output",
    "DEBUG:SCRIPT: zoom",
    "```",
    "",
  ].join("\n");
  const [proof] = referenceProofs("cameras", page);
  if (proof === undefined) throw new Error("no proof");
  return proof;
}

describe("proofLaunchArgs", () => {
  test("boots a high-dpi proof's engine with display.high_dpi on", () => {
    expect(proofLaunchArgs(markedProof(" high-dpi"), "/logs")).toContain(
      "--config=display.high_dpi=1",
    );
  });

  test("leaves display.high_dpi to game.project for a proof without the key", () => {
    const args = proofLaunchArgs(markedProof(""), "/logs");
    expect(args.filter((arg) => arg.includes("display.high_dpi"))).toEqual([]);
  });
});
