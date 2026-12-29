# Architecture

How `hirdir` is built, packaged and run. The records are in
[data-model.md](data-model.md) and the interfaces in [interfaces.md](interfaces.md).

## Shape

```text
browser ──HTTPS──┐
hirdir CLI ──────┤   nginx (Ubuntu's)            hirdir.service
integrations ────┘   terminates TLS,      ──▶    one Python process       ──▶  SQLite file and
                     strips the prefix           FastAPI: API + web UI         reference files
                                                                               /var/lib/hirdir
                                                 hirdir-worker.service    ──▶  the same
                                                 one Python process
                                                 the background work,
                                                 no network
```

Two processes of the one package work one database, from 0.9.10 (P-263, P-267). **The
server**, `hirdir admin serve`, serves both the API and the built web UI, and answers
people. **The process of the background work**, `hirdir admin work`, does what no
person waits for: it previews the imports and bulk edits of more than a hundred rows
(P-325), applies those that were asked for, and records the capacity balance of the
week by the clock. It answers nothing on the network, so it has a processor of its own
and the answers to people are not slowed by it. The two share the database and the
state directory and nothing else: no signal passes between them, and the jobs that
wait to be previewed or applied are rows of the database, which the second process
looks for every second. See "Applying in the background" and "What is done by the
clock" below. nginx does TLS and nothing else of ours. There is
no queue and no cache in the MVP.

`hirdir admin serve --work` is one process that does both, as the server did before
0.9.10: `make dev` runs it, and the Python tests of the routes run the application so,
inside the test's own process.

## Components

| Part | Choice | Notes |
|---|---|---|
| Operating system | Ubuntu 26.04 LTS, amd64 | |
| Python | 3.15.3, shipped inside the package | moves to each new production release; 3.16 when it is released |
| Python tooling | uv, ruff, ty | uv for the lock, the environment and the bundled interpreter |
| Server | FastAPI on Uvicorn, Pydantic models | one process, `hirdir admin serve` |
| Background work | the same package, with no web server in it | a second process, `hirdir admin work`: the applies of imports and bulk edits, and the record made by the clock |
| Database access | SQLAlchemy 2 with Alembic migrations | |
| Database | SQLite in WAL mode | PostgreSQL as an option LATER |
| CLI | Typer, with httpx2 to call the API | same package as the server; httpx2 is the continuation of httpx under Pydantic |
| Web UI | TypeScript, React, built with Vite | npm; Node is needed to build, never to run |
| Grid | AG Grid Community | infinite row model: the server sorts, filters and pages |
| Themes | texas2step-themes, a pinned copy in `web/public/themes/` | the colours, the shared style of controls and the theme menu; plain CSS and one script, with no library (P-395) |
| Reverse proxy | nginx from Ubuntu | not shipped by `hirdir` |

Every component is taken at its latest production release when a release of `hirdir` is
cut. See [release-process.md](release-process.md).

## Repository layout

```text
src/hirdir/
  __init__.py        the version, and nothing else
  app.py             application factory, middleware, static UI
  schedule.py        what is done by the clock, and which of the two processes does it
  config.py          /etc/hirdir/config.toml and its defaults
  db/                engine, models, dialect helpers, migrations/
  domain/            the rules: inheritance, lifecycle, matching, counting, geography
  api/               routers under /api/v1, one module per record type
  auth/              providers (local now; RADIUS and SAML later), tokens, roles
  io/                filter grammar, CSV and JSON import and export, the bundle for other tools, the store of
                     reference files, the examples, and the background work of the second process
  cli/               the hirdir command: client commands and `hirdir admin`
  static/            the built web UI (generated, not committed)
web/                 TypeScript source of the web UI; public/themes/, a copy of the shared themes (P-395)
tests/               unit/, api/, acceptance/, e2e/
packaging/           build-deb.sh, control files, systemd units, nginx files, hirdir-setup, container/,
                     package-test.sh and package-test.d/, the sections of the package test and what one
                     migration or release alone has in it
scripts/             build_docs.py, docs.css, release_facts.py, release_body.py, seed_examples.py, seed_fixture.py,
                     time_filters.py
contract/            the OpenAPI document and the schema of a filter, written from the code, and netops/, a copy of the
                     format the projects share, with its checker (P-346)
docs/                these pages, and releases/
images/              pictures used by README.md and docs/
examples/            fictional CSV and JSON for every record type
```

Routers hold no rules. A router parses the request, calls one function in `domain/` or
`io/`, and shapes the answer. That is what keeps the web UI, the API, the CLI and file
imports on one set of rules.

## URL prefix

`hirdir` can be served at the root of a host name or under any prefix, such as
`/hirdir/` or `/inventory/`. The prefix is written in one place, the nginx snippet:

```nginx
location ^~ /hirdir/ {
    proxy_pass http://hirdir/;                      # the trailing slash strips /hirdir
    client_max_body_size 100m;                      # a reference file is of up to 100 MB
    proxy_set_header X-Forwarded-Prefix /hirdir;
    proxy_set_header X-Forwarded-For   $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Host              $host;
}
```

nginx strips the prefix, so the application always sees `/`. The header tells the
application what was stripped. The application trusts it only from the proxy addresses
named in its configuration (the loopback address by default), sets the ASGI `root_path`
from it, and writes `<base href="/hirdir/">` into the page it serves. The web UI takes
its base from `document.baseURI` and uses relative URLs for everything, so deep links
work and nothing is rebuilt to change the prefix.

The page it serves carries the product name in the same way, so that the sign-in page
shows it before anybody has signed in (P-168): the server writes `product_name` into
the page's `<title>` and its `<noscript>` line, and into `<meta name="hirdir-site" content="...">`, a JSON object
written as an attribute and escaped as one, which the web UI reads when it starts. The
object holds `help` as well, whom to ask, but only where `help_on_sign_in` is true and
one of the four is set (P-169); otherwise the page that anyone may fetch holds nothing of it, and a person reads
it from `GET /about` once signed in. No route is open without signing in beyond the
health check and the page itself (D-08). The page is the same by whatever path it is
asked for, `/index.html` among them, and where the database cannot be read it is served
all the same, named hirdir, so that signing in can say what is wrong.

This is the way `texas2step` does it. The alternative used by `sunstone` and `segl`,
where the application never learns the prefix, is simpler but cannot produce correct
absolute links in the API documentation, in exports that carry URLs, or in a routed
single-page UI. See P-05 in [decisions.md](decisions.md).

## Access

### Signing in

1. The page posts a username and access code to `/api/v1/auth/sign-in`.
2. The server checks the code against an Argon2id hash and returns a session token and
   its expiry.
3. The page keeps the token in `localStorage` under `hirdir.session` and sends it as
   `Authorization: Bearer <token>` on every request.
4. Any `401` clears the stored token and shows the sign-in page.

No response ever sets a cookie, and a test asserts it for every route.

### The session token

A compact signed token (JWS, HMAC-SHA-256) carrying the user's HID, the time it was
issued in milliseconds, its expiry and a random ID. The signing key is 32 random bytes
in `/var/lib/hirdir/secret.key`, created at install and readable only by the service.

On every request the server checks the signature and the expiry, loads the user, and
refuses the token when the user is disabled or when the token was issued before the
user's `tokens_valid_after`. Roles are read from the database on each request and are
never in the token, so a change of role or group takes effect at once.

`tokens_valid_after` is set to now when an Admin resets the access code, disables the
account, or chooses "sign out everywhere", and when a person changes their own access
code on their profile: that answer carries a new token, issued after it, so that the
session in hand goes on and every other has ended (P-295). Replacing the signing key
ends every session of every user.

### Throttling

A typed access code has a least length, 12 unless the setting `access_code_min_length`
says otherwise (P-295), and guessing is slowed on the server: after five
failures in a row for one username or from one address, each further failure doubles
the wait before another attempt is looked at, from one second up to five minutes. An
attempt made during the wait is refused with `429` and a `Retry-After` header, whether
or not its code is right. A successful sign-in clears the count. A wrong current code
on `POST /auth/me/access-code` is counted with the failures of signing in, under the
same username and address, so that a session left open is no way to try codes, and the
right one clears the count. Failures and refusals
are audit events. The counts are held in memory, so a restart of the service clears
them.

### Service tokens

A service account is a user that cannot sign in with a code. An Admin creates named
tokens for it. A token is 32 random bytes with the prefix `hsv_`, shown once, stored as
a SHA-256 hash, sent as a bearer token like a session, and can carry an expiry and be
revoked alone.

An installation always keeps one person who holds Admin and can sign in: a change that
would remove the last one is refused.

### What comes later

`auth/` defines one interface, "check this username and secret, return who it is". The
local provider implements it for the MVP. RADIUS implements the same interface. SAML
adds a redirect flow that ends by issuing the same session token. Nothing outside
`auth/` knows which provider answered.

### What a browser fetches

The built web UI is a small first file and one file for each page, the grid among them.
A built file's name changes whenever its content does, so it is served with
`Cache-Control: public, max-age=31536000, immutable` and a browser asks for it once for
each release. The page itself and every answer of the API are `no-store`. The files of
the themes, under `themes/`, keep their names when their content changes. They are sent
with `Cache-Control: no-cache`: a browser keeps them, and asks each time whether they are
still the same, which a `304` answers. So an upgrade never mixes old files and new
(P-395). Any answer
larger than a kilobyte is compressed with gzip when the browser accepts it, by the
application itself, at level 6, so no nginx setting is needed for it. A page of a list shrinks to
about a tenth. A compressed answer offers no range of its bytes, and its `ETag` is weak: a
browser that resumes a cut download asks for a range of the bytes it holds, and a range of
the file as it is on disk never continues its compressed form (P-369). An answer that is not
compressed keeps its ranges.

### The theme of the page

The head of the page loads three stylesheets and one script from `themes/`, before
hirdir's own stylesheet (P-395). The script, `theme.js`, is no module and does not wait, so
it runs before anything is painted. It reads `hirdir.theme` from the browser's local
storage and writes the theme's name on `<html>`, as `data-theme`. With none chosen it
writes nothing, and the stylesheets follow the device's light or dark. The script also
makes the menu, the element `<theme-menu>`, and sends `themechange` on the window when the
look changes. Nothing of it reaches the server: no cookie, no request, no setting.

hirdir's own stylesheet, `web/src/styles.css`, names the variables of the themes and
writes no colour. So a new theme, or another colour in one, changes no code here. To take
one, copy the folder `dist/shared/` of texas2step-themes again with that project's
`copy.py`, whole, and never edit the copy. `web/themes.test.ts`, which `make check` runs,
holds the copy to its `SHA256SUMS`, and measures the contrast of what `styles.css` draws in
every theme. The copy is left out of the linter and of the count of lines.

### Browser hardening

The token is readable by any script on the page, so no script from anywhere else is
allowed to run: `Content-Security-Policy: default-src 'self'; img-src 'self' blob:;
frame-ancestors 'none'`, with the narrowest style allowance the grid needs. All
front-end code and fonts ship in the package. Requests are same-origin and CORS is off.
Text from the inventory is rendered as text, never as HTML.

**Reference files** never run as part of the page (P-159). No cookie is ever set, so a
plain link cannot carry the session to a download: the page fetches the content with
its token, as it fetches everything, and makes of it a `blob:` address of its own. A
JPEG, PNG, GIF or WebP picture is shown from that address in an `<img>`, which runs no
script whatever the picture holds, and is all that `img-src 'self' blob:` allows; every
other file is handed to the browser as a download with its name, typed
`application/octet-stream`, and is never shown in a frame, a tab or an object of the
page. The answer of the content route itself carries `Content-Disposition:
attachment`, `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox;
default-src 'none'`, so that a browser sent to it by other means downloads it too and
runs nothing of it. A web page, an SVG drawing, a script or a program is refused at
upload, by its extension and by its first bytes.

## Database

- SQLite with `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000`, set on every
  connection and checked by the readiness probe.
- One writer at a time. Imports and bulk edits are previewed first, then written in
  batches, each a short transaction of its own.
- **Previews.** A preview of an import or a bulk edit is made by doing the work for
  real, through the same functions as any other change, inside a transaction that is
  then undone. What it reports is therefore what an apply will do, and no rule is
  written twice. Apply does the same work again, compares each row with what was
  previewed, and keeps each row that agrees.

  SQLite has one writer at a time, and a transaction that writes holds every other
  writer up until it ends, also when it ends by being undone. A preview of more than a
  hundred rows is therefore worked on a copy of the database, made with SQLite's
  online backup in the service's private temporary directory and thrown away
  afterwards, so that nobody waits for a preview. Since 0.9.19 such a preview is worked
  in the background as well (P-325), since a preview of 10,000 rows took minutes and
  nginx gives up on a request after one: the request reads and checks the file, or the
  change of a bulk edit, stores it as a job that is `previewing`, with its rows, and
  answers `202`; the worker of the second process works it on the copy, as the next
  point says, and stores what each row would do at the end. A smaller preview is
  worked in place, in the request, and takes the one writer's place before it reads
  anything: SQLite refuses at once, with no waiting, a transaction that has read and
  then wants to write after another has written in between, and a preview that took
  its turn first waits for it like any other change. An apply cannot be spared the same
  way, since what it does is kept, so it is worked a batch at a time beside the
  requests, as the next point says. A change that waits longer than `busy_timeout` for
  another is answered `503` with `Retry-After`, and nothing of it was done. Reading is
  never held up.
- **Read as of one moment.** Python opens no transaction of SQLite's for a statement
  that only reads, so each statement of a request sees the records as they are when it
  runs. That is right for a page, and the zip of every table says so of its files. It is
  not for a bundle (P-352), in which every reference has to resolve: a place retired
  while it is written would leave a device at a place that is not there.
  `dialect.read_as_one` begins the transaction first, on a session that has read nothing,
  and every statement of that session then reads the database as it was at the first of
  them. On PostgreSQL it asks for repeatable reads. Nobody who writes waits for it. While
  a slow reader is served, SQLite cannot shorten its write-ahead log past that moment. So
  at most four bundles are written at once (`bundle.AT_ONCE`), and one more is answered
  `503`.
- **A file that is written as it is sent** holds a connection of its own until the last
  piece has gone. `Written` in `api/files.py` sends every such file, an export, the zip of
  every table and a bundle, and closes what writes it as the answer ends, also where the
  reader went away half-way. Left to itself, Python gave the connection back only when it
  came to collect what was left of the answer.
- **Applying in the background.** `POST /imports/{hid}/apply`, and the apply of a bulk
  edit, store the job as `queued` and answer `202` at once. The server applies
  nothing. A worker in the second process, `hirdir admin work`, a thread with its own
  database session (`io/background.py`), works one job at a time: the one applying,
  then the previews of more than a hundred rows that wait and the queued applies, in
  the order they were asked for, a preview by when its file was sent and an apply by
  when it was asked for (P-325). It takes an apply up by making it `applying`, in a
  transaction of its own, before the first batch: the process that
  takes a piece of work is the one that owns it (P-263), and `applying` is said of a
  job only by the process that applies it.
  It finds its work by looking in the database every second, one read of an index, so
  an apply begins within a second of being asked for; nothing is sent from the one
  process to the other, since a signal that went astray would leave a job waiting
  (P-267). It opens the database as the server does (`db/engine.py`), so it is one
  writer among the others, with the same `busy_timeout`. Where one process does both,
  `hirdir admin serve --work` and the tests of the routes, the worker is a thread of
  that process, which the route wakes once the request is stored, and which also looks
  for work by itself every five seconds. It works out the
  order of the rows once for the whole job, then works them 50 to a batch
  (`io/imports.py`), each batch a transaction that takes the one writer's place before
  it looks, as a small preview does, and stores with its rows what it did with each
  one and how far the job has got. Between two batches it takes the writer's place
  again at once, unless a change by somebody else is under way (P-143, P-324). Every
  connection that writes to a database in a file holds a shared lock on `writing.lock`
  beside it, from its first change until its transaction ends, each connection a lock
  of its own (`db/engine.py`): a request, a job of the clock and a command of `hirdir
  admin` alike, in whichever process, and nothing is written for it. Between two
  batches the worker asks for that lock alone, without waiting. Granted, nobody is
  changing anything, and the next batch begins; refused, a change is under way, which
  may be waiting for the place, and the worker looks again every 5 ms until it is
  done, a second at the most, and then goes on. So a change that waited for a batch, a
  sign-in among them, gets the place as the batch ends, and waits a batch, a fraction
  of a second, at most, while an apply that nobody writes beside never stops between
  its batches. Where the file cannot be opened, the worker leaves the place free for
  0.12 seconds instead, as before 0.9.19: SQLite tells a change that waits for the
  place to try again every tenth of a second at the longest. A batch that waits
  longer than `busy_timeout` itself is tried again from its start. The rows of one
  group, which are checked together, are kept in one batch whatever its size, and a
  group of thousands of members therefore holds others up for as long as it takes.
  The batches are under the request ID of the apply, and as the person who asked for
  it, whose role is looked at again as the worker takes it up. An error nobody foresaw
  undoes the batch it happened in and stops the job, and is logged with its
  traceback. When the process that applies stops, on `SIGTERM` or `SIGINT`, the worker
  stops after the batch it is in, at most a minute later, and the job is `stopped`;
  when it starts, before the worker does anything, a job still `applying` is marked
  `stopped`, since only a stop that cut it short leaves one so. A job that was asked
  for while no process was there to apply it is another thing, and its row says so:
  the server takes the request and stores it whether the second process runs or not,
  the job waits as `queued`, with nothing of it applied, and is applied when that
  process starts. A stopped job is resumed by asking for it to be applied again, which
  stores it `queued` once more, from the first row that was not applied. There is one
  worker for one
  database: two on one database would each take the jobs, and each would take for
  stopped what the other is applying. The process that applies holds a lock on
  `worker.lock` in the state directory for as long as it runs, as the server holds one
  on `server.lock`, and a second one stops with `another process of the background
  work is running on /var/lib/hirdir: stop it first`; `hirdir admin serve --work`
  holds both locks. The lock is asked for and nothing is written for it. The server
  learns whether the process runs by asking for the same lock, shared, and being
  refused (`worker_state` in `io/background.py`), which is `worker` of `GET
  /about/load`: `running`, `not_running`, or `in_process` where one process does both.
  Such a question holds the file for an instant, so a process that starts asks for
  its lock for two seconds before it takes another to be running.
- **Previewing in the background.** A preview that the worker takes up (P-325) is
  worked as the person who sent it, under the request ID of the preview, whose role
  is looked at again first: one that is lost ends it `failed`. It makes the copy of the
  database and works every row on the copy through the same functions as a preview in
  the request, those of `preview_rows` in `io/imports.py`. A bulk edit holds the tags
  it adds and takes off as it was asked, and they are put to each item's tags as the
  copy has them before its rows are worked, so that a tag put on or taken off while it
  waited is not undone by it (after the review of 0.9.19). Every 50 rows it writes how
  far it has got, `rows_previewed`, the rows that could not be read, which are rejected
  unworked, counted from the first, to the live database in a transaction of a moment
  of its own, never in the copy; one that another change holds up past `busy_timeout`
  is passed over, and said at the next 50. At the end it throws the copy away and
  stores the rows, the counts and `previewed` in one transaction, with its event,
  tried again a tenth of a second later where it is held up so, and nothing of a
  preview is kept before then. So a stop of the process,
  which the worker looks for at those writes, leaves the job `previewing`, its
  `rows_previewed` set back to 0, and it is worked again from its first row when the
  process starts; a job found `previewing` as the process starts is so too, whatever
  stopped it. An error nobody foresaw throws the copy away, makes the job `failed`
  with the reason and the request ID in `failure`, and is logged with its traceback;
  the rows that it held for the work are removed with it, and the file is sent again.
- **What a row of a file costs** (P-324). A preview and an apply work every row
  through the functions of any other change, and then say what the row changed, from
  its record as a file holds it, read before the row and after it. A preview on a copy
  is one transaction, each row a savepoint within it, as a preview in place is: the
  copy takes the writer's place before its first row, so that storing a row's
  savepoint is no transaction stored on the disk. The records of a file of items are
  read back 50 rows at a time, after the last of them, and not each after its own
  row: what a row changed is what its record reads as right after its own write, so
  before a row is written, the rows of the batch whose records it may change the read
  of are read back first. Of other items, the read of an item shows the texts the item
  it is in, its host and the item it was seen on are written as, which another item
  that comes to answer to the same text changes; what it has from the items and the
  groups its walk goes up through, and whether its host has left the team's hands;
  how many items run on it; and, for a context with no host, the item that has its
  serial number. A row that changes one of those items, names this one as its host, or
  makes or renames an item that answers to one of those texts has the rows before it
  read first (`Items.shown` and `Items.reach` in `io/entities.py`). In an apply, a row
  that would no longer do what was previewed shows only once its batch is read; the
  batch is then undone and worked again a row at a time, each read after its own
  write, so that the row is left out as stale before the rows after it are worked, as
  it always was. Every other entity reads each row back after its own write. What an
  item is read as, to be compared, is the columns a row sets, read as they are stored,
  which are all a row's changes are made of: what is worked out in force or beside
  them, the sources, the coverage, the health, the review and the count of what runs
  on it, is left out of that read, and is the export's alone. A device group is read so
  too since 0.9.20, without its members, its health and its review. What a
  file of items cannot change is looked up once for it and not for each row
  (`domain/held.py`): the places and their paths, the operators the places give and
  those retired, the settings, the time zone and the weights in force, the lifecycle
  rules and the kinds of the models. It is held while the rows are worked, a preview
  letting go of it with the records every 500 rows, and an apply holding it for one
  batch alone, since another request may change any of it between two batches; it is
  no record, and nothing inherited is copied down. Before each batch of 50, the
  models, the owners and the locations its rows name are read together, as each row
  would find them: no row of items makes or renames any of them but a model made for
  a reference, which is looked for again. So are the items that have the serial
  numbers its rows give: an item a row finds by its model and serial number is the one
  read so, unless a row before it in the batch gave that number or took it from an
  item, and then it is looked for as it stands. So are the items that its rows name by a
  name or a host name, since 0.9.20, once a row asks: no index finds an item by its
  name, so a look reads every item, and one look serves the batch. An item that a row
  before it in the batch renamed is looked for as it stands. Which models have which
  other spellings of a PID is read once too (P-337), for a batch, for every 500 rows of a
  preview and for a page. Since 0.9.23 a file of models holds the same (P-361), but for
  the kinds of the models, which its rows write. They write the spellings and the SNMP
  identifiers of the models too, and those are held all the same. Each one that a row
  gives a model or takes off one is noted before the row is written. From then on it is
  looked for among the models as they stand, which is right also where the row is undone.
  A value a row leaves blank is not
  looked up; the items that have the serial numbers of a file are read together when
  the order of its rows is worked out, which writes nothing; and a transaction that
  took the writer's place outside a savepoint holds it until it ends, and is not given
  it again for each row (`dialect.hold_other_writers`). A new item and its audit
  event are stored by one flush of the session, and not by one each (`records.created`
  with `together`): the item is given beforehand what its own flush gave it, its HID,
  given or made, its moments and the default of each field not given, so that the
  event says what the item is stored with, and the item's moments come before the
  event's, as they did.
- Schema changes are Alembic migrations, applied by `hirdir admin migrate`.
- Everything that differs between SQLite and PostgreSQL lives in `db/dialect.py`:
  case-insensitive comparison, regular expression matching, the order of addresses,
  the values of a list that is kept as JSON, today's date in the application's time
  zone, and upsert. The test suite runs against
  SQLite; a PostgreSQL run is added with that option, and until then the PostgreSQL
  form of each is written and not run.
- **Regular expressions.** SQLite gets a matching function from the application. It
  uses a linear-time engine (RE2) when a production release of its Python binding
  exists for the Python in use, and otherwise the `regex` package with a per-match
  time limit. Patterns are at most 200 characters. A pattern that cannot be compiled or
  runs out of time is a `422`, never a stalled database.

  For Python 3.15 it is the `regex` package: `google-re2`, the binding from the RE2
  project, has no release for it yet. One match may take 50 ms, and all the matches of
  one request together one second. Compiling is bounded too: the counted repeats of a
  pattern, `{n}` and `{n,m}`, multiplied together, may come to at most 100, because a
  pattern such as `(?:a{3000}){3000}` costs gigabytes before any match is tried.
- **Text without regard to case.** Text is compared as Unicode folds its case, so that
  `STRASSE` finds `Straße`. The application folds the keys it keeps so, with Python's
  `casefold()`. SQLite's own `lower()` knows the letters A to Z only, so the application
  gives SQLite the same `casefold()`, and every comparison and sort of text goes through
  it. PostgreSQL uses its `lower()`, which leaves a `ß` and a `ς` as they are: a
  comparison with a kept key would miss on such a letter. PostgreSQL 18 has a
  `casefold()` of its own, to be used with a collation that the statement names, when
  hirdir is run on PostgreSQL.
- **Sorting.** A sort is a statement's ORDER BY and nothing else. What a column of
  several values, a count or a derived value is sorted by is a subquery of its own,
  written beside the field in `io/fields.py`, and it is in the statement only when
  that sort is asked for: a list that is not sorted by its tags reads no tag. The
  tables that are paged and are no list are in `io/tables.py`, and each keeps its own
  order after what is asked for. An address is sorted as its number: SQLite gets a
  function from the application for that, and PostgreSQL casts to `inet`.
- **Today.** What a contract covers today, and which capacity line is in date, is a
  comparison with the application's day: the day in the `time_zone` setting, not the
  day of the host or of UTC. A statement that filters or sorts by it works the day out
  itself, once, from that setting, so a list needs nothing handed to it and two
  requests in one minute agree. SQLite gets a function from the application for that,
  and PostgreSQL uses `now()` in the zone.
- **Writes.** A request's changes are committed when its route returns and before any
  of the answer is sent, and the worker's at the end of each batch. Every update of a
  row names the `row_version` it was read at. One thing is written by a request that
  only reads: when a service token was last used, once a minute for each token. It is
  stored at once, in a transaction of its own as the request is recognised, and is not
  kept where the writer's place cannot be had in time (P-277): stored with the
  request, it held the writer's place for as long as the request took.
