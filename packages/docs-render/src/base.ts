// The site can be served from a subpath (GitHub Pages project sites live at
// `/<repo>/`). Vite's `base` becomes `import.meta.env.BASE_URL` (always
// trailing-slashed, e.g. `/toolchain/`, or `/` at the domain root). Internal
// routes and asset references are authored root-absolute (`/api`, `/static/x`)
// so route matching, data, and tests stay base-agnostic; `withBase` is applied
// only where a value is emitted as a real URL into HTML or a fetch.
//
// `__DOCS_BASE__` is replaced at build time by Vite's `define` (see each site's
// waku.config.ts) in BOTH the client and the server bundles — unlike
// `import.meta.env.BASE_URL`, which the server bundle leaves empty. Outside Vite
// (the Bun test runner) the token is undefined, so `typeof` keeps it safe and
// the base resolves to `/`: every `withBase` call is then an identity on an
// already root-absolute path. `withBase` reads the token on every call rather
// than once at module load, so a test can set it on `globalThis` around a render
// the way the build defines it; `define` replaces the token inside the function
// just the same.
//
// A script that runs outside Vite but still emits site URLs (the `llms.txt`
// builder) never sees the token, so it reads the base itself and calls
// `joinBase` with it.
declare const __DOCS_BASE__: string;

export const LIBRARY_DOCS_URL = "https://defold-typescript.github.io/library-data";

export function isExternalUrl(url: string): boolean {
  return /^https?:\/\//.test(url);
}

export function joinBase(base: string, path: string): string {
  // A link into the other docs site, or any other URL with a scheme, is already whole.
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return path;
  const rel = path.startsWith("/") ? path : `/${path}`;
  return `${base.replace(/\/$/, "")}${rel}`;
}

export function withBase(path: string): string {
  return joinBase(typeof __DOCS_BASE__ !== "undefined" ? __DOCS_BASE__ : "/", path);
}
