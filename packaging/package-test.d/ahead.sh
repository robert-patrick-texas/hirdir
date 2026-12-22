# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the long reports, worked out ahead ---------------------------------------------------
#
# From 0.9.11 the four long reports, the capacity balance, the coverage report, the
# renewal worklist and the summary of the renewal alert, are worked out ahead by the
# second process and kept in the database, a row to each in kept_answers (P-275): when
# it starts, at five past midnight, and by day once the newest change is as old as
# reports_ahead_after_seconds says (P-276). The server works out nothing ahead. So the
# table is written with nobody asking, a moment after the service starts and again
# after any change: no check may take from the start of the server that the reports
# are worked out, or count the rows of the table while the second process may be
# writing them. A check that needs them asks, and waits. Nothing here names a
# release: it is asked of an installation that has the second unit and the table.

# keeps_ahead: whether the installation keeps the long reports in its database, worked
# out by its second process.
keeps_ahead() { has_worker && [ "$(tables_there kept_answers)" = kept_answers ]; }

# ahead_after MOMENT FROM TO: what the last response, of GET /kept-answers, lists as
# worked out ahead, beside a moment written as the API writes one: "all four" where the
# four reports are listed so, each worked out no sooner than FROM seconds after the
# moment and no later than TO; otherwise each report that is listed so with its
# seconds, or "none".
ahead_after() {
    python3 -c '
import json, sys
from datetime import datetime

moment = datetime.fromisoformat(sys.argv[2])
low, high = float(sys.argv[3]), float(sys.argv[4])
try:
    listed = json.load(open(sys.argv[1], encoding="utf-8"))
    after = {
        e["report"]: (datetime.fromisoformat(e["kept_at"]) - moment).total_seconds()
        for e in listed
        if e.get("ahead")
    }
except Exception as error:
    print(f"<{type(error).__name__}: {error}>")
    sys.exit()
four = ["capacity", "coverage", "renewal_alert", "renewals"]
if sorted(after) == four and all(low <= seconds <= high for seconds in after.values()):
    print("all four")
else:
    print(", ".join(f"{report} {seconds:.1f} s after" for report, seconds in sorted(after.items())) or "none")' \
        "$work/body" "$1" "$2" "$3"
}

# ahead_times: the reports that the last response, of GET /kept-answers, lists as worked
# out ahead, each with the moment it was worked out at, in the order of their names.
ahead_times() { json 'sorted([e["report"], e["kept_at"]] for e in d if e.get("ahead"))'; }

# ahead_rows: the rows of kept_answers, read from the database file, as ahead_times
# prints what is listed: each report with the moment it was worked out at, written as
# the API writes one. What the server lists of a report that it worked out itself,
# before the row was written, is the moment of its own answer, and not the row's.
ahead_rows() {
    inside runuser -u hirdir -- /opt/hirdir/python/bin/python3 -I -c '
import json, sqlite3
from datetime import datetime

rows = sqlite3.connect("/var/lib/hirdir/hirdir.db").execute("SELECT report, kept_at FROM kept_answers ORDER BY report")
print(json.dumps([[report, datetime.fromisoformat(kept_at).isoformat() + "Z"] for report, kept_at in rows]))' 2>&1
}

# wait_ahead [SECONDS [MOMENT]]: ask GET /kept-answers, as the Admin whose token is in
# $token, until it lists the four long reports as worked out ahead, each worked out
# after the moment where one is given, for at most so many seconds, 60 unless said. The
# last answer is left for ahead_after and ahead_times to read.
wait_ahead() {
    local until=$((SECONDS + ${1:-60})) moment=${2:-1970-01-01T00:00:00Z}
    while :; do
        api GET /kept-answers
        if [ "$status" = 200 ] && [ "$(ahead_after "$moment" 0 inf)" = "all four" ]; then return 0; fi
        [ "$SECONDS" -lt "$until" ] || return 1
        sleep 0.5
    done
}

# wait_status WANTED METHOD PATH: repeat a request until it has the wanted status, for
# at most 15 seconds. nginx takes up a new configuration in the background, so the
# first request after a reload may still be answered under the old one.
wait_status() {
    local wanted=$1
    shift
    for _ in $(seq 15); do
        request "$@"
        if [ "$status" = "$wanted" ]; then return 0; fi
        sleep 1
    done
    return 1
}

