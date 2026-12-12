# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # Read by packaging/package-test.sh, whose names these are.
#
# Migration 0021, which comes with hirdir 0.9.20, the round of integration: the ID a
# carrier gives a circuit under one name (P-340), the segments of a circuit (P-347), how
# far hirdir works with each external system and the short name a bundle knows it by
# (P-341, P-349), and the columns of what a tool sees and is told (P-330, P-332 to P-337,
# P-339).
#
# packaging/package-test.sh reads this file when the upgrade it tests runs the
# migration, and calls the three functions below: see "what one upgrade alone has"
# there. The previous release is then at revision 0020: the ID its primary carrier gives a
# circuit is carrier_circuit_number, and the one another of its carriers gives it is
# circuit_number, in its API, its files and its filters; a carrier is named once on a
# circuit; and an external system has a kind and nothing that says how far hirdir works
# with it. P-306: the upgrade to 0.9.20 is tested from 0.9.19 alone, so this file talks
# to that release in its own API, and asks of nothing older.
#
# The migration renames the two columns carrier_circuit_id, and the key of each,
# carrier_number_key and circuit_number_key, carrier_circuit_id_key, each in its place
# and holding what it held. The index of each key is made again under the key's new name,
# and the uniqueness of an ID with its carrier holds the renamed key. No ID changes, nor
# any other field of a circuit. An import of circuits or of their carriers that waits at
# the upgrade has the column of its rows renamed, in what each row holds, changes and was
# refused for, so that it is applied as it was previewed; one that was applied keeps what
# it showed. A row of the carriers of circuits that has no hid and gives a carrier another
# ID means another segment from 0.9.20, so it is left out as stale when it is applied.
#
# The uniqueness that named a carrier once on a circuit goes, circuit_carriers is given
# side, and the choice transit is added to carrier_role where a site has not entered it.
# Each external system that has a registration, a removed one too, is registered and
# shows on items and device groups, and the rest are general and show on nothing; a
# cloud_service and an sdn_controller identify the hardware, the others the node; and
# each has a short name from its name, with a number after it where one made before it
# has that one. So an import of items that waits and was read from a system with no
# registration registers nothing until a person makes that system registered.
# external_ids and observed_members are created, empty, and the columns of
# the rest, named below, are added blank. registrations is given an index of the ID that
# each system knows its records by. No record is at another row_version, and no
# audit event is written. Going back is by the backup the upgrade took.
# docs/install.md says all of it under "From 0.9.19 to 0.9.20", and what is said there is
# what is looked for here.
writes_no_event=yes
# The choice transit, beside those that were there.
may_add[choices]=yes
# It creates observed_members last of its tables and changes the import jobs after it.
# The trigger makes it fail when all of it is done, and all of it has to be undone.
fail_by=trigger
also renamed_columns circuits 'carrier_circuit_number carrier_circuit_id
carrier_number_key carrier_circuit_id_key'
also gone_keys circuits 'index - on carrier_hid,carrier_number_key unique=1 origin=u partial=0
index ix_circuits_carrier_number_key on carrier_number_key unique=0 origin=c partial=0'
also new_keys circuits 'index - on carrier_hid,carrier_circuit_id_key unique=1 origin=u partial=0
index ix_circuits_carrier_circuit_id_key on carrier_circuit_id_key unique=0 origin=c partial=0'
also renamed_columns circuit_carriers 'circuit_number carrier_circuit_id
circuit_number_key carrier_circuit_id_key'
also gone_keys circuit_carriers 'index - on vendor_hid,circuit_number_key unique=1 origin=u partial=0
index ix_circuit_carriers_circuit_number_key on circuit_number_key unique=0 origin=c partial=0'
also new_keys circuit_carriers 'index - on vendor_hid,carrier_circuit_id_key unique=1 origin=u partial=0
index ix_circuit_carriers_carrier_circuit_id_key on carrier_circuit_id_key unique=0 origin=c partial=0'
# The segments: the side of each, and no longer one for each carrier of a circuit.
also new_columns circuit_carriers 'side VARCHAR(1) NULL -'
also gone_keys circuit_carriers 'index - on circuit_hid,vendor_hid unique=1 origin=u partial=0'
also new_columns external_systems 'short_name VARCHAR(40) NULL -
integration VARCHAR(12) NOT NULL -
identifies VARCHAR(10) NOT NULL -
shows_on JSON NOT NULL -
vendor_hid VARCHAR(36) NULL -
link_template VARCHAR(2000) NULL -'
also new_keys external_systems 'foreign key vendor_hid to vendors.hid
index - on short_name unique=1 origin=u partial=0
index ix_external_systems_vendor_hid on vendor_hid unique=0 origin=c partial=0'
# What a tool reports is found by the tool's own ID, by an index and not system by system.
also new_keys registrations 'index registrations_external_id on system_hid,external_id unique=0 origin=c partial=0'
also new_columns circuit_devices 'interface VARCHAR(100) NULL -
interface_key VARCHAR(120) NULL -'
also new_columns vendors 'enterprise_number INTEGER NULL -'
also new_keys vendors 'index - on enterprise_number unique=1 origin=u partial=0'
also new_columns catalog_entries 'pid_aliases JSON NOT NULL -
sys_object_ids JSON NOT NULL -'
also new_columns sites 'time_zone VARCHAR(64) NULL -'
also new_columns items 'observed_vendor VARCHAR(200) NULL -
observed_pid VARCHAR(100) NULL -
observed_pid_key VARCHAR(100) NULL -
observed_serial_number VARCHAR(100) NULL -
observed_serial_key VARCHAR(100) NULL -
hardware_observed_at DATETIME NULL -'
also new_columns device_groups 'members_observed_at DATETIME NULL -
made_of_item_hid VARCHAR(36) NULL -'
also new_keys device_groups 'foreign key made_of_item_hid to items.hid
index ix_device_groups_made_of_item_hid on made_of_item_hid unique=0 origin=c partial=0'
# The import jobs and their rows are a site's own and no part of the inventory: their two
# tables are kept and compared as the inventory's tables are, but for the rows of the
# imports that wait, which are looked at by themselves. A file of an earlier migration
# may have named them. The upgrade pass previews a file of its own on the new version
# before it compares them, which is a job and rows beside those that were kept.
case " $more_tables " in *" import_jobs "*) ;; *) more_tables="${more_tables:+$more_tables }import_jobs" ;; esac
case " $more_tables " in *" import_rows "*) ;; *) more_tables="${more_tables:+$more_tables }import_rows" ;; esac
may_add[import_jobs]=yes
may_add[import_rows]=yes
also new_columns import_jobs 'unmatched INTEGER NOT NULL -'

