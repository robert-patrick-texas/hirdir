# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the client commands ----------------------------------------------------------------

# hirdir import, hirdir export and hirdir items, run in the container with the hirdir
# of the package: its own Python, and the httpx2 the package carries. They are pointed
# at the service itself, past nginx, because the test site's certificate is a throwaway
# that no client should be told to trust. The examples are loaded when this runs, and
# the filtered export of files() is in $work/export.csv. S16 asks POST /exports for it
# again, so that each pair it compares is read on one day.
#
# What a preview that is out of date exits with, 5, is not shown here: it takes a change
# made between a preview and its apply, which tests/api/test_cli.py makes.
cli() { inside --token env HIRDIR_URL=http://127.0.0.1:8715 hirdir "$@"; }

# matches PATTERN FILE: how many lines of a file match an extended pattern. Where
# nothing matches it prints 0 and does not fail, so that it can be kept in a variable:
# under set -e a grep that finds nothing would stop the pass there.
matches() { grep -c -E -- "$1" "$2" || true; }

# printed_columns FILE COLUMN...: the cells of the named columns of a table that a client
# command printed, a row on a line with a colon between its cells. The table is found by
# its heading, which names the columns in capitals, and each cell is read from where its
# heading begins to where the next one does, so that a blank cell stays a cell.
printed_columns() {
    python3 -c '
import re, sys

lines = open(sys.argv[1], encoding="utf-8").read().splitlines()
wanted = [name.upper() for name in sys.argv[2:]]
for at, line in enumerate(lines):
    heads = [(found.group(), found.start()) for found in re.finditer(r"\S+", line)]
    if set(wanted) <= {name for name, _ in heads}:
        break
else:
    sys.exit()
starts = [start for _, start in heads] + [None]
places = {name: (starts[n], starts[n + 1]) for n, (name, _) in enumerate(heads)}
for row in lines[at + 1:]:
    if not row.strip():
        break
    print(":".join(row[slice(*places[name])].strip() for name in wanted))' "$@"
}

# cli_run OUT ARGUMENT...: run a client command with its output in OUT and what it says in
# $work/cli.err. Sets $code to what it exited with.
cli_run() {
    local out=$1
    shift
    code=0
    cli "$@" >"$out" 2>"$work/cli.err" || code=$?
}

# one_day METHOD PATH [JSON] -- COMMAND...: run COMMAND, which reads in another way what
# api METHOD PATH [JSON] answers, such as by the command line, between two reads of the
# API, and set $answered to the JSON of the second. A report counts by the day of the
# application, and so does a column of an export, such as the items that a contract
# covers today: a midnight between the reads would make them differ. Where the two
# answers differ, all three are read again, which a second midnight is a day away from.
# The last answer is left in $work/body as it came, a CSV file of an export too.
one_day() {
    local read=()
    while [ "$1" != -- ]; do
        read+=("$1")
        shift
    done
    shift
    for _ in 1 2; do
        api "${read[@]}"
        cp "$work/body" "$work/one-day.before"
        "$@"
        api "${read[@]}"
        if cmp -s "$work/body" "$work/one-day.before"; then break; fi
    done
    answered=$(json 'd')
}

# items_exported FILTER: S16, the items that FILTER finds as the command line writes them,
# by hirdir export items and hirdir items list as CSV, and as JSON with two columns, each
# beside what POST /exports gives for them. An export of items has columns that are
# worked out by the day, and the one that files() made is from earlier in the pass: so
# POST /exports is made again for each, and the two of each pair are read on one day
# (one_day, P-382 (3)).
items_exported() {
    local filter=$1
    one_day POST /exports "$(export_request csv "$filter")" -- \
        cli_run "$work/cli.csv" export items --filter "$filter" --sort hostname --format csv
    expect "S16 hirdir export items --filter '$filter' --format csv writes the very file that POST /exports gave" \
        "$code $(sha256sum <"$work/cli.csv")" "0 $(sha256sum <"$work/body")"
    one_day POST /exports "$(export_request csv "$filter")" -- \
        cli_run "$work/cli-list.csv" items list --filter "$filter" --sort hostname --format csv
    expect "S16 hirdir items list with the same filter, as csv, is that file too" \
        "$code $(sha256sum <"$work/cli-list.csv")" "0 $(sha256sum <"$work/body")"
    one_day POST /exports "$(export_request json "$filter" hostname serial_number)" -- \
        cli_run "$work/cli.json" export items --filter "$filter" --sort hostname \
        --columns hostname,serial_number --format json
    expect "S16 and as JSON with two columns named, what POST /exports gives for them" \
        "$code $(sha256sum <"$work/cli.json")" "0 $(sha256sum <"$work/body")"
}

client_commands() {
    section "the client commands of the package: hirdir import, export, items, groups, report, geography, locations, regions, sites, operators, agreements, contracts, purchases, systems, registrations, capacity and vendors"
    local filter=$1 code=0 hid serial
    if ! inside hirdir import --help >/dev/null 2>&1; then
        fail "S16 the hirdir of this package has no import command"
        return
    fi

    items_exported "$filter"
    cli_run "$work/cli.table" items list --filter "$filter" --sort hostname --limit 1000
    expect "S16 a list on a terminal is a table with the HID first and one line for each row" \
        "$code $(head -n 1 "$work/cli.table" | cut -d' ' -f1) $(($(wc -l <"$work/cli.table") - 1))" \
        "0 HID $(table 'len(rows)' "$work/export.csv")"

    hid=$(table 'rows[0]["hid"]' "$work/export.csv")
    serial=$(table 'rows[0]["serial_number"]' "$work/export.csv")
    cli_run "$work/cli.show" items show "$serial"
    expect "pkg hirdir items show finds an item by its serial number" \
        "$code $(sed -n 's/^hid: *//p' "$work/cli.show")" "0 $hid"
    expect "pkg and shows a time in the application's zone, with the zone named" \
        "$(grep -c -E '^created_at: +[0-9-]{10} [0-9:]{8} E[SD]T$' "$work/cli.show")" 1
    cli_run /dev/null items set "$hid" comments='Checked by the package test' --add-tag critical
    api GET "/items/$hid"
    expect "pkg hirdir items set changes one item at once: its comments and a tag" \
        "$code $(json '[d["comments"], "critical" in d["tags"]]')" '0 ["Checked by the package test", true]'
    api GET "/audit-events?record_hid=$hid&limit=1"
    expect "pkg and the change is audited as made through the command line" \
        "$(json 'd["items"][0]["via"]')" cli
    cli_run /dev/null items set --filter "$filter" comments='Seen in the autumn audit'
    api GET "/items/$hid"
    expect "pkg a change to many items is a preview until --apply is given: nothing is changed" \
        "$code $(grep -c 'Nothing was changed' "$work/cli.err") $(json_field comments)" \
        "0 1 Checked by the package test"
    cli_run /dev/null items set --filter "$filter" comments='Seen in the autumn audit' --apply
    api GET "/items/$hid"
    expect "pkg and with --apply it is made" "$code $(json_field comments)" "0 Seen in the autumn audit"

    cli_run /dev/null import /usr/share/doc/hirdir/examples/tags.csv --entity tags
    expect "S13 hirdir import of the packaged examples/tags.csv previews it: every row unchanged, nothing applied" \
        "$code $(grep -c 'preview: 0 created, 0 updated, 4 unchanged, 0 rejected' "$work/cli.err")" "0 1"
    printf 'label,colour\npackage-test-cli,#1f6feb\n' | inside --fed tee /tmp/cli-tags.csv >/dev/null
    cli_run /dev/null import /tmp/cli-tags.csv --entity tags --apply
    api GET /tags
    expect "S12 hirdir import --apply loads a file: the tag it holds is there" \
        "$code $(grep -c 'applied: 1 created' "$work/cli.err") $(json 'sum(t["label"] == "package-test-cli" for t in d)')" "0 1 1"
    printf 'vendor,pid,serial_number,owner\nCisco,C9300-48P,PKG0000X901,Nobody At All\n' | inside --fed tee /tmp/cli-bad.csv >/dev/null
    cli_run "$work/cli.out" import /tmp/cli-bad.csv --entity items --apply
    expect "pkg a file with a rejected row exits with 4, says why, and applies nothing" \
        "$code $(grep -c 'there is no owner Nobody At All' "$work/cli.out") $(grep -c 'nothing was applied' "$work/cli.err")" "4 1 1"
    code=0
    inside env HIRDIR_URL=http://127.0.0.1:8715 HIRDIR_TOKEN=not-a-token hirdir items list >/dev/null 2>&1 || code=$?
    expect "pkg without a session the commands exit with 3" "$code" 3

    # What 0.4.0 added to the command line and 0.4.1 changed, on the examples: a stack
    # with the master that is intended and the one that is seen, a minor item, the
    # summary without money, the management report, and the one duplicate address.
    cli_run "$work/cli.group" groups show site2-sw-core
    expect "S19 hirdir groups show names a stack of the examples, with its type, its members, and the serial number of the master that is observed" \
        "$code $(sed -n 's/^type: *//p' "$work/cli.group") $(sed -n 's/^serial_number: *//p' "$work/cli.group") $(sed -n 's/^members: *//p' "$work/cli.group") $(grep -c -E '^[12] +(master|member) ' "$work/cli.group")" \
        "0 stack FCW0000Y002 (of the master that is observed) 2 2"
    expect "S19 and both masters: the one intended, and the one seen, with when it was seen in the application's zone, and that it is not the one intended" \
        "$(sed -n 's/^intended_master: *//p' "$work/cli.group") | $(sed -n 's/^observed_master: *//p' "$work/cli.group" | sed -E 's/[0-9-]{10} [0-9:]{8} E[SD]T/WHEN/')" \
        "site2-sw-core-01 | site2-sw-core-02, seen WHEN (not the one intended)"
    expect "pkg and the health of the stack, with its reason" \
        "$(sed -n 's/^health: *//p' "$work/cli.group")" "good: it is observed online"
    cli_run "$work/cli-groups.csv" groups list --format csv
    api POST /exports '{"entity": "device_groups", "format": "csv"}'
    expect "pkg hirdir groups list, as csv, is the file that POST /exports gives for device groups" \
        "$code $(sha256sum <"$work/cli-groups.csv")" "0 $(sha256sum <"$work/body")"
    cli_run "$work/cli.minor" items show LIT0000X001
    expect "S18 hirdir items show says what a minor item has from the item it is in, and where it is" \
        "$code $(grep -c -E '^lifecycle_state: +Prod \(parent_item\)$' "$work/cli.minor") $(sed -n 's/^position: *//p' "$work/cli.minor")" \
        "0 1 PS-A"
    api GET '/reports/summary?by=owner'
    local wanted
    wanted=$(json '[d["totals"]["component_count"], d["totals"]["managed_node_count"], len(d["rows"])]')
    cli_run "$work/cli-summary.json" report summary --by owner --format json
    cp "$work/cli-summary.json" "$work/body"
    expect "S20 hirdir report summary --by owner, as json, counts what GET /reports/summary counts" \
        "$code $(json '[d["totals"]["component_count"], d["totals"]["managed_node_count"], len(d["rows"])]')" "0 $wanted"
    cli_run "$work/cli.summary" report summary --by owner
    expect "pkg and on a terminal it is a table with a line for each owner and one for all: the counts, the support weight and the health, and no money" \
        "$code $(head -n 1 "$work/cli.summary" | xargs) $(grep -c '^(all) ' "$work/cli.summary")" \
        "0 OWNER ITEMS COMPONENT_COUNT MANAGED_NODE_COUNT SUPPORT_WEIGHT GOOD DEGRADED FAILED UNKNOWN 1"
    api GET '/reports/summary?by=health'
    wanted=$(json '[[r["key"], r["component_count"]] for r in d["rows"]]')
    cli_run "$work/cli-summary.json" report summary --by health --format json
    cp "$work/cli-summary.json" "$work/body"
    expect "pkg hirdir report summary --by health, as json, has the rows that GET /reports/summary has by health" \
        "$code $(json '[[r["key"], r["component_count"]] for r in d["rows"]]')" "0 $wanted"
    one_day GET '/reports/management?by=owner' -- cli_run "$work/cli-management.json" report management --by owner --format json
    cp "$work/cli-management.json" "$work/body"
    expect "pkg hirdir report management --by owner, as json, is what GET /reports/management gives: the value and the cost of each owner's items" \
        "$code $(json 'd')" "0 $answered"
    cli_run "$work/cli.management" report management --by owner
    expect "pkg and on a terminal it is a table with a line for each owner and one for all: the counts and the money, and no health" \
        "$code $(head -n 1 "$work/cli.management" | xargs) $(grep -c '^(all) ' "$work/cli.management")" \
        "0 OWNER ITEMS COMPONENT_COUNT EST_VALUE ANNUAL_SUPPORT_COST 1"
    cli_run "$work/cli.duplicates" report duplicates
    expect "S23 hirdir report duplicates lists the address that two virtual machines of the examples hold by mistake, once for each, and not the one that two routers share through their cluster" \
        "$code $(grep -c '^198\.51\.100\.10 ' "$work/cli.duplicates") $(grep -c '^192\.0\.2\.254 ' "$work/cli.duplicates")" "0 2 0"

    client_places
    client_cover
}
