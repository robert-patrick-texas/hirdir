/**
 * The classes of a notice, by its kind. `alert` gives it its size, and `t-message` with its
 * family, of the shared style, its colours. The words of a warning and of an error are in the
 * colour of their family too (P-387 (2)). `alert-warn` and its like name the kind alone, for
 * what looks for a notice on the page.
 */
export const NOTICE = {
  ok: "alert alert-ok t-message t-good",
  info: "alert alert-info t-message",
  warn: "alert alert-warn t-message t-warning t-family-ink",
  error: "alert alert-error t-message t-error t-family-ink",
} as const;
