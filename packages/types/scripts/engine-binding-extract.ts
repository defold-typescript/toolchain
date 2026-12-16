import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { type ApiTarget, loadApiTargets } from "./regen";
import { bindingsDir, evidenceDir } from "./sync-engine-bindings";

export type LuaKind =
  | "number"
  | "string"
  | "boolean"
  | "hash"
  | "url"
  | "vector3"
  | "vector4"
  | "quat"
  | "matrix4"
  | "vector"
  | "table"
  | "function"
  | "buffer"
  | "userdata"
  | "nil";

export interface BindingSlot {
  readonly index: number;
  readonly kinds: LuaKind[];
  readonly optional: boolean;
  readonly fields: string[];
  readonly manual?: string;
  // The binding subtracts 1 from the checked number before using it: the slot
  // is a 1-based position whatever its name or prose says.
  readonly minusOne?: true;
  // Every read returns a value for any argument (`lua_toboolean`,
  // `lua_tonumber`, `dmScript::ToVector3`) instead of raising: no kind is wrong.
  readonly unchecked?: true;
  // Omittable, but an explicit nil raises: `f(a)` runs where `f(a, nil)` does not.
  readonly nilRaises?: true;
  // Omittable, and an explicit nil raises only for some values of the argument
  // at this 1-based index, because for the others the binding returns before
  // it reads this slot, or reads it in a calling form that ignores nil there.
  readonly nilKeyedBy?: number;
}

export interface BindingReturns {
  readonly count: number | "dynamic";
  readonly kinds: LuaKind[][];
  // Why a position with no kinds could not be resolved, 1-based like
  // `BindingSlot.index`; absent when every position has kinds.
  readonly manual?: { readonly position: number; readonly reason: string }[];
}

// Raise when the calling script holds no game object of the kind they need:
// `CheckGOInstance` in a render script, `ScriptInstance_Check` outside a
// `.script` instance.
export type InstanceCheck = "CheckGOInstance" | "ScriptInstance_Check";

export interface BindingFunction {
  readonly namespace: string;
  readonly name: string;
  readonly cFunction: string;
  readonly file: string;
  readonly minArgs: number;
  readonly maxArgs: number | "variadic";
  // The exact argument counts the body branches on (`lua_gettop(L) == n`),
  // or absent when it does not branch on the count.
  readonly arities?: number[];
  readonly slots: BindingSlot[];
  readonly returns: BindingReturns;
  readonly manual: string[];
  // The instance checks every path through the binding reaches, or absent when
  // it reaches none.
  readonly instanceChecks?: InstanceCheck[];
}

export interface BindingExtraction {
  readonly functions: BindingFunction[];
  readonly constants: Map<string, string[]>;
  // The binding files whose `lua_setfield` registers each constant, keyed
  // `<namespace>.<NAME>`.
  readonly constantFiles: Map<string, string[]>;
  readonly unresolved: string[];
}

// Engine namespaces with no C++ binding in the vendored set.
export const UNBOUND_NAMESPACES: ReadonlyMap<string, string> = new Map([
  ["socket", "LuaSocket is a vendored C library outside engine/*/src, not a C++ binding file"],
]);

// ---------------------------------------------------------------------------
// Lexing and preprocessing

type TokenKind = "ident" | "number" | "string" | "char" | "punct" | "directive";

interface Token {
  readonly kind: TokenKind;
  readonly text: string;
  // Decoded contents for string tokens.
  readonly value?: string;
}

// C joins continued lines before it reads comments, and deletes each
// backslash-newline pair rather than leaving a space, so a `/` and a `*` on two
// continued lines open a comment.
function spliceLines(source: string): string {
  return source.replace(/\\\r?\n/g, "");
}

function stripComments(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (c === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      // A block comment becomes a space, as in C, so it never joins the tokens on
      // either side (`#if/**/defined(X)` stays an `#if`); its newlines stay so
      // directives are still read line by line.
      out += ` ${source.slice(i, stop).replace(/[^\n]/g, "")}`;
      i = stop;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < source.length && source[j] !== c && source[j] !== "\n") {
        if (source[j] === "\\") j++;
        j++;
      }
      out += source.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const PUNCTUATORS = [
  "...",
  "<<=",
  ">>=",
  "->",
  "::",
  "##",
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "++",
  "--",
  "<<",
  ">>",
  "+=",
  "-=",
  "*=",
  "/=",
  "|=",
  "&=",
  "^=",
];

function decodeString(body: string): string {
  return body.replace(/\\(.)/g, (_, ch: string) => (ch === "n" ? "\n" : ch === "t" ? "\t" : ch));
}

function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < line.length) {
    const c = line[i] as string;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_]\w*/.exec(line.slice(i)) as RegExpExecArray;
      tokens.push({ kind: "ident", text: m[0] });
      i += m[0].length;
      continue;
    }
    if (/\d/.test(c) || (c === "." && /\d/.test(line[i + 1] ?? ""))) {
      const m = /^(0[xX][0-9a-fA-F]+|\d*\.?\d+(?:[eE][+-]?\d+)?)[uUlLfF]*/.exec(
        line.slice(i),
      ) as RegExpExecArray;
      tokens.push({ kind: "number", text: m[0] });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < line.length && line[j] !== c) {
        if (line[j] === "\\") j++;
        j++;
      }
      const text = line.slice(i, j + 1);
      tokens.push(
        c === '"'
          ? { kind: "string", text, value: decodeString(line.slice(i + 1, j)) }
          : { kind: "char", text },
      );
      i = j + 1;
      continue;
    }
    const punct = PUNCTUATORS.find((p) => line.startsWith(p, i)) ?? c;
    tokens.push({ kind: "punct", text: punct });
    i += punct.length;
  }
  return tokens;
}

interface Macro {
  readonly params: string[] | null;
  readonly body: Token[];
}

interface DirectiveToken {
  readonly directive: string;
}

const NO_GUARDS: ReadonlySet<string> = new Set();

const CONDITIONAL_DIRECTIVES = new Set(["if", "ifdef", "ifndef", "elif", "else", "endif"]);

// Collects `#define`/`#undef` in source order and keeps only the first branch of
// every `#if` group (the `#else` branch of `#if 0`, and of an `#ifdef` naming one
// of `skippedGuards`), so both arms of a platform switch never land in one
// brace-matched body. With `marksConditionals`, each `#if`, `#ifdef`, `#ifndef`,
// `#elif`, `#else` and `#endif` line also leaves one `directive` token in place,
// live or not, so a read can tell where a dropped arm sat; arm selection is
// unchanged. Every group opens with an `#if*` and closes with `#endif`, so a
// group whose middle arm is not recognized here is still marked.
function readLines(
  source: string,
  skippedGuards: ReadonlySet<string> = NO_GUARDS,
  marksConditionals = false,
): Array<Token[] | DirectiveToken> {
  const joined = stripComments(spliceLines(source));
  const out: Array<Token[] | DirectiveToken> = [];
  const stack: Array<{ active: boolean; taken: boolean }> = [];
  const active = () => stack.every((frame) => frame.active);
  for (const raw of joined.split("\n")) {
    const line = raw.trim();
    const directive = /^#\s*(\w+)\s*(.*)$/.exec(line);
    if (directive) {
      const [, name, rest] = directive as unknown as [string, string, string];
      if (marksConditionals && CONDITIONAL_DIRECTIVES.has(name)) {
        out.push([{ kind: "directive", text: `#${name}` }]);
      }
      if (name === "if" || name === "ifdef" || name === "ifndef") {
        const skipped =
          (name === "if" && rest.trim() === "0") ||
          (name === "ifdef" && skippedGuards.has(rest.trim()));
        stack.push({ active: !skipped, taken: !skipped });
      } else if (name === "elif" || name === "else") {
        const frame = stack[stack.length - 1];
        if (frame) {
          frame.active = !frame.taken;
          frame.taken = true;
        }
      } else if (name === "endif") {
        stack.pop();
      } else if (active() && (name === "define" || name === "undef")) {
        out.push({ directive: `${name} ${rest}` });
      }
      continue;
    }
    if (active() && line.length > 0) out.push(tokenize(line));
  }
  return out;
}

function parseDefine(text: string): [string, Macro] | null {
  const m = /^(\w+)(\(([^)]*)\))?\s*(.*)$/.exec(text);
  if (!m) return null;
  const [, name, hasParams, params, body] = m as unknown as [
    string,
    string,
    string,
    string,
    string,
  ];
  return [
    name,
    {
      params: hasParams
        ? params
            .split(",")
            .map((p) => p.trim())
            .filter((p) => p.length > 0)
        : null,
      body: tokenize(body),
    },
  ];
}

function collectArgs(tokens: Token[], open: number): { args: Token[][]; end: number } | null {
  if (tokens[open]?.text !== "(") return null;
  const args: Token[][] = [[]];
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    const t = tokens[i] as Token;
    if (t.text === "(") {
      depth++;
      if (depth === 1) continue;
    } else if (t.text === ")") {
      depth--;
      if (depth === 0)
        return { args: args.length === 1 && args[0]?.length === 0 ? [] : args, end: i };
    } else if (t.text === "," && depth === 1) {
      args.push([]);
      continue;
    }
    (args[args.length - 1] as Token[]).push(t);
  }
  return null;
}

function paste(left: Token, right: Token): Token {
  const text = left.text + right.text;
  return tokenize(text)[0] ?? { kind: "ident", text };
}

function expand(tokens: Token[], macros: Map<string, Macro>, hide: ReadonlySet<string>): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as Token;
    const macro = t.kind === "ident" && !hide.has(t.text) ? macros.get(t.text) : undefined;
    if (!macro) {
      out.push(t);
      continue;
    }
    const inner = new Set(hide).add(t.text);
    if (macro.params === null) {
      out.push(...expand(macro.body, macros, inner));
      continue;
    }
    const call = collectArgs(tokens, i + 1);
    if (!call) {
      out.push(t);
      continue;
    }
    const params = macro.params;
    const argOf = (name: string): Token[] | undefined => {
      const index = params.indexOf(name);
      return index === -1 ? undefined : (call.args[index] ?? []);
    };
    const substituted: Token[] = [];
    const body = macro.body;
    for (let j = 0; j < body.length; j++) {
      const b = body[j] as Token;
      if (b.text === "#" && body[j + 1]?.kind === "ident" && argOf((body[j + 1] as Token).text)) {
        const arg = argOf((body[j + 1] as Token).text) as Token[];
        const value = arg.map((a) => a.text).join("");
        substituted.push({ kind: "string", text: JSON.stringify(value), value });
        j++;
        continue;
      }
      if (b.text === "##") {
        const left = substituted.pop();
        const nextToken = body[j + 1];
        j++;
        if (!left || !nextToken) continue;
        const right = argOf(nextToken.text) ?? [nextToken];
        const [head, ...rest] = right;
        substituted.push(head ? paste(left, head) : left, ...rest);
        continue;
      }
      const arg = b.kind === "ident" ? argOf(b.text) : undefined;
      if (arg) {
        substituted.push(...(body[j + 1]?.text === "##" ? arg : expand(arg, macros, hide)));
      } else {
        substituted.push(b);
      }
    }
    out.push(...expand(substituted, macros, inner));
    i = call.end;
  }
  return out;
}

function mergeStrings(tokens: Token[]): Token[] {
  const out: Token[] = [];
  for (const t of tokens) {
    const last = out[out.length - 1];
    if (t.kind === "string" && last?.kind === "string") {
      const value = (last.value ?? "") + (t.value ?? "");
      out[out.length - 1] = { kind: "string", text: JSON.stringify(value), value };
    } else {
      out.push(t);
    }
  }
  return out;
}

function preprocess(
  source: string,
  skippedGuards: ReadonlySet<string> = NO_GUARDS,
  marksConditionals = false,
): Token[] {
  const macros = new Map<string, Macro>();
  const lines = readLines(source, skippedGuards, marksConditionals);
  const out: Token[] = [];
  let pending: Token[] = [];
  const flush = () => {
    out.push(...expand(pending, macros, new Set()));
    pending = [];
  };
  for (const line of lines) {
    if ("directive" in line) {
      flush();
      const [kind, rest] = [line.directive.slice(0, 6), line.directive.slice(7)];
      if (kind === "define") {
        const parsed = parseDefine(rest);
        if (parsed) macros.set(parsed[0], parsed[1]);
      } else {
        macros.delete(rest.trim());
      }
      continue;
    }
    pending.push(...line);
  }
  flush();
  return mergeStrings(out);
}

// ---------------------------------------------------------------------------
// Source model

interface CFunction {
  readonly name: string;
  readonly file: string;
  readonly takesLuaState: boolean;
  readonly params: string[];
  readonly body: Token[];
}

interface RegTable {
  readonly name: string;
  readonly file: string;
  readonly entries: Array<{ lua: string; cFunction: string }>;
}

interface SourceFile {
  readonly file: string;
  readonly tokens: Token[];
  readonly functions: CFunction[];
  readonly tables: RegTable[];
}

const KEYWORDS = new Set(["if", "for", "while", "switch", "return", "sizeof", "catch"]);

function matchClose(tokens: readonly Token[], open: number): number {
  const opener = tokens[open]?.text;
  const closer = opener === "(" ? ")" : opener === "{" ? "}" : "]";
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    const text = (tokens[i] as Token).text;
    if (text === opener) depth++;
    else if (text === closer && --depth === 0) return i;
  }
  return tokens.length - 1;
}

function splitTopLevel(tokens: readonly Token[], separator: string): Token[][] {
  const parts: Token[][] = [[]];
  let depth = 0;
  for (const t of tokens) {
    if (t.text === "(" || t.text === "{" || t.text === "[") depth++;
    else if (t.text === ")" || t.text === "}" || t.text === "]") depth--;
    if (t.text === separator && depth === 0) parts.push([]);
    else (parts[parts.length - 1] as Token[]).push(t);
  }
  return parts;
}

function findFunctions(file: string, tokens: readonly Token[]): CFunction[] {
  const functions: CFunction[] = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    const t = tokens[i] as Token;
    if (t.kind !== "ident" || KEYWORDS.has(t.text) || tokens[i + 1]?.text !== "(") continue;
    const close = matchClose(tokens, i + 1);
    let brace = close + 1;
    while (tokens[brace]?.text === "const") brace++;
    if (tokens[brace]?.text !== "{") continue;
    const paramTokens = tokens.slice(i + 2, close);
    const params = splitTopLevel(paramTokens, ",");
    const first = params[0] ?? [];
    const end = matchClose(tokens, brace);
    functions.push({
      name: t.text,
      file,
      takesLuaState: first.some((p) => p.text === "lua_State") && first.some((p) => p.text === "*"),
      params: params.map((p) => [...p].reverse().find((x) => x.kind === "ident")?.text ?? ""),
      body: tokens.slice(brace + 1, end),
    });
    i = end;
  }
  return functions;
}

function lastIdent(tokens: readonly Token[]): string | undefined {
  return [...tokens].reverse().find((t) => t.kind === "ident")?.text;
}

function findTables(file: string, tokens: readonly Token[]): RegTable[] {
  const tables: RegTable[] = [];
  for (let i = 0; i < tokens.length - 4; i++) {
    const t = tokens[i] as Token;
    if (t.text !== "luaL_reg" && t.text !== "luaL_Reg") continue;
    const name = tokens[i + 1] as Token;
    if (name.kind !== "ident" || tokens[i + 2]?.text !== "[") continue;
    let open = i + 3;
    while (open < tokens.length && tokens[open]?.text !== "{" && tokens[open]?.text !== ";") open++;
    if (tokens[open]?.text !== "{") continue;
    const end = matchClose(tokens, open);
    const entries: RegTable["entries"] = [];
    for (const entry of splitTopLevel(tokens.slice(open + 1, end), ",")) {
      if (entry[0]?.text !== "{") continue;
      const [key, value] = splitTopLevel(entry.slice(1, -1), ",");
      const lua = key?.[0];
      const cFunction = value ? lastIdent(value) : undefined;
      if (lua?.kind === "string" && cFunction) entries.push({ lua: lua.value ?? "", cFunction });
    }
    tables.push({ name: name.text, file, entries });
    i = end;
  }
  return tables;
}

// Paths are recorded with `/` on every platform: backend and directory checks
// match on segments such as `/box2d/v2/`.
function listCpp(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".cpp"))
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
}

function loadSource(
  dir: string,
  file: string,
  skippedGuards: ReadonlySet<string> = NO_GUARDS,
  marksConditionals = false,
): SourceFile {
  const tokens = preprocess(
    readFileSync(join(dir, file), "utf8"),
    skippedGuards,
    marksConditionals,
  );
  return {
    file,
    tokens,
    functions: findFunctions(file, tokens),
    tables: findTables(file, tokens),
  };
}

function loadSources(dir: string): SourceFile[] {
  return listCpp(dir).map((file) => loadSource(dir, file));
}

