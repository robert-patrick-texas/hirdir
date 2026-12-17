# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- files: import and export -----------------------------------------------------------

# The files of examples/ in the order they load in, which is the order of examples/README.md
# and of "Load order" in docs/interfaces.md. A record names the ones it refers to: an
# item its network, a group its items, and an address either of the two.
load_order=(countries states tags vendors catalog-entries contacts vendor-contacts operators regions sites locations contact-assignments owners owner-members networks external-systems agreements contracts contract-contacts purchase-requests purchase-lines device-groups items device-group-members item-replacements addresses contract-coverage registrations capacity-lines circuit-groups circuits circuit-carriers circuit-costs circuit-contacts circuit-devices external-ids)
# The files of examples/ whose rows every inventory holds from its install, the lists of
# countries and states that migration 0019 loads (P-321): imported, each of their rows
# finds its record unchanged, a reset keeps them, and hirdir admin load-examples leaves
# them out.
held_lists=(countries states)
large_rows=150

# held_list NAME: whether the file of examples/ of that name is one of $held_lists.
held_list() { case " ${held_lists[*]} " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }

# large_file PATH VENDOR PID: write a CSV file of items of that model which is larger
# than the megabyte nginx takes when it is left to itself. Every name in it is invented.
large_file() {
    python3 -c '
import csv, sys

path, vendor, pid, count = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
note = "One of the rows of a file that the package test sends, to see that a file of more than a megabyte passes nginx. "
with open(path, "w", encoding="utf-8", newline="") as out:
    rows = csv.writer(out)
    rows.writerow(["vendor", "pid", "serial_number", "hostname", "comments"])
    for number in range(1, count + 1):
        serial, host = f"PKG0000X{number:03d}", f"pkgtest-sw-{number:03d}"
        rows.writerow([vendor, pid, serial, host, (note * 80)[:8000]])' "$1" "$2" "$3" "$large_rows"
}

# megabytes FILE: its size, as in "1.2 MB".
megabytes() { python3 -c 'import os, sys; print(f"{os.path.getsize(sys.argv[1]) / 1048576:.1f} MB")' "$1"; }

# limit_files: write the files that the limits of a file are tried with. They are those
# of docs/interfaces.md: 20 MB and 100,000 rows. The first three files name a column that
# no record has, so hirdir refuses each at its first line, whatever its size; the third
# is of 30 MB, which nginx lets through for a reference file.
limit_files() {
    python3 -c '
import sys

work = sys.argv[1]
limit = 20 * 1024 * 1024
head, line = b"no_such_column\n", b"x" * 99 + b"\n"
for name, size in (("at-the-limit.csv", limit), ("over-the-limit.csv", limit + 1), ("thirty.csv", 30 * 1024 * 1024)):
    with open(f"{work}/{name}", "wb") as out:
        out.write(head)
        out.write(line * ((size - len(head)) // len(line)))
        out.write(b"y" * ((size - len(head)) % len(line)))
with open(f"{work}/too-many-rows.csv", "wb") as out:
    out.write(b"label\n")
    out.writelines(b"row-%06d\n" % number for number in range(1, 100_002))' "$work"
}

# The tables that hirdir admin reset clears: the inventory, those of 0.4.0, of 0.5.0, of
# 0.6.0, of 0.7.0 and of 0.8.0 among it, and what was stored about it. A test in
# packaging/tests/ fails when a table that a reset clears is not named here.
#
# kept_answers, the last of them, is no part of the inventory and holds no record: its
# rows are the long reports that the second process of 0.9.11 works out by itself, a
# moment after the service starts and again after a change (P-275, P-276). It is named
# here because a reset clears it, and for nothing else: no comparison of what an upgrade
# carried over reads this list. files() counts its rows with the others, and only
# while both units are stopped, so that nothing writes it meanwhile; and it has seen,
# before it stops them, that the second process has written the four rows, so that the
# count before the reset does not depend on how far that process had come.
inventory_tables="tags vendors owners owner_members catalog_entries regions sites locations contacts operators contact_assignments items item_replacements device_groups device_group_members observed_members networks addresses idempotency_keys import_jobs import_rows tag_links agreements contracts contract_coverage purchase_requests purchase_lines external_systems registrations external_ids capacity_lines capacity_line_targets capacity_records contract_contacts renewal_alert_views circuits circuit_carriers circuit_costs circuit_devices vendor_contacts circuit_contacts circuit_groups circuit_group_members reference_files reference_attachments kept_answers"

# Which of those tables hold a row, and whether the table of accounts does. It is read
# from the database file with the Python of the package, because the service is stopped
# when this is asked.
inventory_left() {
    inside /opt/hirdir/venv/bin/python -c '
import sqlite3, sys
held = sqlite3.connect("/var/lib/hirdir/hirdir.db")
# From 0.9.3 the contact that each user is is kept with the accounts (P-172, P-174), and
# is no record of the inventory.
people = any(column[1] == "contact_hid" for column in held.execute("PRAGMA table_info(users)"))
inventory = {"contacts": " WHERE hid NOT IN (SELECT contact_hid FROM users WHERE contact_hid IS NOT NULL)"} if people else {}
count = lambda table: held.execute(f"SELECT count(*) FROM {table}" + inventory.get(table, "")).fetchone()[0]
print(*(table for table in sys.argv[1].split() + ["users"] if count(table)))' "$inventory_tables" 2>&1
}

# people_kept: the contacts that users are, which a reset keeps: how many there are, one
# checksum of what they hold and of what the users hold of them, and how many events
# of their history the audit trail has.
people_kept() {
    inside /opt/hirdir/venv/bin/python -c '
import hashlib, sqlite3
held = sqlite3.connect("/var/lib/hirdir/hirdir.db")
people = held.execute("SELECT u.hid, c.* FROM users u JOIN contacts c ON c.hid = u.contact_hid ORDER BY u.hid").fetchall()
events = held.execute("SELECT count(*) FROM audit_events WHERE record_type = ? AND record_hid IN (SELECT contact_hid FROM users)", ("contact",)).fetchone()[0]
print(len(people), "contacts", hashlib.sha256(repr(people).encode()).hexdigest(), events, "events")' 2>&1
}

# export_request FORMAT FILTER [COLUMN...]: the body of POST /exports for items, sorted
# by host name.
export_request() {
    python3 -c '
import json, sys

body = {"entity": "items", "format": sys.argv[1], "filter": sys.argv[2], "sort": ["hostname"]}
if sys.argv[3:]:
    body["columns"] = sys.argv[3:]
print(json.dumps(body))' "$@"
}
