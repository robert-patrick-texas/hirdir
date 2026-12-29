# Build plan

The order of work, written so that several agents can build at once and every release
is something that installs and runs.

## How the work is divided

Each release is a thin slice through the whole product. Within a release there are four
lanes that touch different directories and meet at one contract:

| Lane | Owns | Starts from |
|---|---|---|
| **Contract** | the OpenAPI document, the JSON Schemas of the import envelope and the filter, `examples/` | this documentation |
| **Server** | `src/hirdir/` except `cli/`, `tests/unit`, `tests/api` | the contract |
| **Client** | `web/`, `src/hirdir/cli/`, `tests/e2e` | the contract, against a mock generated from it |
| **Ship** | `packaging/`, `scripts/`, `Makefile`, `docs/`, `.github/` | the previous release |

The contract lane goes first and is small. Server and client then run in parallel. Ship
runs throughout. A release is done when `make check`, `make package-test` and that
release's acceptance scenarios pass, and its notes are written.

A change to a field name, a route or a rule is made in the documentation and the
contract first, then in code. An agent that finds the documentation wrong or silent
proposes the change in [decisions.md](decisions.md) and carries on with the safest
reading; it does not settle a policy question in code.

## Releases

| Release · Slice · Scenarios |
|---|
| **0.1.0** Skeleton · **Scenarios:** S01–S05<br>Repository scaffold and Makefile. Health routes. SQLite, migrations. Users, groups, role grants, sign-in, session and service tokens, throttling, audit of sign-ins. Web shell with sign-in and an Admin page for accounts. `hirdir admin`. The `.deb`, `hirdir-setup`, the prefix, `make package-test`. Documentation build and its workflow. `make facts` and the first release notes. |
| **0.2.0** Items · **Scenarios:** S06–S11<br>Vendors, catalog entries, items, tags, choices, settings. Inheritance from the catalog with sources. Lifecycle state, disposition, expected-online and the rules table. Audit of every change, item history. The grid with server sorting, filtering and paging; item detail and edit; stale-edit refusal. Filter grammar including bounded regex. |
| **0.3.0** Files and CLI · **Scenarios:** S12–S17<br>CSV and JSON import with preview and apply, export, clipboard copy, `examples/` generated from the seed. The client CLI. Bulk edit with preview. |
| **0.4.0** Structure · **Scenarios:** S18–S23<br>Minor items and inheritance from the parent. Device groups: stacks, clusters, controller domains, nesting, dated membership. Replacing an item, with its place in a group. Networks and addresses, and the duplicates report. Component count, managed-node count and support weight with the stack discount. Summary report. |
| **0.5.0** Places and people · **Scenarios:** S24–S28<br>Regions, sites, locations and paths. Contacts, assignments and inherited resolution. Shipping address inheritance. Owners and external-owner exceptions. Geography tree with roll-up totals. Moving a site. |
| **0.6.0** Money, time and capacity · **Scenarios:** S29–S35, S39–S40<br>Support agreements, the contracts grouped into them, and dated coverage; a contract renewed in one place. Estimated value and annual support cost. The vendor portfolio. End-of-life and coverage reports. Replacements in reports and in files. Purchase requests, lines and receiving. External systems and registrations. Draft records. Capacity lines and the capacity report. |
| **0.6.1** Corrections to 0.6.0 · **Scenarios:** none new<br>What a contract overrides, said beside what it has in force. The dates of an earlier term of a contract that is co-termed with its agreement. The model of an item that is put on a purchase line, held to the line's. The contract that still counts an item out of service, as a field of the item list. Browser scenarios for the pages of 0.6.0 that only unit tests hold. `make upgrade` without a step the host refuses. The speed of the item filters of 0.6.0 on a large inventory, measured. |
| **0.7.0** Renewals in practice, and links · **Scenarios:** S41–S46<br>The renewal worklist. An agreement renewed with new numbers for its member contracts, and a contract's history across joining and leaving one. The coverage report worked out once and kept until it changes. A renewal alert after sign-in. Settings with defaults in place of constants, and a configuration file written by the application. Imports applied in the background, in batches. A model or a device flagged as not to be renewed. Purchase lines as procurement has them. The contacts of an agreement and of a contract, linked to contact records. Capacity over time: a weekly record of the balance, a line that multiplies staff capacity, and the demand of each region beside the balance of the whole. Links, an address with its text, on regions, sites, locations and catalog entries. |
| **0.8.0** Circuits · **Scenarios:** S47–S50<br>Telecommunication circuits beside the inventory: its name, description and notes, the enterprise's own circuit ID, the devices it connects, its A side and Z side, its carriers and the IDs they give it, billing, support and escalation contacts, the site contacts of both sides, monthly recurring cost by line, and its owner. In the API, the command line, files and the web UI, with a report of the cost by year, as support costs are reported. Its type and its speed, groups of circuits costed together, and the account team and support desk of a carrier named once on the carrier. An optional support weight of a region, a site or a location, which the capacity report counts as demand (P-139); a default and a minimum support weight, with a what-if on the capacity report (P-141); the long reports worked out each night and checked by an Admin (P-142). |
| **0.9.0** Reference files · **Scenarios:** S51–S53<br>Files attached to a location: photographs, maps, sketches and floor plans. Documents attached to a catalog entry and reached from every item of that model, such as an administration guide, served by `hirdir` itself where there is no internet access. Upload, link, download, limits, roles, audit, and the files in the backup. |
| **1.0.0** MVP · **Scenarios:** S36–S38, and all earlier<br>The timing of 0.9.19 run again on the release, alone on the host (P-323). Backup timer and restore. Upgrade test from the release just before it alone (P-306). Accessibility pass, on the colours of the shared themes, which come before it (P-395). Complete user and operator documentation. |

After the MVP, in the order currently expected: RADIUS sign-in; access-code rules; SAML;
discovery observations and reconciliation; the observed status of items and groups
written by monitoring tools, which until then is set by hand or by an import (D-92);
outward change feed and host lists for monitoring tools; the names and addresses that changes add, remove and alter, read from the audit trail and worked in batches into the IPAM, the DNS and the monitoring tools, with a queue where it is turned on (P-223), read in the order of each event's HID so that a batch resumes where the last one ended (P-329); cabling, should hirdir take it: ports from the catalog, cables, patch panels and what discovery sees of them (O-04); planning views for draft sites and items; cell-range selection and
editing in the grid; a row of a list shown as selected by its colour or another mark, where the column of boxes is not on show (P-233); an Admin's deletion of a mistake for the kinds of record other than
items and device groups, which have it from 0.9.7, under the same rule, that nothing else
depends on the record and that the deletion is audited (P-227); choosing a place from a map,
Google Maps first, where 0.9.7 opens a map from a place's coordinates (P-229); the codes of places looked at again, whether one may be shared and a location is found before a site and a site before a region (P-237); a report of discrepancies, the gaps that should be filled, each with a link to where its fix is begun, made when asked for and, where it is turned on, once a day (P-254); mail by SMTP through a smart host, for notices and for reports on a schedule (P-255), a report that is mailed carrying its detail, a link to it, or both, the link asking for a sign-in unless an option lets anybody with it read the report (P-256); a message of the day for everybody who signs in (P-257); a maintenance mode, which holds what runs by itself, refuses every sign-in but an Admin's and ends the sessions that are open (P-258); each connector and each recurring task paused and resumed by itself, and all at once (P-259); the words the pages show gone over for plain writing, by the Army's rules of effective writing and ASD-STE100, concise, active and quickly understood (P-290); PostgreSQL; a container image. Then views of the data,
each another way of looking at a list and drawn by hirdir in the colours of the theme,
with its numbers as a table beside it and every mark a link to what it counts (P-179):
a pivot of the summary by any two dimensions; treemaps of the geography and of the
vendors and models; heatmaps of operators by sites, of sites by the month their
contracts end, and of vendors by the year of end of life; bar charts of the end of life,
of capacity, of the cost of circuits and of the coverage report; a bubble chart of the
sites; flows of the lifecycle, of purchases and of renewals; and drawings of a controller
domain, a stack and a circuit.