class Index {
  private readonly functionsByName = new Map<string, CFunction[]>();
  private readonly tablesByName = new Map<string, RegTable[]>();

  constructor(readonly files: readonly SourceFile[]) {
    for (const file of files) {
      for (const fn of file.functions) push(this.functionsByName, fn.name, fn);
      for (const table of file.tables) push(this.tablesByName, table.name, table);
    }
  }

  // The caller's own file first, then its directory, so a Box2D v2 source
  // resolves the v2 helper and never its v3 namesake; none defined elsewhere.
  functionsInDirectory(name: string, fromFile: string): CFunction[] {
    const all = this.functionsByName.get(name) ?? [];
    const local = all.filter((fn) => fn.file === fromFile);
    if (local.length > 0) return local;
    const dir = fromFile.slice(0, fromFile.lastIndexOf("/") + 1);
    return all.filter((fn) => fn.file.startsWith(dir) && !fn.file.slice(dir.length).includes("/"));
  }

  // `functionsInDirectory`, else every definition of the name anywhere, as a
  // helper such as `dmScript::CheckVector3`, defined under `script/`, is called
  // from `gamesys/`.
  functionsNamed(name: string, fromFile: string): CFunction[] {
    const near = this.functionsInDirectory(name, fromFile);
    return near.length > 0 ? near : (this.functionsByName.get(name) ?? []);
  }

  table(name: string, fromFile: string): RegTable | undefined {
    const all = this.tablesByName.get(name) ?? [];
    return all.find((t) => t.file === fromFile) ?? (all.length === 1 ? all[0] : undefined);
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

// ---------------------------------------------------------------------------
// Calls and guards

interface Call {
  readonly callee: string;
  readonly args: Token[][];
  readonly guards: readonly Guard[];
  // Evaluated as a branch condition rather than for its value.
  readonly branches?: true;
}

interface Guard {
  readonly condition: Token[];
  readonly positive: boolean;
  // A `switch` head: it guards every `case` alike, so it picks no branch.
  readonly switch?: true;
}

// A `for` or `while` body that can run zero times, which an event lists
// outermost first. Only its identity matters: the return walk resumes after it
// when a return or raise inside ends one iteration. The probe survey reads it
// too: a raise inside never makes a probe a check. It stays out of the guards,
// which decide slot findings and branch keys a loop condition must not add to.
type Loop = object;

// Each literal-bound `for` counter an event runs under, on the walk that unrolls
// such loops: its value for that iteration, and the first and last tokens of the
// loop's body, which locate the assignments that see the value. A local
// assigned before the loop keeps what it held there, even when the counter
// shadows a name it was computed from.
interface Counter {
  readonly value: number;
  readonly first: Token;
  readonly last: Token;
}

type Counters = ReadonlyMap<string, Counter>;

type Event =
  | {
      readonly type: "call";
      readonly call: Call;
      readonly loops?: readonly Loop[];
      readonly counters?: Counters;
    }
  | {
      readonly type: "return";
      readonly value: Token[];
      readonly guards: readonly Guard[];
      readonly loops?: readonly Loop[];
      readonly counters?: Counters;
    };

function scanExpression(
  tokens: Token[],
  guards: readonly Guard[],
  events: Event[],
  branches = false,
): void {
  // A comma operator binds looser than `=`, `?:`, `||` and `&&`, and its
  // operands run in turn whatever guard an earlier one sets.
  const operands = commaOperands(tokens);
  if (operands.length > 1) {
    for (const operand of operands) scanExpression(operand, guards, events, branches);
    return;
  }
  // `bool recursive = top >= 2 && lua_toboolean(L, 2)`: the target takes no
  // part in the conditions the value is built from.
  const assign = topLevelIndex(tokens, "=");
  if (assign !== -1) {
    scanExpression(tokens.slice(0, assign), guards, events, branches);
    scanExpression(tokens.slice(assign + 1), guards, events, branches);
    return;
  }
  const question = topLevelIndex(tokens, "?");
  if (question !== -1) {
    const colon = matchingColon(tokens, question);
    const condition = tokens.slice(0, question);
    scanExpression(condition, guards, events, true);
    scanExpression(
      tokens.slice(question + 1, colon),
      [...guards, { condition, positive: true }],
      events,
    );
    scanExpression(tokens.slice(colon + 1), [...guards, { condition, positive: false }], events);
    return;
  }
  // `a && b` evaluates b only once a holds, and `a || b` only once a fails.
  for (const [joiner, positive] of [
    ["||", false],
    ["&&", true],
  ] as const) {
    const parts = splitTopLevel(tokens, joiner);
    if (parts.length < 2) continue;
    let scoped = guards;
    for (const part of parts) {
      scanExpression(part, scoped, events, branches);
      scoped = [...scoped, { condition: part, positive }];
    }
    return;
  }
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as Token;
    // A parenthesized group is an expression of its own, so a ternary, `&&` or
    // `||` inside it guards the calls in its arms as it does without the
    // parentheses. A call's own parenthesis never gets here: it is skipped with
    // its callee.
    if (t.text === "(") {
      const close = matchClose(tokens, i);
      scanExpression(tokens.slice(i + 1, close), guards, events, branches);
      i = close;
      continue;
    }
    if (t.kind !== "ident" || KEYWORDS.has(t.text)) continue;
    const open = i + 1 + templateArgumentsLength(tokens, i + 1);
    if (tokens[open]?.text !== "(") continue;
    const close = matchClose(tokens, open);
    const args = splitTopLevel(tokens.slice(open + 1, close), ",");
    let qualified = t.text;
    for (
      let q = i - 1;
      q > 0 && tokens[q]?.text === "::" && tokens[q - 1]?.kind === "ident";
      q -= 2
    ) {
      qualified = `${(tokens[q - 1] as Token).text}::${qualified}`;
    }
    // An error message's arguments describe the failure; they read nothing the
    // call accepts. The arguments run before the call, so their pushes land
    // beneath whatever the call pushes.
    if (!ERROR_CALLS.has(t.text)) for (const arg of args) scanExpression(arg, guards, events);
    events.push({
      type: "call",
      call: { callee: qualified, args, guards, ...(branches ? { branches: true as const } : {}) },
    });
    i = close;
  }
}

// The length of `<bool>` in `CheckFieldValue<bool>(...)`: type names only, so a
// comparison such as `a < b` is never read as one.
function templateArgumentsLength(tokens: readonly Token[], at: number): number {
  if (tokens[at]?.text !== "<") return 0;
  for (let j = at + 1; j < tokens.length; j++) {
    const text = (tokens[j] as Token).text;
    if (text === ">") return j - at + 1;
    if (tokens[j]?.kind !== "ident" && text !== "::" && text !== "*" && text !== ",") return 0;
  }
  return 0;
}

// The operands of a comma operator: the token runs between commas outside any
// group. A comma that comes while a `?` waits for its `:` belongs to the
// ternary's middle arm, and one in the template arguments of a call such as
// `PushPair<int, int>(L, a, b)`, a construction such as
// `std::pair<int, int>{0, n}` or a scoped name such as
// `Reader<int, int>::Read(L, 1)` separates nothing. A comparison never takes a
// braced list as its right operand, and takes `::` only before a global-scope
// name, so those followers mark a template list. An identifier after the `>`
// keeps splitting: `a < b, c > d` is two comparisons.
function commaOperands(tokens: readonly Token[]): Token[][] {
  const operands: Token[][] = [[]];
  let depth = 0;
  let pendingColons = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as Token;
    const operand = operands[operands.length - 1] as Token[];
    const template = t.kind === "ident" ? templateArgumentsLength(tokens, i + 1) : 0;
    const follower = tokens[i + 1 + template]?.text;
    if (template > 0 && (follower === "(" || follower === "{" || follower === "::")) {
      operand.push(...tokens.slice(i, i + 1 + template));
      i += template;
      continue;
    }
    if (t.text === "(" || t.text === "[" || t.text === "{") depth++;
    else if (t.text === ")" || t.text === "]" || t.text === "}") depth--;
    else if (depth === 0 && t.text === "?") pendingColons++;
    else if (depth === 0 && t.text === ":" && pendingColons > 0) pendingColons--;
    else if (depth === 0 && t.text === "," && pendingColons === 0) {
      operands.push([]);
      continue;
    }
    operand.push(t);
  }
  return operands;
}

function topLevelIndex(tokens: readonly Token[], text: string): number {
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = (tokens[i] as Token).text;
    if (t === "(" || t === "[" || t === "{") depth++;
    else if (t === ")" || t === "]" || t === "}") depth--;
    else if (t === text && depth === 0) return i;
  }
  return -1;
}

function matchingColon(tokens: readonly Token[], question: number): number {
  let depth = 0;
  let nested = 0;
  for (let i = question + 1; i < tokens.length; i++) {
    const t = (tokens[i] as Token).text;
    if (t === "(" || t === "[" || t === "{") depth++;
    else if (t === ")" || t === "]" || t === "}") depth--;
    else if (depth === 0 && t === "?") nested++;
    else if (depth === 0 && t === ":") {
      if (nested === 0) return i;
      nested--;
    }
  }
  return tokens.length;
}

// Walks statements in order, recording every call with the conditions that
// must hold for it to run. A return is recorded after the calls in its value,
// which run before it leaves. With `unroll`, the body of a `for` loop over a
// literal range is recorded once per counter value (see `literalCounter`).
function walkStatements(
  tokens: Token[],
  guards: readonly Guard[],
  events: Event[],
  unroll = false,
): void {
  let i = 0;
  let scoped = guards;
  while (i < tokens.length) {
    const early = earlyReturnCondition(tokens, i);
    i = walkStatement(tokens, i, scoped, events, unroll);
    if (early) scoped = [...scoped, { condition: early, positive: false }];
  }
}

// The condition of an `if` with no `else` whose branch ends in a plain return,
// as in `if (lua_isnoneornil(L, i)) return fallback;`: the statements after it
// run only when the condition failed. An error return is left out, because it
// refuses the call rather than skipping the rest.
function earlyReturnCondition(tokens: Token[], i: number): Token[] | undefined {
  if (tokens[i]?.text !== "if" || tokens[i + 1]?.text !== "(") return undefined;
  const close = matchClose(tokens, i + 1);
  let branch: Token[];
  let after: number;
  if (tokens[close + 1]?.text === "{") {
    const end = matchClose(tokens, close + 1);
    branch = tokens.slice(close + 2, end);
    after = end + 1;
  } else {
    let end = close + 1;
    while (end < tokens.length && tokens[end]?.text !== ";") end++;
    branch = tokens.slice(close + 1, end + 1);
    after = end + 1;
  }
  if (tokens[after]?.text === "else") return undefined;
  const statements = splitTopLevel(branch, ";");
  let last = statements[statements.length - 2] ?? [];
  const brace = last.map((t) => t.text).lastIndexOf("}");
  if (brace !== -1) last = last.slice(brace + 1);
  if (last[0]?.text !== "return") return undefined;
  const value = last.slice(1);
  const head = value[0]?.kind === "ident" ? guardedCall({ tokens: value, positive: true }) : null;
  if (head && ERROR_CALLS.has(baseName(head.name))) return undefined;
  return tokens.slice(i + 2, close);
}

function walkStatement(
  tokens: Token[],
  i: number,
  guards: readonly Guard[],
  events: Event[],
  unroll = false,
): number {
  const t = tokens[i] as Token;
  if (t.text === "{") {
    const end = matchClose(tokens, i);
    walkStatements(tokens.slice(i + 1, end), guards, events, unroll);
    return end + 1;
  }
  if (t.text === "if" && tokens[i + 1]?.text === "(") {
    const close = matchClose(tokens, i + 1);
    const condition = tokens.slice(i + 2, close);
    scanExpression(condition, guards, events, true);
    const thenEnd = walkStatement(
      tokens,
      close + 1,
      [...guards, { condition, positive: true }],
      events,
      unroll,
    );
    if (tokens[thenEnd]?.text === "else") {
      return walkStatement(
        tokens,
        thenEnd + 1,
        [...guards, { condition, positive: false }],
        events,
        unroll,
      );
    }
    return thenEnd;
  }
  if (
    (t.text === "for" || t.text === "while" || t.text === "switch") &&
    tokens[i + 1]?.text === "("
  ) {
    const close = matchClose(tokens, i + 1);
    const head = tokens.slice(i + 2, close);
    scanExpression(head, guards, events, t.text !== "for");
    const inner =
      t.text === "switch"
        ? [...guards, { condition: head, positive: true, switch: true as const }]
        : guards;
    const start = events.length;
    const end = walkStatement(tokens, close + 1, inner, events, unroll);
    const counter =
      unroll && t.text === "for" ? literalCounter(head, tokens.slice(close + 1, end)) : undefined;
    if (counter) {
      events.length = start;
      const first = tokens[close + 1] as Token;
      const last = tokens[end - 1] as Token;
      for (const value of counter.values) {
        const from = events.length;
        walkStatement(tokens, close + 1, inner, events, unroll);
        for (let k = from; k < events.length; k++) {
          const event = events[k] as Event;
          events[k] = {
            ...event,
            counters: new Map([[counter.name, { value, first, last }], ...(event.counters ?? [])]),
          };
        }
      }
    }
    if (t.text !== "switch" && canSkipBody(t.text, head)) {
      const loop: Loop = {};
      for (let k = start; k < events.length; k++) {
        const event = events[k] as Event;
        events[k] = { ...event, loops: [loop, ...(event.loops ?? [])] };
      }
    }
    return end;
  }
  if (t.text === "do") {
    const end = walkStatement(tokens, i + 1, guards, events, unroll);
    return walkStatement(tokens, end + 1, guards, events, unroll);
  }
  if ((t.text === "case" || t.text === "default") && tokens[i + 1]) {
    let j = i + 1;
    while (j < tokens.length && tokens[j]?.text !== ":") j++;
    return j + 1;
  }
  if (t.text === ";") return i + 1;
  let end = i;
  let depth = 0;
  while (end < tokens.length) {
    const text = (tokens[end] as Token).text;
    if (text === "(" || text === "[" || text === "{") depth++;
    else if (text === ")" || text === "]" || text === "}") depth--;
    else if (text === ";" && depth === 0) break;
    end++;
  }
  const statement = tokens.slice(i, end);
  const value = t.text === "return" ? statement.slice(1) : statement;
  scanExpression(value, guards, events);
  if (t.text === "return") events.push({ type: "return", value, guards });
  return end + 1;
}

// Whether a `for` or `while` can run its body zero times: its condition is
// neither absent nor a constant true. Parentheses that wrap the whole
// condition are removed before the check, so `while ((1))` cannot skip. A
// range-for may walk an empty range.
function canSkipBody(keyword: string, head: readonly Token[]): boolean {
  let condition: readonly Token[] = head;
  if (keyword === "for") {
    const parts = splitTopLevel(head, ";");
    if (parts.length !== 3) return true;
    condition = parts[1] as Token[];
  }
  while (condition[0]?.text === "(" && matchClose(condition, 0) === condition.length - 1) {
    condition = condition.slice(1, -1);
  }
  const text = tokensText(condition);
  return text !== "" && text !== "1" && text !== "true";
}

// Past this many iterations a loop over a literal range is walked once, as any
// other loop.
const MAX_UNROLLED_ITERATIONS = 16;

// The counter of a `for` loop whose header is `<type> c = A; c < B; ++c` and the
// values it takes, where A and B are integer literals, the bound may be
// `c <= B` and the step `c++` or `c += 1`. A loop that would run more than
// `MAX_UNROLLED_ITERATIONS` times, whose body changes `c`, or whose body can
// leave an iteration early through `break`, `continue` or `goto` (which no guard
// records) has none.
function literalCounter(
  head: readonly Token[],
  body: readonly Token[],
): { name: string; values: number[] } | undefined {
  const [init = [], condition = [], step = [], ...rest] = splitTopLevel(head, ";");
  if (rest.length > 0) return undefined;
  const assign = init.findIndex((t) => t.text === "=");
  const counter = init[assign - 1];
  if (assign < 1 || counter?.kind !== "ident") return undefined;
  if (!init.slice(0, assign - 1).every((t) => t.kind === "ident" || t.text === "::")) {
    return undefined;
  }
  const name = counter.text;
  const first = intLiteral(init.slice(assign + 1));
  const bound = intLiteral(condition.slice(2));
  const op = condition[1]?.text;
  if (first === undefined || bound === undefined || condition[0]?.text !== name) return undefined;
  if (op !== "<" && op !== "<=") return undefined;
  if (![`++ ${name}`, `${name} ++`, `${name} += 1`].includes(tokensText(step))) return undefined;
  const count = (op === "<" ? bound : bound + 1) - first;
  if (count > MAX_UNROLLED_ITERATIONS) return undefined;
  if (body.some((t) => t.text === "break" || t.text === "continue" || t.text === "goto")) {
    return undefined;
  }
  if (body.some((t, i) => t.text === name && nameChangeAt(body, i) !== undefined)) {
    return undefined;
  }
  return { name, values: Array.from({ length: Math.max(0, count) }, (_, k) => first + k) };
}

