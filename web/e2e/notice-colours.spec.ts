// 0.9.27, a warning is orange and an error is red (P-387 (2)), in every theme. A notice of
// either kind has its words and its edge in its colour. Its words have a contrast of at
// least 4.5 to 1 with its ground, and its edge at least 3 to 1 with the page. A button in it keeps its own colour: an ordinary one is in the colour of the text,
// a main one, as Resume the apply of a stopped import, in the colours of a main button, and
// a disabled one in its grey.
//
// 0.9.27, the owner's answers of 2026-12-18: a state to notice keeps an amber of its own,
// apart from the orange of a warning: a badge, the dot of a degraded health and the mark of
// a field that must be filled. Its words have a contrast of at least 4.5 to 1 with its ground,
// and its edge and its dot at least 3 to 1 with the page. The long note of a warning keeps its
// words in the colour of the text. A change refused because another was being stored is a
// warning, as a busy server is.
//
// The file keeps the rules of support.ts: an Admin of its own, and it makes nothing: a
// notice of each kind is put on the page, measured and taken away, and a change refused is
// answered by the browser, before it reaches the server.

import { expect } from "@playwright/test";
import { NOTICE } from "../src/lib/notice";
import { expectClean, signIn, test, watch } from "./support";

/** What a change that waited for another to be stored is answered, as the server answers it. */
const WAITED = "not saved: another change was being stored. Try again in a moment";

/** Every theme of the menu, by its id. */
const THEMES = ["light", "dark", "america", "energy", "federal", "military", "texas"] as const;

type Rgb = [number, number, number];

