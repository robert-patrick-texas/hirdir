# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # Read by packaging/package-test.sh, whose names these are.
#
# Migration 0024, which comes with hirdir 0.9.30: the platform of a model and of an item
# (P-393).
#
# packaging/package-test.sh reads this file when the upgrade it tests runs the
# migration, and calls the three functions below: see "what one upgrade alone has"
# there. The previous release is then at revision 0023: it has no list platform, and
# refuses a choice in it; a model and an item say nothing of a platform; and its bundle
# gives none. P-306: the upgrade to 0.9.30 is tested from 0.9.29 alone, so this file talks
# to that release in its own API, and asks of nothing older.
#
# The migration adds two columns, each after the others of its table: catalog_entries.platform,
# the platform that a model usually runs, and items.platform, an item's own. Both are blank,
# so every item has its model's, which is none. An answer gains a field for each, beside
# those it had, so nothing is named in meant[]. It loads the list platform with seven values,
# beside the choices that are there. It creates no table, so the pass whose migration fails
# puts the trigger on alembic_version in its way, which refuses this revision once both
# columns and the list are there, and all of it has to be undone. No other row of any table
# is changed, and no audit event is written. Going back is by the backup the upgrade took.
# docs/install.md says all of it under "From 0.9.29 to 0.9.30", and what is said there is
# what is looked for here.
writes_no_event=yes
also new_columns catalog_entries 'platform VARCHAR(40) NULL -'
also new_columns items 'platform VARCHAR(40) NULL -'
# It loads the list beside the choices that are there.
may_add[choices]=yes

# Set by before_0024 where the previous release holds what this file looks at.
noted_0024=""

# backup_0024: the backup that the upgrade took, as its log names it.
backup_0024() { sed -n 's/^hirdir: the database as it was before this upgrade is kept at //p' "$work/apt.log"; }

# What the previous release says of a platform: no list, and no field of a model or of an
# item.
before_0024() {
    local made
    previous_at 0023 || return 0
    [ -n "$witness_entry" ] || return 0
    noted_0024=yes

    api POST /choices '{"list": "platform", "value": "cisco_ios", "label": "Cisco IOS and IOS XE"}'
    made="$status $(json '[e["field"] for e in d.get("errors", [])]')"
    api GET "/catalog-entries/$witness_entry"
    made="$made $status $(json '"platform" in d')"
    api GET "/items/$witness_item"
    expect "pkg $previous_version has no list platform, and refuses a choice in it at the list; a model and an item say nothing of a platform, of their own or in force" \
        "$made $status $(json '["platform" in d, "platform" in d["effective"], "platform" in (d["catalog"] or {})]')" \
        '422 ["list"] 200 false 200 [false, false, false]'
}

# What the migration made, looked at by itself with the new version serving. It changes
# nothing.
changed_0024() {
    local when=$1 backup models made
    [ -n "$noted_0024" ] || return 0
    backup=$(backup_0024)
    models=$(sqlite_value "${backup:-/nonexistent}" "SELECT count(*) FROM catalog_entries")

    # The backup that the upgrade took is the way back.
    expect "pkg $when the backup that the upgrade took holds every item, neither of the two columns and no list platform, so going back to $previous_version is by that backup (${backup:-no backup})" \
        "$(sqlite_value "${backup:-/nonexistent}" "SELECT count(*) FROM items") $(sqlite_value "${backup:-/nonexistent}" "SELECT count(*) FROM pragma_table_info('catalog_entries') WHERE name = 'platform'") $(sqlite_value "${backup:-/nonexistent}" "SELECT count(*) FROM pragma_table_info('items') WHERE name = 'platform'") $(sqlite_value "${backup:-/nonexistent}" "SELECT count(*) FROM choices WHERE list = 'platform'")" \
        "${#witness_items[@]} 0 0 0"

    # Every model and every item, the retired and the drafts among them, has no platform,
    # and so none is in force: nothing was copied down.
    api GET '/catalog-entries?include_archived=true&include_drafts=true&limit=1000'
    made="$status $(json '[len(d["items"]), sorted({e.get("platform", "absent") for e in d["items"]}, key=str)]')"
    api GET "$every_item"
    expect "pkg $when every model from before has no platform, and every item has none of its own: each has its model's, none, so the platform in force of each is blank, with the source none" \
        "$made $status $(json '[len(d["items"]), sorted(map(list, {(i.get("platform", "absent"), (i["effective"].get("platform") or {}).get("value", "absent"), (i["effective"].get("platform") or {}).get("source", "absent"), (i["catalog"] or {}).get("platform")) for i in d["items"]}), key=str)]')" \
        "200 [${models:-?}, [null]] 200 [${#witness_items[@]}, [[null, null, \"none\", null]]]"

    # The list that it loads.
    api GET '/choices?list=platform'
    expect "pkg $when the list platform holds its seven values, in their order, each with its label and offered" \
        "$status $(json '[[c["value"], c["label"], c["sort"], c["active"]] for c in d]')" \
        '200 [["cisco_ios", "Cisco IOS and IOS XE", 10, true], ["cisco_nxos", "Cisco NX-OS", 20, true], ["cisco_xr", "Cisco IOS XR", 30, true], ["juniper_junos", "Juniper Junos", 40, true], ["arista_eos", "Arista EOS", 50, true], ["linux", "Linux", 60, true], ["linux_shell", "Linux, through the shell", 70, true]]'
}

