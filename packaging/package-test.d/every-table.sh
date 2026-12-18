# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- every table, exported whole --------------------------------------------------------
#
# From 0.9.13 every table that a file is taken for is listed by GET /exports/tables, in
# the order of loading, with how many records it holds and the columns of its file; POST
# /exports gives the whole of each in the form that loads back, an empty one as its
# template; and POST /exports/all gives them all at once, as one zip, which is audited
# (P-286). What is exported loads back: previewed into the inventory it came from, the
# file of any table changes nothing. Nothing here names a release: an installation whose
# version lists no tables is asked none of it.

# whole_body ENTITY FORMAT: the body of POST /exports for a whole table in the form that
# loads back, as the Import page asks for it: the stored values, the retired and the
# drafts among them.
whole_body() {
    printf '{"entity": "%s", "format": "%s", "own_values": true, "include_archived": true, "include_drafts": true}' "$1" "$2"
}

# whole_zip FORMAT: POST /exports/all, with the token in $token, through nginx under
# $prefix. Sets $status, and keeps the zip in $work/all.FORMAT.zip.
whole_zip() {
    authorized POST "$prefix/api/v1/exports/all" --header 'Content-Type: application/json' \
        --data "{\"format\": \"$1\"}" --max-time 120
    cp "$work/body" "$work/all.$1.zip"
}

# zip_names ZIP: the names of the files in a zip, in their order, on one line.
zip_names() {
    python3 -c '
import sys, zipfile

try:
    print(*zipfile.ZipFile(sys.argv[1]).namelist())
except Exception as error:
    print(f"<{type(error).__name__}: {error}>")' "$1"
}

# zips_same ZIP ZIP: "same" where two zips hold the same files in the same order, each
# byte for byte, whenever each was written; otherwise what differs.
zips_same() {
    python3 -c '
import sys, zipfile

try:
    first, second = (zipfile.ZipFile(path) for path in sys.argv[1:3])
except Exception as error:
    print(f"<{type(error).__name__}: {error}>")
    sys.exit()
if first.namelist() != second.namelist():
    print("other files:", *second.namelist())
else:
    print(" ".join(n for n in first.namelist() if first.read(n) != second.read(n)) or "same")' "$1" "$2"
}

# beside_zip FILE ZIP NAME: how many records an export holds, CSV or JSON as its name
# says, and whether the file of that name in a zip of every table holds the same, as "N
# rows, as in the zip": the same header and the same rows, or the same envelope and the
# same records, in whatever order, since the zip writes the items by depth.
beside_zip() {
    python3 -c '
import csv, io, json, sys, zipfile

def read(text):
    if sys.argv[3].endswith(".json"):
        document = json.loads(text)
        records = document["records"]
        return [document.get("schema"), document.get("entity")], sorted(json.dumps(r, sort_keys=True) for r in records)
    rows = list(csv.reader(io.StringIO(text, newline="")))
    return (rows[0] if rows else []), sorted(rows[1:])

try:
    head, rows = read(open(sys.argv[1], encoding="utf-8", newline="").read())
except Exception as error:
    print(f"<{type(error).__name__}: {error}>")
    sys.exit()
try:
    held = read(zipfile.ZipFile(sys.argv[2]).read(sys.argv[3]).decode("utf-8"))
except Exception as error:
    held = (None, [f"<{type(error).__name__}: {error}>"])
if held == (head, rows):
    print(len(rows), "rows, as in the zip")
elif held[0] != head:
    print(len(rows), "rows, and the zip has another head:", held[0])
else:
    print(len(rows), "rows, and the zip has", len(held[1]), "of which", len(set(held[1]) ^ set(rows)), "differ")' "$1" "$2" "$3"
}

# rows_changed [tidied]: where the preview in the last response finds a row that is not
# unchanged, the first three such rows, each with how it names its record, what it would
# change or why it is rejected; nothing where every row is unchanged. With "tidied", an
# update whose every change is a value that an input format writes in another form, and
# so has as_in_file, is passed over as well.
rows_changed() {
    local hid found
    if [ "$(json '(lambda j: j["unchanged"] == j["row_count"] and not j["rejected"])(d["job"])')" = true ]; then
        return 0
    fi
    hid=$(json 'd["job"]["hid"]')
    api GET "/imports/$hid/rows?limit=500"
    found="$(json '[[r["row"], r["outcome"], r["key"], r["changes"], r["reasons"]] for r in d["items"] if r["outcome"] != "unchanged" and not ("'"${1:-}"'" == "tidied" and r["outcome"] == "update" and all(c.get("as_in_file") is not None for c in r["changes"]))][:3]')"
    [ "$found" = "[]" ] || printf ' %s' "$found"
}

# count_of TABLES ENTITY: how many records GET /exports/tables, kept in the file TABLES,
# says that the table holds.
count_of() {
    python3 -c '
import json, sys

print({t["entity"]: t["count"] for t in json.load(open(sys.argv[1], encoding="utf-8"))}.get(sys.argv[2], "none"))' "$1" "$2"
}

# tables_listed BEFORE: what the last response, GET /exports/tables, says of each table,
# beside examples/ and an earlier answer kept in the file BEFORE: its entity, the name of
# its file, whether its columns are the header of that file in examples/, and how many
# records it holds more than it did then. With "wanted" for BEFORE, what that is to be
# once every row of the examples is loaded, each a record of its own table: every table
# in the order of load_order, named by its file, the header its columns, and as many
# records more as the file has rows, and none more for the lists of $held_lists, which
# it held already.
tables_listed() {
    HELD="${held_lists[*]}" python3 -c '
import csv, json, os, sys

def header(name):
    with open(f"examples/{name}.csv", encoding="utf-8", newline="") as source:
        return next(csv.reader(source))

def rows(name):
    with open(f"examples/{name}.csv", encoding="utf-8", newline="") as source:
        return len(list(csv.DictReader(source)))

if sys.argv[1] == "wanted":
    held = os.environ["HELD"].split()
    print(json.dumps([[name.replace("-", "_"), name, True, 0 if name in held else rows(name)] for name in sys.argv[3:]]))
    sys.exit()
try:
    before = {t["entity"]: t["count"] for t in json.load(open(sys.argv[1], encoding="utf-8"))}
    now = json.load(open(sys.argv[2], encoding="utf-8"))
    print(json.dumps([[t["entity"], t["file"], t["columns"] == header(t["file"]), t["count"] - before.get(t["entity"], 0)] for t in now]))
except Exception as error:
    print(f"<{type(error).__name__}: {error}>")' "$1" "$work/body" "${load_order[@]}"
}

