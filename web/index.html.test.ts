import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");

describe("index.html", () => {
  it("holds the exact base tag the server rewrites", () => {
    expect(html.split('<base href="/" />').length).toBe(2);
    expect(html.indexOf('<base href="/" />')).toBeLessThan(html.indexOf("<link"));
  });

  // 0.9.2: the server names the product as the site calls it in these, and writes what
  // the page reads when it starts before the end of the head (P-168, P-169).
  it("holds the exact title, note and end of the head the server rewrites", () => {
    expect(html.split("<title>hirdir</title>").length).toBe(2);
    expect(html.split("<noscript>hirdir needs JavaScript to run.</noscript>").length).toBe(2);
    expect(html.split("</head>").length).toBe(2);
    expect(html).not.toContain("hirdir-site");
  });

  // 0.9.7: before its script runs the page holds words, so that a script which did not
  // arrive leaves words and not an empty window: the name, which the server writes as the
  // site calls the product, that it is loading, and, after a while, to load again (P-230).
  it("holds words inside #root, the name among them as the server rewrites it", () => {
    const root = html.slice(html.indexOf('<div id="root">'), html.indexOf("<noscript>"));
    expect(root).toContain('<p class="boot-name">hirdir</p>');
    expect(html.split('<p class="boot-name">hirdir</p>').length).toBe(2);
    expect(root).toContain("Loading…");
    expect(root).toMatch(/<p class="boot-late">[^<]*load the page again[^<]*<\/p>/);
    expect(html).not.toContain('<div id="root"></div>');
  });

  // The shared themes (P-395): their order, and the script that puts the saved theme on the
  // page. A script that waits, or that is a module, would run after the first paint.
  it("loads the themes in the head, by addresses that follow the prefix, before it is drawn", () => {
    const head = html.slice(html.indexOf("<base "), html.indexOf("</head>"));
    const sheets = [...head.matchAll(/<link rel="stylesheet" href="([^"]+)" \/>/g)];
    expect(sheets.map(([, address]) => address)).toEqual([
      "./themes/themes.css",
      "./themes/theme-parts.css",
      "./themes/theme-controls.css",
    ]);
    expect(head).toContain('<script src="./themes/theme.js" data-key="hirdir.theme"></script>');
  });

  it("holds the backdrop of the theme first in the body, with nothing in it", () => {
    expect(html).toMatch(/<body class="t-page t-frame">\s*<div class="t-backdrop"><\/div>/);
  });

  it("has nothing inline that the content security policy would block", () => {
    expect(html).not.toMatch(/<style/i);
    expect(html).not.toMatch(/\sstyle=/i);
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)/i);
    expect(html).not.toMatch(/\son[a-z]+=/i);
    expect(html).not.toMatch(/(data|blob|https?):/i);
  });
});