# What is new, tried on what was carried over, last: the first model is given the platform
# cisco_ios, and the item with every value, of that model, its own, cisco_nxos. The item
# pages, the bundle and the files then say so, and the files load back as nothing to change.
after_0024() {
    local made wanted entity format file count
    [ -n "$noted_0024" ] || return 0

    made="$(said_of "$witness_entry" catalog-entries '"platform": "cisco_ios"') $(said_of "$witness_full" items '"platform": "cisco_nxos"')"
    api GET "/items/$witness_item"
    made="$made $status $(json '[d["platform"], d["effective"]["platform"]["value"], d["effective"]["platform"]["source"], d["catalog"]["platform"]]')"
    api GET "/items/$witness_full"
    expect "S80 after the upgrade, the first model from before is given the platform cisco_ios, and the item with every value its own, cisco_nxos: the first item has cisco_ios from its model, and the item with every value cisco_nxos as its own" \
        "$made $status $(json '[d["platform"], d["effective"]["platform"]["value"], d["effective"]["platform"]["source"], d["catalog"]["platform"]]')" \
        '200 200 200 [null, "cisco_ios", "catalog", "cisco_ios"] 200 ["cisco_nxos", "cisco_nxos", "own", "cisco_ios"]'

    made="$(said_of "$witness_entry" catalog-entries '"platform": "cisco_xe"') $(json '[e["field"] for e in d.get("errors", [])]')"
    made="$made $(said_of "$witness_item" items '"platform": "cisco_xe"') $(json '[e["field"] for e in d.get("errors", [])]')"
    expect "S80 a platform that the list does not offer, cisco_xe, is refused at the field, for a model and for an item" \
        "$made" '422 ["platform"] 422 ["platform"]'

    # The bundle, whole and for the monitor.
    api GET /exports/netops
    made="$status $(json '[[int(n) for n in d["contract_version"].split(".")] >= [1, 4, 0], all("platform" in e for e in d["catalog_entries"]), all("platform" in x for x in d["devices"]), [[e.get("platform", "absent") for e in d["catalog_entries"] if e["hid"] == h] for h in ("'"$witness_entry"'", "'"$witness_second"'")], [[x.get("platform", "absent") for x in d["devices"] if x["hid"] == h] for h in ("'"$witness_item"'", "'"$witness_full"'")]]')"
    api GET '/exports/netops?audience=upgrade-witness-watch'
    expect "S80 the bundle, of contract 1.4.0 or later, gives platform on each catalog entry and on each device: cisco_ios on the first model and null on the second, and as the platform in force, cisco_ios on the first item and cisco_nxos on the item with every value; and so does the bundle for the monitor, of the models and of its devices" \
        "$made $status $(json '[[int(n) for n in d["contract_version"].split(".")] >= [1, 4, 0], all("platform" in x for x in d["devices"]), [e.get("platform", "absent") for e in d["catalog_entries"] if e["hid"] == "'"$witness_entry"'"]]')" \
        '200 [true, true, true, [["cisco_ios"], [null]], [["cisco_ios"], ["cisco_nxos"]]] 200 [true, true, ["cisco_ios"]]'

    # A file of models and a file of items, written whole by $version as CSV and as JSON,
    # in the form that loads back: the column platform after function, and after
    # do_not_renew, with each record's own; previewed back, they change nothing.
    made=""
    wanted=""
    for entity in catalog_entries items; do
        for format in csv json; do
            file="$work/$entity-0024.$format"
            api POST /exports "$(whole_body "$entity" "$format")"
            cp "$work/body" "$file"
            made="$made$entity $format: $status $(platform_0024 "$entity" "$format" "$file")"
            if [ "$format" = csv ]; then
                count=$(table 'len(rows)' "$file")
                send "/imports/preview?entity=$entity&file_name=$entity-0024.csv" "$file"
            else
                count=$(json 'len(d["records"])')
                send "/imports/preview?file_name=$entity-0024.json" "$file" application/json
            fi
            made="$made, previewed $status $(job_counts)$(rows_changed); "
            case $entity:$format in
                catalog_entries:csv) wanted="$wanted$entity $format: 200 [[\"platform\"], [\"cisco_ios\", \"\"]]" ;;
                catalog_entries:json) wanted="$wanted$entity $format: 200 [[\"platform\"], [\"cisco_ios\", null]]" ;;
                items:csv) wanted="$wanted$entity $format: 200 [[\"platform\"], [\"\", \"cisco_nxos\"]]" ;;
                items:json) wanted="$wanted$entity $format: 200 [[\"platform\"], [null, \"cisco_nxos\"]]" ;;
            esac
            wanted="$wanted, previewed $(preview_status "$count") [\"previewed\", $count, 0, 0, $count, 0]; "
        done
    done
    expect "S80 a file of models and a file of items, each written whole as CSV and as JSON, have the column platform, after function and after do_not_renew: the first model cisco_ios and the second none, the first item none of its own and the item with every value cisco_nxos; and each, previewed back, changes nothing" \
        "$made" "$wanted"

    api POST /exports "{\"entity\": \"items\", \"format\": \"csv\", \"columns\": [\"serial_number\", \"platform\"], \"include_sources\": true, \"hids\": [\"$witness_item\", \"$witness_full\"]}"
    expect "S80 and a file of the two items with the values in force has the platform in force of each, with platform_source: cisco_ios from the model, and cisco_nxos of its own" \
        "$status $(table '[head, sorted([r["serial_number"], r["platform"], r["platform_source"]] for r in rows)]')" \
        '200 [["hid", "serial_number", "platform", "platform_source"], [["UWN0000X001", "cisco_ios", "catalog"], ["UWN0000X002", "cisco_nxos", "own"]]]'
}

# platform_0024 ENTITY FORMAT FILE: of a file that $version wrote whole, the column after
# function in a file of models, or after do_not_renew in a file of items, and the platform
# that it gives the first model and the second, or the first item and the item with every
# value.
platform_0024() {
    local after=function first=$witness_entry second=$witness_second
    if [ "$1" = items ]; then
        after=do_not_renew
        first=$witness_item
        second=$witness_full
    fi
    python3 -c '
import csv, json, sys

path, form, after, first, second = sys.argv[1:6]
try:
    if form == "csv":
        with open(path, encoding="utf-8", newline="") as source:
            reader = csv.DictReader(source)
            rows = list(reader)
            head = list(reader.fieldnames or [])
    else:
        rows = json.load(open(path, encoding="utf-8"))["records"]
        head = list(rows[0]) if rows else []
    platforms = {row.get("hid"): row.get("platform", "absent") for row in rows}
    value = [head[head.index(after) + 1 :][:1], [platforms.get(first), platforms.get(second)]]
except Exception as error:
    value = f"<{type(error).__name__}: {error}>"
print(json.dumps(value))' "$3" "$2" "$after" "$first" "$second"
}
