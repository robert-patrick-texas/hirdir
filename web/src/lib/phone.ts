// Telephone numbers as links that dial. A person in an outage presses one without reading it
// again, so a number is dialled only where the text is surely one number: a wrong number is
// worse than none (P-169, P-194, P-402).

/** A number read at the start of a text: how much of the text is the number, and its link. */
interface Read {
  end: number;
  href: string;
}

// A number with its country has seven digits at the least and 15 at the most (E.164). One of
// North America has eleven, and eight in the examples: +1 555 0100.
const LEAST = 7;
const MOST = 15;
const NORTH_AMERICA: readonly number[] = [8, 11];
/** An area code of North America begins with 2 to 9: other figures are an order or a contract. */
const AREA = /^[2-9]/;

/**
 * Read one telephone number at the start of a text, or null where there is none, or where the
 * text is not surely one number.
 *
 * It ends at the first letter or `#`, where an extension begins, at a comma or a semicolon, at a
 * bracket that is no part of it, as in `(24x7)`, and at a full stop or a dash with a space after
 * it. The `+` or the `00` before the country stays. A `(0)` after the country is not dialled: it
 * is for calls within that country.
 */
function readNumber(text: string): Read | null {
  let at = /^\s*/.exec(text)?.[0].length ?? 0;
  let end = 0;
  let plus = false;
  const groups: string[] = [];
  // A mark that ends the number, as a comma does, where the text goes on.
  let marked = false;
  for (;;) {
    const rest = text.slice(at);
    const bracket = /^\((\+?)(\d{1,5})\)(?=[\s.\-‐-–]*\d)/.exec(rest);
    const run = /^\d+/.exec(rest);
    const between = /^[\s.\-‐-–]+/.exec(rest);
    if (run) {
      groups.push(run[0]);
      at += run[0].length;
      end = at;
    } else if (bracket) {
      const [whole, sign, inside = ""] = bracket;
      if (sign && groups.length > 0) return null;
      if (sign) plus = true;
      const abroad = plus || groups[0]?.startsWith("00");
      if (!(abroad && groups.length > 0 && inside === "0")) groups.push(inside);
      at += whole.length;
      end = at;
    } else if (rest.startsWith("+") && groups.length === 0 && !plus) {
      plus = true;
      at += 1;
    } else if (between && groups.length > 0) {
      if (/[.\-‐-–]\s/.test(between[0])) {
        const next = rest.slice(between[0].length);
        // What stands after it may be more of the number, or another: then it is not sure.
        if (/^[(+]*\d{3}/.test(next) || (/^[(+]*\d/.test(next) && !/\p{L}/u.test(next)))
          return null;
        marked = true;
        break;
      }
      at += between[0].length;
    } else {
      if (groups.length === 0) return null;
      // A second number beside it, or a sign of the telephone: not surely one number.
      if (/^[+/*\\|]/.test(rest)) return null;
      if (/^[,;(]/.test(rest)) marked = true;
      // Two figures before a word, as "24 hours", where the number has longer groups.
      if (/^\p{L}/u.test(rest) && groups.length > 2) {
        if ((groups.at(-1)?.length ?? 0) < 3 && groups.some((one) => one.length > 2)) return null;
      }
      break;
    }
  }
  const digits = groups.join("");
  const abroad = plus ? digits : digits.startsWith("00") ? digits.slice(2) : null;
  if (abroad !== null) {
    if (abroad.length < LEAST || abroad.length > MOST) return null;
    if (abroad.startsWith("1")) {
      if (!NORTH_AMERICA.includes(abroad.length) || !AREA.test(abroad.slice(1))) return null;
      // Its last group has four figures: fewer are of something else, as "100 seats".
      if (groups.length > 1 && (groups.at(-1)?.length ?? 0) < 4) return null;
    }
  }
  if (digits === "" || digits.length > MOST + 2 || (marked && digits.length < LEAST)) return null;
  return { end, href: `tel:${plus ? "+" : ""}${digits}` };
}

/** Where a link to call a number leads, or null where the text is not surely one number. */
export function telHref(phone: string): string | null {
  return readNumber(phone)?.href ?? null;
}

// Where a number within free text may begin: with its country, or as ten digits in the usual
// groups, with or without the 1 before them. Not in the middle of other figures.
const BEGINS =
  /(?<![\p{L}\d]|\d[\s.-])(?:\(?\+\d|00\d|(?:1[ .-])?(?:\([2-9]\d{2}\) ?|[2-9]\d{2}[ .-])\d{3}[ .-]\d{4})/gu;
/** The figures and marks that a number is written with, to go past those that are no number. */
const FIGURES = /^[\d\s().+\-/]*/;

/** Free text in pieces, each a telephone number, to be a link that dials it, or other words. */
export function withNumbers(text: string): Array<{ text: string; number: boolean }> {
  const pieces: Array<{ text: string; number: boolean }> = [];
  let done = 0;
  const begins = new RegExp(BEGINS);
  for (let found = begins.exec(text); found; found = begins.exec(text)) {
    const from = found.index;
    const read = readNumber(text.slice(from));
    // With no country it is ten figures, or eleven with the 1 before them, and no more.
    const local = !/^\(?(\+|00)/.test(found[0]);
    if (read === null || (local && !/^tel:1?[2-9]\d{9}$/.test(read.href))) {
      // Not surely a number: nor is any part of the same figures.
      begins.lastIndex = from + Math.max((FIGURES.exec(text.slice(from))?.[0] ?? "").length, 1);
      continue;
    }
    if (from > done) pieces.push({ text: text.slice(done, from), number: false });
    done = from + read.end;
    pieces.push({ text: text.slice(from, done), number: true });
    begins.lastIndex = done;
  }
  if (done < text.length) pieces.push({ text: text.slice(done), number: false });
  return pieces;
}
