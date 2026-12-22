// The shared themes (P-395): the copy in public/themes is the one that was pinned, and
// what src/styles.css draws can be read and seen in each of them.
//
// The pairs are read from styles.css itself, so a new rule is held too. A rule's words are
// measured on the background of that rule, or, where it has none, on each paper a page is
// made of. Its edges and marks are measured in the same way. The shared classes are checked
// where the themes are built.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

// --- reading a stylesheet -----------------------------------------------------------------

interface Rule {
  selector: string;
  /** The at-rules around it, the outermost first. */
  within: string[];
  /** What it declares. Of two declarations of one property, the last. */
  declared: Map<string, string>;
}

function rulesOf(css: string): Rule[] {
  const rules: Rule[] = [];
  const within: string[] = [];
  // A rule, the opening of an at-rule that holds rules, or its end.
  const part = /([^{}]*)\{([^{}]*)\}|([^{}]*)\{|\}/g;
  for (const [, selector, body, opening] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(part)) {
    if (opening !== undefined) within.push(opening.trim());
    else if (selector === undefined || body === undefined) within.pop();
    else {
      const declared = new Map(
        [...body.matchAll(/([\w-]+)\s*:\s*([^;]+)/g)].map(([, name = "", value = ""]) => [
          name,
          value.replace(/\s+/g, " ").trim(),
        ]),
      );
      rules.push({ selector: selector.replace(/\s+/g, " ").trim(), within: [...within], declared });
    }
  }
  return rules;
}

/** Each theme by its id, with the value of each of its variables. */
const themes = new Map(
  rulesOf(read("./public/themes/themes.css")).flatMap(({ selector, declared }) => {
    const id = /\[data-theme="(\w+)"\]$/.exec(selector)?.[1];
    return id ? [[id, declared] as const] : [];
  }),
);

/** What the header makes of the variables: its own colours stand in for the page's. */
const header = ["theme-parts.css", "theme-controls.css"].flatMap((name) =>
  rulesOf(read(`./public/themes/${name}`)).flatMap(({ selector, declared }) =>
    selector === ".t-header" ? [...declared].filter(([one]) => one.startsWith("--")) : [],
  ),
);

const styles = rulesOf(read("./src/styles.css"));

/** The variables of hirdir's own, each with every value that a rule gives it. */
const own = new Map<string, string[]>();
for (const { declared } of styles) {
  for (const [name, value] of declared) {
    if (name.startsWith("--")) own.set(name, [...(own.get(name) ?? []), value]);
  }
}

// --- colours ------------------------------------------------------------------------------

/** Red, green and blue from 0 to 255, and how opaque, from 0 to 1. */
type Colour = [number, number, number, number];

const COLOUR = /#[0-9a-f]{6}\b|rgba?\([^)]*\)|\btransparent\b/gi;
const MIX = /color-mix\(in srgb, ([^,()]+|rgba?\([^)]*\)) (\d+)%, ([^,()]+|rgba?\([^)]*\))\)/g;

function colour(text: string): Colour {
  if (text === "transparent") return [0, 0, 0, 0];
  const parts = text.startsWith("#")
    ? [1, 3, 5].map((at) => Number.parseInt(text.slice(at, at + 2), 16))
    : (text.match(/[\d.]+/g) ?? []).map(Number);
  const [r, g, b, a = 1] = parts;
  if (r === undefined || g === undefined || b === undefined) throw new Error(`no colour: ${text}`);
  return [r, g, b, a];
}

/** `color-mix(in srgb, one share%, other)`, written as rgba(). */
function mixed(one: string, share: string, other: string): string {
  const [a, b] = [colour(one), colour(other)];
  const part = Number(share) / 100;
  const alpha = a[3] * part + b[3] * (1 - part);
  const channel = (at: 0 | 1 | 2) =>
    alpha === 0 ? 0 : (a[at] * a[3] * part + b[at] * b[3] * (1 - part)) / alpha;
  return `rgba(${channel(0)}, ${channel(1)}, ${channel(2)}, ${alpha})`;
}