# Set by before_0021 where the previous release holds what this file makes.
noted_0021=""
# The import jobs that before_0021 makes with the old names, by what each is: circuits
# and carriers, which wait to be applied; unnamed, which is carriers again with another
# ID and no hid on its row; refused, which waits and whose one row is rejected for the ID
# it gives; and applied, which is done. And reported and again, two that wait alike, each
# of items read from a system that has no registration yet.
declare -gA jobs_0021=()
# The external systems that before_0021 makes, by what each tests: cloud, a cloud
# service with no registration; fabric, an SDN controller whose one registration was
# removed; poller, with no registration, which the two imports of items were read from;
# and twin and twin2, whose two names give one short name.
declare -gA systems_0021=()

# backup_0021: the backup that the upgrade took, as its log names it.
backup_0021() { sed -n 's/^hirdir: the database as it was before this upgrade is kept at //p' "$work/apt.log"; }

# job_0021 NAME ENTITY EXPRESSION: preview a file of ENTITY with the previous release and
# keep its job under NAME. EXPRESSION gives the records of the file from those of the
# table as the previous release exported it whole, rows.
job_0021() {
    python3 -c '
import json, sys

rows = json.load(open(sys.argv[1], encoding="utf-8"))["records"]
print(json.dumps({"schema": "hirdir/1", "entity": sys.argv[2], "records": eval(sys.argv[3])}))' \
        "$work/$2-0021.json" "$2" "$3" >"$work/$1-0021-job.json"
    api POST "/imports/preview?file_name=$1-0021.json" "$(cat "$work/$1-0021-job.json")"
    jobs_0021[$1]=$(json 'd["job"]["hid"]')
}