# templates TABLES: each table that GET /exports/tables, kept in the file TABLES, says
# holds nothing exports as its template: as CSV the header row of its file, the columns
# that list gives, and no more, which is read as an import with nothing to do; and as
# JSON the envelope with no records (P-286).
templates() {
    local entity name empty="" differing="" said
    for entity in $(python3 -c 'import json, sys; print(*(t["entity"] for t in json.load(open(sys.argv[1], encoding="utf-8")) if t["count"] == 0))' "$1"); do
        name=${entity//_/-}
        empty="$empty $name"
        api POST /exports "{\"entity\": \"$entity\", \"format\": \"csv\", \"own_values\": true}"
        cp "$work/body" "$work/template.csv"
        said="$status $(python3 -c '
import json, sys

columns = {t["entity"]: t["columns"] for t in json.load(open(sys.argv[1], encoding="utf-8"))}[sys.argv[3]]
print(open(sys.argv[2], encoding="utf-8", newline="").read() == ",".join(columns) + "\n")' "$1" "$work/template.csv" "$entity")"
        send "/imports/preview?entity=$entity&file_name=$name.csv" "$work/template.csv"
        said="$said $status $(job_counts)"
        api POST /exports "$(whole_body "$entity" json)"
        said="$said $status $(json '[d["entity"], d["records"]]')"
        [ "$said" = "200 True 201 [\"previewed\", 0, 0, 0, 0, 0] 200 [\"$entity\", []]" ] || differing="$differing$name: $said. "
    done
    expect "pkg each of the $(echo "$empty" | wc -w) tables that hold nothing exports as its template: as CSV the header row of its file, the columns that GET $prefix/api/v1/exports/tables gives, and no more, which previewed as an import is read with nothing to do; as JSON the envelope with no records (${empty# })" \
        "$differing" ""
}

# loads_back WHEN: every table that a file is taken for, exported whole as CSV and as
# JSON, holds the records that GET /exports/tables counts, as its file in the zip of
# every table does, and previewed as an import into this installation, the one it came
# from, changes nothing: every row unchanged and none rejected (P-286). WHEN begins its
# lines. It changes no record: each preview is kept as a job, and each zip is audited.
# Where the file of a release says that its input formats write records of a table
# otherwise than they are held, in $tidied, those are each an update of what a format
# writes, and nothing else (P-322).
loads_back() {
    local when=$1 name entity format count file got wanted tidy said
    api GET /exports/tables
    [ "$status" = 200 ] || return 0
    cp "$work/body" "$work/tables-whole.json"
    whole_zip csv
    whole_zip json
    for name in "${load_order[@]}"; do
        entity=${name//-/_}
        count=$(count_of "$work/tables-whole.json" "$entity")
        tidy=${tidied[$name]:-0}
        said="changes nothing: every row is unchanged, none rejected"
        if [ "$tidy" -gt 0 ]; then
            said="changes nothing but the $tidy that an input format of $version writes otherwise than $previous_version held it, each an update of that alone: every other row is unchanged, none rejected"
        fi
        got=""
        wanted=""
        for format in csv json; do
            file="$work/whole-$name.$format"
            api POST /exports "$(whole_body "$entity" "$format")"
            cp "$work/body" "$file"
            got="$got$format: $status $(beside_zip "$file" "$work/all.$format.zip" "$name.$format")"
            if [ "$format" = csv ]; then
                send "/imports/preview?entity=$entity&file_name=$name.csv" "$file"
            else
                send "/imports/preview?file_name=$name.json" "$file" application/json
            fi
            got="$got, previewed $status $(job_counts)$(rows_changed "$([ "$tidy" -gt 0 ] && echo tidied)"); "
            wanted="$wanted$format: 200 $count rows, as in the zip, previewed $(preview_status "$count") [\"previewed\", $count, 0, $tidy, $((count - tidy)), 0]; "
        done
        expect "pkg $when the $name table, exported whole as CSV and as JSON in the form that loads back, holds the $count records that GET /exports/tables counts, as the zip of every table does, and previewed back into this installation $said" \
            "$got" "$wanted"
    done
}

# The examples are imported into an inventory that does not hold them, as scenario S12
# has it, and the checks that follow this section make records of the same names by
# hand. So the database is backed up first and put back at the end, with the commands
# an operator has for it. Nothing can be deleted from an inventory.
files() {
    section "files: examples/ imported and exported through nginx under $prefix/"
    local before items_before tags_before groups_before places_before cover_before name entity rows item_rows hid filter wanted exported limit made
    local ahead_before=""

    expect "pkg the package ships the CSV and JSON files of examples/ in /usr/share/doc/hirdir/examples/, each as the repository has it" \
        "$(inside bash -c 'cd /usr/share/doc/hirdir/examples && sha256sum -- * | LC_ALL=C sort' 2>&1)" \
        "$(cd examples && sha256sum -- *.csv *.json | LC_ALL=C sort)"
    # From 0.9.11 the backup holds the long reports that the second process worked out
    # of the inventory as it is now, which the restore at the end is to bring back with
    # it. They are waited for, since the last change may be less than the half minute
    # old that the setting asks for.
    if keeps_ahead; then
        if wait_ahead 120; then
            pass "pkg before the backup, the second process has worked out the four long reports of the inventory as it is, by itself, and GET /kept-answers lists each as worked out ahead"
        else
            fail "pkg before the backup, the second process has worked out the four long reports of the inventory as it is, by itself, and GET /kept-answers lists each as worked out ahead (got $status, and worked out ahead: $(ahead_times))"
        fi
        ahead_before=$(ahead_rows)
    fi
    before=$(inside hirdir admin backup 2>/dev/null || true)
    check "pkg hirdir admin backup keeps the inventory as it is before any file is imported (${before:-no backup})" \
        inside test -s "${before:-/nonexistent}"
    api GET '/items?include_archived=true&include_drafts=true&limit=1'
    items_before=$(json_field total)
    api GET /tags
    tags_before=$(json 'len(d)')
    # After an upgrade, the groups of the release before are there, retired.
    api GET "${every_group/limit=1000/limit=1}"
    groups_before=$(json_field total)
    places_before=$(people_and_places)
    cover_before=$(records_of)
    # Every table, as it is before the examples: what holds nothing exports as the
    # template of its import (P-286).
    api GET /exports/tables
    cp "$work/body" "$work/tables-before.json"
    templates "$work/tables-before.json"

    for name in "${load_order[@]}"; do
        entity=${name//-/_}
        rows=$(table 'len(rows)' "examples/$name.csv")
        send "/imports/preview?entity=$entity&file_name=$name.csv" "examples/$name.csv"
        if held_list "$name"; then
            # A list that every inventory has from its install, as the examples write it.
            expect "S12 POST $prefix/api/v1/imports/preview with examples/$name.csv as its body: each of its $rows rows finds its record unchanged, since every inventory holds the list from its install" \
                "$status $(job_counts)$(rows_changed)" "$(preview_status "$rows") [\"previewed\", $rows, 0, 0, $rows, 0]"
            hid=$(json 'd["job"]["hid"]')
            apply_job "/imports/$hid/apply"
            expect "S12 POST $prefix/api/v1/imports/{hid}/apply changes none of the $rows" \
                "$status $(job_counts)" "202 [\"applied\", $rows, 0, 0, $rows, 0]"
            continue
        fi
        expect "S12 POST $prefix/api/v1/imports/preview with examples/$name.csv as its body: each of its $rows rows is to be created" \
            "$status $(job_counts)" "$(preview_status "$rows") [\"previewed\", $rows, $rows, 0, 0, 0]"
        hid=$(json 'd["job"]["hid"]')
        apply_job "/imports/$hid/apply"
        expect "S12 POST $prefix/api/v1/imports/{hid}/apply creates the $rows" \
            "$status $(job_counts)" "202 [\"applied\", $rows, $rows, 0, 0, 0]"
    done
    api GET /exports/tables
    expect "pkg GET $prefix/api/v1/exports/tables lists every table that a file is taken for, in the order of loading, each by the name of its file in examples/ and with the header of that file as its columns, and counts in each, beside the records it held before, the rows of its file: each row of the examples is a record of its own table, but those of the lists of ${held_lists[*]}, which it held already" \
        "$status $(tables_listed "$work/tables-before.json")" "200 $(tables_listed wanted)"
    item_rows=$(table 'len(rows)' examples/items.csv)
    api GET '/items?include_archived=true&include_drafts=true&limit=1'
    expect "S12 the item list holds the $item_rows items of the examples, beside the $items_before there were" \
        "$status $(json_field total)" "200 $((items_before + item_rows))"
    # What 0.4.0 added to the examples: minor items, networks, device groups with their
    # members, and addresses. Each list holds what its file holds.
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=is_major:eq:false' --data-urlencode 'limit=1'
    expect "S12 the minor items of the examples are there, each beneath the item its row names as its parent" \
        "$status $(json_field total)" "200 $(table 'sum(1 for r in rows if r["parent"])' examples/items.csv)"
    api GET '/networks?limit=1'
    made="$status $(json_field total)"
    api GET '/device-groups?limit=1000'
    made="$made $status $(json_field total) $(json 'sum(g["member_count"] for g in d["items"])')"
    api GET '/addresses?limit=1'
    expect "S12 and so are the networks, the device groups with their current members, and the addresses" \
        "$made $status $(json_field total)" \
        "200 $(table 'len(rows)' examples/networks.csv) 200 $(table 'len(rows)' examples/device-groups.csv) $(table 'sum(1 for r in rows if not r["left_on"])' examples/device-group-members.csv) 200 $(table 'len(rows)' examples/addresses.csv)"
    # What 0.5.0 added to them: regions, sites and locations, contacts and their
    # assignments, and the members of owners, with the items and the groups placed.
    examples_places "$places_before"
    # What 0.6.0 added to them: support agreements, contracts and what they cover,
    # purchase requests and their lines, external systems and registrations, capacity
    # lines, and a replacement.
    examples_cover "$cover_before"

    # What the examples show of 0.4.1: a stack whose master is not the one intended, an
    # address that two routers share, a duplicate that is a mistake, and items with a
    # condition and an observed status.
    authorized GET "$prefix/api/v1/device-groups" --get --data-urlencode 'filter=member.serial_number:eq:fcw0000y001'
    expect "S19 the core stack of the examples is found by the serial number of its first switch, the master that is intended, and shows that of its second, the master that is seen, and says which it shows" \
        "$status $(json '[[g["name"], g["serial_number"], g["serial_source"], g["master"]["serial_number"], g["observed_master"]["serial_number"], g["master_as_intended"]] for g in d["items"]]')" \
        '200 [["site2-sw-core", "FCW0000Y002", "observed", "FCW0000Y001", "FCW0000Y002", false]]'
    authorized GET "$prefix/api/v1/addresses" --get --data-urlencode 'filter=address:eq:192.0.2.254'
    expect "S23 the address that the two routers of the examples share is held once, by their cluster, as a virtual address" \
        "$status $(json '[[a["group"]["name"], a["item_hid"], a["role"], a["family"]] for a in d["items"]]')" \
        '200 [["site2-rtr-wan", null, "virtual", 4]]'
    api GET '/reports/duplicates?limit=1000'
    expect "S23 so GET $prefix/api/v1/reports/duplicates lists the one address of the examples that is held twice by mistake, on two virtual machines, and no other" \
        "$status $(json '[[p["address"], p["network"], p["count"], sorted(h["name"] for h in p["holders"])] for p in d["items"]]')" \
        '200 [["198.51.100.10", null, 2, ["netconfig-01", "netmon-01"]]]'
    wanted=$(table '[sum(1 for r in rows if r["condition"] == c and r["lifecycle_state"] != "Archived" and r["record_status"] == "active") for c in ("good", "degraded", "suspect", "failed", "untested")]' examples/items.csv)
    made=""
    for name in good degraded suspect failed untested; do
        api GET "/items?filter=condition:eq:$name&limit=1"
        made="${made:+$made, }$(json_field total)"
    done
    expect "pkg the item list finds the items of the examples by their condition: good, degraded, suspect, failed and untested, as many of each as examples/items.csv has" \
        "[$made]" "$wanted"
    api GET '/items?filter=hostname:eq:site2-rtr-wan-02'
    expect "pkg a router of the examples that is Down, not expected online and observed unreachable has a health of degraded, not failed, and says why" \
        "$status $(json '[[i["lifecycle_state"], i["expected_online"], i["condition"], i["observed_status"], i["health"]] for i in d["items"]]')" \
        '200 [["Down", false, "good", "unreachable", {"reasons": ["it is observed unreachable"], "value": "degraded"}]]'
    api GET '/device-groups?filter=name:eq:site2-sw-floor'
    expect "pkg the floor stack of the examples, which is to have three members and has two, one of them degraded, is degraded and says both" \
        "$status $(json '[[g["expected_members"], g["member_count"], g["health"]["value"], len(g["health"]["reasons"])] for g in d["items"]]')" \
        '200 [[3, 2, "degraded", 2]]'
    api GET '/reports/summary?by=condition'
    expect "pkg GET $prefix/api/v1/reports/summary holds no money: no est_value and no annual_support_cost, in its totals or in a row" \
        "$status $(json 'sorted({k for record in [d["totals"], *d["rows"]] for k in record if k in ("est_value", "annual_support_cost")})')" "200 []"
    expect "pkg it counts every component once by health: good, degraded, failed and unknown add up to the component count" \
        "$(json 'sum(d["totals"]["by_health"].values()) - d["totals"]["component_count"]')" 0
    expect "pkg and by condition: the components of each condition in its totals are those of the row of that condition when the summary is asked for by condition" \
        "$(json 'sorted([c["key"] or "", c["component_count"]] for c in d["totals"]["by_condition"])')" \
        "$(json 'sorted([r["key"] or "", r["component_count"]] for r in d["rows"])')"
    api GET '/reports/management'
    expect "pkg GET $prefix/api/v1/reports/management holds the money, and neither condition nor health: items, components, estimated value and annual support cost, with the filter of the items it counts (P-206)" \
        "$status $(json 'sorted(d["totals"])')" '200 ["annual_support_cost", "component_count", "est_value", "filter", "items"]'
    api GET '/reports/management?by=health'
    expect "pkg and is not to be had by health" "$status $(json 'd["errors"][0]["field"]')" "422 query.by"
    # The one licence of the examples is of quantity 1: a quantity multiplies weight and
    # cost, and 250 of it made nearly all of the examples' cost.
    api GET /reports/summary
    made=$(json 'float(d["totals"]["support_weight"])')
    api GET /reports/management
    expect "pkg the examples weigh and cost what examples/ says: a support weight of 32 and an annual support cost of 67140.00 in all, with the licence for 250 devices counted once" \
        "$made $(json 'd["totals"]["annual_support_cost"]') $(table '[r["quantity"] for r in rows if r["name"] == "NetConfig Manager"]' examples/items.csv)" \
        '32.0 67140.00 ["1"]'

    for name in "${load_order[@]}"; do
        entity=${name//-/_}
        rows=$(table 'len(rows)' "examples/$name.csv")
        send "/imports/preview?entity=$entity&file_name=$name.csv" "examples/$name.csv"
        expect "S13 examples/$name.csv a second time: each of its $rows rows finds its record unchanged" \
            "$status $(job_counts)" "$(preview_status "$rows") [\"previewed\", $rows, 0, 0, $rows, 0]"
        hid=$(json 'd["job"]["hid"]')
        # A JSON file names its entity in its envelope, so the URL leaves it out.
        send "/imports/preview?file_name=$name.json" "examples/$name.json" application/json
        expect "S13 and examples/$name.json, the same records as JSON: unchanged as well" \
            "$status $(job_counts)" "$(preview_status "$rows") [\"previewed\", $rows, 0, 0, $rows, 0]"
        apply_job "/imports/$hid/apply"
        expect "S13 applied, the second import of examples/$name.csv changes nothing" \
            "$status $(job_counts)" "202 [\"applied\", $rows, 0, 0, $rows, 0]"
    done

    # A filtered export. What it must hold is read from examples/items.csv, with the
    # same filter written in Python.
    filter='lifecycle_state:eq:Prod catalog.pid:glob:C93*'
    wanted=$(table '[r["hostname"] for r in sorted(rows, key=lambda r: r["hostname"]) if r["lifecycle_state"] == "Prod" and r["pid"].startswith("C93")]' examples/items.csv)
    expect "pkg the examples hold items for that filter to find, and others for it to leave out" \
        "$(table '0 < len([r for r in rows if r["lifecycle_state"] == "Prod" and r["pid"].startswith("C93")]) < len(rows)' examples/items.csv)" true
    api POST /exports "$(export_request csv "$filter")"
    expect "S16 POST $prefix/api/v1/exports as CSV, items in Prod of a model like C93*, by host name: the rows the examples have for it" \
        "$status $(table '[r["hostname"] for r in rows]')" "200 $wanted"
    expect "S16 it comes as a CSV file to keep" \
        "$(header content-type | cut -d';' -f1) $(header content-disposition | grep -c '^attachment; filename=".*\.csv"$')" "text/csv 1"
    expect "S16 hid is its first column, and every row has an HID of its own" \
        "$(table '[head[0], len({r["hid"] for r in rows if r["hid"]}) == len(rows)]')" '["hid", true]'
    cp "$work/body" "$work/export.csv"
    exported=$(table '[r["hid"] for r in rows]' "$work/export.csv")
    authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=$filter" --data-urlencode 'sort=hostname'
    expect "S16 and they are the items that the list gives for the same filter, in the same order" \
        "$status $(json '[i["hid"] for i in d["items"]]')" "200 $exported"
    api POST /exports "$(export_request json "$filter" hostname serial_number)"
    expect "S16 the same export as JSON with two columns named: the envelope of an import, and hid first in every record" \
        "$status $(header content-type | cut -d';' -f1) $(json '[d["schema"], d["entity"], sorted({tuple(r) for r in d["records"]})]')" \
        '200 application/json ["hirdir/1", "items", [["hid", "hostname", "serial_number"]]]'
    expect "S16 with the same items in the same order" "$(json '[r["hid"] for r in d["records"]]')" "$exported"

    # The form of an export that is made to be imported back: the values the records
    # hold themselves, and each row with its HID.
    api POST /exports '{"entity": "items", "format": "csv", "own_values": true, "include_archived": true, "include_drafts": true}'
    cp "$work/body" "$work/round-trip.csv"
    rows=$(table 'len(rows)' "$work/round-trip.csv")
    check "pkg an export of every item with its own values, the archived one and the draft among them, holds the $item_rows of the examples ($rows rows)" \
        test "$rows" -ge "$item_rows"
    send "/imports/preview?entity=items&file_name=round-trip.csv" "$work/round-trip.csv"
    expect "pkg imported back as it is, every row finds its record by HID, unchanged" \
        "$status $(job_counts)" "$(preview_status "$rows") [\"previewed\", $rows, 0, 0, $rows, 0]"

    # nginx refuses a body of more than a megabyte unless it is told otherwise, and the
    # snippet of the package tells it: client_max_body_size 100m, the limit of a reference
    # file, which is larger than an import's.
    large_file "$work/large.csv" Cisco C9300-48P
    check "pkg a file of $large_rows items is written that is larger than 1 MB ($(megabytes "$work/large.csv"))" \
        test "$(stat -c %s "$work/large.csv")" -gt 1048576
    send "/imports/preview?entity=items&file_name=large.csv" "$work/large.csv"
    expect "pkg nginx lets it through under $prefix/, and it is previewed: $large_rows items to create" \
        "$status $(job_counts)" "$(preview_status "$large_rows") [\"previewed\", $large_rows, $large_rows, 0, 0, 0]"
    hid=$(json 'd["job"]["hid"]')
    apply_job "/imports/$hid/apply" --header 'Idempotency-Key: package-test-large-import'
    expect "pkg and applied in the background, with an Idempotency-Key" \
        "$status $(job_counts)" "202 [\"applied\", $large_rows, $large_rows, 0, 0, 0]"
    authorized POST "$prefix/api/v1/imports/$hid/apply" --header 'Idempotency-Key: package-test-large-import'
    expect "pkg sent again with the same key, the apply is answered with the first answer, the job as it was begun, and marked as replayed" \
        "$status $(header idempotency-replayed) $(job_counts)" "202 true [\"queued\", $large_rows, $large_rows, 0, 0, 0]"
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=hostname:glob:pkgtest-sw-*' --data-urlencode 'limit=1'
    expect "pkg and the $large_rows items are there once" "$status $(json_field total)" "200 $large_rows"

    limit_files
    limit=$((20 * 1024 * 1024))
    send '/imports/preview?entity=tags' "$work/at-the-limit.csv"
    expect "pkg a body of exactly 20 MB passes nginx and is answered by hirdir, which refuses the file for its unknown column" \
        "$status $(header content-type) $(json 'd["errors"][0]["field"]')" "422 application/problem+json column"
    send '/imports/preview?entity=tags' "$work/over-the-limit.csv"
    expect "pkg a body of 20 MB and one byte passes nginx, which takes the 100 MB of a reference file, and is refused by hirdir itself: a 413 that is a problem document, which names the limit, with the request ID that every answer of hirdir carries" \
        "$status $(header content-type) $(json '"is at most 20 MB" in d["detail"]') $([ -n "$(header x-request-id)" ] && echo request-id)" \
        "413 application/problem+json true request-id"
    expect "pkg sent straight to the service, past nginx, a body of that size is refused by hirdir in the same way" \
        "$(past_nginx $((limit + 1)))" "413 application/problem+json"
    send '/imports/preview?entity=tags' "$work/thirty.csv"
    expect "pkg an import of 30 MB is answered by hirdir with the same 413 problem document: hirdir reads the rest of the body before it answers, so nginx, still sending, does not turn the answer into a 502" \
        "$status $(header content-type) $(json '"is at most 20 MB" in d["detail"]')" "413 application/problem+json true"
    send '/imports/preview?entity=tags' "$work/too-many-rows.csv"
    expect "pkg a file of 100,001 rows, which nginx takes, is refused by hirdir with its own 413, and nginx passes that on as it is" \
        "$status $(header content-type) $(json_field title)" "413 application/problem+json Too large"
    check "pkg with the request ID that every answer of hirdir carries" test -n "$(header x-request-id)"

    client_commands "$filter"
    structure
    health_and_counting
    geography
    operators_and_plans
    cover_and_purchases
    first_file
    multiplied_and_seen
    tools_and_bundle
    # From 0.9.13: every table exported whole and loaded back, while the inventory holds
    # the examples and everything that the checks made beside them; and a person made in
    # one request, which the restore below takes away again with the rest. From 0.9.14:
    # a person's own profile, a retired account and a person retired together. From
    # 0.9.15: an account with no role, and the access codes that are made. From 0.9.17:
    # the kind of an account, agents, and where a role comes from.
    every_table
    people_at_once
    own_and_retired
    roles_and_codes
    agents_and_kinds

    section "files: the examples taken out again by hirdir admin reset, and the inventory from before them restored, under $prefix/"
    # A file and a link on a location of the examples, from 0.9.0, for the reset to clear
    # with the content of the file.
    api GET '/locations?limit=1'
    hid=$(json '[l["hid"] for l in d["items"]][0]')
    reference_file "$work/reset-plan.pdf" pdf 0.2
    upload "$work/reset-plan.pdf" reset-plan.pdf floor_plan "Plan before the reset" "$hid"
    made=$status
    api POST /reference-files/links "{\"title\": \"Plan kept elsewhere\", \"kind\": \"floor_plan\", \"url\": \"https://www.example.net/plans/reset\", \"attach_to\": [\"$hid\"]}"
    expect "pkg a file and a link on a location of the examples, from 0.9.0, for the reset to clear" "$made $status" "201 201"

    # From 0.9.11 a reset clears the long reports that the second process keeps, too.
    # Here nobody has changed its setting: half a minute after the upload just made, the
    # last of the changes, it works out those of the examples, which are the reports
    # with the most in them that this test has. They are waited for, so that the table
    # holds its four rows when the service is stopped and the tables are counted, however
    # far the second process had come; and the check then works each out anew.
    if keeps_ahead; then
        api GET '/audit-events?limit=1'
        made=$(json 'd["items"][0]["at"]')
        wait_ahead 150 "$made" || true
        expect "pkg with reports_ahead_after_seconds as it is installed, at 30, the second process works out the four long reports of the examples by itself, each no sooner than half a minute after the last change, the link just made, and keeps them" \
            "$status $(ahead_after "$made" 30 150)" "200 all four"
        api POST /kept-answers/check
        expect "pkg and POST /kept-answers/check, which works each of them out anew, finds none that differs from its row" \
            "$status $(json '[d["checked"] >= 4, d["differed"]]')" '200 [true, []]'
    fi

    # hirdir admin reset is how a site clears test data, on the server and nowhere else.
    # Here it clears the examples and what structure(), geography(),
    # operators_and_plans(), cover_and_purchases() and multiplied_and_seen() made beside
    # them, a replacement among it, before the backup puts back what the checks need.
    local code=0
    inside hirdir admin reset --yes >"$work/reset.out" 2>&1 || code=$?
    expect "pkg hirdir admin reset refuses while the service is running, and says to stop it" \
        "$code $(grep -c 'stop it first' "$work/reset.out")" "1 1"
    code=0
    inside hirdir admin load-examples >"$work/load-examples.out" 2>&1 || code=$?
    expect "pkg hirdir admin load-examples refuses while the service is running too, and says to stop it" \
        "$code $(grep -c 'stop it first' "$work/load-examples.out")" "1 1"
    check "pkg systemctl stop hirdir, to put the inventory back as it was" inside systemctl stop hirdir.service
    code=0
    echo no | inside --fed hirdir admin reset >"$work/reset.out" 2>&1 || code=$?
    expect "pkg with the service stopped it asks for the word reset, and without it changes nothing: every table that a reset clears holds rows, the replacements, groups, members, networks and addresses of 0.4.0, the regions, sites, locations, contacts, operators, assignments and members of owners of 0.5.0, the agreements, contracts, coverage, purchase requests, purchase lines, external systems, registrations and capacity lines of 0.6.0, and the targets of a capacity line, the records of the capacity balance, the contacts of the contracts and the renewal alerts that were seen of 0.7.0, and the circuits, their carriers, cost lines, devices and contacts, the contacts of vendors and the circuit groups with their members of 0.8.0, and the references and what they are on of 0.9.0 too, the IDs of records in other systems and the members seen of a stack of 0.9.20, and the long reports that the second process of 0.9.11 keeps, which are no record" \
        "$code $(grep -c 'nothing was changed' "$work/reset.out") $(inventory_left)" "1 1 $inventory_tables users"
    local people lists=""
    people=$(people_kept)
    if [ -n "$(tables_there countries)" ]; then
        lists="$(table_rows countries "$(table_columns countries)") | $(table_rows states "$(table_columns states)")"
    fi
    code=0
    inside hirdir admin reset --yes >"$work/reset.out" 2>&1 || code=$?
    expect "pkg hirdir admin reset --yes clears the inventory, every one of those tables, what was kept of the long reports with it, and keeps the accounts" \
        "$code $(inventory_left)" "0 users"
    # From 0.9.18 the lists of countries and states, as the choices are (P-321).
    if [ -n "$lists" ]; then
        expect "pkg and keeps the lists of countries and states, every row as it was" \
            "$(table_rows countries "$(table_columns countries)") | $(table_rows states "$(table_columns states)")" "$lists"
    fi
    expect "pkg and keeps the contact that each user is, as it was, with its history: ${people%% contacts*} contacts, and nothing else of the contacts" \
        "$(people_kept) $(sqlite_value /var/lib/hirdir/hirdir.db 'SELECT count(*) FROM contacts')" "$people ${people%% contacts*}"
    expect "pkg it erases the content of the file from the store, says so, and its backup holds it beside it" \
        "$(grep -c '^the content of 1 files was erased from /var/lib/hirdir/files; the backup holds it in /var/lib/hirdir/backups/files$' "$work/reset.out") $(inside find /var/lib/hirdir/files -type f ! -path '*/.incoming/*' 2>&1 | wc -l) $(inside test -f "/var/lib/hirdir/backups/files/$(sha "$work/reset-plan.pdf" | cut -c1-2)/$(sha "$work/reset-plan.pdf")" && echo held)" \
        "1 0 held"
    expect "pkg it took a backup first and says how to put it back" \
        "$(grep -c '^backup: /var/lib/hirdir/backups/hirdir-' "$work/reset.out") $(grep -c 'hirdir admin restore /var/lib/hirdir/backups/hirdir-' "$work/reset.out")" "1 1"

    # hirdir admin load-examples loads the examples into the empty inventory that the
    # reset left, from the copy inside the application, which a host whose dpkg leaves
    # out /usr/share/doc has too, and a reset takes them again (P-166).
    local example_files loaded_files name left_out="" differing
    example_files=$(inside ls /usr/share/doc/hirdir/examples | grep -c '\.csv$' || true)
    loaded_files=$example_files
    # From 0.9.18 it leaves out the lists that a reset keeps (P-321).
    for name in "${held_lists[@]}"; do
        if inside test -f "/usr/share/doc/hirdir/examples/$name.csv"; then
            loaded_files=$((loaded_files - 1))
            left_out="$left_out $name.csv"
        fi
    done
    code=0
    inside hirdir admin load-examples >"$work/load-examples.out" 2>&1 || code=$?
    expect "pkg hirdir admin load-examples loads each of the $loaded_files files of the examples${left_out:+ but${left_out}, the lists that every inventory has and a reset keeps}, from inside the application, into the inventory that the reset emptied" \
        "$code $(grep -c '^loading the examples from /opt/hirdir/.*/hirdir/examples:$' "$work/load-examples.out") $(grep -cE '^ +[0-9,]+  [a-z-]+[.]csv$' "$work/load-examples.out") $(grep -cE "^ +[0-9,]+  (${held_lists[*]// /|})[.]csv$" "$work/load-examples.out") $(grep -c '^loaded [0-9,]* records of the examples$' "$work/load-examples.out")" \
        "0 1 $loaded_files 0 1"
    differing=$(inside --fed bash -s <<'SH'
cd /usr/share/doc/hirdir/examples &&
    for f in *.csv; do cmp -s "$f" /opt/hirdir/venv/lib/python*/site-packages/hirdir/examples/"$f" || echo "$f"; done
echo same
SH
)
    expect "pkg the examples inside the application are those in /usr/share/doc/hirdir/examples" "$differing" same
    code=0
    inside hirdir admin load-examples >"$work/load-examples.out" 2>&1 || code=$?
    expect "pkg a second hirdir admin load-examples refuses, since the inventory holds the examples, and changes nothing" \
        "$code $(grep -c '^hirdir: the inventory is not empty' "$work/load-examples.out")" "1 1"
    code=0
    inside hirdir admin reset --yes >"$work/reset.out" 2>&1 || code=$?
    expect "pkg hirdir admin reset takes the examples again, every one of the tables of the inventory, and keeps the accounts" \
        "$code $(inventory_left)" "0 users"
    check "pkg hirdir admin restore of the backup taken before the examples were imported" \
        inside hirdir admin restore "${before:-/nonexistent}"
    check "pkg systemctl start hirdir" inside systemctl start hirdir.service
    if wait_ready; then
        pass "pkg hirdir answers again through nginx"
    else
        fail "pkg hirdir answers again through nginx (got $status)"
    fi
    # The restore brought kept_answers back with the inventory that its rows were worked
    # out of, so each is good again, and the second process, which has started by now,
    # found nothing to work out.
    if keeps_ahead; then
        api GET /kept-answers
        expect "pkg the restore brought back, with the inventory, the four long reports that the second process had worked out of it: each is listed as worked out ahead, at the moment it was worked out before the backup, and none was worked out again" \
            "$status $(ahead_times)" "200 $ahead_before"
    fi
    api GET '/items?include_archived=true&include_drafts=true&limit=1'
    expect "pkg and the item list is as it was before the examples, for the checks that follow" \
        "$status $(json_field total)" "200 $items_before"
    api GET /tags
    expect "pkg with no tag left of those the examples brought" "$status $(json 'len(d)')" "200 $tags_before"
    api GET "${every_group/limit=1000/limit=1}"
    made=$(json_field total)
    api GET "${every_address/limit=1000/limit=1}"
    expect "pkg and no device group and no address but those there were before" "$status $made $(json_field total)" "200 $groups_before 0"
}

# every_table: the tables that a file is taken for, all at once and one by one, through
# nginx, while files() has the examples loaded and what the checks made beside them
# (P-286, R11.9): the zip of every table, as CSV and as JSON, named as a download is and
# holding a file to each table in the order of loading, audited as the export of one
# table is not; hirdir export --all, which writes the same files; and each table loaded
# back as nothing to change.
every_table() {
    section "every table that a file is taken for, exported whole through nginx under $prefix/: one zip of them all, each table by itself, and each loaded back"
    local events format name made
    api GET '/audit-events?limit=1'
    events=$(json_field total)
    api POST /exports "$(whole_body tags csv)"
    made=$status
    api GET '/audit-events?limit=1'
    expect "pkg POST $prefix/api/v1/exports of one table writes no audit event, as before" \
        "$made $(json_field total)" "200 $events"
    for format in csv json; do
        whole_zip "$format"
        name=$(header content-disposition | sed -n 's/^attachment; filename="\(.*\)"$/\1/p')
        expect "pkg POST $prefix/api/v1/exports/all as $format answers one zip, named for the product, the whole, the format and the moment, which holds a file to each table, named as examples/ names it, in the order of loading" \
            "$status $(header content-type) $(printf '%s\n' "$name" | grep -cE "^hirdir-all-$format-[0-9]{8}T[0-9]{6}[-+][0-9]{4}\.zip\$") $(zip_names "$work/all.$format.zip")" \
            "200 application/zip 1 $(printf "%s.$format " "${load_order[@]}" | sed 's/ $//')"
        api GET '/audit-events?limit=1'
        expect "pkg and it is audited, as the export of one table is not: one event more, an export of the inventory, of no record, by $admin through the API, which names that file, the format and the ${#load_order[@]} tables" \
            "$(json_field total) $(json '(lambda e: [e["action"], e["record_type"], e["record_hid"], e["actor_name"], e["via"], {c["field"]: str(c["new"]) for c in e["changes"]}])(d["items"][0])')" \
            "$((events + 1)) [\"export\", \"inventory\", null, \"$admin\", \"api\", {\"file_name\": \"$name\", \"format\": \"$format\", \"tables\": \"${#load_order[@]}\"}]"
        events=$((events + 1))
    done
    inside rm -f /tmp/package-test-all.zip
    cli_run "$work/cli-all.out" export --all --output /tmp/package-test-all.zip
    # Read through the container's own view: its /tmp is a tmpfs that docker cp does not see.
    inside cat /tmp/package-test-all.zip >"$work/cli-all.zip" 2>/dev/null || true
    api GET '/audit-events?limit=1'
    expect "pkg hirdir export --all writes the zip of every table, as CSV, to the file it is given, with the very files that POST /exports/all gave, and is audited as made through the command line" \
        "$code $(zips_same "$work/all.csv.zip" "$work/cli-all.zip") $(json_field total) $(json '[d["items"][0]["action"], d["items"][0]["record_type"], d["items"][0]["via"]]')" \
        "0 same $((events + 1)) [\"export\", \"inventory\", \"cli\"]"
    loads_back "with the examples and what the checks made beside them,"
}

# people_held: how many users, contacts, operators, grants of a role, memberships of a
# group and audit events there are, on one line.
people_held() {
    local held
    api GET '/users?limit=1'
    held="$(json_field total) users"
    api GET /exports/tables
    held="$held, $(json '[t["count"] for t in d if t["entity"] == "contacts"]') contacts, $(json '[t["count"] for t in d if t["entity"] == "operators"]') operators"
    api GET /role-grants
    held="$held, $(json 'len(d)') grants"
    api GET /user-groups
    held="$held, $(json 'sum(g["member_count"] for g in d)') memberships"
    api GET '/audit-events?limit=1'
    echo "$held, $(json_field total) events"
}

# people_at_once: R12.8 and R11.10, which have no scenario of their own yet (P-280 to
# P-283, P-285, P-288), through nginx: the colours that a form offers, read with a
# View-only token; a person made in one request a user, the contact it is and the
# operator it works as, with a role and two groups, each part audited under that
# request, and a request refused in its last part that makes nothing; the gaps of the
# users; and the users as a file for an Admin, with no access code and no token in it,
# audited, and refused to the others. files() runs it before the restore that takes it
# all away again.
people_at_once() {
    section "a person made a user, a contact and an operator in one request, the gaps of the users, the colours and the users as a file, through nginx under $prefix/"
    local admin_token=$token made got held request reader secret first second colour contact
    local onboarded_code name events looked=0 found=0 value usernames gap

    # A View-only service account, which has neither a contact nor an operator, and reads
    # the colours.
    api POST /users '{"username": "pkg-desk-reader", "kind": "service", "role": "viewer"}'
    made="$status $(json '[d["operator"], d["user"]["operators"], d["user"]["notes"]]')"
    reader=$(json 'd["user"]["hid"]')
    api POST "/users/$reader/service-tokens" '{"name": "package test, the users file"}'
    made="$made $status"
    secret=$(json_field secret)
    token=$secret
    api GET /colours
    cp "$work/body" "$work/colours.json"
    made="$made $status"
    token=$admin_token
    api GET '/operators?include_drafts=true&limit=1000'
    expect "pkg GET $prefix/api/v1/colours, read with a View-only token, gives the grid of 64, eight rows of eight, and the slider of 32, each of them a colour of the grid, every one written #rrggbb; and the next colour for an operator, one of the slider that no operator that is not retired has" \
        "$made $(python3 -c '
import json, sys

colours = json.load(open(sys.argv[1], encoding="utf-8"))
held = {(o["colour"] or "").lower() for o in json.load(open(sys.argv[2], encoding="utf-8"))["items"] if o["record_status"] != "retired"}
grid, slider, after = colours["grid"], colours["slider"], colours["next_for_operators"]
every = [c for row in grid for c in row]
written = all(len(c) == 7 and c[0] == "#" and all(x in "0123456789abcdef" for x in c[1:]) for c in every + slider)
print(json.dumps([len(grid), sorted({len(row) for row in grid}), len(set(every)), len(slider), len(set(slider)), set(slider) <= set(every), written, after in slider, after not in held or set(slider) <= held]))' "$work/colours.json" "$work/body" 2>&1)" \
        "201 [null, [], null] 201 200 [8, [8], 64, 32, 32, true, true, true, true]"
    colour=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1], encoding="utf-8"))["next_for_operators"])' "$work/colours.json")

    # One request: the user, its contact, its operator with the label and the colour left
    # to the server, its role, two groups and its notes.
    api POST /user-groups '{"name": "Package Test Engineers"}'
    first=$(json_field hid)
    api POST /user-groups '{"name": "Package Test Night Shift"}'
    second=$(json_field hid)
    api POST /users "{\"username\": \"pkg-onboarded\", \"contact\": {\"name\": \"Example Onboarded Person\", \"email\": \"onboarded.person@example.net\", \"phone\": \"+1 555 0171\"}, \"operator\": {}, \"role\": \"inventory\", \"group_hids\": [\"$second\", \"$first\"], \"notes\": \"Made in one step by the package test\"}"
    request=$(header x-request-id)
    onboarded_code=$(json_field access_code)
    contact=$(json 'd["user"]["contact_hid"]')
    expect "pkg POST $prefix/api/v1/users makes in one request a user, the contact it is, the operator it works as, with the username as its label and the next colour, $colour, its role, two memberships and its notes; and answers the access code, the operator, which is internal and names the user, and the user with that operator" \
        "$status $(json '(lambda u, o: [bool(d["access_code"]), u["username"], u["contact"]["name"], u["contact"]["email"], u["role"], sorted(g["name"] for g in u["groups"]), u["notes"], o["label"], o["colour"], o["contact_hid"] == u["contact_hid"], o["scope"], o["user"]["username"], [[b["hid"] == o["hid"], b["label"], b["colour"], b["record_status"]] for b in u["operators"]]])(d["user"], d["operator"])')" \
        "201 [true, \"pkg-onboarded\", \"Example Onboarded Person\", \"onboarded.person@example.net\", \"inventory\", [\"Package Test Engineers\", \"Package Test Night Shift\"], \"Made in one step by the package test\", \"pkg-onboarded\", \"$colour\", true, \"internal\", \"pkg-onboarded\", [[true, \"pkg-onboarded\", \"$colour\", \"active\"]]]"
    api GET "/audit-events?request_id=$request&limit=100"
    expect "pkg and each part is audited as if it were made by itself, all under that one request: the contact, made and given the user, the user, the grant of its role, its two memberships and the operator" \
        "$status $(json 'sorted([e["action"], e["record_type"]] for e in d["items"])')" \
        '200 [["add_member", "user_group"], ["add_member", "user_group"], ["create", "contact"], ["create", "operator"], ["create", "user"], ["grant_role", "user"], ["update", "contact"]]'
    sign_in pkg-onboarded "$onboarded_code"
    made=$status
    api GET /auth/me
    made="$made $(json_field role)"
    api GET "/contacts/$contact"
    made="$made $status $(json '[d["is_user"], d["is_operator"], [o["label"] for o in d["operators"]]]')"
    token=$admin_token
    expect "pkg the person signs in with that access code, holds Inventory, and reads of the contact it is that it is a user and stands behind its operator" \
        "$made" '200 inventory 200 [true, true, ["pkg-onboarded"]]'

    # A second request, refused in its last part: everything before the operator was
    # made by then, and all of it is undone.
    held=$(people_held)
    api POST /users "{\"username\": \"pkg-refused\", \"contact\": {\"name\": \"Example Refused Person\"}, \"role\": \"viewer\", \"group_hids\": [\"$first\", \"$second\"], \"notes\": \"Never made\", \"operator\": {\"label\": \"pkg-onboarded\"}}"
    made="$status $(json '[[e["field"] for e in d.get("errors", [])], (d.get("existing") or {}).get("label")]')"
    api GET '/users?q=pkg-refused'
    made="$made $(json_field total)"
    authorized GET "$prefix/api/v1/contacts" --get --data-urlencode 'filter=name:eq:Example Refused Person'
    made="$made $(json_field total)"
    expect "pkg a second such request, refused in its last part, an operator of a label that the first one's has, is a 409 that names that field and that operator, and leaves nothing: no user, no contact, no operator, no grant, no membership and no event more ($held)" \
        "$made $(people_held)" "409 [[\"operator.label\"], \"pkg-onboarded\"] 0 0 $held"

    # The gaps of the list of users, among those of this pass. From 0.9.15 a person is
    # made with a role (P-299).
    api POST /users '{"username": "pkg-plain", "contact": {"name": "Example Plain Person"}, "role": "viewer"}'
    made="$status $(json '[d["operator"], d["user"]["operators"]]')"
    got=""
    for gap in contact=none contact=some operator=none operator=some; do
        api GET "/users?$gap&limit=1000"
        got="$got $status $(json '[u["username"] for u in d["items"] if u["username"] in ("'"$admin"'", "pkg-onboarded", "pkg-plain", "pkg-desk-reader")]')"
    done
    expect "pkg GET $prefix/api/v1/users finds the gaps: with no contact, $admin, whom hirdir admin made with none; with one, the two persons made here; behind no operator, $admin and the person made without one; behind one, the person made with its operator; and the service account in none of them" \
        "$made$got" "201 [null, []] 200 [\"$admin\"] 200 [\"pkg-onboarded\", \"pkg-plain\"] 200 [\"$admin\", \"pkg-plain\"] 200 [\"pkg-onboarded\"]"

    # The users as a file, for an Admin.
    api GET '/users?limit=1000'
    usernames=$(json '[u["username"] for u in d["items"]]')
    api GET '/audit-events?limit=1'
    events=$(json_field total)
    authorized POST "$prefix/api/v1/users/export"
    cp "$work/body" "$work/users.csv"
    name=$(header content-disposition | sed -n 's/^attachment; filename="\(.*\)"$/\1/p')
    expect "pkg POST $prefix/api/v1/users/export gives an Admin the users as CSV, named for the product and the moment, a row to each user, by username, in its fourteen columns, answerable after kind" \
        "$status $(header content-type | cut -d';' -f1) $(printf '%s\n' "$name" | grep -cE '^hirdir-users-[0-9]{8}T[0-9]{6}[-+][0-9]{4}\.csv$') $(table head "$work/users.csv") $(table '[r["username"] for r in rows]' "$work/users.csv")" \
        "200 text/csv 1 [\"username\", \"name\", \"email\", \"phone\", \"phone2\", \"role\", \"groups\", \"operators\", \"kind\", \"answerable\", \"state\", \"record_status\", \"last_sign_in_at\", \"notes\"] $usernames"
    expect "pkg each row says what its user is: the person made in one request its contact, with a number guarded as a spreadsheet would take it for a formula, its role, its two groups, its operator, that it has signed in, and its notes; the plain one its contact and its role; the service account its role and its kind; and $admin its role, and that it has signed in; none answerable to anybody, which is an agent's alone; and each is active, none of them retired" \
        "$(table '[[r["username"], r["name"], r["email"], r["phone"], r["role"], r["groups"], r["operators"], r["kind"], r["answerable"], r["state"], r["record_status"], bool(r["last_sign_in_at"]), r["notes"]] for r in rows if r["username"] in ("'"$admin"'", "pkg-onboarded", "pkg-plain", "pkg-desk-reader")]' "$work/users.csv")" \
        "$(python3 -c '
import json, sys

print(json.dumps([
    [sys.argv[1], "", "", "", "admin", "", "", "person", "", "enabled", "active", True, ""],
    ["pkg-desk-reader", "", "", "", "viewer", "", "", "service", "", "enabled", "active", False, ""],
    ["pkg-onboarded", "Example Onboarded Person", "onboarded.person@example.net", "'"'"'+1 555 0171", "inventory", "Package Test Engineers;Package Test Night Shift", "pkg-onboarded", "person", "", "enabled", "active", True, "Made in one step by the package test"],
    ["pkg-plain", "Example Plain Person", "", "", "viewer", "", "", "person", "", "enabled", "active", False, ""],
]))' "$admin")"
    for value in "$admin_code" "$onboarded_code" "$secret" "$first_token" \
        $(sqlite_text 'SELECT access_code_hash FROM users WHERE access_code_hash IS NOT NULL UNION ALL SELECT token_hash FROM service_tokens'); do
        [ -n "$value" ] || continue
        looked=$((looked + 1))
        if contains "$(<"$work/users.csv")" "$value"; then found=$((found + 1)); fi
    done
    expect "pkg and it holds no access code, no token and nothing that the database keeps of either: the codes of $admin and of the person made here, the token of the service account, the session of $admin, and the hash of every code and every token there is, $looked looked for" \
        "$found $((looked >= 6))" "0 1"
    api GET '/audit-events?limit=1'
    expect "pkg and it is audited: one event more, an export of the users, of no record, by $admin, which names the file and how many rows it holds" \
        "$(json_field total) $(json '(lambda e: [e["action"], e["record_type"], e["record_hid"], e["actor_name"], {c["field"]: str(c["new"]) for c in e["changes"]}])(d["items"][0])')" \
        "$((events + 1)) [\"export\", \"user\", null, \"$admin\", {\"file_name\": \"$name\", \"users\": \"$(table 'len(rows)' "$work/users.csv")\"}]"
    sign_in pkg-onboarded "$onboarded_code"
    authorized POST "$prefix/api/v1/users/export"
    made=$status
    token=$secret
    authorized POST "$prefix/api/v1/users/export"
    made="$made $status"
    token=$admin_token
    expect "pkg the file is refused to the person made here, who holds Inventory, and to the View-only token" \
        "$made" "403 403"
}

# own_and_retired: S56 to S58 (R12.9 to R12.11; P-294 to P-298), from 0.9.14, through
# nginx and by the client commands of the package. A View-only person changes what is
# their own, the contact they are, their operator and their access code, and nothing of
# another; an account in two groups with a role of its own is retired, left out of the
# list and of the users' file until the retired are asked for, keeps its username, and
# is brought back with a new code, the role it is given, from 0.9.15, and nothing else;
# and a person, a user who is a contact behind two operators, is retired together or not
# at all, and brought back by an Admin alone. Every access code that is typed here has the least length of a typed
# code or more, but the one that is to be refused. files() runs it before the restore
# that takes it all away again.
own_and_retired() {
    section "a person's own profile, a retired account and a person retired together, through nginx under $prefix/ and by the client commands: hirdir profile, whoami, users, contacts retire and operators retire"
    local admin_token=$token made got request row code=0 events back
    local own own_contact own_label other other_contact other_label here elsewhere mine secret
    local own_code=pkg-own-code-0001 own_new=pkg-own-code-0002 own_cli=pkg-own-code-0003
    local east west leaver gone leaver_code=pkg-leaver-code-01
    local mover mover_contact first second successor

    # S56. Two persons, each a View-only user, a contact and behind an operator, and a
    # service account with a token.
    api POST /users "{\"username\": \"pkg-own\", \"access_code\": \"$own_code\", \"role\": \"viewer\", \"contact\": {\"name\": \"Example Own Person\", \"email\": \"own.person@example.net\", \"phone\": \"+1 555 0181\"}, \"operator\": {\"label\": \"PKO\"}}"
    made=$status
    own=$(json 'd["user"]["hid"]')
    own_contact=$(json 'd["user"]["contact_hid"]')
    own_label=$(json 'd["operator"]["hid"]')
    api POST /users '{"username": "pkg-other", "access_code": "pkg-other-code-0001", "role": "viewer", "contact": {"name": "Example Other Person", "email": "other.person@example.net"}, "operator": {"label": "PKT"}}'
    made="$made $status"
    other=$(json 'd["user"]["hid"]')
    other_contact=$(json 'd["user"]["contact_hid"]')
    other_label=$(json 'd["operator"]["hid"]')
    api POST /users '{"username": "pkg-own-robot", "kind": "service", "role": "viewer"}'
    api POST "/users/$(json 'd["user"]["hid"]')/service-tokens" '{"name": "package test, the profile"}'
    made="$made $status"
    secret=$(json_field secret)
    sign_in pkg-own "$own_code"
    made="$made $status"
    here=$token
    sign_in pkg-own "$own_code"
    made="$made $status"
    elsewhere=$token
    api GET /auth/me
    expect "S56 a View-only user who is a contact and behind an operator reads at GET $prefix/api/v1/auth/me the contact they are, with its organization and the row_version to change it at, and their operator with its own" \
        "$made $status $(json '[d["role"], d["contact"]["name"], d["contact"]["organization"], d["contact"]["row_version"], [[o["label"], o["row_version"]] for o in d["operators"]]]')" \
        '201 201 201 200 200 200 ["viewer", "Example Own Person", null, 1, [["PKO", 1]]]'

    token=$here
    api PATCH /auth/me/contact "{\"contact_hid\": \"$own_contact\", \"row_version\": 1, \"name\": \"Example Own Person-Lee\", \"email\": \"own.person-lee@example.net\", \"phone\": \"+1 555 0182\", \"phone2\": \"+1 555 0183\", \"organization\": \"Example Networks\"}"
    made=$status
    api PATCH "/auth/me/operators/$own_label" '{"row_version": 1, "label": "PKO2", "colour": "#1f6feb"}'
    made="$made $status $(json '[[o["label"], o["colour"]] for o in d["operators"]]')"
    token=$admin_token
    api GET "/contacts/$own_contact"
    expect "S56 they change their own name, email, numbers and organization by PATCH /auth/me/contact and their label and colour by PATCH /auth/me/operators/{hid}, and an Admin reads them on the contact" \
        "$made $(json '[d["name"], d["email"], d["phone"], d["phone2"], d["organization"]]')" \
        '200 200 [["PKO2", "#1f6feb"]] ["Example Own Person-Lee", "own.person-lee@example.net", "+1 555 0182", "+1 555 0183", "Example Networks"]'

    # The access code: a wrong current code, then a new one that is too short.
    token=$here
    api POST /auth/me/access-code "{\"current_access_code\": \"not-the-code-i-have\", \"access_code\": \"$own_new\"}"
    made="$status $(json '[[e["field"], e["message"]] for e in d["errors"]]')"
    api POST /auth/me/access-code "{\"current_access_code\": \"$own_code\", \"access_code\": \"eleven-char\"}"
    made="$made $status $(json '[[e["field"], e["message"]] for e in d["errors"]]')"
    api GET /auth/me
    made="$made $status"
    token=$elsewhere
    api GET /auth/me
    made="$made $status"
    sign_in pkg-own "$own_code"
    made="$made $status"
    token=$admin_token
    api GET "/audit-events?action=set_access_code&record_hid=$own"
    expect "S56 a wrong current code and a new code that is too short are each a 422 on its field that says why, and change nothing: both sessions stand, the code signs in, and no code was set" \
        "$made $(json_field total)" \
        '422 [["current_access_code", "this is not the access code you have"]] 422 [["access_code", "at least 12 characters"]] 200 200 200 0'

    token=$here
    api POST /auth/me/access-code "{\"current_access_code\": \"$own_code\", \"access_code\": \"$own_new\"}"
    made="$status $(json 'sorted(d)')"
    mine=$(json_field token)
    token=$mine
    api GET /auth/me
    made="$made $status $(json 'd["contact"]["name"]')"
    token=$here
    api GET /auth/me
    made="$made $status"
    token=$elsewhere
    api GET /auth/me
    made="$made $status"
    sign_in pkg-own "$own_code"
    made="$made $status"
    sign_in pkg-own "$own_new"
    expect "S56 with the code they have, the code is changed: the answer carries a new session for the one in hand, which stays signed in; the token that asked and the other session are ended; the old code signs in no longer, and the new one does" \
        "$made $status" '200 ["expires_at", "token", "user"] 200 Example Own Person-Lee 401 401 401 200'

    token=$admin_token
    api GET "/audit-events?record_type=contact&record_hid=$own_contact&action=update&actor_hid=$own"
    made=$(json '[sorted(c["field"] for c in e["changes"]) for e in d["items"]]')
    api GET "/audit-events?record_type=operator&record_hid=$own_label&action=update"
    made="$made $(json '[[e["actor_hid"] == "'"$own"'", sorted(c["field"] for c in e["changes"])] for e in d["items"]]')"
    api GET "/audit-events?action=set_access_code&record_hid=$own"
    made="$made $(json '[e["actor_name"] for e in d["items"]]')"
    api GET "/audit-events?action=access_code_refused&record_hid=$own"
    expect "S56 each change is in the audit trail by that user: the five fields of the contact, the label and the colour of the operator, and the access code; and so is the code that was refused" \
        "$made $(json '[e["actor_name"] for e in d["items"]]')" \
        '[["email", "name", "organization", "phone", "phone2"]] [[true, ["colour", "label"]]] ["pkg-own"] ["pkg-own"]'

    # Nothing of another person, and nothing for a service token.
    token=$mine
    api PATCH "/auth/me/operators/$other_label" '{"row_version": 1, "label": "taken"}'
    made=$status
    api PATCH "/contacts/$other_contact" '{"row_version": 1, "name": "Taken"}'
    made="$made $status"
    api PATCH "/operators/$other_label" '{"row_version": 1, "label": "taken"}'
    made="$made $status"
    api POST "/users/$other/access-code" '{}'
    made="$made $status"
    api GET /auth/me
    api PATCH /auth/me/contact "{\"contact_hid\": \"$own_contact\", \"row_version\": $(json 'd["contact"]["row_version"]'), \"email\": \"other.person@example.net\"}"
    made="$made $status $(json '[[e["field"] for e in d["errors"]], d["existing"]["label"]]')"
    token=$secret
    api PATCH /auth/me/contact "{\"contact_hid\": \"$own_contact\", \"row_version\": 1, \"name\": \"Taken\"}"
    made="$made $status"
    api POST /auth/me/access-code "{\"current_access_code\": \"$secret\", \"access_code\": \"$own_cli\"}"
    made="$made $status"
    token=$admin_token
    api GET "/contacts/$other_contact"
    made="$made $(json '[d["name"], d["email"], d["row_version"]]')"
    api GET "/operators/$other_label"
    expect "S56 and the user changes nothing of another person: the operator of another is refused as not theirs by the routes of their own, the contact, the operator and the access code of another are not theirs by the routes of the inventory, and an email that another contact has is refused with that contact named; a service token is refused by the routes of a person's own; the other person is as it was" \
        "$made $(json_field label)" \
        '409 403 403 403 409 [["email"], "Example Other Person"] 403 403 ["Example Other Person", "other.person@example.net", 1] PKT'

    # The same by the client commands, as that person.
    token=$mine
    cli_run "$work/cli.profile" profile show
    made="$code $(matches '^name +Example Own Person-Lee$' "$work/cli.profile") $(matches '^organization +Example Networks$' "$work/cli.profile") $(matches '^operator +PKO2  #1f6feb$' "$work/cli.profile")"
    cli_run "$work/cli-profile.json" profile show --format json
    api GET /auth/me
    made="$made $code $(python3 -c 'import json, sys; print(json.load(open(sys.argv[1], encoding="utf-8")) == json.load(open(sys.argv[2], encoding="utf-8")))' "$work/cli-profile.json" "$work/body" 2>&1)"
    cli_run "$work/cli.profile-set" profile set --phone2 '' --label PKO3
    made="$made $code"
    api GET /auth/me
    made="$made $(json '[d["contact"]["phone2"], [o["label"] for o in d["operators"]]]')"
    cli_run "$work/cli.whoami" whoami
    expect "S56 hirdir profile show prints the profile of whoever is signed in, and with --format json the answer of GET /auth/me; hirdir profile set clears the second number and changes the label; and hirdir whoami says who is signed in, with their contact and their operator" \
        "$made $code $(head -n 1 "$work/cli.whoami") | $(matches '^operator +PKO3  #1f6feb$' "$work/cli.whoami")" \
        '0 1 1 1 0 True 0 [null, ["PKO3"]] 0 pkg-own  role: viewer  groups: - | 1'
    code=0
    printf '%s\n' "$own_new" "$own_cli" |
        inside --token --fed env XDG_CONFIG_HOME=/tmp/pkg-own HIRDIR_URL=http://127.0.0.1:8715 \
            hirdir profile access-code >"$work/cli.code" 2>"$work/cli.err" || code=$?
    made="$code $(matches 'the access code of pkg-own is changed; every other session has ended, and this one goes on until ' "$work/cli.code") $(matches 'the token given by --token or HIRDIR_TOKEN has ended: use the one kept' "$work/cli.err")"
    api GET /auth/me
    made="$made $status"
    code=0
    inside env XDG_CONFIG_HOME=/tmp/pkg-own HIRDIR_URL=http://127.0.0.1:8715 hirdir whoami >"$work/cli.whoami" 2>&1 || code=$?
    made="$made $code $(head -n 1 "$work/cli.whoami")"
    inside rm -rf /tmp/pkg-own
    sign_in pkg-own "$own_new"
    made="$made $status"
    sign_in pkg-own "$own_cli"
    token=$admin_token
    expect "S56 hirdir profile access-code reads the code they have and the new one from its input, a line each, as it does where that is not a terminal (P-382), changes it and keeps the new session: the token it was given has ended, which it says; the session it kept answers; the code before signs in no longer, and the new one does" \
        "$made $status" '0 1 1 401 0 pkg-own  role: viewer  groups: - 401 200'

    # S57. An account in two groups with a role of its own.
    api POST /user-groups '{"name": "Package Test East"}'
    east=$(json_field hid)
    api POST /user-groups '{"name": "Package Test West"}'
    west=$(json_field hid)
    api POST /users "{\"username\": \"pkg-leaver\", \"access_code\": \"$leaver_code\", \"role\": \"inventory\", \"group_hids\": [\"$east\", \"$west\"]}"
    made=$status
    leaver=$(json 'd["user"]["hid"]')
    row=$(json 'd["user"]["row_version"]')
    sign_in pkg-leaver "$leaver_code"
    gone=$token
    api GET /auth/me
    made="$made $status $(json '[d["role"], sorted(g["name"] for g in d["groups"])]')"
    token=$admin_token
    api POST "/users/$leaver/retire" "{\"row_version\": $row}"
    request=$(header x-request-id)
    made="$made $status $(json '[d["record_status"], d["role"], d["groups"]]')"
    row=$(json_field row_version)
    token=$gone
    api GET /auth/me
    made="$made $status"
    sign_in pkg-leaver "$leaver_code"
    made="$made $status"
    token=$admin_token
    expect "S57 an Admin retires the account of a user in two groups with a role of its own: it is retired, in no group and holds no role, its session is ended and its code signs in no longer; and each is in the audit trail under the one request, the two memberships, the role and the retirement" \
        "$made $(events_of "$request")" \
        '201 200 ["inventory", ["Package Test East", "Package Test West"]] 200 ["retired", null, []] 401 401 [["remove_member", "user_group"], ["remove_member", "user_group"], ["revoke_role", "user"], ["retire", "user"]]'

    got=""
    for request in 'limit=1000' 'retired=yes&limit=1000' 'retired=only&limit=1000'; do
        api GET "/users?$request"
        got="$got $status $(json '[[u["username"], u["record_status"]] for u in d["items"] if u["username"] in ("pkg-leaver", "pkg-own")]')"
    done
    made=""
    for request in '' '?retired=yes' '?retired=only'; do
        authorized POST "$prefix/api/v1/users/export$request"
        made="$made $status $(table '[[r["username"], r["state"], r["record_status"]] for r in rows if r["username"] in ("pkg-leaver", "pkg-own")]')"
    done
    expect "S57 the list of users leaves the retired account out until the retired are asked for, retired=yes listing it with the rest and retired=only alone; and so does the users' file, which says in its record_status column which each is" \
        "$got |$made" \
        ' 200 [["pkg-own", "active"]] 200 [["pkg-leaver", "retired"], ["pkg-own", "active"]] 200 [["pkg-leaver", "retired"]] | 200 [["pkg-own", "enabled", "active"]] 200 [["pkg-leaver", "enabled", "retired"], ["pkg-own", "enabled", "active"]] 200 [["pkg-leaver", "enabled", "retired"]]'
    cli_run "$work/cli.users" users list
    made="$code $(matches '^pkg-leaver ' "$work/cli.users") $(matches '^pkg-own +viewer +person +active' "$work/cli.users")"
    cli_run "$work/cli.users" users list --retired
    made="$made $code $(matches '^pkg-leaver +- +person +retired' "$work/cli.users") $(matches '^pkg-own +viewer +person +active' "$work/cli.users")"
    cli_run "$work/cli-users.json" users list --retired-only --format json
    expect "S57 hirdir users list leaves it out too; --retired lists it with the rest, its state retired; and --retired-only lists the retired alone" \
        "$made $code $(python3 -c 'import json, sys; users = json.load(open(sys.argv[1], encoding="utf-8")); print(json.dumps([sorted({u["record_status"] for u in users}), "pkg-leaver" in [u["username"] for u in users]]))' "$work/cli-users.json" 2>&1)" \
        '0 0 1 0 1 1 0 [["retired"], true]'

    api POST /users '{"username": "pkg-leaver", "role": "viewer"}'
    made="$status $(json '[[e["field"] for e in d["errors"]], d["existing"]["hid"] == "'"$leaver"'", d["existing"]["record_type"], d["existing"]["label"], "retired" in d["detail"]]')"
    api POST "/users/$leaver/access-code" '{}'
    made="$made $status"
    api PUT "/user-groups/$east/members/$leaver"
    made="$made $status"
    api POST /role-grants "{\"role\": \"viewer\", \"user_hid\": \"$leaver\"}"
    made="$made $status"
    api PATCH "/users/$leaver" "{\"row_version\": $row, \"disabled\": true}"
    made="$made $status"
    code=0
    inside hirdir admin reset-access-code pkg-leaver >"$work/admin-code.log" 2>&1 || code=$?
    api GET "/users/$leaver"
    expect "S57 a new account of its username is refused with a 409 on username that names the retired one; and while it is retired the account is given no access code, by the API or by hirdir admin reset-access-code, no group and no role, and is not disabled: it is as its retirement left it" \
        "$made $code $(matches 'retired' "$work/admin-code.log") $(json '[d["record_status"], d["disabled"], d["role"], d["groups"], d["row_version"]]')" \
        "409 [[\"username\"], true, \"user\", \"pkg-leaver\", true] 409 409 409 409 4 1 [\"retired\", false, null, [], $row]"

    # From 0.9.15 a person is brought back with a role, or not at all (P-299).
    api POST "/users/$leaver/bring-back" "{\"row_version\": $row}"
    made="$status $(json '[[e["field"], e["message"]] for e in d["errors"]]')"
    cli_run "$work/cli.back" users bring-back pkg-leaver
    made="$made $code $(matches '^  role: give the role the account is to hold$' "$work/cli.err")"
    api GET "/users/$leaver"
    made="$made $(json '[d["record_status"], d["role"], d["row_version"]]')"
    expect "S59 bringing the account back without a role is refused, by the API with a 422 on role and by hirdir users bring-back, which exits with 4 and says why; nothing changes: the account is retired still, with no role" \
        "$made" "422 [[\"role\", \"give the role the account is to hold\"]] 4 1 [\"retired\", null, $row]"

    cli_run "$work/cli.back" users bring-back pkg-leaver --role viewer
    back=$(sed -n 's/^access code, shown this once: //p' "$work/cli.back")
    made="$code $(matches '^pkg-leaver is active again, with the viewer role and no group$' "$work/cli.back") $([ -n "$back" ] && [ "$back" != "$leaver_code" ] && echo new)"
    sign_in pkg-leaver "$leaver_code"
    made="$made $status"
    sign_in pkg-leaver "$back"
    made="$made $status"
    api GET /auth/me
    made="$made $(json '[d["role"], d["groups"]]')"
    code=0
    printf '%s\n' "$back" | inside --fed env XDG_CONFIG_HOME=/tmp/pkg-leaver \
        hirdir sign-in --url http://127.0.0.1:8715 --username pkg-leaver >"$work/cli.sign-in" 2>"$work/cli.err" || code=$?
    made="$made $code $(matches 'signed in as pkg-leaver \(viewer\) until ' "$work/cli.sign-in")"
    inside rm -rf /tmp/pkg-leaver
    token=$admin_token
    api GET '/users?limit=1000'
    expect "S57 hirdir users bring-back --role viewer makes the account active again and prints a new access code once: the code before signs in no longer, the new one does, and the account holds the role it was given and no group; hirdir sign-in says so; and the list of users has it again" \
        "$made $(json '[[u["username"], u["record_status"], u["disabled"]] for u in d["items"] if u["username"] == "pkg-leaver"]')" \
        '0 1 new 401 200 ["viewer", []] 0 1 [["pkg-leaver", "active", false]]'

    # S58. A user who is a contact behind two operators, the person a label goes to, and
    # somebody of the Inventory role.
    api POST /users '{"username": "pkg-mover", "access_code": "pkg-mover-code-01", "role": "viewer", "contact": {"name": "Example Moving Person", "email": "moving.person@example.net"}}'
    made=$status
    mover=$(json 'd["user"]["hid"]')
    mover_contact=$(json 'd["user"]["contact_hid"]')
    api POST /operators "{\"label\": \"PKM1\", \"contact_hid\": \"$mover_contact\"}"
    made="$made $status"
    first=$(json_field hid)
    api POST /operators "{\"label\": \"PKM2\", \"contact_hid\": \"$mover_contact\"}"
    made="$made $status"
    second=$(json_field hid)
    api POST /contacts '{"name": "Example Successor Person", "email": "successor.person@example.net"}'
    made="$made $status"
    successor=$(json_field hid)
    api POST /users '{"username": "pkg-keeper", "access_code": "pkg-keeper-code-01", "role": "inventory"}'
    made="$made $status"
    api GET "/contacts/$mover_contact"
    row=$(json_field row_version)
    api GET '/audit-events?limit=1'
    events=$(json_field total)

    cli_run "$work/cli.bare" contacts retire moving.person@example.net
    made="$made | $code $(matches 'not said$' "$work/cli.bare") $(matches 'the operator PKM1, the operator PKM2, the user pkg-mover' "$work/cli.err")"
    api POST "/contacts/$mover_contact/retire" "{\"row_version\": $row}"
    made="$made $status $(json '[sorted(e["field"] for e in d["errors"]), [[r["record_type"], r["label"]] for r in d["depends_on"]]]')"
    cli_run "$work/cli.dry" contacts retire moving.person@example.net --user retire --operator 'PKM1=hand_over:successor.person@example.net' --operator PKM2=retire --dry-run
    made="$made $code $(matches '^nothing was sent: this is what would be done$' "$work/cli.dry") $(matches 'hand over to successor.person@example.net$' "$work/cli.dry")"
    api GET "/contacts/$mover_contact/linked"
    made="$made $(json '[d["user"]["record_status"], d["contact"]["record_status"], [o["record_status"] for o in d["operators"]]]')"
    api GET '/audit-events?limit=1'
    expect "S58 retiring the contact of a user behind two operators and saying nothing of the rest is refused, by hirdir contacts retire with exit code 5 and by the API with a 409, the user and both operators named; --dry-run prints the plan and sends nothing; nothing is changed and no event is written" \
        "$made $(($(json_field total) - events))" \
        '201 201 201 201 201 | 5 3 1 409 [["linked.operators", "linked.user"], [["operator", "PKM1"], ["operator", "PKM2"], ["user", "pkg-mover"]]] 0 1 1 ["active", "active", ["active", "active"]] 0'

    cli_run "$work/cli.together" contacts retire moving.person@example.net --user retire --operator 'PKM1=hand_over:successor.person@example.net' --operator PKM2=retire
    made="$code $(matches '^Example Moving Person is retired$' "$work/cli.together")"
    api GET "/audit-events?record_hid=$mover_contact&action=retire&limit=1"
    request=$(json 'd["items"][0]["request_id"]')
    got=$(events_of "$request")
    api GET "/users/$mover/linked"
    made="$made $(json '[d["user"]["record_status"], d["contact"]["record_status"], [[o["label"], o["record_status"]] for o in d["operators"]]]')"
    api GET "/operators/$first"
    expect "S58 with the user retired, one operator handed over to another person and one released, hirdir contacts retire retires the person in one change: the user and the contact are retired, the first label is behind the other person and the second is retired, each audited under the one request, the contact being told that it is no user's before it is retired" \
        "$made $(json '[d["contact_hid"] == "'"$successor"'", d["record_status"]]') $got" \
        '0 1 ["retired", "retired", [["PKM2", "retired"]]] [true, "active"] [["update", "operator"], ["retire", "operator"], ["revoke_role", "user"], ["retire", "user"], ["update", "contact"], ["retire", "contact"]]'

    sign_in pkg-keeper pkg-keeper-code-01
    api GET "/contacts/$mover_contact"
    api PATCH "/contacts/$mover_contact" "{\"row_version\": $(json_field row_version), \"record_status\": \"active\"}"
    made=$status
    cli_run "$work/cli.refused" users retire pkg-other --contact keep --operator PKT=keep
    made="$made $code"
    token=$admin_token
    api GET "/contacts/$mover_contact"
    made="$made $(json_field record_status)"
    api GET "/users/$other"
    expect "S58 somebody of the Inventory role cannot bring the contact back, a 403, and does not retire a user, which hirdir users retire exits from with 3: the contact stays retired and the user active" \
        "$made $(json_field record_status)" '403 3 retired active'

    # A label is not brought back onto a retired contact (P-298): the released label is
    # an Admin's to bring back, and not while the contact it has is retired, unless the
    # contact is taken off it in the same request.
    api GET "/operators/$second"
    row=$(json_field row_version)
    api PATCH "/operators/$second" "{\"row_version\": $row, \"record_status\": \"active\"}"
    made="$status $(json '[[e["field"] for e in d["errors"]], d["existing"]["record_type"], d["existing"]["label"]]')"
    api GET "/operators/$second"
    made="$made $(json '[d["record_status"], d["contact_hid"] == "'"$mover_contact"'", d["row_version"] == '"$row"']')"
    api PATCH "/operators/$second" "{\"row_version\": $row, \"record_status\": \"active\", \"contact_hid\": null}"
    expect "S58 the released label is not brought back onto its contact while that contact is retired: for an Admin it is a 409 on record_status that names the contact, and the label is as it was; with the contact taken off it in the same request, the label is brought back, open" \
        "$made $status $(json '[d["record_status"], d["contact_hid"], d["is_open"]]')" \
        '409 [["record_status"], "contact", "Example Moving Person"] ["retired", true, true] 200 ["active", null, true]'

    cli_run "$work/cli.alone" users bring-back pkg-mover --role viewer
    made="$code $(matches 'Example Moving Person, is retired' "$work/cli.err")"
    cli_run "$work/cli.back" users bring-back pkg-mover --contact --role viewer
    back=$(sed -n 's/^access code, shown this once: //p' "$work/cli.back")
    made="$made $code $(matches '^pkg-mover is active again, with the viewer role and no group$' "$work/cli.back")"
    api GET "/users/$mover/linked"
    made="$made $(json '[d["user"]["record_status"], d["contact"]["record_status"], [[o["label"], o["record_status"]] for o in d["operators"]]]')"
    sign_in pkg-mover "$back"
    api GET /auth/me
    token=$admin_token
    expect "S58 an Admin brings the user back with hirdir users bring-back: alone it is refused, exit code 5, the retired contact named; with --contact both are active again, with no label behind the contact, the one having gone to another person and the other having come back open, and the person signs in with the new code and holds View-only, the role given with --role" \
        "$made $status $(json_field role)" \
        '5 1 0 1 ["active", "active", []] 200 viewer'

    cli_run "$work/cli.label" operators retire PKM1
    made="$code $(matches 'not said$' "$work/cli.label")"
    cli_run "$work/cli.label" operators retire PKM1 --contact keep
    made="$made $code $(matches '^PKM1 is released; it was on 0 records of its own$' "$work/cli.label")"
    api GET "/operators/$first"
    made="$made $(json_field record_status)"
    api GET "/contacts/$successor"
    expect "S58 hirdir operators retire of the label that was handed over is refused, exit code 5, until it says what becomes of the person behind it; with --contact keep the label is retired and that person stays" \
        "$made $(json_field record_status)" '5 1 0 1 retired active'
}

# roles_and_codes: S59 and S60 (P-299, P-300), from 0.9.15, through nginx and by the
# client commands of the package. An account that holds no role does not sign in: its
# right code is a 403 that names whom to ask, by the API and by hirdir sign-in, and the
# refusal is in the audit trail; the last role taken away through a group ends the
# session, which a role given again does not bring back; a service account with no role
# has its token refused; and a person is made with a role by the API, while hirdir admin
# still makes one without and says that it cannot sign in. A new access code on the
# profile is not the code in hand, for an Admin too; a code that the server makes, by
# GET /auth/new-access-code and by hirdir profile access-code --generate, is as long as
# a raised access_code_min_length asks and is saved as a typed one is; and an Admin
# sets another's code to the one they had. files() runs it before the restore that
# takes it all away again, and it leaves the settings at their defaults.
roles_and_codes() {
    section "an account with no role and the access codes that are made, through nginx under $prefix/ and by the client commands: hirdir sign-in, hirdir admin create-user, hirdir profile access-code --generate"
    local admin_token=$token made code=0 events group grant stores session robot secret
    local coder typed again kept
    local stores_code=pkg-stores-code-01 desk_code=pkg-desk-code-0001 desk_new=pkg-desk-code-0002
    local coder_code=pkg-coder-code-01

    # S59. Whom to ask is set, and the sign-in page does not list it.
    made="$(put_setting help_organization '"Example Service Desk"') $(put_setting help_email '"service.desk@example.net"') $(put_setting help_phone '"+1 555 0190"') $(put_setting help_url '"https://help.example.net/desk"') $(put_setting help_on_sign_in false)"
    expect "S59 an Admin sets whom to ask, and leaves the sign-in page not listing them" \
        "$made" "200 Example Service Desk 200 service.desk@example.net 200 +1 555 0190 200 https://help.example.net/desk 200 false"

    # A person whose one role is that of its group, signed in, loses it.
    api POST /user-groups '{"name": "Package Test Stores"}'
    made=$status
    group=$(json_field hid)
    api POST /role-grants "{\"role\": \"inventory\", \"group_hid\": \"$group\"}"
    made="$made $status"
    grant=$(json_field hid)
    api POST /users "{\"username\": \"pkg-stores\", \"access_code\": \"$stores_code\", \"contact\": {\"name\": \"Example Stores Person\"}, \"group_hids\": [\"$group\"]}"
    made="$made $status $(json 'd["user"]["role"]')"
    stores=$(json 'd["user"]["hid"]')
    sign_in pkg-stores "$stores_code"
    made="$made $status"
    session=$token
    api GET /auth/me
    made="$made $(json_field role)"
    token=$admin_token
    api DELETE "/role-grants/$grant"
    made="$made $status"
    token=$session
    api GET /auth/me
    expect "S59 a person in a group that grants Inventory, and with no role of its own, is made by the role of the group, signs in and holds it; with the grant of the group revoked, its last role, the session is ended and refused at its next request, a 401" \
        "$made $status $(json_field detail)" \
        "201 201 201 inventory 200 inventory 204 401 the session has been ended"

    sign_in pkg-stores "$stores_code"
    made="$status $(json '[d["title"], d["detail"], d["help"], "token" in d]')"
    code=0
    printf '%s\n' "$stores_code" | inside --fed env XDG_CONFIG_HOME=/tmp/pkg-stores \
        hirdir sign-in --url http://127.0.0.1:8715 --username pkg-stores >"$work/cli.sign-in" 2>"$work/cli.err" || code=$?
    made="$made | $code $(matches '^hirdir: this account holds no role, and so cannot sign in: an Admin gives it one$' "$work/cli.err") $(matches '^whom to ask: Example Service Desk, service.desk@example.net, \+1 555 0190, https://help.example.net/desk$' "$work/cli.err") $(matches 'signed in' "$work/cli.sign-in") $( (inside find /tmp/pkg-stores -type f 2>/dev/null || true) | wc -l)"
    inside rm -rf /tmp/pkg-stores
    token=$admin_token
    api GET "/audit-events?action=sign_in_no_role&record_hid=$stores"
    expect "S59 its right code is then a 403, No role, that says the account holds no role and that an Admin gives it one, and names whom to ask though the sign-in page does not, with no session; hirdir sign-in prints the same and whom to ask, exits with 3 and keeps no session; and each refusal is in the audit trail as sign_in_no_role, by the account itself" \
        "$made | $(json '[[e["record_type"], e["actor_hid"] == "'"$stores"'"] for e in d["items"]]')" \
        '403 ["No role", "this account holds no role, and so cannot sign in: an Admin gives it one", {"email": "service.desk@example.net", "organization": "Example Service Desk", "phone": "+1 555 0190", "url": "https://help.example.net/desk"}, false] | 3 1 1 0 0 | [["user", true], ["user", true]]'

    api POST /role-grants "{\"role\": \"inventory\", \"group_hid\": \"$group\"}"
    made=$status
    token=$session
    api GET /auth/me
    made="$made $status"
    sign_in pkg-stores "$stores_code"
    made="$made $status"
    api GET /auth/me
    token=$admin_token
    expect "S59 with the role granted to the group again, the session from before stays ended, and the person signs in again and holds Inventory" \
        "$made $(json_field role)" "201 401 200 inventory"

    # A service account with no role, given a token.
    api POST /users '{"username": "pkg-idle-robot", "kind": "service"}'
    made="$status $(json 'd["user"]["role"]')"
    robot=$(json 'd["user"]["hid"]')
    api POST "/users/$robot/service-tokens" '{"name": "package test, no role"}'
    made="$made $status"
    secret=$(json_field secret)
    token=$secret
    api GET /auth/me
    made="$made $status $(json_field detail)"
    token=$admin_token
    api POST /role-grants "{\"role\": \"viewer\", \"user_hid\": \"$robot\"}"
    made="$made | $status"
    token=$secret
    api GET /auth/me
    token=$admin_token
    expect "S59 a service account is made with no role and given a token, whose requests are refused, a 401 that says the account holds no role; given View-only, the same token is taken" \
        "$made $status $(json_field role)" \
        "201 null 201 401 the token is not accepted: its service account holds no role | 201 200 viewer"

    # A person with no role is not made by the API, nor by hirdir admin unless --no-role
    # says so (P-313).
    api POST /users '{"username": "pkg-no-role", "contact": {"name": "Example Roleless Person"}, "operator": {}}'
    made="$status $(json '[[e["field"], e["message"]] for e in d["errors"]]')"
    api GET '/users?q=pkg-no-role'
    made="$made $(json_field total)"
    authorized GET "$prefix/api/v1/contacts" --get --data-urlencode 'filter=name:eq:Example Roleless Person'
    made="$made $(json_field total)"
    api POST /users "{\"username\": \"pkg-no-role\", \"group_hids\": [\"$group\"], \"contact\": {\"name\": \"Example Roleless Person\"}}"
    made="$made $status $(json 'd["user"]["role"]')"
    expect "S59 a person with neither a role nor a group that grants one is refused by POST $prefix/api/v1/users, a 422 on role, and nothing is made, neither the user nor its contact; with the group that grants Inventory it is made, holding that role" \
        "$made" \
        '422 [["role", "give a role, or a group that grants one"]] 0 0 201 inventory'
    no_role_made

    # S60. An Admin changes their own access code on the profile with the code in hand.
    api POST /users "{\"username\": \"pkg-desk-admin\", \"access_code\": \"$desk_code\", \"role\": \"admin\"}"
    made=$status
    sign_in pkg-desk-admin "$desk_code"
    made="$made $status"
    kept=$token
    token=$admin_token
    api GET '/audit-events?limit=1'
    events=$(json_field total)
    token=$kept
    api POST /auth/me/access-code "{\"current_access_code\": \"$desk_code\", \"access_code\": \"$desk_code\"}"
    made="$made $status $(json '[d["detail"], [[e["field"], e["message"]] for e in d["errors"]]]')"
    token=$admin_token
    api GET '/audit-events?limit=1'
    made="$made $(($(json_field total) - events))"
    token=$kept
    api GET /auth/me
    made="$made $status"
    api POST /auth/me/access-code "{\"current_access_code\": \"not-the-code-i-have\", \"access_code\": \"$desk_new\"}"
    made="$made $status $(json '[e["field"] for e in d["errors"]]')"
    api POST /auth/me/access-code "{\"current_access_code\": \"$desk_code\", \"access_code\": \"$desk_new\"}"
    made="$made $status"
    sign_in pkg-desk-admin "$desk_code"
    made="$made $status"
    sign_in pkg-desk-admin "$desk_new"
    made="$made $status"
    api GET /auth/me
    token=$admin_token
    expect "S60 an Admin who gives the code in hand as the new one is refused, a 422 on access_code that says it is the one they have, and nothing changes: no event is written and the session stands; a wrong current code is refused for an Admin as for anybody; with the code they have, the new one is set, the old code signs in no longer and the new one does" \
        "$made $(json_field role)" \
        '201 200 422 ["the new access code is the one you have now: choose another", [["access_code", "this is the access code you have now"]]] 0 200 422 ["current_access_code"] 200 401 200 admin'

    # A code that the server makes, for a View-only person and for a View-only token.
    api POST /users "{\"username\": \"pkg-coder\", \"access_code\": \"$coder_code\", \"role\": \"viewer\"}"
    made=$status
    coder=$(json 'd["user"]["hid"]')
    api GET '/audit-events?limit=1'
    events=$(json_field total)
    sign_in pkg-coder "$coder_code"
    made="$made $status"
    api GET /auth/new-access-code
    made="$made $status $(header cache-control) $(json '[sorted(d), len(d["access_code"]), bool(__import__("re").fullmatch(r"[a-z2-9]{4}(-[a-z2-9]{4}){2}", d["access_code"]))]')"
    again=$(json_field access_code)
    api GET /auth/new-access-code
    made="$made $([ "$(json_field access_code)" != "$again" ] && echo another)"
    token=$secret
    api GET /auth/new-access-code
    made="$made $status $(json 'len(d["access_code"])')"
    token=""
    api GET /auth/new-access-code
    made="$made $status"
    token=$admin_token
    api GET '/audit-events?limit=1'
    expect "S60 GET $prefix/api/v1/auth/new-access-code gives a View-only person a code made as the server makes one, three groups of four, 14 characters against the least length of 12, sent with Cache-Control: no-store, and another each time; a View-only token is given one too, and no request without a session or a token is; and nothing is written but the sign-in" \
        "$made $(($(json_field total) - events))" \
        '201 200 200 no-store [["access_code"], 14, true] another 200 14 401 1'

    # The least length raised to 20: the code made is of five groups, and is saved as a
    # typed one is, with the code in hand.
    made=$(put_setting access_code_min_length 20)
    sign_in pkg-coder "$coder_code"
    api GET /auth/new-access-code
    made="$made $status $(json '[len(d["access_code"]), d["access_code"].count("-")]')"
    typed=$(json_field access_code)
    api POST /auth/me/access-code "{\"current_access_code\": \"$coder_code\", \"access_code\": \"$typed\"}"
    made="$made $status"
    sign_in pkg-coder "$coder_code"
    made="$made $status"
    sign_in pkg-coder "$typed"
    made="$made $status"
    token=$admin_token
    api POST /users '{"username": "pkg-long", "role": "viewer"}'
    made="$made $status $(json 'len(d["access_code"])')"
    expect "S60 with access_code_min_length raised to 20, the code made is of five groups, 24 characters; with the code in hand it is set by POST $prefix/api/v1/auth/me/access-code, the code before signs in no longer and the made one does; and a person made with no code typed is given one of 24 characters too" \
        "$made" "200 20 200 [24, 4] 200 401 200 201 24"

    # The same by hirdir profile access-code --generate, which asks for the code in hand
    # alone and prints the code it set once.
    sign_in pkg-coder "$typed"
    code=0
    printf '%s\n' "$typed" |
        inside --token --fed env XDG_CONFIG_HOME=/tmp/pkg-coder HIRDIR_URL=http://127.0.0.1:8715 \
            hirdir profile access-code --generate >"$work/cli.code" 2>"$work/cli.err" || code=$?
    again=$(sed -n 's/^new access code, shown this once: //p' "$work/cli.code")
    made="$code $(matches 'the access code of pkg-coder is changed; every other session has ended, and this one goes on until ' "$work/cli.code") ${#again}"
    inside rm -rf /tmp/pkg-coder
    sign_in pkg-coder "$typed"
    made="$made $status"
    sign_in pkg-coder "$again"
    made="$made $status"
    token=$admin_token
    made="$made $(put_setting access_code_min_length null)"
    api GET "/audit-events?action=set_access_code&record_hid=$coder"
    expect "S60 hirdir profile access-code --generate asks for the code in hand alone, has the server make the new one, sets it and prints it once, 24 characters; the code before signs in no longer and the printed one does; each change is in the audit trail; and the setting goes back to its default" \
        "$made $(json_field total)" "0 1 24 401 200 200 12 2"

    # An Admin sets another person's code to the one they had.
    api POST "/users/$coder/access-code" "{\"access_code\": \"$again\"}"
    made=$status
    sign_in pkg-coder "$again"
    made="$made $status"
    token=$admin_token
    expect "S60 an Admin sets the code of another person to the one they had, by POST $prefix/api/v1/users/{hid}/access-code, and it is taken: they sign in with it" \
        "$made" "200 200"

    made="$(put_setting help_organization null) $(put_setting help_email null) $(put_setting help_phone null) $(put_setting help_url null)"
    expect "pkg whom to ask goes back to nobody" "$made" "200 null 200 null 200 null 200 null"
}

# no_role_made: S62 by hirdir admin create-user, from 0.9.17 (P-313). A person with no
# --role and no --group that grants one is refused, exit 4, before anything is made, in
# words that name the three ways on; with --no-role it is made, with the warning that it
# holds no role, and its code is refused at sign-in for want of one; --role with
# --no-role is a mistake of usage, exit 2; a --group that grants a role is enough; and a
# service account is made with no role as before, with its warning.
no_role_made() {
    local admin_token=$token made code=0 typed users_then events_then
    api GET '/users?retired=yes&limit=1000'
    users_then=$(json_field total)
    api GET '/audit-events?limit=1'
    events_then=$(json_field total)
    inside hirdir admin create-user pkg-admin-made --name 'Example Unmade Person' >"$work/create-user.log" 2>&1 || code=$?
    made="$code $(matches '^hirdir: a person is made with a role, since an account with no role does not sign in: give --role, a --group that grants one, or --no-role to make it with none$' "$work/create-user.log") $(matches '^access code: ' "$work/create-user.log")"
    api GET '/users?retired=yes&limit=1000'
    made="$made $(($(json_field total) - users_then))"
    authorized GET "$prefix/api/v1/contacts" --get --data-urlencode 'filter=name:eq:Example Unmade Person'
    made="$made $(json_field total)"
    api GET '/audit-events?limit=1'
    made="$made $(($(json_field total) - events_then))"
    expect "S62 hirdir admin create-user of a person with neither --role nor a --group that grants one is refused, exit 4, in words that name --role, a --group that grants one and --no-role, and nothing is made: no user, no contact, no event" \
        "$made" "4 1 0 0 0 0"

    code=0
    inside hirdir admin create-user pkg-admin-made --no-role >"$work/create-user.log" 2>&1 || code=$?
    typed=$(sed -n 's/^access code: //p' "$work/create-user.log")
    made="$code $(matches '^created pkg-admin-made$' "$work/create-user.log") $(matches '^pkg-admin-made holds no role, and cannot sign in until an Admin gives it one$' "$work/create-user.log") ${#typed}"
    sign_in pkg-admin-made "$typed"
    made="$made $status $(json_field title)"
    token=$admin_token
    api GET '/users?q=pkg-admin-made'
    made="$made $(json '[[u["kind"], u["role"], u["grants"]] for u in d["items"]]')"
    expect "S62 with --no-role it makes the person all the same, and says that it holds no role and cannot sign in, and its code, made of 14 characters, is refused at sign-in for want of a role; the user is a person and holds no grant" \
        "$made" '0 1 1 14 403 No role [["person", null, []]]'

    code=0
    inside hirdir admin create-user pkg-never-made --role viewer --no-role >"$work/create-user.log" 2>&1 || code=$?
    made="$code $(matches '^hirdir: --role and --no-role are not given together$' "$work/create-user.log")"
    api GET '/users?q=pkg-never-made&retired=yes'
    made="$made $(json_field total)"
    code=0
    inside hirdir admin create-user pkg-stores-made --group 'Package Test Stores' >"$work/create-user.log" 2>&1 || code=$?
    made="$made | $code $(matches '^pkg-stores-made holds the inventory role through its groups$' "$work/create-user.log") $(matches 'holds no role' "$work/create-user.log")"
    code=0
    inside hirdir admin create-user pkg-cli-robot --kind service >"$work/create-user.log" 2>&1 || code=$?
    made="$made | $code $(matches '^pkg-cli-robot holds no role, and its tokens are refused until an Admin gives it one$' "$work/create-user.log") $(matches '^access code: ' "$work/create-user.log")"
    api GET '/users?q=pkg-cli-robot'
    made="$made $(json '[[u["kind"], u["role"]] for u in d["items"]]')"
    expect "S62 --role with --no-role is a mistake of usage, exit 2, and makes nothing; a --group that grants Inventory is enough, and says so; and --kind service makes a service account with no role and no access code, with its warning" \
        "$made" '2 1 0 | 0 1 0 | 0 1 0 [["service", null]]'
}

# agents_and_kinds: S61 and the rest of S62, from 0.9.17 (P-307, P-316). Each account
# is of a kind, person, service or agent, which GET /users narrows to. An agent is made
# answerable to an Inventory person, by the API and by hirdir admin create-user --kind
# agent --for; its token acts with the lower of its role and its person's, and is
# refused, with words that say why, while the person holds no role; Admin is refused to
# it in each of the three ways; its change is in the audit trail as the agent's, for its
# person; the person's retirement that says nothing of it is refused, naming it, and the
# one that hands it to another person leaves it answerable to that one, whose role it
# then holds; and a user answers each role it holds with where it comes from.
agents_and_kinds() {
    section "agents and the kind of an account, through nginx under $prefix/ and by hirdir admin create-user --kind agent --for (S61, S62)"
    local admin_token=$token made code=0 field agents_group admins sam kim agent secret own vendor rv linked

    # The kinds of the accounts made so far, and a list narrowed to each.
    api GET '/users?limit=1000'
    made=$(json '[[u["username"], u["kind"], u["answerable_hid"], u["agents"]] for u in d["items"] if u["username"] in ("'"$admin"'", "pkg-desk-reader", "pkg-plain")]')
    for kind in person service agent; do
        api GET "/users?kind=$kind&limit=1000"
        made="$made $status $(json 'sorted({u["kind"] for u in d["items"]}) in ([], ["'"$kind"'"])') $(json '"pkg-desk-reader" in [u["username"] for u in d["items"]]')"
    done
    expect "S61 every user answers its kind, in the place of is_service_account: the first Admin and a person made through the API are persons, the service account a service, none answerable to anybody and none with agents; and GET $prefix/api/v1/users?kind= lists each kind alone" \
        "$made" \
        "[[\"$admin\", \"person\", null, []], [\"pkg-desk-reader\", \"service\", null, []], [\"pkg-plain\", \"person\", null, []]] 200 true false 200 true true 200 true false"

    # Two persons: Sam, Inventory of their own, and Kim, Inventory through a group and
    # View-only of their own; and a group that grants nothing, for the agent.
    api POST /user-groups '{"name": "Package Test Field"}'
    made=$status
    field=$(json_field hid)
    api POST /role-grants "{\"role\": \"inventory\", \"group_hid\": \"$field\"}"
    made="$made $status"
    api POST /user-groups '{"name": "Package Test Agents"}'
    made="$made $status"
    agents_group=$(json_field hid)
    api POST /users '{"username": "pkg-sam", "contact": {"name": "Example Sam Answerable"}, "role": "inventory"}'
    made="$made $status"
    sam=$(json 'd["user"]["hid"]')
    api POST /users "{\"username\": \"pkg-kim\", \"contact\": {\"name\": \"Example Kim Handed\"}, \"role\": \"viewer\", \"group_hids\": [\"$field\"]}"
    made="$made $status"
    kim=$(json 'd["user"]["hid"]')
    api GET "/users/$kim"
    expect "S62 a person who holds Inventory through the group Package Test Field and View-only of their own answers role Inventory and each grant, the highest first, the group's named and their own with no group" \
        "$made $status $(json '[d["role"], [[g["role"], (g["group"] or {}).get("name")] for g in d["grants"]], d["role_in_force"]]')" \
        '201 201 201 201 201 200 ["inventory", [["inventory", "Package Test Field"], ["viewer", null]], "inventory"]'

    # An agent answerable to Sam, by the API, with Inventory of its own and a token.
    api POST /users '{"username": "pkg-agent-loose", "kind": "agent", "role": "inventory"}'
    made="$status $(json '[[e["field"], e["message"]] for e in d["errors"]]')"
    api POST /users "{\"username\": \"pkg-agent-loose\", \"kind\": \"agent\", \"answerable_hid\": \"$sam\", \"contact\": {\"name\": \"Example Nobody\"}}"
    made="$made $status $(json '[e["field"] for e in d["errors"]]')"
    api POST /users "{\"username\": \"pkg-agent-reconcile\", \"kind\": \"agent\", \"answerable_hid\": \"$sam\", \"role\": \"inventory\", \"group_hids\": [\"$agents_group\"]}"
    made="$made $status $(json '[d["user"]["kind"], d["user"]["answerable"]["username"], d["user"]["contact"], d["access_code"], d["user"]["role"], d["user"]["role_in_force"], d["user"]["role_capped_by"]]')"
    agent=$(json 'd["user"]["hid"]')
    api POST "/users/$agent/service-tokens" '{"name": "package test, the agent"}'
    made="$made $status"
    secret=$(json_field secret)
    api GET "/users/$sam"
    expect "S61 an agent is refused without a person answerable for it, a 422 on answerable_hid, and with a contact, a 422 on contact; answerable to Sam, it is made with no contact and no access code, holding Inventory as its person does, and given a token; and Sam's page lists it among Sam's agents" \
        "$made $status $(json '[a["username"] for a in d["agents"]]')" \
        '422 [["answerable_hid", "an agent is answerable to a person"]] 422 ["contact"] 201 ["agent", "pkg-sam", null, null, "inventory", "inventory", null] 201 200 ["pkg-agent-reconcile"]'

    # Its token acts with Inventory, and what it changes is in the audit trail as the
    # agent's, for Sam.
    token=$secret
    api GET /auth/me
    made="$status $(json '[d["username"], d["kind"], d["role_in_force"]]')"
    api POST /vendors '{"name": "Example Agent Networks"}'
    made="$made $status"
    vendor=$(json_field hid)
    token=$admin_token
    api GET "/audit-events?actor_kind=agent&limit=1000"
    made="$made $status $(json '[[e["action"], e["record_type"], e["actor_name"], e["actor_kind"], e["for_hid"] == "'"$sam"'", e["for_name"]] for e in d["items"] if e["record_hid"] == "'"$vendor"'"]')"
    api GET "/audit-events?for_hid=$sam&limit=1000"
    made="$made $status $(json '[e["record_hid"] == "'"$vendor"'" for e in d["items"]]')"
    api GET "/audit-events?actor_kind=person&limit=1000"
    expect "S61 the agent's token acts with Inventory and makes a vendor; the event is the agent's, of the kind agent, for Sam, and the events of agents and those for Sam each find it, and those of persons do not" \
        "$made $(json '[e["record_hid"] for e in d["items"]].count("'"$vendor"'")')" \
        '200 ["pkg-agent-reconcile", "agent", "inventory"] 201 200 [["create", "vendor", "pkg-agent-reconcile", "agent", true, "pkg-sam"]] 200 [true] 0'

    # Sam is moved to View-only: the agent is held to it at its next request.
    api GET /role-grants
    own=$(json '"".join(g["hid"] for g in d if g["user_hid"] == "'"$sam"'")')
    api DELETE "/role-grants/$own"
    made=$status
    api POST /role-grants "{\"role\": \"viewer\", \"user_hid\": \"$sam\"}"
    made="$made $status"
    own=$(json_field hid)
    token=$secret
    api GET "/vendors/$vendor"
    api PATCH "/vendors/$vendor" "{\"row_version\": $(json_field row_version), \"notes\": \"Never written\"}"
    made="$made $status $(json_field detail)"
    token=$admin_token
    api GET "/vendors/$vendor"
    made="$made $(json_field notes)"
    api GET "/users/$agent"
    expect "S61 with Sam moved to View-only, the agent's change is refused as View-only, a 403, and nothing changes; the agent still holds Inventory, and is held to View-only by its person" \
        "$made $(json '[d["role"], d["role_in_force"], d["role_capped_by"]]')" \
        '204 201 403 this needs the inventory role null ["inventory", "viewer", "person_role"]'

    # Sam holds no role: the agent's token is refused, and the agent is not changed.
    api DELETE "/role-grants/$own"
    made=$status
    token=$secret
    api GET /auth/me
    made="$made $status $(json_field detail)"
    token=$admin_token
    api GET "/users/$agent"
    made="$made $(json '[d["disabled"], d["record_status"], d["role_in_force"], d["role_capped_by"]]')"
    api POST /role-grants "{\"role\": \"inventory\", \"user_hid\": \"$sam\"}"
    made="$made $status"
    token=$secret
    api GET /auth/me
    token=$admin_token
    expect "S61 while Sam holds no role the agent's token is refused, a 401 that says the agent is answerable to Sam, who holds no role, and the agent itself is not disabled or changed; with Inventory given to Sam again, the token is taken" \
        "$made $status $(json_field role_in_force)" \
        '204 401 the token is not accepted: the agent pkg-agent-reconcile is answerable to pkg-sam, who holds no role [false, "active", null, "person_no_role"] 201 200 inventory'

    # Never Admin, in each of the three ways, and its kind is not changed.
    api POST /role-grants "{\"role\": \"admin\", \"user_hid\": \"$agent\"}"
    made="$status $(json '[[e["field"], e["message"]] for e in d["errors"]]')"
    api POST /user-groups '{"name": "Package Test Admins"}'
    admins=$(json_field hid)
    api POST /role-grants "{\"role\": \"admin\", \"group_hid\": \"$admins\"}"
    made="$made $status"
    api PUT "/user-groups/$admins/members/$agent"
    made="$made $status $(json '[[e["field"], e["message"]] for e in d["errors"]]')"
    api POST /role-grants "{\"role\": \"admin\", \"group_hid\": \"$agents_group\"}"
    made="$made $status $(json '[[e["field"] for e in d["errors"]], [r["label"] for r in d.get("depends_on", [])]]')"
    api GET "/users/$agent"
    api PATCH "/users/$agent" "{\"row_version\": $(json_field row_version), \"kind\": \"service\"}"
    made="$made $status $(json '[e["field"] for e in d["errors"]]')"
    api GET "/users/$agent"
    expect "S61 Admin is refused to the agent: granted to it, a 422 on role, an agent is never Admin; the agent put in a group that grants Admin, a 409 on user_hid; and Admin granted to the group that holds it, a 409 on role that names it; its kind is not changed, a 422 on kind; and it holds Inventory still, in the one group" \
        "$made $(json '[d["kind"], d["role"], [g["name"] for g in d["groups"]]]')" \
        '422 [["role", "an agent is never Admin"]] 201 409 [["user_hid", "an agent is never Admin"]] 409 [["role"], ["pkg-agent-reconcile"]] 422 ["kind"] ["agent", "inventory", ["Package Test Agents"]]'

    # By hirdir admin: --kind agent --for, never Admin, and never without a person.
    code=0
    inside hirdir admin create-user pkg-cli-agent --kind agent --for pkg-kim --role viewer >"$work/create-user.log" 2>&1 || code=$?
    made="$code $(matches '^created pkg-cli-agent, an agent answerable to pkg-kim, with the viewer role$' "$work/create-user.log") $(matches '^access code: ' "$work/create-user.log")"
    code=0
    inside hirdir admin create-user pkg-cli-agent-2 --kind agent --role viewer >"$work/create-user.log" 2>&1 || code=$?
    made="$made | $code $(matches '^hirdir: an agent is answerable to a person: name them with --for USERNAME$' "$work/create-user.log")"
    code=0
    inside hirdir admin create-user pkg-cli-agent-2 --kind agent --for pkg-kim --role admin >"$work/create-user.log" 2>&1 || code=$?
    made="$made | $code $(matches '^hirdir: pkg-cli-agent-2 is an agent, and an agent is never Admin$' "$work/create-user.log")"
    code=0
    inside hirdir admin create-user pkg-cli-agent-2 --kind agent --for pkg-agent-reconcile --role viewer >"$work/create-user.log" 2>&1 || code=$?
    made="$made | $code $(matches '^hirdir: pkg-agent-reconcile is an agent: an agent is answerable to a person$' "$work/create-user.log")"
    api GET '/users?q=pkg-cli-agent&retired=yes&limit=1000'
    made="$made | $(json '[[u["username"], u["kind"], u["answerable"]["username"], u["role"], u["contact"]] for u in d["items"]]')"
    expect "S61 hirdir admin create-user --kind agent --for pkg-kim --role viewer makes an agent answerable to Kim, with no access code; with no --for it is a mistake of usage, exit 2; with --role admin it is refused, exit 4, an agent is never Admin; answerable to an agent, it is refused, exit 4; and nothing else is made" \
        "$made" \
        '0 1 0 | 2 1 | 4 1 | 4 1 | [["pkg-cli-agent", "agent", "pkg-kim", "viewer", null]]'

    # Sam is retired: a retirement that says nothing of the agent is refused, naming it,
    # and the one that hands it to Kim leaves it answerable to Kim.
    api GET "/users/$sam/linked"
    made="$status $(json '[[a["username"], a["role"]] for a in d["agents"]]')"
    linked=$(linked_kept "users/$sam")
    api GET "/users/$sam"
    rv=$(json_field row_version)
    api POST "/users/$sam/retire" "{\"row_version\": $rv, \"linked\": $linked}"
    made="$made $status $(json '[[e["field"] for e in d["errors"]], [r["label"] for r in d.get("depends_on", [])]]')"
    api GET "/users/$sam"
    made="$made $(json_field record_status)"
    linked=$(python3 -c 'import json, sys; plan = json.loads(sys.argv[1]); plan["agents"] = [{"hid": sys.argv[2], "action": "hand_over", "user_hid": sys.argv[3]}]; print(json.dumps(plan))' "$linked" "$agent" "$kim")
    api POST "/users/$sam/retire" "{\"row_version\": $rv, \"linked\": $linked}"
    made="$made $status $(json_field record_status)"
    api GET "/users/$agent"
    made="$made $(json '[d["answerable"]["username"], d["record_status"], d["role_in_force"], d["role_capped_by"]]')"
    token=$secret
    api GET /auth/me
    made="$made $status"
    token=$admin_token
    api GET "/users/$kim"
    expect "S61 Sam's retirement, which says what becomes of the contact and nothing of the agent, is a 409 on linked.agents that names the agent, and Sam is not retired; handing the agent to Kim, Sam is retired, and the agent is answerable to Kim, holding Inventory as Kim does, its token taken; and Kim's page lists both of Kim's agents" \
        "$made $(json '[a["username"] for a in d["agents"]]')" \
        '200 [["pkg-agent-reconcile", "inventory"]] 409 [["linked.agents"], ["pkg-agent-reconcile"]] active 200 retired ["pkg-kim", "active", "inventory", null] 200 ["pkg-agent-reconcile", "pkg-cli-agent"]'

    api GET '/users?kind=agent&limit=1000'
    expect "S61 GET $prefix/api/v1/users?kind=agent lists the two agents, each answerable to Kim" \
        "$status $(json '[[u["username"], u["kind"], u["answerable"]["username"]] for u in d["items"] if u["username"].startswith("pkg-")]')" \
        '200 [["pkg-agent-reconcile", "agent", "pkg-kim"], ["pkg-cli-agent", "agent", "pkg-kim"]]'
}