# local_status METHOD PATH [JSON]: the status of a request made inside the container,
# straight to the service on its loopback port, by the Python of the package. For the
# pass that installs no nginx. The body is given on the input, as it may hold an access
# code.
local_status() {
    printf '%s' "${3-}" | inside --fed /opt/hirdir/python/bin/python3 -I -c '
import sys, urllib.error, urllib.request

body = sys.stdin.buffer.read() or None
request = urllib.request.Request(
    "http://127.0.0.1:8715" + sys.argv[2],
    data=body,
    method=sys.argv[1],
    headers={"Content-Type": "application/json"},
)
try:
    print(urllib.request.urlopen(request, timeout=10).status)
except urllib.error.HTTPError as error:
    print(error.code)
except OSError:
    print("000")' "$1" "$2" 2>&1
}

# local_api METHOD PATH [JSON]: what api does, where there is no nginx: the request is
# made inside the container, straight to the service on its loopback port, by the
# Python of the package, with the token in $token and the body on its input. Sets
# $status and leaves the body in $work/body.
local_api() {
    printf '%s' "${3-}" | inside --token --fed /opt/hirdir/python/bin/python3 -I -c '
import os, sys, urllib.error, urllib.request

headers = {"Content-Type": "application/json"}
if os.environ["HIRDIR_TOKEN"]:
    headers["Authorization"] = "Bearer " + os.environ["HIRDIR_TOKEN"]
request = urllib.request.Request(
    "http://127.0.0.1:8715/api/v1" + sys.argv[2],
    data=sys.stdin.buffer.read() or None,
    method=sys.argv[1],
    headers=headers,
)
try:
    answer = urllib.request.urlopen(request, timeout=20)
except urllib.error.HTTPError as error:
    answer = error
except OSError:
    sys.exit("000")
print(answer.code)
sys.stdout.write(answer.read().decode())' "$1" "$2" >"$work/answer" 2>&1 || true
    status=$(head -n 1 "$work/answer")
    tail -n +2 "$work/answer" >"$work/body"
}

# Wait until the service answers its health probe on the loopback port.
wait_local_ready() {
    for _ in $(seq 30); do
        if [ "$(local_status GET /api/v1/health/ready)" = 200 ]; then
            wait_worker
            return
        fi
        sleep 1
    done
    return 1
}

# past_nginx BYTES: send a CSV file of that many bytes as an import, with the token in
# $token, straight to the service on its loopback port inside the container. Prints the
# status and the content type of the answer, which is hirdir's own and not nginx's.
past_nginx() {
    inside --token /opt/hirdir/python/bin/python3 -I -c '
import os, sys, urllib.error, urllib.request

head = b"label\n"
request = urllib.request.Request(
    "http://127.0.0.1:8715/api/v1/imports/preview?entity=tags",
    data=head + b"x" * (int(sys.argv[1]) - len(head)),
    method="POST",
    headers={"Content-Type": "text/csv", "Authorization": "Bearer " + os.environ["HIRDIR_TOKEN"]},
)
try:
    answer = urllib.request.urlopen(request, timeout=60)
except urllib.error.HTTPError as error:
    answer = error
except OSError as error:
    sys.exit(f"000 {error}")
print(answer.code, answer.headers.get("Content-Type"))' "$1" 2>&1
}

# create_user NAME: create an Admin with hirdir admin. Sets $code to its access code.
create_user() {
    inside hirdir admin create-user --role admin "$1" >"$work/create-user.log" 2>&1 || true
    code=$(sed -n 's/^access code: //p' "$work/create-user.log")
}

# sqlite_value FILE SQL: the first value of the first row, read from a SQLite file in
# the container by the Python of the package, as the hirdir user.
sqlite_value() {
    inside runuser -u hirdir -- /opt/hirdir/python/bin/python3 -I -c '
import sqlite3, sys

row = sqlite3.connect(sys.argv[1]).execute(sys.argv[2]).fetchone()
print("" if row is None else row[0])' "$1" "$2" 2>&1 | tail -n 1
}

# sqlite_run SQL: run one statement on the database of the installation, as hirdir.
sqlite_run() {
    inside runuser -u hirdir -- /opt/hirdir/python/bin/python3 -I -c '
import sqlite3, sys

connection = sqlite3.connect("/var/lib/hirdir/hirdir.db", timeout=10)
connection.execute(sys.argv[1])
connection.commit()' "$1"
}

