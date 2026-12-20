# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # Read by packaging/package-test.sh, whose names these are.
#
# Migration 0023, which comes with hirdir 0.9.27: how a tool is to watch an item, and the
# state that people set in the tool for a registered record (P-389).
#
# packaging/package-test.sh reads this file when the upgrade it tests runs the
# migration, and calls the three functions below: see "what one upgrade alone has"
# there. The previous release is then at revision 0022: an item says nothing of how it is
# watched, a file that holds the column own_admin_state is refused whole, and a bundle is
# of contract 1.0.0. P-306: the upgrade to 0.9.27 is tested from 0.9.26 alone, so this file
# talks to that release in its own API, and asks of nothing older.
#
# The migration adds two columns, each after the others of its table. items.watch is never
# blank, and is full on every item. registrations.own_admin_state is blank. An answer gains
# a field for each, beside those it had, so nothing is named in meant[]. It creates no table,
# so the pass whose migration fails puts the trigger on alembic_version in its way, which
# refuses this revision once both columns are there, and all of it has to be undone. An
# import of items that waits has the field watch put among the changes of each row that
# makes an item, so that the row is applied as it was previewed. No other row of any table
# is changed, and no audit event is written. Going back is by the backup the upgrade took.
# docs/install.md says all of it under "From 0.9.26 to 0.9.27", and what is said there is what
# is looked for here.
writes_no_event=yes
also new_columns items 'watch VARCHAR(10) NOT NULL -'
also new_columns registrations 'own_admin_state VARCHAR(12) NULL -'
# The import jobs and their rows are a site's own and no part of the inventory: their two
# tables are kept and compared as the inventory's tables are, but for the row that waits to
# make an item, which is looked at by itself. A file of an earlier migration may have named
# them. The upgrade pass previews a file of its own on the new version before it compares
# them, which is a job and rows beside those that were kept.
case " $more_tables " in *" import_jobs "*) ;; *) more_tables="${more_tables:+$more_tables }import_jobs" ;; esac
case " $more_tables " in *" import_rows "*) ;; *) more_tables="${more_tables:+$more_tables }import_rows" ;; esac
may_add[import_jobs]=yes
may_add[import_rows]=yes

# Set by before_0023 where the previous release holds what this file makes.
noted_0023=""
# The import that waits to make an item.
job_0023=""
# A report of the monitor from before, Upgrade Witness Watch: the state that people set in
# it for the first stack, which it knows as node-0001.
report_0023='{"schema": "hirdir/1", "entity": "device_groups", "mode": "update", "records": [{"external_id": "node-0001", "own_admin_state": "maintenance"}]}'

# backup_0023: the backup that the upgrade took, as its log names it.
backup_0023() { sed -n 's/^hirdir: the database as it was before this upgrade is kept at //p' "$work/apt.log"; }

# preview_0023: send the report of the monitor.
preview_0023() { api POST '/imports/preview?file_name=report-0023.json&system=Upgrade%20Witness%20Watch' "$report_0023"; }

# What the migration is meant to change, made with the previous release: an import of items
# that waits to make one. And what that release does with the state of a tool.
before_0023() {
    local made
    previous_at 0022 || return 0
    noted_0023=yes

    api POST '/imports/preview?file_name=items-0023.json' \
        '{"schema": "hirdir/1", "entity": "items", "records": [{"asset_tag": "UW-AT-0023", "name": "Upgrade witness that waits", "lifecycle_state": "Prod"}]}'
    made="$status $(job_counts) $(json '[[c["field"] for c in r["changes"]] for r in d["rows"]]')"
    job_0023=$(json 'd["job"]["hid"]')
    rows_apart[import_rows]="${rows_apart[import_rows]:+${rows_apart[import_rows]},}$job_0023/1"
    expect "pkg $previous_version previews an import of one item in Prod, which waits to be applied and says nothing of how the item is watched" \
        "$made" \
        '201 ["previewed", 1, 1, 0, 0, 0] [["asset_tag", "name", "quantity", "lifecycle_state", "disposition", "expected_online", "record_status"]]'

    preview_0023
    made="$status $(json '[[e["field"], "own_admin_state" in e["message"]] for e in d["errors"]]')"
    api GET '/exports/netops?audience=upgrade-witness-watch'
    expect "pkg $previous_version refuses whole a report of the monitor that holds own_admin_state, and the bundle that it writes for the monitor is of contract 1.0.0, by which the monitor knows not to send it" \
        "$made $status $(json_field contract_version)" '422 [["column", true]] 200 1.0.0'
}

