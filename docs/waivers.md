# Waivers

The holds under the [dependency rule](release-process.md#dependency-rule): a component
kept below its latest production release, for one release, because the new version
causes a fault in testing that is not readily overcome. Each hold is tried again at the
next release, and the notes of the release it applies to name it under Additional Notes.
A hold that is lifted leaves this page.

`make upgrade` moves every component to its latest release, a held one too. After it,
set the held version again by hand, as the row says.

| Component | Held at | Skipped | Fault | Held for | Set with |
|---|---|---|---|---|---|
| `@biomejs/biome` (web UI, lint and format) | 2.6.8 | 2.6.9, 2.6.10, 2.6.11 | From 2.6.9 the recommended rules include `lint/style/noDescendingSpecificity`. It reports 40 places in `web/src/styles.css` where a selector of lower specificity follows one of higher specificity, and `npm --prefix web run check` runs Biome with `--error-on-warnings`, so the check fails. The rule is not switched off. The hold ends when the stylesheet is put in an order the rule accepts and the browser scenarios show that the pages look as before. | 0.9.20, 0.9.21 | `npm --prefix web install --save-exact @biomejs/biome@2.6.8` |
