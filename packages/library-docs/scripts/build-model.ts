import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SymbolSignature } from "@defold-typescript/types";
import { emitExtensionSignaturesFromDoc } from "../../cli/src/extension-emit";
import {
  emitScriptApiSignatures,
  readScriptApiTargets,
  scriptApiPage,
} from "../../cli/src/library/sync-script-api-types";
import { siteDirs } from "../app/lib/api-content";
import { scriptApiPageDocs } from "../app/lib/api-surface-loader";

// The library pages render from what `library check` proves: the API model it writes
// and the data folder it reports. A failed check fails the build and leaves nothing.
const root = join(import.meta.dir, "..");
const generated = join(root, ".generated");
rmSync(generated, { recursive: true, force: true });
mkdirSync(generated, { recursive: true });

const check = Bun.spawnSync(
  [
    process.execPath,
    "../cli/src/bin.ts",
    "library",
    "check",
    "--data",
    "../library-types/data",
    "--api-doc-out",
    ".generated/api-doc",
    "--json",
  ],
  { cwd: root, stderr: "inherit" },
);

interface CheckReport {
  ok: boolean;
  dataFolder: string;
  problems: unknown[];
}

function report(stdout: string): CheckReport | undefined {
  try {
    return JSON.parse(stdout) as CheckReport;
  } catch {
    return undefined;
  }
}

const stdout = check.stdout.toString();
const result = report(stdout);
if (check.exitCode !== 0 || !result?.ok) {
  rmSync(generated, { recursive: true, force: true });
  console.error(`library check failed:\n${JSON.stringify(result?.problems ?? stdout, null, 2)}`);
  process.exit(1);
}

writeFileSync(
  join(generated, "site-manifest.json"),
  `${JSON.stringify({ dataFolder: result.dataFolder }, null, 2)}\n`,
);

// A `.script_api` page shows the signatures `resolve` declares for its doc, and a
// vendored `.script_api` library's page those the library lane declares. The
// emitters read the types package's registries from disk, which the bundled site
// cannot, so the build signs every page here and the loader reads the result.
try {
  const dirs = siteDirs(root);
  const signed = new Map<string, SymbolSignature[]>();
  const sign = (page: string, entries: SymbolSignature[]) => {
    if (signed.has(page)) throw new Error(`.script_api page "${page}" is signed twice`);
    signed.set(page, entries);
  };
  for (const [page, doc] of scriptApiPageDocs(dirs)) {
    sign(page, await emitExtensionSignaturesFromDoc(doc as { info: { namespace: string } }));
  }
  for (const target of readScriptApiTargets(dirs.dataDir)) {
    sign(scriptApiPage(target), await emitScriptApiSignatures(dirs.dataDir, target));
  }
  const signatures = Object.fromEntries(
    [...signed].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  writeFileSync(join(generated, "script-api-signatures.json"), `${JSON.stringify(signatures)}\n`);
} catch (error) {
  rmSync(generated, { recursive: true, force: true });
  console.error("signing the .script_api pages failed:", error);
  process.exit(1);
}
