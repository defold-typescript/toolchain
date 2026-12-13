# @defold-typescript/docs-site

Private documentation site for defold-typescript. It renders every page under
`packages/docs/guide/` and the API reference to static HTML with [Waku](https://waku.gg) and
[Fumadocs](https://fumadocs.dev), and deploys to GitHub Pages.

This package is `private` and is never part of the coordinated npm release.

Fumadocs supplies the layout: the sidebar with Get started, Guides and API as switchable
sections, a Libraries link to the [library docs site](https://defold-typescript.github.io/library-data),
the right-side table of contents, the dark/light switch and the search dialog. Page bodies
still come from the shared renderer in `packages/docs-render`, so Shiki highlighting,
symbol links and the API page markup are unchanged.

## Guide series

A folder under `packages/docs/guide/` other than `img/` is a guide series: a `README.md`
index, served at `/<series>`, and articles named `NN-<slug>.md` (two digits from `01`, no
gaps), served at `/<series>/<slug>`. Listing the series slug in a `GUIDE_GROUPS` group
(`app/lib/guide-groups.ts`) shows the index in the sidebar with its articles nested under
it in number order; the pager, search index and `llms.txt` files follow the same order.
A new article needs no list edit. List a series in the Overview
(`packages/docs/guide/README.md`) by its index, `./<series>/README.md`, under its group's
heading; the generated root `README.md` points that link at `/<series>`. Inside an article,
link siblings as `./NN-<slug>.md`, other guide pages as `../<page>.md`, and images as
`../img/...`; an image under `img/`, written directly or by reference, loads from
`<deploy base>img/...` on every guide page. Write image paths with forward slashes: a
`src` holding a backslash is never treated as a guide image.
A gap or repeat in the numbers, a repeated slug, a missing `README.md`, a `<series>.md`
beside the folder, or any other file or folder in the series fails the build naming the
file.

## Develop

```sh
bun --filter @defold-typescript/docs-site run dev
```

## Build

```sh
bun --filter @defold-typescript/docs-site run build:site
```

`build:site` first runs `build-indexes` (critical CSS, guide images, font fallbacks,
changelog dates, the search and symbol indexes, `llms.txt`), then `waku build`. Every page
is prerendered, so `dist/public/` is a plain static site: one `index.html` per route
(`dist/public/getting-started/index.html`, `dist/public/api/go/index.html`, ...), the
client-navigation payloads under `RSC/`, and the search index at `api/search`.

Set `DOCS_BASE` to serve from a subpath (`DOCS_BASE=/toolchain/`); it feeds Waku's
`basePath` and the shared renderer's `__DOCS_BASE__` constant.

## Deploy

`.github/workflows/deploy-docs.yml` builds with `DOCS_BASE=/<repo>/` and uploads
`dist/public` to GitHub Pages.

## Layout

- `waku.config.ts` — base path, the `__DOCS_BASE__` define, Tailwind, and bundling the
  TypeScript-source `docs-render` package.
- `src/pages/_root.tsx` — the HTML shell: theme tokens, `critical.css`, the Fumadocs provider.
- `src/pages/_layout.tsx` — the Fumadocs docs layout around every page.
- `src/pages/index.tsx`, `src/pages/[slug].tsx` — the guide `README.md` and every other guide
  page, a series index included; `src/pages/[slug]/[article].tsx` — a series article. The two
  guide routes' static paths come from `app/lib/guide-routes.ts`, which their `getConfig`
  re-exports.
- `src/pages/get-started.tsx`, `src/pages/guides.tsx`, `src/pages/api/index.tsx` — section landing pages.
- `src/pages/api/[namespace].tsx` — a canonical namespace page, a version's index, or the
  `/api/combined` redirect; `src/pages/api/[version]/[namespace].tsx` — a namespace at one
  engine version; `src/pages/api/combined/[namespace].tsx` — the old Combined redirects.
- `src/pages/_api/api/search.ts` — the search index, written to a file at build time.
- `src/lib/site.ts` — the sidebar tree (from `app/lib/nav.ts`), table of contents and search entries.
- `src/components/page-scripts.tsx` — copy buttons, code tabs and the state machine demos.
- `app/lib/` — content loading, navigation and API helpers, shared with the tests.
- `app/styles.css` — the state machine demo styles.

## Test the pages in a browser (Playwright)

The specs under `e2e/` are named `*.e2e.ts` so `bun test` skips them. Install the browser once,
then run them (they start `bun run dev` unless a server is already on `PORT`, default `3000`,
where `waku dev` listens):

```sh
bunx playwright install chromium
bun --filter @defold-typescript/docs-site run test:e2e
```
