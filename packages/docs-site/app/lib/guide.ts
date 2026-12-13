export interface GuidePage {
  /** Source path relative to the guide dir, with forward slashes, e.g. `getting-started.md` or `<series>/01-<slug>.md`. */
  file: string;
  /** Route slug: the filename without `.md`, `<series>` for a series index, `<series>/<slug>` for an article; empty for the index page. */
  slug: string;
  /** URL route, e.g. `/getting-started` or `/<series>/<slug>`; `/` for the index page. */
  route: string;
  /** True for the top-level `README.md`, which maps to the site index. */
  isIndex: boolean;
  /** The guide series folder this page belongs to; set on the series index and its articles. */
  series?: string;
  /** An article's number within its series, from 1; absent on the series index and every other page. */
  position?: number;
  /** Left-sidebar label override from the file's `toc-title` frontmatter. */
  tocTitle?: string;
  /** First `# ` H1 of the body; feeds the `/guides` landing card title. */
  title?: string;
  /** One-line summary drawn from the body's lead paragraph, for landing cards. */
  summary?: string;
  /** Inline this page's body into llms-full.txt; `false` when frontmatter has `llms-full: false`. */
  includeInLlmsFull: boolean;
  /**
   * `agent-entry` frontmatter priority for the package llms.txt "Key docs for
   * agents" list. Lower = higher priority; unset omits the page from that
   * curated list (it still appears in the full `## Guide` dump).
   */
  agentEntry?: number;
}
