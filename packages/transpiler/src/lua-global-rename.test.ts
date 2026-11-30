import { describe, expect, test } from "bun:test";
import { runModule } from "./run-emitted-script.test-support";
import { transpileProject } from "./transpile";

// `string.find(...)[1]` emits a generated `select(2, string.find(...))`, which
// reaches the real global only when no local named `select` is in scope.
const FIND_END = '(string.find("a", "a")[1] ?? 0)';

function emit(files: Record<string, string>) {
  const result = transpileProject({ files });
  expect(result.diagnostics).toEqual([]);
  return result;
}

interface RuntimeCase {
  readonly name: string;
  readonly files: Record<string, string>;
  readonly expression: string;
  readonly setup?: string;
  readonly expected: string;
}

const RUNTIME_CASES: readonly RuntimeCase[] = [
  {
    name: "a parameter `select`",
    files: {
      "main.ts": `export function f(select: number): number {
  return select * 10 + ${FIND_END};
}
`,
    },
    expression: "m.f(4)",
    expected: "41",
  },
  {
    name: "`enum go`, which leaves the engine's `go` alone",
    files: {
      "main.ts": `enum go { A, B }
export function f(): number {
  return go.B * 10 + ${FIND_END};
}
`,
    },
    setup: "go = {} ____go = {}",
    expression: 'm.f() .. "," .. tostring(go.A) .. "," .. tostring(____go.A)',
    expected: "11,nil,nil",
  },
  {
    name: "a merged `enum go`",
    files: {
      "main.ts": `enum go { A = 1, B = A * 2 }
enum go { C = 5 }
export function f(): number {
  return go.B * 10 + go.C;
}
`,
    },
    setup: "go = {} ____go = {}",
    expression:
      'm.f() .. "," .. tostring(go.A) .. "," .. tostring(go.C) .. "," .. tostring(____go.A)',
    expected: "25,nil,nil,nil",
  },
  {
    name: "a hoisted inner `function select`",
    files: {
      "main.ts": `export function f(): number {
  const r = select(3);
  function select(n: number): number {
    return n * 10 + ${FIND_END};
  }
  return r;
}
`,
    },
    expression: "m.f()",
    expected: "31",
  },
  {
    name: "a self-calling named function expression `select`",
    files: {
      "main.ts": `export const f = function select(n: number): number {
  return n <= 0 ? ${FIND_END} : select(n - 1) + 10;
};
`,
    },
    expression: "m.f(2)",
    expected: "21",
  },
  {
    name: "an optional call through a parameter `select`",
    files: {
      "main.ts": `export function f(select?: (n: number) => number): number {
  return (select?.(2) ?? 0) * 10 + ${FIND_END};
}
`,
    },
    expression: "m.f(function(n) return n end)",
    expected: "21",
  },
  {
    name: "an optional call on the engine's `factory` beside a helper annotated `@customName factory`",
    files: {
      "main.ts": `/** @customName factory */
function helper(): string {
  return "helper";
}
export function f(u: Url): factory.Status | undefined {
  return factory?.get_status(u);
}
export function g(): string {
  return helper();
}
`,
    },
    setup: "factory = { get_status = function(u) return 7 end }",
    expression: 'tostring(m.f("x")) .. "," .. m.g()',
    expected: "7,helper",
  },
  {
    name: "an optional call whose argument reassigns its receiver `select`",
    files: {
      "main.ts": `export function f(select?: (n: number) => number): number {
  return select?.((select = undefined, 2)) ?? 0;
}
`,
    },
    expression: "m.f(function(n) return n end)",
    expected: "2",
  },
  {
    name: "optional calls through a parenthesized, non-null and cast receiver `select`",
    files: {
      "main.ts": `export function f(select?: (n: number) => number): number {
  return ((select)?.(1) ?? 0) + (select!?.(2) ?? 0) * 10 + ((select as (n: number) => number)?.(3) ?? 0) * 100;
}
`,
    },
    expression: "m.f(function(n) return n end)",
    expected: "321",
  },
  {
    name: "optional chains on a parameter `go` reached through a comma and an assignment",
    files: {
      "main.ts": `function mark(): void {}
export function f(go?: { value: number }, o?: { value: number }): number {
  const a = (mark(), go)?.value ?? 0;
  const b = (go = o)?.value ?? 0;
  return a * 10 + b;
}
export function g(go?: () => void): void {
  (mark(), go)?.();
}
`,
    },
    setup: "go = { value = 9 }",
    expression:
      'm.f({ value = 1 }, { value = 2 }) .. "," .. tostring(m.g(function() hit = 1 end) or hit)',
    expected: "12,1",
  },
  {
    name: "an optional call through a parameter spelled like the chain's temporary `____opt_0`",
    files: {
      "g.d.ts": "declare function ____opt_0(n: number): number;\n",
      "main.ts": `export function f(____opt_0?: (n: number) => number): number {
  return ____opt_0?.(2) ?? 0;
}
`,
    },
    setup: "____opt_0 = function(n) return 100 end",
    expression: "m.f(function(n) return n end)",
    expected: "2",
  },
  {
    name: "nested optional method calls `go?.read?.()` on a parameter `go`",
    files: {
      "main.ts": `interface Box {
  value: number;
  read?(this: Box): number;
}
export function f(go?: Box): number {
  return go?.read?.() ?? 0;
}
export function g(go?: Box): void {
  go?.read?.();
}
`,
    },
    setup: "go = { value = 9, read = function(self) hit = self.value return self.value end }",
    expression:
      'm.f({ value = 5, read = function(self) return self.value end }) .. "," .. m.f() .. "," .. tostring(m.g({ value = 7, read = function(self) hit = self.value end }) or hit)',
    expected: "5,0,7",
  },
  {
    name: "optional string indexing `go?.[0]` on a parameter `go`",
    files: {
      "main.ts": `export function f(go: string): string | undefined {
  return go?.[0];
}
`,
    },
    setup: 'go = "zzz"',
    expression: 'm.f("abc")',
    expected: "a",
  },
  {
    name: "optional `delete go?.x` on a parameter `go`",
    files: {
      "main.ts": `export function d(go?: { x?: number }): boolean {
  return delete go?.x;
}
`,
    },
    setup: "go = { x = 2 }",
    expression:
      '(function() local t = { x = 1 } m.d(t) m.d() return tostring(t.x) .. "," .. tostring(go.x) end)()',
    expected: "nil,2",
  },
  {
    name: "a `for...of` variable `select`",
    files: {
      "main.ts": `export function f(xs: number[]): number {
  let t = 0;
  for (const select of xs) {
    t += select * 10 + ${FIND_END};
  }
  return t;
}
`,
    },
    expression: "m.f({1, 2})",
    expected: "32",
  },
  {
    name: "a numeric `for` variable `select` over `$range`",
    files: {
      "main.ts": `export function f(): number {
  let t = 0;
  for (const select of $range(1, 2)) {
    t += select * 10 + ${FIND_END};
  }
  return t;
}
`,
    },
    expression: "m.f()",
    expected: "32",
  },
  {
    name: "a `for (let select ...)` loop variable",
    files: {
      "main.ts": `export function f(): number {
  let t = 0;
  for (let select = 1; select <= 2; select++) {
    t += select * 10 + ${FIND_END};
  }
  return t;
}
`,
    },
    expression: "m.f()",
    expected: "32",
  },
  {
    name: "`catch (next)` beside a destructured parameter `{ a: select }`",
    files: {
      "main.ts": `export function f({ a: select }: { a: number }): number {
  try {
    throw "x";
  } catch (next) {
    return (next === "x" ? select * 10 : 0) + ${FIND_END};
  }
}
`,
    },
    expression: "m.f({ a = 3 })",
    expected: "31",
  },
  {
    name: "a closure over a `select` parameter beside an inner block `const select`",
    files: {
      "main.ts": `export function f(select: number): number {
  const read = () => select;
  let inner = 0;
  {
    const select = 7;
    inner = select + ${FIND_END};
  }
  return read() * 100 + inner;
}
`,
    },
    expression: "m.f(3)",
    expected: "308",
  },
  {
    name: "a file-level `const ____select` beside a `select` parameter",
    files: {
      "main.ts": `const ____select = 5;
export function f(select: number): number {
  return ____select * 100 + select * 10 + ${FIND_END};
}
`,
    },
    expression: "m.f(3)",
    expected: "531",
  },
  {
    name: "a materialized rest `...select`",
    files: {
      "main.ts": `export function f(...select: number[]): number {
  return select.length * 10 + ${FIND_END};
}
`,
    },
    expression: "m.f(1, 2, 3)",
    expected: "31",
  },
  {
    name: "`const { select, next: [tonumber] } = o`",
    files: {
      "main.ts": `export function f(o: { select: number; next: number[] }): number {
  const { select, next: [tonumber] } = o;
  return select * 10 + tonumber + ${FIND_END};
}
`,
    },
    expression: "m.f({ select = 3, next = { 5 } })",
    expected: "36",
  },
  {
    name: "import bindings `go`, `select`, `next` and `* as tonumber`",
    files: {
      "m.ts": `const box = { A: 4 };
export default box;
export function helper(): number {
  return 2;
}
export const next = 3;
`,
      "main.ts": `import go, { helper as select, next } from "./m";
import * as tonumber from "./m";
export function f(): number {
  return go.A * 1000 + select() * 100 + next * 10 + tonumber.next + ${FIND_END};
}
`,
    },
    expression: "m.f()",
    expected: "4234",
  },
];