# What the migration could harm, or is meant to change, made with the previous release.
# The circuits from before are those that witness_circuits made, the link with a second
# carrier among them, and the ID each of their carriers gives them is named anew, so the
# comparison passes over the old names. Two of the external systems from before, those
# that witness_money made, have registrations, and one, retired, has none.
before_0021() {
    local made wanted entity key kind name
    previous_at 0020 || return 0
    [ -n "$witness_circuited" ] || return 0
    noted_0021=yes

    made=""
    while read -r key kind name; do
        api POST /external-systems "{\"name\": \"$name\", \"kind\": \"$kind\"}"
        made="$made$status $(json '"integration" in d') "
        systems_0021[$key]=$(json_field hid)
        witness_undo+=("external-systems/$(json_field hid)")
    done <<'SYSTEMS'
cloud cloud_service Upgrade Witness Cloud
fabric sdn_controller Upgrade Witness Fabric
poller monitoring Upgrade Witness Poller
twin other Upgrade Witness Twin
twin2 other Upgrade Witness Twin!
SYSTEMS
    api POST /registrations "{\"system_hid\": \"${systems_0021[fabric]}\", \"item_hid\": \"$witness_third\", \"external_id\": \"UWN0000S003\"}"
    made="$made$status"
    api PATCH "/registrations/$(json_field hid)" '{"row_version": 1, "status": "removed"}'
    expect "S73 $previous_version holds, beside two external systems that have registrations and a retired one that has none: a cloud service with none, an SDN controller whose one registration was removed, a monitor with none, and two systems whose names differ by a mark alone; and it says of none how far hirdir works with it" \
        "$made $status $(json_field status)" "201 false 201 false 201 false 201 false 201 false 201 200 removed"

    # A file of the circuits and one of their carriers, saved from the previous release.
    made=""
    for entity in circuits circuit_carriers; do
        api POST /exports "$(whole_body "$entity" csv)"
        cp "$work/body" "$work/$entity-0021.csv"
        made="$made$status $(table '[len(rows), [c for c in head if c in ("carrier_circuit_number", "circuit_number", "carrier_circuit_id")]]') "
        api POST /exports "$(whole_body "$entity" json)"
        cp "$work/body" "$work/$entity-0021.json"
    done
    expect "S73 a file of the circuits and one of their carriers are saved from $previous_version, each with the carrier's ID under its old name" \
        "$made" '200 [3, ["carrier_circuit_number"]] 200 [1, ["circuit_number"]] '

    # The imports with the old names: two that wait and change an ID each, told by its
    # HID, one that waits to change one told by its circuit and its carrier, one that
    # waits with its one row rejected, and one that is applied and changed nothing.
    made=""
    job_0021 circuits circuits '[{**r, "carrier_circuit_number": "UWT/0002/001/UWTL"} if r["name"] == "Upgrade Witness Internet" else r for r in rows if r["carrier_circuit_number"]]'
    made="$made$status $(job_counts) $(json '[[c["field"], c["old"], c["new"]] for r in d["rows"] for c in r["changes"]]') "
    job_0021 carriers circuit_carriers '[{**r, "circuit_number": "UWX-0002"} for r in rows]'
    made="$made$status $(job_counts) $(json '[[c["field"], c["old"], c["new"]] for r in d["rows"] for c in r["changes"]]') "
    job_0021 unnamed circuit_carriers '[{k: v for k, v in {**r, "circuit_number": "UWX-0004"}.items() if k != "hid"} for r in rows]'
    made="$made$status $(job_counts) $(json '[[c["field"], c["old"], c["new"]] for r in d["rows"] for c in r["changes"]]') "
    job_0021 refused circuits '[{**r, "carrier_circuit_number": "uwt/0001/000/uwtl"} for r in rows if r["name"] == "Upgrade Witness Internet"]'
    made="$made$status $(job_counts) $(json '[x["field"] for r in d["rows"] for x in r["reasons"]]') "
    job_0021 applied circuits '[r for r in rows if r["name"] == "Upgrade Witness Link"]'
    apply_job "/imports/${jobs_0021[applied]}/apply"
    made="$made$status $(job_counts)"
    expect "pkg $previous_version holds five imports with the old names: one of circuits that waits to give the internet circuit another ID, one of the carriers of circuits that waits to give the link's second carrier another, one that waits to do so with no HID on its row, one that waits with its one row rejected, for the ID of the link in lower case, and one of circuits that was applied" \
        "$made" \
        '201 ["previewed", 2, 0, 1, 1, 0] [["carrier_circuit_number", "UWT/0002/000/UWTL", "UWT/0002/001/UWTL"]] 201 ["previewed", 1, 0, 1, 0, 0] [["circuit_number", "UWX-0001", "UWX-0002"]] 201 ["previewed", 1, 0, 1, 0, 0] [["circuit_number", "UWX-0001", "UWX-0004"]] 201 ["previewed", 1, 0, 0, 0, 1] ["carrier_circuit_number"] 202 ["applied", 1, 0, 0, 1, 0]'
    # And two alike of items, read from the monitor that has no registration: what it
    # calls the item with every value, and what it saw of it.
    made=""
    for entity in reported again; do
        api POST "/imports/preview?entity=items&file_name=$entity-0021.json&system=${systems_0021[poller]}" \
            '{"schema": "hirdir/1", "entity": "items", "records": [{"hostname": "upgrade-sw-02", "external_id": "poll-0002", "observed_status": "online", "observed_at": "2026-11-02T15:00:00Z"}]}'
        made="$made$status $(job_counts) $(json '[sorted(c["field"] for c in r["changes"]) for r in d["rows"]]') "
        jobs_0021[$entity]=$(json 'd["job"]["hid"]')
    done
    expect "pkg $previous_version holds two imports of items alike that wait, read from the monitor that has no registration yet, each to register the item with every value under the ID the monitor knows it by, with what the monitor saw of it" \
        "$made" \
        '201 ["previewed", 1, 0, 1, 0, 0] [["external_id", "observed_at", "observed_status", "registration"]] 201 ["previewed", 1, 0, 1, 0, 0] [["external_id", "observed_at", "observed_status", "registration"]] '
    # The rows of the four that wait with an old name are meant to change, each known by
    # its job and its number.
    rows_apart[import_rows]="${rows_apart[import_rows]:+${rows_apart[import_rows]},}${jobs_0021[circuits]}/1,${jobs_0021[circuits]}/2,${jobs_0021[carriers]}/1,${jobs_0021[unnamed]}/1,${jobs_0021[refused]}/1"

    api GET '/circuits?include_drafts=true&include_archived=true&limit=1000'
    wanted=$(json '"".join(" " + c["hid"] + "." + k for c in d["items"] for k in ("carrier_circuit_number", "carriers.circuit_number"))')
    meant[circuits]="${meant[circuits]:-}$wanted"
    meant[circuit-link]="${meant[circuit-link]:-}$wanted"
    meant[circuit-internet]="${meant[circuit-internet]:-}$wanted"
    meant[circuit-dark]="${meant[circuit-dark]:-}$wanted"
}

