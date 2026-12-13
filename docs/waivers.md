# Waivers

The holds under the [dependency rule](release-process.md#dependency-rule): a component
kept below its latest production release, for one release, because the new version
causes a fault in testing that is not readily overcome. Each hold is tried again at the
next release, and the notes of the release it applies to name it under Additional Notes.
A hold that is lifted leaves this page.

`make upgrade` moves every component to its latest release, a held one too. After it,
set the held version again by hand, as the row says.

Nothing is held now. A hold is a row of a table here: the component, the version it is
held at, the versions skipped, the fault, the releases it is held for, and the command
that sets it.