const COMPOUND_ASSIGNMENTS = new Set(["+=", "-=", "*=", "/=", "|=", "&=", "^=", "<<=", ">>="]);

// How the variable named at `i` is written there: `assign` for `name = value`,
// `change` for an increment, a compound assignment or taking its address, and
// undefined for a read. A member such as `def.index` is never the variable.
function nameChangeAt(tokens: readonly Token[], i: number): "assign" | "change" | undefined {
  if (tokens[i]?.kind !== "ident") return undefined;
  const before = tokens[i - 1]?.text;
  if (before === "." || before === "->" || before === "::") return undefined;
  const after = tokens[i + 1]?.text ?? "";
  if (after === "=") return "assign";
  if (after === "++" || after === "--" || COMPOUND_ASSIGNMENTS.has(after)) return "change";
  // `%=` is not one punctuator to the lexer.
  if (after === "%" && tokens[i + 2]?.text === "=") return "change";
  if (before === "++" || before === "--") return "change";
  if (before === "&" && ["(", ",", "="].includes(tokens[i - 2]?.text ?? "")) return "change";
  return undefined;
}

// The expression that starts at `start` and runs to the `;` or `,` ending it,
// or to the bracket closing around it.
function expressionAt(tokens: readonly Token[], start: number): Token[] {
  let depth = 0;
  let end = start;
  for (; end < tokens.length; end++) {
    const text = (tokens[end] as Token).text;
    if (text === "(" || text === "[" || text === "{") depth++;
    else if (text === ")" || text === "]" || text === "}") {
      if (depth === 0) break;
      depth--;
    } else if (depth === 0 && (text === ";" || text === ",")) break;
  }
  return tokens.slice(start, end);
}

// ---------------------------------------------------------------------------
// Slot analysis

const CHECK_KINDS: ReadonlyMap<string, readonly LuaKind[]> = new Map<string, LuaKind[]>([
  ["luaL_checknumber", ["number"]],
  ["luaL_checkinteger", ["number"]],
  ["luaL_checkint", ["number"]],
  ["luaL_checklong", ["number"]],
  ["luaL_optnumber", ["number"]],
  ["luaL_optinteger", ["number"]],
  ["luaL_optint", ["number"]],
  ["lua_tonumber", ["number"]],
  ["lua_tointeger", ["number"]],
  ["luaL_checkstring", ["string"]],
  ["luaL_checklstring", ["string"]],
  ["luaL_optstring", ["string"]],
  ["luaL_optlstring", ["string"]],
  ["lua_tostring", ["string"]],
  ["lua_tolstring", ["string"]],
  ["lua_toboolean", ["boolean"]],
  ["CheckBoolean", ["boolean"]],
  ["CheckHash", ["hash"]],
  ["ToHash", ["hash"]],
  ["CheckHashOrString", ["hash", "string"]],
  ["CheckURL", ["url"]],
  ["ResolveURL", ["url", "string", "hash"]],
  ["CheckVector3", ["vector3"]],
  ["ToVector3", ["vector3"]],
  ["ToVector4", ["vector4"]],
  ["ToQuat", ["quat"]],
  ["ToMatrix4", ["matrix4"]],
  ["ToVector", ["vector"]],
  ["ToURL", ["url"]],
  ["CheckVector4", ["vector4"]],
  ["CheckQuat", ["quat"]],
  ["CheckMatrix4", ["matrix4"]],
  ["CheckVector", ["vector"]],
  ["CheckBuffer", ["buffer"]],
  ["CheckBufferUnpack", ["buffer"]],
  ["CheckBufferNoError", ["buffer"]],
  ["CheckUserType", ["userdata"]],
  ["lua_touserdata", ["userdata"]],
  ["CreateCallback", ["function"]],
]);

// Readers that convert or return null for an argument of the wrong kind rather
// than raise on it.
const UNCHECKED_READS = new Set([
  "ToHash",
  "lua_toboolean",
  "lua_tonumber",
  "lua_tointeger",
  "lua_tostring",
  "lua_tolstring",
  "lua_touserdata",
  "ToVector3",
  "ToVector4",
  "ToQuat",
  "ToMatrix4",
  "ToVector",
  "ToURL",
]);

// `dmScript::ResolveURL` reads an absent or nil slot as the calling script's own
// URL, so a slot it alone reads can be omitted.
const OPTIONAL_CHECKS = new Set([
  "ResolveURL",
  "luaL_optnumber",
  "luaL_optinteger",
  "luaL_optint",
  "luaL_optstring",
  "luaL_optlstring",
]);

// Checks that raise on nil: the kinds above less the readers that convert it
// and the ones that substitute a default. `CheckBufferNoError` returns null.
const NIL_REFUSING_CHECKS = new Set(
  [...CHECK_KINDS.keys()].filter(
    (name) =>
      !UNCHECKED_READS.has(name) && !OPTIONAL_CHECKS.has(name) && name !== "CheckBufferNoError",
  ),
);

const TYPE_CONSTANTS: ReadonlyMap<string, LuaKind> = new Map<string, LuaKind>([
  ["LUA_TNUMBER", "number"],
  ["LUA_TSTRING", "string"],
  ["LUA_TBOOLEAN", "boolean"],
  ["LUA_TTABLE", "table"],
  ["LUA_TFUNCTION", "function"],
  ["LUA_TUSERDATA", "userdata"],
  ["LUA_TLIGHTUSERDATA", "userdata"],
  ["LUA_TNIL", "nil"],
]);

const IS_GUARDS: ReadonlyMap<string, LuaKind> = new Map<string, LuaKind>([
  ["lua_isnumber", "number"],
  ["lua_isstring", "string"],
  ["lua_istable", "table"],
  ["lua_isfunction", "function"],
  ["lua_isboolean", "boolean"],
  ["lua_isuserdata", "userdata"],
  ["IsURL", "url"],
  ["IsHash", "hash"],
  ["IsVector3", "vector3"],
  ["IsVector4", "vector4"],
  ["IsQuat", "quat"],
  ["IsMatrix4", "matrix4"],
  ["IsVector", "vector"],
  ["IsBuffer", "buffer"],
]);

const NIL_GUARDS = new Set(["lua_isnil", "lua_isnoneornil", "lua_isnone"]);

const PUSH_KINDS: ReadonlyMap<string, LuaKind> = new Map<string, LuaKind>([
  ["lua_pushnumber", "number"],
  ["lua_pushinteger", "number"],
  ["lua_pushstring", "string"],
  ["lua_pushlstring", "string"],
  ["lua_pushliteral", "string"],
  ["lua_pushfstring", "string"],
  ["lua_pushboolean", "boolean"],
  ["lua_pushnil", "nil"],
  ["lua_newtable", "table"],
  ["lua_createtable", "table"],
  ["lua_pushcfunction", "function"],
  ["lua_pushcclosure", "function"],
  ["lua_pushlightuserdata", "userdata"],
  ["lua_newuserdata", "userdata"],
  ["luaL_getmetatable", "table"],
  ["PushHash", "hash"],
  ["PushURL", "url"],
  ["PushVector3", "vector3"],
  ["PushVector4", "vector4"],
  ["PushQuat", "quat"],
  ["PushMatrix4", "matrix4"],
  ["PushVector", "vector"],
  ["PushBuffer", "buffer"],
]);

const POPS: ReadonlyMap<string, number> = new Map([
  ["lua_setfield", 1],
  ["lua_rawseti", 1],
  ["lua_setmetatable", 1],
  ["lua_settable", 2],
  ["lua_rawset", 2],
  // `dmScript::Ref` stores the top value in a registry table and pops it.
  ["Ref", 1],
]);

const ERROR_CALLS = new Set([
  "luaL_error",
  "luaL_argerror",
  "luaL_typerror",
  "DM_LUA_ERROR",
  "ReportPathError",
]);

const MAX_HELPER_DEPTH = 3;

function baseName(callee: string): string {
  return callee.slice(callee.lastIndexOf(":") + 1);
}

// What each name holds as an integer; `null` for a top-relative stack index,
// whose absolute position is unknown.
type Env = ReadonlyMap<string, number | null>;

// Env key carrying the caller's stack-top copy into a helper; not a C identifier.
const TOP_COPY = "#top";

// How a call moves the stack top; a helper is assumed to leave it balanced.
function stackDelta(name: string, args: readonly Token[][]): number {
  if (PUSH_KINDS.has(name)) return 1;
  if (name === "lua_getfield" || name === "lua_rawgeti" || name === "lua_next") return 1;
  if (name === "lua_gettable" || name === "lua_rawget") return 0;
  if (name === "lua_pop") return -(intLiteral(args[1] ?? []) ?? 0);
  return -(POPS.get(name) ?? 0);
}

// A C integer literal, decimal or hexadecimal with any `u`/`l` suffix, or its
// negation. A float such as `1.0f` is none, so it never names a stack index.
function intLiteral(tokens: readonly Token[]): number | undefined {
  const negated = tokens.length === 2 && tokens[0]?.text === "-";
  const literal = negated ? tokens[1] : tokens.length === 1 ? tokens[0] : undefined;
  if (literal?.kind !== "number") return undefined;
  const digits = /^(0[xX][0-9a-fA-F]+|\d+)[uUlL]*$/.exec(literal.text)?.[1];
  if (digits === undefined) return undefined;
  return negated ? -Number(digits) : Number(digits);
}

// What one reading of a binding takes a userdata probe to answer: the argument
// at `slot` is, or is not, the userdata the probe looks for.
interface ProbeFact {
  readonly slot: number;
  readonly yes: boolean;
}

// Where an index expression looks up the helpers it calls, how deep the
// function it sits in was followed, the probe answer its reading assumes, and
// where it notes each probed slot whose `probe(...) ? a : b` it could not
// evaluate for want of an answer.
interface IndexContext {
  readonly index: Index;
  readonly file: string;
  readonly depth: number;
  readonly answer?: ProbeFact;
  readonly probed?: Set<number>;
}

function isLuaState(arg: readonly Token[] | undefined): boolean {
  return arg?.length === 1 && arg[0]?.text === "L";
}

// The integer an index expression evaluates to, `null` for a top-relative index
// and anything computed from one, and `undefined` for anything else. It reads an
// integer literal, a name `env` binds, a parenthesized expression, a chain of
// `+` and `-` over those, `AbsIndex(L, x)` and `lua_absindex(L, x)` (which yield
// `x`), and, given `ctx`, a call to a helper in the caller's file or directory
// whose returns all name one slot (see `helperIndex`). A ternary on a userdata
// probe, as in `ToShapeId(L, index) ? 1 : 2`, evaluates to the arm the
// reading's answer for that slot picks (see `probeArm`). `*`, `/`, `%`, shifts,
// casts and other ternaries do not evaluate.
function indexValue(
  tokens: readonly Token[],
  env: Env,
  ctx?: IndexContext,
): number | null | undefined {
  const question = topLevelIndex(tokens, "?");
  if (question !== -1) return ctx ? probeArm(tokens, question, env, ctx) : undefined;
  const terms = additiveTerms(tokens);
  if (terms === undefined) return undefined;
  let sum: number | null = 0;
  for (const term of terms) {
    const value = indexTerm(term.tokens, env, ctx);
    if (value === undefined) return undefined;
    sum = sum === null || value === null ? null : sum + term.sign * value;
  }
  return sum;
}

// The operands of a chain of top-level `+` and `-`, each with its sign; a `-`
// with no operand before it negates the one after it.
function additiveTerms(
  tokens: readonly Token[],
): { sign: number; tokens: readonly Token[] }[] | undefined {
  const terms: { sign: number; tokens: readonly Token[] }[] = [];
  let sign = 1;
  let operand: Token[] = [];
  let depth = 0;
  for (const token of tokens) {
    const text = token.text;
    if (depth === 0 && (text === "+" || text === "-")) {
      if (operand.length === 0) {
        if (text === "-") sign = -sign;
        continue;
      }
      terms.push({ sign, tokens: operand });
      operand = [];
      sign = text === "-" ? -1 : 1;
      continue;
    }
    if (text === "(" || text === "[" || text === "{") depth++;
    else if (text === ")" || text === "]" || text === "}") depth--;
    operand.push(token);
  }
  if (operand.length === 0) return undefined;
  terms.push({ sign, tokens: operand });
  return terms;
}

function indexTerm(
  tokens: readonly Token[],
  env: Env,
  ctx: IndexContext | undefined,
): number | null | undefined {
  if (tokens.length === 1) {
    const token = tokens[0] as Token;
    if (token.kind === "number") return intLiteral(tokens);
    return token.kind === "ident" ? env.get(token.text) : undefined;
  }
  if (tokens[0]?.text === "(" && matchClose(tokens, 0) === tokens.length - 1) {
    return indexValue(tokens.slice(1, -1), env, ctx);
  }
  const call = guardedCall({ tokens: tokens as Token[], positive: true });
  if (!call || !isLuaState(call.args[0])) return undefined;
  if (call.name === "AbsIndex" || call.name === "lua_absindex") {
    const value = indexValue(call.args[1] ?? [], env, ctx);
    return typeof value === "number" && value <= 0 ? null : value;
  }
  return ctx ? helperIndex(call.name, call.args, env, ctx)?.value : undefined;
}

// The argument slot an index expression names: the positive stack index it
// evaluates to, `null` for a top-relative (non-positive) one, and `undefined`
// when it does not evaluate.
function slotOf(tokens: readonly Token[], env: Env, ctx?: IndexContext): number | null | undefined {
  const value = indexValue(tokens, env, ctx);
  return typeof value === "number" && value <= 0 ? null : value;
}

const userdataProbeCache = new WeakMap<CFunction, boolean>();

// A function such as `ToShapeId(L, index)`, which returns the userdata of one
// type at a stack index and null for any other argument: it takes the Lua state
// and an index, and its only call on the state is `ToUserType(L, index, ...)`.
// The vmath, hash and URL readers (`ToVector3`, `ToURL`, `IsHash`) share that
// shape and keep the reading their entries in the kind tables give them.
function isUserdataProbe(fn: CFunction): boolean {
  const known = userdataProbeCache.get(fn);
  if (known !== undefined) return known;
  const calls = eventsOf(fn).flatMap((event) =>
    event.type === "call" && isLuaState(event.call.args[0]) ? [event.call] : [],
  );
  const only = calls.length === 1 ? calls[0] : undefined;
  const probe =
    fn.takesLuaState &&
    fn.params.length === 2 &&
    !CHECK_KINDS.has(fn.name) &&
    !IS_GUARDS.has(fn.name) &&
    !NIL_GUARDS.has(fn.name) &&
    only !== undefined &&
    baseName(only.callee) === "ToUserType" &&
    tokensText(only.args[1] ?? []) === fn.params[1];
  userdataProbeCache.set(fn, probe);
  return probe;
}

// Whether a call to `name` from `file` resolves only to userdata probes.
function namesUserdataProbe(name: string, file: string, index: Index): boolean {
  const named = index.functionsNamed(name, file).filter((f) => f.takesLuaState);
  return named.length > 0 && named.every(isUserdataProbe);
}

// The argument a userdata probe call tests: 1 for `ToShapeId(L, index)` with
// `index` bound to 1.
function probedSlot(tokens: readonly Token[], env: Env, ctx: IndexContext): number | undefined {
  const call = guardedCall({ tokens: tokens as Token[], positive: true });
  if (call?.args.length !== 2 || !isLuaState(call.args[0])) return undefined;
  if (!namesUserdataProbe(call.name, ctx.file, ctx.index)) return undefined;
  const slot = slotOf(call.args[1] ?? [], env, ctx);
  return typeof slot === "number" ? slot : undefined;
}

// `probe(L, i) ? a : b`, possibly negated, evaluated as the arm the reading's
// answer for the probed slot picks. With no answer for that slot it does not
// evaluate; when an arm names an argument slot, the probed slot is noted so the
// binding is read once per answer. A pointer such as `shape ? Verify(shape) :
// 0` names none.
function probeArm(
  tokens: readonly Token[],
  question: number,
  env: Env,
  ctx: IndexContext,
): number | null | undefined {
  const atoms = atomsOf({ condition: tokens.slice(0, question), positive: true });
  const atom = atoms.length === 1 ? atoms[0] : undefined;
  const slot = atom ? probedSlot(atom.tokens, env, ctx) : undefined;
  if (atom === undefined || slot === undefined) return undefined;
  const colon = matchingColon(tokens, question);
  const arm = (yes: boolean) =>
    yes === atom.positive ? tokens.slice(question + 1, colon) : tokens.slice(colon + 1);
  if (ctx.answer?.slot === slot) return indexValue(arm(ctx.answer.yes), env, ctx);
  if (ctx.answer === undefined && ctx.probed) {
    const names = [true, false].some((yes) => {
      const value = slotOf(arm(yes), env, { ...ctx, answer: { slot, yes } });
      return typeof value === "number";
    });
    if (names) ctx.probed.add(slot);
  }
  return undefined;
}