describe("a local named after a runtime global", () => {
  test.each(RUNTIME_CASES.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const result = emit(c.files);
    expect(runModule(result, "main.ts", c.expression, c.setup)).toBe(c.expected);
  });
});

// What keeps its name beside what is renamed: export keys, class `name`
// reflection, shorthand keys, interface-only and lowered globals, and a script
// file's top-level globals; and that a user declaration's global counts.
const EMIT_CASES: readonly (readonly [string, Record<string, string>])[] = [
  ["an exported class `go`", { "main.ts": "export class go { value(): number { return 1; } }\n" }],
  [
    "a default-exported class `go`",
    { "main.ts": "export default class go { value(): number { return 1; } }\n" },
  ],
  [
    "a namespace `go` with an inner namespace",
    {
      "main.ts": `namespace go {
  export namespace inner {
    export const x = 1;
  }
  export const y = inner.x;
}
export const z = go.y;
`,
    },
  ],
  [
    "shorthand and export-alias keys of a local `select`",
    {
      "main.ts": `const select = 1;
export const o = { select };
export { select as sel };
`,
    },
  ],
  [
    "a local named after a namespace a user declaration file declares",
    {
      "myext.d.ts": `declare namespace myext {
  function ping(): number;
}
`,
      "main.ts": `export function f(): number {
  const myext = 2;
  return myext;
}
`,
    },
  ],
  [
    "locals named after an interface-only and a lowered global",
    {
      "main.ts": `export function f(): number {
  const Function = 1;
  const onMessage = 2;
  return Function + onMessage;
}
`,
    },
  ],
  [
    "a script file's top-level namespace `go`",
    {
      "main.ts": `namespace go {
  export function f(select: number): number {
    return select + ${FIND_END};
  }
}
`,
    },
  ],
];

test.each(EMIT_CASES)("the emit of %s", (_name, files) => {
  expect(emit(files).lua["main.ts"]).toMatchSnapshot();
});