# What the migration made, looked at by itself with the new version serving. It changes
# nothing.
changed_0021() {
    local when=$1 backup made link name
    [ -n "$noted_0021" ] || return 0
    backup=$(backup_0021)

    # The backup that the upgrade took is the way back.
    expect "pkg $when the backup that the upgrade took holds the IDs of the carriers under their old names, external systems of no level and no short name, and neither external_ids nor observed_members, so going back to $previous_version is by that backup (${backup:-no backup})" \
        "$(sqlite_value "${backup:-/nonexistent}" "SELECT group_concat(name, ' ') FROM pragma_table_info('circuits') WHERE name LIKE 'carrier_circuit%'") $(sqlite_value "${backup:-/nonexistent}" "SELECT count(*) FROM pragma_table_info('circuit_carriers') WHERE name IN ('circuit_number', 'circuit_number_key')") $(sqlite_value "${backup:-/nonexistent}" "SELECT count(*) FROM pragma_table_info('external_systems') WHERE name IN ('integration', 'short_name', 'identifies', 'shows_on')") $(sqlite_value "${backup:-/nonexistent}" "SELECT count(*) FROM sqlite_master WHERE name IN ('external_ids', 'observed_members')")" \
        "carrier_circuit_number 2 0 0"

    # The IDs by the API.
    api GET '/circuits?include_drafts=true&include_archived=true&limit=1000'
    made="$status $(json '[[c["name"], c.get("carrier_circuit_id"), "carrier_circuit_number" in c] for c in sorted(d["items"], key=lambda c: c["name"])]')"
    link=$(json '[c["hid"] for c in d["items"] if c["name"] == "Upgrade Witness Link"][0]')
    api GET "/circuits/$link"
    made="$made $status $(json '[[c["vendor"], c.get("carrier_circuit_id"), "circuit_number" in c] for c in d["carriers"]]')"
    expect "pkg $when each circuit answers the ID its primary carrier gave it as carrier_circuit_id, the dark fiber with none; the second carrier of the link answers its own by the same name, and nothing is answered by an old one" \
        "$made" \
        '200 [["Upgrade Witness Dark Fiber", null, false], ["Upgrade Witness Internet", "UWT/0002/000/UWTL", false], ["Upgrade Witness Link", "UWT/0001/000/UWTL", false]] 200 [["Upgrade Witness Exchange", "UWX-0001", false]]'

    # The external systems, read from the database: how far hirdir works with each, what
    # it identifies, what it shows on and its short name.
    made=$(inside runuser -u hirdir -- /opt/hirdir/python/bin/python3 -I -c '
import json, sqlite3

held = sqlite3.connect("/var/lib/hirdir/hirdir.db")
rows = held.execute("SELECT name, short_name, integration, identifies, shows_on FROM external_systems ORDER BY name").fetchall()
print(json.dumps([[*row[:4], json.loads(row[4])] for row in rows]))
print(held.execute("SELECT count(*) FROM external_systems WHERE vendor_hid IS NOT NULL OR link_template IS NOT NULL").fetchone()[0])' 2>&1)
    expect "S73 $when each external system that has a registration is registered and shows on items and device groups, the monitor, the vault and the SDN controller whose registration was removed, and the cloud service, the retired monitor, the monitor that two imports wait for and the other two are general and show on nothing; the cloud service and the SDN controller identify the hardware and the rest the node; each has its short name, the second of the two names that give one with a 2 after it; and none has a vendor or a template" \
        "$made" \
        '[["Upgrade Witness Cloud", "upgrade-witness-cloud", "general", "hardware", []], ["Upgrade Witness Fabric", "upgrade-witness-fabric", "registered", "hardware", ["items", "device_groups"]], ["Upgrade Witness Old Monitor", "upgrade-witness-old-monitor", "general", "node", []], ["Upgrade Witness Poller", "upgrade-witness-poller", "general", "node", []], ["Upgrade Witness Twin", "upgrade-witness-twin", "general", "node", []], ["Upgrade Witness Twin!", "upgrade-witness-twin-2", "general", "node", []], ["Upgrade Witness Vault", "upgrade-witness-vault", "registered", "node", ["items", "device_groups"]], ["Upgrade Witness Watch", "upgrade-witness-watch", "registered", "node", ["items", "device_groups"]]]
0'

    api GET '/external-systems?include_drafts=true&include_archived=true&limit=1000'
    expect "S73 $when the API answers the same of each, the retired one among them" \
        "$status $(json '[[s["name"], s["short_name"], s["integration"], s["identifies"], sorted(s["shows_on"], reverse=True)] for s in sorted(d["items"], key=lambda s: s["name"])]')" \
        '200 [["Upgrade Witness Cloud", "upgrade-witness-cloud", "general", "hardware", []], ["Upgrade Witness Fabric", "upgrade-witness-fabric", "registered", "hardware", ["items", "device_groups"]], ["Upgrade Witness Old Monitor", "upgrade-witness-old-monitor", "general", "node", []], ["Upgrade Witness Poller", "upgrade-witness-poller", "general", "node", []], ["Upgrade Witness Twin", "upgrade-witness-twin", "general", "node", []], ["Upgrade Witness Twin!", "upgrade-witness-twin-2", "general", "node", []], ["Upgrade Witness Vault", "upgrade-witness-vault", "registered", "node", ["items", "device_groups"]], ["Upgrade Witness Watch", "upgrade-witness-watch", "registered", "node", ["items", "device_groups"]]]'

    # The new role of a carrier, in its place in the list, beside those there were.
    expect "pkg $when the carrier_role list has transit, Transit provider, between last_mile and other, at its first row_version, and the four it had" \
        "$(sqlite_text "SELECT value, label, active, row_version FROM choices WHERE list = 'carrier_role' ORDER BY sort" | paste -sd';' -)" \
        "local_exchange Local exchange carrier 1 1;cross_connect Cross-connect provider 1 1;last_mile Last mile 1 1;transit Transit provider 1 1;other Other 1 1"

    # What is new and blank, in every row there was.
    expect "pkg $when what is new is blank in every record from before: no segment has a side, no connection an interface, no vendor a number, no model another PID or an identifier, no site a time zone, no item or stack anything seen of its hardware or a switch it was made of; external_ids and observed_members are empty, and no import has an unmatched row" \
        "$(sqlite_text "SELECT (SELECT count(*) FROM circuit_carriers WHERE side IS NOT NULL), (SELECT count(*) FROM circuit_devices WHERE interface IS NOT NULL OR interface_key IS NOT NULL), (SELECT count(*) FROM vendors WHERE enterprise_number IS NOT NULL), (SELECT count(*) FROM catalog_entries WHERE pid_aliases <> '[]' OR sys_object_ids <> '[]'), (SELECT count(*) FROM sites WHERE time_zone IS NOT NULL), (SELECT count(*) FROM items WHERE coalesce(observed_vendor, observed_pid, observed_pid_key, observed_serial_number, observed_serial_key, hardware_observed_at) IS NOT NULL), (SELECT count(*) FROM device_groups WHERE coalesce(members_observed_at, made_of_item_hid) IS NOT NULL), (SELECT count(*) FROM external_ids), (SELECT count(*) FROM observed_members), (SELECT count(*) FROM import_jobs WHERE unmatched <> 0)")" \
        "0 0 0 0 0 0 0 0 0 0"

    # The imports: those that wait name the ID as it is named now, in what their rows
    # hold, change and were refused for, and the one that was applied as it was then.
    made=$(inside runuser -u hirdir -- /opt/hirdir/python/bin/python3 -I -c '
import json, sqlite3, sys

held = sqlite3.connect("/var/lib/hirdir/hirdir.db")
names = {"carrier_circuit_number", "circuit_number", "carrier_circuit_id"}
for job in sys.argv[1:]:
    (status,) = held.execute("SELECT status FROM import_jobs WHERE hid = ?", (job,)).fetchone()
    said = [[sorted(names & set(json.loads(values))), *([one["field"] for one in json.loads(part)] for part in (changes, reasons))]
            for values, changes, reasons in held.execute("SELECT \"values\", changes, reasons FROM import_rows WHERE job_hid = ? ORDER BY \"row\"", (job,))]
    print(status, json.dumps(said))' "${jobs_0021[circuits]}" "${jobs_0021[carriers]}" "${jobs_0021[unnamed]}" "${jobs_0021[refused]}" "${jobs_0021[applied]}" 2>&1 | paste -sd';' -)
    expect "pkg $when the four imports from before that wait name the ID carrier_circuit_id in their rows, in what each holds, changes and was rejected for, and the one that was applied keeps the name it had then" \
        "$made" \
        'previewed [[["carrier_circuit_id"], ["carrier_circuit_id"], []], [["carrier_circuit_id"], [], []]];previewed [[["carrier_circuit_id"], ["carrier_circuit_id"], []]];previewed [[["carrier_circuit_id"], ["carrier_circuit_id"], []]];previewed [[["carrier_circuit_id"], [], ["carrier_circuit_id"]]];applied [[["carrier_circuit_number"], [], []]]'
    made=""
    for name in circuits carriers unnamed refused; do
        api GET "/imports/${jobs_0021[$name]}/rows"
        made="$made$status $(json '[[r["outcome"], [[c["field"], c["new"]] for c in r["changes"]], [x["field"] for x in r["reasons"]]] for r in d["items"] if r["outcome"] != "unchanged"]') "
    done
    expect "pkg $when the API answers the rows of each by the new name" "$made" \
        '200 [["update", [["carrier_circuit_id", "UWT/0002/001/UWTL"]], []]] 200 [["update", [["carrier_circuit_id", "UWX-0002"]], []]] 200 [["update", [["carrier_circuit_id", "UWX-0004"]], []]] 200 [["rejected", [], ["carrier_circuit_id"]]] '
}

# What is asked of what was carried over, last: the files saved from the previous release
# are refused whole for their old column, and change nothing once it is renamed; an old
# name is refused and the new one finds; an ID is still one circuit's with its carrier;
# the two imports that waited and tell each record by its HID are applied as they were
# previewed, and the one that does not is left out as stale; the link takes a second
# segment of one carrier; a system that the migration made general takes no registration
# until a person makes it registered, nor by an import of items that waited; and the
# monitor from before reads its bundle by the short name that the migration gave it.
after_0021() {
    local made entity old link internet exchange rv
    [ -n "$noted_0021" ] || return 0

    made=""
    for entity in circuits circuit_carriers; do
        old=$([ "$entity" = circuits ] && echo carrier_circuit_number || echo circuit_number)
        send "/imports/preview?entity=$entity&file_name=$entity.csv" "$work/$entity-0021.csv"
        made="$made$status $(json '[[e["field"], "'"$old"'" in e["message"]] for e in d["errors"]]') "
        sed "1s/\(^\|,\)$old\(,\|\$\)/\1carrier_circuit_id\2/" "$work/$entity-0021.csv" >"$work/$entity-0021-renamed.csv"
        send "/imports/preview?entity=$entity&file_name=$entity.csv" "$work/$entity-0021-renamed.csv"
        made="$made$status $(job_counts)$(rows_changed) "
    done
    expect "S73 after the upgrade, the file of the circuits saved from $previous_version is refused whole, naming carrier_circuit_number, and so is the one of their carriers, naming circuit_number; with that column renamed carrier_circuit_id and nothing else changed, each is read and every row finds its record unchanged" \
        "$made" \
        '422 [["column", true]] 201 ["previewed", 3, 0, 0, 3, 0] 422 [["column", true]] 201 ["previewed", 1, 0, 0, 1, 0] '

    api GET '/circuits?include_drafts=true&include_archived=true&limit=1000'
    link=$(json '[c["hid"] for c in d["items"] if c["name"] == "Upgrade Witness Link"][0]')
    internet=$(json '[c["hid"] for c in d["items"] if c["name"] == "Upgrade Witness Internet"][0]')
    api GET "/circuits/$internet"
    rv=$(json_field row_version)
    api PATCH "/circuits/$internet" "{\"row_version\": $rv, \"carrier_circuit_number\": \"UWT/0009/000/UWTL\"}"
    made="$status"
    for old in 'carrier_circuit_number:empty:false' 'carriers.circuit_number:eq:UWX-0001'; do
        authorized GET "$prefix/api/v1/circuits" --get --data-urlencode "filter=$old"
        made="$made $status"
    done
    for old in 'carrier_circuit_id:empty:false' 'carriers.carrier_circuit_id:eq:uwx-0001'; do
        authorized GET "$prefix/api/v1/circuits" --get --data-urlencode "filter=$old" --data-urlencode 'sort=carrier_circuit_id'
        made="$made $status $(json '[c["name"] for c in d["items"]]')"
    done
    api PATCH "/circuits/$internet" "{\"row_version\": $rv, \"carrier_circuit_id\": \"uwt/0001/000/uwtl\"}"
    made="$made $status $(json '[e["field"] for e in d["errors"]]')"
    api GET "/circuits/$internet"
    expect "pkg after the upgrade, an ID by an old name is refused, a 422, in a request and in a filter; by the new one the circuits from before are filtered and sorted, the link by the ID of its second carrier too; and the ID that the carrier gave the link, in lower case, is refused to the internet circuit, which is as it was" \
        "$made $([ "$(json_field row_version)" = "$rv" ] && echo same)" \
        '422 422 422 200 ["Upgrade Witness Link", "Upgrade Witness Internet"] 200 ["Upgrade Witness Link"] 409 ["carrier_circuit_id"] same'

    # The one with no HID first, while the second carrier is at the version previewed.
    apply_job "/imports/${jobs_0021[unnamed]}/apply"
    made="$status $(json '[d["status"], d["row_count"], d["applied"], d["stale"]]')"
    api GET "/circuits/$link"
    expect "pkg after the upgrade, the import that waited to give the second carrier of the link another ID, with no HID on its row, leaves that row out as stale, since a carrier may have several segments now and the row would make another; the link is as it was" \
        "$made $(json '[[c["vendor"], c["carrier_circuit_id"]] for c in d["carriers"]]')" \
        '202 ["applied", 1, 0, 1] [["Upgrade Witness Exchange", "UWX-0001"]]'
    apply_job "/imports/${jobs_0021[circuits]}/apply"
    made="$status $(job_counts)"
    apply_job "/imports/${jobs_0021[carriers]}/apply"
    made="$made $status $(job_counts)"
    api GET "/circuits/$internet"
    made="$made $(json '[d["carrier_circuit_id"], d["row_version"] - '"$rv"']')"
    api GET "/circuits/$link"
    expect "pkg after the upgrade, the two imports that waited and tell each record by its HID, previewed by $previous_version with the old names, are applied by $version: the internet circuit has its other ID, at its next row_version, and the second carrier of the link its own" \
        "$made $(json '[[c["vendor"], c["carrier_circuit_id"]] for c in d["carriers"]]')" \
        '202 ["applied", 2, 0, 1, 1, 0] 202 ["applied", 1, 0, 1, 0, 0] ["UWT/0002/001/UWTL", 1] [["Upgrade Witness Exchange", "UWX-0002"]]'

    # The local exchange of the link has the last mile at its A side too (P-347).
    api GET "/circuits/$link"
    exchange=$(json 'd["carriers"][0]["vendor_hid"]')
    api POST "/circuits/$link/carriers" "{\"vendor_hid\": \"$exchange\", \"role\": \"last_mile\", \"side\": \"a\", \"carrier_circuit_id\": \"UWX-0003\"}"
    made=$status
    api GET "/circuits/$link"
    expect "S71 after the upgrade, the second carrier of the link from before is given a second segment there, the last mile at the A side under an ID of its own, beside the one it had, which has no side" \
        "$made $(json '[[c["vendor"], c["role"], c["side"], c["carrier_circuit_id"]] for c in d["carriers"]]')" \
        '201 [["Upgrade Witness Exchange", "local_exchange", null, "UWX-0002"], ["Upgrade Witness Exchange", "last_mile", "a", "UWX-0003"]]'

    api POST /registrations "{\"system_hid\": \"${systems_0021[cloud]}\", \"item_hid\": \"$witness_full\"}"
    made="$status $(json '[e["field"] for e in d["errors"]]')"
    api GET "/external-systems/${systems_0021[cloud]}"
    api PATCH "/external-systems/${systems_0021[cloud]}" "{\"row_version\": $(json_field row_version), \"integration\": \"registered\"}"
    made="$made $status $(json_field integration)"
    api POST /registrations "{\"system_hid\": \"${systems_0021[cloud]}\", \"item_hid\": \"$witness_full\"}"
    expect "S73 after the upgrade, the cloud service that had no registration takes none while it is general, a 422 at system_hid; made registered by a person, it takes the item from before" \
        "$made $status" '422 ["system_hid"] 200 registered 201'

    # The two imports of items that waited: one applied at once, and one once a person
    # has made the monitor they were read from registered.
    apply_job "/imports/${jobs_0021[reported]}/apply"
    made="$status $(json '[d["status"], d["applied"], d["stale"]]')"
    api GET "/imports/${jobs_0021[reported]}/rows"
    made="$made $(json '[[r["applied_outcome"], "integration to registered" in r["applied_reasons"][0]["message"]] for r in d["items"]]')"
    api GET "/items/$witness_full"
    made="$made $(json '[d["observed_status"], [r["external_id"] for r in d["registrations"] if r["system"]["name"] == "Upgrade Witness Poller"]]')"
    api POST "/imports/${jobs_0021[reported]}/apply"
    expect "S73 after the upgrade, an import of items that waited, read from a system with no registration, which the upgrade made general, is applied with its row rejected, saying to set the integration to registered: nothing of the item is changed, and the import, which is done, is not applied again, a 409" \
        "$made $status" '202 ["applied", 0, 0] [["rejected", true]] [null, []] 409'
    made="$(said_of "${systems_0021[poller]}" external-systems '"integration": "registered"')"
    apply_job "/imports/${jobs_0021[again]}/apply"
    made="$made $status $(json '[d["status"], d["applied"], d["stale"]]')"
    api GET "/items/$witness_full"
    expect "S73 after the upgrade, with that system made registered first, the other import, previewed by $previous_version, is applied as it was previewed: the item is registered under the ID the monitor knows it by, with what the monitor saw of it" \
        "$made $(json '[d["observed_status"], [[r["external_id"], r["status"]] for r in d["registrations"] if r["system"]["name"] == "Upgrade Witness Poller"]]')" \
        '200 202 ["applied", 1, 0] ["online", [["poll-0002", "registered"]]]'

    api GET '/exports/netops?audience=upgrade-witness-watch'
    expect "S72 after the upgrade, the bundle for the monitor from before, asked for by the short name the migration gave it, holds the stack and the item registered with it before the upgrade, and no other device, each with the status and the ID it had" \
        "$status $(json '[d["audience"], sorted([x["name"], x["form"], [[r["status"], r["id"]] for r in x["registrations"]]] for x in d["devices"])]')" \
        '200 ["upgrade-witness-watch", [["Upgrade witness with every value", "single", [["pending", null]]], ["upgrade-stack", "stack", [["registered", "node-0001"]]]]]'
}