// What a call to a helper evaluates to as a stack index: the slot every return
// but `return 0;` and an error return evaluates to, with its parameters bound to
// the call's arguments. When each `return 0;` sits under a nil probe of that
// slot, the helper returns 0 exactly when the argument is absent or nil, so a
// read through the result, behind the caller's test for 0, admits what the
// probe admits: `zero` says what.
interface HelperIndex {
  readonly value: number | null;
  readonly zero?: Partial<SlotRead>;
}

// A helper's evaluation for one binding of its parameters, with the probed
// slots it noted, which a later caller's reading needs as much as the first.
interface HelperIndexEntry {
  readonly result: HelperIndex | undefined;
  readonly probed: readonly number[];
}

const helperIndexCache = new WeakMap<CFunction, Map<string, HelperIndexEntry>>();

// Only a helper defined in the caller's file or directory evaluates: the
// caller's own definition may sit in a header, which is never read, and a
// namesake elsewhere is another function whose returns name nothing here.
function helperIndex(
  name: string,
  args: readonly Token[][],
  env: Env,
  ctx: IndexContext,
): HelperIndex | undefined {
  if (ctx.depth >= MAX_HELPER_DEPTH || !isLuaState(args[0])) return undefined;
  const helpers = ctx.index.functionsInDirectory(name, ctx.file).filter((f) => f.takesLuaState);
  const helper = helpers.length === 1 ? helpers[0] : undefined;
  if (!helper) return undefined;
  const bound = new Map<string, number | null>();
  helper.params.forEach((param, i) => {
    const value = i === 0 ? undefined : parameterIndex(indexValue(args[i] ?? [], env, ctx));
    if (value !== undefined) bound.set(param, value);
  });
  const answer = ctx.answer ? `${ctx.answer.slot}=${ctx.answer.yes}` : "";
  const key = `${ctx.depth}|${[...bound].join(";")}|${answer}`;
  let cache = helperIndexCache.get(helper);
  if (!cache) {
    cache = new Map();
    helperIndexCache.set(helper, cache);
  }
  const known = cache.get(key);
  if (known) {
    for (const slot of known.probed) ctx.probed?.add(slot);
    return known.result;
  }
  // A helper whose return calls itself evaluates to nothing.
  cache.set(key, { result: undefined, probed: [] });
  const probed = new Set<number>();
  const inner: IndexContext = {
    index: ctx.index,
    file: helper.file,
    depth: ctx.depth + 1,
    ...(ctx.answer ? { answer: ctx.answer } : {}),
    probed,
  };
  const scope: Env = new Map([...bound, ...indexLocalsOf(helper, bound, inner).locals]);
  const aliases = probeAliasesFor(helper, ctx.index);
  let value: number | null | undefined;
  let agrees = true;
  const zeroGuards: (readonly Guard[])[] = [];
  for (const event of eventsOf(helper)) {
    if (event.type !== "return" || isErrorReturn(event.value)) continue;
    if (intLiteral(event.value) === 0) {
      zeroGuards.push(event.guards);
      continue;
    }
    const returned = slotOf(expandAliases(event.value, aliases), scope, inner);
    if (returned === undefined || (value !== undefined && returned !== value)) {
      agrees = false;
      break;
    }
    value = returned;
  }
  const zero = typeof value === "number" ? zeroFacts(zeroGuards, value, scope) : undefined;
  const result = agrees && value !== undefined ? { value, ...(zero ? { zero } : {}) } : undefined;
  cache.set(key, { result, probed: [...probed] });
  for (const slot of probed) ctx.probed?.add(slot);
  return result;
}

// What a helper parameter holds as an index: the slot a positive argument
// names, `null` for a top-relative one, 0 for 0, which names no slot itself but
// offsets one, as in `return 1 + offset;`, and nothing for an argument that
// does not evaluate.
function parameterIndex(value: number | null | undefined): number | null | undefined {
  if (value === undefined || value === 0) return value;
  return value !== null && value > 0 ? value : null;
}

// What a nil probe of a slot says about a read it guards: `lua_isnil` admits nil
// but not absence, `lua_isnone` absence but not nil, `lua_isnoneornil` both.
function nilGuardFacts(name: string): Partial<SlotRead> {
  if (name === "lua_isnil") return { nilable: true, admitsNil: true };
  if (name === "lua_isnoneornil") return { optional: true, admitsNil: true };
  return { optional: true };
}

// The facts a positive nil probe of `slot` gives, when every guard list holds
// one, as the guards of each `return 0;` in a helper that checks that slot.
function zeroFacts(
  guardLists: readonly (readonly Guard[])[],
  slot: number,
  env: Env,
): Partial<SlotRead> | undefined {
  if (guardLists.length === 0) return undefined;
  const facts = guardLists.map((guards) => {
    for (const atom of guards.flatMap(atomsOf)) {
      const call = atom.positive ? guardedCall(atom) : null;
      if (call && NIL_GUARDS.has(call.name) && slotOf(call.args[1] ?? [], env) === slot) {
        return nilGuardFacts(call.name);
      }
    }
    return undefined;
  });
  return facts.every((fact) => fact !== undefined) ? facts[0] : undefined;
}

interface SlotRead {
  readonly slot: number;
  readonly kinds: readonly LuaKind[];
  readonly optional: boolean;
  readonly field?: string;
  readonly manual?: string;
  readonly minusOne?: true;
  readonly unchecked?: true;
  // A type probe such as `lua_isnumber` answers false for nil and branches,
  // so it never decides whether the slot may be omitted.
  readonly probe?: true;
  // Accepts nil but not an absent argument: `lua_isnil` is false past the top.
  readonly nilable?: true;
  // Handles an explicit nil: `luaL_opt*`, or a `lua_isnil` / `lua_isnoneornil`
  // test of the slot. An argument-count test or `lua_isnone` admits only absence.
  readonly admitsNil?: true;
  // A check that raises on nil, reached when the slot is passed as nil.
  readonly raisesOnNil?: true;
  // Kinds the read raises on even where another read of the slot takes them.
  readonly refuses?: readonly LuaKind[];
}

const NUMERIC_CHECKS = new Set([
  "luaL_checknumber",
  "luaL_checkinteger",
  "luaL_checkint",
  "luaL_checklong",
  "luaL_optnumber",
  "luaL_optinteger",
  "luaL_optint",
  "lua_tonumber",
  "lua_tointeger",
]);

function isMinusOne(body: readonly Token[], i: number): boolean {
  return (
    body[i]?.text === "-" &&
    body[i + 1]?.kind === "number" &&
    body[i + 1]?.text === "1" &&
    !["*", "/", "."].includes(body[i + 2]?.text ?? "")
  );
}

function matchOpen(tokens: readonly Token[], close: number): number {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    const text = (tokens[i] as Token).text;
    if (text === ")") depth++;
    else if (text === "(" && --depth === 0) return i;
  }
  return -1;
}

// `check(L, n) - 1`, or `v = check(L, n)` with a later `v - 1`. Call arguments
// share their token objects with the body, which is how the call is located.
function subtractsOne(body: readonly Token[], positions: ReadonlyMap<Token, number>, call: Call) {
  const first = call.args[0]?.[0];
  const lastArg = call.args[call.args.length - 1];
  const last = lastArg?.[lastArg.length - 1];
  if (!first || !last) return false;
  const open = (positions.get(first) ?? 0) - 1;
  const close = (positions.get(last) ?? -2) + 1;
  if (body[open]?.text !== "(" || body[close]?.text !== ")") return false;
  if (isMinusOne(body, close + 1)) return true;
  let j = open - 2;
  while (body[j]?.text === "::") j -= 2;
  if (body[j]?.text === ")") j = matchOpen(body, j) - 1;
  const variable = body[j - 1];
  if (body[j]?.text !== "=" || variable?.kind !== "ident") return false;
  for (let k = close + 1; k < body.length; k++) {
    if (body[k]?.text === variable.text && isMinusOne(body, k + 1)) return true;
  }
  return false;
}

interface Analysis {
  readonly reads: SlotRead[];
  readonly variadic: string[];
  readonly arities: Set<number>;
  unguardedMax: number;
  // Slots an error branch refuses when nil, and the argument count below
  // which one refuses the call.
  readonly nilRejected: Set<number>;
  errorMinArgs: number;
  // Slots whose explicit nil leads to an error call.
  readonly nilRaising: Set<number>;
  readonly probes: ProbeReading;
}

// How one reading of a binding treats its userdata probes. The `survey` reads
// it with no probe answered, noting each probed slot whose answer guards a read
// or picks an index (`steering`), and each answer, keyed `<slot>:<yes>`, on
// which every path from the binding entry raises (`raising`). An `answer`
// reading runs only what one probe's answer lets run, and a `blind` one reads
// nothing behind a probe of any slot in `slots`.
type ProbeReading =
  | { readonly kind: "survey"; readonly steering: Set<number>; readonly raising: Set<string> }
  | { readonly kind: "answer"; readonly answer: ProbeFact }
  | { readonly kind: "blind"; readonly slots: ReadonlySet<number> };

// The answer each conjunct the guards require gives a userdata probe, or
// `undefined` for a conjunct that is no probe of a known slot.
function probeAtomsOf(
  guards: readonly Guard[],
  env: Env,
  ctx: IndexContext,
): (ProbeFact | undefined)[] {
  return guards.flatMap((guard) =>
    guard.switch
      ? [undefined]
      : atomsOf(guard).map((atom) => {
          const slot = probedSlot(atom.tokens, env, ctx);
          return slot === undefined ? undefined : { slot, yes: atom.positive };
        }),
  );
}

// Notes the answer on which an error raised under `atoms` ends the binding
// whatever else holds: each conjunct of the guards of every function on the
// path from the binding entry is a probe of one slot wanting one answer, and no
// plain return any of them passed first runs under that answer.
function noteRaise(
  atoms: readonly (ProbeFact | undefined)[],
  exits: readonly (readonly (ProbeFact | undefined)[])[],
  raising: Set<string>,
): void {
  const first = atoms[0];
  if (!first) return;
  if (!atoms.every((atom) => atom?.slot === first.slot && atom.yes === first.yes)) return;
  const contradicts = (atom: ProbeFact | undefined) =>
    atom?.slot === first.slot && atom.yes !== first.yes;
  if (exits.some((exit) => !exit.some(contradicts))) return;
  raising.add(`${first.slot}:${first.yes}`);
}

// A conjunct of a guard condition with its polarity applied.
interface Atom {
  readonly tokens: Token[];
  readonly positive: boolean;
}

function atomsOf(guard: Guard): Atom[] {
  let tokens = guard.condition;
  let positive = guard.positive;
  while (tokens[0]?.text === "(" && matchClose(tokens, 0) === tokens.length - 1) {
    tokens = tokens.slice(1, -1);
  }
  if (
    tokens[0]?.text === "!" &&
    tokens[1]?.text === "(" &&
    matchClose(tokens, 1) === tokens.length - 1
  ) {
    return atomsOf({ condition: tokens.slice(2, -1), positive: !positive });
  }
  const joiner = positive ? "&&" : "||";
  const parts = splitTopLevel(tokens, joiner);
  if (parts.length > 1) return parts.flatMap((part) => atomsOf({ condition: part, positive }));
  if (tokens[0]?.text === "!") {
    tokens = tokens.slice(1);
    positive = !positive;
  }
  return [{ tokens, positive }];
}

interface CountComparison {
  readonly op: string;
  readonly value: number;
}

const FLIP: Record<string, string> = {
  ">": "<=",
  ">=": "<",
  "<": ">=",
  "<=": ">",
  "==": "!=",
  "!=": "==",
};

const COMPARE: Record<string, (top: number, value: number) => boolean> = {
  ">": (top, value) => top > value,
  ">=": (top, value) => top >= value,
  "<": (top, value) => top < value,
  "<=": (top, value) => top <= value,
  "==": (top, value) => top === value,
  "!=": (top, value) => top !== value,
};

function countComparison(
  atom: Atom,
  topAliases: ReadonlySet<string>,
  env: Env = new Map(),
): CountComparison | null {
  const tokens = atom.tokens;
  const opIndex = tokens.findIndex((t) => t.text in FLIP);
  if (opIndex === -1) return null;
  const left = tokens.slice(0, opIndex);
  const right = tokens.slice(opIndex + 1);
  const isTop = (side: Token[]) =>
    (side.length === 4 && side[0]?.text === "lua_gettop") ||
    (side.length === 1 && topAliases.has(side[0]?.text ?? ""));
  const op = (tokens[opIndex] as Token).text;
  let value: number | undefined;
  let normalized: string;
  // A helper compares the top against the stack index it was handed.
  const bound = (side: Token[]) =>
    intLiteral(side) ??
    (side.length === 1 ? (env.get(side[0]?.text ?? "") ?? undefined) : undefined);
  if (isTop(left)) {
    value = bound(right);
    normalized = op;
  } else if (isTop(right)) {
    value = bound(left);
    normalized =
      ({ ">": "<", ">=": "<=", "<": ">", "<=": ">=" } as Record<string, string>)[op] ?? op;
  } else {
    return null;
  }
  if (value === undefined) return null;
  return { op: atom.positive ? normalized : (FLIP[normalized] as string), value };
}

function guardedCall(atom: Atom): { name: string; args: Token[][] } | null {
  let tokens = atom.tokens;
  while (tokens[0]?.text === "(" && matchClose(tokens, 0) === tokens.length - 1)
    tokens = tokens.slice(1, -1);
  let start = 0;
  while (tokens[start + 1]?.text === "::") start += 2;
  const head = tokens[start];
  if (head?.kind !== "ident" || tokens[start + 1]?.text !== "(") return null;
  const close = matchClose(tokens, start + 1);
  if (close !== tokens.length - 1) return null;
  return { name: head.text, args: splitTopLevel(tokens.slice(start + 2, close), ",") };
}

interface SlotFacts {
  readonly optional: boolean;
  readonly nilable: boolean;
  readonly admitsNil: boolean;
  readonly kinds: LuaKind[];
}

// An error raised under a single-condition guard, such as
// `if (lua_isnil(L, 1)) return luaL_error(...)` or `if (top < 2) return
// luaL_error(...)`, makes the slot it names required whatever reads it later.
function recordErrorGuard(
  guards: readonly Guard[],
  env: Env,
  topAliases: ReadonlySet<string>,
  analysis: Analysis,
): void {
  for (const slot of rejectedByProbes(guards, env)) analysis.nilRejected.add(slot);
  for (const slot of nilRaisedByError(guards, env, topAliases)) analysis.nilRaising.add(slot);
  if (guards.length !== 1) return;
  const atoms = atomsOf(guards[0] as Guard);
  if (atoms.length !== 1) return;
  const atom = atoms[0] as Atom;
  const cmp = countComparison(atom, topAliases, env);
  if (cmp) {
    const min =
      cmp.op === "<"
        ? cmp.value
        : cmp.op === "<=" || (cmp.op === "==" && cmp.value === 0)
          ? cmp.value + 1
          : 0;
    analysis.errorMinArgs = Math.max(analysis.errorMinArgs, min);
    return;
  }
  const call = guardedCall(atom);
  if (!call || !atom.positive || !NIL_GUARDS.has(call.name) || call.args.length < 2) return;
  const slot = slotOf(call.args[1] as Token[], env);
  if (typeof slot === "number") analysis.nilRejected.add(slot);
}

// The slots an error refuses because nil fails a type probe on the way to it,
// as in `if (lua_isstring(L, 1)) ... else return luaL_error(...)` or
// `if (lua_isboolean(L, 1) && lua_isboolean(L, 2)) ... else luaL_error(...)`.
// A slot counts only when nil there makes every condition on the error path
// hold: a negated probe of it in each conjunct of a taken branch, or a probe of
// it among the conjuncts of a branch not taken.
function rejectedByProbes(guards: readonly Guard[], env: Env): number[] {
  if (guards.length === 0) return [];
  const probes = guards.map((guard) => {
    let tokens = guard.condition;
    while (tokens[0]?.text === "(" && matchClose(tokens, 0) === tokens.length - 1) {
      tokens = tokens.slice(1, -1);
    }
    return splitTopLevel(tokens, "&&").map((part) => {
      const negated = part[0]?.text === "!";
      const call = guardedCall({ tokens: negated ? part.slice(1) : part, positive: true });
      if (!call || !IS_GUARDS.has(baseName(call.name))) return undefined;
      const slot = slotOf(call.args[1] ?? [], env);
      return typeof slot === "number" ? { slot, negated } : undefined;
    });
  });
  const candidates = new Set(
    probes.flat().flatMap((probe) => (probe === undefined ? [] : [probe.slot])),
  );
  return [...candidates].filter((slot) =>
    guards.every((guard, i) => {
      const parts = probes[i] ?? [];
      return guard.positive
        ? parts.every((p) => p?.negated && p.slot === slot)
        : parts.some((p) => p !== undefined && !p.negated && p.slot === slot);
    }),
  );
}