# schema_sum FILE: one checksum of the schema of a SQLite file in the container: every
# table, index and trigger, statement for statement. A migration that was undone as a
# whole leaves it as it was, also where it changes a table and does not create one.
schema_sum() {
    inside runuser -u hirdir -- /opt/hirdir/python/bin/python3 -I -c '
import hashlib, sqlite3, sys

rows = sqlite3.connect(sys.argv[1]).execute(
    "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name"
).fetchall()
print(hashlib.sha256(repr(rows).encode()).hexdigest())' "$1" 2>&1 | tail -n 1
}

# table_read TABLE QUESTION [COLUMN...]: a table of the installation, read from the
# file itself. A migration that changes a table may rebuild it on SQLite: a new one is
# made, the rows are copied over and the old one is dropped.
#   columns          each column on a line of its own: name, type, NOT NULL, primary key
#   keys             each index and each foreign key on a line: what it is over, and
#                    whether it is unique. The name SQLite itself gave to the index of a
#                    uniqueness is left out, because it is numbered anew in a rebuild.
#   rows COLUMN...   how many rows there are, and one checksum of what they hold in the
#                    columns named, which are those the first answer listed
#   rows-of HID,HID COLUMN...
#                    the same, of the rows with these HIDs alone
#   hids [HID,HID]   the HID of every row, but for those named, with a comma between them
# A row is known by its HID. A table that has no hid column, such as the targets of a
# capacity line, knows a row by its primary key, its columns written with a / between
# them, and that stands for the HID above.
table_read() {
    inside runuser -u hirdir -- /opt/hirdir/python/bin/python3 -I -c '
import hashlib, sqlite3, sys

held = sqlite3.connect("/var/lib/hirdir/hirdir.db")
table, question, names = sys.argv[1], sys.argv[2], sys.argv[3:]
hids = names.pop(0).split(",") if names and question in ("rows-of", "hids") else None
if not all(name.replace("_", "").isalnum() for name in [table, *names]):
    sys.exit("table_read: a table and its columns are named by letters, digits and _")
info = held.execute(f"PRAGMA table_info({table})").fetchall()
keyed = [column[1] for column in sorted(info, key=lambda column: column[5]) if column[5]]
key = "hid" if any(column[1] == "hid" for column in info) else (" || " + repr("/") + " || ").join(f"\"{name}\"" for name in keyed)
if question == "columns":
    for _, name, kind, not_null, _, key in held.execute(f"PRAGMA table_info({table})"):
        print(name, kind, "NOT NULL" if not_null else "NULL", "PRIMARY KEY" if key else "-")
elif question == "keys":
    lines = []
    for _, name, unique, origin, partial in held.execute(f"PRAGMA index_list({table})").fetchall():
        over = ",".join(row[2] for row in held.execute(f"PRAGMA index_info(\"{name}\")"))
        shown = "-" if name.startswith("sqlite_autoindex_") else name
        lines.append(f"index {shown} on {over} unique={unique} origin={origin} partial={partial}")
    for row in held.execute(f"PRAGMA foreign_key_list({table})"):
        lines.append(f"foreign key {row[3]} to {row[2]}.{row[4]}")
    print("\n".join(sorted(lines)))
elif question == "hids":
    found = [hid for (hid,) in held.execute(f"SELECT {key} FROM {table} ORDER BY {key}")]
    print(",".join(hid for hid in found if hid not in (hids or [])))
else:
    if not names:
        sys.exit("table_read rows: name the columns")
    only = "" if hids is None else f" WHERE {key} IN (" + ", ".join("?" * len(hids)) + ")"
    rows = held.execute("SELECT " + ", ".join(f"\"{name}\"" for name in names) + f" FROM {table}{only} ORDER BY {key}", hids or []).fetchall()
    print(len(rows), "rows", hashlib.sha256(repr(rows).encode()).hexdigest())' "$@" 2>&1
}

# table_columns TABLE: the names of its columns, on one line.
table_columns() { table_read "$1" columns | cut -d' ' -f1 | xargs; }

