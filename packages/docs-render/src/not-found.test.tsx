import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NotFoundBody } from "./not-found";

describe("NotFoundBody", () => {
  test("names the page Not Found and offers each link as a card, in order", () => {
    const html = renderToStaticMarkup(
      <NotFoundBody
        links={[
          { title: "Guides", description: "Learn in order.", href: "/guides" },
          { title: "Search", description: "Find a page.", href: "/search" },
        ]}
      />,
    );
    expect(html).toContain("<h1>Not Found</h1>");
    expect([...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1])).toEqual([
      "/guides",
      "/search",
    ]);
    expect(html).toContain("Learn in order.");
  });
});