// What the guards on a read say about `slot`: whether the read can be skipped
// by omitting the argument, and which kinds an `is` guard admits there.
function guardFacts(
  slot: number,
  guards: readonly Guard[],
  env: Env,
  topAliases: ReadonlySet<string>,
): SlotFacts {
  let optional = false;
  let nilable = false;
  let admitsNil = false;
  const kinds: LuaKind[] = [];
  for (const guard of guards) {
    for (const atom of atomsOf(guard)) {
      const cmp = countComparison(atom, topAliases, env);
      if (cmp) {
        if (
          (cmp.op === ">" && cmp.value < slot) ||
          (cmp.op === ">=" && cmp.value <= slot) ||
          (cmp.op === "==" && cmp.value >= slot) ||
          (cmp.op === "!=" && cmp.value === 0 && slot === 1)
        ) {
          optional = true;
        }
        continue;
      }
      const call = guardedCall(atom);
      if (!call || call.args.length < 2) continue;
      if (slotOf(call.args[1] as Token[], env) !== slot) continue;
      if (call.name === "lua_isnil") nilable = true;
      else if (NIL_GUARDS.has(call.name)) optional = true;
      if (call.name === "lua_isnil" || call.name === "lua_isnoneornil") admitsNil = true;
      const kind = IS_GUARDS.get(call.name);
      if (kind && atom.positive) kinds.push(kind);
    }
  }
  return { optional, nilable, admitsNil, kinds };
}

// What a condition evaluates to when argument `slot` is passed as nil and is
// the last argument, or `undefined` when it turns on something else.
function valueWithNil(
  tokens: Token[],
  slot: number,
  env: Env,
  topAliases: ReadonlySet<string>,
): boolean | undefined {
  while (tokens[0]?.text === "(" && matchClose(tokens, 0) === tokens.length - 1) {
    tokens = tokens.slice(1, -1);
  }
  for (const [joiner, decides] of [
    ["||", true],
    ["&&", false],
  ] as const) {
    const parts = splitTopLevel(tokens, joiner);
    if (parts.length < 2) continue;
    const values = parts.map((part) => valueWithNil(part, slot, env, topAliases));
    if (values.includes(decides)) return decides;
    return values.every((v) => v === !decides) ? !decides : undefined;
  }
  if (tokens[0]?.text === "!") {
    const inner = valueWithNil(tokens.slice(1), slot, env, topAliases);
    return inner === undefined ? undefined : !inner;
  }
  const cmp = countComparison({ tokens, positive: true }, topAliases, env);
  if (cmp) return COMPARE[cmp.op]?.(slot, cmp.value);
  const call = guardedCall({ tokens, positive: true });
  if (!call || call.args.length < 2 || slotOf(call.args[1] as Token[], env) !== slot) {
    return undefined;
  }
  if (call.name === "lua_isnil" || call.name === "lua_isnoneornil") return true;
  if (call.name === "lua_isnone" || IS_GUARDS.has(call.name)) return false;
  return undefined;
}

// Whether a statement under `guards` runs when `slot` is passed as nil: no
// guard is known to fail.
function nilReaches(
  slot: number,
  guards: readonly Guard[],
  env: Env,
  topAliases: ReadonlySet<string>,
): boolean {
  return guards.every((guard) => {
    const value = valueWithNil(guard.condition, slot, env, topAliases);
    return value === undefined || value === guard.positive;
  });
}

// The slots a type or nil probe in `tokens` names.
function probedSlots(tokens: readonly Token[], env: Env): number[] {
  const slots: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as Token;
    if (!IS_GUARDS.has(t.text) && !NIL_GUARDS.has(t.text)) continue;
    if (tokens[i + 1]?.text !== "(") continue;
    const close = matchClose(tokens as Token[], i + 1);
    const slot = slotOf(splitTopLevel(tokens.slice(i + 2, close), ",")[1] ?? [], env);
    if (typeof slot === "number") slots.push(slot);
  }
  return slots;
}

// The slots whose explicit nil leads to an error call, as in `if
// (lua_isnumber(L, 6)) ... else if (!lua_isnone(L, 6)) luaL_typerror(...)`: a
// probe of the slot sits in a guard nil makes hold, and no guard fails.
function nilRaisedByError(
  guards: readonly Guard[],
  env: Env,
  topAliases: ReadonlySet<string>,
): number[] {
  const probed = guards.map((guard) => probedSlots(guard.condition, env));
  return union(probed.flat()).filter((slot) => {
    if (!nilReaches(slot, guards, env, topAliases)) return false;
    return guards.some(
      (guard, i) =>
        probed[i]?.includes(slot) &&
        valueWithNil(guard.condition, slot, env, topAliases) === guard.positive,
    );
  });
}

function exactCounts(
  guards: readonly Guard[],
  topAliases: ReadonlySet<string>,
): number | undefined {
  for (const guard of guards) {
    for (const atom of atomsOf(guard)) {
      const cmp = countComparison(atom, topAliases);
      if (cmp?.op === "==") return cmp.value;
    }
  }
  return undefined;
}

function topAliasesOf(body: readonly Token[]): Set<string> {
  const aliases = new Set<string>();
  for (let i = 0; i < body.length - 5; i++) {
    if (
      body[i]?.kind === "ident" &&
      body[i + 1]?.text === "=" &&
      body[i + 2]?.text === "lua_gettop" &&
      body[i + 3]?.text === "(" &&
      body[i + 5]?.text === ")"
    ) {
      aliases.add((body[i] as Token).text);
    }
  }
  return aliases;
}

function eventsOf(fn: CFunction, unroll = false): Event[] {
  const events: Event[] = [];
  walkStatements(fn.body, [], events, unroll);
  return events;
}

// The locals of a body that hold an argument's stack index or 0.
interface IndexLocals {
  // A 0 names no slot itself, but offsets one, as in `1 + offset`, and binds 0
  // to a helper parameter it is handed to.
  readonly locals: Map<string, number>;
  // Those a helper set to the slot it checked, or to 0 when that argument is
  // absent or nil, with what a read through them says about the slot.
  readonly zero: Map<string, Partial<SlotRead>>;
}

// Locals assigned once and never changed, to an expression `indexValue`
// evaluates to an argument's stack index or to 0:
// `int definition_index = AbsIndex(L, 2);`, `const int self_index = 1;`,
// `int next_index = value_index + 1;`, `int offset = i - 1;` or
// `int def_index = CheckDefinitionTable(L, 3);`. A parameter already holds its
// argument before any assignment, so it is never one, and a name `env` binds
// keeps its binding. Each of `counters` reaches only the assignments inside its
// loop's body, where it overrides a same-named binding: a local computed from
// it there, as `int slot = 1 + i;`, holds its value for that iteration, and a
// local assigned before the loop is computed without it.
function indexLocalsOf(
  fn: CFunction,
  env: Env,
  ctx: IndexContext,
  counters?: Counters,
): IndexLocals {
  const body = fn.body;
  const writes = new Map<string, number>(fn.params.map((param) => [param, 1]));
  const assignments: { name: string; at: number; value: Token[] }[] = [];
  for (let i = 0; i < body.length; i++) {
    const change = nameChangeAt(body, i);
    if (change === undefined) continue;
    const name = (body[i] as Token).text;
    writes.set(name, (writes.get(name) ?? 0) + (change === "assign" ? 1 : 2));
    if (change === "assign") assignments.push({ name, at: i, value: expressionAt(body, i + 2) });
  }
  const loops = [...(counters ?? [])].map(([name, counter]) => ({
    name,
    value: counter.value,
    from: body.indexOf(counter.first),
    to: body.indexOf(counter.last),
  }));
  const locals = new Map<string, number>();
  const zero = new Map<string, Partial<SlotRead>>();
  const scope = new Map(env);
  const aliases = probeAliasesFor(fn, ctx.index);
  for (const assignment of assignments) {
    const { name, at } = assignment;
    if (writes.get(name) !== 1 || env.has(name)) continue;
    const enclosing = loops.filter((loop) => loop.from !== -1 && loop.from <= at && at <= loop.to);
    const seen: Env =
      enclosing.length > 0
        ? new Map([...scope, ...enclosing.map((loop) => [loop.name, loop.value] as const)])
        : scope;
    const value = expandAliases(assignment.value, aliases);
    const held = indexValue(value, seen, ctx);
    if (typeof held !== "number" || held < 0) continue;
    locals.set(name, held);
    scope.set(name, held);
    const call = guardedCall({ tokens: value, positive: true });
    const facts = call ? helperIndex(call.name, call.args, seen, ctx)?.zero : undefined;
    if (facts) zero.set(name, facts);
  }
  return { locals, zero };
}

// The field names a key argument holds: a string literal, a parameter bound to
// names, or a ternary whose two arms are each one of those.
function fieldNames(
  arg: readonly Token[] | undefined,
  names: ReadonlyMap<string, readonly string[]>,
): readonly string[] | undefined {
  let key: readonly Token[] = arg ?? [];
  while (key[0]?.text === "(" && matchClose(key, 0) === key.length - 1) key = key.slice(1, -1);
  if (key.length === 1) {
    const token = key[0] as Token;
    if (token.kind === "string") return [token.value ?? ""];
    return token.kind === "ident" ? names.get(token.text) : undefined;
  }
  const question = topLevelIndex(key, "?");
  if (question === -1) return undefined;
  const colon = matchingColon(key, question);
  const whenTrue = fieldNames(key.slice(question + 1, colon), names);
  const whenFalse = fieldNames(key.slice(colon + 1), names);
  return whenTrue && whenFalse ? union([...whenTrue, ...whenFalse]) : undefined;
}

// Locals holding a probe's answer, as in `bool has_options = lua_istable(L, 2);`
// or `b2ShapeId* shape = ToShapeId(L, index);`, mapped to the probe call so a
// later `if (has_options)` guards like the probe. `userdataProbe` says whether a
// callee is a userdata probe of the function's file.
function probeAliasesOf(
  body: readonly Token[],
  userdataProbe: (name: string) => boolean,
): Map<string, Token[]> {
  const aliases = new Map<string, Token[]>();
  for (let i = 1; i < body.length - 3; i++) {
    const name = body[i - 1] as Token;
    if (name.kind !== "ident" || body[i]?.text !== "=") continue;
    let callee = i + 1;
    while (body[callee]?.kind === "ident" && body[callee + 1]?.text === "::") callee += 2;
    const text = body[callee]?.text ?? "";
    if (body[callee]?.kind !== "ident" || body[callee + 1]?.text !== "(") continue;
    if (!IS_GUARDS.has(text) && !NIL_GUARDS.has(text) && !userdataProbe(text)) continue;
    const close = matchClose(body as Token[], callee + 1);
    if (body[close + 1]?.text !== ";") continue;
    aliases.set(name.text, body.slice(i + 1, close + 1));
  }
  return aliases;
}

const probeAliasCache = new WeakMap<CFunction, Map<string, Token[]>>();

// `probeAliasesOf` for a function's body, counting its file's userdata probes.
function probeAliasesFor(fn: CFunction, index: Index): ReadonlyMap<string, Token[]> {
  let aliases = probeAliasCache.get(fn);
  if (!aliases) {
    aliases = probeAliasesOf(fn.body, (name) => namesUserdataProbe(name, fn.file, index));
    probeAliasCache.set(fn, aliases);
  }
  return aliases;
}

function expandAliases(tokens: Token[], aliases: ReadonlyMap<string, Token[]>): Token[] {
  if (aliases.size === 0) return tokens;
  return tokens.flatMap((t) =>
    t.kind === "ident" && aliases.has(t.text) ? (aliases.get(t.text) as Token[]) : [t],
  );
}

function expandProbeAliases(guards: readonly Guard[], aliases: ReadonlyMap<string, Token[]>) {
  if (aliases.size === 0) return guards;
  return guards.map((guard) => ({ ...guard, condition: expandAliases(guard.condition, aliases) }));
}

