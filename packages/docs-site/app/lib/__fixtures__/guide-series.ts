import type { GuidePage } from "../guide";
import type { GuideGroup } from "../guide-groups";

function seriesPage(file: string, extra: Partial<GuidePage> = {}): GuidePage {
  const [series = "", name = ""] = file.split("/");
  const match = /^(\d{2})-(.+)\.md$/.exec(name);
  const slug = match ? `${series}/${match[2]}` : series;
  return {
    file,
    slug,
    route: `/${slug}`,
    isIndex: false,
    series,
    ...(match ? { position: Number(match[1]) } : {}),
    includeInLlmsFull: true,
    ...extra,
  };
}

// A guide series `s` and one ordinary page, as `listGuidePages` would describe
// them. They arrive in an order unrelated to reading order, so anything that
// keeps arrival order puts the articles in the wrong order.
export const SERIES_PAGES: GuidePage[] = [
  seriesPage("s/02-second.md"),
  {
    file: "after.md",
    slug: "after",
    route: "/after",
    isIndex: false,
    includeInLlmsFull: true,
  },
  seriesPage("s/01-first.md", { tocTitle: "Opening `move`" }),
  seriesPage("s/README.md"),
];

/** A Tutorials group listing the series, then the ordinary page after it. */
export const SERIES_GROUPS: GuideGroup[] = [
  { id: "tutorial", label: "Tutorials", subtitle: "Fixture tutorials.", slugs: ["s", "after"] },
];