# What the migration made, looked at by itself with the new version serving. It changes
# nothing.
changed_0023() {
    local when=$1 backup made
    [ -n "$noted_0023" ] || return 0
    backup=$(backup_0023)

    # The backup that the upgrade took is the way back.
    expect "pkg $when the backup that the upgrade took holds every item and the import that waits, and neither of the two columns, so going back to $previous_version is by that backup (${backup:-no backup})" \
        "$(sqlite_value "${backup:-/nonexistent}" "SELECT count(*) FROM items") $(sqlite_value "${backup:-/nonexistent}" "SELECT count(*) FROM import_jobs WHERE hid = '$job_0023'") $(sqlite_value "${backup:-/nonexistent}" "SELECT count(*) FROM pragma_table_info('items') WHERE name = 'watch'") $(sqlite_value "${backup:-/nonexistent}" "SELECT count(*) FROM pragma_table_info('registrations') WHERE name = 'own_admin_state'")" \
        "${#witness_items[@]} 1 0 0"

    api GET "$every_item"
    made="$status $(json '[len(d["items"]), sorted({i["watch"] for i in d["items"]})]')"
    api GET '/registrations?limit=1000'
    expect "pkg $when every item from before is watched in full, the retired one, the draft and the minor ones too, and no registration has a state of its system" \
        "$made $status $(json '[len(d["items"]) > 0, [r["external_id"] for r in d["items"] if r["own_admin_state"] is not None]]')" \
        "200 [${#witness_items[@]}, [\"full\"]] 200 [true, []]"

    api GET "/imports/$job_0023/rows"
    expect "pkg $when the import that waits says that its row gives the item it makes watch full, after expected_online, and nothing else of it is changed" \
        "$status $(json '[[c["field"] for c in r["changes"]] + [c["new"] for c in r["changes"] if c["field"] == "watch"] for r in d["items"]]')" \
        '200 [["asset_tag", "name", "quantity", "lifecycle_state", "disposition", "expected_online", "watch", "record_status", "full"]]'
}

# What is asked of what was carried over, last: the import that waited is applied; the item
# it makes is then set to be watched by ping only, which the bundle says; and the report
# that was refused is taken, and changes the registration alone.
after_0023() {
    local made hid
    [ -n "$noted_0023" ] || return 0

    apply_job "/imports/$job_0023/apply"
    made="$status $(job_counts)"
    api GET '/items?filter=asset_tag:eq:UW-AT-0023'
    made="$made $status $(json '[i["watch"] for i in d["items"]]')"
    hid=$(json 'd["items"][0]["hid"]')
    # Retired with the others, once the pass is done with them.
    if [[ $hid == *-*-*-*-* ]]; then witness_items+=("$hid"); fi
    expect "pkg after the upgrade, the import of one item that $previous_version previewed and that waited is applied by $version as it was previewed, and the item is watched in full" \
        "$made" '202 ["applied", 1, 1, 0, 0, 0] 200 ["full"]'

    made=$(said_of "$hid" items '"watch": "ping"')
    api GET /exports/netops
    expect "S78 after the upgrade, that item is set to be watched by ping only, and the bundle, of contract 1.1.0 or later, gives its device admin_state ping, and no other device" \
        "$made $status $(json '[[int(n) for n in d["contract_version"].split(".")] >= [1, 1, 0], [x["name"] for x in d["devices"] if x.get("admin_state") == "ping"]]')" \
        '200 200 [true, ["Upgrade witness that waits"]]'

    api GET "/device-groups/$witness_stack"
    cp "$work/body" "$work/stack-0023.json"
    preview_0023
    made="$status $(job_counts)"
    apply_job "/imports/$(json 'd["job"]["hid"]')/apply"
    made="$made $status $(job_counts)"
    api GET "/device-groups/$witness_stack"
    made="$made $(json '[[r["system"]["name"], r["status"], r["own_admin_state"]] for r in d["registrations"]]')"
    expect "S78 after the upgrade, the report of the monitor that $previous_version refused is taken: the registration of the first stack holds the state that people set in the monitor, and what was seen of the stack, its health and its version are as they were" \
        "$made $(json '[d[k] == json.load(open("'"$work"'/stack-0023.json", encoding="utf-8"))[k] for k in ("observed_status", "observed_at", "health", "row_version")]')" \
        '201 ["previewed", 1, 0, 1, 0, 0] 202 ["applied", 1, 0, 1, 0, 0] [["Upgrade Witness Watch", "registered", "maintenance"]] [true, true, true, true]'
}