// Records the argument reads of a function, following the helpers it calls,
// along the reading `analysis.probes` names. A binding such as
// `b2d.shape.set_friction` takes a shape handle or a body and a shape index:
// `CheckShape(L, 1)` reads the second form only when the userdata probe
// `ToShapeId(L, 1)` answers no, and the value after either sits at
// `1 + (ToShapeId(L, 1) ? 1 : 2)`. The survey reading notes such a probe, and
// `analyzeFunction` then reads the binding once per answer and merges the two.
// Each reading drops the events whose probe guards want the other answer, and
// the evaluator takes the matching arm of the probe's ternary. A probe whose
// failing answer raises on every path from the binding entry, in the binding
// or in a helper it calls, is a check and splits nothing. A raise inside a
// loop that can run zero times, in the binding or in any caller on the way,
// counts for nothing, as the path that skips the loop never raises. Probes of more
// than one argument would need a reading per combination, so such a binding is
// read once, with nothing behind any of them.
function analyzeSlots(
  fn: CFunction,
  index: Index,
  outerEnv: Env,
  outerGuards: readonly Guard[],
  depth: number,
  analysis: Analysis,
  outerAliases: ReadonlySet<string>,
  // Followed without any argument index: only its reads at literal positions
  // are the caller's arguments.
  borrowed = false,
  // Helper parameters bound to field names: a string literal, or each arm of a
  // ternary between two.
  names: ReadonlyMap<string, readonly string[]> = new Map(),
  // Helper parameters holding a slot a helper returned as 0 for an absent or nil
  // argument, with what a read through them says about that slot.
  outerZero: ReadonlyMap<string, Partial<SlotRead>> = new Map(),
  // The answer each conjunct of every caller's guards on this call gives a
  // userdata probe, resolved where those guards were written: `undefined` for
  // a conjunct that is no probe.
  outerProbes: readonly (ProbeFact | undefined)[] = [],
  // The probe answers of each plain return the callers passed before this call.
  outerExits: readonly (readonly (ProbeFact | undefined)[])[] = [],
  // Whether a caller makes this call inside a loop that can run zero times.
  inLoop = false,
): void {
  const reading = analysis.probes;
  const ctx: IndexContext = {
    index,
    file: fn.file,
    depth,
    ...(reading.kind === "answer" ? { answer: reading.answer } : {}),
    ...(reading.kind === "survey" ? { probed: reading.steering } : {}),
  };
  const positions = new Map(fn.body.map((token, i) => [token, i]));
  // The names an event's indices see: the outer bindings, the counters of the
  // literal-bound loops it runs in, and the index locals, each computed with the
  // counters of the loops around its assignment, so `int slot = 1 + i;` names
  // one slot per iteration and a local assigned before a loop does not change
  // with its counter. Kept per set of counter values and loops, as sibling loops
  // on one counter reach different locals; an event outside any such loop
  // shares the empty set.
  const scopes = new Map<
    string,
    { readonly env: Env; readonly zero: ReadonlyMap<string, Partial<SlotRead>> }
  >();
  const scopeOf = (counters: Counters | undefined) => {
    const key = [...(counters ?? [])]
      .map(([name, counter]) => `${name}=${counter.value}@${positions.get(counter.first)}`)
      .sort()
      .join(";");
    const known = scopes.get(key);
    if (known) return known;
    const own = indexLocalsOf(fn, outerEnv, ctx, counters);
    const values = [...(counters ?? [])].map(([name, counter]) => [name, counter.value] as const);
    const scope = {
      env: new Map([...outerEnv, ...values, ...own.locals]),
      zero: new Map([...outerZero, ...own.zero]),
    };
    scopes.set(key, scope);
    return scope;
  };
  const aliases = new Set([...outerAliases, ...topAliasesOf(fn.body)]);
  const probeAliases = probeAliasesFor(fn, index);
  // The argument slot `lua_pushvalue(L, n)` copied, and how many values sit
  // above that copy since: `-(copyDepth + 1)` names it until it is popped.
  let topCopy: number | null = outerEnv.get(TOP_COPY) ?? null;
  let copyDepth = 0;
  // An unrolled loop repeats the reads in its body; a non-literal one is
  // reported once, keyed by the token that opens its index.
  const reported = new Set<Token>();
  // The probe answers each plain return the survey has passed requires.
  const exits: (ProbeFact | undefined)[][] = [];
  for (const event of eventsOf(fn, true)) {
    if (event.type !== "call") {
      if (reading.kind === "survey" && !isErrorReturn(event.value)) {
        const { env } = scopeOf(event.counters);
        exits.push(probeAtomsOf(expandProbeAliases(event.guards, probeAliases), env, ctx));
      }
      continue;
    }
    const { env, zero } = scopeOf(event.counters);
    const { callee, args } = event.call;
    const skippable = inLoop || (event.loops?.length ?? 0) > 0;
    const guards = expandProbeAliases([...outerGuards, ...event.call.guards], probeAliases);
    const atoms = [...outerProbes, ...probeAtomsOf(guards.slice(outerGuards.length), env, ctx)];
    const probes = atoms.filter((atom) => atom !== undefined);
    if (
      reading.kind === "answer" &&
      probes.some((p) => p.slot === reading.answer.slot && p.yes !== reading.answer.yes)
    ) {
      continue;
    }
    if (reading.kind === "blind" && probes.some((p) => reading.slots.has(p.slot))) continue;
    const name = baseName(callee);
    const exact = depth === 0 ? exactCounts(guards, aliases) : undefined;
    if (exact !== undefined) analysis.arities.add(exact);
    const resolve = (arg: readonly Token[] | undefined): number | null | undefined => {
      if (!arg) return undefined;
      const direct = slotOf(arg, env, ctx);
      if (direct !== null) return direct;
      // Only a negative literal counts down from the top; 0 names no slot.
      const relative = intLiteral(arg);
      if (relative === undefined || relative >= 0) return null;
      if (topCopy !== null && relative === -(copyDepth + 1)) return topCopy;
      if (exact !== undefined && exact + relative + 1 > 0) return exact + relative + 1;
      return null;
    };
    const indexArg = args[1];
    const slot = resolve(indexArg);
    // A read through a slot a helper returned as 0 for an absent or nil
    // argument runs only when the argument is there.
    const through = indexArg?.length === 1 ? zero.get((indexArg[0] as Token).text) : undefined;
    // `dmScript::GetMainThread(L)` hands the same stack to the call.
    const first = args[0] ?? [];
    const takesL =
      (first.length === 1 && first[0]?.text === "L") ||
      (first.some((t) => t.text === "GetMainThread") && first.at(-2)?.text === "L");
    if (takesL && topCopy !== null && name !== "lua_pushvalue") {
      copyDepth += stackDelta(name, args);
      if (copyDepth < 0) topCopy = null;
    }
    const record = (kinds: readonly LuaKind[], extra: Partial<SlotRead> = {}) => {
      if (typeof slot !== "number") return;
      if (reading.kind === "survey") for (const p of probes) reading.steering.add(p.slot);
      const given: Partial<SlotRead> = { ...through, ...extra };
      const facts = guardFacts(slot, guards, env, aliases);
      // A read behind a positive type probe of its own slot runs only when the
      // argument is present, so it says nothing about omitting it.
      const probed = facts.kinds.length > 0 ? { probe: true as const } : {};
      const refusesNil =
        NIL_REFUSING_CHECKS.has(name) ||
        (name === "luaL_checktype" && kinds.length > 0 && !kinds.includes("nil"));
      analysis.reads.push({
        slot,
        kinds: [...kinds, ...facts.kinds],
        ...probed,
        ...given,
        optional: OPTIONAL_CHECKS.has(name) || facts.optional || given.optional === true,
        ...(facts.nilable || given.nilable ? { nilable: true as const } : {}),
        ...(OPTIONAL_CHECKS.has(name) || facts.admitsNil || given.admitsNil
          ? { admitsNil: true as const }
          : {}),
        ...(refusesNil && through === undefined && nilReaches(slot, guards, env, aliases)
          ? { raisesOnNil: true as const }
          : {}),
      });
      if (exact === undefined && depth === 0) {
        analysis.unguardedMax = Math.max(analysis.unguardedMax, slot);
      }
    };
    if (ERROR_CALLS.has(name)) {
      if (reading.kind === "survey" && !skippable) {
        noteRaise(atoms, [...outerExits, ...exits], reading.raising);
      }
      recordErrorGuard(guards, env, aliases, analysis);
      continue;
    }
    if (!takesL) continue;
    if (name === "lua_pushvalue") {
      if (typeof slot === "number") {
        topCopy = slot;
        copyDepth = 0;
      } else if (topCopy !== null) {
        copyDepth += 1;
      }
      record([]);
      continue;
    }
    const checkKinds = CHECK_KINDS.get(name);
    if (checkKinds) {
      const site = indexArg?.[0];
      if (slot === undefined && !borrowed && !(site && reported.has(site))) {
        analysis.variadic.push(`${name} at a non-literal index`);
        if (site) reported.add(site);
      }
      const shifted = NUMERIC_CHECKS.has(name) && subtractsOne(fn.body, positions, event.call);
      record(checkKinds, {
        ...(shifted ? { minusOne: true as const } : {}),
        ...(UNCHECKED_READS.has(name) ? { unchecked: true as const } : {}),
      });
      continue;
    }
    if (name === "luaL_checktype") {
      const kind = TYPE_CONSTANTS.get(args[2]?.[0]?.text ?? "");
      record(kind ? [kind] : [], kind ? {} : { manual: "luaL_checktype with a non-constant type" });
      continue;
    }
    // Resolves the URL to a component of one type and raises on any other, so
    // the calling script's own URL, which `ResolveURL` substitutes for nil, is
    // refused: the slot is required. `ResolveURL` gives a hash no fragment, so
    // a hash names no component and raises here, whatever read it before.
    if (name === "GetComponentFromLua") {
      record(["string", "url"], { refuses: ["hash"] });
      continue;
    }
    if (name === "lua_type") {
      record([], { manual: "lua_type switch" });
      continue;
    }
    if (name === "lua_getfield") {
      for (const field of fieldNames(args[2], names) ?? []) record([], { field });
      continue;
    }
    if (NIL_GUARDS.has(name)) {
      record([], nilGuardFacts(name));
      continue;
    }
    // A probe that picks a branch names a kind the binding handles; one whose
    // answer is returned, as in `types.is_hash`, accepts anything.
    if (IS_GUARDS.has(name)) {
      record(event.call.branches ? [IS_GUARDS.get(name) as LuaKind] : [], { probe: true });
      continue;
    }
    if (depth >= MAX_HELPER_DEPTH) continue;
    const helper = index.functionsNamed(name, fn.file).find((f) => f.takesLuaState);
    if (!helper || helper === fn) continue;
    const helperEnv = new Map<string, number | null>();
    const helperNames = new Map<string, readonly string[]>();
    const helperZero = new Map<string, Partial<SlotRead>>();
    helper.params.forEach((param, i) => {
      const arg = args[i];
      const keys = fieldNames(arg, names);
      if (keys) helperNames.set(param, keys);
      if (i === 0) return;
      // A top-relative index binds as `null`, so the helper's reads through it
      // are of a value on the stack rather than of an argument. A 0 binds as
      // 0: it names no slot itself, but `1 + offset` over it names slot 1.
      const value = indexValue(arg ?? [], env, ctx) === 0 ? 0 : resolve(arg);
      if (value === undefined) return;
      helperEnv.set(param, value);
      const via = arg?.length === 1 ? zero.get((arg[0] as Token).text) : undefined;
      if (via && value !== null && value > 0) helperZero.set(param, via);
    });
    if (topCopy !== null && copyDepth === 0) helperEnv.set(TOP_COPY, topCopy);
    // A helper handed no argument index, at most top-relative ones and 0s (a
    // null out-pointer among them), still reads the caller's arguments at the
    // absolute positions it names.
    const indexless = [...helperEnv.values()].every((value) => value === null || value === 0);
    analyzeSlots(
      helper,
      index,
      helperEnv,
      guards,
      depth + 1,
      analysis,
      aliases,
      indexless,
      helperNames,
      helperZero,
      atoms,
      [...outerExits, ...exits],
      skippable,
    );
  }
}

function union<T>(values: Iterable<T>): T[] {
  return [...new Set(values)];
}

// A value on the Lua stack: the kinds it can hold, or why they are unknown.
interface StackEntry {
  readonly kinds: LuaKind[];
  readonly reason?: string;
  // Stands for however many values a helper the walk could not follow left:
  // pops that reach it are absorbed, and nothing at or below it is known.
  readonly opaque?: true;
}

// Table reads push a value of unknown kind; the keyed ones pop their key first.
// `lua_getmetatable` pushes only when it reports true, which is the branch its
// caller's pops sit under.
const READ_POPS: ReadonlyMap<string, number> = new Map([
  ["lua_getmetatable", 0],
  ["lua_getfield", 0],
  ["lua_rawgeti", 0],
  ["lua_getglobal", 0],
  ["lua_gettable", 1],
  ["lua_rawget", 1],
]);

// Calls whose effect on the stack the return walk knows, so they are never
// followed as helpers nor blamed for a missing push.
const STACK_MODELED = new Set([
  ...PUSH_KINDS.keys(),
  ...READ_POPS.keys(),
  ...POPS.keys(),
  ...CHECK_KINDS.keys(),
  ...IS_GUARDS.keys(),
  ...NIL_GUARDS,
  ...ERROR_CALLS,
  "lua_pop",
  "lua_pushvalue",
  "lua_gettop",
  "lua_type",
  "luaL_checktype",
  "DM_LUA_STACK_CHECK",
]);

// What a helper does to its caller's stack: the values it pops from beneath
// its own, then the values it leaves.
interface HelperEffect {
  readonly consumes: number;
  readonly left: StackEntry[];
}

// The net push count a body asserts with `DM_LUA_STACK_CHECK(L, n)`.
function declaredStackEffect(fn: CFunction): number | undefined {
  for (const event of eventsOf(fn)) {
    const call = event.type === "call" ? event.call : undefined;
    if (call?.callee === "DM_LUA_STACK_CHECK" && call.guards.length === 0) {
      return intLiteral(call.args[1] ?? []);
    }
  }
  return undefined;
}

// A helper the walk cannot follow leaves the values it declares, else an
// opaque entry that carries the reason to its caller's return.
function unfollowedEffect(helper: CFunction, reason: string): HelperEffect {
  const declared = declaredStackEffect(helper);
  if (declared === undefined) return { consumes: 0, left: [{ kinds: [], reason, opaque: true }] };
  return {
    consumes: Math.max(0, -declared),
    left: Array.from({ length: Math.max(0, declared) }, () => ({ kinds: [], reason })),
  };
}

type ReturnVisitor = (value: Token[], stack: readonly StackEntry[], unfollowed?: string) => void;

// How a call moves the stack the return walk replays: the values it pops, then
// the one it pushes, or a helper whose own walk says.
type StackStep =
  | { readonly kind: "move"; readonly pops: number; readonly push?: StackEntry }
  | { readonly kind: "helper"; readonly name: string };

function stackStepOf(call: Call): StackStep | undefined {
  const name = baseName(call.callee);
  const first = call.args[0] ?? [];
  const takesL = first.length === 1 && first[0]?.text === "L";
  const pushed = PUSH_KINDS.get(name);
  if (pushed) return { kind: "move", pops: 0, push: { kinds: [pushed] } };
  if (name === "lua_pushvalue" && takesL) {
    const copied = (call.args[1] ?? []).map((t) => t.text).join(" ");
    return { kind: "move", pops: 0, push: { kinds: [], reason: `copy of stack index ${copied}` } };
  }
  const keys = READ_POPS.get(name);
  if (keys !== undefined && takesL) {
    return { kind: "move", pops: keys, push: { kinds: [], reason: `value read by ${name}` } };
  }
  const pops =
    name === "lua_pop"
      ? (intLiteral(call.args[1] ?? []) ?? 0)
      : name === "lua_setfield" && intLiteral(call.args[1] ?? []) === -1
        ? 0
        : (POPS.get(name) ?? 0);
  if (pops > 0) return { kind: "move", pops };
  if (!takesL || STACK_MODELED.has(name)) return undefined;
  return { kind: "helper", name };
}

// The branch a guard picks, keyed by its condition's text: `!c` and
// `!lua_isnil(L, 1)` pick the branches of `c` and `lua_isnil(L, 1)` that fail.
interface Branch {
  readonly key: string;
  readonly holds: boolean;
}

function branchOf(guard: Guard): Branch {
  const tokens = guard.condition;
  const operand = tokens.slice(1);
  if (tokens[0]?.text === "!" && (isIdentifier(operand) || isWholeCall(operand))) {
    return { key: tokensText(operand), holds: !guard.positive };
  }
  return { key: tokensText(tokens), holds: guard.positive };
}

function tokensText(tokens: readonly Token[]): string {
  return tokens.map((t) => t.text).join(" ");
}

function isIdentifier(tokens: readonly Token[]): boolean {
  return tokens.length === 1 && tokens[0]?.kind === "ident" && !KEYWORDS.has(tokens[0].text);
}

function isWholeCall(tokens: readonly Token[]): boolean {
  let start = 0;
  while (tokens[start]?.kind === "ident" && tokens[start + 1]?.text === "::") start += 2;
  return (
    tokens[start]?.kind === "ident" &&
    tokens[start + 1]?.text === "(" &&
    matchClose(tokens, start + 1) === tokens.length - 1
  );
}

function branchGuards(event: Event): readonly Guard[] {
  return event.type === "return" ? event.guards : event.call.guards;
}

// One walk of a binding's own body: the branch each guard key takes on it, and
// what its helpers leave, which no branch of the binding changes.
interface PathWalk {
  readonly events: readonly Event[];
  readonly path: ReadonlyMap<string, boolean> | undefined;
  readonly effects: Map<CFunction, HelperEffect>;
  readonly onReturn: ReturnVisitor;
}

function onPath(event: Event, path: ReadonlyMap<string, boolean>): boolean {
  return branchGuards(event).every((guard) => {
    if (guard.switch) return true;
    const { key, holds } = branchOf(guard);
    const taken = path.get(key);
    return taken === undefined || taken === holds;
  });
}

// Whether a return or raise the walk reaches ends its path: every guard is a
// branch the path fixes, or, on the walk that replays every branch, there is
// none. A guard no path fixes may fail, and its arm's later returns still run.
function endsPath(guards: readonly Guard[], path: ReadonlyMap<string, boolean> | undefined) {
  if (path === undefined) return guards.length === 0;
  return guards.every((guard) => !guard.switch && path.has(branchOf(guard).key));
}

// Replays the pushes and pops of a body in statement order, or, for a binding
// walked along one path, only the statements that path runs, up to the return
// or raise that ends it. A helper is walked on a fresh stack and what it leaves
// is pushed onto its caller's, unless its stack changes depend on a branch or
// reach into the caller's values.
function walkStack(
  fn: CFunction,
  index: Index,
  depth: number,
  visiting: ReadonlySet<CFunction>,
  walk?: PathWalk,
): HelperEffect {
  const stack: StackEntry[] = [];
  let underflow = false;
  let branched = false;
  let unfollowed: string | undefined;
  const changes = (call: Call) => {
    if (depth > 0 && call.guards.length > 0) branched = true;
  };
  const pop = (count: number) => {
    for (let i = 0; i < count; i++) {
      const top = stack.at(-1);
      if (top?.opaque) return;
      if (!top) {
        if (depth > 0) underflow = true;
        return;
      }
      stack.pop();
    }
  };
  // The stack on entering each skippable loop, and the loop a return or raise
  // ended the iteration of: the walk resumes after it with the stack restored,
  // which is the path that runs the loop zero times.
  const entered = new Map<Loop, StackEntry[]>();
  let leaving: Loop | undefined;
  // Whether the walk goes on after a return or raise that ends its path.
  const leaves = (loops: readonly Loop[] | undefined): boolean => {
    const innermost = loops?.at(-1);
    if (innermost === undefined) return false;
    leaving = innermost;
    stack.splice(0, stack.length, ...(entered.get(innermost) ?? []));
    return true;
  };
  for (const event of walk?.events ?? eventsOf(fn)) {
    if (walk) {
      for (const loop of event.loops ?? []) if (!entered.has(loop)) entered.set(loop, [...stack]);
      if (leaving !== undefined) {
        if (event.loops?.includes(leaving)) continue;
        leaving = undefined;
      }
    }
    if (walk?.path && !onPath(event, walk.path)) continue;
    if (event.type === "return") {
      walk?.onReturn(event.value, stack, unfollowed);
      if (walk && endsPath(event.guards, walk.path) && !leaves(event.loops)) break;
      continue;
    }
    const { call } = event;
    if (walk && ERROR_CALLS.has(baseName(call.callee)) && endsPath(call.guards, walk.path)) {
      if (leaves(event.loops)) continue;
      break;
    }
    const step = stackStepOf(call);
    if (step === undefined) continue;
    if (step.kind === "move") {
      changes(call);
      pop(step.pops);
      if (step.push) stack.push(step.push);
      continue;
    }
    const helper = index.functionsNamed(step.name, fn.file).find((f) => f.takesLuaState);
    if (!helper || visiting.has(helper)) {
      unfollowed = step.name;
      continue;
    }
    let effect = walk?.effects.get(helper);
    if (effect === undefined) {
      effect =
        depth + 1 > MAX_HELPER_DEPTH
          ? unfollowedEffect(helper, `helper ${step.name} nested too deep`)
          : walkStack(helper, index, depth + 1, new Set([...visiting, helper]));
      walk?.effects.set(helper, effect);
    }
    if (effect.consumes > 0 || effect.left.length > 0) changes(call);
    pop(effect.consumes);
    stack.push(...effect.left);
  }
  if (underflow) return unfollowedEffect(fn, `helper ${fn.name} pops the caller's stack`);
  // Pushes under a branch that its pops cancel leave every path balanced. A
  // nested helper's reason names the push that is actually unknown.
  if (branched && stack.length > 0) {
    const nested = stack.find((entry) => entry.opaque)?.reason;
    return unfollowedEffect(fn, nested ?? `helper ${fn.name} pushes under a branch`);
  }
  return { consumes: 0, left: stack };
}

