// 0.9.27, a warning is orange and an error is red (P-387 (2)), in the light and the dark
// scheme. A notice of either kind has its words and its edge in its colour. Its words have
// a contrast of at least 4.5 to 1 with its ground, and its edge at least 3 to 1 with the
// page. A button in it keeps its own colour: an ordinary one is in the colour of the text,
// a main one, as Resume the apply of a stopped import, in the colours of a main button, and
// a disabled one in its grey.
//
// The file keeps the rules of support.ts: an Admin of its own, and it makes nothing: a
// notice of each kind is put on the page, measured and taken away.

import { expect } from "@playwright/test";
import { expectClean, signIn, test, watch } from "./support";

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

for (const scheme of ["light", "dark"] as const) {
  test(`a warning is orange and an error red, in the ${scheme} scheme, and a button in either keeps its colours`, async ({
    page,
    account,
    context,
  }) => {
    const seen = await watch(context);
    await page.emulateMedia({ colorScheme: scheme });
    await signIn(page, account);

    const { warn, error, colours } = await page.evaluate(() => {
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
        box.className = `alert alert-${kind}`;
        const words = document.createElement("p");
        words.textContent = "Words";
        box.append(words);
        const buttons = ["", "primary", "danger", "disabled"].map((sort) => {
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
      return {
        warn: notice("warn"),
        error: notice("error"),
        colours: {
          page: property("--bg"),
          warn: property("--warn"),
          danger: property("--danger"),
          text: property("--text"),
          contrast: property("--accent-contrast"),
          muted: property("--muted"),
        },
      };
    });

    // The words and the edge in the colour of the kind: orange for a warning, red for an
    // error.
    expect([warn.words, warn.edge]).toEqual([colours.warn, colours.warn]);
    expect([error.words, error.edge]).toEqual([colours.danger, colours.danger]);
    expect(hue(colours.warn)).toBeGreaterThanOrEqual(15);
    expect(hue(colours.warn)).toBeLessThanOrEqual(35);
    expect(Math.min(hue(colours.danger), 360 - hue(colours.danger))).toBeLessThanOrEqual(10);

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
    await expectClean(page, seen);
  });
}