# table_rows TABLE "COLUMN ..." [HID,HID]: table_read rows, for the columns that one
# line names: of every row, or of the rows with these HIDs alone.
table_rows() {
    local names
    read -ra names <<<"$2"
    if [ $# -ge 3 ]; then
        table_read "$1" rows-of "$3" "${names[@]}"
    else
        table_read "$1" rows "${names[@]}"
    fi
}

# events_beside HIDS [REQUEST [COLUMN...]]: the audit trail as it is after an upgrade,
# beside the events it held before, whose HIDs are named with a comma between them: how
# many of those there are and one checksum of what they hold, as table_rows prints it of
# them all, in the columns the table had, the COLUMNs that a migration added to it left
# out; then how many events there are since that the started service did not write by
# itself, and how many it did; and with REQUEST, how many of those since carry that
# request ID, as the events that a migration writes do, apart from the others. REQUEST
# may be empty. From
# 0.7.0 the service records the capacity balance of the week when it starts in a week
# that has no record (D-188): one event, which the system makes and nobody, of the
# action create on a capacity_record. From 0.8.0 it also works out the long reports when
# it starts (P-157), which writes no event; from 0.9.11 its second process does that, and
# writes what it works out into kept_answers and no event either (P-275), so the rows
# of that table are no sign of anything an upgrade did. An upgrade writes no event but those of a
# migration whose file names their request ID, and a check that one wrote no other
# allows for the service's event by name, and for no other.
events_beside() {
    inside runuser -u hirdir -- /opt/hirdir/python/bin/python3 -I -c '
import hashlib, sqlite3, sys

held = sqlite3.connect("/var/lib/hirdir/hirdir.db")
then = set(sys.argv[1].split(","))
request = sys.argv[2] if len(sys.argv) > 2 else ""
added = set(sys.argv[3:])
names = [column[1] for column in held.execute("PRAGMA table_info(audit_events)")]
rows = held.execute("SELECT " + ", ".join(f"\"{name}\"" for name in names) + " FROM audit_events ORDER BY hid").fetchall()
before = [place for place, name in enumerate(names) if name not in added]
kept = [tuple(row[place] for place in before) for row in rows if row[names.index("hid")] in then]
since = [dict(zip(names, row)) for row in rows if row[names.index("hid")] not in then]
own = [e for e in since if (e["via"], e["actor_hid"], e["action"], e["record_type"]) == ("system", None, "create", "capacity_record")]
upgraded = [e for e in since if request and e not in own and e["request_id"] == request]
said = f", {len(upgraded)} of the upgrade, {request}" if request else ""
print(len(kept), "rows", hashlib.sha256(repr(kept).encode()).hexdigest(), "|", len(since) - len(own) - len(upgraded), "other,", len(own), "by the service itself" + said)' "$@" 2>&1
}

# no_event_written BEFORE HIDS: the check that an upgrade wrote no audit event, made
# before anything is asked of the new version, since a sign-in is an event too. BEFORE
# is what table_rows printed of the audit trail before the upgrade and HIDS the HIDs of
# its events: each must be as it was, and beside them there may be the one event that
# the started service writes by itself, and nothing else. Where the file of a migration
# names the request ID of the events that it writes, $upgrade_events, there may be
# those as well, which that file looks at by itself. Where a file names columns that its
# migration adds to audit_events, in new_columns, each event is compared in the columns
# it had, and the file looks at what the new ones hold.
no_event_written() {
    local found own written added
    read -ra added <<<"$(printf '%s\n' "${new_columns[audit_events]:-}" | cut -d' ' -f1 | xargs)"
    found=$(events_beside "$2" "$upgrade_events" "${added[@]}")
    own=$(printf '%s' "$found" | sed -n 's/.*other, \([0-9]*\) by the service itself.*$/\1/p')
    own=${own:-0}
    if [ -z "$upgrade_events" ]; then
        expect "pkg the upgrade wrote no audit event: the audit trail holds the events it held, each as it was ($1), and beside them nothing but what the started service writes by itself, the record of the capacity balance of a week that had none: $own such event" \
            "$found" "$1 | 0 other, $((own > 1 ? 1 : own)) by the service itself"
        return 0
    fi
    written=$(printf '%s' "$found" | sed -n 's/.* by the service itself, \([0-9]*\) of the upgrade, .*$/\1/p')
    expect "pkg the upgrade wrote no audit event but those of its migration: the audit trail holds the events it held, each as it was ($1), and beside them the ${written:-no} events of the request $upgrade_events, which are looked at by themselves, and nothing else but what the started service writes by itself, the record of the capacity balance of a week that had none: $own such event" \
        "$found" "$1 | 0 other, $((own > 1 ? 1 : own)) by the service itself, ${written:-0} of the upgrade, $upgrade_events"
}

# sqlite_text SQL: every value of every row of one query on the database of the
# installation, the values of a row on one line with a space between them.
sqlite_text() {
    inside runuser -u hirdir -- /opt/hirdir/python/bin/python3 -I -c '
import sqlite3, sys

for row in sqlite3.connect("/var/lib/hirdir/hirdir.db").execute(sys.argv[1]):
    print(*("-" if value is None else value for value in row))' "$1" 2>&1
}

# The schema revision the installed hirdir finds in its database, or, where it names none,
# the last line of what it says, which is why.
revision_now() {
    local said found
    said=$(inside hirdir admin check 2>&1) || true
    found=$(printf '%s\n' "$said" | sed -n 's/^schema revision: *\([^ ]*\) .*/\1/p')
    printf '%s\n' "${found:-${said##*$'\n'}}"
}

# shipped_snippet PACKAGE: the nginx snippet a package ships. From 0.3.0 it is the text
# that hirdir-setup --renew writes out, and before that it was a conffile.
shipped_snippet() {
    dpkg-deb --fsys-tarfile "$1" | tar --extract --to-stdout \
        ./usr/share/hirdir/nginx/snippet.conf ./etc/nginx/snippets/hirdir.conf 2>/dev/null || true
}

# shipped_settings PACKAGE: the settings file a package ships. From 0.3.0 it is the text
# that hirdir-setup --settings works from, and before that it was a conffile.
shipped_settings() {
    dpkg-deb --fsys-tarfile "$1" | tar --extract --to-stdout \
        ./usr/share/hirdir/config.toml ./etc/hirdir/config.toml 2>/dev/null || true
}

# The version of hirdir that dpkg has installed, or nothing.
installed_version() { inside dpkg-query -W -f "\${Version}" hirdir 2>/dev/null || true; }

apt_get() { inside apt-get -o Dpkg::Use-Pty=0 --yes "$@" >"$work/apt.log" 2>&1; }

# What is in the one conffile of the package, and whether dpkg left a second copy of it
# beside it, or of the settings file or the nginx snippet, which were conffiles up to
# 0.2.1 and are written by the package itself since.
conffiles() {
    inside sha256sum /etc/nginx/conf.d/hirdir.conf 2>&1
    inside ls /etc/hirdir /etc/nginx/conf.d /etc/nginx/snippets 2>&1 | grep -E '\.dpkg-|\.ucf-' || true
}

# The settings file of the installation.
settings_file() { inside cat /etc/hirdir/config.toml 2>&1 || true; }

# settings_kept BEFORE: whether the settings file still holds every line of the text in
# the file BEFORE, each as it was and in its order, with nothing taken out or changed:
# only lines put in among them, where a new setting goes to the end of its table.
settings_kept() {
    settings_file >"$work/settings-now.toml"
    python3 -c '
import difflib, sys
before, now = (open(path, encoding="utf-8").read() for path in sys.argv[1:3])
steps = difflib.SequenceMatcher(None, before.splitlines(), now.splitlines(), autojunk=False).get_opcodes()
kept = all(step[0] in ("equal", "insert") for step in steps)
print("kept" if kept else "changed", "same" if now == before else "more")' \
        "$1" "$work/settings-now.toml"
}

# new_settings: the settings that the package under test ships and the previous one
# does not, each on a line: its name, as files.max_megabytes, a tab, and its line in the
# file, commented out at its default. A heading that is new comes before its settings,
# as itself in both places.
new_settings() {
    python3 -c '
import re, sys

def settings(text):
    found, section = {}, ""
    for line in text.splitlines():
        if head := re.fullmatch(r"\[(.+)\]", line):
            section = head[1]
            found[line] = line
        elif key := re.fullmatch(r"# ([a-z_]+) = .+", line):
            found[f"{section}.{key[1]}"] = line
    return found

before, now = (settings(text) for text in sys.argv[1:3])
for name, line in now.items():
    if name not in before:
        print(name, line, sep="\t")' "$(shipped_settings "$previous")" "$(shipped_settings "$deb")"
}

# The nginx snippet of the installation, without the three lines that hold the prefix.
# What is left is the same under every prefix, and is what a version ships.
snippet_body() { inside grep -v '# prefix$' /etc/nginx/snippets/hirdir.conf 2>&1 || true; }