// Past this many branch keys a binding is walked once with every branch
// replayed, as `2 ** keys` walks would cost more than the positions are worth.
export const MAX_BRANCH_KEYS = 8;

function isErrorReturn(value: Token[]): boolean {
  const head = value[0]?.kind === "ident" ? guardedCall({ tokens: value, positive: true }) : null;
  return head !== null && ERROR_CALLS.has(head.name);
}

// The keys of the branches that decide what a binding's stack holds at a
// return: the guards of its returns and of its calls that move the stack.
function branchKeysOf(events: readonly Event[]): string[] {
  const keys = new Set<string>();
  for (const event of events) {
    if (event.type === "return" ? isErrorReturn(event.value) : !stackStepOf(event.call)) continue;
    for (const guard of branchGuards(event)) if (!guard.switch) keys.add(branchOf(guard).key);
  }
  return [...keys];
}

function branchPaths(keys: readonly string[]): (ReadonlyMap<string, boolean> | undefined)[] {
  if (keys.length === 0 || keys.length > MAX_BRANCH_KEYS) return [undefined];
  return Array.from(
    { length: 2 ** keys.length },
    (_, bits) => new Map(keys.map((key, i) => [key, (bits & (1 << i)) !== 0])),
  );
}

function analyzeReturns(fn: CFunction, index: Index): BindingReturns {
  const counts: number[] = [];
  const positions: LuaKind[][] = [];
  const reasons: (string | undefined)[] = [];
  let dynamic = false;
  const onReturn: ReturnVisitor = (value, stack, unfollowed) => {
    if (isErrorReturn(value)) return;
    const literal = intLiteral(value);
    if (literal === undefined) {
      dynamic = true;
      return;
    }
    counts.push(literal);
    let barrier = stack.length - 1;
    while (barrier >= 0 && !stack[barrier]?.opaque) barrier--;
    const start = stack.length - literal;
    // With nothing opaque below, a missing value was pushed where the walk
    // cannot place it, so no position of this return is known.
    const short =
      barrier === -1 && start < 0
        ? unfollowed
          ? `unfollowed call ${unfollowed}`
          : `return ${literal} exceeds ${stack.length} tracked pushes`
        : undefined;
    for (let i = 0; i < literal; i++) {
      const at = start + i;
      const entry = short === undefined && at > barrier ? stack[at] : undefined;
      positions[i] = union([...(positions[i] ?? []), ...(entry?.kinds ?? [])]);
      if (!entry || entry.kinds.length === 0) {
        reasons[i] ??= entry?.reason ?? short ?? stack[barrier]?.reason;
      }
    }
  };
  const events = eventsOf(fn);
  const effects = new Map<CFunction, HelperEffect>();
  for (const path of branchPaths(branchKeysOf(events))) {
    walkStack(fn, index, 0, new Set([fn]), { events, path, effects, onReturn });
  }
  const count =
    dynamic || counts.length === 0
      ? counts.length === 0 && !dynamic
        ? 0
        : ("dynamic" as const)
      : Math.max(...counts);
  if (typeof count === "number" && new Set(counts).size > 1) {
    for (let i = Math.min(...counts); i < count; i++) {
      positions[i] = union([...(positions[i] ?? []), "nil" as LuaKind]);
    }
  }
  const manual = positions.flatMap((kinds, i) =>
    kinds.length === 0 ? [{ position: i + 1, reason: reasons[i] ?? "no tracked push" }] : [],
  );
  return { count, kinds: positions, ...(manual.length > 0 ? { manual } : {}) };
}

// The file defining each check, so a same-named helper elsewhere never counts.
const INSTANCE_CHECK_FILES: ReadonlyMap<InstanceCheck, string> = new Map<InstanceCheck, string>([
  ["CheckGOInstance", "gamesys/src/gamesys/gamesys_script.cpp"],
  ["ScriptInstance_Check", "gameobject/src/gameobject/gameobject_script.cpp"],
]);

function instanceCheckOf(fn: CFunction): InstanceCheck | undefined {
  for (const [check, file] of INSTANCE_CHECK_FILES) {
    if (fn.name === check && fn.file === file) return check;
  }
  return undefined;
}

// What a call settles for the path it runs on: it raises, or it reaches checks.
type Settles = "raises" | ReadonlySet<InstanceCheck>;

interface Passed {
  readonly guards: readonly Guard[];
  readonly settles: Settles;
}

// A callee name can resolve to several definitions; the call reaches a check
// only when every one of them does.
function callSettles(
  call: Call,
  fn: CFunction,
  index: Index,
  depth: number,
  visiting: ReadonlySet<CFunction>,
): Settles {
  const name = baseName(call.callee);
  if (ERROR_CALLS.has(name)) return "raises";
  const named = index.functionsNamed(name, fn.file).filter((f) => f.takesLuaState);
  const sameArity = named.filter((f) => f.params.length === call.args.length);
  const candidates = sameArity.length > 0 ? sameArity : named;
  const reaches = candidates.map((candidate) => {
    const check = instanceCheckOf(candidate);
    if (check) return new Set([check]);
    if (depth >= MAX_HELPER_DEPTH || visiting.has(candidate)) return new Set<InstanceCheck>();
    return instanceChecksOf(candidate, index, depth + 1, new Set([...visiting, candidate]));
  });
  return new Set([...(reaches[0] ?? [])].filter((check) => reaches.every((set) => set.has(check))));
}

function guardsPrefix(outer: readonly Guard[], inner: readonly Guard[]): boolean {
  return outer.length <= inner.length && outer.every((guard, i) => inner[i] === guard);
}

// A check is reached on every path only when each way out of the function
// passes it or raises first: falling off the end needs an unguarded call, and
// a `return` needs a call in its own block or an enclosing one, ahead of it or
// in its value. A call behind a guard proves nothing about the paths that skip
// it.
function instanceChecksOf(
  fn: CFunction,
  index: Index,
  depth: number,
  visiting: ReadonlySet<CFunction>,
): Set<InstanceCheck> {
  const passed: Passed[] = [];
  const exits: Passed[][] = [];
  for (const event of eventsOf(fn)) {
    if (event.type === "call") {
      passed.push({
        guards: event.call.guards,
        settles: callSettles(event.call, fn, index, depth, visiting),
      });
      continue;
    }
    exits.push(passed.filter((p) => guardsPrefix(p.guards, event.guards)));
  }
  exits.push(passed.filter((p) => p.guards.length === 0));
  const covers = (exit: readonly Passed[], check: InstanceCheck) =>
    exit.some((p) => p.settles === "raises" || p.settles.has(check));
  const reached = new Set(passed.flatMap((p) => (p.settles === "raises" ? [] : [...p.settles])));
  return new Set([...reached].filter((check) => exits.every((exit) => covers(exit, check))));
}

// A binding whose whole body is `return Other(L);` reads and returns what the
// function it forwards to does.
function forwardedTarget(fn: CFunction, index: Index): CFunction | undefined {
  const events = eventsOf(fn);
  const returns = events.filter((event) => event.type === "return");
  if (returns.length !== 1 || events.length !== 2) return undefined;
  const value = (returns[0] as { value: Token[] }).value;
  const call = value[0]?.kind === "ident" ? guardedCall({ tokens: value, positive: true }) : null;
  if (call?.args.length !== 1 || call.args[0]?.[0]?.text !== "L") return undefined;
  return index.functionsNamed(baseName(call.name), fn.file).find((f) => f.takesLuaState);
}

function analyzeFunction(
  namespace: string,
  name: string,
  bound: CFunction,
  index: Index,
): BindingFunction {
  let fn = bound;
  for (let hops = 0, next = forwardedTarget(fn, index); next && hops < MAX_HELPER_DEPTH; hops++) {
    fn = next;
    next = forwardedTarget(fn, index);
  }
  const returns = analyzeReturns(fn, index);
  const instanceChecks = [...instanceChecksOf(fn, index, 0, new Set([fn]))].sort();
  const binding = (reading: SlotReading): BindingFunction => ({
    namespace,
    name,
    cFunction: bound.name,
    file: bound.file,
    minArgs: reading.minArgs,
    maxArgs: reading.maxArgs,
    ...(reading.arities ? { arities: reading.arities } : {}),
    slots: reading.slots,
    returns,
    manual: reading.manual,
    ...(instanceChecks.length > 0 ? { instanceChecks } : {}),
  });
  const survey = {
    kind: "survey" as const,
    steering: new Set<number>(),
    raising: new Set<string>(),
  };
  const surveyed = readSlots(fn, index, survey);
  const forks = [...survey.steering]
    .filter((slot) => !survey.raising.has(`${slot}:true`) && !survey.raising.has(`${slot}:false`))
    .sort((a, b) => a - b);
  const [slot] = forks;
  if (slot === undefined) return binding(surveyed);
  if (forks.length > 1) {
    return binding(readSlots(fn, index, { kind: "blind", slots: new Set(forks) }));
  }
  const form = (yes: boolean) =>
    binding(readSlots(fn, index, { kind: "answer", answer: { slot, yes } }));
  return mergeForms(form(true), form(false), slot);
}

// How a nil passed last at `index` fares in one calling form: ignored where the
// form reads nothing there or may omit the argument without raising on nil,
// raised on otherwise, and unknown where its read is manual or itself keyed.
function nilHandlingOf(fn: BindingFunction, index: number): "accepts" | "raises" | undefined {
  const slot = fn.slots.find((candidate) => candidate.index === index);
  if (slot === undefined) return "accepts";
  if (slot.manual !== undefined || slot.nilKeyedBy !== undefined) return undefined;
  return slot.optional && slot.nilRaises !== true ? "accepts" : "raises";
}

// The two calling forms a userdata probe of `probed` splits a binding into,
// merged as `mergeBindings` merges variants. A slot whose nil one form ignores
// and the other raises on is keyed by the probed argument: `get_body(shape,
// nil)` runs where `get_body(body, nil)` raises. A later slot either form
// converts from any kind stays unchecked, since no kind raises in that form:
// `enable_contact_events(shape, {})` runs where the body form checks an index.
// The probed argument itself is not: what the probe refuses, the other form
// checks.
function mergeForms(yes: BindingFunction, no: BindingFunction, probed: number): BindingFunction {
  const merged = mergeBindingPair(yes, no);
  const uncheckedIn = (fn: BindingFunction, index: number) =>
    fn.slots.find((candidate) => candidate.index === index)?.unchecked === true;
  const slots = merged.slots.map((either): BindingSlot => {
    const slot =
      either.index !== probed && (uncheckedIn(yes, either.index) || uncheckedIn(no, either.index))
        ? { ...either, unchecked: true as const }
        : either;
    const whenYes = nilHandlingOf(yes, slot.index);
    const whenNo = nilHandlingOf(no, slot.index);
    if (whenYes === undefined || whenNo === undefined || whenYes === whenNo) return slot;
    const { nilRaises: _, ...rest } = slot;
    return { ...rest, nilKeyedBy: probed };
  });
  return { ...merged, slots };
}

// The argument side of one reading of a binding.
type SlotReading = Pick<BindingFunction, "minArgs" | "maxArgs" | "arities" | "slots" | "manual">;

function readSlots(fn: CFunction, index: Index, probes: ProbeReading): SlotReading {
  const analysis: Analysis = {
    reads: [],
    variadic: [],
    arities: new Set(),
    unguardedMax: 0,
    nilRejected: new Set(),
    errorMinArgs: 0,
    nilRaising: new Set(),
    probes,
  };
  const env = new Map<string, number>();
  analyzeSlots(fn, index, env, [], 0, analysis, new Set());
  if (probes.kind === "answer" && probes.answer.yes) {
    analysis.reads.push({ slot: probes.answer.slot, kinds: ["userdata"], optional: false });
  }
  if (probes.kind === "blind") analysis.variadic.push("userdata probe of more than one argument");

  const bySlot = new Map<number, SlotRead[]>();
  for (const read of analysis.reads) push(bySlot, read.slot, read);
  const maxSlot = Math.max(0, ...bySlot.keys());
  const arities =
    analysis.arities.size > 0
      ? union([
          ...analysis.arities,
          ...(analysis.unguardedMax > 0 ? [analysis.unguardedMax] : []),
        ]).sort((a, b) => a - b)
      : undefined;

  const slots: BindingSlot[] = [];
  const nilOnly = new Set<number>();
  // Slots no read lets nil through and nil reaches a raising check or error in.
  const raisesOnNil = new Set<number>();
  for (let slot = 1; slot <= maxSlot; slot++) {
    const reads = bySlot.get(slot) ?? [];
    const manual = reads.find((r) => r.manual)?.manual;
    const refusedKinds = new Set(reads.flatMap((r) => r.refuses ?? []));
    const kinds = union(reads.flatMap((r) => r.kinds))
      .filter((kind) => !refusedKinds.has(kind))
      .sort() as LuaKind[];
    const byArity = arities !== undefined && slot > (arities[0] as number);
    const decisive = reads.filter((r) => !r.probe);
    // A slot read only behind probes of itself is skipped when absent.
    const allows = (test: (r: SlotRead) => boolean) =>
      decisive.length > 0 ? decisive.every(test) : reads.length > 0;
    const omittable = allows((r) => r.optional);
    const nilAccepted = allows((r) => r.optional || r.nilable === true);
    const refused = analysis.nilRejected.has(slot) || slot <= analysis.errorMinArgs;
    const optional = !refused && (byArity || omittable || nilAccepted);
    if (optional && !byArity && !omittable) nilOnly.add(slot);
    if (
      !reads.some((r) => r.admitsNil) &&
      (reads.some((r) => r.raisesOnNil) || analysis.nilRaising.has(slot))
    ) {
      raisesOnNil.add(slot);
    }
    const fields = union(reads.flatMap((r) => (r.field ? [r.field] : []))).sort();
    const noRead = reads.length === 0 ? "no read of this slot" : undefined;
    const settled =
      manual ?? noRead ?? (kinds.length === 0 && fields.length === 0 ? "no kind check" : undefined);
    slots.push({
      index: slot,
      kinds,
      optional,
      fields,
      ...(settled ? { manual: settled } : {}),
      ...(reads.some((r) => r.minusOne) ? { minusOne: true as const } : {}),
      ...(reads.length > 0 && reads.every((r) => r.unchecked && !r.probe)
        ? { unchecked: true as const }
        : {}),
    });
  }
  for (let slot = slots.length - 1; slot >= 0; slot--) {
    const current = slots[slot] as BindingSlot;
    const later = slots[slot + 1];
    if (later && !later.optional && current.optional) {
      slots[slot] = { ...current, optional: false };
    }
  }
  for (const [i, current] of slots.entries()) {
    if (current.optional && raisesOnNil.has(current.index)) {
      slots[i] = { ...current, nilRaises: true };
    }
  }
  const required = slots.filter((s) => !s.optional || nilOnly.has(s.index)).map((s) => s.index);
  const minArgs = arities
    ? Math.max(arities[0] as number, analysis.errorMinArgs)
    : Math.max(0, ...required);
  return {
    minArgs,
    maxArgs: analysis.variadic.length > 0 ? "variadic" : Math.max(maxSlot, minArgs),
    ...(arities ? { arities } : {}),
    slots,
    manual: [...analysis.variadic],
  };
}

// ---------------------------------------------------------------------------
// Registration

type StackValue =
  | {
      readonly kind: "table";
      namespace: string | null;
      readonly functions: RegTable[];
      readonly constants: { readonly name: string; readonly file: string }[];
    }
  | { readonly kind: "value" }
  | { readonly kind: "unknown" };

interface Registered {
  readonly namespace: string;
  readonly table: RegTable;
}