- **Many requests at once** (P-368). The server answers in as many threads as its pool
  keeps connections to the database, 40, and the pool opens 10 more beside them. `POOL`
  in `db/engine.py` holds both numbers, and the server sets its threads from it as it
  starts. A request of the API waits in `Gateway` for its turn at the database, on the
  event loop, as it comes. 40 have a turn at once, one for each connection the pool
  keeps, and the rest wait in the order they came, holding no thread and no connection.
  A request keeps its turn until its answer is sent, and holds one connection at a time.
  An export, a bundle and what a bundle leaves out read through a session of their own,
  so each gives the connection of its route back first (P-373). The 10 more connections
  are for the page and the background work. The page and its files take no turn, and
  what the ceiling refuses is refused before the turn. `/health/live` takes none either:
  it reads no database and runs on the event loop, so it needs no thread, and a busy
  server answers it at once. A monitor that asks it with a short timeout then does not
  take a busy server for one that is down. `/health/ready` reads the database, so it
  waits for its turn. A request whose client went away while it waited gives its turn
  back as the turn comes, and nothing of it runs (P-372). `Gateway` looks, without
  waiting, whether the client is still there. Until 0.9.25 the request ran all the same:
  a burst of 1,000 on the examples whose clients gave up after 2 s kept the server at
  work for 70 s on answers that nobody read. Until 0.9.24 nothing held back how many
  went in: each request took a connection as its sign-in was checked, and kept it while
  it waited for a thread to run its route and then to check its answer. With 100 or
  more at once, every connection was held by a request that waited for a thread, and
  every thread by a request that waited for a connection, until the pool gave up after
  30 s and the request was answered 500. A client that sends its body or reads its
  answer slowly keeps its turn as long. So `hirdir` runs behind nginx only (P-372).
  nginx reads a body whole before it passes it on, ends a request whose body stops
  coming, and takes an answer as fast as the server gives it. Without nginx, 40 clients
  that each send half a body would hold every turn, and every other request would wait.
  The server sets no deadline of its own for a body.