/** The red, green and blue of a colour as the browser computes it, "rgb(r, g, b)". */
function rgb(colour: string): Rgb {
  const parts = /^rgba?\((\d+), (\d+), (\d+)/.exec(colour);
  if (!parts) throw new Error(`not a colour: ${colour}`);
  return [Number(parts[1]), Number(parts[2]), Number(parts[3])];
}

/** The relative luminance of a colour, by the formula of WCAG 2. */
function luminance(colour: string): number {
  const [r, g, b] = rgb(colour).map((part) => {
    const c = part / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast of two colours, by the formula of WCAG 2. */
function contrast(one: string, other: string): number {
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a) as [
    number,
    number,
  ];
  return (light + 0.05) / (dark + 0.05);
}

/** The hue of a colour, in degrees from red. */
function hue(colour: string): number {
  const [r, g, b] = rgb(colour);
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b);
  if (span === 0) return 0;
  const turned =
    max === r ? ((g - b) / span + 6) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return turned * 60;
}

for (const theme of THEMES) {
  test(`a warning is orange and an error red, in the theme ${theme}, and a button in either keeps its colours`, async ({
    page,
    account,
    context,
  }) => {
    const seen = await watch(context);
    await signIn(page, account);
    await page.evaluate((id) => {
      document.documentElement.dataset.theme = id;
    }, theme);

    const { warn, error, badge, dot, required, note, colours } = await page.evaluate((kinds) => {
      /** A custom property of the page, as the browser computes a colour. */
      const property = (name: string) => {
        const span = document.createElement("span");
        span.style.color = getComputedStyle(document.documentElement).getPropertyValue(name);
        document.body.append(span);
        const colour = getComputedStyle(span).color;
        span.remove();
        return colour;
      };
      const notice = (kind: string) => {
        const box = document.createElement("div");
        box.className = kind;
        const words = document.createElement("p");
        words.textContent = "Words";
        box.append(words);
        const buttons = ["", "t-primary", "t-danger", "disabled"].map((sort) => {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = sort || "plain";
          if (sort === "disabled") button.disabled = true;
          else if (sort) button.className = sort;
          box.append(button);
          return button;
        });
        document.body.append(box);
        const style = getComputedStyle(box);
        const [plain, primary, danger, disabled] = buttons.map(
          (button) => getComputedStyle(button).color,
        );
        const found = {
          words: getComputedStyle(words).color,
          edge: style.borderLeftColor,
          ground: style.backgroundColor,
          buttons: { plain, primary, danger, disabled },
        };
        box.remove();
        return found;
      };
      /** An element of the page in the classes given, within others, measured and taken away. */
      const measured = (classes: readonly string[]) => {
        const [outer, ...inner] = classes.map((name) => {
          const one = document.createElement(name.startsWith("warning") ? "p" : "span");
          one.className = name;
          one.textContent = "Words";
          return one;
        });
        if (!outer) throw new Error("no classes");
        let at = outer;
        for (const one of inner) {
          at.replaceChildren(one);
          at = one;
        }
        document.body.append(outer);
        const style = getComputedStyle(at);
        const found = {
          words: style.color,
          edge: style.borderLeftColor,
          ground: style.backgroundColor,
        };
        outer.remove();
        return found;
      };
      return {
        warn: notice(kinds.warn),
        error: notice(kinds.error),
        badge: measured(["t-badge t-attention"]),
        dot: measured(["health-degraded", "health-dot"]),
        required: measured(["field", "required"]),
        note: measured(["warning t-message t-warning"]),
        colours: {
          page: property("--page"),
          warn: property("--ink-warning"),
          warnEdge: property("--edge-warning"),
          amber: property("--ink-attention"),
          amberEdge: property("--edge-attention"),
          danger: property("--ink-error"),
          dangerEdge: property("--edge-error"),
          text: property("--ink"),
          contrast: property("--on-brand"),
          muted: property("--ink-muted"),
        },
      };
    }, NOTICE);

    // The words and the edge in the colour of the kind: orange for a warning, red for an
    // error.
    expect([warn.words, warn.edge]).toEqual([colours.warn, colours.warnEdge]);
    expect([error.words, error.edge]).toEqual([colours.danger, colours.dangerEdge]);
    for (const orange of [colours.warn, colours.warnEdge]) {
      expect(hue(orange)).toBeGreaterThanOrEqual(15);
      expect(hue(orange)).toBeLessThanOrEqual(35);
    }
    // The red of the themes leans to crimson in the light ones: 14 degrees from pure red.
    for (const red of [colours.danger, colours.dangerEdge])
      expect(Math.min(hue(red), 360 - hue(red))).toBeLessThanOrEqual(15);

    // Words to be read on their ground, and an edge to be seen against the page.
    for (const notice of [warn, error]) {
      expect(contrast(notice.words, notice.ground)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(notice.edge, colours.page)).toBeGreaterThanOrEqual(3);
    }

    // Each button keeps its own colour.
    const own = {
      plain: colours.text,
      primary: colours.contrast,
      danger: colours.danger,
      disabled: colours.muted,
    };
    expect(warn.buttons).toEqual(own);
    expect(error.buttons).toEqual(own);

    // 0.9.27: a badge, the dot of a degraded health and the mark of a field that must be
    // filled are in an amber of their own, which is not the orange of a warning.
    expect([badge.words, badge.edge, dot.ground, required.words]).toEqual([
      colours.amber,
      colours.amberEdge,
      colours.amberEdge,
      colours.amber,
    ]);
    expect(colours.amber).not.toBe(colours.warn);
    expect(hue(colours.amber) - hue(colours.warn)).toBeGreaterThanOrEqual(10);
    expect(contrast(badge.words, badge.ground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(required.words, required.ground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(badge.edge, colours.page)).toBeGreaterThanOrEqual(3);
    expect(contrast(dot.ground, colours.page)).toBeGreaterThanOrEqual(3);
    // The long note of a warning: its edge orange, its words in the colour of the text.
    expect([note.edge, note.words]).toEqual([colours.warnEdge, colours.text]);
    await expectClean(page, seen);
  });
}

test("a change refused because another was being stored is a warning, in orange", async ({
  page,
  account,
  context,
}) => {
  const seen = await watch(context);
  await signIn(page, account);
  // The change is answered here, as the server answers one that waited: nothing is stored.
  await page.route("**/api/v1/settings/*", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({
          status: 503,
          contentType: "application/problem+json",
          headers: { "Retry-After": "1" },
          json: { type: "about:blank", title: "Busy", status: 503, detail: WAITED },
        })
      : route.fallback(),
  );
  const key = "max_items_per_request";
  await page.goto("./admin/settings");
  const row = page.getByTestId("settings").locator(`tr[data-setting="${key}"]`);
  await row.getByRole("button", { name: `Change ${key}` }).click();
  const form = page.getByTestId("setting-form");
  await form.getByLabel("New value").fill("2000");
  await form.getByRole("button", { name: "Set", exact: true }).click();
  const notice = form.locator(".alert");
  await expect(notice).toHaveClass(NOTICE.warn);
  await expect(notice).toHaveText(
    "Busy. Not saved: another change was being stored. Try again in a moment.",
  );
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["503 PUT"]);
});