A release whose last number is not zero carries corrections to the one before it and
adds no scenario. One that is planned ahead has a row, as 0.6.1 has; the others came
between two rows as their releases were answered. 0.2.1 followed 0.2.0 with the answers to its proposals: one time zone
for everybody, support weight to two places, and a skipped upgrade test that says so.
0.4.1 follows 0.4.0 with the answers to its proposals, a stack that may be its master
alone among them, and with the condition of an item, what is observed of it, and the
health that follows for an item and for a stack (D-92). 0.4.2 follows 0.4.1 with the
answers to what its review found unsaid: a time that names no zone is in the
application's time zone, where it is entered and where it is filtered by (D-109,
D-110). 0.9.1 follows 0.9.0 with what the owner asked when it was published: what a
restore keeps set aside is what undoing the last restore takes, and no more (P-165),
and one command, `hirdir admin load-examples`, that loads the examples into an empty
inventory for a reset to take again (P-166); S12 is worked by it too. 0.9.2 follows
0.9.1 with what the owner asked after it was published: a page opens with the menu bar
in view (P-167), the product named as the site calls it, in the web page and in the
names of downloaded files (P-168), and whom to ask, the team that runs the
installation, on About and, where an Admin chooses, on the sign-in page (P-169).
0.9.3 follows 0.9.2 with what the owner asked after it was published: the kinds of
external system an editable list, `system_kind`, that a site renames, adds to and
retires values of as it does the other lists (P-170); a setting changed where it is
listed (P-171); the contacts as the one list of people, of which a user and an
operator are each a part, an operator internal where its person is a user and
external where not, and two numbers for each person (P-172); and a username that an
Admin changes (P-173). Its upgrade moves the name and the email of each user to a
contact, and going back from it is by the backup.
0.9.4 follows 0.9.3 with what the owner asked after it was published: a minor item's
own groups before the item it is in, and the rules of which group decides written in
one place (P-175); the walk of each value an item or a group has from elsewhere, shown
as a row of boxes (P-176); what an operator is on, drawn as a tree of boxes (P-177); and
a leaderboard of operators and of groups, with the summary by group (P-178); and the
summary and the management report by model, the items of each model on the catalog,
and a rank and a bar on every table of the reports (P-180).
0.9.5 follows 0.9.4 with two reviews of the web UI that the owner asked for, by the work
a network operations team does with it each day, each change measured in a browser
before and after and read by a reviewer who had not built it (P-182 to P-197): finding
an item and a place by plain words, adding another item like the last, changing an item
from its first facts with the buttons in reach, a place's contacts first, and counts
that come sooner and open what they count. It changes the web UI alone.
0.9.6 follows 0.9.5 with a third review, of what the first two had measured and left
and of the pages they had not walked (P-198 to P-222): the walks
of why a record has each value folded until asked for, a record chosen by searching
wherever a form offered a whole list, a model added to the catalog from New item, a
list that keeps its place, a contact's page that lists where the contact is named,
counts of the reports that open their rows by the server's own filter, an improvement
to each page of purchases, contracts and vendors, a switch that joins and leaves a
stack in one step, and a host run of the browser scenarios that reports every failure
at once.
0.9.7 follows 0.9.6 with what its first days of use asked for (P-227 to P-236), and
changes nothing that is held: a page that cannot be drawn says so and offers to load again, and a page
older than the server says that a new version is installed; every value of a list that
names a record is a link; rows are selected by their boxes; the records an import made are listed, to be
retired by the rows selected (P-228) or deleted by an Admin where they were a mistake
(P-227); a place is matched by its code in a file; and the coordinates of a place open
a map (P-229). 0.9.8 follows it with a stack's member replaced, and a stack made of
a switch that stands alone, in one press each, an item being replaced and taking a place
more than once (P-241 to P-245, O-02); with the things that run on another, a virtual
context, a virtual machine and a container, as items with a host, what follows from a
host, and what a tool reports found by the tool's own identifier (P-226, P-246 to
P-250); with what the owner decided while it was reviewed: the serial number of a
virtual context names its host (P-251), what runs on a stack runs on the stack and not
on a member of it (P-252), like columns in one sequence on every list (P-253) and a
field that must be filled marked at a glance (P-260); and with what the owner answered
when 0.9.7 was built: a code of a region refused for a site and the reverse (P-237), a
replacement that was a mistake removed by an Admin (P-238), the username of a contact a
link for an Admin (P-239), and the tables not yet looked at one by one for values that
should be links (P-240). Its two migrations, `0013` and `0014`, change no record that
is held. 0.9.9 follows it the same day with one fault mended, and changes nothing that
is held: coming back to the tab of a list whose columns hold the lists of choices,
Items, Circuits, Catalog, External systems and Capacity, showed the page of a fault
where the list had been, and now leaves the list as it was (P-264). 0.9.10 is to follow
it, as the owner confirmed on 2026-11-19 ("Yes, start 0.9.10 now"), with what the final checks of
0.9.8 asked for (P-261): the server's own measures of its last minutes and a ceiling
past which it answers at once to wait (P-262), and a process of its own for the work
that no person waits for (P-263); what the ceiling measures, who reads the measures
and what the second process is are P-265 to P-267, and as the owner put them while it
was built, the 95th percentile past three seconds, the four colours and what is
refused at each, a mark of the health in the menu bar, and the slowest requests and
the people who met them on About, P-270 to P-274. The long reports of the day stay
with the server until the release after (P-269). What the walk through hosts costs, what the first
page asks at every sign-in, and what one process on one processor can carry, are
notes for the timing of 1.0.0: the numbers are in P-261 and in
[Architecture](architecture.md#testing). 0.9.11 follows it, as the owner
had put it on 2026-11-19 ("reports move in the release after 0.9.10") and asked for on
2026-11-20 ("start 0.9.11"), with the long reports of the day moved to the second
process: it works out the coverage report, the renewal worklist, the summary of the
renewal alert and the capacity balance ahead and keeps them in the database, a row to
each, where the server finds them (P-275); and it works them out again by day, once
nothing has changed for half a minute, which a setting says (P-276). Its migration,
`0015`, adds the table of what is kept and changes no record. 0.9.12 follows it with
what the owner answered when it was published, and changes nothing that is held: while
the form of a row is open, the row's buttons stand at its foot, beside the form, so
that a setting with a long description opens with its Change button in view (P-278).
0.9.13 follows it with what the owner asked for the daily work of an Admin and of an
operator, to review, to load and to take out what is held with fewer clicks (P-280 to
P-288): who is a user, a contact and an operator said on each list, with its gaps;
notes on a user; a user's groups from its own page and when it is made; a new user made
with its contact and its operator in one step; an operator made of a user in one press;
a colour chosen from a grid and a slider; every table exported from the Import page,
an empty one as its template and all at once, and what is exported loading back as
nothing to change; Geography exported as its three tables; and the users as CSV. Its
migration, `0016`, adds the notes of a user and changes no record; its scenarios are S54
and S55. The round after it,
before 1.0.0, is 0.9.14, the round of the person: a profile page on which a person who
signs in changes their own name, email, numbers, organization, operator label and
colour, and access code (P-289); the user, the contact and the operators of one
person retired together, with one confirmation, or parted first (P-291); and a user
account that is retired, which is other than disabled, left out of the list of users
until it is asked for (P-292). The owner's answers at its start are in those three
rows, and what follows from them in P-294 to P-298. Its migration, `0017`, adds the
record status of a user and changes no record; its scenarios are S56 to S58. 0.9.15 follows it
with what the owner said when it was published: an account with no role does not sign
in (P-299), a new access code is not the one it replaces and may be made by the server
(P-300), every page reached from the menu bar opens at its top (P-301), and the Contacts list
leaves blank what a contact is not (P-302), and an address may be an interface's
(P-303). It has no migration; its scenarios are S59 and S60. 0.9.16 gives
`hirdir admin create-user` the option `--group NAME`, a group's role counting as the
user's (P-304); it has no migration. 0.9.17 settles the readings
that stand unconfirmed, says on a user's page where its role comes from (P-307), writes
into the install guide how roles are best given (P-308), makes a release quick to test
(P-309), checks that the audit trail holds what a later sync will read (P-310), and
mends small leftovers (P-311), and has `hirdir admin create-user` refuse a person with
no role unless `--no-role` is given (P-313); and, from how the owner answered the readings,
names on the button of a retirement each record it changes, calls the list of users
that are not retired Active users, says beforehand who a change leaves with no role
(P-314), and warns of a contact's name that another has (P-315); and it brings a third
kind of account, an agent's, answerable to a person, held to that person's role and never
Admin, and marked in the audit trail (P-316). Its migration, `0018`, turns the yes or no
of a service account into the kind of an account and adds the person an agent is
answerable to and the person an event of an agent's was made for; its scenarios are S61 and S62. 0.9.18 puts what is typed or pasted into one form, a
telephone number, an email address, a name, by formats an Admin turns on and defines
(P-293); gives each side of a circuit its dates (P-317) and a circuit's Z side the carrier network it reaches, a circuit group of the kind Network (P-319); and has the country and the
state of every address chosen from lists of ISO 3166 codes and names that an Admin
keeps, starting with the Americas, the United States first (P-318). Their particulars are P-320 to P-322; its migration, `0019`, renames the A side's dates, adds the Z side's and its network, gives every circuit group a kind, and makes and loads the two lists, turning into codes the countries and states held that match them exactly; its scenarios are S63 to S65. 0.9.19 is the round of speed, before 1.0.0, which the owner split from it on 2026-11-22 (P-323): an import of 10,000 rows previewed in under 30 s and applied in under 60 s, each row made cheaper, from what was measured first, 170 s and 183 s (P-143, P-324); a preview of more than a hundred rows worked in the background, as an apply is, and followed on the page (P-325); every page of the item list at 50,000 items within its response target, where the filters and sorts of what covers an item were not (S36, P-326); and the timing brought up to the second process and the server's ceiling (P-327). Its migration, `0020`, adds how far a preview in the background has got and changes no record. 0.9.20 is the round of integration, before 1.0.0, which the owner asked for on 2026-11-26 after a review of hirdir, vakr and sunstone together: the HID as the key of a device, a site, an operator and a circuit in the three, and hirdir's names for the fields they share (P-329); the port a circuit lands on, which way is down, and one rule for the name of an interface (P-330, P-331); a registration that follows the node through a replacement (P-332); a file of device groups from a tool, and a file that changes only what is there (P-333, P-334); an external system that is general, linked or registered, a link into it from each record it relates to, and a box that asks it to take an item or a group (P-341, in place of P-335); the hardware a tool sees, beside the record (P-336); the catalog as a tool recognizes a model (P-337); the segments of a circuit's path, each with its carrier, its side and its ID (P-347, in place of P-338); a site's time zone (P-339); a carrier's ID for a circuit named `carrier_circuit_id`, as the enterprise's is `enterprise_circuit_id` (P-340); and a bundle of what hirdir shares, in the format the projects share, which vakr and sunstone read in place of hirdir's API (P-346, added on 2026-12-12). [Integrations](integrations.md) says how the three projects fit, and what vakr and sunstone change on their side. What was settled when it was started, with the owner's answers of 2026-12-12, is P-347 to P-352. Its migration, `0021`, adds those fields and renames the carrier's circuit number; it changes no record but the external systems, each of which is given its level, what it identifies and its short name; its scenarios are S66 to S73. 0.9.21 comes next, before 1.0.0, as the owner chose on 2026-12-12: what the use of 0.9.20 and vakr's reading of its bundle bring to light, put right without waiting for 1.0.0. It holds the browser scenarios in a container with no network (P-353); a membership that begins and ends on a day that has come, with the export that a day to come held back (P-354); and the other faults that 0.9.20 left (P-355). It has no migration. 0.9.22 comes next, before 1.0.0, as the owner chose on 2026-12-13. It holds four things: a replacement dated ahead is refused where the item that leaves is connected to a circuit (P-356); a record is not marked `not_reported` where the file gives its identifier beside the HID of a deleted record (P-357); each acceptance test starts its server on a port that no other test has, where two that ran at once could draw the same one; and the web UI's stylesheet is put in the order that the newest Biome asks, which ends its hold. It has no migration. 0.9.23 comes after it, before 1.0.0, as the owner chose on 2026-12-13: 1.0.0 moves further into the future, for the faults that are to be worked through first. It holds five corrections, as the owner chose that day: a row of a tool's file whose HID names no record says which record has its identifier now (P-358); what an import marked as not reported is found afterwards, by a link to the list (P-359); the Import page says in the job's own part that the server cannot be reached, and the keyboard's focus is not lost after an action that takes its button away (P-360); and a catalog file of 10,000 models is previewed faster (P-361). It has no migration; its scenarios are S74 and S75. 0.9.24 follows it, before 1.0.0, as the owner chose on 2026-12-16: smaller faults, tests and tools. A draft circuit is in service in no view, and a view of drafts still shows what it will cost (P-362); a row that names a retired record is refused by its HID alone too (P-363); the command line prints the notes that matter and commands with their server (P-364); a catalog file is applied as it was previewed (P-365); corrections to the pages (P-366); tests and tools, the worker's service among them (P-367); many requests at once wait their turn for the database (P-368); and a compressed answer offers no range of its bytes (P-369). It has no migration. Its code is made simpler where it is touched; a release of simplification alone, 0.9.25, follows it. 0.9.25 comes next, before 1.0.0, as the owner chose on 2026-12-16: where one rule is written in two places or more, it is written once, behind tests that pin what hirdir answers today (P-370). It holds faults found while 0.9.24 was simplified (P-371); a burst of requests measured on real data, a request whose client has gone giving back its turn, and hirdir behind nginx only (P-372); one rule in one place in the server (P-373) and in the web UI (P-374); one status line that speaks late (P-375); tests and tools made simpler, the package test split into its sections (P-376); small changes people see (P-377); and speed where a measure shows a gain (P-378). It has no migration. 0.9.26 comes next, before 1.0.0, as the owner chose on 2026-12-17: an index on the status of import jobs, in its migration `0022` (P-379); Retire refuses a circuit whose cost side is disconnected on a day still to come (P-380); faults people see (P-381); and tests and tools (P-382). Its scenario is S76. 0.9.27 follows it, from the same choice: the contract says which fields are never blank, and an item is named one way (P-383); the forms written by hand follow the one rule of a form (P-384); what the reviews of 0.9.26 left (P-385); and one way for every change that meets another person's change, on every form (P-386), as the owner asked on 2026-12-17; and its notices in plain words, with warnings in orange and errors in red (P-387). On 2026-12-18 the owner added what vakr asked of hirdir: a circuit's rates with no side (P-388), a device watched by ping only and the state that people set in the tool (P-389), and no character that cannot be seen (P-390). Its migration is `0023`. Its scenarios are S77 and S78. 0.9.28 comes next, before 1.0.0, as the owner chose on 2026-12-19: the words of the pages and of the server's messages in plain writing, from a list of words written for them first (P-290), and the catalog in the bundle, which vakr asked for (P-391, contract 1.2.0). It has no migration. Its scenario is S79. 0.9.29 follows it, before 1.0.0, as the owner chose on 2026-12-20: the owner's answers to the readings of 0.9.28, which are Select for a row or a box, a save notice that names the kind alone and the field's own message for a request of the wrong shape, and three smaller texts (P-392). It has no migration. 0.9.30 comes next, before 1.0.0, as the owner chose on 2026-12-20: the platform of a model and of an item, the operating system family that a device runs, which a tool such as karvi chooses its commands by (P-393, netops-contract D-10, contract 1.4.0). Its migration is `0024`. Its scenario is S80. 0.9.31 follows it, before 1.0.0, as the owner chose on 2026-12-20: what 0.9.30 left, which is a Nexus switch with its own platform in the example data, the timing of the platform filter at 50,000 items, and one record said as one (P-394). It has no migration. 0.9.32 follows it, before 1.0.0, as the owner chose on 2026-12-22: the seven themes and one style of controls, shared with vakr and sunstone, so that the accessibility pass tests the final colours (P-395), and one coverage for one week (D-147), in a release of their own. It has no migration. 0.9.33 follows it, before 1.0.0, as the owner chose on 2026-12-22: the 11 small faults that the look at every page for the themes found (P-396), and those found while 0.9.33 was made (P-397). It has no migration. 0.9.34 follows that one, as the owner chose on 2026-12-24: what a person needs first stands first, on the menu bar (P-398), the page of an item (P-399) and the page of a circuit (P-402); a list is put in order in one save (P-400); and a value is changed where it stands (P-401). It has no migration. 0.9.35 follows that one, before 1.0.0, as the owner chose on 2026-12-25: three routes answer `422` at the field (P-403), the form refuses a coverage that ends before its contract starts (P-404), a page opened by a create says what was made (P-405), typed text is held on nearly every form (P-406), and small faults (P-407). It has no migration. 0.9.36 follows that one, the last before 1.0.0, as the owner chose on 2026-12-25: Watch is changed where it stands on every item (P-408), a purchase line that is chosen is held, and what was made is said to a person who stays (P-409), a refusal of Replace is told by its field (P-410), and small faults and tidying (P-411). It has no migration.

## From 0.6.1 to 0.9.0

What each release between 0.6.0 and the MVP is for (D-157). The requirements, the data
model and the interfaces of each are written when it is started, in the contract lane,
and what they leave to be chosen goes to [decisions.md](decisions.md) as proposals then.
What is listed here is what the release must do, not yet how.

### 0.6.1, corrections to 0.6.0

What 0.6.0 left undone, and what its two reviews and its first run in a browser
showed. It adds no scenario and no kind of record.

- A contract says, for each field it has from its agreement or overrides, what the
  agreement would give: the web UI no longer reads the agreement to show an override.
- An earlier term of a contract that took its dates from its agreement shows the
  dates it had, and not blanks.
- An item that is put on a purchase line, by hand or by a file, is of the line's
  model, or the answer says that it is not.
- The contract that still counts an item which is out of service is a field of the
  item list, to sort, filter and export by. The page works it out for itself today.
- Browser scenarios for what only unit tests hold: renewing an agreement, the marks
  of a lapsed contract and of a renewal that is pending, removing a coverage and
  telling the vendor for several at once, opening a coverage again, covering more
  than a thousand items, and the answer to an edit that went stale when a term began.
- `make upgrade` moves every dependency without the step that the host's permissions
  refuse.
- The item filters that 0.6.0 added, how many contracts cover an item and what is
  out of service and still counted among them, are timed on a large inventory. What
  is slow is put right here where that is small, and otherwise goes to the timing of
  1.0.0 with the numbers.

### 0.7.0, renewals in practice, and links

- **The renewal worklist.** One page, one report and one command for what a person
  must act on: the contracts that end within a horizon, those that have lapsed,
  those whose renewal is pending and for how long, and the items that more than one
  contract covers, each under its vendor and its agreement, and each count leading
  to its rows. Its horizon is the site's warning period, 90 days unless changed, and a
  renewal pending for longer than 60 days, unless changed, is flagged as overdue
  (D-176).
- **A renewal alert after sign-in.** A person with the Inventory or the Admin role is
  shown, once until something new comes onto it, how many contracts have lapsed, are
  pending renewal, or end within the warning period, each leading to the worklist.
  The coverage report's count of lapsed contracts follows its filter (D-168).
- **An agreement renewed with its members.** Where the contracts of an agreement share
  its period, renewing the agreement gives each member contract its new number in the
  same change, as a replacement of the old numbers by new ones, each waiting as the
  member's next term and beginning with the agreement's new term. An earlier term of a
  contract that joined or left the agreement partway through is dated by the days it
  was a member (D-164).
- **Not to be renewed.** A model, or a single device, is flagged as one whose coverage
  is not renewed, such as an access point or a telephone whose support came with its
  purchase; a device inherits the flag from its model and may override it. A renewal
  leaves it behind, its lack of cover is no gap, and a list and a count by model show
  what is left out on purpose (D-169). Until then an item is left out by ending its
  coverage on an earlier day (D-156).
- **Contacts of an agreement and of a contract.** The account managers and the support
  contacts, any number of each, may be contact records, as the contacts of a place are
  since 0.5.0, and are inherited from the agreement as the text is. Free text stays
  possible (D-170).
- **The coverage report at speed.** Counted section by section, what is in force for each
  contract worked out once for a request, and the answer kept until a change or the
  turn of the day makes it stale (D-166). The coverage filters of the grid gain from
  the same work.
- **Imports in the background.** Applying a file is a job that shows its progress and
  applies a few dozen rows at a time, so that sign-ins and other changes go on beside
  it; one that fails partway says what was applied and is resumed (D-167).
- **Purchase requests as procurement has them.** A line's model is corrected at any
  time, and the items that arrived on it with it when the operator says so (D-171). A
  line that is not network equipment, cable ties or a printer, is not tracked, keeps
  the part number procurement gave it, and does not hold the request open; a file of
  a request's lines matches each part number to the catalog and makes no catalog entry
  (D-172).
- **Settings rather than constants.** Every value of a business rule held in the code
  that a site could reasonably want otherwise becomes a setting with a default built
  in, and one that protects the service is said to be fixed. A command writes a
  complete configuration file from the application, every key with its default and a
  description, and the settings of the inventory are listed with their defaults and
  returned to them by one change (D-177).
- **Capacity over time.** A record of the balance each week, to show the trend as a
  graph, taken by the server each Monday and again by hand, with a week's figures
  correctable (R14.7). A line that multiplies the capacity of chosen staff lines, for
  tools and services that make people more effective (R14.8). The report stays one
  balance for the whole operations team, whose tools and services are shared by
  every region, and shows beside it how the demand splits by region; the report for
  one region or one site, which D-147 left until the report of the whole had been
  used, is not built (D-188).
- **Links.** A location and a catalog entry take one link or more, each an address
  and the text to show for it: the web page of a site, the data sheet of a model.
  They are optional, are shown where the record is shown, an item shows those of its
  model, and they travel in files. A site and a region take them too (D-189).

### 0.8.0, circuits

Beside the circuits, 0.8.0 gives a region, a site and a location an optional support
weight of its own, which is not inherited by the places beneath and is added to the
demand of the capacity report (P-139). An Admin may set, for sites, for major items and
for circuits, a default support weight, which an object of the kind counts at where it
has none, and a minimum, which raises an object that has a weight to at least it: both
blank unless set, for an estimate with a few settings before weights are set object by
object, and for a floor set by policy for capacity planning (P-141). The capacity report
gains a what-if, Try, which answers the balance that other defaults, minimums and figures
would give beside the balance in force, saving nothing and auditing nothing. The capacity
balance is kept as the coverage report is, the long reports are worked out each night
and when the server starts, and an Admin can check what is kept against answers worked
out anew (P-142).

A first way to track telecommunication circuits beside the device inventory. A
circuit is a record of its own, referenced by HID, audited, role-checked, retired and
never deleted, and may be a draft, as every record is. It holds:

- a name, a description and notes;
- the enterprise's own circuit ID, assigned locally, as an item has an asset tag
  beside its serial number. Every circuit can have one, also one that no carrier
  gives an ID: dark fiber between two buildings that a business partner lets the
  enterprise use has no carrier's circuit ID, and is still a circuit to track.
  It is unique where it is given, as an asset tag is;
- the device or devices it connects, matched from the inventory, and shown on each
  of them;
- its A side, the source, and its Z side, the destination, each a location;
- its primary carrier, or the other party that provides it, and any number of
  additional carriers, each with its part: a local exchange carrier, the provider
  of a cross-connect in a co-location, and the like;
- the IDs the carriers give it, one for each carrier that gives one,
  and none where none is given;
- the billing account number and the reference of the billing contract;
- the number and the address of technical support;
- the contacts of the carrier's account team, for escalation;
- the site contacts of the A side and of the Z side, which follow from the two
  locations as 0.5.0 resolves them, with any that are the circuit's own;
- its monthly recurring cost, as lines that add up, which is how a carrier bills
  it, and its annual cost, twelve times that, worked out when it is read;
- its install date and its activation date: the carrier usually starts to bill on the
  activation date, which is often not the day the circuit was installed (P-140);
- whether it is a production circuit, one that carries the enterprise's production
  work; a circuit that is not is billed by the carrier all the same (P-140);
- its support weight, blank unless given: a circuit with none carries no weight
  (P-140);
- its owner, and what every record has: status, dates, notes and tags.

Circuits are listed, filtered, sorted and exported as items are, and load from
files, where a row finds its circuit by the enterprise's circuit ID. The report of
their cost is by year, by carrier and by site, with the monthly figure beside it:
support agreements, renewals and support costs are tracked as annual numbers, and
the cost of circuits is read beside them in the same terms. What is not in scope
stays so: cabling inside a building, the interfaces of a device, and the accounting
of what was paid.

When 0.8.0 was started the owner answered what the list above left open, and asked
that circuits share what the inventory already holds: locations, the contact lists of
sites, vendors, contacts and owners (P-145 to P-157):

- a part month is counted as the carrier bills it, for the days of it (P-151);
- a circuit's cost counts at its A side, or at its Z side where it is switched, a
  setting giving new circuits their side; and circuits are put into groups, a circuit
  into more than one, whose cost is read as one sum, such as Internet access or a cloud
  on-ramp (P-150, P-152). Who pays a charge-back is a tag or a note, and the owner is
  who is responsible for the circuit;
- the account team and the support desk of a carrier are named once, on the carrier,
  and each of its circuits has them unless it names its own (P-149);
- a far end that is not one of the enterprise's places has no location and a note of
  where it ends, and at least one side is a location (P-147);
- a circuit has a type, from a list that can be edited, and a speed: its port, and the
  rates it is limited to down and up, blank for the full rate (P-146);
- Try changes the defaults and minimums, the support weight one engineer carries, the
  stack discount, and staff lines added, changed or left out without being saved
  (P-156).

### 0.9.0, reference files

Optional reference material, kept with the record it is about.

- **For a location:** photographs of the site, maps, sketches and floor plans.
- **For a catalog entry:** the documents of a vendor or a manufacturer for that
  model, an administration guide for one, reached from every item of the model. On
  a closed network with no internet access the link of 0.7.0 leads nowhere, so the
  file itself is kept and served by `hirdir`.
- A reference is a file that is uploaded, or a link to one that is kept elsewhere:
  both are listed together, with a title and what kind of thing each is.
- Limits on size and on the kinds of file, role checks on every upload, download
  and removal, an audit event for each, and no file is served in a way that lets
  it run in the browser as part of the application.
- The files are in the backup and come back with a restore, and an upgrade leaves
  them as they were.

When 0.9.0 was started the owner answered what the list above left open (P-158 to
P-163):

- a region, a site, a location, a catalog entry, a circuit and a single device take
  files, as the four that take links do and two more: a carrier's letter of
  authorization for a cross-connect, the photograph of a device's labels;
- a guide that covers a family of models is uploaded once and attached to each of
  them, and a new edition replaces it on all of them at once;
- a place lists its own files and then those of the places above it, each marked with
  the place it is on, so the floor plan of a floor is one step from each of its racks;
- a file is of up to 100 MB, a limit a site may change in one place;
- the kinds of file are a list an Admin may change, from pictures, PDF, the files of
  Office and Visio, drawings, plain text and ZIP; a picture is shown in the page and
  every other file is downloaded; a web page, an SVG drawing, a script or a program is
  refused;
- removing a file erases its content at once, and the backups on the host keep a copy
  until they are rotated out, so that each backup restores whole.

## Acceptance scenarios

Each scenario is one automated test in `tests/acceptance/`, named by its number, run by
`make acceptance` against a server started from an empty database. A scenario is
written as a failing test at the start of its release.

| ID · Scenario · Passes when |
|---|
| **S01**<br>**Scenario:** Install the package in a clean container and run `hirdir-setup --self-signed --prefix /hirdir`<br>**Passes when:** The health probe answers through nginx under the prefix |
| **S02**<br>**Scenario:** Create the first Admin with `hirdir admin`, sign in on the web page<br>**Passes when:** A session token is in `localStorage`; no response in the whole run set a cookie |
| **S03**<br>**Scenario:** A user in a View-only group is also granted Admin directly<br>**Passes when:** The user can create an account; with the direct grant removed, the next request is refused without signing in again |
| **S04**<br>**Scenario:** An Admin resets a user's access code while that user is signed in<br>**Passes when:** The user's existing token is refused; a new sign-in works |
| **S05**<br>**Scenario:** Six wrong access codes in a row<br>**Passes when:** The sixth is delayed, and each failure is an audit event |
| **S06**<br>**Scenario:** Create a catalog entry with value, weight and LDoS; create two items of it; override the value on one<br>**Passes when:** One item shows the catalog value with source `catalog`, the other its own with source `own` |
| **S07**<br>**Scenario:** Change the LDoS date on the catalog entry<br>**Passes when:** Both items show the new date; neither item's `row_version` changed |
| **S08**<br>**Scenario:** Create an item with only vendor, PID, serial number and owner<br>**Passes when:** Accepted; every other field is blank |
| **S09**<br>**Scenario:** Create a second item with the same vendor, PID and serial number; a second with the same MAC address<br>**Passes when:** The first is refused with `409`; the second is accepted |
| **S10**<br>**Scenario:** Move an item Delivered → Assigned → Test → Prod, set it to Spare and offline, then try Excess and online<br>**Passes when:** Each move is in the history with who and why; the last is refused |
| **S11**<br>**Scenario:** Filter the grid by state, a PID glob, a hostname regex and a tag; then send a pattern that is too long<br>**Passes when:** The right rows; the bad pattern is a `422` and the server stays responsive |
| **S12**<br>**Scenario:** Import `examples/` in load order into an empty database<br>**Passes when:** Every row is created; the summary counts match the seed |
| **S13**<br>**Scenario:** Import the same files again<br>**Passes when:** Every row is `unchanged` |
| **S14**<br>**Scenario:** Import a CSV with one blank cell, one `!clear` cell and one unknown vendor and PID<br>**Passes when:** The blank leaves the value, `!clear` returns the field to inheriting, the catalog entry is created `unreviewed` |
| **S15**<br>**Scenario:** Preview an import, change the record of one of its rows in the web UI, then apply<br>**Passes when:** That row is not applied and is reported as changed since the preview; every other row is applied. Until 0.7.0: nothing is applied and a new preview is asked for |
| **S16**<br>**Scenario:** Filter the grid, select rows, copy, and export CSV and JSON from the UI and the CLI with the same filter<br>**Passes when:** Clipboard, both exports and the CLI output hold the same rows and columns, each with `hid` |
| **S17**<br>**Scenario:** Two people bulk-edit overlapping rows<br>**Passes when:** The second is shown the conflict and nothing of theirs overwrites the first |
| **S18**<br>**Scenario:** Add two power supplies and a module to a switch; give the switch another owner and move it to Prod. From 0.5.0, also move it to another location<br>**Passes when:** The minor items show the new owner and the new state with source `parent_item`, and from 0.5.0 the new location; the component count rose by one, not four |
| **S19**<br>**Scenario:** Build a stack of four switches with one marked as the intended master; then record another member as the master that is seen<br>**Passes when:** The stack shows the intended master's serial number, then the observed one's, at once; it is found by the serial number of any member |
| **S20**<br>**Scenario:** Take the same stack with a global discount of 50, then set 30 on its model<br>**Passes when:** Weight is 2.0, then 2.8; component count 4 and managed-node count 1 throughout; annual support cost is four times one switch |
| **S21**<br>**Scenario:** Replace the stack's master for an RMA<br>**Passes when:** Two item records linked by a replacement; the departed switch's membership has an end date; the stack's HID is unchanged |
| **S22**<br>**Scenario:** A controller domain: a cluster of two controllers and forty access points<br>**Passes when:** Forty-two components; the cluster is one managed node; each access point lists its controllers |
| **S23**<br>**Scenario:** The same address under networks Red and Black, then twice under Red<br>**Passes when:** All are accepted; only the pair under Red is in the duplicates report |
| **S24**<br>**Scenario:** Create `Americas > Central`, Site-2, Building 1 and Room 102 within it<br>**Passes when:** Paths and roll-up counts are right at every level |
| **S25**<br>**Scenario:** A technical contact on Americas, a shipping contact on Site-2<br>**Passes when:** Room 102 shows both, each with the level it came from |
| **S26**<br>**Scenario:** Override the technical contact on Building 1, then change the one on Americas<br>**Passes when:** Room 102 keeps Building 1's; a room in another building shows the new one |
| **S27**<br>**Scenario:** Move Site-2 to another region<br>**Passes when:** Paths, inherited contacts and roll-ups change; item HIDs do not; the move is one audit event |
| **S28**<br>**Scenario:** Make an owner outside the team with no reason, then with one, and give it an item<br>**Passes when:** Refused, then accepted, and the item is marked as an exception with the owner's reason |
| **S29**<br>**Scenario:** One contract covering items in two regions, one of them archived<br>**Passes when:** The archived item's coverage ended on the day it was archived, and the coverage report lists it as out of service under a contract that still runs |
| **S30**<br>**Scenario:** An item in Prod with no coverage; an item whose model's LDoS is next year<br>**Passes when:** Each is on its report |
| **S31**<br>**Scenario:** A vendor with switches, a virtual machine template, a software application and a service<br>**Passes when:** The portfolio lists all four kinds with cost and weight totals, and exports |
| **S32**<br>**Scenario:** A purchase request with a line of ten switches<br>**Passes when:** Not in the component count; receiving six creates six Delivered items linked to the line, four still pending; the other four, received as a count, are named for the line, and the request is then received |
| **S33**<br>**Scenario:** Register a stack with a monitoring system and an SDN controller<br>**Passes when:** Both registrations are on the stack, not on its members, each of which says what its stack is registered with |
| **S34**<br>**Scenario:** Create a draft site with draft items<br>**Passes when:** Left out of every count until made active |
| **S35**<br>**Scenario:** Archive an item<br>**Passes when:** Hidden by default, greyed when included, still reachable by HID, history intact |
| **S36**<br>**Scenario:** `make fixture`, then page, sort and filter the item grid<br>**Passes when:** Each request is within the response target in [requirements.md](requirements.md) |
| **S37**<br>**Scenario:** Back up, install on a clean container, restore<br>**Passes when:** Counts, history and audit events match |
| **S38**<br>**Scenario:** Install the release just before 1.0.0, load the examples, upgrade to 1.0.0 (P-306)<br>**Passes when:** Every migration applies and the summary is unchanged |
| **S39**<br>**Scenario:** Enter the lines of the worked example in [data-model.md](data-model.md) against a seeded support weight of 2,400<br>**Passes when:** Demand 10.0, supply 9.0 by category, balance −1.0, coverage 90% |
| **S40**<br>**Scenario:** Add the draft services line, then set an end date in the past on the professional services line<br>**Passes when:** With drafts the balance is zero; the ended line drops out of supply in both views |
| **S41**<br>**Scenario:** Under one agreement: a contract that ends next month, one that has lapsed, one whose renewal has been pending for longer than the overdue period, and an item under two contracts; then sign in as Inventory<br>**Passes when:** The renewal worklist lists each under its vendor and agreement, the pending one as overdue, and each count leads to its rows; the alert after sign-in counts them, is not shown again that day once it is dismissed, also when another contract lapses, and is shown again the next day |
| **S42**<br>**Scenario:** Two items of one model and one of another under one contract; flag the first model as not to be renewed, give one of its two items its own flag of false, then renew the contract<br>**Passes when:** The flagged item's coverage ends with the old term and the other two follow into the new one; once its cover has ended, the flagged item is on no list of what is uncovered and is counted as not to be renewed |
| **S43**<br>**Scenario:** The account manager of an agreement is a contact record; one contract in it names another<br>**Passes when:** Each contract shows the contact in force with its source, and a change of the agreement's contact's telephone number shows on the agreement and on the contract that has it from there |
| **S44**<br>**Scenario:** Record the capacity balance in one week and again in the next, with a line added between them; correct the figures of the first week; then add a line that multiplies two staff lines<br>**Passes when:** The trend shows both weeks, the first marked as corrected; the supply of the two staff lines is multiplied and no other is |
| **S45**<br>**Scenario:** Capacity lines and items in two regions<br>**Passes when:** The report is one balance for the whole team; beside it each region's share of the support weight, which with what is nowhere adds up to the whole, and no supply is divided |
| **S46**<br>**Scenario:** Give a location two links, a site one and a catalog entry one, each an address and its text<br>**Passes when:** Each shows on its record, an item shows the link of its model, a file carries them out and back unchanged, and an address that is no web address is refused |
| **S47**<br>**Scenario:** Enter a circuit between two locations with a name, an enterprise circuit ID, a primary carrier, a local exchange carrier, a carrier circuit ID for each, and a router at each end; then a dark fiber between two buildings that has an enterprise circuit ID and no carrier's ID<br>**Passes when:** The first shows both sides, both carriers and both devices, and each router and each location shows it; the second is accepted, is found by its enterprise circuit ID, and that ID is refused for another circuit |
| **S48**<br>**Scenario:** Give the circuit three monthly cost lines; enter a second circuit of the same carrier; put both in one group<br>**Passes when:** The monthly cost of each is the sum of its lines and its annual cost twelve times that; the report totals the annual cost of both by carrier, by site, each at its A side, and by the group, with the monthly figure beside it |
| **S49**<br>**Scenario:** The A side's site has a site contact; the circuit's carrier has an account manager, and a second circuit of that carrier names its own<br>**Passes when:** The circuit shows the site contacts of each side, resolved from its locations with their source, and the carrier's account manager with the source `vendor`; the second circuit shows its own |
| **S50**<br>**Scenario:** Export the circuits to a file, load it into an empty inventory, and load it again<br>**Passes when:** Every circuit is created with its sides, carriers, their IDs and cost lines, and the second load changes nothing |
| **S51**<br>**Scenario:** Upload a photograph and a floor plan to a location, and download each<br>**Passes when:** Each is listed with its title and kind, comes back byte for byte, and a View-only user downloads and cannot upload |
| **S52**<br>**Scenario:** Upload an administration guide to a catalog entry<br>**Passes when:** Every item of that model reaches it, with no request leaving the server |
| **S53**<br>**Scenario:** Upload a file over the limit and one of a kind that is not allowed; then back up, restore on a clean install<br>**Passes when:** Both uploads are refused with the reason; the restored inventory has every file, byte for byte |
| **S54**<br>**Scenario:** An Admin makes a user with a new contact, an operator, a role, a group and notes in one request, after a request with a colour that is refused<br>**Passes when:** The refused request made nothing and left no event; the one request made all of them, each audited; the user signs in with the group's role; its contact is a user and an operator; and a user made without an operator is found among the users with no operator |
| **S55**<br>**Scenario:** Export every table of an empty inventory; load the examples; export every table whole, by itself and as the zip of all of them, and load each file back<br>**Passes when:** Each empty table gives the header row of its file, the template of its import; every table loads back as nothing to change, in both formats; the zip holds every table in the order of loading and is in the audit trail, and one table exported is not |
| **S56**<br>**Scenario:** A View-only user who is a contact and behind an operator changes their own name, email, numbers and organization, their label and colour, and their access code, first with a wrong current code and with a code that is too short<br>**Passes when:** Both refusals change nothing and say why; each change is in the audit trail by that user; the session in hand stays signed in, another session of theirs is ended, and the old code signs in no longer; and the user changes nothing of another person |
| **S57**<br>**Scenario:** An Admin retires the account of a user in two groups with a role of its own, and then makes a new account of the same username<br>**Passes when:** The account signs in no longer, is in no group and holds no role, each written to the audit trail; the list of users leaves it out until the retired are asked for, and so does the users' file; the new account is refused with the retired one named; and brought back with a role, which a person is given (P-299), the account has a new access code, that role and no group |
| **S58**<br>**Scenario:** A user is a contact behind two operators. Retire the contact saying nothing of the rest; then retire it with the user, one operator handed over to another person and one released; then bring the user back<br>**Passes when:** The first is refused, nothing changed, with the user and both operators named; the second retires the user and the contact, hands one label over and releases the other in one change, each audited; an Inventory user cannot bring the contact back; and an Admin brings back the user with its contact |
| **S59**<br>**Scenario:** An account with no role: one with the right code signs in; a signed-in Inventory user has the grant of its group revoked; an Admin makes a person with no role, and brings back a retired account first without a role and then with one<br>**Passes when:** The first is a `403` that says the account holds no role and names whom to ask, with `sign_in_no_role` in the audit trail; the Inventory user is refused at its next request and signs in again once given a role, its old session still ended; the person with no role is a `422` on `role` and nothing is made; the bring back without a role is a `422` on `role` and nothing changes, and with one the account signs in holding it (P-299) |
| **S60**<br>**Scenario:** Access codes: a person gives the code in hand as the new one; the least length is raised to 20 and a code is made by `GET /auth/new-access-code` and taken; an Admin changes their own code on the profile; an Admin sets somebody's code to the one they had<br>**Passes when:** The same code is a `422` on `access_code` and nothing changes; the made code is at least 20 characters, is set and signs in; the Admin gives the current code as everybody does, and a wrong one is refused; and the Admin's code for another, the same as before, is taken (P-300) |
| **S61**<br>**Scenario:** An Admin makes an agent answerable to an Inventory user, grants it Inventory and makes it a token; the agent changes an item; the person is moved to View-only; the agent tries another change; Admin is granted to the agent; the person is retired with the agent handed to another Inventory user (P-316)<br>**Passes when:** The first change is in the audit trail by the agent for that person, and the events of agents find it; the second is refused as View-only, nothing changed; the grant of Admin is refused with the agent named; the retirement that says nothing of the agent is a `409` that names it, and the one that hands it over leaves the agent answerable to the other person, whose role it then holds |
| **S62**<br>**Scenario:** `hirdir admin create-user` makes a person with no `--role` and no `--group`, then with `--no-role`, then with `--role` and `--no-role` together (P-313); an Admin's page of a user shows where each role comes from (P-307)<br>**Passes when:** The first is refused, exit `4`, nothing made, naming the three ways on; the second is made with its warning; the third is a mistake of usage, exit `2`; the user's record answers each role it holds, of its own or through each group, named |
| **S63**<br>**Scenario:** A circuit from a site to a carrier's MPLS network, a circuit group of the kind Network, with the Z side's activation later than the A side's and `cost_side` `z`; then the A side's activation moved after the Z side's installation is in force; then the network retired while the circuit is active<br>**Passes when:** The circuit is in service from the Z side's activation, its blank Z installation read as the A side's; the network lists it with `z_side` true and counts it once beside one added by hand; the out-of-order change is refused at the Z side's field; the retirement is refused, naming the circuit |
| **S64**<br>**Scenario:** An Admin adds a country and two of its states, a site is given an address there by its names in a file and by codes in the API, the Inventory role tries to add a state, and an address held from before as `usa` and `texas` is upgraded<br>**Passes when:** The file and the API keep the codes, the answer gives the names, the Inventory role is refused, and the upgrade writes `US` and `TX` with an audit event; an address `Untied States` is kept and listed among the unlisted addresses |
| **S65**<br>**Scenario:** An Admin sets `phone_formats` to `+1 (###) ###-####`; a contact is made by the API with `5550100123` and `John.Smith@Example.COM`, a file loads `1 555 010 0124` and `555 0100 x12`, and the examples are exported and loaded back<br>**Passes when:** The API keeps `+1 (555) 010-0123` and `john.smith@example.com`; the preview shows `+1 (555) 010-0124` beside the file's value and keeps the extension as typed; what is held from before is not tidied until a file changes it |
| **S66**<br>**Scenario:** An Admin makes a system of each level (P-341, P-349): a wiki, general; a building system, linked, with `https://building.example/detail/{external_id}`, and a carrier's portal, linked, of that carrier's vendor; and a monitor, registered. A site is given its ID in the building system; a switch, a power supply in it and a stack are opened, and the monitor's box is selected on the switch and the stack; a switch is registered with the wiki<br>**Passes when:** The wiki shows on no record. The site has its link, and a location in it none. The portal shows on that carrier's circuits alone. The switch and the stack are `pending`; the power supply and a member of the stack have no box, and say why. The wiki is refused, naming `integration`, and so is the monitor made general while the two are registered |
| **S67**<br>**Scenario:** The monitor sends what it reports, one file of items and one of device groups, in the mode `update`, `complete` (P-333, P-334, P-350): the switch, the stack, and a host that hirdir does not have; then the same files an hour later with later moments alone; then the switch's box is cleared and the files are sent once more<br>**Passes when:** Both are `registered` and confirmed; the host is `unmatched`, named in the job, and holds back nothing. The second changes no version and writes no event but the import's, and the moments are the later ones. After the third the switch is still `removed`, what was seen of it is kept, and the row says so |
| **S68**<br>**Scenario:** A registered switch is replaced; the monitor's next file names its ID; then the new switch is made into a stack (P-332, P-349)<br>**Passes when:** The new switch has the registration, under the same ID, not yet confirmed, and the old one's is `removed`; the file finds the new switch. The stack then has it, and knows the item it was made of. A bundle for the monitor names each HID that was replaced, the newest first, and no device twice |
| **S69**<br>**Scenario:** The monitor reports a serial number that is not the record's, a model by another spelling of its PID, and the members of a stack with one swapped and one missing (P-336, P-350)<br>**Passes when:** The switch is marked `hardware_differs` by its serial number and not by its model; the stack says which member is another and which was not seen; both are found by a filter, and neither record is changed. Once the record is put right by hand the marks are gone |
| **S70**<br>**Scenario:** A model is given two other spellings of its PID and an SNMP identifier, its vendor its enterprise number; a file of items and a purchase line name the model by a spelling; another model is given the same spelling (P-337, P-351)<br>**Passes when:** Each finds the one model, whose PID is as it was, and none is made. The other model is refused, naming the first; an identifier outside the vendor's number is refused |
| **S71**<br>**Scenario:** A circuit has a last mile by one local carrier at both ends, each with its ID, and a cross-connect by a data centre at the Z side; its devices have the interfaces `Gi0/0/1` and `TenGigabitEthernet1/1/1`; a file gives the first as `GigabitEthernet0/0/1`; the circuit is exported and loaded into an empty inventory (P-330, P-331, P-347)<br>**Passes when:** The three segments are kept, and a twin with no ID is refused. The file changes nothing. The inventory loaded has each segment with its ID and side, and each interface as it was typed |
| **S72**<br>**Scenario:** The examples are written as a bundle, whole and for the monitor, as View-only and by `hirdir export --format netops`; a site loses its code, and a circuit is moved off a registered switch (P-346, P-352)<br>**Passes when:** Each bundle passes the contract's own checker in its strict mode. The whole one counts as many devices as the summary counts managed nodes, with those registered beside, and without an item that was replaced and has not been moved since, which the summary still counts; it holds no contact, contract or cost, and circuits name their primary carrier alone. The site is named on the error output and its devices have no site; the circuit is `not_shared` for the monitor |
| **S73**<br>**Scenario:** An inventory of 0.9.19 with a monitor that has registrations, a cloud service with none, and a saved file of circuits is upgraded, and the file is loaded (P-340, P-341, P-349)<br>**Passes when:** The monitor is `registered` and the cloud service `general`, which identifies the hardware; each has its short name. The file is refused naming `carrier_circuit_number`, and loads with its column renamed |
| **S74**<br>**Scenario:** An Admin deletes a switch that the monitor reports, and it is entered anew under the same identifier; the monitor's next complete file, in the mode `update`, still gives the old HID; then the HID in the file is corrected. The same for a stack in a file of device groups (P-357, P-358)<br>**Passes when:** The row is `unmatched`, and its note names the new record and its HID, in the rows and in `unmatched_first`, in the preview and after the apply. The new record is neither changed nor marked `not_reported`. With the new HID the row finds it. A row has no note where nobody has the identifier, where only a registration that is `removed` has it, or where a record has it in another system; a record of the other kind is named as one of its own is, and a retired one is named as retired |
| **S75**<br>**Scenario:** Two complete files of one system, the second by the command line: the first marks an item, the second a draft, an item in Archived and a minor item; another system marks an item of its own. The same for stacks. The system's name has a space and an apostrophe (P-359)<br>**Passes when:** The list filtered by the system and the status `not_reported` holds what both files marked, and nothing that the other system does not report. The command prints that list as a command, which gives the same records when it is run as it is printed. A record leaves the list once it is reported again, and an import that marks nothing prints no list |
| **S76**<br>**Scenario:** A circuit's cost side is disconnected next month, and its other side later still; it is retired by the API and by `hirdir circuits retire`. A circuit disconnected today, one with no disconnection, one whose other side alone disconnects later, and a draft are retired. A file of every table that holds a retired circuit disconnected on a day to come is loaded into an empty inventory. A retired circuit's cost-side disconnection is moved to a day to come, and another's `cost_side` to a side disconnected later (P-380)<br>**Passes when:** The first is refused at `record_status`, and the refusal names its day; the four others are retired; the file's row is taken, retired, with a note that asks for the date to be corrected; both changes are refused |
| **S77**<br>**Scenario:** An item has the name `Core A` and the host name `site2-core-a`, and another has a serial number alone. Each is on a reference file, is replaced, and is a member of a stack whose tool saw other members. A circuit is read by two people: the first retires it, and the second then changes it, and retires it, by the version read before. A file of every table holds `!clear` in the column that says what a record belongs to, and in a member's `role`<br>**Passes when:** Every answer names the first `Core A` and the second by its serial number, and none gives a blank name. The second person's change and retirement are each a `409` that says the record has changed, and nothing is changed. The file's rows are refused at those columns, in a preview as in an apply |
| **S78**<br>**Scenario:** A switch in Prod and a member of a stack are set to be watched by ping only; another switch is in maintenance and set so too. The monitor takes its bundle. It then sends, in the mode `update`, `complete`, a file of items and one of device groups with `own_admin_state`, one row with the word `paused`; then the same files again without the first switch<br>**Passes when:** The bundle says contract 1.1.0 or later, and `ping` for the first switch and for the stack where its other members are not expected online, and `maintenance` for the other. The states are shown beside what was seen, by the API, the list and the command line, named with the monitor, and neither the intent nor the health of any device changes. The row with `paused` is refused alone. The first switch, no longer reported, has no state of the monitor, and its audit trail says what it was |
| **S79**<br>**Scenario:** A vendor has an enterprise number and two aliases, and another vendor has neither. A model of the first has two other spellings of its PID and an SNMP identifier. Another model is not yet reviewed. A retired model is still named by a switch that the monitor has, and another retired model by nothing. A draft model is named by a second switch that the monitor has, and another draft model by nothing. The bundle is written whole and for the monitor (P-391)<br>**Passes when:** Each bundle passes the contract's own checker in its strict mode, and says contract 1.2.0 or later. Both hold the same `vendors` and `catalog_entries`: every vendor, every active model, the one not yet reviewed among them, and the retired model and the draft model that the switches name. The retired model and the draft model that nothing names are not in them. Each record holds the fields of P-391 alone, with `[]` for an empty list and `null` for a number that is not there, and no cost, date or note |
| **S80**<br>**Scenario:** A model is given the platform `cisco_ios`, and a second model none. A switch of the first model is registered with the monitor, and so is a switch of the second, which is given its own platform `cisco_nxos`. A file of models and a file of items are written and loaded back. The bundle is written whole and for the monitor (P-393)<br>**Passes when:** The first switch's page shows `cisco_ios` from its model, and the second `cisco_nxos` as its own. Each file has the column `platform`, the file of items `platform_source` too, and loads back with no change. Each bundle passes the contract's own checker in its strict mode, and says contract 1.4.0. Its catalog entries give `platform`, `null` for the second model, and the switches give `cisco_ios` and `cisco_nxos`. A platform that is not on the list is refused at the field |
| **S81**<br>**Scenario:** A list of choices is put in another order in one request, and so are the technical contacts of a site, two of which share a priority. The same order is sent again. Someone else changes one row, adds one and removes one, each before an order read earlier is sent. The numbers that were there are sent back (P-400)<br>**Passes when:** Each order is stored whole and reads back so. Only the rows whose number changed have a new version and an event. The two that share a priority still share one while a third moves past them, and no longer once one of them moves. The same order changes nothing. Each order read earlier is a `409` that changes no row. The numbers sent back are those that were there, the shared one among them |

## Definition of done

For a task:

- the behaviour is in the documentation and the contract, and matches them;
- it has tests at the level where it can fail, and they pass;
- `make check` is clean, with no ignored rule added to make it so;
- every write path it adds is audited and role-checked on the server;
- no example or fixture holds anything real.

For a release, add: its scenarios pass, `make package-test` passes including the
upgrade, and its notes are written from `make facts`.
