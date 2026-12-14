import type { GuidePage } from "./guide";

export interface GuideGroup {
  id: string;
  label: string;
  subtitle: string;
  slugs: string[];
}

// Single source of truth for the Guides subgroups: drives both the sidebar
// subgroup headers (`buildNav`) and the `/guides` landing sections, so the two
// cannot drift. Ordered most-important-to-learn first, most-subtle last.
export const GUIDE_GROUPS: GuideGroup[] = [
  {
    id: "tutorial",
    label: "Tutorials",
    subtitle: "Build complete games and learn the ideas behind them.",
    slugs: [
      "tetris-tutorial",
      "vectors-tutorial",
      "state-machines-tutorial",
      "entity-systems-tutorial",
      "actual-defold-reference",
    ],
  },
  {
    id: "typescript",
    label: "TypeScript",
    subtitle: "Writing TypeScript for this toolchain and how it lowers to Lua.",
    slugs: ["typescript-vs-lua", "typescript-gotchas", "data-structures", "lua-table-constructs"],
  },
  {
    id: "core-concepts",
    label: "Core concepts",
    subtitle: "How Defold's script model works in TypeScript.",
    slugs: [
      "script-lifecycle",
      "messages",
      "script-state",
      "vector-math",
      "editor-scripts",
      "state-machines",
      "entity-systems",
      "ecs-and-hsm",
    ],
  },
  {
    id: "cli",
    label: "CLI",
    subtitle: "The command-line verbs you run day to day.",
    slugs: [
      "init",
      "init-agents",
      "upgrade",
      "set-target",
      "watch",
      "reload",
      "build",
      "run",
      "bob",
      "wall",
      "resolve",
      "scene-types",
      "view",
      "library",
    ],
  },
  {
    id: "toolchain-workflow",
    label: "Toolchain & workflow",
    subtitle: "Build, inspect, and drive the transpiler.",
    slugs: [
      "transpile-diagnostics",
      "debugging",
      "agent-runbooks",
      "helper-scripts",
      "testing",
      "terminal-output",
    ],
  },
  {
    id: "project-configuration",
    label: "Project configuration",
    subtitle: "Pin the engine and add native code.",
    slugs: [
      "pinning-defold-target",
      "upgrading",
      "upgrading-defold-versions",
      "extensions",
      "shipping-library-types",
    ],
  },
  {
    id: "migration",
    label: "Migration",
    subtitle: "Comparing surfaces and moving off ts-defold.",
    slugs: ["api-docs-vs-ts-defold", "migrating-from-ts-defold"],
  },
  {
    id: "releases",
    label: "Releases",
    subtitle: "What changed in each published toolchain version.",
    slugs: ["changelog"],
  },
];

export interface GuideGroupPages {
  id: string;
  label: string;
  subtitle: string;
  pages: GuidePage[];
}

/** Resolve each group's declared slugs to pages, dropping any slug with no page. */
export function groupGuidePages(pages: GuidePage[]): GuideGroupPages[] {
  const bySlug = new Map(pages.map((page) => [page.slug, page]));
  return GUIDE_GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    subtitle: group.subtitle,
    pages: group.slugs
      .map((slug) => bySlug.get(slug))
      .filter((page): page is GuidePage => page !== undefined),
  }));
}
