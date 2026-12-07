/**
 * Rewrites each Defold-extension survey page whose `.script_api` is vendored at
 * its survey pin from that copy, so a change to `SCRIPT_API_CORRECTIONS` or to
 * the lowering reaches the committed pages without a network resurvey. The
 * `equal the lowering of their vendored .script_api` test names this script.
 */
import { LIBRARY_DATA_DIR } from "../packages/cli/src/library/package-root.ts";
import {
  UPSTREAM_EXTENSIONS_DIR,
  vendoredSurveyPages,
} from "../packages/cli/src/library/registration-parity.ts";
import { writeApiDoc } from "../packages/cli/src/library/sync-defold-extensions.ts";
import {
  scriptApiToFixtureJson,
  splitTopLevelEntries,
} from "../packages/types/scripts/cli-runtime.ts";

const pages = vendoredSurveyPages(UPSTREAM_EXTENSIONS_DIR, LIBRARY_DATA_DIR, {
  scriptApiToFixtureJson,
  splitTopLevelEntries,
});
for (const { page, doc } of pages) writeApiDoc(LIBRARY_DATA_DIR, page, doc);
console.log(
  `relowered ${pages.length} survey page(s): ${pages.map(({ page }) => page).join(", ")}`,
);