function simulateRegistration(
  fn: CFunction,
  index: Index,
  stack: StackValue[],
  depth: number,
  out: {
    registered: Registered[];
    constants: Map<string, string[]>;
    constantFiles: Map<string, string[]>;
    unresolved: string[];
  },
  visiting: Set<CFunction>,
  // The string literal a caller passed for each of this helper's parameters, so
  // `SetIntegerConstant(L, "SHAPE_TYPE_BOX", …)` registers the name it is given.
  literals: ReadonlyMap<string, string> = new Map(),
): void {
  if (visiting.has(fn) || depth > 6) return;
  visiting.add(fn);
  const setConstant = (namespace: string, name: string, file: string) => {
    push(out.constants, namespace, name);
    push(out.constantFiles, `${namespace}.${name}`, file);
  };
  const bind = (value: StackValue & { kind: "table" }, namespace: string) => {
    value.namespace = namespace;
    for (const table of value.functions) out.registered.push({ namespace, table });
    for (const constant of value.constants) setConstant(namespace, constant.name, constant.file);
  };
  for (const event of eventsOf(fn)) {
    if (event.type !== "call") continue;
    const { callee, args } = event.call;
    const name = baseName(callee);
    if (name === "luaL_register") {
      const nsArg = args[1] ?? [];
      const tableName = lastIdent(args[2] ?? []);
      const table = tableName ? index.table(tableName, fn.file) : undefined;
      if (!table) {
        out.unresolved.push(`${fn.file}: luaL_register table ${tableName ?? "?"} not found`);
        continue;
      }
      if (nsArg.length === 1 && nsArg[0]?.kind === "string") {
        const value: StackValue = {
          kind: "table",
          namespace: null,
          functions: [table],
          constants: [],
        };
        bind(value, nsArg[0].value ?? "");
        stack.push(value);
      } else if (nsArg.length === 1 && /^(0|0x0|NULL|nullptr)$/.test(nsArg[0]?.text ?? "")) {
        const top = stack[stack.length - 1];
        if (top?.kind === "table") {
          top.functions.push(table);
          if (top.namespace) out.registered.push({ namespace: top.namespace, table });
        } else {
          out.unresolved.push(`${fn.file}: ${fn.name} registers ${table.name} into no table`);
        }
      } else {
        out.unresolved.push(
          `${fn.file}: ${fn.name} registers ${table.name} under a non-literal name`,
        );
        // The call still pushes the table it fills.
        stack.push({ kind: "table", namespace: null, functions: [table], constants: [] });
      }
      continue;
    }
    if (name === "lua_newtable" || name === "lua_createtable" || name === "luaL_newmetatable") {
      stack.push({ kind: "table", namespace: null, functions: [], constants: [] });
      continue;
    }
    // Fetching an existing sub-table of a namespaced table pushes that sub-table,
    // so functions registered into it bind under its namespace.
    if (name === "lua_getfield" && intLiteral(args[1] ?? []) === -1) {
      const key = args[2]?.[0];
      const top = stack[stack.length - 1];
      stack.push(
        key?.kind === "string" && top?.kind === "table" && top.namespace
          ? {
              kind: "table",
              namespace: `${top.namespace}.${key.value}`,
              functions: [],
              constants: [],
            }
          : { kind: "value" },
      );
      continue;
    }
    if (PUSH_KINDS.has(name)) {
      stack.push({ kind: "value" });
      continue;
    }
    if (name === "lua_setfield" && intLiteral(args[1] ?? []) === -2) {
      const token = args[2]?.[0];
      const keyName =
        token?.kind === "string"
          ? token.value
          : args[2]?.length === 1 && token?.kind === "ident"
            ? literals.get(token.text)
            : undefined;
      const value = stack.pop();
      const target = stack[stack.length - 1];
      if (keyName === undefined || target?.kind !== "table" || !value) continue;
      const key = { value: keyName };
      if (value.kind === "value") {
        if (target.namespace) setConstant(target.namespace, key.value ?? "", fn.file);
        else target.constants.push({ name: key.value ?? "", file: fn.file });
      } else if (
        value.kind === "table" &&
        (value.functions.length > 0 || value.constants.length > 0) &&
        target.namespace
      ) {
        bind(value, `${target.namespace}.${key.value}`);
      }
      continue;
    }
    if (name === "lua_pop") {
      const count = intLiteral(args[1] ?? []) ?? 0;
      stack.splice(Math.max(0, stack.length - count), count);
      continue;
    }
    if (args[0]?.length === 1 && args[0][0]?.text === "L") {
      for (const callee of index.functionsNamed(name, fn.file)) {
        if (callee === fn) continue;
        const passed = new Map<string, string>();
        callee.params.forEach((param, i) => {
          const arg = args[i];
          if (arg?.length === 1 && arg[0]?.kind === "string") passed.set(param, arg[0].value ?? "");
        });
        // A helper asserting `DM_LUA_STACK_CHECK(L, 0)` leaves its caller's stack as
        // it found it, whatever the walk makes of its body (`dmScript::RegisterUserType`).
        const neutral = declaredStackEffect(callee) === 0;
        const saved = [...stack];
        simulateRegistration(callee, index, stack, depth + 1, out, visiting, passed);
        if (neutral) stack.splice(0, stack.length, ...saved);
      }
    }
  }
  visiting.delete(fn);
}

function registersNamed(fn: CFunction): boolean {
  return eventsOf(fn).some(
    (event) =>
      event.type === "call" &&
      baseName(event.call.callee) === "luaL_register" &&
      event.call.args[1]?.length === 1 &&
      event.call.args[1][0]?.kind === "string",
  );
}

export function extractBindings(dir: string): BindingExtraction {
  const files = loadSources(dir);
  const index = new Index(files);
  const out = {
    registered: [] as Registered[],
    constants: new Map<string, string[]>(),
    constantFiles: new Map<string, string[]>(),
    unresolved: [] as string[],
  };
  for (const file of files) {
    for (const fn of file.functions) {
      if (registersNamed(fn)) simulateRegistration(fn, index, [], 0, out, new Set());
    }
  }

  const seen = new Set<string>();
  const functions: BindingFunction[] = [];
  for (const { namespace, table } of out.registered) {
    for (const entry of table.entries) {
      const key = `${namespace}.${entry.lua}@${table.file}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const fn = index.functionsNamed(entry.cFunction, table.file).find((f) => f.takesLuaState);
      if (!fn) {
        out.unresolved.push(
          `${table.file}: ${namespace}.${entry.lua} -> ${entry.cFunction} not defined`,
        );
        continue;
      }
      functions.push(analyzeFunction(namespace, entry.lua, fn, index));
    }
  }
  functions.sort(
    (a, b) =>
      a.namespace.localeCompare(b.namespace) ||
      a.name.localeCompare(b.name) ||
      a.file.localeCompare(b.file),
  );
  const sortedUnion = (map: Map<string, string[]>) =>
    new Map(
      [...map]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, values]) => [key, union(values).sort()]),
    );
  return {
    functions,
    constants: sortedUnion(out.constants),
    constantFiles: sortedUnion(out.constantFiles),
    unresolved: union(out.unresolved).sort(),
  };
}

export function readBindingsForTarget(targetId: string): BindingExtraction {
  const target = loadApiTargets().find((t) => t.id === targetId);
  if (!target) throw new Error(`unknown API target ${targetId}`);
  if (target.source !== null) throw new Error(`target ${targetId} has no vendored engine bindings`);
  return extractBindings(join(bindingsDir(target), "engine"));
}

function tokenKey(token: Token): string {
  return token.kind === "string" ? `"${token.value ?? ""}` : token.text;
}

// Snippet text tokenized and comment-stripped exactly as a vendored source is,
// so comparing it with `vendoredFunctionTokens` never turns on whitespace.
export function cTokenKeys(source: string): string[] {
  return preprocess(source).map(tokenKey);
}

// The two vendored engine trees a pin reads: the Lua binding sources and the
// non-binding files a correction pins as evidence.
const VENDORED_ROOTS = { bindings: bindingsDir, evidence: evidenceDir } as const;
type VendoredRoot = keyof typeof VENDORED_ROOTS;

// How a source is read for a function body: with the `#ifdef` arms of
// `skippedGuards` skipped, and with `marksConditionals`, each conditional
// directive left in place as a token that no snippet token equals.
export interface FunctionReadOptions {
  readonly skippedGuards?: ReadonlySet<string>;
  readonly marksConditionals?: true;
}

const vendoredSourceCache = new Map<string, SourceFile>();

function vendoredSource(
  targetId: string,
  root: VendoredRoot,
  file: string,
  where: string,
  { skippedGuards = NO_GUARDS, marksConditionals }: FunctionReadOptions = {},
): SourceFile {
  const marks = marksConditionals === true;
  const guards = [...skippedGuards].sort().join(" ");
  const cacheKey = `${targetId}\0${root}\0${file}\0${guards}\0${marks}`;
  let source = vendoredSourceCache.get(cacheKey);
  if (!source) {
    const target = loadApiTargets().find((t) => t.id === targetId);
    if (!target) throw new Error(`${where}: unknown API target`);
    if ((target.source ?? null) !== null) {
      throw new Error(`${where}: target has no vendored engine ${root}`);
    }
    const dir = join(VENDORED_ROOTS[root](target), "engine");
    if (!existsSync(join(dir, file))) throw new Error(`${where}: file is not vendored`);
    source = loadSource(dir, file, skippedGuards, marks);
    vendoredSourceCache.set(cacheKey, source);
  }
  return source;
}

function bindingFileFunctions(targetId: string, file: string, where: string): CFunction[] {
  return vendoredSource(targetId, "bindings", file, where).functions;
}

// The body tokens of the one function named `cFunction`, or undefined when none
// is; a name defined twice throws as ambiguous.
function definedBodyTokens(
  functions: readonly CFunction[],
  cFunction: string,
  where: string,
): string[] | undefined {
  const named = functions.filter((fn) => fn.name === cFunction);
  if (named.length > 1) {
    throw new Error(`${where}: function name is ambiguous (${named.length} definitions)`);
  }
  return named[0]?.body.map(tokenKey);
}

function functionBodyTokens(
  functions: readonly CFunction[],
  cFunction: string,
  where: string,
): string[] {
  const body = definedBodyTokens(functions, cFunction, where);
  if (body === undefined) throw new Error(`${where}: function is not defined in the file`);
  return body;
}

// The body tokens of the C function `cFunction` that the C++ `source` defines,
// read as `options` says, or undefined when the source so read does not define
// it. A name defined twice throws as ambiguous.
export function sourceFunctionTokens(
  source: string,
  cFunction: string,
  { skippedGuards = NO_GUARDS, marksConditionals }: FunctionReadOptions = {},
): string[] | undefined {
  const functions = findFunctions(
    "",
    preprocess(source, skippedGuards, marksConditionals === true),
  );
  return definedBodyTokens(functions, cFunction, cFunction);
}

// Whether the target vendors `file`. Every binding source a release ships is
// vendored, so a missing one is a file that release does not have, as the
// `bullet3d` sources before 1.13.2.
export function bindingVendorsFile(targetId: string, file: string): boolean {
  const target = loadApiTargets().find((t) => t.id === targetId);
  if (!target) throw new Error(`${targetId}: ${file}: unknown API target`);
  return (target.source ?? null) === null && existsSync(join(bindingsDir(target), "engine", file));
}

// Whether the vendored `file` defines `cFunction` at all. A missing file throws,
// as for `vendoredFunctionTokens`.
export function bindingDefinesFunction(targetId: string, file: string, cFunction: string): boolean {
  return bindingFileFunctions(targetId, file, `${targetId}: ${file}:${cFunction}`).some(
    (fn) => fn.name === cFunction,
  );
}

// The body tokens of the C function `cFunction` defined in `file` (relative to
// the target's vendored `engine/` tree), read as `options` says, or undefined
// when the file so read does not define it. A missing file, or a name the file
// defines twice, throws: neither is evidence either way.
export function vendoredFunctionTokens(
  targetId: string,
  file: string,
  cFunction: string,
  options: FunctionReadOptions = {},
): string[] | undefined {
  const where = `${targetId}: ${file}:${cFunction}`;
  const { functions } = vendoredSource(targetId, "bindings", file, where, options);
  return definedBodyTokens(functions, cFunction, where);
}

// The tokens of the whole vendored evidence `file` (relative to the target's
// evidence `engine/` tree). A missing file throws, as for `vendoredFunctionTokens`.
export function evidenceFileTokens(targetId: string, file: string): string[] {
  return vendoredSource(targetId, "evidence", file, `${targetId}: ${file}`).tokens.map(tokenKey);
}

// The body tokens of `cFunction` in the vendored evidence `file`. A missing file
// or function, or a name the file defines twice, throws: none of them is
// evidence either way.
export function evidenceFunctionTokens(
  targetId: string,
  file: string,
  cFunction: string,
): string[] {
  const where = `${targetId}: ${file}:${cFunction}`;
  const { functions } = vendoredSource(targetId, "evidence", file, where);
  return functionBodyTokens(functions, cFunction, where);
}

const registeredConstantCache = new Map<string, ReadonlySet<string>>();

// The `<namespace>.<NAME>` of every constant the target's vendored engine
// registers, or undefined for a target with no vendored bindings (a ref-doc
// target), which leaves the undocumented-constant back-fill ungated.
export function registeredConstantFqns(target: ApiTarget): ReadonlySet<string> | undefined {
  if ((target.source ?? null) !== null) return undefined;
  let fqns = registeredConstantCache.get(target.id);
  if (!fqns) {
    const constants = readBindingsForTarget(target.id).constants;
    fqns = new Set(
      [...constants].flatMap(([namespace, names]) => names.map((name) => `${namespace}.${name}`)),
    );
    registeredConstantCache.set(target.id, fqns);
  }
  return fqns;
}

// A variant that never reads the slot ignores a nil there, so a merged slot
// raises on nil only when every variant's does.
function mergeSlot(a: BindingSlot | undefined, b: BindingSlot | undefined): BindingSlot {
  if (!a || !b) {
    const { nilRaises: _, nilKeyedBy: __, ...only } = (a ?? b) as BindingSlot;
    return { ...only, optional: true };
  }
  const manual = a.manual ?? b.manual;
  const nilKeyedBy = a.nilKeyedBy === b.nilKeyedBy ? a.nilKeyedBy : undefined;
  return {
    index: a.index,
    kinds: union([...a.kinds, ...b.kinds]).sort() as LuaKind[],
    optional: a.optional || b.optional,
    fields: union([...a.fields, ...b.fields]).sort(),
    ...(manual === undefined ? {} : { manual }),
    ...(a.minusOne || b.minusOne ? { minusOne: true as const } : {}),
    ...(a.unchecked && b.unchecked ? { unchecked: true as const } : {}),
    ...(a.nilRaises && b.nilRaises ? { nilRaises: true as const } : {}),
    ...(nilKeyedBy === undefined ? {} : { nilKeyedBy }),
  };
}

// Variants returning the same count merge position by position: a position
// holds every kind either pushes, and stays untracked, with that variant's
// reason, when either leaves it so.
function mergeReturns(a: BindingReturns, b: BindingReturns): BindingReturns {
  if (a.count !== b.count) return { ...a, count: "dynamic" };
  const manual: { position: number; reason: string }[] = [];
  const kinds = Array.from({ length: Math.max(a.kinds.length, b.kinds.length) }, (_, i) => {
    const untracked = [a, b].find((returns) => (returns.kinds[i] ?? []).length === 0);
    if (untracked) {
      const reason = untracked.manual?.find((m) => m.position === i + 1)?.reason;
      manual.push({ position: i + 1, reason: reason ?? "no tracked push" });
      return [];
    }
    return union([...(a.kinds[i] ?? []), ...(b.kinds[i] ?? [])]);
  });
  return { count: a.count, kinds, ...(manual.length > 0 ? { manual } : {}) };
}

// What either of two variants of one binding accepts: two sources binding the
// same Lua name, or the two calling forms a userdata probe splits a binding
// into (see `analyzeSlots`).
function mergeBindingPair(prior: BindingFunction, fn: BindingFunction): BindingFunction {
  const length = Math.max(prior.slots.length, fn.slots.length);
  const slots = Array.from({ length }, (_, i) => mergeSlot(prior.slots[i], fn.slots[i]));
  return {
    ...prior,
    minArgs: Math.min(prior.minArgs, fn.minArgs),
    maxArgs:
      prior.maxArgs === "variadic" || fn.maxArgs === "variadic"
        ? "variadic"
        : Math.max(prior.maxArgs, fn.maxArgs),
    slots,
    returns: mergeReturns(prior.returns, fn.returns),
    manual: union([...prior.manual, ...fn.manual]),
  };
}

// The Box2D v2 and v3 sources, and platform variants such as `http.request`,
// bind one Lua name more than once. A declaration serves every variant, so it
// is compared against what any of them accepts.
export function mergeBindings(functions: readonly BindingFunction[]): BindingFunction[] {
  const merged = new Map<string, BindingFunction>();
  for (const fn of functions) {
    const key = `${fn.namespace}.${fn.name}`;
    const prior = merged.get(key);
    merged.set(key, prior ? mergeBindingPair(prior, fn) : fn);
  }
  return [...merged.values()];
}