- **What is done by the clock.** A few things are done at set times, and not by a
  request: the record of the capacity balance each Monday a minute after midnight, and
  each night five minutes after midnight the long reports worked out ahead and kept,
  the coverage report, the renewal worklist, the summary of the renewal alert and the
  capacity report, each for the view its page opens with. `hirdir/schedule.py` holds
  them as a list of jobs, each a name, when it is due and what it does, and says which
  process runs which. **Both are the second process's**, `hirdir admin work`, and the
  server does nothing by the clock (P-275). The record of the week is written to the
  database, which is where the server finds it, and so, from 0.9.11, are the long
  reports: a row to each in `kept_answers`, which the server reads when it is asked
  for one and has it in its memory no more; see
  [Answers that are kept](#answers-that-are-kept). Until then they were kept in the
  memory of the process that answers alone (D-184), and so the server worked them out
  itself, on the processor that answers people. They are due four minutes after the
  record, whose audit event would otherwise leave them stale on a Monday, and run
  after it at a start, by their place in the list. The second process has the
  scheduler, started with it and stopped with it; a server that does both, `hirdir
  admin serve --work`, has it too. When the process starts, the jobs that run at start
  are run first, and then a thread of its own wakes once a minute and runs, each with
  a session of its own and as one writer among the others, every job that has come due
  since it last looked, by the clock of the `time_zone` setting. What a job writes of
  the records is audited with `via` of `system`; a kept answer is no record, and
  writing one is no event. A job that fails is logged and tried again a minute later.
  A time that passed while the process was stopped is not made up for, so a job that
  must not miss one also runs at start and looks for what is missing: the second
  process records the balance when it starts in a week that has no record, and works
  out the long reports that the database does not hold good.
- **What is done after a change.** One thing is done neither by a request nor by the
  clock (P-276): by day the second process works the long reports out again once a
  change has left them stale and nothing has changed since for
  `reports_ahead_after_seconds`, 30 unless set. Its worker asks at every look, each
  second, when it has no import or bulk edit to apply: is a row of the four not good
  for the present moment, and is the newest change of the inventory or its settings
  that old? It reads the age from the audit event itself and remembers nothing between
  two looks, so a restart, a change made by another process and the turn of the day
  are all one case; an event dated after the present moment, as one is where the clock
  was set back, is old enough. The question is three reads: the settings, the end of
  the audit trail back to the newest change, and the four rows. The one thread applies and
  works ahead, so nothing is worked out while an import is applied, each batch of
  which is a change, and an apply that is asked for while the reports are being worked
  out waits for them, some seconds on a large inventory. A failure is logged and tried
  again a minute later, not at every look. With the setting at 0 only the job of the
  clock works them out.
  The tests run a job for a moment they choose, through `run_due`, and do not wait
  for a Monday.
- **Reference files.** The content of a file is kept beside the database and never in
  it, in `files/` under the state directory, `/var/lib/hirdir/files/`, in a file named
  for its SHA-256 checksum under a directory of its first two characters:
  `files/9f/9f86d081...`. The same content is kept once, whatever the number of
  references that hold it. A preview of an import works on a copy of the database and
  a backup copies it whole, neither of which should be made to copy gigabytes of
  photographs. An upload is written as it arrives into `files/.incoming/`, counted and
  checksummed on the way, so that a file of 100 MB is never held in memory, and is
  refused as soon as it is over the limit; it is then checked, moved into place and
  its record stored. Content is written before the record that names it and removed
  only after the last such record is gone, under one lock of the server process, so
  that what the database names is there; there is one server for one database, and
  the second process neither reads nor writes the store. A
  part left in `files/.incoming/` by an upload that was cut short is removed when the
  server starts, with any content that no record names and that is more than a day
  old. That sweep is the server's own, before it answers its first request, and not
  the second process's: the lock is the server's, and a sweep made by another process
  while the server takes an upload would remove the part that upload is being written
  to. `src/hirdir/io/store.py` keeps them (P-161).
- **Backup.** `hirdir admin backup` uses SQLite's online backup into
  `/var/lib/hirdir/backups/`, and a daily timer keeps the last 14. It puts into
  `backups/files/` the content the store holds that is not there yet, before it copies
  the database and again after, for what was uploaded meanwhile: a hard link where the
  two directories are on one file system, which takes no room, and a copy where they
  are not. Content the copy names that is in neither place, erased in that moment, is
  named in a warning, and the backup is made all the same. Content is never changed, so a link is as
  good as a copy, and each file is held once among all the backups however many name
  it. The rotation then removes from `backups/files/` what no backup that is kept
  names, so that a file erased in the application leaves the host when the last
  backup that held it is rotated out (P-160). A backup is named
  for when it was made, in the application's time zone with its offset from UTC:
  `hirdir-20261111T210000-0500.db`. Which are the last 14 is told from the moment in
  each name, so a change of time zone, or the hour that comes twice in the autumn, puts
  none out of order. `hirdir admin restore
  FILE` puts one back: it takes the content of the files from the `files/` beside the
  backup, or from `--files DIR`, and checks, before it changes anything, that it has
  the content of every reference the backup names, each with its checksum. The
  content that the restored database does not name is set aside in
  `files.before-restore/`, as the database is in `hirdir.db.before-restore`, and only
  what undoing that restore takes is kept there (P-165). Copying
  backups off the host, the `files/` beside them with them, is the host's job.
- **Reset.** `hirdir admin reset` is the one place where records are deleted, beside
  the erasure of a reference, which the owner asked for (P-160), and an Admin's
  deletion of an item or a device group that was a mistake (P-227); it erases every
  reference and its content after the backup it takes. It is a
  command on the server, with no route behind it, and runs only while the service is
  stopped, the server and the process of the background work both, after a backup. It
  looks for the two locks, and where the server listens, and says which of the two
  runs; `hirdir admin restore` and `hirdir admin load-examples` refuse in the same
  way. Every table is named in `domain/reset.py` as one that a
  reset clears or one that it keeps, and a test fails when a new table is in neither. Of
  those it clears, it names the bookkeeping too: what was asked of the inventory and
  what the server keeps of it, which an empty inventory may hold.
- **The examples.** `hirdir admin load-examples` (`io/examples.py`) imports each CSV file
  of the examples in the load order into an empty inventory, with the service stopped,
  so that a reset takes them again (P-166), but the lists of countries and states, which
  a reset keeps (P-321). It previews and applies each as any import
  is, applying in its own process the jobs it made, with the Inventory role that it
  gives `io/imports.py`, since no account asked for them. The wheel carries `examples/`
  inside the package, as `hirdir/examples/`, and a development checkout has them at
  its top.

### Answers that are kept

The coverage report, the renewal worklist, the summary of the renewal alert and, from
0.8.0, the capacity report are worked out once and given again while nothing could
have changed them, to every person and in every session alike (D-184, P-157). Each
answer is kept with the database it is of, the newest audit event of a change of the
inventory or its settings, the day in the application's time zone and the request
whole: filter, view, section, sort and page. Every change writes an audit event, a
setting's among them, so a newer event, or the turn of the day, leaves a kept answer
unused, and one that a change has made wrong is never given. The newest event is the
one stored last, and not the one with the greatest HID (P-277): an HID is made from
the clock of the process that makes it, and two processes, or a clock set back, do
not make them in the order in which they are stored. SQLite numbers the rows of the
audit trail as they are stored, under the one writer, and the trail is read back from
its end by that number, in `db/dialect.py`, to the first event that is of a change:
past the sign-ins, the previews and the downloads that came after it, which is quick
unless many thousands of them have. What is kept is no
record: it is worked out again from the records, so nothing inherited is copied down.

They are kept in two places (P-275). **In the memory of the process that gave it**,
every answer: at most 64, the least used dropped first, and a restart drops them all.
**In the database**, the four that are worked out ahead, each for the view its page
opens with: `kept_answers`, a row to each report, with the request, the newest event
and the day it is good for, the version of `hirdir` that worked it out, when, and the
answer as JSON. The version is there because an upgrade may change how a report is
worked out and writes no event. A process that is asked for a report looks in its
memory first; then, for one of the four, at the row, which it gives, and takes into
its memory, where the row is of the same request, event, day and version; and
otherwise works the answer out itself and keeps it in its memory alone. So a request
that only reads never writes, and never waits for the one writer. The answer is read
back from its row in the form the route gives it, or the balance is worked with, and
a row that cannot be read so is logged and treated as if it were not there.

The table is written by whoever works ahead, the second process of the service, or a
server that does both, and by nothing else but the check. `hirdir.io.kept.work_ahead`
works out those of the four that the database does not hold good; then it lets go what
it has read, takes the writer's place, reads the newest event again, and writes each
row whose answer was worked out with that very event. An answer that was worked out
while something changed is of no moment for certain, so it is thrown away, and worked
out again when the inventory has been quiet. A report that cannot be worked out is
named in the log and does not keep the others out of the table. A row is replaced,
never added to: the table holds four rows at the most, and nothing is swept. Being in the database, a kept
answer goes where its inventory goes: it is in a backup with the events it is good
for, comes back with them at a restore, and is cleared by a reset.

The coverage report counts each section with a count of its own, which the database works out from what that section needs alone: one statement that tallied every section in one pass, as D-184 first had it, was measured at three times as long on the fixture. All four are
worked out ahead by the second process: when it starts, just after midnight in the
application's time zone, at five minutes past, and by day once nothing has changed
for `reports_ahead_after_seconds` (P-276), so that neither the first person of the
day nor the first after a change is kept waiting, and the processor that answers
people is not the one that works them out. Somebody who asks before the second
process has come to it, or while it does not run, is answered by the server, which
works the report out as it does any other view; the second process may then work out
the same once more, as it cannot see into the memory of the server. Any other view is
worked out when it is first asked for, and then kept in memory. A Try of the capacity
report is worked out each time and never kept. An Admin may list what is kept, `GET
/kept-answers`, what the server has given and what the database holds that nobody has
asked for yet, each with `ahead`, whether the database holds it; and may check it,
`POST /kept-answers/check`: each kept answer is worked out anew and compared with what
was kept, in memory and in its row, and the check says which report and which request
had differed, which none should, and writes again a row that did. It writes as working
ahead does, when everything is compared, with the writer's place taken for those
writes and the check's own event, which are one transaction, and the stamp read
again, so that no save waits for a report to be worked out; and it reads the stamp
again after each answer, and stops comparing at the first for which a change has
moved it, since an answer worked out across a change is no defect of what was kept,
and says that it was overtaken (P-277). It is audited and
leaves the kept answers good, since it changes no record. `src/hirdir/io/kept.py`
keeps them, and a report is one of the four where its module says so there, with the
form of its answer.

## The server's own measures

The server measures its own load, says its health in one word, and by that word
answers at once what it refuses, where a request would have joined a queue and timed
out (P-262, P-265). What is measured, what is refused, the settings and the route that
shows it all are under
[The server's own measures](interfaces.md#the-servers-own-measures) on the interfaces
page. This is how it is built, and why so.

- **Where it is measured.** `Gateway` in `app.py` is the outermost layer of the
  application: it sees every request from its arrival to the last byte of its answer,
  whatever answered it, and tells the meter when each arrives and ends, with its
  status. The meter is kept on the application's state, where `bind` puts everything of
  one installation, so an application has one for each installation it is bound to.
- **What the time of a request is.** The time it waits for the server: from its arrival
  to the last byte of its answer, less each wait for a piece of its body. Every piece
  passes through `Gateway`, on its way to the application or, for a body too large, to
  be thrown away. So `Gateway` sees each such wait, and tells the meter when it begins
  and ends. What a slow sender takes to send is the network's time and not the server's.
  And a request whose body never comes, five sign-ins of which only the headers were
  sent, would otherwise wait for ever with the others in flight and hold the server busy
  for good: while the server waits for its body it is counted as in flight, which it is,
  and is in neither measure. The wait for a turn at the database is the server's time,
  whether the body has come or not (P-368). Until 0.9.24 the time of a request with a
  body began at the last piece of the body, which the application reads only after its
  turn: so a burst of saves, or of pages of the item list asked for with `POST`, was
  never slow in the measures, and the ceiling never refused it. nginx reads a body whole
  before it passes it on, so behind it no piece is waited for.
- **Every way out is counted.** A request leaves the meter when the last byte of its
  answer is sent, and otherwise when `Gateway` is left: by an answer cut short after it
  began, by a client that went away, by a request that was given up, by an error before
  any answer. Each of those is counted as failed, whatever status it began with, and
  nothing stays in flight that is not.
- **In memory, and nothing stored.** Ten minutes in steps of five seconds are 120 small
  records, and beside them are the times of the answers of the measure over the last
  `busy_over_seconds`, 20,000 at the most, for the percentile. Nothing is written to the
  disk or to the database. Measuring a request is a few additions under a lock that is
  held for arithmetic only, and a server that starts, starts empty. More than that, a
  history kept over days, waits until there is a use for it (P-266).
- **The rules read no clock.** `domain/load.py` holds the steps, the two measures and
  the health of the server, and is given the time and the processor time the process
  has used by whoever asks. `io/measures.py` reads them for the server,
  `time.monotonic()` and `time.process_time()`, which counts every thread of the
  process, and reads what the host says of its memory, its disk and its load. So the
  tests of the rules move the time themselves and wait for nothing.
- **Why the 95th percentile, at any count.** The owner's measure: "use p95 > 3 seconds
  as trigger", and of how few requests it may be read: "Consider this threshold to
  catch poor performance in development more so than a popular website with thousands
  of users." So it is the plain percentile, with no least count: the k-th slowest of
  the requests in the measure, where k is five in a hundred of them rounded up, and
  one at the least. Of twenty or fewer that is the slowest, so one slow page on a quiet
  server changes the colour for as long as it is in the measure, which is what the
  person who waited for it met; of twenty-one it is the second slowest, and from there
  one request in twenty may take as long as it likes. A percentile, and not an
  average, so that the colour is what the slow requests are and not what the quick
  ones make of them.
- **Why what is refused is read of the reads alone.** The colour is of everything a
  person meets, and a save that waited is part of it. But a save is never refused, and
  no read waits for one: where one long change holds the others up for seconds, the
  saves are slow and the lists are as quick as ever. Refusing the lists for that would
  shed nothing; and once they were refused they would be gone from the measure, and
  the slow saves alone would keep the server red without end. So what can be refused
  is decided by what can be refused: the same percentile, of the reads of the same
  time. The health is never better than what is refused says, so the two words never
  contradict one another.
- **Why refusing needs twenty-one reads.** The colour says what people meet; refusing
  is for load. Three slow requests in half a minute are a slow page, and refusing the
  next one would mend nothing and shed nothing. And of twenty or fewer the percentile
  is the slowest of them: at twenty, one answer of three seconds among nineteen quick
  ones would refuse every read. So how long the reads take refuses only where
  twenty-one or more of them are in the measure, `busy_fewest_requests`, where the
  percentile is never one request alone; with fewer the mark is orange or red and
  nothing is refused for it. The answer gives both words, and both readings with how
  many requests each is of, so that the page says slow where it is slow and busy only
  where reads are refused.
- **What is long by nature is in no percentile.** A report, an export or a preview
  takes seconds on a server in good health, and one of them among nineteen quick
  answers would be the measure. They are counted by how they were answered, and
  their times are in the lowest, the average and the highest of a step, but not in the
  measure of time, the percentiles or the bands. The routes that are asked for by the
  clock and answered from memory, the health routes, About, the server's own measures,
  the settings and the contract, are in none either: a page that asks About every five
  seconds would otherwise be the health it shows. Every other read, and every change
  that is stored, is: a save that takes four seconds is a slow server.
- **Why the requests in flight count.** A server from which nothing comes back answers
  nothing, and a measure of answers alone would read it as idle. The time each request
  in flight has waited so far is in the percentile with the answers, so that server is
  red for as long as it is so: one request that has waited past the ceiling is enough
  for the colour.
- **Why a request is counted from when it came.** The percentile is of the requests
  that came in the last `busy_over_seconds`, whatever each took, and not of those
  answered in it. Requests that stood for twenty seconds and then all ended would,
  counted from their answers, keep an idle server busy for half a minute more; counted
  from when they came, they are out of the measure half a minute after they came.
- **The percentiles of the ten minutes.** Percentiles need the times and not their
  sums. Each step keeps the times of the requests of the measure it answered, as they
  are, up to its first thousand, which is two hundred requests a second and more than
  one process answers: eight kilobytes a step at the most, under a megabyte for the
  ten minutes. So `p50`, `p95` and `p99` of the window, `p50_ms` and `p95_ms` of each
  step and the counts of the bands are exact, each percentile one of the times
  themselves, and the bands follow `busy_response_ms` when it is changed; of a step of
  more than a thousand they are of its first thousand. The times are copied under the
  lock and put in order once it is let go, so About never holds a request up.
- **One word, and what is refused follows from it.** The owner's rule: "report the
  colors based on observed performance ... Refuse nothing until orange at which point
  the heavy pages are refused, then at red the busy page is delivered." So there is one
  notion and not two: the health is green under a third of `busy_response_ms`, yellow
  to two thirds, orange to the whole and red past it, and a server with load to shed
  refuses nothing while its reads are green or yellow, what is long by nature while
  they are orange, and every read as well while they are red. There is no step that time alone
  brings, and nothing of before is remembered but one thing: a server that refused its
  reads refuses what is long, and is orange at the best, until `busy_over_seconds`
  have passed since it last did, so that the reports do not come back in the same
  moment as the lists. A red that refused nothing leaves nothing behind.
- **The slowest, and who met what.** The lists live with the steps and leave with
  them, in memory like the rest. A step keeps the ten slowest of its requests of the
  measure and the five slowest of what is long by nature, so the slowest of the ten
  minutes are always among what the steps keep; and for each account that asked in
  it, nine numbers: its requests, the four bands of time, its slowest, those refused,
  those that failed, and when the last came. Fifty accounts are counted each by
  itself in one step and fifty are listed; the rest are counted together. A request
  pays a look in a table by the HID of its account and a few additions; the lists are
  merged, put in order and cut when About asks, once the lock is let go. Who asked is
  what the check of the sign-in found, left on the request where `Gateway` reads it
  after the answer, as the request ID is: nothing is asked of the database for it. A
  request that is refused never reaches that check, so `Gateway` reads the session
  token's signature, which needs no database, and counts it for the account if that
  asked of late and is among the thousand remembered. Of a request the route's
  pattern is kept and never its path or its query. Which accounts are listed, and in
  what order, is `people_of` in `domain/load.py`.
- **Both words on every answer, as they are when it begins.** They are worked out
  with the measures, once a second at the most, and kept with them, and `Gateway`
  writes them into `X-Hirdir-Health` of the answer, `busy; refusing=nothing`, one of
  twelve values that are made when the server starts. So the page learns the health
  from the answers it gets, and asks nothing for it; and it has what is refused beside
  the colour, since red with nothing refused is a slow page on a quiet server and must
  not be called busy. The header is written when the answer begins and not when the
  request arrived: a page's requests arrive together, and a page that took four
  seconds would otherwise show green. It stays cheap: what is held in memory is given,
  unless the time this request has taken so far is in a higher band than the health
  held, and only then are the measures read again, with the request in them. A request
  that is refused carries what it was refused by. With no ceiling the health is read
  all the same, against the thirds of 3000, and nothing is refused for it.
- **The processor.** The measure is the processor time of the process, every thread
  of it, as a percentage of one processor. Python runs one thread of the process at a
  time, so a server that does nothing but work reads near 100. It can pass 100: SQLite
  lets go of the interpreter while it runs a query, so four threads each in a query
  read about 200, and so does hashing an access code beside other work. Nothing holds
  the measure to 100, in the meter or on About, and `busy_cpu_percent` takes up to 100
  for each processor of the host; 95 unless set is the server at the limit of what
  Python alone can do. Past it the health is orange at the least and what is long is
  refused, whatever the count of requests, since the processor at its limit is load by
  itself; the processor alone never makes it red, since a server that still answers
  its lists in good time is not one to refuse them.
  It is read over the same `busy_over_seconds`, and a server that started later than
  that used nothing before it started: the work of starting is not a sustained load.
  Nothing samples it by the clock. Whatever next asks, a request or About, brings the
  steps up to date, and the processor time used since the last look is spread evenly
  over the time since.
- **Decided on the event loop.** A request that is refused must cost next to nothing,
  or refusing would be load of its own. The meter says from memory what the server
  refuses, which it works out once a second at the most; what the route of the request
  is, is remembered from the last request of the same method and path; and the answer
  is made there, in `Gateway`, before the request waits for a thread of the pool or for
  the database, and before who sent it is looked at.
- **What is refused first.** What is long by nature and can wait, the reports, the
  exports and the previews of imports: each one refused is the most relief, and the
  lists that people work in go on until the reads are past the ceiling. A server that
  refuses its reads soon has fewer than twenty-one of them in the time the measure
  looks back: the reads come back, with what is long still refused for a while, and
  are measured, and are refused again if twenty-one of them say that they are still
  past the ceiling. That is how it learns that it has come back.
- **What is never refused, and why.** A sign-in and every change that is stored: the
  work a person did is not thrown back at them while a list can wait (P-262). The
  health routes, so that what watches the service does not take a busy server for a
  dead one. About and `GET /about/load`, which are how a person sees why. The page
  itself and its files, which cost the server a read of the disk, so that the page can
  say in words that the server is busy. And `GET /settings`, so that an Admin who set
  the ceiling too low reaches it to set it again.
- **Which route is which.** `api/busy.py` reads it from what a route declares: a `GET`
  under `/reports` is long by nature; any other `GET` reads, but for the bundle for other
  tools and what it leaves out, which are exports and are named (P-352); and whatever takes the
  audit context stores a change, as every route that writes does. A list or the export
  of one table asked for with `POST` takes no audit context, and a preview takes one
  and can wait all the same, as do the export of every table and that of the users,
  which take it only to note that the file was taken: those few are named. A test fails for a route that is none of these,
  so a new route is decided when it is written. Every request of the API asks which
  its route is, since its time is in the measure or is not, so what was found for a
  method and a path is remembered.
- **The settings.** The three settings of the ceiling are read into the meter when the
  application is bound to its database, and again when one of them is saved, once the
  change is stored. No request reads the database to learn them. Where the database
  cannot be read when the server starts, the ceiling is what it is unless set: a
  server is never without one for that. Reading the settings again and giving the
  meter what was read are one step, under a lock of their own, so that of two saves at
  the same moment the ceiling in force is that of the one that read last; it is not
  the meter's lock, which is never held across a read of the database.
- **In the tests.** The processor time of a test's process is the test's own, so an
  application inside the test process starts with no ceiling, and a test that wants
  one gives the meter one or saves a setting. The servers of the acceptance scenarios
  start with no ceiling too: `tests/acceptance/serve.py` is `hirdir admin`, started
  with what the tests of the routes start with, so `hirdir admin serve --dev` itself
  means nothing of the kind. With their ceiling, measured at 0.9.10 on the build host
  with other work beside it, none of their 54 servers answered busy, but the one that
  worked hardest, that of S13, held 78% of one processor over its busiest half minute:
  too near 95 for a slower host.

The ceiling is later what says that an installation has outgrown one process: the
trigger to put a second behind a load balancer, which waits for PostgreSQL (P-262).

## Package

`make deb` builds `hirdir_<version>_amd64.deb` in a clean Ubuntu 26.04 container with
`dpkg-deb`, and checks it with `lintian`. The container is given the source as git lists
it, the files it tracks and the new ones it does not ignore, with the built web UI and
the documentation beside them: a file that git ignores is never packed (P-342). The
documentation is built anew for each package, pictures and all, and the `html/` of the
tree is never packed (P-367).

| Path | Content |
|---|---|
| `/opt/hirdir/python/` | CPython, a standalone build installed with `uv python install` |
| `/opt/hirdir/venv/` | the locked dependencies and `hirdir` itself, with the web UI and a copy of `examples/` inside |
| `/usr/bin/hirdir` | the command |
| `/usr/sbin/hirdir-setup` | adds `hirdir` to an nginx site, brings the snippet and the settings file up to date, and checks GitHub for a newer release, fetches it and installs it |
| `/var/cache/hirdir/` | the packages `hirdir-setup --upgrade` fetched, the newest two (made when first needed, never shipped) |
| `/usr/share/hirdir/config.toml` | the settings file as this version ships it: every setting, commented out at its default |
| `/etc/hirdir/config.toml` | configuration. Written at install, given the new settings of a version at each upgrade, never shipped, and not a conffile |
| `/etc/nginx/conf.d/hirdir.conf` | the `upstream hirdir` block (a conffile) |
| `/usr/share/hirdir/nginx/snippet.conf` | the nginx snippet as this version ships it: the `location` block above, under `/hirdir`, with the upload limit |
| `/etc/nginx/snippets/hirdir.conf` | that snippet under the prefix of this host. Written at install and at each upgrade, never shipped, and not a conffile |
| `/usr/lib/systemd/system/hirdir.service` | the server: runs `hirdir admin serve` as user `hirdir`, listening on `127.0.0.1:8715` |
| `/usr/lib/systemd/system/hirdir-worker.service` | the process of the background work: runs `hirdir admin work` as user `hirdir`, under the same limits, and listens on nothing. Started, stopped and restarted with `hirdir.service` |
| `/usr/lib/systemd/system/hirdir-backup.{service,timer}` | the daily backup |
| `/usr/lib/systemd/system/hirdir-upgrade.{service,timer}` | the nightly upgrade from GitHub. Shipped, and not enabled: a site turns it on |
| `/var/lib/hirdir/` | database, signing key, the content of reference files in `files/`, backups with the files they name in `backups/files/` (created at install, never shipped) |
| `/usr/share/doc/hirdir/` | this documentation as HTML, and the release notes |
| `/usr/share/doc/hirdir/examples/` | the CSV and JSON files of `examples/`, to try an import with and to start a file from. `hirdir admin load-examples` loads the copy in `/opt/hirdir/venv/`, which a host that leaves out `/usr/share/doc` has too (P-166) |

The package carries Python and every Python dependency. It depends on `libc6`,
`adduser`, `ca-certificates` and `tzdata`, and recommends `nginx`; apt supplies those.

**On install** the maintainer script creates the user, the state directory, its backup
directory and the store of reference files, `files/`, each for the `hirdir` user alone,
creates the signing key, runs the migrations, writes the nginx snippet, enables and
starts the service, both its units, and prints two lines: how to create the first Admin (`sudo hirdir
admin create-user --role admin NAME`), and how to add the site (`sudo hirdir-setup`).

**On upgrade** it makes the store of reference files where it is missing, as at
install, stops the service, backs the database up into `/var/lib/hirdir/backups/` with
the files it names and says where, runs the migrations, writes the nginx snippet again
under the prefix it has and with the limit of the configuration file, puts the
settings that are new in this version into `/etc/hirdir/config.toml`, and starts the
service again. The signing key and the
one conffile, the nginx upstream, are left as they are, and no value of the settings
file is changed, so sessions and service tokens go on working, and `hirdir` stays under
its prefix.

**The two units of the service.** `hirdir.service` is the server and
`hirdir-worker.service` the process of the background work, and to an operator the
two are one service: `systemctl start hirdir`, `stop` and `restart` act on both. The
worker's unit is `PartOf=hirdir.service`, which hands it every stop and restart of the
server; `After=hirdir.service`, so that it starts once the server has and, since a
stop goes in the other order, is stopped before `systemctl stop hirdir` comes back,
which is what a command that needs the service stopped relies on; and
`WantedBy=hirdir.service`, so that enabling it, which the package does, is what makes
a start of the server start it. It has no place of its own in the start of the host:
a server that a site has disabled leaves it unstarted too. `systemctl stop
hirdir-worker` stops it alone, the server answering as before, and `systemctl start
hirdir-worker` or a restart of the service brings it back. It has the limits of
`hirdir.service`, line for line, which a test holds. The maintainer scripts name both
units wherever they stop the service; they start and restart the server, which brings
the worker with it. An upgrade from a release before 0.9.10, which has no such unit,
enables it and starts it with the server. Going back to such a release, the script of
the release that is leaving stops the worker before its files go, since the older
release's own scripts stop the server alone, and takes away what enabled it once the
unit is gone.

**The settings file** is not a conffile, for the reason the snippet is not: a release
that adds a setting ships a different file, and dpkg would ask every site that had
edited its own, and stop an upgrade with nobody to answer. `hirdir-setup --settings`
keeps it up to date instead. It reads the file as the site has it and the text this
version ships, and puts in each setting the file does not have, set or commented out:
at the end of its table, as the shipped text has it, commented out at its default. A
table the file lacks goes at the end. No line of the site's is changed or moved, the
file must set exactly what it set before or it is left alone, and the file as it was
is kept beside it.

**Upgrades with the setup tool.** `hirdir-setup` is in the package, written with the
standard library alone and run by the interpreter the package carries, so a host needs
one file, the `.deb`, for a first install and nothing more afterwards. `--check` asks
GitHub's API for the latest release that is not a pre-release. `--upgrade` fetches its
`hirdir_<version>_<architecture>.deb` and the `.sha256` beside it, keeps the package
only when it has that checksum, refuses one older than is installed, and has apt
install it with no question left to ask. `--proxy URL` sends the requests through a
proxy. It fetches over HTTPS from GitHub's own hosts and follows a redirect to no
other. `--upgrade PACKAGE.deb` installs a package that is already on the host; plain
`apt install` gives the same result.

An upgrade is begun by the tool that is installed and finished by the one the new
package brings. apt replaces the tool and its interpreter while the old one waits, so
the old one does one thing more when apt is done: it runs the new
`hirdir-setup --after-upgrade <the version that was installed>`. That is where a
version puts what it wants done once at an upgrade, beyond what every upgrade does in
the package's own scripts, and it reports how the upgrade went. A tool of an earlier
version therefore never needs to know what a later one requires.

**The nightly upgrade** is `hirdir-upgrade.timer`, which the package ships and does not
enable. A site that turns it on gets `hirdir-setup --upgrade --yes` each night at a
time of its own between 21:00 and 03:00 in the host's local time: `OnCalendar` at
21:00 with a random delay of up to six hours, and not `Persistent`, so a night the host
was off is not made up for in the middle of a working day. It runs as root, because it
installs a package, and goes through the proxy that `[upgrades]` in the configuration
file names. With nothing newer published it changes nothing. Installing the same version again takes
the same steps and changes nothing in the database.

**The nginx snippet** holds the `location` block shown under "URL prefix" and one line
more, `client_max_body_size 100m;`. An import sends its file as the body of a request
and `hirdir` takes a file of up to 20 MB, and a reference file of up to 100 MB, where
nginx left to itself refuses a body of more than 1 MB. nginx is given the larger of the
application's two limits and no more: `hirdir-setup --renew` writes the line from
`max_megabytes` and `max_reference_megabytes` under `[files]` in the configuration
file, so a site changes a limit in that file alone and runs it (P-162). A body over
the larger limit is refused by nginx, with a `413` and the page of nginx, and never
reaches `hirdir`. A body under it and over the limit of its route, an import of 30 MB
or a change of an item of 30 MB, is refused by `hirdir` itself with a `413` problem
document. The application reads the rest of such a body and throws it away before it
answers: an answer sent while nginx is still sending can be turned by nginx into a
`502`.

The snippet is not a conffile, because `hirdir-setup --prefix` writes the prefix into
it. dpkg asks about a conffile that was changed on the host whenever a new version
ships another: an upgrade would stop to ask an operator about a file they never
edited, and an upgrade with nobody to answer would fail there. The package ships the
text in `/usr/share/hirdir/nginx/snippet.conf` instead, and `hirdir-setup --renew`
writes `/etc/nginx/snippets/hirdir.conf` from it with the prefix that file already
has and the limit of the configuration file. The maintainer script runs it at install and at each upgrade, once the migrations
are done, so that an upgrade that stops there has changed nothing of nginx's. The
result is tested with `nginx -t`: when nginx objects, the file is put back as it was.
When it changed at an upgrade, nginx is reloaded and the upgrade says so. A snippet
that differs from every snippet the package has shipped in more than its three prefix
lines and its line of the limit was edited by hand. It is left alone, and the message
says where the shipped one is. A purge removes the snippet with the rest.

A failed migration stops the upgrade with the backup's path in the message, and leaves
the service stopped. The migrations of one upgrade run in one transaction, so a failure
undoes all of them and the database is as it was, also where a migration had changed
tables that hold a site's records, or made one anew, before it failed. The way back is
the backup all the same: the message gives the commands that install the version that
was there before and restore the backup. An older version stops in the same way at a database that a
newer one has migrated. The steps for an operator are under "Upgrade" in
[install.md](install.md#upgrade).

**`hirdir-setup`** reads `nginx -T`, lists the sites that already terminate TLS, and
adds `include snippets/hirdir.conf;` to the one chosen, after showing the change.
`--prefix /inventory` rewrites the snippet's three prefix lines. `--renew` writes the
snippet again as this version ships it, under the prefix it has, with the limit of the
configuration file. `--self-signed` creates a site with a throwaway certificate, for
test containers only.

A container image is LATER. It runs the same package contents with the database on a
volume.

## Testing

| Command | What it does |
|---|---|
| `make check` | `ruff format --check`, `ruff check`, `ty check`, `scripts/words.py --check` on the texts a person sees (`docs/words.md`), `shellcheck` on every shell script that git tracks, which `scripts/shell_scripts.py` finds by its first line, `pytest` over `tests/unit`, `tests/api` and `packaging/tests`, and the web UI's type check, lint and unit tests |
| `make test` | the Python tests of `make check`, alone |
| `make test-changed` | only the Python tests that what has changed since their last run can reach; for use while working, never in place of `make check` |
| `make acceptance` | the scenarios in [build-plan.md](build-plan.md) against a running server, with the process of the background work beside it |
| `make browser` | the browser scenarios in a container with no network, against a fresh scratch inventory, with one list of every scenario that failed; `ARGS="--last-failed"`, `ARGS="--since <commit>"`, `ARGS="--host"` or spec files, see "The browser scenarios by themselves" below |
| `make e2e` | `make package-test`, with Playwright through nginx and a prefix against the fresh install |
| `make deb` | builds the web UI and the documentation, then the package with both inside, and writes its SHA-256 and lintian's report beside it |
| `make package-test` | installs the package in containers and exercises it: upgraded from the previous release, with a migration that fails, fresh, and fresh again for the short browser check through nginx |
| `make fixture` | fills a database with 50,000 fictional items for timing |
| `make time-filters` | times the filters and sorts of the item list on that database; see "Timing at scale" below |

**What hirdir writes for other tools is held to their format.** `contract/netops/` is a
copy of netops-contract, file for file, at the commit that `tests/unit/test_contract.py`
names, and a test holds the copy to its digest. `make check` writes the bundles of the
example inventory, the whole one and one for each system that something is registered
with, and runs the contract's own checker on them in its strict mode, where an unknown
field, a reference that names nothing or a second primary address fails. So does each
test of a rule of the bundle, on what it asked for. And `tests/api/test_bundle_random.py`
makes inventories by the rules, a step at a time, from a seed, and holds each bundle to
what the checker does not know: what the summary counts is a device or was replaced by
one, what was a device is one or has ended, and the bundle is the same once the inventory
was exported, emptied and loaded again. The checker is run as a program
(`contract/netops/tools/contract.py validate --strict`): no code of hirdir's imports it.
It needs `jsonschema`, which is a tool of development alone. The copy is left out of
`ruff`, `ty`, the documentation and the count of lines, and is no part of the package. To
move to another version of the format, copy `contract/`, `tools/contract.py` and
`LICENSE.md` of netops-contract over it, set `CONTRACT_VERSION` in
`src/hirdir/io/bundle.py`, and write the new digest in the test.

### How long the tests take

The tests are run several at once, and what every test would otherwise do again for
itself is done once.

- **As many at once as the host has free.** `scripts/test_load.py` says how many: the
  cores that are not busy at that moment, and no more than the free memory allows, one
  at the least. The build host is shared, so before a run starts a busy host is waited
  for, ten minutes at the most, and the tests are then run all the same with fewer at
  once. `make check`, `make test`, `make test-changed` and `make acceptance` ask it,
  and so does `make package-test` for the three passes it runs side by side. `HIRDIR_TEST_WORKERS` sets the
  number outright and `HIRDIR_TEST_WAIT` the longest wait in seconds.
- **One migrated database, copied.** The database of a test is a copy of one that was
  migrated once for each worker. The migrations themselves are tested on databases of
  their own, in `tests/unit/test_database.py`.
- **The routes built once.** The application holds everything of one installation in
  one place, which `bind` in `src/hirdir/app.py` fills: its settings, its database, its
  key and its count of failed sign-ins. A worker builds the routes once and binds them
  to the state of each test in turn. A test whose settings differ in more than where
  its state lives gets an application of its own.
- **Access codes hashed cheaply, inside the test process only.** Argon2 at its full
  cost is slow on purpose, and nearly every test makes three users and signs one in.
  One test keeps the cost that is released and checks it. The acceptance scenarios and
  the package test start the server as a process of its own, and so always run with
  the full cost.
- **What production starts.** The tests of the routes run the application inside the
  test's own process, with the worker that applies as a thread of it, which is
  `in_process`. Every harness that starts a server as a process starts what the
  package starts: `hirdir admin serve`, and `hirdir admin work` beside it once the
  server answers, and waits for that process to say that it is at work before a
  scenario begins, so that what that process does as it starts, the record of a week
  that has none, is done before anything is asked. The acceptance scenarios
  (`tests/acceptance/conftest.py`) and `make browser` do so; the package test has the
  two units. Each stops the second process with the server.
- **A port of its own for each scenario.** The acceptance scenarios run several at once,
  and two that drew one port would use one server. So `tests/acceptance/ports.py` claims
  each port it gives with a UDP socket on the same number, until its worker ends. Two
  runs at once on one host are kept apart in the same way. The port is drawn below 32768,
  where the system gives out none by itself. A shell script claims the port of its
  server, or of its browser, by the same file, run as a process of its own that holds
  the claim until the script ends (`make browser`, the package test).
  `make time-import` binds its port and hands it to the server. None lets a port go
  before its server takes it.
- **Only what a change can reach, while working.** `make test-changed` keeps a record,
  in `.testmondata`, of the lines of Python each test runs, and runs the tests whose
  lines have changed since. It does not see a change to a file that is not Python, such
  as the contract, an example or a script of the package, and it does not cover the
  acceptance scenarios, whose server is another process. So it is for the minutes
  between changes, and `make check` and `make acceptance` are what a task is done by.
- **A change to the web UI alone is checked by the web's checks.** A change that
  touches only `web/` reaches no Python test. While working on it, what is run is
  `npm --prefix web run check` (the types, Biome and the unit tests of the web UI) and
  the browser scenarios of the spec files it touches, with `make browser ARGS="<spec
  files>"` or `make browser ARGS="--since <commit>"`, and `make browser
  ARGS="--last-failed --built"` after a fix; not `make test`, `make test-changed` or
  `make acceptance`, which would run again what nothing changed.

Measured on the four-core build host with nothing else running, at 0.4.1: the 672
Python tests of `make check` take 33 seconds, and the 22 scenarios of `make acceptance`
42 seconds. Run one at a time and with everything done again for each test, as before
0.4.1, the two together took 475 seconds. A scenario is not shortened further: nearly
all of its time is the server, from 0.9.10 the process of the background work, and
`hirdir admin` starting as real processes, which is what it is there to show.

**The browser scenarios** of `make e2e` are the spec files in `web/e2e/`, which
Playwright runs against the fresh install. The files run side by side, each in a worker
of its own, and the tests of one file run in order, because the later ones use what the
earlier ones made. One fewer file runs at once than `scripts/test_load.py` says the host
has free when they start, so beside the two upgrade passes fewer are started;
`E2E_WORKERS` sets the number outright. The one is the server's: it is one process and
works on one processor, and a browser to every processor leaves it none. Measured on
the build host of four processors with 0.9.8: with four files at once the server had
0.93 of a processor for the whole run, requests that take 5 to 9 ms alone took 125 to
215 ms, and one to three scenarios that wait five seconds for a count failed in every
run; with three at once every scenario passed, in the same quarter of an hour, since
what the run waits for is the server. All the files use one server and one inventory,
so each has of its own what another could disturb:

- **An account.** The Admin the run is given, in `E2E_USERNAME` and `E2E_ACCESS_CODE`,
  signs in through the API and never in a browser. It makes one Admin for each file
  when the file's first test starts, and the file signs in as that one. Whatever a file
  does to an account, it does to its own or to one it made. When the worker has run the
  file, the account is disabled.
- **Names.** Every record a file makes carries the name of the file and a random part,
  as in `site2-sw-access-items-3fa9c1-01`. No two files make the same name, and a file
  can be run again on the same server.
- **What it counts.** A summary, a report or a grid is filtered down to the file's own
  records before anything in it is counted. In a list that every file adds to, a file
  looks at its own rows: the past imports that its account made, the user it searched
  for.

The browser scenarios of the renewal alert run in a project of their own, "the alert
alone", after the others and with one worker: the alert is shown once a day to each
person, and a scenario that dismisses it must not meet another that expects it shown.
The browser scenarios of the weights, `weights.spec.ts`, run in a project of their own,
"the weights alone", after the alert's and with one worker: they change the six weights
of the settings and the staff lines that the capacity page of every other file reads,
note each setting as they found it, put it back, and retire the lines and places they
made. The browser scenarios of the product name and of whom to ask, `product.spec.ts`,
run in a project of their own, "the name alone", after the weights' and with one
worker: they change `product_name`, which the title of every page, the heading of the
sign-in page and the name of every download of every other file read, and the five
settings of whom to ask (P-168, P-169); they note each setting as they found it and put
it back.

The browser scenarios run with no ceiling (P-265): they drive the server as hard as the
host allows, which is what the ceiling is there to refuse. Where a worker makes the
accounts of its files, in `web/e2e/support.ts`, it first sets `busy_response_ms` and
`busy_cpu_percent` to 0, as the Admin of the environment and through the API, where
they are not 0 already; so a run leaves the installation it ran on with no ceiling. One
file tests the ceiling, `busy.spec.ts`, in a project of its own, "the ceiling alone",
after the name's and with one worker, since every request of every other file would
feel it: it sets a ceiling of time that any request is past, looks at the mark and at
About while the server is quiet, which is slow and refuses nothing, then makes load
with reads of its own until the reads are refused, and puts each setting back as it
found it, however it ends. A server that refuses its reads takes none into its measure,
so it refuses only for as long as the measure reaches back: the file sets
`busy_over_seconds` to two minutes for that part, so that all it looks at falls within
one stretch of refusing. `health-mark.spec.ts` and `about-load.spec.ts` run beside the
others: the health is of the whole server, so they compare no word of it with a word,
and the first shows what a header makes of the mark with answers it writes itself.

The browser scenarios of the input formats, `formats.spec.ts`, run in a project of
their own, "the formats alone", after the ceiling's and with one worker (P-322): they set
`phone_formats`, which every telephone number that every other file saves is written in,
and turn `title_case_names` off for a moment, which every name another file types
follows; they note both as they found them and put them back. Every other file runs
with `title_case_names` true, its default: a file that types a person's name with its
mark in it types it as the page writes it, in Title Case, so that it expects the same
name whatever the random part of its mark starts with.

No file changes what the others read, a setting, a list of choices or a lifecycle rule,
but `weights.spec.ts`, `product.spec.ts`, `busy.spec.ts` and `formats.spec.ts`, above, and one more: `stale-term.spec.ts` changes `time_zone` so that a day comes, and so runs in a
Playwright project of its own after all the others, puts the setting back, and is run
by itself with `--no-deps`. `system-kinds.spec.ts` runs in that project too: it makes
the kind `other` inactive for a moment, and a system that another file makes with no
kind is refused while it is. Nor does any file hold the one writer for long beside the
others but one: `cover-many.spec.ts` loads a thousand switches from a file and covers a
thousand at once, each a change that holds the writer for seconds, which makes a
sign-in of another file wait past `busy_timeout` and be answered Busy. It runs in a
project of its own after the files of every browser and before `stale-term.spec.ts`. So no other test is kept from running beside those of
another file. The rules a new spec file
keeps to are at the top of `web/e2e/support.ts`.

A run is as long as its longest file, so a file holds only scenarios that build on one
another. The scenarios of 0.4.0 were one file and are three for that reason,
`minor-items.spec.ts`, `stack.spec.ts` and `wireless.spec.ts`: each loads the catalog,
the owners and the items it needs, and what they do alike is in `web/e2e/structure.ts`.
The parts of the page of an item and of a circuit are closed when a person opens it (P-399,
P-402). `signIn` opens every one of them for the scenarios of other subjects, which open a form
of those pages by `web/e2e/itemSteps.ts`. It opens a form once in a stay on the page, and fails
where the form is then gone. `item-page.spec.ts`, `item-closed.spec.ts` and
`circuit-page.spec.ts` look at the pages as a person finds them.
The scenarios of places, of 0.5.0, were one file of four minutes, the longest of the
suite, and are three since 0.9.6: `geography.spec.ts` lays out the places, their
contacts and the move of a site; `geography-plans.spec.ts` makes an owner outside the
team and plans a new site; `geography-shipping.spec.ts` types a shipping address once
and rebuilds a room. Each of the two new files lays out the region and loads the people
and items that it took from the scenarios before it, and what the three do alike is in
`web/e2e/geographySteps.ts`. Measured on the build host with two at once while other
work held the host: the one file took 2.6 minutes; the three, run together, 1.5, 1.2
and 0.8 minutes, and in a run of the whole suite 2.3, 1.8 and 1.3.

**The browser scenarios by themselves.** `make browser` (`scripts/browser.sh`) runs them
on the build host, without the package, in one pass that reports every failure. It runs
them in a container that has no network but its own loopback (P-353): each container that
starts or stops on a Docker bridge changes the network of the host, and Chromium then
ends the requests it is making, so that a scenario fails by somebody else's container.
The container is made of `scripts/browser.Dockerfile`, Playwright's image of the version
in `web/package.json`. The tree is mounted in it at its own path, and is all it can write;
`uv` and the Python of `.venv` are the host's, read alone. `ARGS="--host"` runs the same
on the host with its own browsers, as where there is no Docker. Either way:

1. It makes a fresh scratch inventory in `dev-data/browser/`, git-ignored, with one
   Admin, `e2e-admin`, the Admin of the environment, as the package test does; the
   examples are not loaded, since every spec file makes what it needs. It builds the web
   UI, unless `--built` says the build is current, and serves it with
   `hirdir admin serve --dev` on a port of its own, never 8715, with `hirdir admin work`
   beside it on the same inventory, as the package runs the two. When it ends, or is
   interrupted, it stops that server by its port and the second process with it; the
   inventory is kept until the next run.
2. It waits for a quiet host and takes the number of files at once from `E2E_WORKERS`,
   or one fewer than `scripts/test_load.py` says, the server needing a processor too, and
   six at the most: one process serves them all, whatever the host has. Measured at 0.9.20
   on a host of 64 processors, with 12 files at once 16 scenarios waited longer for the
   server than they allow, and with 6 none did.
3. It runs the ordinary project, and then each project that runs alone, in the order of
   `playwright.config.ts`, each with `--no-deps`, whatever failed before. Playwright's
   own dependencies would leave a project that runs alone unrun after one failure of
   another, and hide what fails in it until the next run.
4. It ends with what each project counted, the files that took longest, and one list of
   every scenario that failed, by project, file and title, and exits non-zero if any
   did.

`make browser ARGS="--last-failed --built"` then runs only what failed, or did not run
after a failure in its file, on the same inventory and port, project by project with
Playwright's `--last-failed`: a fix is checked in seconds. A project whose run was
stopped, or that a stopped run never came to, has no record of what failed, and is run
whole. `make browser ARGS="<spec
files>"` runs only those files, and `make browser ARGS="--since <commit>"` only the spec
files that differ from that commit in the tree as it is, with the files that import a
helper module that differs, and every file when `support.ts` or the configuration does.
A project that runs alone is then run only when its file is among them. `--plan` says
which projects and files a run would take, and runs nothing.

Every project that runs alone may be run after a failure elsewhere: none of them reads
what an ordinary file leaves half done but as it would read any other file's records.
`stale-term.spec.ts` puts `time_zone` back in a `finally`, and `weights.spec.ts` and
`product.spec.ts` put their settings back in an `afterAll`, which run when a test of
theirs fails too; only a run that is killed outright leaves a setting changed, and the
next full run starts from a fresh inventory.

A release's host run is `make browser ARGS="--since v<previous version>"`, and for a
small change the spec files it reaches (P-305): the host run is for the files that
changed, where a failure is quickest to see and to rerun. Every browser scenario is run
again against the fresh install, by `make e2e`, only for a release that changes the
packaging, `hirdir-setup`, nginx, the prefix or the frame of the page, and for 1.0.0;
otherwise the package is checked through nginx by its other passes, and by the short
browser check of what only the package can get wrong, `--browser-check` below.

**The short browser check through nginx** (P-305, P-309) is one spec file,
`web/e2e/browser-check.spec.ts`, which the package test's pass `--browser-check` runs
by itself against a fresh install behind nginx under `/hirdir/`, with the browser as
`--e2e` has it. What only the package can get wrong is what the page and the browser
make of the prefix, which no request of curl sees: its four scenarios build on one
another. Signing in under the prefix: the page names the prefix as its base, and every
address it asks for, its scripts, its stylesheet, its icon and the API, is under it,
with no cookie set. A list: two items of the file's own, made through the API, in the
grid filtered down to them. A download: that list exported as CSV, asked for under the
prefix and saved under the name the server gives it, a header row and the two items by
their HIDs. A page reached by its address: an item's page opened from the grid,
reloaded, so that the address is asked of the server through nginx and every part of
the page is fetched from under the prefix and not from under `items/`, and opened
afresh by its address in a browser with no session, where the sign-in page is shown
and signing in shows the item at that address. Each scenario is a line of its own in
the pass, read from Playwright's report of the run. The file keeps the rules of
`support.ts`, so `--e2e` and `make browser` run it beside the others, at the root of a
development server too. Measured on the four-core build host at 0.9.17, with the host
busy: the pass in 69 to 121 seconds, the browser and its four scenarios in about half a
minute of it, against about fifty minutes for `--e2e`. Seen to fail: with nginx made to
add a policy that lets no script run, every request of curl passed and the first
scenario failed; with the addresses of the items' pages under the prefix answered `404`
by nginx, the first three passed and the fourth failed.

Measured against a development server on the four-core build host, the browser in
Playwright's container: one file after another, which is how they ran before 0.5.0, the
scenarios took 125 seconds with nothing else running. In six files and four at once
they took 85 seconds while other work held one of the four cores. One file at a time
they now take somewhat longer than before, because each of the three files loads for
itself what one file loaded once.

`make package-test` runs `packaging/package-test.sh`, which makes four passes: the first
three side by side when the host has cores and memory free for it and one after another
when it has not, and `--browser-check` by itself once they have ended, since a container
that starts while a browser drives a page changes the host's network under it and the
browser stops with `net::ERR_NETWORK_CHANGED`. With `--e2e`, whose browser scenarios in
the fresh pass hold the short check's, that pass is not run again by itself. A release
runs the passes one after another, each named ([release-process.md](release-process.md#steps)). Each pass starts an Ubuntu 26.04 container of its own with systemd as its init under rootful
Docker and installs with apt, as an operator does.

The package test puts no token and no access code on a command line, of the host or of
`docker exec`, where another user of the host sees it in `ps`. curl reads the token and
the body of a request from files of mode 0600 in the run's own folder. `docker exec` reads
the token from such a file too. python3 and a command in the container are given an
access code on their input. The shell itself looks for a code or a token in a file, not
grep. The one exception is `hirdir admin`, which takes a typed code only as an option:
the fixed codes of `packaging/package-test.d/migration-0017.sh` go on its `docker exec`
command line. They are written in that file, so they hide nothing.

| Pass · What it does |
|---|
| **`--upgrade`** Installs the previous release behind nginx under a prefix of its own, changes the configuration file, and through that release's API makes an Admin, a second user in a group that holds a role, a service account with a token, an inventory as below, and the audit events of all of it. It keeps a session token in hand, upgrades with apt, and checks: the backup was taken before the migration and is named; the schema is at the new revision by `hirdir admin check`, the readiness probe and `/api/v1/about`, and every table the migration creates is there, or, where it creates none, the database has the tables it had, or, where there is no migration, the schema is the same statement for statement; the audit trail holds no event of the upgrade, but for those of a migration whose file names their request ID and for the one that the service of 0.7.0 or later writes by itself when it starts in a week whose capacity balance has no record, which is allowed for by name; every account, group, grant, token and audit event is as it was, and so is the inventory, with every vendor `reviewed`; the session token, the access codes and the service token from before still work; the one conffile is untouched and dpkg asked nothing; the settings file, which the operator edited, holds every line it had, and the new settings after them when the version has any, and from 0.7.0 `hirdir admin config --current` sets in a complete file what the operator set; the nginx snippet is the new version's under the old prefix, and when it changed the upgrade said that it reloaded nginx; a file of more than a megabyte is previewed under the old prefix before anything else has touched nginx; and, where the new version has the unit of the background work, both units are enabled and running once the upgrade is done, also from a release that had no such unit; and, where the upgrade runs migration `0015`, that a copy of the upgrade's backup, migrated where no service runs, holds `kept_answers` empty and every other table row for row as the backup has it, that the second process then fills the table, and that the four long reports answer as the previous release answered them. Then it does everything the fresh pass does |
| **`--failed-upgrade`** Installs the previous release, makes the same inventory with it, and makes the new version's migration fail, in the database, so that the package under test is the one that was built. How is under "A migration that fails" below. The upgrade must fail, say what stopped it, name a backup that holds the database as it was, and leave the service stopped, the schema as it was statement for statement, every table of the inventory with the columns, indexes and rows it had, and the nginx snippet untouched. The commands of the message are then run, the previous release must serve again with every item and its history, and every group, membership, network and address, as they were, and with the cause taken out the upgrade must go through and keep them, and leave the settings file, which nobody edited, with every line it had and the new settings after them, for `hirdir-setup --settings` to find nothing to change. Last, it goes back from the good upgrade to the previous release by the steps in [install.md](install.md#going-back-to-the-release-before), where dpkg must ask nothing about the snippet, and the inventory must be as it was once more. Only a release with no migration at all has nothing that could fail: the pass then says so in a `SKIP` line, upgrades, and goes back by installing the previous package alone, as below. An upgrade that stops leaves both units stopped, and going back to a release that has no unit of the background work leaves no process, no unit and no link of it |
| **`--fresh`** Installs on a system that never had `hirdir`, as a new installation does. `hirdir-setup --self-signed --prefix /hirdir`; the health probe, the first Admin and signing in through nginx; files, as below, and the records of 0.4.0, of 0.4.1, of 0.5.0 and of 0.6.0, and two of 0.7.0; that `hirdir admin config` writes the very file the package ships; the default choices and lifecycle rules; the lists of countries and states, 55 and 633, the United States first, as the data file of migration `0019` in the package has them, a name that is not ASCII through nginx, and no address that no list holds (S64); a vendor, catalog entries, an owner and items made through the API, their effective values and sources, filtered and sorted lists with a glob and a regular expression, a pattern that is too long, a lifecycle move and the item's history; the capacity balance of the worked example; the same version installed again, which must add nothing; the lock that the service holds on its state directory, and a second server refused; the two units of the service, enabled and running, the second process as the `hirdir` user, listening on nothing, holding its own lock and refusing a second of its kind; an import applied by the second process, and, with that unit stopped, the server answering alone and saying so in `GET /about/load` where the version has that route, an apply asked for then left `queued`, with nothing of it applied, and applied when the unit starts; `hirdir admin reset` refusing while the second process alone runs; the long reports worked out ahead (P-275, P-276): the four listed as `ahead` before anybody has asked, a check that finds none differing, each worked out again after a change no sooner than `reports_ahead_after_seconds` says and within half a minute more, by the moments of the server's own events, none with the setting at 0, the server answering a report alone with `hirdir-worker` stopped, the four back when it starts, the rows as they were after a restart of the service, a reset that empties `kept_answers`, counted with both units stopped once the four were waited for, and a restore that brings its rows back with nothing worked out again; the kind of each account, an agent answerable to a person, held to that person's role, never Admin, in the audit trail for that person and handed over when that person is retired, each role of a user with where it comes from, and `hirdir admin create-user` refusing a person with no role unless `--no-role` (S61, S62); a stop, a start and a restart of `hirdir` acting on both; restart and backup; another prefix, a site of the host's own, the root of the site; that no response set a cookie; and the purge, which leaves nothing of either unit |
| **`--browser-check`** The short browser check through nginx (P-305, P-309), about two minutes. Installs on a system that never had `hirdir` and sets it up as the fresh pass does, `hirdir-setup --self-signed --prefix /hirdir`, the health probe, the first Admin and signing in through nginx, the page and one of its scripts under the prefix; then the four browser scenarios of `web/e2e/browser-check.spec.ts`, described above, each a line of its own, as an Admin made for them, `e2e-admin`; and that no response set a cookie. A package with no web UI, or a tree with no such spec file, is a `SKIP` line. It makes no purge: the container is removed |

**The pair of releases** is worked out by the script, and is written nowhere in it.
The package under test is `dist/hirdir_<version>_amd64.deb`, or the one that `DEB`
names, and the previous one is found as
[release-process.md](release-process.md#the-previous-releases-package) has it. From each
package the script reads its version and the revision that its migrations end at.
Where the two revisions are the same, the upgrade has no migration. Where they differ,
the migrations after the first revision are those the upgrade runs, and the tables
they create are read from the package too. Each upgrade pass says what it found in its
first lines. What every upgrade must show is in the package test's sections and holds
for any pair, so a release with no migration changes nothing in the test.

**The inventory that is upgraded** is made for what an upgrade could harm, through
the API of the previous release, so that it holds what that release could store and
nothing else. Each kind of record is made where the schema of the previous release is
at the revision that brought it, or at a later one. With a previous release at
revision `0006` the two upgrade passes make:

- items with every kind of value between them: one with a value in every field a
  caller may set, serial number, asset tag, MAC address, dates, quantity, owner, two
  tags and every override, moved from Delivered to Prod in three moves and set aside as
  a spare; the same serial number under another model, with the same MAC address; a
  draft that has an asset tag and no serial number; an item that has a name and nothing
  else; and a retired one;
- minor items: a power supply and a module in a switch, and an optic in the module;
- a stack of four switches with a master, an owner and a tag, which is to have four
  members and is observed online, of which one leaves again and one is replaced, and
  whose third switch is then seen to be master, at a moment written with no zone;
- a cluster of two that is managed by its members; a controller domain with a
  controller, a cluster of two more within it and two endpoints, one of which is moved
  to Released and so leaves the domain; a stack that is one switch alone; and a group
  that is a draft;
- conditions and observations: a switch that is good and observed online at a moment
  that names its zone, one that is degraded, a member of the cluster that is observed
  unreachable and one that is observed present at a moment written with no zone, a
  controller with a condition of the site's own, and an endpoint that is untested;
- two networks and eight addresses, of items and of groups, of both families, one
  address under two networks and twice under one of them, and on one switch a primary
  management address of each family;
- choices of the site's own: a reason for a move, a reason for a replacement, a
  condition, and a label of the site's for a default reason and a default condition.

A previous release at revision `0005` is given the same without what `0006` brought.
Its stack and its clusters say nothing of the members they are to have, of what is
observed, or of how they are managed; there is no stack of one switch, no condition
and no observation; and a record has one primary address, so there are seven
addresses. A release from before there were groups is given the items alone, and one
from before there was an inventory is given none.

A previous release at revision `0007`, which is 0.5.0, is given what that revision
brought as well, and what was made before is put there:

- places: a region with a region beneath it, a site whose deliveries go to its street
  address, a site that is a draft, a building with a room in it, and a room of the
  draft site;
- people: two contacts, the technical contact of the region, the shipping contact of
  the site and a building where nobody takes shipments, two operators, one of them
  with nobody behind it, and the two people of an owner, a primary and an alternate;
- the item with every value in the room, with an operator of its own; the first item
  planned for the room of the draft site; the first stack in the building, with the
  open operator, so that its switches and their minor items are there and have that
  operator from it; and the other operator on the site.

A previous release at revision `0008`, which is 0.6.0, is given what that revision
brought too. No release before it can store any of this, so the upgrade to 0.6.0
itself does not carry it, and the upgrades after it do:

- a support agreement with two contracts in it, one that says nothing of its own and
  one that overrides the last day and the support level, a contract that stands by
  itself and was renewed once, so that it has an earlier term, one that has expired,
  and one whose term has ended and whose renewal is pending, which covers still;
- a renewal that was entered early, on a contract and on the agreement, each kept as
  the next term while the present one runs on;
- coverage: items under the first contract, one of which was retired afterwards,
  which ended its cover on that day and marked it as having left service, one cover
  that a person ended, two items under more than one contract, and one under the
  contract that has expired;
- a purchase request with two lines, on one of which three items arrived, two with a
  serial number and one as a count, named for its line, a request that is a draft and
  one that was cancelled;
- external systems, one of them retired, and registrations of the first stack and of
  an item, one pending, one confirmed at a moment written with no zone and one
  removed;
- capacity lines of both sides, one in a category of the site's own with a cost, a
  vendor and a site, one a draft, one that has ended and one retired, and a label of
  the site's for a default category.

A previous release at revision `0009`, which is 0.7.0, is given what that revision
brought as well. No release before it can store any of it, so the upgrade to 0.7.0
itself does not carry it, and the upgrades after it do:

- the contacts of the agreement from before, an account manager and a support
  contact, and a contract in it that names an account manager of its own in place of
  the agreement's;
- the flag not to renew on the second model, and so on its items, one of which says
  otherwise for itself, and on a switch of the first model by itself;
- a support agreement whose renewal is entered early with its two members: one is to
  have a new number, which waits on the agreement's next term, and one ends with the
  present term; an endpoint that is not to be renewed is left behind, with a cover
  that ends with that term;
- a purchase request with a line that this inventory does not track, which has a part
  number and no model, and a line of the first model with a part number;
- a line of tools that multiplies the engineers from before, with its target;
- the record of the week's capacity balance, recorded by hand and corrected with a
  reason;
- links on the second model, the region, the site and the room from before; and
- the renewal alert, seen by the Admin.

It is tried, before there is a release after 0.7.0, by upgrading the package of 0.7.0
to itself under a later version number, as
[release-process.md](release-process.md#the-previous-releases-package) says.

A previous release at revision `0010`, which is 0.8.0, is given what that revision
brought as well, in `witness_circuits`:

- three circuits, one of each shape: both sides at locations from before with a router
  from before at its A side, a far end in the carrier's network with its note, and one
  switched to count at its Z side;
- three carriers, one of them another carrier of a circuit with an ID of its own,
  and cost lines among which a rate that has ended and a credit;
- an item and a device group connected as devices;
- the account manager and the support desk of a carrier, named once on it, a contact
  that a circuit names of its own and a site contact of a side;
- a circuit group with circuits in it;
- weights on a region, a site and a location; and
- the six weights and `circuit_cost_side` set, which are put back at the end.

It is tried, before there is a release after 0.8.0, by upgrading the package of 0.8.0
to itself under a later version number, as for 0.7.0.

A previous release at revision `0021`, which is 0.9.20, is given what that revision
brought as well, in `witness_tools`:

- a linked external system, and the ID of the site from before in it;
- the number of the first model's vendor, another spelling of its PID and an SNMP
  identifier, and the time zone of the site;
- what was seen of the hardware of the item with every value, and of the members of the
  first stack, each of which differs from the record; and
- on the circuit between the places, a second segment of one carrier at its Z side, and
  the interface it lands on at its A side.

The external systems that things are registered with are made `registered` there, and the
one that a member of the stack is registered with identifies the hardware. It is tried,
before there is a release after 0.9.20, as that of 0.8.0 was.

Afterwards every item, group, membership, network, address, owner and choice must be
as it was, field for field and at the `row_version` it had, every item with its history
event for event, and no choice may be added. So must every record of what came after
the groups, list by list: the regions, sites, locations, contacts, operators and
assignments, from `0008` the agreements, contracts, coverage, purchase requests
and lines, external systems, registrations and capacity lines, and from `0009` the
contacts of the agreement and of the contract and the records of the capacity
balance. What is worked out of
those records must be answered as it was: the tree of places with what it counts and
what is planned at each, what the room has in force, the summary by operator, and
from `0008` the earlier term of the contract that was renewed, which is read from the
audit trail, the coverage report, the capacity report, the summary by contract and
the portfolio of the vendor, and from `0009` the renewal worklist, the alert as the
Admin has seen it and what the coverage report counts by model as not to be renewed.
A newer version may give such an answer more, as it may a record: a section more of a
report, which the comparison passes over, and the rest must be as it was. The first
stack must say of itself all that it said, the master that is seen and when among it. A
second item with a serial number of the same model, one with an asset tag that is taken,
and a second group of a name that is taken must still be refused. The whole inventory,
the cluster by how it is managed, and the stack of one switch with its whole support
weight must be counted as the previous release counted them.

The tables are read from the database file too, the eleven of the inventory where
there are groups, eighteen with those of the places and the people, twenty-six
with those of the contracts, the purchases, the external systems and the capacity
lines, thirty with the contacts of contracts, the targets of capacity lines, the
records of the capacity balance and the renewal alerts that were seen, and thirty-eight
with the circuits, their carriers, cost lines, devices and contacts, the contacts of
vendors, and circuit groups and their members, and forty-two with the references and
what they are on, the IDs of records in other systems and the members seen of a stack. A
table that
has no `hid`, as the targets have none, is read by its primary key. Where there is no
migration, each must have the columns, the indexes, uniquenesses and foreign keys, and
the rows it had, the schema must be the same statement for statement, and the audit
trail, read before anything is asked of the new version, must hold the events it held
and no other, but for the one that a service of 0.7.0 or later writes by itself when it
starts in a week that has no record of the capacity balance: one `create` of a
`capacity_record` that the system makes, which every upgrade allows for, by name and at
most once. Where there is a migration, each must have every column it had, as it was,
and after them the columns that the migration is said to add and no other; the indexes,
uniquenesses and foreign keys likewise, but for those it is said to drop, which must be
gone; and every row must hold what it held in the
columns it had.

**The sections of the package test** are files of their own in `packaging/package-test.d/`,
each named for what it tests, such as `helpers.sh`, `units.sh` and `previous-state.sh`.
`packaging/package-test.sh` reads them in its order, and runs the pass that it is asked
for. shellcheck checks each section there (`--external-sources --check-sourced`), with
the names of the whole, so no section silences a check of a name that another one
gives.

**What one upgrade alone has** is kept apart from all of that, in
`packaging/package-test.d/` too:

- `migration-<revision>.sh` is read when the upgrade runs that migration.
- `release-<version>.sh` is read when the upgrade crosses that release: the previous
  release is older than it, and the version under test is not. It is for a release
  that says or reads differently, with no migration, something that it holds as
  before. Most releases have none.

Such a file has up to three functions. The first runs while the previous release
serves: it makes, through that release's API, what the migration could harm or is
meant to change, and names what is meant to change. The second runs each time the
inventory has been compared on the new version, in both upgrade passes: it looks, by
itself, at what was left out of the comparison, and at what the migration put into
what it made. The third runs in the upgrade pass alone, last: it tries what is new on
what was carried over. What is meant to change is named, never implied: the fields of
records, each by HID and field, which the comparison passes over; the rows of a table,
by HID, which the comparison of its rows leaves out; the columns, indexes and foreign
keys that the migration adds to a table, which must be there and no other; the indexes,
uniquenesses and foreign keys that it drops, which must be gone; the columns
that it declares otherwise, each in its place, such as one that may now be blank; the
columns that it drops, which must be gone, the rows then being compared in the columns
that are left; tables that hold what a site made and are no part of the inventory, which the
migration changes, and which are then kept and compared as the inventory's are; a list or a
table that may have more records than before; and the view of the items that must be
counted as before, where some are meant to be counted otherwise. A migration that
writes no audit event says that too, and the audit trail is then read before anything
is asked of the new version, as after an upgrade with no migration. One that writes
events names the request ID that they carry, and the trail is read then all the same:
beside the events it held it must hold those and no other, and the file looks at what
they say. A user that the file makes beside the accounts of the pass is counted with
them. Everything that is not named is compared as in any upgrade.

A migration that has no file is given what every upgrade is given, and both upgrade
passes print a `SKIP` line that says its own checks are not written. Nobody has then
said what it adds: every record, column and row that was there must be as it was, and
what is there beside them is let be until the file names it. So a release with a
migration adds one file, and nothing else in the test changes on its account.

`migration-0006.sh` is the example of the first kind, for the migration that 0.4.1
brought. The releases before it let an item that had left the team's hands stay a
member of its groups, and the migration ends such memberships. With the previous
release the file moves an endpoint of the controller domain to Released, makes a second
stack of two whose second switch is Released as well, and sees that both are members
still. That release has no list of conditions and refuses a choice in it, which the
file shows; the migration is written to leave alone what it finds in that list, so two
conditions are written into the database as a site's own. The file names the two
memberships, the groups and controllers of their items and the member counts of their
groups as meant to change, the three columns and two indexes that `items` gains, and
the six columns and one foreign key of `device_groups`, which is made anew. After the
upgrade it looks at each membership by itself: ended on the day of the upgrade, at the
next `row_version`, with an event in the audit trail that the system made, and its
item in no group. The new columns must hold nothing, but for `managed_as`, which says
`one` for each cluster; the list of conditions must hold its six defaults and the
site's two, with `good` there once under the site's label; and the second stack, now
one switch alone, must be counted with its whole support weight. Last, an item from
before takes a condition and an observation, and the cluster is said to be managed by
its members and counts as two managed nodes.

`migration-0007.sh` is the one that 0.5.0 brought, and what it looks for is what
[install.md](install.md#from-042-to-050) tells an operator of that upgrade. The
migration creates the tables of contacts, operators, regions, sites, locations and
contact assignments, makes `items` and `device_groups` anew, each with three columns
that refer to a location, a planned location and an operator, loads the lists of
contact roles and of location kinds, and creates the table of the members of owners
last. It is to change no record there is, and to write no audit event, which the file
says. With the previous release the file makes an owner outside the team, an item that
is with it, a minor item in that item and a device group with that owner; six items
that have no owner of their own in a group that has one; and four choices of a site's
own in the two lists, which that release takes although it uses neither. It sees that
a file of items with a `location` column is refused, and one of device groups, and
that the management report with no `by` is by nothing. The file names the three
columns, the three indexes and the three foreign keys that each of `items` and
`device_groups` gains, and says that choices may be added.

After the upgrade the seven new tables must be empty and the new columns hold nothing;
no item and no group may be anywhere or have an operator, the tree of places must be
empty, and every item counted as nowhere. What is with the owner outside the team, the
item, its minor item and the group, must be marked as an exception with the reason
that the owner has, and an item is refused a reason of its own. The six items in a
group that has an owner must have that owner in force, from the group, each at the
`row_version` it had: the count by owner has moved by exactly those six, which is the
one thing the comparison leaves out, by name, and looks at by itself. Each of the two
lists must hold its defaults and the site's own; and the management report with no
`by` must be by site, with one row, of the items that are nowhere, and totals as the
previous release gave them.

Last, what is new is tried on what was carried over. A region, a site and a location
are made, and a contact is given a role of the site's own there. An operator on the
site reaches an item there. The two files that the previous release refused are
applied: the first stack from before is placed by its file, and its switches and
their minor items are where it is, with nothing written to them. An item planned for
a draft location is moved in when the location is made active, with an entry in its
history. All of it is then taken out again, and the places are retired, so that the
rest of the pass starts from an empty tree.

`migration-0008.sh` is the one that 0.6.0 brought, and what it looks for is what
[install.md](install.md#from-050-to-060) tells an operator of that upgrade. The
migration creates the tables of agreements, contracts, coverage, purchase requests and
purchase lines, makes `items` anew with one column more, the purchase line an item
arrived on, creates the tables of external systems and registrations, loads the list
of capacity categories, and creates the table of capacity lines last. It is to change
no record there is, and to write no audit event, which the file says. What it makes
anew, the `items` table, is in the inventory already, from 0.5.0 with a location, a
planned location and an operator on some of its rows; so with the previous release
the file makes only two choices of a site's own in the list that the migration loads,
which that release takes although it does not use it. It sees that the previous
release knows no contract, refuses a summary by contract, says nothing of cover in
the record of an item, and refuses a file of items with a `purchase_line` column. The
file names the one column, the one index and the one foreign key that `items` gains,
and says that choices may be added.

After the upgrade the eight new tables and the eight lists must be empty and the new
column hold nothing; no item may be covered, registered or have arrived on a line,
and no group be registered. The coverage report must count every major item that the
previous release had in Assigned, Test, Prod or Down as in service with no cover, and
nothing else, with no contract lapsed; the `service_states` setting must be at its
default; the summary by contract
must have one row, of what no contract covers; the capacity report must show the
support weight that the previous release counted as its only demand, and no supply;
and the list of capacity categories must hold its six defaults and the site's own,
with `staff` there once under the site's label.

Last, what is new is tried on what was carried over. A purchase request is made for
the model from before, the file that the previous release refused is applied, and
one more item is received on the line. An agreement is made with the vendor from
before and a contract in it, which has its period from the agreement; two items from
before and the one that arrived are put under it, and the item that was retired before
the upgrade is refused. The one that arrived is retired: its coverage is ended on
that day and says that it left service, and the report lists it as out of service
under a contract that still runs. The contract is renewed for a period that has
begun, and the items show the new
number at the `row_version` they had. The first stack is registered with an external
system, and its switches are not. A capacity line is entered in the category that
the site had put into the list before the upgrade. All of it is then retired, ended,
marked as removed or cancelled, so that the rest of the pass starts from reports as
empty as a new installation's.

`migration-0009.sh` is the one that 0.7.0 brought, and what it looks for is what
[install.md](install.md#from-061-to-070) tells an operator of that upgrade. The
migration gives columns to `catalog_entries`, `items`, `regions`, `sites`,
`locations` and `contracts` as they stand, makes `purchase_lines` anew so that its
model may be blank, with a part number and a description, and `capacity_lines` anew
so that its quantity and its units may be blank, with an effect, a factor and a
share. It gives `import_jobs` and `import_rows` the counts and the outcomes of an
apply in the background, and a job that was applied before the counts it would have
had, which is the one thing it changes. Then it creates `contract_contacts`,
`capacity_line_targets` and `renewal_alert_views`, and `capacity_records` last. It
writes no audit event. What it makes anew and what it gives columns to are in the
inventory already from `0008`, with every kind of record, and the file sees that
they are. With the previous release it makes three import jobs, one applied with a
row rejected, one that failed because its record was changed after the preview, and
one that waits, and sees that the previous release refuses a line with no model and
has no record of the balance and no alert. It names the two import tables as tables
beside the inventory, the row of the applied job as meant to change, every column
the migration adds, and the three that it declares as may be blank.

After the upgrade the applied job has worked its three rows and applied two, the
others none, and nothing else of any job is changed; no row says what an apply did
with it. The three new tables are empty and the new columns hold their defaults: no
model or item is flagged, no place or model has a link, no contract is marked, every
line has its model and adds, and no row refers to a record that is not there. The
service has recorded the balance of the week by itself, with the figures of the
capacity report of what was carried over and one event that the system made. The
five settings that were constants are at their defaults; the coverage report counts
nothing as not to be renewed; the renewal worklist and the alert count the contract
whose renewal is pending, and the alert is shown to the Admin, who has not seen it;
and the regions at the top with what is nowhere add up to the support weight of the
capacity report. Last, what is new is tried on what was carried over. The job that
waited is applied in the background, answered `202`, and the one that failed is
refused. The agreement from before has its early renewal withdrawn and entered again
with its member, which is to have a new number that waits, and the items under it
are not written to; withdrawn once more, the number goes with it. A switch in Prod
that no contract covers is flagged and counted by itself under its model, and then
has its model's flag again. A line that multiplies the engineers from before adds
0.75 units, the week is recorded by hand in place of the system's record and
corrected with a reason, and the line is retired. A model and a room are given
links.

`release-0.4.2.sh` is the example of the second kind. 0.4.2 has no migration. One
thing that it says differently of what it holds is left out of the comparison by name
and looked at by itself: the health of the two items whose condition is the site's
own, or untested, is not known, as before, and its reason must now name the condition.
And one thing that it reads differently is tried on what was carried over. The
releases before it read a moment with no zone as UTC and stored that moment, which
the file tells the inventory to expect of them: the moment stored for 09:00 must still
be 09:00 in UTC after the upgrade, while the same words given to the new version must
be 09:00 in the application's zone, 14:00 in UTC, for an item and for the moment a
master was seen at. A filter for 09:00 with no zone must find the item that was told
so after the upgrade, and one for 09:00 with `Z` the item from before.

`release-0.6.1.sh` is the second, and what it looks for is what
[install.md](install.md#from-060-to-061) tells an operator of that upgrade. Each thing
that 0.6.1 says differently is a field, a route or a column more, which the comparison
lets a record have, so the file names nothing in `meant`. With 0.6.0 it makes a support
agreement whose term has ended and a contract in it with no dates of its own, which is
renewed with a new number and so has an earlier term that 0.6.0 gives with no dates;
the agreement is then renewed late, for a period that has begun, and 0.6.0 has no list
of its earlier terms. It puts an item by hand on a purchase line of another model,
which 0.6.0 lets in and says nothing of, and takes an item that two contracts cover to
Archived, which ends both coverages as having left service. It sees that 0.6.0 refuses
a file of items with the columns that 0.6.1 adds. The earlier term is kept as an answer
without its dates. After the upgrade the dates are those of the agreement's term that
was in force when the contract's term began, as the agreement stood then, and not as
its renewal left it, each marked as the
agreement's; the agreement lists the term that its renewal ended, as 0.6.0 wrote it in
the audit trail; a contract says beside each override what the agreement gives; the
item on the line of another model is reported on its record, in the item list and by
its line; and the item in Archived, and the one retired before, are counted by the
contracts that still count them, on their records, in the item list and in a file of
items. Last, the item on the wrong line is edited in another field without a refusal,
is refused a third model, and is put right with the line's; an item put on the line
now takes its model; the files that 0.6.1 exports with the new columns are taken back
unchanged; and `hirdir agreements show` and `hirdir contracts show` print the earlier
terms and an override as they now are.

`release-0.9.27.sh` is for what 0.9.27 says differently of the names of items (P-383 (2)).
The release before gave a blank name where a record names an item that has neither a name
nor a host name, and a reference file named an item by its host name first. The file finds
each such name in the answers of that release, and leaves it out of the comparison by its
place. After the upgrade it asks every such answer again. No item may have a blank name in
one, and each must be called by its name, else its host name, its serial number or its
asset tag.

`migration-0003.sh` is the smallest. The release before that migration kept a support
weight to three places, so the file has the inventory give its first model one of
three, and says what the migration is to make of it. It does not name the rows that
the migration writes anew, and says so in a `SKIP` line of its own. The migrations
`0004` and `0005` have no file.

**Where there is no migration**, the failed-upgrade pass has nothing to make fail:
nothing writes a revision into `alembic_version`, so neither a table in the way nor the
trigger below would stop anything. It prints its `SKIP` line and tests what is left of
it, without nginx. The upgrade must go through with its backup taken, the schema the
same statement for statement, no audit event written, and every table and record of the
inventory as it was. A user group is then entered with the new version, and the previous
package is installed over it with `apt install --allow-downgrades` and nothing else: it
must go through, where after a migration it stops at the database, start the service,
and serve every record as the previous release gave it before, exactly, with that user
group still there. That is the way back that
[install.md](install.md#going-back-to-the-release-before) gives for such a release.

`migration-0010.sh` is the one that 0.8.0 brought, and what it looks for is what
[install.md](install.md#from-070-to-080) tells an operator of that upgrade. The
migration gives `regions`, `sites` and `locations` a support weight, each made anew by
SQLite with its indexes, creates the seven tables of circuits, their parts and the
contacts of vendors, and `circuit_group_members` last, and loads the `circuit_type` and
`carrier_role` lists beside any value a site has put into either. It changes nothing
that is held and writes no audit event. With the previous release the file sees the
places it makes anew in the inventory, with their shipping addresses, operators,
contacts and links, sees that the previous release refuses a value of either list and
a file of regions with a `support_weight` column, and puts three values of a site's own
into the lists in the database. After the upgrade the new tables are empty, the places
weigh nothing, the seven settings are at their defaults, the capacity report is the
items' weight alone, the four long reports are kept since the service started, and both
lists hold their defaults beside the site's values; then a region is weighed by the file
the previous release refused, a circuit is entered between places and with an item from
before, a new circuit counts at its Z side once the setting says so while the old one
stays at A, a circuit group, the report of what circuits cost, a default circuit weight,
a Try that saves and audits nothing, and the check of kept answers, which finds nothing
differing, are tried, and all of it is taken out again.

`migration-0011.sh` is the one that 0.9.0 brought, and what it looks for is what
[install.md](install.md#from-080-to-090) tells an operator of that upgrade. The
migration creates `reference_files` and then `reference_attachments`, which the pass
whose migration fails puts in its way, and loads the `reference_kind` list beside any
value a site has put into it. It alters no table that holds a site's records, changes
nothing that is held and writes no audit event; beside the database, the package makes
the store of the content, `/var/lib/hirdir/files`, empty, puts
`max_reference_megabytes` into the settings file, commented out, and writes the nginx
snippet again with the larger of the two limits. With the previous release the file
sees that the list is refused and puts two values of a site's own into it in the
database, one of them a default under a label of the site's, enters that value in
another list by the API, and sees that the previous release has no reference, no list
of what a record has and no setting of the kinds of file. After the upgrade the two
tables are empty, the catalog entry, the item, the room and the site from before have no
reference of their own or from above, the list holds its twelve defaults beside the
site's values and the other list is as the site made it, the setting of the kinds of
file is at its default beside the two that are fixed, and the store, the settings file
and the snippet are as install.md says. Last, files and a link are put on the records
from before, one of them on three at once, the retired item among them; each is listed
where it is attached and from above, nearest first, and comes back byte for byte; and
all four are erased again, so that the store is empty.

`migration-0012.sh` is the one that 0.9.3 brought, and what it looks for is what
[install.md](install.md#from-092-to-093) tells an operator of that upgrade, and P-172
and P-174 of [decisions.md](decisions.md) in full. The migration adds `phone2` to
`contacts`, makes `users` anew with `contact_hid`, its foreign key and its uniqueness,
and gives each user that is no service account and has a display name or an email a
contact, the users that may sign in before the disabled and each by username: the
contact that has that email already; for a user with no email, or one that is not of
the form name@host, the contact of its display name, as a file finds a contact by name;
or else a new one, which takes the email only where it is of that form. It writes
audit events by `system`, with the request ID
`upgrade-0012`: a create of each contact it makes, an update of each contact it gives a
user, which names the user, and an update of each user that had a display name or an
email, which keeps them as they were and names the contact it was given. Then it makes
`users` anew again without `display_name` and `email`, makes `external_systems` anew
with a `kind` of 40 characters, and loads the `system_kind` list beside any value a site
has put into it. With the previous release the file makes, beside the accounts of the
pass, users of every kind it acts on: with a display name and an email, with an email
alone, two of one email, two of another of which the first by username is disabled,
with neither, a service account with a display name, three with an email that is no
address, with a space, with no `@` and with a second, one with the email of a
contact from before in another case and a name of its own, and five with the names of
contacts that it makes for them: three of a name that one contact has, two with no
email and one with an address, one with an email that is no address and the name of
two contacts of which one has none, and one with no email and the name of two
contacts that have none; and an external system of
each of the eight kinds, one of them retired and one made with no kind. It sees that
the previous release refuses a contact on a user, a second number on a contact, a kind
of the site's own and a value of the list, and puts a value of the site's own and a
default under a label of the site's into the list in the database. The file names
`users` as a table beside the inventory, the two columns that the migration drops from
it and the column, the foreign key and the uniqueness it adds, `phone2`, the `kind`
that `external_systems` declares otherwise, the rows of the users that are given a
contact and of the accounts of the pass, which sign in, and, of the users as the API
gives them, the version of each that is given a contact and the name and the email of
each that shows another; it says that contacts and choices may be added, and names the
request ID of the events.

After the upgrade no row refers to a record that is not there and no contact has a
second number. Each user shows its contact's name and email: a new contact of its
display name, or of its username where it had none, and its email where it is an
address; the contact from before, which is otherwise as it was, for the user that had
its email in another case, and for the first with no email of the name of one contact
and for the one of the name of two, of which one has no email; a contact of its own
for the second of that first name, whose match is by then the first's, for the one with
an address and for the one of whose name no contact answers; and nothing for the
second of two users of one email, for
the disabled one of the other two, which come first by username, for the user that had
neither and for the service account, which has lost its display name. The pass's
account with a display name is a new contact of that name. The contacts that were made
are those, each a user's and holding nothing more; of the contacts from before only the
three are users'; the operator behind which one of them stands is internal and the open one has
no scope. The audit trail holds the events of the upgrade that the migration is said to
write, and no other; the list holds the eight kinds in their order and with the labels
the page has shown, beside the site's values, and every system has the kind it had.
Last, a contact is given to a user from before, which is audited on the user and on the
contact, and refused to the service account and to the second user of the one email; a
display name and an email are refused by `PATCH` and `POST /users`; a user is made with
a new contact by the API and by `hirdir admin create-user --name`, which refuses
`--email` alone; a second number entered once shows on the user and on the operator,
which is internal behind a user's contact, external behind another, and open, with no
scope, when that contact is retired; a View-only token reads that a contact is a user's
and which, and that an operator is internal and whose, as the Admin does; a username that an Admin
changes keeps the user's session; and of the list of kinds a label is changed, a value
added and removed, the site's own given to a system, a value that a system holds made
inactive and kept by that system, a system with no kind refused while `other` is not
offered, and a kind of 27 characters given to a system. What is made is retired or put
back. Further on in the pass, `hirdir admin reset` must keep the contact that each user
is, as it was and with its history, and clear the others.

`migration-0018.sh` is the one that 0.9.17 brought, and what it looks for is what
[install.md](install.md#from-0916-to-0917) tells an operator of that upgrade, and P-316
of [decisions.md](decisions.md). Under P-306 the upgrade to 0.9.17 is tested from 0.9.16
alone, so the file talks to that release in its own API, where an account is a service
account or not by `is_service_account`, and asks nothing of an older one. The migration
makes `users` anew with `kind`, `service` where the account was a service account and
`person` for every other, and `answerable_hid`, empty, with its foreign key to `users`
and its index, drops `is_service_account`, and adds `for_hid` to `audit_events`, empty,
with two indexes of the trail, by `actor_hid` and by `for_hid`; it creates no table and
writes no event. With the previous release the file makes,
beside the accounts of the pass, a user of each kind and state that the migration
could take for another: a person with a role of their own, a person who holds
View-only through a group alone, a disabled person and a retired one, a service account
that holds Inventory, one that holds no role, and one that `hirdir admin create-user
--service-account` makes, each service account with a token; and sees that each person
signs in but the disabled and the retired one, that each token is taken but the one of
the account with no role, and that the previous release refuses a kind and an agent.
The file names `users`, `user_groups`, `user_group_members`, `role_grants` and
`service_tokens` as tables beside the inventory, the column the migration drops from
`users` and the two columns, the foreign key and the index it adds, and the column it
adds to `audit_events`, which the check that the upgrade wrote no event leaves out of
what it compares, and the two indexes it adds there, beside those the trail had, which
the file reads before the upgrade; and of the users as the API gives them, `is_service_account` of each,
which the new version answers as `kind`. The lists of users, before and after, are
asked with `retired=yes`, so that the retired one is among them.

After the upgrade the backup holds `is_service_account` and no kind; every account has
the kind it had in another word, none is an agent and none is answerable to anybody;
no event is for anybody; each user from before is as it was, field for field, with the
role it held as its role in force and each grant with the group it comes through; each
signs in, or is refused, and each token is taken or refused, as before. Last, a service
account from before is not made an agent; an agent is made answerable to the person from
before who holds Inventory, and its change is in the audit trail as the agent's, for
that person; `hirdir admin create-user --kind agent --for` the disabled person from
before makes an agent whose token is refused, and refuses the retired one and a service
account as the person; and the person from before is retired with the agent handed to
the one who holds View-only through the group, to whose role it is then held.

`migration-0019.sh` is the one that 0.9.18 brought, and what it looks for is what
[install.md](install.md#from-0917-to-0918) tells an operator of that upgrade, and P-317
to P-322 of [decisions.md](decisions.md). Under P-306 the upgrade to 0.9.18 is tested
from 0.9.17 alone, so the file talks to that release in its own API, where a circuit's
dates are `installed_on`, `activated_on` and `disconnected_on` and an address is text as
it was typed. The migration renames the three dates `a_installed_on`, `a_activated_on`
and `a_disconnected_on`, each in its place, and adds the Z side's three and
`z_group_hid`, blank, with its foreign key, its index and the check that a Z side names a
location or a network and never both; it adds `kind`, `collection` for every group, and
`carrier_hid` to `circuit_groups`; it creates `countries` and `states` and loads them
from `0019_iso3166_americas.json` beside it, which the package must carry; and it writes
the codes of the countries and states that the lists hold into the addresses of the
places, with an audit event of each, `upgrade-0019`. A file says a renamed column in
`renamed_columns`, each as its name before and its name after: the table must have it
in its place under its new name, and the rows are compared with what it held under the
old one. With the previous release the file makes the places whose addresses test the
mapping, a region whose shipping set is `usa` and `texas`, a site with no country and
`tx`, a room in ` Mexico ` and `Coahuila de Zaragoza`, which 0.9.17 keeps without its
spaces, and a room in `Untied States`; and a contact whose email address has capitals
and whose number has ten digits, which no format is to tidy; and keeps the dates of
the three circuits from before, which 0.9.17 refuses by their new names. It names the
three places as rows and records meant to change, and the dates of each circuit by
their old names. After the upgrade the backup holds the old names and no list; each
circuit holds its dates under the A side's names, the Z side's blank and read as the A
side's, and is in service as it was; the group is a collection; the lists are those of
the data file in the package; the three places hold their codes at their next row
version, with the events of the upgrade and nothing else changed, the fourth is kept and
listed by `GET /places/unlisted-addresses`; and the contact is as it was typed. Since
that contact, exported and loaded back, is an update of what a format writes
otherwise, the file says so in `tidied`, and the check that every table loads back as
nothing to change expects that one update and no other change. Last, a date by its old
name is refused and the new names filter and sort; the Z side of the link from before
takes its own dates; the internet circuit from before names a network of its carrier,
which lists it by its Z side and is not retired while it does, and the collection from
before takes no carrier and is named on no Z side; the room in `Untied States` is
changed in its notes and keeps its country until the United States is chosen; and a
pattern of a number set by an Admin tidies nothing held, until the contacts exported
and loaded back change the one contact, its email address and its number each beside
the value in the file.

`migration-0020.sh` is the one that 0.9.19 brought, and what it looks for is what
[install.md](install.md#from-0918-to-0919) tells an operator of that upgrade, and P-325
of [decisions.md](decisions.md). The migration adds `rows_previewed` to `import_jobs` and
sets it to the `row_count` of every job; it creates no table and writes no event. With
the previous release the file makes two import jobs, each a file of the states that
every inventory holds, so that no row of either changes a record: one of 101 rows,
one more than 0.9.19 previews in a request, which waits to be applied, and one of two
rows that is applied. It names `import_jobs` and `import_rows` as tables beside the
inventory. After the upgrade every job has the new column at its `row_count`, and the
job that waits answers its rows. Last, that job is applied; and the same file sent again
is answered `202` and previewed by the second process, where one of a hundred rows is
previewed in its request.

`migration-0021.sh` is the one that 0.9.20 brings, and what it looks for is what
[install.md](install.md#from-0919-to-0920) tells an operator of that upgrade, and P-340,
P-341, P-347 and P-349 of [decisions.md](decisions.md). Under P-306 the upgrade to 0.9.20
is tested from 0.9.19 alone, so the file talks to that release in its own API, where a
circuit has `carrier_circuit_number`, each other carrier of it `circuit_number`, and an
external system no level. The migration renames the two and their keys, with the index
and the uniqueness of each; drops the uniqueness that named a carrier once on a circuit
and adds `side`; gives each external system its level, what it identifies, what it shows
on and its short name; adds `transit` to the roles of a carrier; creates `external_ids`
and `observed_members`, empty; adds the other columns of the release, blank; and renames
the column in the rows of the imports that wait. It writes no event. With the previous
release the file makes, beside the two systems with registrations and the retired one
without that the inventory has, a cloud service with no registration, an SDN controller
whose one registration was removed, and two systems whose names give one short name.
It saves a file of the circuits, the link with its second carrier among them, and one of
their carriers. And it makes five imports with the old names: two that wait and change an
ID each, told by the HID of its record, one that waits to change the ID of a carrier
with no HID on its row, one that waits with its row rejected for the ID it gives, and
one that was applied. Two more wait alike, each of items read from a monitor that has no
registration yet. It names every column and key that the migration adds, drops and renames,
`import_jobs` and `import_rows` as tables beside the inventory, the rows of the imports
that wait as rows meant to change, and the choices as a table that it may add to.

After the upgrade the backup holds the old names and no level. Each circuit and each
carrier answers its ID under the new name. The systems with a registration, the removed
one too, are `registered` and the rest `general`, the cloud service and the SDN
controller identify the hardware, and the second of the two names has `-2` after its
short name. Everything new is blank. The imports that wait name the ID as it is named
now, in what their rows hold, change and were refused for, and the one that was applied
as it was named then (S73). Last, each saved file is refused whole for its old column,
and changes nothing once that column is renamed; an old name is refused in a request and
in a filter; the ID that a carrier gave one circuit is refused to another; the two
imports that waited and tell their records by HID are applied, and the row with no HID
is left out as `stale`, since it would make another segment. Of the two imports of items
from the monitor, which the upgrade made `general`, the one applied at once has its row
rejected, and the one applied after a person made the monitor `registered` does what was
previewed. The link takes a second
segment of one carrier (S71); the cloud service takes no registration until a person
makes it `registered`; and the monitor from before reads its bundle by the short name
that the migration gave it (S72).

`migration-0022.sh` is the one that 0.9.26 brings, and what it looks for is what
[install.md](install.md#from-0925-to-0926) tells an operator of that upgrade, and P-379 of
[decisions.md](decisions.md). Under P-306 the upgrade to 0.9.26 is tested from 0.9.25
alone. The migration adds one index, `import_jobs_status` on `import_jobs.status`; it
creates no table, changes no row and writes no event. With the previous release the file
makes two import jobs of the same file of two states, one that waits to be applied and one
that is applied. It names the index as a key that the migration adds, and `import_jobs`
and `import_rows` as tables beside the inventory. After the upgrade the backup holds both
jobs and no such index, and each job answers the status it had. Last, the job that waited
is applied.

`migration-0023.sh` is the one that 0.9.27 brings, and what it looks for is what
[install.md](install.md#from-0926-to-0927) tells an operator of that upgrade, and P-389 of
[decisions.md](decisions.md). Under P-306 the upgrade to 0.9.27 is tested from 0.9.26
alone. The migration adds `watch` to `items`, `full` on every one, and `own_admin_state` to
`registrations`, blank. It puts `watch` among the changes of each row of an import that
waits to make an item. It creates no table and writes no event. With the previous release
the file makes such an import, of one item, and sees that the release refuses a monitor's
report that holds `own_admin_state`. It names the two columns, the row that waits as a row
meant to change, and `import_jobs` and `import_rows` as tables beside the inventory. After
the upgrade the backup holds neither column, every item is watched in full and no
registration has a state. Last, the import is applied as it was previewed. The item it made
is set to be watched by ping only, and the bundle, of contract 1.1.0 or later, gives its
device `ping`. The report that was refused is taken: the first stack's registration holds
the state, and nothing else of the stack changes (S78).

**A migration that fails**, in a release that has one, is made to fail in the database,
never by changing the package, and how is read from the package as well. Where the new
version creates a table, the table it creates last is put there beforehand, as
`addresses` was for 0.4.0, `owner_members` for 0.5.0, `capacity_lines` for 0.6.0,
`capacity_records` for 0.7.0 and `circuit_group_members` is for 0.8.0, so that
everything else the migration does is done
before it fails: migration `0007`
has by then created five tables, made `items` and `device_groups` anew and loaded two
lists, and migration `0008` has created seven tables, made `items` anew, with the
locations and the operators that its rows refer to, and loaded a list, and migration
`0009` has made
`purchase_lines` and `capacity_lines` anew, given columns to six tables and counts to
the jobs that were applied, and created three tables, and migration `0010` has made
the three tables of places anew and created seven tables, and all of that has to be
undone.
Where it creates none, as 0.4.1, 0.9.3 and 0.9.8 create none, a trigger is put on
`alembic_version` that refuses to write the revision of the new version into it.
Writing its revision into that table is the last thing a migration does, so where the
upgrade runs several, every one of them is done by then. For migration `0006` the
failure comes
when the columns are added, the `device_groups` table is made anew, the clusters are
marked, the conditions are loaded and the memberships of the items that are Released are
ended, each with its audit event, and all of that has to be undone: the pass looks for
the rows of the members as they were, and for an audit trail with no event more. For
migration `0012` it comes when `users` has been made anew twice, contacts made and
users given them, with their audit events, two columns dropped, `external_systems`
made anew and a list loaded: the pass looks for `users`, `contacts` and
`external_systems` with the columns and the rows they had. For the upgrade to 0.9.8 it
comes when migration `0013` has made `item_replacements` anew with its new uniqueness
and indexes, and migration `0014` has made `items` and `import_jobs` anew with their
columns: the pass looks for the three with the columns, the keys and the rows they had.
For migration `0018` it comes when `users` has been made anew, `kind` written from
`is_service_account` and that column dropped, and `for_hid` added to `audit_events`:
the pass looks for `users` and the tables that name a user with the columns, the keys
and the rows they had. Migration `0019` creates `countries` and `states` before it
writes the addresses of the places, so its file asks for the trigger: it fails when
`circuits` and `circuit_groups` have been made anew, the two lists loaded and the
addresses written with their audit events, and the pass looks for the tables with the
columns, the keys and the rows they had, no list among them, and an audit trail with
no event more.
Migration `0021` creates `observed_members`, the last of its tables, before it changes
`import_jobs`, so its file asks for the trigger too: it fails when the IDs are renamed,
`external_systems`, `circuit_carriers` and the other tables changed, the systems given
their levels and the rows of the imports that wait written again, and the pass looks for
all of them as they were.
Migration `0022` creates no table: the trigger refuses it once `import_jobs_status` is
made, and the pass looks for `import_jobs` with the keys it had and no more. Nor does
migration `0023`: the trigger refuses it once both columns are added and the import that
waits is mended, and the pass looks for `items`, `registrations` and `import_rows` as they
were.
The
trigger disturbs nothing else: the previous release serves with it in place, and the
backup that the upgrade takes holds it. The file of a migration may ask for the trigger
though the migration creates a table, for one that creates its tables before it changes
those that hold a site's records. A column of a name the migration adds, put there
beforehand, was tried and does not serve. Where the column is added to the table as it
stands, as on `items`, SQLite refuses it, but at the migration's first statement, with
nothing yet to undo. Where the table is made anew, as `device_groups` is, the column
that is already there is taken over without a word and the migration goes through.

`packaging/package-test.sh --upgrade-alone` runs the upgrade pass up to where it goes
on to what the fresh pass does, and stops there with a `SKIP` line. It is for work on
the upgrade passes, and for trying a pair of older releases, as in
`PREVIOUS_DEB=dist/hirdir_0.4.0_amd64.deb DEB=dist/hirdir_0.4.1_amd64.deb
packaging/package-test.sh --upgrade-alone`: the package of an older release cannot do
what the fresh pass asks of this tree's. The failed-upgrade pass does nothing of the
fresh pass and runs whole for such a pair. Neither is the release check.

**Files**, in the fresh pass and so in the upgrade pass too, all through nginx under the
prefix. The thirty-five files of `examples/` are sent in load order to `POST /imports/preview`
and applied: every row is created, but those of `countries.csv` and `states.csv`, the
lists that every inventory holds from its install, each of which finds its record
unchanged, and the lists of minor items, networks, device
groups with their members, and addresses hold what the files hold, and so do those of
regions, sites, locations, contacts, their assignments and the members of owners, and
those of agreements, contracts, coverage, purchase requests and their lines, external
systems, registrations and capacity lines,
beside what an upgraded installation had of them. What the examples show of 0.6.0 is
looked for: the two contracts in the Cisco agreement have its period, and one of them
overrides its support level, while the contract for the switches bought lately stands
by itself; a spare arrived on a purchase line, took the place of a switch and is
under that contract, and the switch that left is out of cover, a person having ended
it, and its registration removed; the first line of that request has two of its four
still to come, the second has its part number as procurement gave it, and the third,
of tape, is not tracked and waits for nothing, so that `hirdir purchases show` counts
two of the eight that are tracked as arrived; the core stack is registered with two
systems, and its two switches, which have no registration of their own, say what their
stack is registered with and are found by `registration.system`; the portfolio of Cisco
has all four kinds, its agreement and its three contracts, and its filter lists as many
items as it counts, and the portfolio of the reseller has the contracts that were bought
through it, by the reseller in force; and the summary by contract has a row for each
contract that covers something. The dates of the contracts are fixed in the files, so
what the coverage and the end-of-life reports must count is worked out from the files
for the day the report says it is of, by the rules of D-140 to D-142, D-149, D-150 and
D-182, and never written into the test: the major items in Assigned, Test, Prod or Down,
those of them that are covered and that are not, those that no contract covers and that
are not to be renewed, by their own flag or their model's, which are left off what is
not covered and what runs out soon, those out of service that a contract still counts,
those whose cover runs out within ninety days, those under more than one contract and
those under a renewal that is pending; and for each of the four dates the items past it
and within two years of it. The capacity lines of the examples are those of the worked
example, against a support weight of 34 where the worked example has 2,400: the report
must give a demand of 2.11, the supply of 9 by category, a balance of 6.89 and a
coverage of 425.87%, and a supply of 10 with the draft line. What the examples show of
0.5.0 is looked for: the tree has Americas with its two regions and their sites, and not
the site that is a draft until the drafts are asked for; it counts at Americas, at
Site-2, in Room 102 and in the rack within it the items that `examples/items.csv` puts
at or beneath each, a minor item where the item it is in is, and what is in the tree,
what is nowhere and what is hidden add up to the totals; Room 102 has the shipping
contact of its site, the technical contact of its building and not the two of the
region, the shipping address of its site whole and the instructions of the region; the
store room, which is in no building, has the two technical contacts of the region and
instructions of its own; the room of the small office has no shipping contact, because
its site says that nobody takes shipments there; the one item with an owner outside the
team is marked as an exception, with its reason; and the management report with no `by`
is by site, and by region has the items in the row of each region above them. What the
examples show of 0.4.1 is looked for: the core stack is found by the serial number of
the master that is intended and shows that of the master that is seen; the address that
two routers share is held once, by their cluster; `GET /reports/duplicates` lists the
one address that two virtual machines hold by mistake, and no other; the item list finds
as many items of each condition as the file has; a router that is Down and observed
unreachable is `degraded`, and a stack that is short of a member says so. The summary
must hold no money and count every component once by health, and the components of each
condition in its totals must be those of the rows when it is asked for by condition; the
management report must hold the money and refuse `by=health`. The examples must weigh
and cost what `examples/` says, a support weight of 34 and an annual support cost of
69740.00 in all, with their one licence at quantity 1. Sent a second time, as CSV and as
JSON, every row is unchanged. A filtered export is taken as CSV and as JSON: its rows
are those the examples hold for the filter and those the list gives, and `hid` comes
first. An export of stored values is imported back unchanged. A file of more than a
megabyte is imported, and its apply sent twice with an `Idempotency-Key`. Then the
limits: a body of exactly 20 MB passes nginx and is answered by `hirdir`; one byte more
is refused by nginx with its own `413`; the same body sent straight to the service is
refused by `hirdir` with a
`413` problem document; and a file of 100,001 rows is refused by `hirdir` with its own
`413`, which nginx passes on. The package's copy of `examples/` is compared with the
repository's.

**The records of 0.4.0** are then made through nginx under the prefix, beside the
examples, as scenarios S18 to S21 and S23 have them, each in small. A power supply
given a switch as its parent shows the owner and the state of the switch with the
source `parent_item`, the summary counts one component more and not two, and the
switch moved to Test shows the power supply in Test with nothing written to it. Four
switches are made a stack with one master: the stack shows the master's serial number,
and another member made master changes it at once and makes the former master a member.
A member that is seen to be master, which is not the one intended, gives the stack its
serial number, and the stack says that it shows the observed one and that the two
differ; a switch that is no member is refused; with the observation taken back the
intended master's serial number is shown again. The stack is found by the serial
number of a member that is neither. A file of members that names two intended masters
of the stack, or two observed ones, is previewed with its second row rejected.
`GET /reports/summary` for the stack gives four components, one managed node, a
support weight of 2.0 at the global discount of 50 and of 2.8 at a discount of 30 set
on the model, and `GET /reports/management` the annual support cost of four switches
throughout. The master is
replaced through `POST /items/{hid}/replace`: two item records are linked, the
membership of the one that left ends that day, and the stack is the same record with
the new serial number: the new switch has the role of the one that left, the
intended master, and not what was seen of it, so the stack shows no observed master
afterwards. One address is put under two networks and is not in
`GET /reports/duplicates`; put under one of them a second time, that pair is, and no
other. An IPv6 address of the stack is kept in its short form, and the list and the
export of addresses filter and sort by `family`. Last, every network,
device group, membership and address is exported and imported back unchanged, as CSV
and as JSON, and so is every item, sorted by `depth` so that a parent stands before its
minor items.

**The records of 0.4.1** follow, in the same way. An item is given a condition, then an
observation, then both: its health is `unknown`, `good`, `failed` when it is expected
online and observed unreachable, and `degraded`, each time with its reason; a condition
that the list does not offer is refused; the item is found by its health, and each
change is in its history. An observation that is stated again as it is, with no moment,
has its moment set to now, at the next `row_version`; the moment is not cleared by
itself, one that is three days ahead is refused, and one with no zone is in the
application's time zone: 09:00 comes back as 14:00 in UTC. A filter reads its value the
same way: 09:00 with no zone finds the item, 09:00 with `Z` does not, and 14:00 with `Z`
and 09:00 with `-05:00`, which are that moment, do. An item with a condition that the
site added to the list has a health that is not known, with a reason that names the
condition and says that it says nothing of health; `untested` is named likewise;
observed present, the item is `good`. A stack of one switch with no master is `degraded`
for being alone, has no serial number until its switch is seen to be master, and has the
whole support weight of its switch; told to expect one member it is no longer degraded;
with a second switch it earns the discount, and its value and cost in the management
report are those of two; with that switch in Pending-Removal it is degraded again. A
cluster of two is one managed node, then two when it is managed by its members, then
three when it is managed as a cluster as well, with two components and the same support
weight each time, and `managed_as` is refused on a stack. Four items that are failed,
degraded, unknown and good are listed in that order when the item list is sorted by
health. A member moved to Pending-Removal stays a member; moved on to Released it is in
no group, and is refused when it is to join the cluster again or to take a member's
place in a replacement; the other, moved straight to Archived, leaves too, and both
memberships stay on record with the day they ended. Last, a file of `hostname` and
`IP_address` columns is sent as it is: its three rows are created, each address is the
primary management address of its family, and the same file a second time changes
nothing; a second file with `ipv4`, `ipv6` and `observed_status` columns gives two of
the items an address of the other family and a health of `good`, and sent again, stating
what was observed with no moment, it changes nothing. A third file, of `hostname` and
`observed_status` alone, names two switches that have serial numbers: each row finds its
switch by the host name and updates it, and no second item is made.

**The records of 0.5.0** follow, as scenarios S24 to S28 have them, each in small, with
the half of S18 that came with this release. A region is made with two regions beneath
it, a site in one of them, two buildings with a room in each, and a location that is a
draft: each has its path, a second room of the same name in one building is refused,
and so is a name that holds the mark between the names of a path. Five switches are
put in the room, the building, the draft location and nowhere, and a power supply in
one of them, which is where its switch is, with the source `parent_item`.
`GET /geography/tree`, asked for these items alone, has three items and two components
in the room and four and three at every level above it; beside the tree stand one item
that is nowhere and one that is hidden, in the draft location, and the three add up to
the totals, as they do over everything there is. Asked for with the drafts and from the
site alone, the tree is the site with the draft location in it and nothing hidden. The
item list finds the same items by `location:within:` with a path and with an HID, by
`location:empty:true`, and by the names of the site and of a region. A switch is moved
to the other building: its power supply is there too, nothing was written to it, and
the tree follows. A technical contact is put on the region and a shipping contact on
the site: `GET /locations/{hid}/effective` shows the room both, each with the level it
came from, and nobody for a role that no level has, and `GET /sites/{hid}/effective`
and `GET /regions/{hid}/effective` answer the same for a site and a region. A contact
with the email address of another, written in capitals, is refused. The building is
given a technical contact of its own and the one of the region is changed: the room
keeps the building's, and the room of the other building shows the new one. The other
building says that nobody takes shipments there, with an assignment that has no
contact and stops the search, and takes no shipping contact beside it. The room has
the shipping address of its site and the instructions of the region; given two lines
of an address on the building and instructions on the room, it has the building's
address whole, with nothing of the site's in the lines the building left out, and its
own instructions. Each of the two regions beneath is given an operational contact, and
the site is moved to the other region: its path and the paths beneath it follow, the
room shows the contact of the region it is in now, the tree and the item list have the
items there, no item was written to, and the move is one audit event, an update of the
site. The summary by site and the management report by region label a row with the
path of its place, have the item that is nowhere in a row of its own, and count an item
once in the totals though it is in the row of each region above it. A room with an item
in it is not retired, nor the site, nor the region above; the region that holds
nothing now is. A building and the room in it are retired, and the room is not brought
back while its building is retired. An owner outside the team is refused with no reason of its
own; an item given to it is marked as an exception with the owner's reason and found
by `filter=owner_exception:eq:true`, as is a minor item of such an item, and an item
is refused a reason of its own. The first
person of an owner is its primary and is refused as an alternate; another made primary
makes the first an alternate in the same change; the primary is not removed while
another remains. A file of the people of an owner that has none, with the row of the
alternate before that of the primary, is applied whole, and
`GET /owners/{hid}/members` lists the two as a page. **Operators, deliveries and plans**, in the fresh pass and so in the upgrade pass
too. An operator is made and is had by an item of its own, from the item above, from
its group and from its place; it is handed over and left open with no item written
to, and released, so that the next level up decides; the two filters, the summary by
operator and the summary with `operators=true` are read, and `hirdir operators list`,
`assign`, `assign --open` and `release` and `hirdir report summary --operators` are
run. The street-address box is set on a site and had by a location in it, refused
beside a shipping address of its own and with no street address, and shown as an
override of a region's address. A planned location is given to an item and to a
group; a room in use is refused as a plan; the tree counts what is planned; and a
site made active moves in what was planned for it, with an audit entry for each
record under the one request. A member with nothing of its own has its group's
location, plan and owner.

Last, every region, site, location, contact, operator, assignment, owner and
member of an owner is exported and imported back unchanged, as CSV and as JSON, and an
export of the items placed here writes the location of each as its path.

**The records of 0.6.0** follow, as scenarios S29 to S35 have them, each in small and
asked for with a filter that finds these items alone. Two switches in Prod, each in a
room of a region of its own, are put under one contract by one request, and the
coverage report counts both as in service and covered; one is moved to Archived: its
coverage ends on that day and says that the item left service, the report lists it as
out of service under a contract that still runs, the filter of that section lists the
same item on the item list, and the contract has both in scope and counts one as
covered. A switch under no contract is the one item listed as in service with no
cover, also once it was put under a contract by mistake and that coverage removed
outright, with an audit event; and a switch of a model whose LDoS is next June is the
one that the end-of-life report lists as approaching it, in the fiscal year of that
date. A renewal with a period that starts after today is kept as the next term: the
contract keeps its number and its period, its item is covered to the last day of the
next term with nothing written to it, and the next term is withdrawn again. The
contract's period is ended a month ago and its status said to be `renewal_pending`:
it covers still, and the report lists its item under the renewals that are pending
and not as uncovered; said to be `active` again, it has lapsed, covers nothing, and is
found by the filter that the report gives for the lapsed contracts. A second
vendor is given two switches, a virtual machine, a software application and a
service: its portfolio has the four kinds, each with its items, its cost and its
weight, the totals and the four models, and its filter exports the five items. A
purchase request has a line of ten switches, none of which is an item or a component;
six are received and are six items in Delivered that name the line, still no
component, with four still to come, five more are refused, and the receipt is in the
audit trail as one request: the receipt of the line, and the creation of each item.
The other four are received as a count: each is named for its line and its place on
it, and the request says `received` by itself, by the same request. A stack of four is
registered with a monitoring system and an SDN controller, and not a second time with
the first: both registrations are on the stack, none is a registration of its
switches, and each switch says in `group_registrations` what its stack is registered
with; `filter=registration.system:eq:` finds the stack, and among the items the four
switches, while `ne` finds a fifth switch that is in no stack; a registration of that
one, made by mistake, is removed outright, with an audit event. A site that is a draft,
with a draft room and three draft switches in Prod, is in no list, no summary, no
management report, no tree and no coverage report until the drafts are asked for, and
the capacity report has their support weight with its drafts alone; made active, the
site, the room and the items are in every count. Of two switches one is moved to
Archived: it is hidden by default, listed with its state when the archived are asked
for, reached by its HID, and has its creation and its three moves in its history. A
service account that holds View-only reads the lists, the reports and the portfolio of
0.6.0, and is refused each of its twenty-three writes with a `403`, the removal of a
coverage and of a registration among them.
Last, every agreement, contract, coverage, purchase request and line, external
system, registration, capacity line and replacement is exported and imported back
unchanged, as CSV and as JSON, and an export of the items that arrived names the line
of each.

**How hirdir works with the team's other tools**, from 0.9.20, follows, as scenarios S66,
S67, S69 and S72 have it, each in small. An external system of each level is made. The
general one shows on nothing and takes no registration. The linked one gives a site its
link, with the ID that was entered for the site encoded for an address. The box of the
registered one is selected on two switches that stand alone and on a stack of two, and a
member of the stack has no box and names its stack. A service account that holds View-only
then reads the bundle for that system through nginx: the three records and no other, each
with the status of its registration, and the switch in a site with no code with no site,
which `GET /exports/netops/left-out` names. `hirdir export --format netops` writes the
same bundle with `--audience`, names the site on its error output, and writes the whole
bundle to a file without it. The contract's own checker is not in the package:
`make check` runs it on the bundles of the examples. Then the tool reports, in the mode
`update`: a file of items with a host that hirdir has not got, which is `unmatched` and
makes no item, and a file of device groups with the members it saw, one of them another
switch than the one on record. The same file an hour later changes no version, and a
box that was cleared stays cleared. What is made leaves a row in `external_ids` and in
`observed_members` for the reset to clear.

The examples are imported into an inventory that does not hold them, and the checks
that follow make records of the same names by hand. So the pass takes a backup before
the import and restores it afterwards, with `hirdir admin backup` and `hirdir admin
restore`. In between, with the examples and the records above still loaded, `hirdir
admin reset` is tried as an operator would use it: it must refuse while the service
runs, change nothing without the word `reset`, and then clear every table of the
inventory, those of the replacements, groups, members, networks and addresses, of the
regions, sites, locations, contacts, assignments and members of owners, of the
agreements, contracts, coverage, purchase requests and lines, external systems,
registrations, capacity lines, the IDs of records in other systems and the members seen
of a stack, and of the contacts of contracts, the targets of capacity lines, the records
of the capacity balance and the renewal alerts that were seen among them, each of which holds rows before and none after, and keep the
accounts and, from 0.9.18, the lists of countries and states, every row as it was;
`hirdir admin load-examples` then loads every file of the examples but those two
lists. The examples hold no line that multiplies and nobody has seen the alert, so
two records of 0.7.0 are made beside them for the reset to find: a line of tools that
multiplies the network engineers of the examples by one and a half, which counts 1.5
units more under tools, and the alert as this Admin has seen it, which is then not
shown to them again that day. The record of the balance is the one the service made
when it started.

**The capacity balance**, scenarios S39 and S40, is worked after that, where the
inventory holds four items made by hand and no capacity line, because the report is of
the whole installation and takes no filter. One more item is given the support weight
that brings the inventory to 2,400, and the eight active lines of the worked example
on the [data model](data-model.md#capacity-balance) page are entered: the report must
give 8 units of infrastructure demand and 2 of other work, a demand of 10, a supply of
9 by category, a balance of -1 and a coverage of 90%, with two thirds of the supply
the team's own. The services line is added as a draft: without the drafts nothing
moves, and with them the supply is 10, the balance zero and the coverage 100%. The
professional services line is given a last day that is past, and drops out of the
supply in both views. The lines and the item are then retired, and the report is as
it was.

The client commands of the CLI are run in the container, from the package, while the
examples are loaded: `hirdir export` and `hirdir items list` must write the very file
that `POST /exports` gave for the same filter, and `hirdir items show`, `hirdir items
set` for one item and for many, and `hirdir import` with and without `--apply` are
tried, with the exit codes for a rejected row and for no session. `hirdir groups show`
must name a stack of the examples with the serial number of the master that is
observed, both masters and its health, `hirdir groups list` must write the file that
`POST /exports` gives, `hirdir items show` must say what a minor item has from the item
it is in, `hirdir report summary` must count what `GET /reports/summary` counts, by
owner and by health, and print the health and no money, `hirdir report management`
must give what `GET /reports/management` gives and print the money and no health, and
`hirdir report duplicates` must list the address that two virtual machines of the
examples hold by mistake, and not the one that two routers share. `hirdir geography
tree` must print the places of the examples, each beneath what it is in, with the
items and components that `GET /geography/tree` counts, and with `--root`,
`--no-locations` and `--include-drafts` one region with its sites, the draft among
them; `hirdir locations show` must take a room by its path and print each contact, the
shipping address and the instructions with the level they came from; `hirdir regions
list` must write the file that `POST /exports` gives; `hirdir sites move` must give a
site another region and say its new path, as one change that is audited as made
through the command line, and exit with 4 for a site that there is not; and `hirdir
report management` with no `--by` must be by site. Of what 0.6.0 added: `hirdir
agreements list`, `contracts list`, `purchases list`, `systems list`, `registrations
list` and `capacity list` must each write the file that `POST /exports` gives;
`hirdir contracts show` must take a contract by its number and mark what it has from
its agreement; `hirdir contracts cover` must say how many items a filter would put
under a contract and change nothing until `--apply`, cover them with it, and exit
with 5 when they are covered already; `hirdir contracts set` must roll the contract
that stands by itself into an agreement, as one change that is audited as made
through the command line, and take it out again; `hirdir contracts renew` must give
it a new number, period, purchase reference and cost, say how many items follow,
leave those items unwritten and keep the earlier term, and exit with 4 when it is
given neither a number nor a period; with a period that begins after today it must
keep the renewal as the next term, which `hirdir contracts show` prints, and
`--withdraw` must take it back; `hirdir agreements renew` must do the same for an
agreement; `hirdir purchases show` must print a request
with its lines and what is still to come, and `hirdir purchases receive` make the
items that arrived on a line, where and when it is told, exit with 4 for more
than is still to come, and with `--count` make the rest of a line as items named for
it; `hirdir vendors portfolio` must print what the portfolio
answers and, as CSV or JSON, write the items of the vendor with their cover; and
`hirdir report coverage`, `end-of-life`, `replacements` and `capacity` must give what
the reports of the API give at that moment, as JSON and as tables, the coverage
report with its seven counts, the lapsed contracts and each of its sections. They are pointed at
the service itself, past nginx, because the test site's certificate is a throwaway
that no client should be told to trust.

**The previous release** is the package named by `PREVIOUS_DEB`. Left unset, it is the
`hirdir_*_amd64.deb` in `dist/` with the highest version below the one under test, so
keeping each release's package in `dist/` is all it takes. When none is found, the two
upgrade passes are skipped: the run prints a `SKIP` line that says no upgrade was
tested and how to test it, and goes on with the fresh install. Run by hand with
`--fresh`, the script makes the fresh pass alone and says the same.

Every check prints a line that starts with `PASS`, `FAIL` or `SKIP`, each pass ends
with its counts, and the run ends with the counts of all three and every `FAIL` and
`SKIP` line once more. A pass that stops before its counts, at a command that fails,
ends with a `FAIL` line that names the command. `systemd-nspawn` is available on the build host as an
alternative runner for the same script.

### Timing at scale

The response target in [requirements.md](requirements.md#qualities) is held against a
fixture of the size the target names. `make fixture` runs `scripts/seed_fixture.py`,
which fills `fixture-data/`, a folder of its own that git ignores, with a database at
the newest schema and 50,000 fictional items: 15,000 major items that are not phones,
22,000 phones, and 13,000 power supplies, modules, line cards and optics in them. Beside
them are a catalog of some three hundred models of six makers, regions, sites and their
locations, owners and operators, 360 stacks, firewall clusters and wireless controller
domains, 24 agreements and 320 contracts in every status, and the coverage of most
major items: some under two contracts, some ended, some ended because the item left
service and marked so. Some items are in Pending-Removal, Released and Archived, and
some are retired. Many of the items bought in the last two years arrived on the lines
of purchase requests, and a few of those are of another model than their line's, as
0.6.0 let in. What 0.7.0 added is there too: some of the older models are not to be
renewed, and some 470 items say otherwise of themselves; a few contracts in agreements
are marked to end with their term, and a few that share an agreement's period still
say their renewal is pending or that they have expired, so are to review; and the
operations team has 24 capacity lines, by region and by site, three of them lines that
multiply, two drafts and one that has ended, with the balance recorded for each of the
last four weeks. What 0.8.0 added is there as well: eight invented carriers, each with
an account manager and a repair desk, and 2,000 circuits across the sites, the larger
sites having more: internet, MPLS and voice with their far end in the carrier's
network, and point-to-point, dark fiber and wavelengths to another site of the same
part of the world. Most have one or two cost lines, some were repriced this year and
some have a credit for months of it; some 270 have another carrier for the local loop
or a cross-connect, which bills a line of its own; most have a router at an end; a few
are drafts on order, some were disconnected, some are to be disconnected soon, and
about a hundred are retired. Some 300 have a weight of their own, a few name a contact
of their own, and 37 groups hold them, one of them retired. Since 0.9.18 the MPLS
circuits that end in the carrier's network name it on their Z side, the private network
of each of their two carriers, a circuit group of the kind network, and a fifth of the
circuits between two sites have the Z side installed some days after the A side (P-320).
Three regions, some 35
sites and some 20 main rooms have a support weight of their own, and a few models came
in without theirs. The six weights of the settings are left at their defaults: the
timing sets them in runs of their own. The fixture has an Admin account beside the
one that reads, to set them and to check what is kept. It takes about a minute and a
half. `--items` makes a smaller one of the same shape, and a folder that the script
did not make is left alone.

Since 0.9.20 1,500 of its devices are registered with a monitoring system, so that the
bundle written for one system is timed (P-352).

The fixture is for timing and bypasses the rules. What there are few of, the circuits
and their parts among them, is made through `hirdir.domain`; the items, their tags,
addresses and coverage are written in bulk, as
rows that an import of the same inventory would have written, with an audit event for
each. Dates are counted from the day it is made, so what has lapsed and what is pending
renewal is so on that day. The folder also holds `fixture.json`, which says what is in
it and the accounts to sign in with, and a `config.toml`, so that
`HIRDIR_CONFIG=fixture-data/config.toml uv run hirdir admin serve --dev` serves it on
127.0.0.1:8726.

`make time-filters` runs `scripts/time_filters.py`. It builds the application with
`create_app` on the fixture, in its own process, and asks it through a test client for
the first page the grid asks for, 100 items with the total counted, under each of the
filters and sorts that the coverage of 0.6.0 added and those of 0.6.1, the contracts
that still count an item out of service and the items on a line of another model,
beside the list with no filter; the flag not to renew in force, `effective.do_not_renew`;
the first page of the contract list, with no filter, `to_review` and `renewal_overdue`;
the coverage report, whole, narrowed to a region and a page of a section, the renewal
worklist, whole and a page of a section, and the renewal alert, each of the three
worked out anew, with every kept answer dropped (`hirdir.io.kept.drop()`) before each
run and outside what is timed, and kept, asked again unchanged. Of 0.8.0 it asks for
the first page of the circuit grid, 100 circuits with the fields the grid asks for,
their carriers and groups among them, with no filter and under `location:within:`,
`billed_by`, `effective.down_mbps:lt:`, `in_service:eq:true` and `monthly_cost:gt:`;
the circuit with the most parts, as its page reads it; the list of circuit groups, and
the largest group with a page of its members; the report of what circuits cost in the
present fiscal year by carrier, site, region and group, whole and narrowed to a region;
the capacity report anew and kept, with none of the six weights of the settings set and
with all six; a Try with a default, a minimum and two staff lines; the grid's first
page, the item list by `-effective.support_weight` and the summary, whole and by
region, with `default_item_weight` and `minimum_item_weight` set and without; and the
check of what is kept, as the Admin, with the four long reports kept and nothing else.
Of 0.9.20 it asks for the bundle for other tools, whole and for the one system of the fixture.
A request timed with settings has them set by the Admin through `PUT /settings/{key}`
before its warm-ups, as a person sets them, and returned to their defaults after its
runs. Each request is asked 15 times after 2
warm-ups, and the median and the 95th percentile are printed, each with the load
average of the host over the minute its runs ended in, because a busy host is slower
than the host can be. `--explain FILE` writes every statement of each request with how
long it took and the plan SQLite made for it, and `--url` asks a server that is running
instead, without the requests anew, whose kept answers are in the other process. The
host is shared, so the timing keeps itself to 3 GiB of memory, `--memory` to say
another, where a run takes a few hundred MB: a request that would take more fails in
its process, before the host runs out. A request that is not answered is printed as
such, with its status and after how long, the others are timed all the same, and the
run ends with the status 1.

`make time-import` runs `scripts/time_import.py`, which holds the import quality of
[requirements.md](requirements.md#qualities) against the fixture: 10,000 rows preview
in under 30 s and apply in under 60 s. It copies the fixture's database into a folder
of its own, which it throws away at the end, makes an account with the Inventory role
in the copy, and serves the copy as `hirdir admin serve --work` does, with uvicorn on
a free port of 127.0.0.1 and the worker that applies imports beside the requests, in
the one process. It makes a
file of 10,000 new switches and access points of the fixture's models, places and
owners, previews it, applies it and asks the job how far it has got until it is
applied, while a person signs in every second. The parts of the apply are timed by
wrapping, in that process only, the parts of `hirdir.io.imports.work_job`: taking the
job, working out the order of the rows, each batch, and the end; the time between two
batches is the pause in which the one writer's place is let go. A sign-in is timed
with nothing else going on first, and each sign-in during the apply is told against
it.

`make time-burst` runs `scripts/time_burst.py` as a module, from the repository. It
times many requests at once against a server started as the acceptance scenarios start
one, with the background work beside it and no ceiling. Each burst is 60, 120, 300 or
1,000 reads of a page of 50 items, `GET /items?limit=50`, sent at once. 0.2 s into a
burst it sends `GET /health/live` and `GET /auth/me`, each alone. It runs every burst
on an empty inventory, then on the examples. For each burst it prints how many were
answered, the median and the slowest answer, the busy answers, and the time of each
quiet request, with the load average. `--give-up` makes each client of a burst give up
after so many seconds, as a page gives up after 30 s. `--sizes` and `--runs` choose the
bursts. What it measured in 0.9.25 is in P-372.

What the target is, and how it is read, is D-165: the median of 15 requests after 2
warm-ups under 300 ms, and the 95th percentile under 600 ms, on this fixture and an
otherwise idle host.

**Measured at 0.6.1.** On the four-core build host, page of 100 with the total
counted, median and 95th percentile in milliseconds, on a quiet host (load average 0.4
to 1.2), before and after the four changes that 0.6.1 made for it:

| Request | 0.6.0 | 0.6.1 |
|---|--:|--:|
| No filter, by name | 645 / 781 | 216 / 377 |
| The grid's first page, major items | 458 / 641 | 173 / 401 |
| `covered:eq:true`, by name | 618 / 794 | 315 / 447 |
| `covered:eq:false`, by `covered_until` | 1124 / 1175 | 473 / 522 |
| `contract_count:gt:1`, by `-contract_count` | 680 / 750 | 414 / 624 |
| No filter, by `contract.number` | 931 / 989 | 331 / 412 |
| `out_of_service_cover:eq:true` | 335 / 431 | 273 / 464 |
| `contract.status:eq:renewal_pending` | 395 / 590 | 256 / 284 |
| `GET /reports/coverage` | 2774 / 3074 | 783 / 915 |

The four changes: a list is counted from its matched rows alone,
`dialect.count_of`, because SQLite leaves out of a statement the joins that nothing in
it reads but not out of a count; a section of the coverage report is counted without
reading a page of it, `listing.count`; blank values sort last by `NULLS LAST` in one
term, so that a value worked out for each row is worked out once; and the agreements of
a page of items are read once. The list with no filter and the grid's first page meet
the target. The coverage filters and the sorts by a coverage column do not, and the
coverage report, which is not a page of the grid, takes most of a second.

**Measured at 0.7.0.** On the same host, median and 95th percentile in milliseconds of
15 runs after 2 warm-ups, with the host otherwise quiet: its load average over the
minute of each request was 1.0 to 1.3, of which about 1 is the timing itself. The
fixture holds what 0.7.0 added, which moves some totals: 1,066 items run out of cover
soon, 484 in service with no cover are not to be renewed and so no gap. The item list,
against 0.6.1:

| Request | 0.6.1 | 0.7.0 |
|---|--:|--:|
| No filter, by name | 216 / 377 | 271 / 454 |
| The grid's first page, major items | 173 / 401 | 180 / 234 |
| `covered:eq:true`, by name | 315 / 447 | 376 / 582 |
| `covered:eq:false`, by `covered_until` | 473 / 522 | 575 / 752 |
| `contract_count:gt:1`, by `-contract_count` | 414 / 624 | 488 / 714 |
| No filter, by `contract.number` | 331 / 412 | 356 / 590 |
| `out_of_service_cover:eq:true` | 273 / 464 | 280 / 487 |
| `contract.status:eq:renewal_pending` | 256 / 284 | 429 / 614 |
| `effective.do_not_renew:eq:true`, by name | | 242 / 259 |
| `covered:eq:false effective.do_not_renew:eq:true`, by name | | 462 / 670 |

The contract list, a page of 100 with the total counted: no filter 137 / 152, 314
contracts; `to_review:eq:true` 27 / 30, 6 of them; `renewal_overdue:eq:true` 35 / 39,
15 of them.

The reports, worked out anew and kept:

| Request | Anew | Kept |
|---|--:|--:|
| `GET /reports/coverage` | 4214 / 4392 | 13 / 15 |
| `GET /reports/coverage`, `location:within:Americas` | 1927 / 2216 | 14 / 16 |
| `GET /reports/coverage`, a page of `uncovered` | 4682 / 4857 | 34 / 37 |
| `GET /reports/renewals` | 203 / 239 | 14 / 15 |
| `GET /reports/renewals`, a page of `ending` | 227 / 299 | 17 / 20 |
| `GET /renewals/alert` | 189 / 467 | 10 / 14 |
| `GET /reports/capacity`, which is not kept | 2470 / 2756 | |

What meets the target: the grid's first page, the list with no filter, the flag not to
renew by itself, every page of the contract list, the renewal worklist and the alert
anew, and every kept answer, which is what each request after the first is given until
a change. The coverage filters and the sorts by a coverage column still do not, and at
0.7.0 they are 3 to 25 per cent slower than at 0.6.1, and `contract.status` by two
thirds: on the fixture as 0.6.1 made it, before what 0.7.0 added, it took 350 / 603 at
0.7.0, and the fixture of 0.7.0 has more items under a renewal pending, 2,417 against
2,048.

The coverage report worked out anew took 4.2 s with the one pass of D-184 as first
built, where 0.6.1 took 0.8 s: one statement of 140 KB that worked out every condition
of every section for each of the 50,000 items, the terms of each contract again for each
coverage of each item, 3.5 s of it. Counted section by section, as it now is, it takes
1432 / 1624 whole, 1819 / 2008 for the page of `uncovered` and 1837 / 2147 narrowed to a
region, with the same answers (load 0.8 to 1.2): still slower than at 0.6.1, for the
sections and the flag not to renew that 0.7.0 adds. What is in force for each contract,
worked out once for a request in a table of its own, which D-184 also says, is not
built: each coverage of each item reads the terms of its contract and its agreement
anew. The capacity balance took 2.5 s, summing the support weight of the inventory four
times; it now takes the whole from the demand of each region, which leaves two sums of
four, 1305 / 1564, with the same answer.

**An import at 0.7.0**, by `make time-import`: 10,000 new items, 1.9 MB of CSV, on a
copy of the fixture, the host's load average 0.9 to 1.4 throughout.

| Step | Took | Quality |
|---|--:|--:|
| Preview | 121.7 s | 30 s |
| Apply, from the request to the job applied | 167.5 s | 60 s |
| of which: taken up by the worker | 0.02 s | |
| the order of the rows worked out | 3.4 s | |
| 200 batches of 50 rows | 140.1 s | |
| 199 pauses of 0.12 s between them | 23.9 s | |
| the end of the job | 0.02 s | |

Both miss their quality. A batch takes 679 ms at the median, 831 ms at the 95th
percentile and 980 ms at the longest, the same at the end of the file as at its start:
a row costs about 13.6 ms to apply and 12.2 ms to preview, whatever has come before it.
The pauses alone are 40 per cent of the minute the apply is given. A preview's copy of
the database takes 0.2 s; the rest is the rows. Profiled over 400 rows, a row sends
about 34 statements, which take some 7 per cent of its time; the rest is Python, half
of it in reading the record back as a file would hold it, to say what the row changes,
which builds the places and the operators in force again for each row.

A sign-in takes 92 ms at the median with nothing else going on, and 124 ms at the 95th
percentile. During the apply 164 sign-ins took 467 ms at the median, 832 ms at the 95th
percentile and 970 ms at the longest: they waited beyond the idle median 374 ms, 740 ms
and 877 ms. A sign-in waits for the batch that holds the one writer to end, so how long
it waits is how long a batch takes, under a second (D-185: "a fraction of a second at
most") only while 50 rows take under a second.

**An import at 0.9.19, each row made cheaper** (P-324), measured while other work shared
the host, so that each number stands beside the load it was taken at and is no
measurement of the quality: S36 and the final timing are run with the host to itself.
Each step was measured on a preview and an apply of 1,000 new items, in one process on
a copy of the fixture, by the processor time of a row and the statements it sends:

| After | Preview, ms a row | statements | Apply, ms a row | statements | Load |
|---|--:|--:|--:|--:|--:|
| 0.9.18 | 15.3 | 38.6 | 16.2 | 41.7 | 6.8 |
| the copy one transaction | 14.6 ¹ | 38.6 | | | 0.9 |
| records read back 50 at a time | 8.1 | 20.8 | 9.0 | 23.9 | 5.7 |
| what a file cannot change held | 7.8 | 15.7 | 8.9 | 19.6 | 7.7 |
| no blank value looked up | 5.7 | 13.7 | 7.3 | 17.6 | 9.5 |
| serial numbers read together for the order, places by HID, one look for a twin | 5.1 | 8.7 | 7.8 | 12.7 | 6.0 |
| no pause where nobody else writes, records read before their batch | 4.4 | 8.7 | 5.8 | 12.7 | 2.9 |
| models, owners and locations read ahead of each batch | 4.2 | 7.7 | 4.9 | 8.6 | 5.7 |
| the writer's place not taken again | 3.7 | 6.7 | 4.1 | 7.5 | 6.2 |
| the read a row is compared with, two statements built once | 3.3 | 6.5 | 3.8 | 7.4 | 8.0 |
| the items of a batch's serial numbers read ahead of it, on a quiet host | 3.0 | 5.6 | 3.5 | 6.4 | 1.3 |

¹ The time of the whole row, not its processor time alone, against 17.1 ms for 0.9.18
on the same quiet host: the copy that stored each row by itself waited on the disk.

Until the step that ends the pause, an apply also left the writer's place free for
0.12 s after every batch, 2.3 s in 1,000 rows, which its processor time does not show.
A file of 1,000 updates by HID, `hid,comments`, went from 27.0 ms a row and 62.6
statements to 2.4 ms and 5.6 to preview, and from 25.5 ms to 2.2 ms to apply. Every row
of both files, and every audit event, came out as 0.9.18 made them.

What a new item's row costs now, profiled over a preview of 10,000: its record and its
audit event stored by the session, one after the other, a third of the time; finding
its record, an eighth; the look for a twin of its serial number or asset tag, a tenth;
its savepoint, a tenth; reading the batch back, an eighth; SQLite itself, a tenth of the
whole. A row sends six or seven statements: its savepoint and the end of it, the find,
the look for a twin, and the two inserts.

`make time-import`, 10,000 new items, the two run one after the other on the shared
host:

| | 0.9.18, load 5.1 to 5.5 | 0.9.19, load 7.7 to 9.4 |
|---|--:|--:|
| Preview | 209.4 s | 44.2 s |
| Apply, from the request to the job applied | 227.3 s | 73.0 s |
| the order of the rows | 4.5 s | 1.5 s |
| 200 batches | 198.5 s, median 941 ms | 69.7 s, median 343 ms |
| 199 pauses between them | 24.1 s | 1.7 s, the longest 98 ms |
| a sign-in with nothing going on, median | 239 ms | 227 ms |
| what a sign-in waited during the apply, median / 95th / longest | 799 / 1210 / 2200 ms | 196 / 499 / 525 ms |

With the last step, a preview of more than a hundred rows worked in the background
(P-325), and the host quiet but for the timing itself, load 1.0 to 1.4, two runs: the
preview 28.6 s and 30.6 s from the request to the job previewed, the request answered
in 1.1 s; the apply 40.7 s and 40.2 s, its 200 batches 187 and 190 ms at the median and
252 and 265 ms at the 95th percentile, the 199 pauses 0.4 s in all; a sign-in 85 ms
with nothing going on, and during the apply it waited 138 and 141 ms beyond that at the
median, 281 and 290 ms at the 95th percentile and 324 and 290 ms at the longest. The
preview stands at its 30 s, and the apply well within its minute.

**Measured at 0.8.0.** On the same host, median and 95th percentile in milliseconds of
15 runs after 2 warm-ups, with the host otherwise quiet: its load average over the
minute of each request was 0.9 to 1.5, of which about 1 is the timing itself. The
requests of 0.7.0 were timed first on the fixture as 0.7.0 made it, and then on the
fixture of 0.8.0, with its circuits and the weights of places. The item list:

| Request | 0.7.0 | 0.8.0, fixture of 0.7.0 | 0.8.0 |
|---|--:|--:|--:|
| No filter, by name | 271 / 454 | 257 / 480 | 237 / 478 |
| The grid's first page, major items | 180 / 234 | 182 / 198 | 184 / 221 |
| `covered:eq:true`, by name | 376 / 582 | 394 / 435 | 401 / 810 |
| `covered:eq:false`, by `covered_until` | 575 / 752 | 565 / 896 | 555 / 806 |
| `contract_count:gt:1`, by `-contract_count` | 488 / 714 | 496 / 596 | 493 / 720 |
| No filter, by `contract.number` | 356 / 590 | 367 / 645 | 359 / 438 |
| `out_of_service_cover:eq:true` | 280 / 487 | 334 / 523 | 308 / 369 |
| `contract.status:eq:renewal_pending` | 429 / 614 | 415 / 654 | 412 / 702 |
| `effective.do_not_renew:eq:true`, by name | 242 / 259 | 268 / 565 | 250 / 333 |
| `covered:eq:false effective.do_not_renew:eq:true`, by name | 462 / 670 | 494 / 732 | 482 / 778 |

Neither 0.8.0 nor its circuits move any of them at the median by more than a fifth, most
by less than a tenth, either way; the 95th percentile moves as the slowest of fifteen
runs does. The contract list:
no filter 144 / 192, `to_review:eq:true` 29 / 33, `renewal_overdue:eq:true` 37 / 43.
The reports that are kept, worked out anew and kept:

| Request | Anew | Kept |
|---|--:|--:|
| `GET /reports/coverage` | 1414 / 1504 | 14 / 17 |
| `GET /reports/coverage`, `location:within:Americas` | 1888 / 2006 | 14 / 15 |
| `GET /reports/coverage`, a page of `uncovered` | 1895 / 2057 | 37 / 49 |
| `GET /reports/renewals` | 199 / 220 | 16 / 17 |
| `GET /reports/renewals`, a page of `ending` | 237 / 617 | 17 / 20 |
| `GET /renewals/alert` | 208 / 251 | 10 / 11 |
| `GET /reports/capacity` | 2418 / 2683 | 11 / 12 |
| `GET /reports/capacity`, the six weights set | 2512 / 2744 | 9 / 10 |

What 0.8.0 adds, on its fixture: a page is 100 circuits with the fields the circuit grid
asks for, and the total counted.

| Request | Median / p95 | Answered |
|---|--:|--:|
| Circuits, no filter, by name | 96 / 118 | 1,831 |
| `location:within:Americas`, by name | 118 / 428 | 665 |
| `billed_by:eq:`, the carrier that bills the most, by name | 125 / 173 | 714 |
| `effective.down_mbps:lt:200`, by name | 94 / 400 | 791 |
| `in_service:eq:true`, by name | 94 / 113 | 1,785 |
| `monthly_cost:gt:2000`, by name | 111 / 151 | 922 |
| `monthly_cost:gt:2000`, by `-monthly_cost` | 129 / 203 | 922 |
| No filter, by `-monthly_cost` | 172 / 546 | 1,831 |
| `GET /circuits/{hid}`, with its parts and contacts | 23 / 27 | |
| `GET /circuit-groups` | 187 / 573 | 36 |
| `GET /circuit-groups/{hid}`, the largest | 24 / 31 | 171 circuits |
| `GET /circuit-groups/{hid}/members`, a page of it | 24 / 29 | 171 |
| `GET /reports/circuit-costs` by carrier | 269 / 679 | 8 rows |
| by site | 301 / 701 | 120 rows |
| by region | 324 / 693 | 15 rows |
| by group | 267 / 666 | 38 rows |
| any of the four, `location:within:Americas`, with the joins | 105 to 124 / 352 to 394 | 675 circuits |
| `POST /reports/capacity/try`, a default, a minimum and two staff lines, the balance in force kept | 2480 / 2961 | |
| `POST /kept-answers/check`, the four long reports kept | 4299 / 4599 | 4, none differed |

The weight in force, with `default_item_weight` and `minimum_item_weight` set against
the same requests with neither: the grid's first page 200 / 280 and 176 / 209; the item
list by `-effective.support_weight` 259 / 604 and 273 / 628; `GET /reports/summary`
2514 / 2597 and 2468 / 2576, and by region 4119 / 4386 and 3952 / 4345. The default and
the minimum cost nothing that can be told from one run to another. With all six set,
the capacity report anew takes 2512 / 2744 against 2418 / 2683, counts 1,984 items, 85
sites and 1,516 circuits at a default, and raises 17,145 items, the phones, to the
minimum.

Every page of the circuit grid meets the target, and the record of a circuit and of a
group, and the list of groups. The report of what circuits cost, whole, does not: over
300 ms at the median by site and by region, and over 600 ms at the 95th percentile by
each of the four. Narrowed by a filter that names a place, it was not answered when the
timing began: `circuit_costs` read the filter without the joins of the circuit list, so
each place the filter named was a cross join, which neither narrowed the circuits nor
counted each once. On the fixture the process grew past 6 GB before the kernel stopped
it; on a small database it answered, with each circuit counted several times over. That
was a defect and not a matter of speed, and it is put right in 0.8.0: read with the
joins, as the list of circuits reads it, the four take 105 to 124 ms at the median and
352 to 394 ms at the 95th percentile, and count the 675 circuits of the region.

The capacity report anew was slower than at 0.7.0 when the timing began, 2.4 s against
1.3 s: each of its two views read the items twice, for the sums by region, 0.6 s, and,
since 0.8.0, for the items at a default or raised to the minimum (P-155), 0.5 s. It
reads them once again, as at 0.7.0, where no default or minimum of an item's weight is
set, since none can then be either; that was not timed again. With one set it reads
them twice. It is kept now (P-157), and given in 10 ms to every request after the
first. A Try worked out the balance in force and the balance tried, eight passes over
the items, 5.0 s; the balance in force is what the report answers, and taken from the
kept answer, as 0.8.0 now takes it, a Try takes 2480 / 2961. The check of what is kept
works out the four long reports anew one after another, 4.3 s.

**Left for the timing of 1.0.0**, with what each costs now:

- The coverage report anew, 1.4 s whole and 1.9 s narrowed to a region, counted
  section by section. Under a second needs what D-184 says of the terms of each
  contract, worked out once for a request and read by every item.
- The capacity report anew with an item's default or minimum set, 2.5 s: four passes
  over the items, two of them to count what is at a default or raised, which the pass
  of the sums could count. Kept, it is 10 ms, and it is worked out at midnight and at
  start.
- A Try, 2.5 s with the balance in force taken from the kept report: the balance tried
  is worked out each time and never kept, so it costs what the report does anew.
- The check of what is kept, 4.3 s with the four long reports kept: the sum of them
  anew.
- The summary, 2.5 s whole and 4.0 s by region: four passes over the items, each 0.5 to
  0.7 s, the stacks and clusters of each worked out again.
- The report of what circuits cost, whole: 267 to 324 ms at the median and 666 to 701
  ms at the 95th percentile. Every circuit of the year and its lines are read and
  counted in Python.
- The list of circuit groups, 187 / 573 for 36 groups: three counts for each group.
- An import of 10,000 rows, not timed again at 0.8.0: 122 s to preview and 168 s to
  apply at 0.7.0, against 30 s and 60 s. The apply cannot meet the minute while a row
  costs 13.6 ms: after the pauses, 23.9 s, and the order of the rows, 3.4 s, a row
  would have to take under 3.3 ms. What a row reads, the record in its file shape and
  the places and operators in force, would have to be read for a batch at once, or for
  the file, as the order of the rows already is (P-143). A batch of 50 rows at 13.6 ms
  is also how long a sign-in waits behind it, up to 0.9 s.
- Each filter is worked out twice, once for the count and once for the page: 60 to 170
  ms each for the coverage filters at 0.6.1. Counting and paging one set of matched
  rows needs `listing.page` made anew.
- Shaping a page of 100 items in Python takes about 95 ms. A page of 100 contracts
  takes 137 ms against 27 ms for a page of 6, most of it shaping.
- The coverage columns cost much for each row: `covered` over every item takes 80 ms,
  against 14 ms for a bare test. What is in force for a contract would have to be held
  where it is read, or worked out once for a request, as for the report.
- The sort by name calls a Python function for each row; a column of the folded name,
  with an index, would not.
- About one run in fifteen is some 200 ms slower, which looks like the collector of
  Python's memory: the 95th percentile of 15 runs is the slowest of them, so it is that
  run. At 0.7.0 the alert anew shows it, 189 ms at the median and 467 ms at the 95th;
  at 0.8.0 a page of circuits in a region, 118 ms and 428 ms.

A run on a host that other work shares is not a measurement: S36 at 1.0.0 is run with
the host to itself.

**Measured at 0.9.19: the item list (P-326).** Two changes, with every answer as it
was, page for page and total for total, and the coverage report's, the renewal
worklist's and a vendor's portfolio with them, which read the same fields:

- What is in force for each contract today, its term, its status, its number, the day
  its period starts and the last day that is known of it, is worked out once for a
  statement, in a table of the statement's own, `contract_today`
  (`contracts.HELD_TODAY`), from the contract and its agreement, and every coverage of
  every item reads it there, as D-166 and D-184 say of the coverage report; before, each
  coverage of each item worked them out again, some twenty look-ups of its agreement
  each. A test of an item, `covered`, `out_of_service_cover`, and one of several,
  `contract.*` and `out_of_service_contract.*`, is asked as one set of the items that
  have such a coverage, `items.hid IN (...)`, which the database works out once for the
  statement and looks each item up in. A value of an item, `contract_count`,
  `covered_until`, and the least status and number that a sort by `contract.status`,
  `contract.number` or `out_of_service_contract.number` reads, is read from a table of
  its own for each, one row to an item that has such a coverage, so that a statement
  works out only those it reads. SQLite works each table out once (`MATERIALIZED`, by
  `dialect.materialized`) and builds an index of its own for the look-ups;
  PostgreSQL plans them as it will. None of it is a record or kept.
- The records a filter matches are matched once, with what each is sorted by, and the
  page and the total are read from them in one statement (`listing.page`), where the
  filter was worked out twice, for the count and for the page. A page with nothing on
  it past the first record counts them by itself.

The statements of `listing.page` alone, in milliseconds of processor time, median of 7
after one (the harness of lane G; the host shared with the other lanes of 0.9.19, 1 to
3 of its 4 cores busy with other work):

| Request | Before | After | Matched |
|---|--:|--:|--:|
| No filter, by name | 118, 131 | 73, 84 | 47,110 |
| `is_major:eq:true`, by name (the grid's first page) | 72, 72 | 51, 52 | 34,778 |
| `covered:eq:true`, by name | 284, 299 | 105, 99 | 15,140 |
| `covered:eq:true`, by `covered_until` | 385, 378 | 146, 159 | 15,140 |
| `covered:eq:false`, by name | 345, 344 | 123, 136 | 31,970 |
| `covered:eq:false`, by `covered_until` | 431, 446 | 190, 170 | 31,970 |
| `contract_count:gt:1`, by name | 277, 293 | 88, 96 | 592 |
| `contract_count:gt:1`, by `-contract_count` | 359, 353 | 91, 99 | 592 |
| No filter, by `-contract_count` | 219, 237 | 123, 152 | 47,110 |
| `out_of_service_cover:eq:true`, by name | 171, 175 | 81, 84 | 1,258 |
| `out_of_service_contract.number:eq:<one>`, by name | 545, 523 | 19, 19 | 37 |
| `out_of_service_contract.number:eq:<one>`, by it | 590, 595 | 47, 47 | 37 |
| No filter, by `out_of_service_contract.number` | 144, 143 | 106, 103 | 47,110 |
| `out_of_service_contract.hid:eq:<one>`, by name | 216, 213 | 18, 19 | 37 |
| `contract.number:eq:<one>`, by name | 282, 320 | 16, 15 | 364 |
| `contract.number:eq:<one>`, by `contract.number` | 344, 348 | 59, 51 | 364 |
| No filter, by `contract.number` | 253, 237 | 123, 117 | 47,110 |
| `contract.status:eq:renewal_pending`, by name | 304, 305 | 30, 27 | 2,421 |
| `purchase_line_mismatch:eq:true`, by name | 68, 71 | 37, 39 | 121 |
| `effective.do_not_renew:eq:true`, by name | 128, 131 | 73, 68 | 2,134 |
| `covered:eq:false effective.do_not_renew:eq:true`, by name | 360, 349 | 130, 123 | 1,629 |
| No filter, by `-effective.support_weight` | 125, 125 | 85, 92 | 47,110 |

The requests of `make time-filters`, from the request to the last byte of the answer,
median and 95th percentile of 15 runs after 2 warm-ups, two runs before and two after,
one after the other, with the load average of the host over the minute of each in
brackets. The other lanes of 0.9.19 were running their tests: the load average was 6.6
to 9.4 on 4 cores, and a request before took a quarter to a half longer at the median
than the same request timed on the idle host at the start of 0.9.19 (P-326), so the two
columns are to be read against each other and not against D-165, which the timing
alone on the host holds them to:

| Request | Before | After | Answered |
|---|--:|--:|--:|
| no filter, by name | 279 / 396 (6.65); 294 / 702 (6.61) | 212 / 284 (6.99); 276 / 396 (9.12) | 47,110 |
| is_major:eq:true, by name (the grid's first page) | 205 / 489 (6.68); 233 / 643 (6.64) | 224 / 633 (7.15); 237 / 651 (9.27) | 34,778 |
| covered:eq:true, by name | 463 / 816 (6.71); 488 / 1016 (6.85) | 316 / 829 (7.06); 311 / 638 (9.41) | 15,140 |
| covered:eq:true, by covered_until | 599 / 676 (6.70); 847 / 1072 (7.04) | 369 / 502 (6.97); 317 / 542 (9.14) | 15,140 |
| covered:eq:false, by name | 562 / 1016 (6.68); 721 / 970 (7.47) | 400 / 790 (6.90); 345 / 710 (9.05) | 31,970 |
| covered:eq:false, by covered_until | 678 / 996 (6.65); 767 / 1059 (7.63) | 431 / 799 (6.91); 486 / 970 (8.89) | 31,970 |
| contract_count:gt:1, by name | 505 / 836 (6.63); 675 / 868 (8.16) | 341 / 597 (6.76); 286 / 706 (8.82) | 592 |
| contract_count:gt:1, by -contract_count | 786 / 1362 (7.06); 596 / 1119 (8.29) | 292 / 420 (6.78); 266 / 357 (8.75) | 592 |
| no filter, by -contract_count | 503 / 809 (7.20); 420 / 524 (8.19) | 316 / 576 (6.64); 422 / 874 (8.64) | 47,110 |
| out_of_service_cover:eq:true, by name | 375 / 735 (7.09); 383 / 557 (7.85) | 320 / 742 (6.70); 277 / 667 (8.59) | 1,258 |
| out_of_service_contract.number:eq:&lt;one&gt;, by name | 753 / 1334 (7.31); 728 / 969 (7.88) | 100 / 161 (6.70); 81 / 123 (8.59) | 37 |
| out_of_service_contract.number:eq:&lt;one&gt;, by out_of_service_contract.number | 831 / 1093 (7.54); 741 / 949 (7.84) | 121 / 272 (6.70); 152 / 253 (8.70) | 37 |
| no filter, by out_of_service_contract.number | 371 / 651 (7.30); 311 / 748 (7.69) | 304 / 664 (6.82); 310 / 821 (8.56) | 47,110 |
| out_of_service_contract.hid:eq:&lt;one&gt;, by name | 314 / 413 (7.28); 394 / 654 (7.88) | 85 / 209 (6.82); 114 / 173 (8.56) | 37 |
| contract.number:eq:&lt;one&gt;, by name | 464 / 979 (7.40); 544 / 988 (7.67) | 143 / 170 (6.82); 187 / 291 (8.52) | 364 |
| contract.number:eq:&lt;one&gt;, by contract.number | 568 / 705 (7.33); 643 / 858 (7.49) | 205 / 343 (6.83); 205 / 376 (8.40) | 364 |
| no filter, by contract.number | 431 / 889 (7.23); 534 / 911 (7.49) | 348 / 830 (6.86); 349 / 1029 (8.20) | 47,110 |
| contract.status:eq:renewal_pending, by name | 534 / 933 (7.27); 542 / 811 (7.50) | 240 / 956 (6.79); 179 / 596 (8.11) | 2,421 |
| purchase_line_mismatch:eq:true, by name | 261 / 623 (7.33); 228 / 629 (7.62) | 235 / 265 (6.79); 209 / 334 (8.11) | 121 |
| effective.do_not_renew:eq:true, by name | 333 / 730 (7.47); 416 / 667 (7.73) | 252 / 625 (6.81); 327 / 801 (7.86) | 2,134 |
| covered:eq:false effective.do_not_renew:eq:true, by name | 534 / 612 (7.17); 804 / 1279 (7.81) | 286 / 580 (6.74); 403 / 675 (7.71) | 1,629 |
| contracts, no filter | 186 / 330 (7.07); 278 / 402 (8.30) | 192 / 254 (7.00); 290 / 405 (7.57) | 314 |
| contracts, to_review:eq:true | 33 / 64 (7.07); 34 / 68 (8.30) | 32 / 63 (7.00); 29 / 34 (7.57) | 6 |
| contracts, renewal_overdue:eq:true | 37 / 79 (7.07); 38 / 106 (8.30) | 46 / 77 (7.00); 44 / 95 (7.57) | 15 |
| is_major:eq:true, by name (the grid's first page), no weight set | 253 / 346 (7.23); 314 / 1083 (8.42) | 203 / 598 (6.92); 281 / 780 (7.60) | 34,778 |
| no filter, by -effective.support_weight, no weight set | 344 / 815 (7.13); 349 / 499 (8.31) | 314 / 618 (6.85); 261 / 584 (7.56) | 47,110 |
| is_major:eq:true, by name (the grid's first page), the item weights set | 220 / 271 (7.04); 331 / 652 (8.52) | 211 / 246 (6.78); 183 / 239 (7.35) | 34,778 |
| no filter, by -effective.support_weight, the item weights set | 313 / 658 (7.11); 449 / 679 (8.99) | 264 / 653 (6.64); 245 / 584 (7.08) | 47,110 |

The coverage report reads the same fields, and is faster with them, with the same
counts, on the same host at a load average of 4.8 to 6.0: worked out anew, whole, 1527 /
1825 before and 869 / 975 after; narrowed to a region 2062 / 2173 and 1164 / 1297; a page
of `uncovered` 2021 / 2309 and 1142 / 1931. The renewal worklist and the alert anew, 219
/ 285 and 185 / 228 before, 162 / 226 and 155 / 292 after, move by less than the runs
do. Kept, each is answered as before, in 10 to 35 ms.

What was looked at and left, with what it costs now:

- The sort by name calls the Python function that folds text for each record matched,
  some 15 ms for the 47,110 of the list with no filter. SQLite's own `lower()`, for text
  that is all ASCII, with the test that it is, costs as much. A column of the folded
  name with an index would not, and is a migration.
- The default view leaves out what is archived by the state in force, which reads up
  to three items above each item: some 30 ms of the 50 ms that counting the list with
  no filter takes.
- Each coverage value that a request reads costs some 30 to 60 ms over the 47,110
  items: its table, some 20 to 30 ms, and a look-up of each item in it. A request that
  reads two of them, a filter by one and a sort by another, pays for both.
- SQLite joins the coverages to `contract_today` from the contracts that cover, and
  reads each coverage by the index of its contract. Reading the coverages in their own
  order, as a join that SQLite may not reorder (`CROSS JOIN`) has it, saves some 10 ms
  of a test such as `covered`; PostgreSQL takes no such join with a condition, so it
  would be one more thing that differs between the two.
- Shaping a page of 100 items in Python took some 90 ms of every request, whatever its
  filter: the operators, the groups and the places in force of each item and its
  coverages, read and worked out for the page. The owner chose to make it cheaper for
  every page (P-326), below.

**The shaping of a page, made cheaper (P-326).** What the parts of a page of items read
again, each for itself, is read once while the page is shaped, `shapes.items_out`, and
let go when it is: the memberships of each item in its groups, which each value in
force that an item has from its groups read again, five times for a page; the walk up
from each item, through what it is installed in and what it runs on; what each item has
in force in a field, which the operator in force read again for the location; and one
atlas of the places for the paths, the operators the places give and the locations a
page names. It is the holder that an import of items opens for what a file cannot
change (`domain/held.py`), opened by `held.reading` for the length of the shaping, so
that it is never another request's or another session's; what a row of a file may
change, the groups and the walks, is held only while a page is shaped, which writes
nothing, and inside a run that holds already the run's holder stands with its own
rules. What is in force for each contract that a page's coverages are under is worked
out once for the page (`contracts.Standing`), as `contract_today` is for a statement,
and every coverage under it reads it. The circuits each item is connected to are read
as the columns the page lists, and not as a record of each circuit and each link, where
a page of routers names some hundreds. And what an item answers as its record holds it
is found once and not again for each item. Every answer is as it was, page for page and
report for report.

Shaping alone, `shapes.items_out` of a page of 100 items, in milliseconds of processor
time with the collector of Python's memory held off, median and least of 20, two runs
of each one after the other (2.4 of the host's 4 cores busy with other work):

| Page | Before | After |
|---|--:|--:|
| The grid's first page, `is_major:eq:true` by name | 73.5 / 60.9, 70.7 / 62.6 | 56.1 / 49.2, 59.5 / 57.3 |
| `covered:eq:false`, by `covered_until` | 91.6 / 78.9, 89.4 / 79.1 | 62.9 / 55.1, 64.1 / 54.0 |
| No filter, by `-effective.support_weight` | 86.4 / 76.6, 91.9 / 80.7 | 57.9 / 52.9, 54.5 / 51.3 |

A page sends 33 statements where it sent 41. Whole requests, which the other lanes'
work made too slow to tell apart in wall time, are some 10 to 20 ms cheaper at the
median in processor time: the grid's first page 159 against 142, `covered:eq:false` by
`covered_until` 304 against 289, by `-effective.support_weight` 213 against 196, the
list with no filter 180 against 175, a page of one contract's items 131 against 122
(the same host, one after the other). The rest of what shaping costs is the reading
of the records themselves, a statement for each kind of what an item refers to, and
the shapes made of them.

The slowest of fifteen runs is slower by the collector of Python's memory: the full
collection of the process, which a request sets off once in some ten, takes 140 to
340 ms with the objects of the application's start in it. With those frozen
out of the collector once the application is made (`gc.freeze()` after
`create_app`), on the same host one after the other: `covered:eq:false`, by
`covered_until`, 326 / 726 without and 311 / 371 with; by
`-effective.support_weight` with the item weights set 260 / 650 and 255 / 288; the
list with no filter 211 / 285 and 199 / 224 (load average 1.4 to 2.2). So `hirdir admin
serve` and `hirdir admin work` do it once the application, or the background work, is
made, and before the first request or job (`hirdir.memory.settle`), and the timing does
the same; the tests, which make many applications, do not. And an answer is compressed
at gzip's level 6, where the middleware's own is 9: a page of 100 items is some 500 KB
of JSON, which level 9 compresses in 10 to 12 ms, and level 6 in 5 to 8 ms, 3 per cent
larger.

**Measured at 0.9.19, alone on the host** (S36, P-143), the release as built, on the
four-core build host with nothing else running, after every change above and the
collector settled as the server settles it (`hirdir.memory.settle`).

`make time-import`, 10,000 new items, load 1.0 to 1.4:

| | Start of 0.9.19 | 0.9.19 | Quality |
|---|--:|--:|--:|
| Preview, from the request to the job previewed | 169.8 s | 27.2 s | 30 s |
| the request answered | | 0.95 s | |
| Apply, from the request to the job applied | 183.4 s | 36.4 s | 60 s |
| the order of the rows | 3.4 s | 0.8 s | |
| 200 batches, median / 95th percentile | 770 / 862 ms | 165 / 241 ms | |
| 199 pauses between them | 23.9 s | 0.4 s | |
| a sign-in with nothing going on, median | 83 ms | 90 ms | |
| what a sign-in waited during the apply, median / 95th / longest | 387 / 774 / 1197 ms | 131 / 270 / 342 ms | |

Both meet their quality. Of the 3.6 s between the preview of the first round, 30.8 s,
and this one, the new item and its event stored together save some 1 s, as measured on
1,000 rows; the rest was not measured apart, and is most likely the collector, settled
in this run and not in the first.

`make time-filters`, the item list, a page of 100 with the total counted, median and
95th percentile in milliseconds of 15 runs after 2 warm-ups, load 1.0 to 1.2:

| Request | Start of 0.9.19 | 0.9.19 |
|---|--:|--:|
| no filter, by name | 218 / 231 | 168 / 218 |
| is_major:eq:true, by name (the grid's first page) | 182 / 443 | 150 / 174 |
| covered:eq:true, by name | 385 / 664 | 194 / 251 |
| covered:eq:true, by covered_until | 508 / 559 | 236 / 313 |
| covered:eq:false, by name | 455 / 546 | 224 / 238 |
| covered:eq:false, by covered_until | 534 / 806 | 278 / 321 |
| contract_count:gt:1, by name | 404 / 666 | 202 / 281 |
| contract_count:gt:1, by -contract_count | 484 / 764 | 208 / 242 |
| no filter, by -contract_count | 357 / 393 | 237 / 318 |
| out_of_service_cover:eq:true, by name | 277 / 549 | 181 / 266 |
| out_of_service_contract.number:eq:one, by name | 576 / 674 | 70 / 80 |
| out_of_service_contract.number:eq:one, by out_of_service_contract.number | 636 / 677 | 100 / 152 |
| no filter, by out_of_service_contract.number | 239 / 520 | 207 / 260 |
| out_of_service_contract.hid:eq:one, by name | 256 / 348 | 69 / 85 |
| contract.number:eq:one, by name | 392 / 659 | 113 / 188 |
| contract.number:eq:one, by contract.number | 447 / 505 | 148 / 208 |
| no filter, by contract.number | 349 / 620 | 221 / 276 |
| contract.status:eq:renewal_pending, by name | 394 / 752 | 124 / 187 |
| purchase_line_mismatch:eq:true, by name | 187 / 514 | 141 / 216 |
| effective.do_not_renew:eq:true, by name | 256 / 313 | 186 / 263 |
| covered:eq:false effective.do_not_renew:eq:true, by name | 475 / 783 | 227 / 316 |
| is_major:eq:true, by name (the grid's first page), no weight set | 174 / 502 | 145 / 305 |
| no filter, by -effective.support_weight, no weight set | 266 / 602 | 180 / 312 |
| is_major:eq:true, by name (the grid's first page), the item weights set | 166 / 187 | 144 / 162 |
| no filter, by -effective.support_weight, the item weights set | 254 / 560 | 177 / 351 |

Every one meets the target of D-165, where 15 did not at the start of 0.9.19; the
slowest at the median is 278 ms and at the 95th percentile 351 ms. The contract list:
138 / 206, 30 / 49 and 40 / 45. Worked out anew, the coverage report takes 832 / 946
ms whole, 1141 / 1415 by region and 1023 / 1062 for the page of `uncovered`, against
1379, 1868 and 1779 ms at the start; kept, each takes 11 to 29 ms. The summary anew,
1.6 s whole and 2.7 s by region, the capacity report anew, 0.9 s, or 1.6 s with the six
weights set, and the check of what is kept, 1.9 s, are long reports, which the second
process works out ahead (P-275) and the server gives as kept; they are not pages of the
grid, and stay as they were.

**The walks of the item list, for SQLite 3.54.1 (P-343).** SQLite allows an expression a
depth of 1,000 (`SQLITE_LIMIT_EXPR_DEPTH`), which the build of the interpreter also
makes the most it can be set to. From 3.54.1 it counts against that depth each time a
statement names a table that is worked out for it, a common table expression, and a
table that names others counts for each of them again; a statement over it is refused,
"VIEWs and/or subqueries nested too deep". 3.53.1 counts none of it. What an item has
from above, its owner, its operator and the places it is at and is going to, is read
from such tables, and the item list named them anew at every step of every walk and at
every mention of a value in force: with one item that ran on a host, the list, the
summary, the tree of places and an operator's assignments were refused. Three changes,
with every answer as it was:

- **A table of a walk is joined once, and every step and every mention reads the
  joined columns.** For each of the four fields a statement of the item list joins one
  table of what the item's line has from its groups, `first_<field>`, and one of what
  the top of the line has through what it runs on, `through_hosts_<field>`; and for the
  operator the row of the place the item is at. `first_<field>` holds, for an item and
  for each minor item beneath it, the nearest record of its line that is a current
  member of a group with a value in force, how far up the line that record is, and
  the value of the first of its groups: only the nearest can decide, since a walk reads
  a record's own value before its groups'. So the walk is as it was, step for step,
  with one row read in place of one look-up for each record of the line. The table of
  what runs on a host joins the same table once for each hop of the line of hosts.
  A filter of ninety conditions on values in force costs what one costs.
- **A statement joins the tables of a walk only where it reads the walk.** The database
  leaves out of a statement a record that nothing reads, where a row of it is found by
  its key, and cannot leave out a table it works out. A page and a count know all they
  filter and sort by (`Listing.joined_for`), and join the tables of the owner, the
  location, the planned location or the operator only where one of those is read; the
  operator reads the location, whose place may give it. A statement of a report joins
  the walks that its counts, the view it counts and the join of its grouping read, and
  no other (P-378): where it joined all four, the summary anew took 0.93 s and takes
  0.35 s on the fixture. Where nothing runs on a host the table of the hosts is written as a
  table of no rows, as the step through the host is written as nothing (P-246).
- **The total of a page is counted as its rows are read** (`count(*) OVER ()`), where
  the page named the matched rows a second time to count them.

The depth each statement needs was measured by lowering the limit until SQLite
refused it, on SQLite 3.54.1, with something running on a host. The item list with the
default sort needs 12, and with any walk read 287, whatever its filter; a report by
any grouping 294 to 318; the item list sorted by every field at once 696, where it was
refused. `tests/api/test_statement_depth.py` asks the heaviest lists and reports with
half the depth allowed, and the sort by every field with 800. What still counts once
for each mention is the table of the contracts, `contract_today`: each condition or
sort on a field of an item's contracts adds 20 to 59, so a filter of eighteen such
conditions, or of thirteen beside all four walks, is refused on SQLite 3.54.1. SQLite
3.55.0, which the package ships since 0.9.20, answers them to the hundred a filter may
hold, and the same test holds that (P-345, closed).

The statements of `listing.page` and of the summary alone, on the fixture of 50,000
items, in milliseconds of processor time, median and least of 9 after 2, two runs
before and two after, one after the other, on a host that other work shared (a load
average of 9 to 17 on 32 cores), so the columns are to be read against each other:

| Request | Before | After |
|---|--:|--:|
| No filter, by name | 48, 47; 52, 46 | 70, 68; 58, 55 |
| `is_major:eq:true`, by name (the grid's first page) | 35, 33; 29, 29 | 49, 47; 39, 39 |
| `covered:eq:true`, by name | 59, 57; 54, 53 | 73, 67; 65, 64 |
| No filter, by `location.name` | 78, 76; 80, 75 | 106, 103; 106, 104 |
| `location:within:Americas`, by name | 88, 81; 80, 78 | 99, 97; 98, 91 |
| No filter, by `owner.label` | 66, 65; 64, 62 | 110, 105; 93, 85 |
| `effective.operator_hid:empty:false`, by name | 77, 75; 81, 77 | 108, 105; 91, 90 |
| No filter, by `site` and `operator.label` | 142, 138; 136, 135 | 182, 165; 158, 155 |
| The summary, whole | 880, 822; 894, 826 | 948, 907; 925, 875 |
| The summary, by region | 1477, 1425; 1438, 1414 | 1635, 1514; 1486, 1472 |

A page that reads no walk pays some 10 ms for the total counted with its rows, over
47,082 of them. A page that reads a walk pays some 15 to 40 ms more than it did: its
tables are worked out for every item the statement reads, where a look-up was made
only for an item that had no value of its own. Two forms were built first, measured
and left. Joined once for each record of the line, sixteen joins in place of four, a
statement needed a depth of 551, and `make time-filters` answered the list with no
filter in 221 ms at the median where it had taken 103. With the four joins in every
statement of the item list, read or not, the statement of that page took 146 ms where
it had taken 55. The timing of the release alone on the host (S36) holds the list to
D-165.

**The bundle for other tools (P-352), measured while it was built for 0.9.20.** On the
fixture of 50,000 items, of which 1,500 devices are registered with its one system, on a
host that other work shared (a load average of 27 to 46 on 64 cores), so a quiet host is
faster. The server was one process of `hirdir admin serve`, asked with `curl`:

| | Whole | For one system |
|---|--:|--:|
| Devices, of them stacks and clusters | 31,637, 440 | 1,500, 440 |
| Circuits; tombstones | 1,831; 4,819 | 1,556; 113 |
| Size, and as it is sent compressed | 26.7 MB, 2.6 MB | 3.3 MB, 0.4 MB |
| Time to the first byte | 0.1 to 0.3 s | 0.1 s |
| Time to the last byte | 3.4 s | 0.5 to 0.6 s |
| Time in the process alone, with no server | 3.4 to 3.9 s | 0.4 to 0.6 s |
| What it leaves out, asked for by itself | 0.1 s | 0.5 s |

The memory of the server went from 189 MB to 239 MB over the five requests, and did not
pass the 250 MB it had taken as it started. `make time-filters` asks for both bundles
too: 4.9 to 5.0 s and 0.6 s at the median, the answer compressed, read and decoded in one
process. Most of the time are the devices, read 500 at a time with the location and the
operator in force for each. Each piece is handed to the server whole. Handed on a record
at a time, as it was first, each went through the threads of the server by itself, and the
whole bundle took 8.8 s where it then took 3.6 s. On a copy of the fixture with a million
more events in its audit trail, 1,000 replacements and 300 deletions, the whole bundle took
3.7 s in the process alone, 1.5 s of it for what has ended, and the one for a system 0.5 to
0.6 s. What was deleted is found from the index of the trail, as the HIDs it names that are
not there, and of the rest only the events that name the field in question are read.

**The catalog in the bundle (P-391), measured for 0.9.28.** A catalog of 10,000 models of
50 vendors, each model with two other spellings of its PID and an SNMP identifier, adds
3.5 MB to every bundle, 0.3 MB as it is sent compressed: about 350 bytes a model. Both
lists are read in two statements, whatever their size, and a bundle of them alone is
written in 0.1 s in the process.

**Measured at 0.9.20: what the round of integration costs.** 0.9.19 and 0.9.20 were
asked the same requests turn about, on the fixture of 0.9.19 with the monitoring system
and the 1,500 registrations that 0.9.20 adds, the copy of 0.9.20 at its own schema. Other
work shared the host, a load average of 17 to 37 on 64 cores, so the columns are to be
read against each other, and S36 is still to be run with the host to itself. The item
list, the requests of `make time-filters`, median and 95th percentile in milliseconds of
15 runs after 2 warm-ups:

| Request | 0.9.19 | 0.9.20 |
|---|--:|--:|
| no filter, by name | 123 / 149 | 126 / 149 |
| is_major:eq:true, by name (the grid's first page) | 103 / 120 | 104 / 116 |
| covered:eq:true, by name | 132 / 149 | 134 / 150 |
| covered:eq:true, by covered_until | 172 / 194 | 177 / 207 |
| covered:eq:false, by name | 154 / 173 | 160 / 182 |
| covered:eq:false, by covered_until | 204 / 242 | 214 / 236 |
| no filter, by -contract_count | 180 / 196 | 179 / 236 |
| no filter, by contract.number | 195 / 234 | 189 / 239 |
| contract.status:eq:renewal_pending, by name | 84 / 119 | 92 / 117 |
| effective.do_not_renew:eq:true, by name | 103 / 120 | 107 / 135 |
| contracts, no filter | 88 / 104 | 89 / 106 |
| `GET /reports/coverage`, worked out anew | 604 / 664 | 611 / 646 |
| `GET /reports/renewals`, worked out anew | 98 / 142 | 95 / 138 |
| `GET /reports/capacity`, worked out anew | 573 / 643 | 566 / 640 |
| `GET /reports/summary` | 1129 / 1242 | 1154 / 1316 |
| `GET /reports/summary` by region | 1701 / 1826 | 1688 / 1723 |

Each moves by less than one run does from the next, a tenth either way, and every page
meets D-165. A page of 100 items is 3 per cent larger, for the fields that 0.9.20 adds. An import of 10,000 new items, two
runs of each turn about, the load from 125 down to 32, previews in 21.8 and 18.0 s at
0.9.19 and in 19.2 and 20.5 s at 0.9.20, and applies in 28.3 and 25.6 s and in 24.3 and
25.0 s.

What 0.9.20 adds was timed on a copy where 15,000 devices and 360 stacks have had their
hardware seen, one in twenty of them another than the record's. A column that is hidden
costs what one that is shown does, since a page holds the whole records.

| Request | 0.9.19 | 0.9.20 |
|---|--:|--:|
| The item grid's first page | 119 / 162 | 123 / 148 |
| by `review` | 142 / 181 | 170 / 215 |
| by `registration.status`; by `hardware_differs` | | 134 / 157; 127 / 137 |
| The device group grid's first page | 70 / 76 | 86 / 104 |
| the same, where nothing has been seen | 74 / 134 | 74 / 125 |
| An item's record, with 0, 3 and 20 systems | 11, 12, 13 | 12, 13, 14 |
| its systems, `GET /items/{hid}/systems` | | 6, 7, 8 |
| A stack's record, with 0, 3 and 20 systems | 29, 31, 30 | 30, 32, 34 |
| its systems, `GET /device-groups/{hid}/systems` | | 6, 7, 8 |
| What is to be looked at on the first page: items; groups | 112 / 157; | 136 / 161; 47 / 58 |

Files and bulk changes, in milliseconds of processor time for a row, and the whole in
seconds:

| File or change | Preview | Apply |
|---|--:|--:|
| A tool's 2,000 items, only the moment moved, 0.9.19 | 6.5, 13.0 s | 4.0, 7.9 s |
| the same at 0.9.20, in the mode `update` | 6.2, 12.3 s | 3.8, 7.5 s |
| the same, every row changed, 0.9.19 | 5.9, 11.8 s | 3.5, 7.1 s |
| the same at 0.9.20 | 6.1, 12.1 s | 4.1, 8.2 s |
| Hardware seen of 2,000 items, only the moment; every one changed | 5.1; 6.1 | 3.3; 4.4 |
| 2,000 things that are not here, by host name | 1.6, 3.2 s | none applied |
| 360 stacks with the members seen, only the moment; every one changed | 8.8; 10.0 | 8.2; 9.7 |
| A bulk edit that selects or clears 1,000 boxes | 2.9, 3.0 s | 2.6, 2.6 s |
| 200 stacks registered, or taken out, in one request | | 0.14 to 0.35 s |

The bundle is written while people work: with 8 people who each read a list about once a
second and one who writes twice a second, a tool that asks for the whole bundle without
end has it in 13 s, and the bundle for one system in 2 to 3 s, in place of 3.6 and 0.6 s.
One process does both, so a list takes two to three times as long meanwhile, 1.2 s at the
median for the item grid in place of 0.2 to 0.4 s, and a write 32 ms in place of 20. A
tool asks every few minutes, and not without end.

**What was put right for it**, each with every answer as it was: the bytes of 89 lists,
records, reports, bundles and exports, and what seven files say and do row for row.

- **The registrations have an index of the ID that a system knows its records by**, in
  migration `0021`. A row of what a tool reports asks for that ID up to three times, and
  each look read every registration of the system. With 12,000 registered, 2,000 rows took
  10.4 ms each to preview and 8.4 to apply, 13.4 and 10.7 at 0.9.19, and take 5.4 and 3.4.
- **Items named by a name or a host name are looked for together.** No index finds an
  item by its name, and each row looked through every item four times: 40 to 43 ms a row,
  as at 0.9.19, so that a list of 2,000 host names took some 80 s to preview. One look
  serves 50 rows: 4.7 ms for a row that finds its item and 2.1 for one that does not.
- **A model is found by another spelling of its PID without reading every list of them.**
  With 10,000 models of two aliases each, a row of items that names one by its alias took
  10.0 ms to preview and takes 2.9; one that names a model the catalog has not took 45.8,
  where 0.9.19 took 3.8, and takes 4.4. Named by its PID a model costs 2.3 to 2.5, as
  before. The catalog itself, 10,000 rows, took 124 s to preview, and took 78 s then, where
  0.9.19, which holds no aliases, took 29 s. A new model is made in 11 ms, with two aliases
  and an SNMP identifier in 21.
- **A page of device groups reads its registrations once, and works out once what differs
  of each stack**: 108 ms with the members of every stack seen, and 86 now.
- **A row of a file of device groups is compared with what a row sets**, and no longer
  with the members, the health and the reasons of its group: 11.1 ms to preview and 9.7
  to apply, and 6.5 and 5.8 now, where 0.9.19 took 7.5 and 6.9.
- **A filter by a reason to look at a record asks once which reasons it means.** The
  fourth reason made the counts of the first page a tenth to a third slower, 79 to 106 ms
  where 0.9.19 took 72 to 86, and they take 64 to 91 now.
- **A page of items reads the models of its items once** for what was seen of them: 131 ms
  with the hardware of every one seen, and 123 now, beside 119 at 0.9.19.
- **A file of models reads the spellings and the SNMP identifiers of every model once**,
  since 0.9.23 (P-361): 10,000 models are previewed in 18 to 24 s, as the table below says.

What was looked at and left:

- A file that names items by a text in another table than theirs, as a file of
  registrations does, looks through every item for each row: 17 to 34 ms for a row that
  gives an HID and 65 for one as an export writes it, at 0.9.19 and now.
- A preview of what a tool reports reads each record before its row by itself, where an
  apply, which knows the records from the preview, reads 50 together: 2.4 ms of a row.
- The record of a device group takes 30 ms whatever it holds, as before, half of it one
  statement that asks what the members of every group disagree on.
- The item list sorted by `review` works out of each item seen whether its hardware
  differs, and pays some 30 ms for it over 15,000 of them.

**A catalog file at 0.9.23** (P-361). The file has 10,000 models of five vendors, each with
two aliases, one in five with an SNMP identifier and one in eight with a successor, some of
them named by an alias. It was previewed and applied in three ways by the functions of the
worker, with the code of 0.9.22 and with that of 0.9.23. Each number is the median of three
runs at once, but where it says one run. Other work shared the host of 64 cores: the load
average was 3 to 11 for 0.9.22 and 9 to 17 for 0.9.23, and 6 to 27 for the single runs.

| 10,000 models | Preview, 0.9.22 | 0.9.23 | Apply, 0.9.22 | 0.9.23 |
|---|--:|--:|--:|--:|
| into an empty catalog | 70.1 s | 21.8 s | 74.2 s | 29.2 s |
| over the same models, nothing changed | 79.2 s | 18.0 s | 78.5 s | 26.9 s |
| over the same models, one in ten changed | 77.9 s | 18.7 s | 80.1 s | 28.5 s |
| into an empty catalog, all of one vendor, one run | 182.9 s | 20.6 s | 156.8 s | 26.0 s |
| the first, asked of a server, one run | 80.8 s | 24.1 s | 86.7 s | 30.4 s |

Two things took the time. A row looked through the lists of the models two or three times,
and SQLite read every model of the vendor for each look, or every model there is for an SNMP
identifier. And each statement costs time in Python, whatever it finds. So this changed:

- The aliases and the SNMP identifiers of all models are read once, in 23 ms, and again every
  500 rows of a preview and for each batch of an apply. A row whose aliases no other model has
  asks for the PIDs alone, by their index.
- A choice, a setting and a vendor found by its name are looked up once, as no row of the
  file changes them; and a new model with no tags is not asked for its tags before it has any.
  A new model takes 8 statements in place of 14, and one that is there 7 in place of 9.

Every row of these files says and does what it did, and so does every row of 2,000 random files,
with the audit events and the catalog they leave. Files of items and bulk edits cost what they
did: 3,000 new items 5.2 s to preview and 6.3 s to apply, where they took 5.3 and 6.3, and a
bulk edit of 3,000 items 4.3 and 4.2 s, where it took 4.1 and 4.1, at a load of 10.

**A file of new vendors at 0.9.26** (P-382 (5)). A run of a file keeps the vendor names it
did not find, and looks for them again only once a row makes or changes a vendor, or a
batch of an apply begins. A catalog file of 500 models, each of a vendor that is not there,
was previewed and applied by the API's test client, the median of three runs, at a load of 5 to 10:

| 500 new vendors | `find_vendor` calls, 0.9.25 | 0.9.26 | Time, 0.9.25 | 0.9.26 |
|---|--:|--:|--:|--:|
| Preview | 2,000 (1.37 s) | 1,000 (0.69 s) | 3.46 s | 2.83 s |
| Apply | 2,000 (1.43 s) | 1,500 (1.10 s) | 3.02 s | 2.69 s |

What is left is one look for each name, one more in each batch of an apply, and the check of
each new vendor's name against the names and aliases of the others.

What was looked at and left then:

- A file of a few models pays for the one read: on a catalog of 10,000, a preview of one row
  takes 31 ms where it took 15. From five rows on it is as fast or faster: 100 rows take
  0.2 s where they took 0.9 to 1.0.
- A row that names a model by an alias that an earlier row gave still looks through the models
  of the vendor. A table of the spellings would have an index, and needs a migration.

**The platform filter at 0.9.31** (P-394). The fixture gives 132 of its 318 models a platform,
and 160 of Cisco's switches their own, `cisco_nxos`. `make time-filters` times the item list by
the platform in force. The median and the 95th percentile of each, at a load of 16 to 21 on 64
cores:

| 50,000 items | Matched | Median | 95th percentile |
|---|--:|--:|--:|
| `effective.platform:eq:cisco_ios`, by name | 3,838 | 94 ms | 109 ms |
| `effective.platform:eq:cisco_nxos`, by name | 142 | 97 ms | 113 ms |
| No filter, by `effective.platform` | 47,098 | 124 ms | 143 ms |
| No filter, by name, for comparison | 47,098 | 110 ms | 129 ms |

Each is inside D-165. The filter costs what the flag not to renew costs: `effective.do_not_renew`
took 92 and 109 ms in the same hour. Both read the item's own value, else its model's.

## Configuration

`/etc/hirdir/config.toml`, every key optional:

```toml
[server]
listen = "127.0.0.1:8715"
trusted_proxies = ["127.0.0.1", "::1"]
state_dir = "/var/lib/hirdir"        # a relative path is taken from this file's directory

[database]
url = "sqlite:////var/lib/hirdir/hirdir.db"

[access]
session_hours = 12
sign_in_failures_before_delay = 5

[backup]
keep = 14

[files]
max_megabytes = 20                   # the largest file an import takes, and any other body of a request
max_reference_megabytes = 100        # the largest reference file; hirdir-setup --renew gives nginx the larger of the two

[upgrades]
proxy = ""                           # the proxy through which hirdir-setup reaches GitHub, if any
```

Each key is named once in the code, in `config.py`, with its default and the comment
that says what it is for. The defaults of the service are read from there, and so is
the file that `hirdir admin config` writes: every key of every table, commented out at
its default. That file is `packaging/config.toml`, the one the package ships for
`hirdir-setup --settings`, and a test holds both it and the block above to what the
command writes, so the three never disagree. `--current` writes the same file with
what the file in force sets, set. `[upgrades] proxy` is read by `hirdir-setup` and not
by the service.

Installation-wide values that people change in the course of work, such as the stack
discount, are settings in the database, edited in the web UI by an Admin, each with a
default and a description in `domain/settings.py`. What a site may not change is listed
beside them by `GET /settings`, said to be fixed: what was decided, with the decision,
and the limits that protect the service. Each fixed value is read from the module that
uses it, so the value listed is the value in force, and a value that two parts of the
code use is held in one: the application's time zone in `clock.py`, the wait for the
one writer in `db/engine.py`, which is both SQLite's `busy_timeout` and the
`Retry-After` of a `503`, and the size of a page and the length of a filter in
`io/listing.py` and `io/filters.py`, which the API's parameters take.