/** Every value a declaration may have in a theme, with no variable left in it. */
function valuesIn(theme: Map<string, string>, value: string): string[] {
  const name = /var\((--[\w-]+)\)/.exec(value)?.[1];
  if (name === undefined) {
    return [value.replace(MIX, (_, one, share, other) => mixed(one, share, other))];
  }
  const found = theme.get(name);
  const given = found === undefined ? own.get(name) : [found];
  if (given === undefined) throw new Error(`no theme and no rule gives ${name}`);
  return given.flatMap((one) =>
    valuesIn(
      theme,
      value.replaceAll(`var(${name})`, () => one),
    ),
  );
}

const coloursIn = (theme: Map<string, string>, value: string): Colour[] =>
  valuesIn(theme, value).flatMap((one) => (one.match(COLOUR) ?? []).map(colour));

/** What is seen of a colour that lies on another, which is not see-through. */
function over([r, g, b, a]: Colour, under: Colour): Colour {
  const seen = (top: number, beneath: number) => top * a + beneath * (1 - a);
  return [seen(r, under[0]), seen(g, under[1]), seen(b, under[2]), 1];
}

function luminance(rgb: Colour): number {
  const linear = (at: 0 | 1 | 2) => {
    const c = rgb[at] / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(0) + 0.7152 * linear(1) + 0.0722 * linear(2);
}

function contrast(one: Colour, ground: Colour): number {
  const [a, b] = [luminance(over(one, ground)), luminance(ground)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// --- the pairs of styles.css --------------------------------------------------------------

/** What a page, a panel and a raised strip are made of. */
const PAPERS = ["var(--page)", "var(--surface)", "var(--surface-alt)"];

/** The rules of the parts of the header. */
const IN_HEADER = /^\.(t-header|top|brand|who|t-tab|find-item)\b/;

/**
 * The lines between rows and parts, of a chart's grid, and from box to box of a tree. They
 * may be faint: the place of what they part or join says the same.
 */
const FAINT = /var\(--(border|chart-grid|tree-line)\)/;

/** The marks of the health of the server, light by nature. Each has an outline of ink (P-270). */
const OUTLINED = /^\.health-(good|slow|very_slow|busy)$/;

interface Pair {
  /** The rule it comes from. */
  selector: string;
  what: string;
  on: string;
  least: number;
}

/** The pairs of the grid: it takes its colours as variables of its own (--ag-…). */
function pairsOfTheGrid({ selector, declared }: Rule): Pair[] {
  const named = (name: RegExp) =>
    [...declared].filter(([one]) => name.test(one)).map(([, value]) => value);
  const grounds = named(/^--ag-.*(background|hover)-color$/);
  const pairs = (what: string[], least: number) =>
    what.flatMap((one) => grounds.map((on) => ({ selector, what: one, on, least })));
  return [
    ...pairs(named(/^--ag-.*foreground-color$/), 4.5),
    ...pairs(named(/^--ag-(input|checkbox|range|invalid|active).*color$/), 3),
  ];
}

function pairsOf(rule: Rule): Pair[] {
  const { selector, declared } = rule;
  const ground = declared.get("background-color") ?? declared.get("background");
  const paper = ground !== undefined && /var\(--(page|surface|ground|fill-)/.test(ground);
  const pairs: Pair[] = [];
  const add = (what: string, least: number, grounds: string[]) => {
    for (const on of grounds) pairs.push({ selector, what, on, least });
  };
  const papers = IN_HEADER.test(selector) ? ["var(--header-background)"] : PAPERS;
  const words = declared.get("color");
  if (words?.includes("var(")) add(words, 4.5, ground?.includes("var(") ? [ground] : papers);
  for (const [property, value] of declared) {
    if (!value.includes("var(") || FAINT.test(value) || OUTLINED.test(selector)) continue;
    if (/^(border|outline)/.test(property) && !property.endsWith("radius")) {
      add(value, 3, ground !== undefined && paper ? [ground] : papers);
    }
    // A mark: a bar, a dot, a line of a drawing. One mixed with transparent shades an area.
    const mark = property.startsWith("background") ? !paper && words === undefined : false;
    if ((mark || /^(fill|stroke)$/.test(property)) && !value.includes("color-mix")) {
      if (!/var\(--(ground|tab-)/.test(value)) add(value, 3, papers);
    }
  }
  return [...pairs, ...pairsOfTheGrid(rule)];
}

/** What is seen of a ground in a theme: the page, the header where it is there, and the ground. */
function seen(theme: Map<string, string>, { selector, on }: Pair): Colour[] {
  const inHeader = IN_HEADER.test(selector);
  const layers = inHeader ? new Set(["var(--header-background)", on]) : [on];
  const here = inHeader ? new Map([...theme, ...header]) : theme;
  let grounds = coloursIn(theme, "var(--page)");
  for (const layer of layers) {
    grounds = coloursIn(here, layer).flatMap((top) => grounds.map((under) => over(top, under)));
  }
  return grounds;
}

/** Each pair that a theme leaves too faint, with its contrast. */
function faintIn(theme: Map<string, string>, pair: Pair): string[] {
  const { selector, what, on, least } = pair;
  const here = IN_HEADER.test(selector) ? new Map([...theme, ...header]) : theme;
  return seen(theme, pair).flatMap((ground) =>
    coloursIn(here, what)
      .map((one) => contrast(one, ground))
      .filter((ratio) => ratio < least)
      .map((ratio) => `${selector}: ${what} on ${on} is ${ratio.toFixed(2)}, not ${least}`),
  );
}

// ------------------------------------------------------------------------------------------

describe("the shared themes", () => {
  it("are the files that were pinned, each as its sum says, and no other", () => {
    const sums = read("./public/themes/SHA256SUMS").trim().split("\n");
    const digests = sums.map((line) => {
      const name = line.split("  ")[1] ?? "";
      const bytes = readFileSync(new URL(`./public/themes/${name}`, import.meta.url));
      return `${createHash("sha256").update(bytes).digest("hex")}  ${name}`;
    });
    expect(digests).toEqual(sums);
    const files = readdirSync(new URL("./public/themes/", import.meta.url));
    const named = sums.map((line) => line.split("  ")[1]);
    expect(files.sort()).toEqual([...named, "SHA256SUMS", "SOURCE"].sort());
  });

  it("are those that the menu offers beside Match system", () => {
    const offered = [...read("./public/themes/theme.js").matchAll(/"id": "(\w+)"/g)];
    expect(offered.map(([, id]) => id)).toEqual(["system", ...themes.keys()]);
    expect(themes.size).toBeGreaterThan(1);
  });
});

describe("styles.css", () => {
  it("writes no colour of its own, and none for the dark alone: each is a theme's", () => {
    const literal =
      /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(|\b(?:white|black|red|green|blue|yellow|orange|gr[ae]y|silver)\b/i;
    const found = styles
      .filter(({ within }) => !within.some((one) => one.startsWith("@media print")))
      .flatMap(({ selector, within, declared }) => [
        ...within.filter((one) => one.includes("prefers-color-scheme")),
        ...[...declared]
          .filter(([, value]) => literal.test(value))
          .map(([property, value]) => `${selector} { ${property}: ${value} }`),
      ]);
    expect(found).toEqual([]);
  });

  // Text 4.5 to 1 and edges 3 to 1 (WCAG 2.2, 1.4.3 and 1.4.11), as P-387 has it.
  it.each([...themes.keys()])("has words and edges that can be read in %s", (id) => {
    const theme = themes.get(id) ?? new Map<string, string>();
    const pairs = styles.filter(({ within }) => within.length === 0).flatMap(pairsOf);
    expect(pairs.length).toBeGreaterThan(100);
    expect([...new Set(pairs.flatMap((pair) => faintIn(theme, pair)))]).toEqual([]);
  });
});
