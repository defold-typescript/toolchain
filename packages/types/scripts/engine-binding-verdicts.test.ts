import { describe, expect, test } from "bun:test";
import { parseVerdicts, type Verdict } from "./engine-binding-verdicts";

describe("parseVerdicts", () => {
  const evidence = { extracted: "hash|string", declared: "string" };

  test("keeps every verdict that records the finding it was judged on", () => {
    const raw: Record<string, Verdict> = {
      "*:test.fn:too-narrow:1": { verdict: "accepted", reason: "lenient binding", ...evidence },
      "*:test.fn:manual:2": { verdict: "manual", reason: "lua_type switch", ...evidence },
      "*:test.fn:arity": { verdict: "open", ...evidence },
    };
    expect(parseVerdicts(raw, "verdicts.json")).toEqual(raw);
  });

  test.each([
    ["accepted", "extracted"],
    ["accepted", "declared"],
    ["manual", "extracted"],
    ["manual", "declared"],
    ["open", "extracted"],
  ] as const)("refuses %s verdict without %s, naming its key", (verdict, field) => {
    const entry: Record<string, string> = { verdict, reason: "judged", ...evidence };
    delete entry[field];
    const parse = () => parseVerdicts({ "*:test.fn:arity": entry }, "verdicts.json");
    expect(parse).toThrow("*:test.fn:arity");
    expect(parse).toThrow(field);
  });
});
