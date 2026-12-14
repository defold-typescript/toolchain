import { describe, expect, test } from "bun:test";
import { parseProofLog } from "./run-reference";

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
