# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the previous release, with real state in it -------------------------------------------

# What the upgrade pass makes with the previous release and looks for afterwards.
old_admin_code=""
old_session=""
engineer_code=""
robot_hid=""
service_secret=""
revision_before=""
witness_entry=""
witness_second=""
witness_owner=""
witness_item=""
witness_full=""
witness_items=()
witness_groups=()
witness_stack=""
witness_cluster=""
witness_domain=""
witness_endpoint=""
witness_lone=""
witness_moment=""
witness_own=""
witness_untested=""
witness_day=""
witness_tables=""
witness_switch=""
witness_third=""
witness_retired=""
witness_site=""
witness_room=""
witness_contracts=""
witness_renewed=""
witness_circuited=""
witness_referenced=""
witness_tooled=""
# The files that witness_references uploads, as "HID:the file on this host", whose
# content must come back byte for byte.
witness_files=()
# What came after the groups, which witness_places, witness_money, witness_renewals,
# witness_circuits, witness_references and witness_tools make where the previous release has it. Each list is kept and
# compared record for record, as "NAME PATH", and each answer that is worked out of the
# records, a tree or a report, by what one expression makes of it, as
# "NAME|PATH|EXPRESSION|what it is, in words".
# The records are noted in the order in which the upgrade pass takes them out again,
# as "what/HID".
witness_lists=()
witness_answers=()
witness_undo=()
declare -A answers_before=()
members_made=0
addresses_made=0
replacements_made=0
declare -A columns_before=() keys_before=() rows_before=() rest_of=() rest_before=()
tables_then=0
schema_then=""
events_then=""
events_hids_then=""
counted_before=""
cluster_before=""
lone_before=""
duplicates_before=""
# What the inventory expects of the previous release where a release once did otherwise.
# The file of the migration or of the release that changed it says how it was before.
#   the support weight given to the first model, and what the new version makes of it
witness_weight=1.25
witness_weight_after=1.25
#   the moment kept for 09:00 on 3 November 2026 written with no zone, and its words
zoneless_moment=2026-11-03T14:00:00Z
zoneless_said="09:00 in the application's time zone, New York here, which is 14:00 in UTC"
users_before=0
users_made=0
groups_made=0
grants_made=0
events_before=0
conffiles_before=""

# witness_body ENTRY OWNER: the body of POST /items for an item with a value in every
# field that a caller may set. All of it is invented.
witness_body() {
    python3 -c '
import json, sys

print(json.dumps({
    "catalog_entry_hid": sys.argv[1],
    "owner_hid": sys.argv[2],
    "serial_number": "UWN0000X002",
    "asset_tag": "UW-AT-0002",
    "name": "Upgrade witness with every value",
    "hostname": "upgrade-sw-02",
    "fqdn": "upgrade-sw-02.example.net",
    "mac_address": "00:00:5E:00:53:A2",
    "description": "Made with the release before",
    "comments": "Every field of this item has a value",
    "quantity": 2,
    "lifecycle_state": "Delivered",
    "procured_on": "2026-01-12",
    "delivered_on": "2026-02-02",
    "in_service_on": "2026-03-02",
    "warranty_start": "2026-02-02",
    "warranty_end": "2029-02-01",
    "est_value": "21500.00",
    "support_weight": "1.75",
    "annual_support_cost": "1600.00",
    "end_of_sale": "2030-01-31",
    "end_of_sw_support": "2032-01-31",
    "end_of_hw_support": "2034-01-31",
    "ldos": "2035-01-31",
    "tags": ["upgrade-witness", "upgrade-spare"],
}))' "$1" "$2"
}

# witness_inventory: with the previous release, through its API, make what an upgrade
# to the new one could harm. A migration that adds a column to the items table may
# rebuild that table on SQLite, so the items made here have every kind of value between
# them: serial numbers, asset tags, a MAC address, tags, overrides of what
# the catalog gives, a state reached by moves, a draft and a retired one. A previous
# release from before there was an inventory is given none, and $witness_entry stays
# empty.
witness_inventory() {
    local vendor move made rma row_version=1

    api GET /vendors
    [ "$status" = 200 ] || return 0
    api POST /vendors '{"name": "Upgrade Witness Networks"}'
    expect "pkg $previous_version holds a vendor" "$status" 201
    vendor=$(json_field hid)
    api POST /catalog-entries "{\"vendor_hid\": \"$vendor\", \"pid\": \"UW-48P\", \"est_value\": \"18000.00\", \"support_weight\": \"$witness_weight\"}"
    expect "pkg $previous_version holds a catalog entry with a value and a support weight of $witness_weight" "$status" 201
    witness_entry=$(json_field hid)
    api POST /items "{\"catalog_entry_hid\": \"$witness_entry\", \"serial_number\": \"UWN0000X001\", \"support_weight\": \"1.5\"}"
    expect "pkg and an item of it with a support weight of its own" "$status" 201
    witness_item=$(json_field hid)
    witness_items=("$witness_item")

    api POST /catalog-entries "{\"vendor_hid\": \"$vendor\", \"pid\": \"UW-24S\", \"support_weight\": \"0.5\", \"annual_support_cost\": \"900.00\"}"
    made=$status
    witness_second=$(json_field hid)
    api POST /owners '{"label": "Upgrade Witness Team", "organization": "Infrastructure Operations"}'
    made="$made $status"
    witness_owner=$(json_field hid)
    api POST /tags '{"label": "upgrade-witness", "colour": "#1f6feb"}'
    made="$made $status"
    api POST /tags '{"label": "upgrade-spare"}'
    expect "pkg a second model, an owner and two tags" "$made $status" "201 201 201 201"
    # Choices of the site's own. One is a reason for a move, and an item below is moved
    # for it. The other two are reasons for a replacement, a list that the first
    # releases offered and used for nothing, and that the later ones load with their
    # defaults. rma is one of those defaults: where the previous release has it, the
    # site gives it a label of its own, and where it has not, the site enters it.
    api POST /choices '{"list": "state_reason", "value": "site-audit", "label": "Found at the site audit"}'
    made=$status
    api POST /choices '{"list": "replacement_reason", "value": "site-swap", "label": "Swapped at the site"}'
    made="$made $status"
    api GET '/choices?list=replacement_reason'
    rma=$(json '([c["hid"] + " " + str(c["row_version"]) for c in d if c["value"] == "rma"] or [""])[0]')
    if [ -n "$rma" ]; then
        api PATCH "/choices/${rma% *}" "{\"row_version\": ${rma#* }, \"label\": \"Returned to the maker\"}"
        expect "pkg three choices of the site's own: a reason for a move, a reason for a replacement, and a label of the site's for rma, a reason that $previous_version offers already" \
            "$made $status $(json_field label)" "201 201 200 Returned to the maker"
    else
        api POST /choices '{"list": "replacement_reason", "value": "rma", "label": "Returned to the maker"}'
        expect "pkg three choices of the site's own: a reason for a move, and two reasons for a replacement, rma among them" \
            "$made $status" "201 201 201"
    fi

    api POST /items "$(witness_body "$witness_entry" "$witness_owner")"
    expect "pkg an item with a value in every field: serial number, asset tag, MAC address, names, dates, a quantity, an owner, two tags and every override" \
        "$status" 201
    witness_full=$(json_field hid)
    witness_items+=("$witness_full")
    for move in Assigned:received Test:staged Prod:site-audit; do
        api POST "/items/$witness_full/transition" "{\"to\": \"${move%:*}\", \"reason\": \"${move#*:}\", \"row_version\": $row_version}"
        row_version=$(json_field row_version)
    done
    api PATCH "/items/$witness_full" "{\"row_version\": $row_version, \"disposition\": \"Spare\", \"expected_online\": false}"
    expect "pkg it is moved from Delivered to Prod in three moves, the last for the site's own reason, and then set aside as a spare that is offline" \
        "$status $(json '[d["lifecycle_state"], d["state_reason"], d["disposition"], d["expected_online"], d["row_version"]]')" \
        '200 ["Prod", "site-audit", "Spare", false, 5]'
    api POST /items "{\"catalog_entry_hid\": \"$witness_second\", \"serial_number\": \"UWN0000X002\", \"mac_address\": \"00-00-5e-00-53-a2\", \"lifecycle_state\": \"Purchased\"}"
    expect "pkg the same serial number under the other model, with the same MAC address, is another item" "$status" 201
    witness_items+=("$(json_field hid)")
    api POST /items '{"asset_tag": "UW-AT-0003", "name": "Upgrade witness draft", "record_status": "draft", "tags": ["upgrade-spare"]}'
    expect "pkg a draft with an asset tag, a name and a tag, and nothing else" "$status $(json_field record_status)" "201 draft"
    witness_items+=("$(json_field hid)")
    api POST /items '{"name": "upgrade-console-01"}'
    expect "pkg an item that has a name and nothing else: no model and no state" "$status $(json_field lifecycle_state)" "201 null"
    witness_items+=("$(json_field hid)")
    api POST /items "{\"catalog_entry_hid\": \"$witness_entry\", \"serial_number\": \"UWN0000X005\", \"asset_tag\": \"UW-AT-0005\", \"lifecycle_state\": \"Prod\", \"est_value\": \"100.00\"}"
    witness_retired=$(json_field hid)
    witness_items+=("$witness_retired")
    api POST "/items/$witness_retired/retire" '{"row_version": 1}'
    expect "pkg and an item that is retired" "$status $(json_field record_status)" "200 retired"

    witness_structure
}

# witness_made SERIAL MODEL [MORE]: make an item with that serial number, of the model
# with that HID, for witness_structure, with more fields of the body when given. Its
# HID is left in $made_hid and added to the items that are carried over. An item that
# was not made is counted, for one check of them all.
made_hid=""
not_made=0
witness_made() {
    api POST /items "{\"catalog_entry_hid\": \"$2\", \"serial_number\": \"$1\"${3:+, $3}}"
    if [ "$status" = 201 ]; then
        made_hid=$(json_field hid)
        witness_items+=("$made_hid")
    else
        made_hid=""
        not_made=$((not_made + 1))
    fi
}

# witness_said ITEM JSON: say something more of an item that witness_made made: its
# condition, or what is observed of it. JSON is the fields, without the row_version.
# Prints the status and what the item then says of itself.
witness_said() {
    api GET "/items/$1"
    api PATCH "/items/$1" "{\"row_version\": $(json_field row_version), $2}"
    echo "$status $(json '[d["condition"], d["observed_status"], d["observed_at"], d["health"]["value"]]')"
}

# witness_structure: the records that came after the first inventory, made through the
# API of the previous release for an upgrade to carry: minor items two deep; a stack
# with the master that is intended and another that is seen, the number of members it
# is to have and what is observed of it; a cluster that says how it is managed; a
# controller domain with a cluster within it; a stack that is one switch alone; a group
# that is a draft; a replacement; memberships that were ended, one of them by a move
# out of the team's hands; conditions, one of the site's own; observations, with a
# moment that names a zone and one that names none; networks, and addresses of items
# and of groups, with a primary management address of each family on one item.
#
# Each kind is made where the previous release can hold it. One from before there were
# groups is given none of this, and $witness_groups stays empty. What came with
# revision 0006 is made where previous_at says that the previous release is there: the
# condition of an item and what is observed of it, how a cluster is managed and how
# many members a group is to have, the master that is seen, a stack of one switch, a
# membership that ends when its item leaves the team's hands, and a primary address of
# each family. Every name is invented, and the addresses are from the ranges reserved
# for documentation.
# shellcheck disable=SC2034  # Some of what it notes is for the files of package-test.d.
witness_structure() {
    local s1 s2 s3 s4 s9 module f1 f2 w1 w2 w3 a1 a2 d1 domain wlc member mgmt dmz made day row_version good
    local more wanted addresses
    local items_then=${#witness_items[@]}

    api GET '/device-groups?limit=1'
    [ "$status" = 200 ] || return 0

    # Minor items beneath a switch: a power supply, and an optic in a module, two deep.
    witness_made UWN0000S001 "$witness_entry" '"lifecycle_state": "Prod", "annual_support_cost": "1200.00"'
    s1=$made_hid
    witness_switch=$s1
    witness_made UWN0000P001 "$witness_second" "\"parent_item_hid\": \"$s1\", \"position\": \"PS-A\", \"asset_tag\": \"UW-AT-0101\", \"est_value\": \"450.00\""
    made=$status
    witness_made UWN0000M001 "$witness_second" "\"parent_item_hid\": \"$s1\", \"position\": \"NM-1\""
    module=$made_hid
    made="$made $status"
    witness_made UWN0000T001 "$witness_second" "\"parent_item_hid\": \"$module\", \"position\": \"1\", \"owner_hid\": \"$witness_owner\""
    expect "pkg $previous_version holds minor items: a power supply and a module in a switch, and an optic in the module, two deep, with an owner of its own" \
        "$made $status $(json '[d["is_major"], d["depth"], d["position"]]')" '201 201 201 [false, 2, "1"]'

    # A stack of four with a master, which is to have four members and is observed
    # online, where the previous release can say so. A fourth switch joins and leaves
    # again, and the second is replaced, so the stack has had five members and has
    # three. Then its third switch is seen to be master, at a moment that is written
    # with no zone, where that can be said too.
    witness_made UWN0000S002 "$witness_entry" '"lifecycle_state": "Prod"'
    s2=$made_hid
    witness_made UWN0000S003 "$witness_entry" '"lifecycle_state": "Prod"'
    s3=$made_hid
    witness_third=$s3
    witness_made UWN0000S004 "$witness_entry" '"lifecycle_state": "Prod"'
    s4=$made_hid
    more=""
    if previous_at 0006; then
        more='"expected_members": 4, "observed_status": "online", "observed_at": "2026-11-02T15:00:00Z", '
    fi
    api POST /device-groups "{\"type\": \"stack\", \"name\": \"upgrade-stack\", \"hostname\": \"upgrade-stack\", \"fqdn\": \"upgrade-stack.example.net\", \"owner_hid\": \"$witness_owner\", \"tags\": [\"upgrade-witness\"], $more\"members\": [{\"item_hid\": \"$s1\", \"role\": \"master\", \"position\": 1}, {\"item_hid\": \"$s2\", \"role\": \"member\", \"position\": 2}, {\"item_hid\": \"$s3\", \"role\": \"member\", \"position\": 3}, {\"item_hid\": \"$s4\", \"role\": \"member\", \"position\": 4, \"joined_on\": \"2026-03-02\"}]}"
    expect "pkg a stack of four switches with a master, a host name, an owner and a tag, which shows the master's serial number" \
        "$status $(json '[d["type"], d["member_count"], d["serial_number"]]')" '201 ["stack", 4, "UWN0000S001"]'
    if previous_at 0006; then
        expect "pkg and which is to have four members and is observed online" \
            "$(json '[d["expected_members"], d["observed_status"], d["observed_at"]]')" '[4, "online", "2026-11-02T15:00:00Z"]'
    fi
    witness_stack=$(json_field hid)
    witness_groups=("$witness_stack")
    members_made=4
    api GET "/device-groups/$witness_stack/members"
    member=$(json '[m["hid"] for m in d["items"] if m["position"] == 4][0]')
    api PATCH "/device-groups/$witness_stack/members/$member" '{"row_version": 1, "left_on": "2026-09-30"}'
    expect "pkg the fourth leaves again: its membership is ended, with the day it left" \
        "$status $(json '[d["joined_on"], d["left_on"]]')" '200 ["2026-03-02", "2026-09-30"]'
    api GET "/items/$s2"
    api POST "/items/$s2/replace" "{\"row_version\": $(json_field row_version), \"reason\": \"rma\", \"reference\": \"RMA-0000-041\", \"new_item\": {\"catalog_entry_hid\": \"$witness_entry\", \"serial_number\": \"UWN0000S009\", \"lifecycle_state\": \"Prod\"}}"
    expect "pkg the second is replaced, for the reason the site calls rma, by a switch that the request creates" \
        "$status $(json '[d["reason"], d["reference"], d["new_item"]["serial_number"]]')" '201 ["rma", "RMA-0000-041", "UWN0000S009"]'
    s9=$(json 'd["new_item"]["hid"]')
    day=$(json_field replaced_on)
    witness_day=$day
    witness_items+=("$s9")
    members_made=$((members_made + 1))
    replacements_made=1
    api GET "/device-groups/$witness_stack/members?include_past=true"
    expect "pkg the stack has three members now and has had five: two memberships are ended, each with its day" \
        "$status $(json '[sum(1 for m in d["items"] if not m["left_on"]), sorted(m["left_on"] for m in d["items"] if m["left_on"])]')" \
        "200 [3, $(python3 -c 'import json, sys; print(json.dumps(sorted(["2026-09-30", sys.argv[1]])))' "$day")]"
    if previous_at 0006; then
        api GET "/device-groups/$witness_stack"
        api PATCH "/device-groups/$witness_stack" "{\"row_version\": $(json_field row_version), \"observed_master_hid\": \"$s3\", \"master_observed_at\": \"2026-11-03T09:00:00\"}"
        expect "pkg its third switch is seen to be master, which is not the one intended: the stack shows that switch's serial number, and is short of a member" \
            "$status $(json '[d["serial_number"], d["serial_source"], d["master"]["serial_number"], d["master_as_intended"], d["health"]["value"]]')" \
            '200 ["UWN0000S003", "observed", "UWN0000S001", false, "degraded"]'
        # The moment was written with no zone, and is read in the application's time
        # zone, America/New_York here. A release that read it otherwise has that in
        # its file, which sets $zoneless_moment.
        expect "pkg the moment it was seen at, written as 09:00 with no zone, is kept by $previous_version as $zoneless_said" \
            "$(json_field master_observed_at)" "$zoneless_moment"
    fi

    # A cluster of two. Where the previous release can say how a cluster is managed,
    # each member is managed at its own address, which makes two managed nodes. Where
    # it cannot, a cluster is one managed node.
    witness_made UWN0000F001 "$witness_second" '"lifecycle_state": "Prod"'
    f1=$made_hid
    witness_made UWN0000F002 "$witness_second" '"lifecycle_state": "Prod"'
    f2=$made_hid
    more=""
    if previous_at 0006; then more='"managed_as": "members", '; fi
    api POST /device-groups "{\"type\": \"cluster\", \"name\": \"upgrade-cluster\", \"hostname\": \"upgrade-fw\", $more\"members\": [{\"item_hid\": \"$f1\", \"role\": \"active\"}, {\"item_hid\": \"$f2\", \"role\": \"standby\"}]}"
    expect "pkg a cluster of two, one active and one standby" \
        "$status $(json '[d["type"], d["member_count"]]')" '201 ["cluster", 2]'
    if previous_at 0006; then
        expect "pkg which is managed by its members" "$(json_field managed_as)" members
    fi
    witness_cluster=$(json_field hid)
    witness_groups+=("$witness_cluster")
    members_made=$((members_made + 2))

    # A controller domain: a controller by itself, a pair of controllers as a cluster
    # within it, and two endpoints. An endpoint lists its controllers, the one that is
    # in no cluster first. One endpoint then leaves the team's hands, which ends its
    # membership on that day.
    api POST /device-groups '{"type": "controller_domain", "name": "upgrade-wireless"}'
    made=$status
    wanted=201
    domain=$(json_field hid)
    witness_domain=$domain
    witness_groups+=("$domain")
    witness_made UWN0000W001 "$witness_second" '"lifecycle_state": "Prod"'
    w1=$made_hid
    witness_made UWN0000W002 "$witness_second" '"lifecycle_state": "Prod"'
    w2=$made_hid
    witness_made UWN0000W003 "$witness_second" '"lifecycle_state": "Prod"'
    w3=$made_hid
    witness_made UWN0000A001 "$witness_second" '"lifecycle_state": "Prod"'
    a1=$made_hid
    witness_made UWN0000A002 "$witness_second" '"lifecycle_state": "Prod"'
    a2=$made_hid
    more=""
    if previous_at 0006; then more='"expected_members": 2, '; fi
    api POST /device-groups "{\"type\": \"cluster\", \"name\": \"upgrade-wlc\", \"parent_group_hid\": \"$domain\", $more\"members\": [{\"item_hid\": \"$w2\", \"role\": \"active\"}, {\"item_hid\": \"$w3\", \"role\": \"standby\"}]}"
    made="$made $status"
    wanted="$wanted 201"
    if previous_at 0006; then
        made="$made $(json_field managed_as)"
        wanted="$wanted one"
    fi
    wlc=$(json_field hid)
    witness_groups+=("$wlc")
    api POST "/device-groups/$domain/members" "{\"members\": [{\"item_hid\": \"$w1\", \"role\": \"controller\"}, {\"item_hid\": \"$a1\", \"role\": \"endpoint\"}, {\"item_hid\": \"$a2\", \"role\": \"endpoint\"}]}"
    made="$made $status"
    members_made=$((members_made + 5))
    api GET "/items/$a1"
    expect "pkg a controller domain with a controller by itself, a cluster of two controllers within it, which is managed as one where that is said of a cluster, and two endpoints: an endpoint names its three controllers" \
        "$made $(json '[c["serial_number"] for c in d["controllers"]]')" \
        "$wanted 201 [\"UWN0000W001\", \"UWN0000W002\", \"UWN0000W003\"]"
    # A release before revision 0006 let the membership of such an item stand, and
    # migration 0006 ends it: the file of that migration makes the move there.
    witness_endpoint=$a2
    if previous_at 0006; then
        row_version=1
        for made in Pending-Removal:decommissioned Released:disposed; do
            api POST "/items/$a2/transition" "{\"to\": \"${made%:*}\", \"reason\": \"${made#*:}\", \"row_version\": $row_version}"
            row_version=$(json_field row_version)
        done
        made="$status $(json '[d["lifecycle_state"], d["groups"]]')"
        api GET "/device-groups/$domain/members?include_past=true"
        expect "pkg one endpoint is moved to Released, which ends its membership of the domain on that day" \
            "$made $(json '[[m["joined_on"] <= m["left_on"]] for m in d["items"] if m["item_hid"] == "'"$a2"'"]') $(json 'sum(1 for m in d["items"] if not m["left_on"])')" \
            '200 ["Released", []] [[true]] 2'
    fi

    # A stack that is one switch alone, with no master, where the previous release
    # takes one, and a group that is a draft.
    if previous_at 0006; then
        witness_made UWN0000D001 "$witness_entry" '"lifecycle_state": "Prod"'
        d1=$made_hid
        api POST /device-groups "{\"type\": \"stack\", \"name\": \"upgrade-lone\", \"members\": [{\"item_hid\": \"$d1\", \"position\": 1}]}"
        expect "pkg a stack that is one switch alone, with no master and so no serial number, which says that it is degraded for it" \
            "$status $(json '[d["member_count"], d["serial_number"], d["health"]]')" \
            '201 [1, null, {"reasons": ["it is one switch alone"], "value": "degraded"}]'
        witness_lone=$(json_field hid)
        witness_groups+=("$witness_lone")
        members_made=$((members_made + 1))
    fi
    api POST /device-groups '{"type": "custom", "name": "upgrade-lab", "record_status": "draft", "tags": ["upgrade-spare"]}'
    expect "pkg and a group of the site's own kind that is a draft, with a tag and no member" \
        "$status $(json '[d["type"], d["record_status"], d["member_count"]]')" '201 ["custom", "draft", 0]'
    witness_groups+=("$(json_field hid)")
    expect "pkg every one of the $((${#witness_items[@]} - items_then)) items of these groups was made" "$not_made" 0

    if previous_at 0006; then
        # Conditions: the list has its six, and the site adds one of its own and gives
        # one of the six a label of its own.
        api POST /choices '{"list": "item_condition", "value": "in-repair", "label": "Away for repair"}'
        made=$status
        api GET '/choices?list=item_condition'
        good=$(json '([c["hid"] + " " + str(c["row_version"]) for c in d if c["value"] == "good"] or ["none 0"])[0]')
        api PATCH "/choices/${good% *}" "{\"row_version\": ${good#* }, \"label\": \"Works as it should\"}"
        expect "pkg a condition of the site's own in the item_condition list, in-repair, and a label of the site's for good" \
            "$made $status $(json_field label)" "201 200 Works as it should"

        # What is said of items: a condition, and what is observed, with the health
        # that follows. One moment names its zone and one names none.
        expect "pkg a switch whose condition is good and which is observed online, at a moment that names its zone: its health is good" \
            "$(witness_said "$s1" '"condition": "good", "observed_status": "online", "observed_at": "2026-11-02T15:00:00Z"')" \
            '200 ["good", "online", "2026-11-02T15:00:00Z", "good"]'
        expect "pkg a switch whose condition is degraded, and a member of the cluster that is observed unreachable, which is failed" \
            "$(witness_said "$s3" '"condition": "degraded"') $(witness_said "$f2" '"observed_status": "unreachable"' | sed -E 's/"20[0-9T:.-]+Z"/"NOW"/')" \
            '200 ["degraded", null, null, "degraded"] 200 [null, "unreachable", "NOW", "failed"]'
        witness_moment=$f1
        expect "pkg the other member is observed present at 09:00, written with no zone: $previous_version keeps that as $zoneless_said" \
            "$(witness_said "$f1" '"observed_status": "present", "observed_at": "2026-11-03T09:00:00"')" \
            "200 [null, \"present\", \"$zoneless_moment\", \"good\"]"
        witness_own=$w1
        witness_untested=$a1
        expect "pkg a controller with the condition of the site's own, and an endpoint that is untested: the health of each is not known" \
            "$(witness_said "$w1" '"condition": "in-repair"') $(witness_said "$a1" '"condition": "untested"')" \
            '200 ["in-repair", null, null, "unknown"] 200 ["untested", null, null, "unknown"]'
    fi

    # Networks and addresses: of items and of groups, both families, one address under
    # two networks, one twice under the same, and on the first switch a primary
    # management address of each family, where the previous release holds one of each:
    # before revision 0006 a record had one primary address in all.
    api POST /networks '{"label": "upgrade-mgmt"}'
    made=$status
    mgmt=$(json_field hid)
    api POST /networks '{"label": "upgrade-dmz", "kind": "vrf"}'
    made="$made $status"
    wanted="201 201"
    dmz=$(json_field hid)
    addresses=(
        "\"item_hid\": \"$s1\", \"address\": \"192.0.2.101\", \"network_hid\": \"$mgmt\", \"is_primary\": true"
        "\"item_hid\": \"$s1\", \"address\": \"2001:0DB8:0000:0001:0000:0000:0000:0101\", \"role\": \"loopback\""
        "\"item_hid\": \"$s3\", \"address\": \"192.0.2.101\", \"network_hid\": \"$mgmt\", \"role\": \"secondary\""
        "\"item_hid\": \"$f1\", \"address\": \"192.0.2.101\", \"network_hid\": \"$dmz\""
        "\"group_hid\": \"$witness_stack\", \"address\": \"192.0.2.100\", \"network_hid\": \"$mgmt\", \"is_primary\": true"
        "\"group_hid\": \"$witness_cluster\", \"address\": \"203.0.113.50\", \"network_hid\": \"$dmz\", \"role\": \"virtual\""
        "\"group_hid\": \"$witness_cluster\", \"address\": \"2001:db8:0:1::50\", \"is_primary\": true"
    )
    if previous_at 0006; then
        addresses+=("\"item_hid\": \"$s1\", \"address\": \"2001:0DB8:0000:0001:0000:0000:0000:0111\", \"network_hid\": \"$mgmt\", \"is_primary\": true")
    fi
    for member in "${addresses[@]}"; do
        api POST /addresses "{$member}"
        made="$made $status"
        wanted="$wanted 201"
    done
    addresses_made=${#addresses[@]}
    expect "pkg two networks and $addresses_made addresses: of items and of groups, of both families, one address under two networks and twice under one of them" \
        "$made" "$wanted"
    if previous_at 0006; then
        api GET "/items/$s1"
        expect "pkg the first switch has a primary management address of each family, and a loopback address that is not primary" \
            "$status $(json 'sorted([a["family"], a["address"], a["role"], a["is_primary"]] for a in d["addresses"])')" \
            '200 [[4, "192.0.2.101", "management", true], [6, "2001:db8:0:1::101", "loopback", false], [6, "2001:db8:0:1::111", "management", true]]'
    fi
    expect "pkg GET /reports/duplicates of $previous_version lists the pair that is under one network" \
        "$(duplicates 192.0.2.101)" '[["upgrade-mgmt", 2, 2]]'

    # What the previous release counts of the cluster, and of the stack of one switch.
    # witness_kept keeps these, and what all the items come to, for the new version to
    # count the same.
    if previous_at 0006; then
        expect "pkg $previous_version counts the cluster as two managed nodes of two components, and the switch that is alone in its stack with its whole support weight of 1.25" \
            "$(counted_now '?filter=group.name:eq:upgrade-cluster') $(counted_now '?filter=group.name:eq:upgrade-lone')" \
            '[2, 2, 2, 1.0, "0.00", "1800.00"] [1, 1, 1, 1.25, "18000.00", "0.00"]'
    else
        expect "pkg $previous_version counts the cluster as one managed node of two components, with the support weight and the cost of two" \
            "$(counted_now '?filter=group.name:eq:upgrade-cluster')" '[2, 2, 1, 1.0, "0.00", "1800.00"]'
    fi

    # What came with revisions 0007 to 0011 and 0021, where the previous release has it.
    if previous_at 0007; then witness_places; fi
    if previous_at 0008; then witness_money; fi
    if previous_at 0009; then witness_renewals; fi
    if previous_at 0010; then witness_circuits; fi
    if previous_at 0011; then witness_references; fi
    if previous_at 0021; then witness_tools; fi
}

# day_from_today DAYS: the day that many days after today, or before it. The days that
# are asked for are well clear of today, so that the application's day and this
# host's agree on which side of today each of them is.
day_from_today() {
    python3 -c 'import sys
from datetime import date, timedelta
print((date.today() + timedelta(days=int(sys.argv[1]))).isoformat())' "$1"
}

# said_of HID LIST JSON: change a record of a list that is already made, as
# witness_said does for an item: JSON is the fields, without the row_version. Prints
# the status.
said_of() {
    api GET "/$2/$1"
    api PATCH "/$2/$1" "{\"row_version\": $(json_field row_version), $3}"
    echo "$status"
}

# witness_places: what came with revision 0007, made through the API of the previous
# release for an upgrade to carry: a region with a region beneath it, a site with a
# street address that deliveries go to, a site that is a draft, a building with a room
# in it and a room of the draft site; two contacts, one of them the technical contact
# of the region and the other the shipping contact of the site, and a building where
# nobody takes shipments; two operators, one with nobody behind it; and the two people
# of the owner from before. Then what was made before is put there: the item with
# every value is in the room and has an operator of its own, the first item is planned
# for the room of the draft site, the first stack is in the building with an operator
# of its own, so that its switches and their minor items are there and have that
# operator from it, and the site has the open operator. A migration that makes the
# items table anew, or a table that refers to a place, has all of that to carry.
#
# witness_structure runs this where previous_at says that the previous release is at
# revision 0007, after it has made its own, so $witness_stack is set. Every name is
# invented.
witness_places() {
    local land north site new building room hall pat sam made wanted busy open hid

    api POST /regions '{"name": "Upgrade Land", "code": "UWL", "ship_address1": "5 Witness Road", "ship_city": "Riverton", "ship_instructions": "Ring the upgrade desk a day ahead"}'
    made=$status
    land=$(json_field hid)
    api POST /regions "{\"name\": \"North\", \"parent_region_hid\": \"$land\"}"
    made="$made $status"
    north=$(json_field hid)
    api POST /sites "{\"name\": \"Upgrade Site\", \"region_hid\": \"$north\", \"code\": \"UWS\", \"address1\": \"1 Witness Square\", \"city\": \"Riverton\", \"state\": \"NY\", \"postal_code\": \"00000\", \"country\": \"US\", \"ship_same_as_address\": true, \"tags\": [\"upgrade-witness\"]}"
    made="$made $status"
    site=$(json_field hid)
    witness_site=$site
    api POST /sites "{\"name\": \"Upgrade New Site\", \"region_hid\": \"$north\", \"record_status\": \"draft\"}"
    made="$made $status"
    new=$(json_field hid)
    api POST /locations "{\"name\": \"Building 7\", \"site_hid\": \"$site\", \"kind\": \"building\"}"
    made="$made $status"
    building=$(json_field hid)
    api POST /locations "{\"name\": \"Room 701\", \"site_hid\": \"$site\", \"parent_location_hid\": \"$building\", \"kind\": \"room\", \"ship_instructions\": \"Hand to the room keeper\"}"
    made="$made $status"
    room=$(json_field hid)
    witness_room=$room
    api POST /locations "{\"name\": \"Hall\", \"site_hid\": \"$new\", \"kind\": \"room\"}"
    hall=$(json_field hid)
    expect "pkg $previous_version holds places: a region with a region beneath it, a site there whose deliveries go to its street address, a site that is a draft, a building with a room in it, and a room of the draft site, each with its path" \
        "$made $status $(json_field path)" \
        "201 201 201 201 201 201 201 Upgrade Land > North > Upgrade New Site > Hall"

    api POST /contacts '{"name": "Upgrade Pat", "email": "upgrade.pat@example.net", "phone": "+1 555 0181", "organization": "Upgrade Witness Team"}'
    made=$status
    pat=$(json_field hid)
    api POST /contacts '{"name": "Upgrade Sam", "email": "upgrade.sam@example.net"}'
    made="$made $status"
    sam=$(json_field hid)
    wanted="201 201"
    for hid in "\"contact_hid\": \"$pat\", \"role\": \"technical\", \"region_hid\": \"$land\"" \
        "\"contact_hid\": \"$sam\", \"role\": \"shipping\", \"site_hid\": \"$site\"" \
        "\"role\": \"shipping\", \"location_hid\": \"$building\", \"stop_inheritance\": true"; do
        api POST /contact-assignments "{$hid}"
        made="$made $status"
        wanted="$wanted 201"
        witness_undo+=("contact-assignments/$(json_field hid)")
    done
    api POST /operators "{\"label\": \"UW7\", \"description\": \"Upgrade witness, with a person\", \"colour\": \"#1f6feb\", \"contact_hid\": \"$pat\"}"
    made="$made $status"
    busy=$(json_field hid)
    api POST /operators '{"label": "UW8"}'
    made="$made $status $(json_field is_open)"
    open=$(json_field hid)
    api POST "/owners/$witness_owner/members" "{\"contact_hid\": \"$pat\"}"
    made="$made $status $(json_field role)"
    witness_undo+=("owners/$witness_owner/members/$(json_field hid)")
    api POST "/owners/$witness_owner/members" "{\"contact_hid\": \"$sam\", \"role\": \"alternate\"}"
    # The alternate is taken out before the primary, which is not removed while
    # another person remains.
    witness_undo=("${witness_undo[@]:0:3}" "owners/$witness_owner/members/$(json_field hid)" "${witness_undo[@]:3}")
    expect "pkg and people: two contacts, the technical contact of the region, the shipping contact of the site and a building where nobody takes shipments, two operators, one with nobody behind it, and the two people of the owner from before, the first of them its primary" \
        "$made $status $(json_field role)" "$wanted 201 201 true 201 primary 201 alternate"
    witness_undo+=("operators/$busy" "operators/$open" "contacts/$pat" "contacts/$sam"
        "locations/$hall" "locations/$room" "locations/$building" "sites/$new" "sites/$site"
        "regions/$north" "regions/$land")

    # What was made before is put there.
    made=$(said_of "$witness_full" items "\"location_hid\": \"$room\", \"operator_hid\": \"$busy\"")
    made="$made $(said_of "$witness_item" items "\"planned_location_hid\": \"$hall\"")"
    made="$made $(said_of "$witness_stack" device-groups "\"location_hid\": \"$building\", \"operator_hid\": \"$open\"")"
    made="$made $(said_of "$site" sites "\"operator_hid\": \"$busy\"")"
    api GET "/items/$witness_switch"
    expect "pkg the item with every value is put in the room, with an operator of its own, the first item is planned for the room of the draft site, the first stack is put in the building, with the open operator, and the site is given the other: the first switch of the stack is where the stack is and has its operator, with nothing of its own" \
        "$made $(json '[d["location_hid"], d["operator_hid"]] + [[d["effective"][k]["label"], d["effective"][k]["source"]] for k in ("location_hid", "operator_hid")]')" \
        '200 200 200 200 [null, null, ["Upgrade Land > North > Upgrade Site > Building 7", "device_group"], ["UW8", "device_group"]]'

    witness_lists+=("regions /regions?include_drafts=true&include_archived=true&limit=1000"
        "sites /sites?include_drafts=true&include_archived=true&limit=1000"
        "locations /locations?include_drafts=true&include_archived=true&limit=1000"
        "contacts /contacts?include_drafts=true&include_archived=true&limit=1000"
        "operators /operators?include_drafts=true&include_archived=true&limit=1000"
        "contact-assignments /contact-assignments?limit=1000")
    witness_answers+=('tree|/geography/tree?include_drafts=true&include_archived=true|(lambda walk: [[walk(walk, r) for r in d["roots"]]] + [[d[k]["items"], d[k]["component_count"]] for k in ("totals", "unplaced", "hidden")])(lambda walk, n: [n["path"], n["items"], n["component_count"], n["planned"], n["planned_groups"]] + [walk(walk, c) for c in n["children"]])|GET /geography/tree counts at each place, the drafts among them, the items and the components it counted, and what is planned for each'
        "room|/locations/$room/effective|[[c[\"role\"], c[\"source\"], c[\"source_path\"], c[\"stopped\"], [p[\"name\"] for p in c[\"contacts\"]]] for c in d[\"contacts\"]] + [[d[k][\"source\"], d[k][\"value\"]] for k in (\"ship_address\", \"ship_instructions\")]|the room has in force what it had: the technical contact of the region, no shipping contact, because the search stops at its building, the street address of its site as its shipping address, and instructions of its own"
        'operators|/reports/summary?by=operator|sorted([r["label"] or "", r["items"], r["component_count"]] for r in d["rows"])|GET /reports/summary?by=operator counts the items of each operator in force, and of nobody, as it counted them')
}

# witness_money: what came with revision 0008, made through the API of the previous
# release for an upgrade to carry: a support agreement with two contracts in it, one
# of which says nothing of its own and one of which overrides what it has from the
# agreement, a contract that stands by itself and was renewed once, so that it has an
# earlier term, one that has expired, and one whose renewal is pending; a next term
# on a contract and on the agreement; coverage under them, one ended by a person, one
# of an item that was retired afterwards, which ended it, and two items under more
# than one contract; purchase requests, one with two lines, on
# one of which two items arrived, a draft and a cancelled one; external systems, one
# of them retired, and registrations of an item and of a group, one pending and one
# removed, one confirmed at a moment written with no zone; capacity lines of both
# sides, one a draft, one ended, one retired and one in a category of the site's own;
# and choices of the site's own in the list of capacity categories.
#
# witness_structure runs this where previous_at says that the previous release is at
# revision 0008, after witness_places, so the places are there. No release before
# 0.6.0 can store any of it: the upgrade to 0.6.0 starts from a release that could
# not, and this is for the upgrades after it. Every name is invented.
witness_money() {
    local vendor reseller agreement plain overriding alone expired request line system vault old
    local made wanted hid staff last_year next_year ended entry arrived pending
    # From 0.9.20 a thing is registered with a system that is made `registered` alone, and
    # a member of a stack, as one of the two that the vault is to know, with one that
    # identifies the hardware alone (P-341, P-349). 0.9.19 knows neither field.
    local registered="" hardware=""
    if previous_at 0021; then
        registered=', "integration": "registered"'
        hardware="$registered, \"identifies\": \"hardware\""
    fi

    last_year=$(day_from_today -200)
    next_year=$(day_from_today 400)
    ended=$(day_from_today -30)

    # Choices: one of the site's own, and a label of the site's for a default.
    api POST /choices '{"list": "capacity_category", "value": "on-call", "label": "On-call rota"}'
    made=$status
    api GET '/choices?list=capacity_category'
    staff=$(json '([c["hid"] + " " + str(c["row_version"]) for c in d if c["value"] == "staff"] or ["none 0"])[0]')
    api PATCH "/choices/${staff% *}" "{\"row_version\": ${staff#* }, \"label\": \"Our own people\"}"
    expect "pkg $previous_version holds a capacity category of the site's own, on-call, and a label of the site's for staff" \
        "$made $status $(json_field label)" "201 200 Our own people"

    # A support agreement, and contracts in it and beside it.
    api GET /vendors
    vendor=$(json '[v["hid"] for v in d["items"] if v["name"] == "Upgrade Witness Networks"][0]')
    api POST /vendors '{"name": "Upgrade Witness Reseller"}'
    made=$status
    reseller=$(json_field hid)
    api POST /agreements "{\"name\": \"Upgrade Witness Enterprise Agreement\", \"number\": \"UW-EA-0001\", \"vendor_hid\": \"$vendor\", \"reseller_hid\": \"$reseller\", \"starts_on\": \"$last_year\", \"ends_on\": \"$next_year\", \"support_level\": \"24x7, four-hour response\", \"purchase_reference\": \"UW-PO-0001\", \"account_manager\": \"Upgrade Jordan, upgrade.jordan@example.com, +1 555 0182\", \"support_contact\": \"Upgrade support desk, +1 555 0183\", \"support_url\": \"https://support.example.com/upgrade\", \"annual_cost\": \"9600.00\", \"notes\": \"Made with the release before\", \"tags\": [\"upgrade-witness\"]}"
    made="$made $status"
    agreement=$(json_field hid)
    api POST /contracts "{\"number\": \"UW-CON-1001\", \"agreement_hid\": \"$agreement\", \"purchase_reference\": \"UW-PO-0002\", \"annual_cost\": \"6100.00\"}"
    made="$made $status $(json '[d["vendor"]["name"], d["effective"]["ends_on"]["source"]]')"
    plain=$(json_field hid)
    api POST /contracts "{\"number\": \"UW-CON-1002\", \"agreement_hid\": \"$agreement\", \"ends_on\": \"$(day_from_today 300)\", \"support_level\": \"8x5, next business day\", \"tags\": [\"upgrade-spare\"]}"
    made="$made $status $(json '[d["effective"]["ends_on"]["source"], d["effective"]["support_level"]["source"], d["effective"]["support_url"]["source"]]')"
    overriding=$(json_field hid)
    api POST /contracts "{\"number\": \"UW-CON-1003\", \"vendor_hid\": \"$vendor\", \"reseller_hid\": \"$reseller\", \"starts_on\": \"$last_year\", \"ends_on\": \"$(day_from_today 60)\", \"purchase_reference\": \"UW-PO-0003\", \"annual_cost\": \"2400.00\", \"notes\": \"Stands by itself\"}"
    made="$made $status"
    alone=$(json_field hid)
    api POST /contracts "{\"number\": \"UW-CON-1004\", \"vendor_hid\": \"$vendor\", \"starts_on\": \"$(day_from_today -600)\", \"ends_on\": \"$last_year\", \"status\": \"expired\"}"
    expired=$(json_field hid)
    expect "pkg a vendor that is a reseller, a support agreement with the vendor from before, a contract in it that has its vendor and its period from the agreement, one that overrides the last day and the support level and has the rest from it, a contract that stands by itself, and one that has expired" \
        "$made $status $(json_field status)" \
        '201 201 201 ["Upgrade Witness Networks", "agreement"] 201 ["own", "own", "agreement"] 201 201 expired'

    # Purchases: a request with two lines, on one of which two items arrived, in the
    # room from before; a request that is a draft; and one that was cancelled.
    api POST /purchase-requests "{\"reference\": \"UW-REQ-1001\", \"requested_on\": \"$last_year\", \"status\": \"ordered\", \"notes\": \"Made with the release before\", \"lines\": [{\"catalog_entry_hid\": \"$witness_entry\", \"quantity\": 4, \"destination_site_hid\": \"$witness_site\", \"expected_on\": \"$next_year\"}, {\"catalog_entry_hid\": \"$witness_second\", \"quantity\": 2, \"notes\": \"Power supplies\"}]}"
    made=$status
    request=$(json_field hid)
    line=$(json 'd["lines"][0]["hid"]')
    api POST "/purchase-lines/$line/receive" "{\"row_version\": 1, \"items\": [{\"serial_number\": \"UWN0000Q001\"}, {\"serial_number\": \"UWN0000Q002\", \"asset_tag\": \"UW-AT-0202\"}], \"quantity\": 1, \"delivered_on\": \"$ended\", \"location_hid\": \"$witness_room\"}"
    made="$made $status $(json '[d["name"], d["received_quantity"], d["pending_quantity"], sorted(i["serial_number"] or i["name"] for i in d["items"])]')"
    for hid in $(json '" ".join(i["hid"] for i in d["items"])'); do witness_items+=("$hid"); done
    arrived=$(json '[i["hid"] for i in d["items"] if i["serial_number"] == "UWN0000Q002"][0]')
    api POST /purchase-requests '{"reference": "UW-REQ-1002", "status": "draft"}'
    made="$made $status"
    api POST /purchase-requests "{\"reference\": \"UW-REQ-1003\", \"status\": \"cancelled\", \"lines\": [{\"catalog_entry_hid\": \"$witness_entry\", \"quantity\": 1}]}"
    expect "pkg purchases: a request with two lines, on the first of which three of four items arrived, in the room from before, two with a serial number and one as a count, which is named for its line; a request that is a draft; and one that was cancelled" \
        "$made $status" '201 201 ["UW-REQ-1001/1", 3, 1, ["UW-REQ-1001/1-003", "UWN0000Q001", "UWN0000Q002"]] 201 201'

    # Coverage: three items under the first contract, one of which, an item that
    # arrived, is then retired, which ends no cover; one that was ended; a second
    # cover of one item under another contract; and one under the contract that has
    # expired, which covers nothing.
    api POST "/contracts/$plain/coverage" "{\"items\": [{\"item_hid\": \"$witness_full\"}, {\"item_hid\": \"$witness_switch\"}, {\"item_hid\": \"$arrived\"}, {\"item_hid\": \"$witness_third\", \"ends_on\": \"$ended\"}]}"
    made="$status $(json 'sorted([c["item"]["serial_number"], c["in_force"]] for c in d)')"
    api POST "/items/$arrived/retire" '{"row_version": 1}'
    made="$made $status"
    api POST "/contracts/$overriding/coverage" "{\"items\": [{\"item_hid\": \"$witness_third\", \"starts_on\": \"$(day_from_today -100)\"}]}"
    made="$made $status"
    api POST "/contracts/$alone/coverage" "{\"items\": [{\"item_hid\": \"$witness_switch\"}]}"
    made="$made $status"
    api POST "/contracts/$expired/coverage" "{\"items\": [{\"item_hid\": \"$witness_full\"}]}"
    made="$made $status $(json '[c["in_force"] for c in d]')"
    api POST "/contracts/$alone/renew" "{\"row_version\": 1, \"number\": \"UW-CON-2003\", \"ends_on\": \"$next_year\", \"purchase_reference\": \"UW-PO-0004\", \"annual_cost\": \"2600.00\"}"
    made="$made $status $(json '[d["number"], d["covered_items"]]')"
    api GET "/contracts/$alone/terms"
    expect "pkg coverage: four items under the first contract, one of which is then retired, which ends its cover that day, and one whose cover was ended by a person; a second cover of that one under another contract; one under the contract that has expired, which covers nothing; and the contract that stands by itself is renewed, with a new number, a new last day and a new purchase reference, and keeps its earlier term" \
        "$made $status $(json '[[t["number"], t["purchase_reference"], t["annual_cost"]] for t in d]')" \
        '201 [["UWN0000Q002", true], ["UWN0000S001", true], ["UWN0000S003", false], ["UWN0000X002", true]] 200 201 201 201 [false] 200 ["UW-CON-2003", 1] 200 [["UW-CON-1003", "UW-PO-0003", "2400.00"]]'

    # What D-150 brought: a contract whose term has ended and whose renewal is
    # pending, which covers still; a renewal that was entered early, on a contract
    # and on the agreement, each kept as the next term; and so two items that more
    # than one contract covers. The next term of the agreement begins before the last
    # day that the second contract has of its own: one that began after it would
    # leave that contract a period that ends before it starts, which is refused
    # (D-151).
    api POST /contracts "{\"number\": \"UW-CON-1005\", \"vendor_hid\": \"$vendor\", \"starts_on\": \"$(day_from_today -400)\", \"ends_on\": \"$(day_from_today -40)\", \"status\": \"renewal_pending\", \"account_manager\": \"Upgrade Jordan, +1 555 0182\"}"
    made="$status $(json '[d["covers_today"], d["lapsed"]]')"
    pending=$(json_field hid)
    api POST "/contracts/$pending/coverage" "{\"items\": [{\"item_hid\": \"$witness_third\"}]}"
    made="$made $status $(json '[c["in_force"] for c in d]')"
    api POST "/contracts/$overriding/renew" "{\"row_version\": 1, \"number\": \"UW-CON-3002\", \"starts_on\": \"$(day_from_today 301)\", \"ends_on\": \"$(day_from_today 666)\", \"annual_cost\": \"3100.00\"}"
    made="$made $status $(json '[d["number"], d["next_term"]["number"]]')"
    api POST "/agreements/$agreement/renew" "{\"row_version\": 1, \"starts_on\": \"$(day_from_today 200)\", \"ends_on\": \"$(day_from_today 766)\", \"purchase_reference\": \"UW-PO-0005\"}"
    made="$made $status $(json '[d["ends_on"], d["next_term"]["purchase_reference"]]')"
    api GET /reports/coverage
    expect "pkg a contract whose term ended forty days ago and whose renewal is pending, which covers an item still; a renewal entered early on a contract, and one on the agreement, each kept as the next term while the present one runs on; the coverage report counts three items in service as covered, two of them under more than one contract and one under the renewal that is pending, and the retired one as out of service under a contract that still runs" \
        "$made $status $(json '[d["totals"][k] for k in ("covered", "out_of_service", "overlapping", "renewal_pending")]')" \
        "201 [true, false] 201 [true] 200 [\"UW-CON-1002\", \"UW-CON-3002\"] 200 [\"$next_year\", \"UW-PO-0005\"] 200 [3, 1, 2, 1]"

    # External systems and registrations: of the first stack and of an item, one
    # pending, one confirmed at a moment written with no zone, and one removed.
    api POST /external-systems "{\"name\": \"Upgrade Witness Watch\", \"kind\": \"monitoring\", \"url\": \"https://watch.example.net\", \"notes\": \"Made with the release before\"$registered}"
    made=$status
    system=$(json_field hid)
    api POST /external-systems "{\"name\": \"Upgrade Witness Vault\", \"kind\": \"config_backup\"$hardware}"
    made="$made $status"
    vault=$(json_field hid)
    api POST /external-systems '{"name": "Upgrade Witness Old Monitor", "kind": "monitoring"}'
    old=$(json_field hid)
    api POST "/external-systems/$old/retire" '{"row_version": 1}'
    made="$made $status"
    wanted="201 201 200"
    for hid in "\"system_hid\": \"$system\", \"group_hid\": \"$witness_stack\", \"external_id\": \"node-0001\", \"confirmed_at\": \"2026-11-02T15:00:00Z\"" \
        "\"system_hid\": \"$system\", \"item_hid\": \"$witness_full\", \"status\": \"pending\"" \
        "\"system_hid\": \"$vault\", \"item_hid\": \"$witness_full\", \"external_id\": \"upgrade-sw-02\", \"confirmed_at\": \"2026-11-03T09:00:00\"" \
        "\"system_hid\": \"$vault\", \"item_hid\": \"$witness_switch\", \"external_id\": \"upgrade-sw-01\""; do
        api POST /registrations "{$hid}"
        made="$made $status"
        wanted="$wanted 201"
    done
    api PATCH "/registrations/$(json_field hid)" '{"row_version": 1, "status": "removed"}'
    made="$made $status $(json_field status)"
    api GET "/items/$witness_full"
    expect "pkg external systems, one of them retired, and registrations: of the first stack, and of an item with two systems, pending with one and confirmed with the other at 09:00 written with no zone, which is kept as $zoneless_said; and one that was removed again" \
        "$made $(json 'sorted([x["system"]["name"], x["status"], x["confirmed_at"]] for x in d["registrations"])')" \
        "$wanted 200 removed [[\"Upgrade Witness Vault\", \"registered\", \"$zoneless_moment\"], [\"Upgrade Witness Watch\", \"pending\", null]]"

    # Capacity lines: other work, staff, a line in the category of the site's own
    # with a cost, a vendor and a site, a draft, one that has ended and one retired.
    made=""
    wanted=""
    for entry in '"side": "demand", "name": "Upgrade Witness Project", "quantity": "1", "units_each": "1.5"' \
        '"side": "supply", "category": "staff", "name": "Upgrade Witness Engineer", "quantity": "3", "units_each": "1.0"' \
        "\"side\": \"supply\", \"category\": \"on-call\", \"name\": \"Upgrade Witness Rota\", \"quantity\": \"2\", \"units_each\": \"0.25\", \"annual_cost\": \"4000.00\", \"vendor_hid\": \"$reseller\", \"site_hid\": \"$witness_site\", \"notes\": \"Made with the release before\"" \
        '"side": "supply", "category": "services", "name": "Upgrade Witness Assistant", "quantity": "1", "units_each": "1.0", "record_status": "draft"' \
        "\"side\": \"supply\", \"category\": \"professional_services\", \"name\": \"Upgrade Witness Partner\", \"quantity\": \"1\", \"units_each\": \"1.0\", \"starts_on\": \"$last_year\", \"ends_on\": \"$ended\"" \
        '"side": "supply", "category": "tools", "name": "Upgrade Witness Tooling", "quantity": "1", "units_each": "0.5"'; do
        api POST /capacity-lines "{$entry}"
        made="$made$status "
        wanted="${wanted}201 "
    done
    api POST "/capacity-lines/$(json_field hid)/retire" '{"row_version": 1}'
    made="$made$status"
    api GET /reports/capacity
    expect "pkg capacity lines: other work, staff, a line in the category of the site's own, with a cost, a vendor and a site, a draft, one that has ended and one that is retired: the supply is 3.5 units, and 4.5 with the draft, against 1.5 units of other work" \
        "$made $status $(json '[d["active"]["other_demand"], d["active"]["supply"], d["with_drafts"]["supply"]]')" \
        "${wanted}200 200 [\"1.5\", \"3.5\", \"4.5\"]"

    witness_contracts="$plain $overriding $alone $expired $pending"
    witness_undo=("contracts/$plain" "contracts/$overriding" "contracts/$alone" "contracts/$expired" "contracts/$pending"
        "agreements/$agreement" "external-systems/$system" "external-systems/$vault" "${witness_undo[@]}")
    witness_lists+=("agreements /agreements?include_drafts=true&include_archived=true&limit=1000"
        "contracts /contracts?include_drafts=true&include_archived=true&limit=1000"
        "contract-coverage /contract-coverage?limit=1000"
        "purchase-requests /purchase-requests?limit=1000"
        "purchase-lines /purchase-lines?limit=1000"
        "external-systems /external-systems?include_drafts=true&include_archived=true&limit=1000"
        "registrations /registrations?limit=1000"
        "capacity-lines /capacity-lines?include_drafts=true&include_archived=true&limit=1000")
    witness_answers+=("terms|/contracts/$alone/terms|[[t[\"number\"], t[\"starts_on\"], t[\"ends_on\"], t[\"annual_cost\"], t[\"purchase_reference\"], t[\"renewed_at\"], t[\"renewed_by_name\"]] for t in d]|the contract that was renewed has the earlier term it had, which is read from the audit trail: its number, its period, its cost, its purchase reference, and when and by whom it was renewed"
        'coverage|/reports/coverage|d["totals"]|GET /reports/coverage counts what it counted: the items in service, those of them that are covered and that are not, the one that is covered though it is retired, and those whose cover runs out soon'
        'capacity|/reports/capacity|[{k: v for k, v in d[view].items() if k != "by_category"} for view in ("active", "with_drafts")] + [[[c["category"], c["label"], c["lines"], c["units"], c["annual_cost"]] for c in d[view]["by_category"]] for view in ("active", "with_drafts")]|GET /reports/capacity answers the balance it answered, with and without the draft: demand, supply by category, the category of the site among them under its label, balance, coverage and cost'
        'by-contract|/reports/summary?by=contract|sorted([r["label"] or "", r["items"], r["component_count"]] for r in d["rows"])|GET /reports/summary?by=contract has the rows it had: an item in the row of each contract that covers it'
        "portfolio|/vendors/$vendor/portfolio|[d[\"totals\"], [[k[\"kind\"], k[\"items\"], k[\"covered\"]] for k in d[\"kinds\"] if k[\"items\"]], [[m[\"pid\"], m[\"items\"], m[\"covered\"], m[\"covered_until\"]] for m in d[\"models\"]], [a[\"name\"] for a in d[\"agreements\"]], sorted(c[\"number\"] for c in d[\"contracts\"])]|the portfolio of the vendor from before is what it was: its totals, the kinds it has items of and its models, with what is covered of each and until when, its agreement and its contracts")
}

# witness_renewals: what came with revision 0009, made through the API of the previous
# release for an upgrade to carry: the contacts of the agreement from before, an
# account manager and a support contact, and a contract in it that names an account
# manager of its own in place of the agreement's; the flag not to renew on the second
# model, and so on its items, one of which says otherwise for itself, and on a switch
# of the first model by itself; a support agreement whose renewal is entered early with
# its two members, one of which is to have a new number, which waits on the
# agreement's next term, and one of which ends with the present term, while an
# endpoint that is not to be renewed is left behind with a cover that ends with it; a
# purchase request with a line that this inventory does not track and a line with a
# part number; a line that multiplies the engineers from before, with its target; the
# record of the capacity balance of the week, recorded by hand and then corrected;
# links on the second model, the region, the site and the room from before; and the
# renewal alert, seen by the Admin.
#
# witness_structure runs this where previous_at says that the previous release is at
# revision 0009, after witness_money, so the contracts, the places and the people are
# there. No release before 0.7.0 can store any of it: the upgrade to 0.7.0 starts from a
# release that could not, and this is for the upgrades after it. Every name is
# invented, and every address is of a domain reserved for examples.
witness_renewals() {
    local vendor agreement plain overriding wireless member ender pat sam land made hid
    local engineer start end next_start next_end record wanted undo=()
    local -A item=()

    witness_renewed=yes
    read -r plain overriding _ <<<"$witness_contracts"
    api GET '/agreements?limit=1000'
    agreement=$(json '[a["hid"] for a in d["items"] if a["number"] == "UW-EA-0001"][0]')
    vendor=$(json '[a["vendor_hid"] for a in d["items"] if a["number"] == "UW-EA-0001"][0]')
    api GET '/contacts?limit=1000'
    pat=$(json '[c["hid"] for c in d["items"] if c["email"] == "upgrade.pat@example.net"][0]')
    sam=$(json '[c["hid"] for c in d["items"] if c["email"] == "upgrade.sam@example.net"][0]')
    api GET '/regions?limit=1000'
    land=$(json '[r["hid"] for r in d["items"] if r["name"] == "Upgrade Land"][0]')
    api GET "$every_item&filter=serial_number:in:UWN0000S004,UWN0000S009,UWN0000F001,UWN0000F002,UWN0000W001,UWN0000A001"
    for hid in $(json '" ".join(i["serial_number"] + "=" + i["hid"] for i in d["items"])'); do item[${hid%=*}]=${hid#*=}; done

    # The contacts of an agreement and of a contract, each a contact record from before.
    api POST "/agreements/$agreement/contacts" "{\"contact_hid\": \"$pat\", \"role\": \"account_manager\"}"
    made=$status
    undo+=("agreements/$agreement/contacts/$(json_field hid)")
    api POST "/agreements/$agreement/contacts" "{\"contact_hid\": \"$sam\", \"role\": \"support_contact\"}"
    made="$made $status"
    undo+=("agreements/$agreement/contacts/$(json_field hid)")
    api POST "/contracts/$overriding/contacts" "{\"contact_hid\": \"$sam\", \"role\": \"account_manager\"}"
    made="$made $status"
    undo+=("contracts/$overriding/contacts/$(json_field hid)")
    api GET "/contracts/$plain"
    made="$made $(json '[[c["contact"]["name"] for c in d["effective"][k]["value"]] + [d["effective"][k]["source"]] for k in ("account_managers", "support_contacts")]')"
    api GET "/contracts/$overriding"
    expect "pkg $previous_version holds the contacts of an agreement and of a contract: the agreement from before names an account manager and a support contact, a contract in it that names none has both from it, and the contract that names an account manager of its own has that one in place of the agreement's, and the support contact from it" \
        "$made $(json '[[c["contact"]["name"] for c in d["effective"][k]["value"]] + [d["effective"][k]["source"]] for k in ("account_managers", "support_contacts")]')" \
        '201 201 201 [["Upgrade Pat", "agreement"], ["Upgrade Sam", "agreement"]] [["Upgrade Sam", "own"], ["Upgrade Sam", "agreement"]]'

    # The flag not to renew, on the second model and so on its items, of which the
    # first of the cluster says otherwise for itself, and on a switch of the first model
    # by itself, which no contract covers. The second model has its links as well.
    api GET "/catalog-entries/$witness_second"
    api PATCH "/catalog-entries/$witness_second" "{\"row_version\": $(json_field row_version), \"do_not_renew\": true, \"links\": [{\"url\": \"https://docs.example.com/uw-24s/datasheet.pdf\", \"text\": \"Data sheet\"}, {\"url\": \"https://docs.example.com/uw-24s\", \"text\": \"\"}]}"
    made="$status $(json '[d["do_not_renew"], [[l["text"], l["url"]] for l in d["links"]]]')"
    made="$made $(said_of "${item[UWN0000F001]}" items '"do_not_renew": false') $(said_of "${item[UWN0000S004]}" items '"do_not_renew": true')"
    api GET "$every_item&filter=serial_number:in:UWN0000F001,UWN0000F002,UWN0000S003,UWN0000S004&sort=serial_number"
    expect "pkg the flag not to renew: on the second model, whose items have it from there but for the first of the cluster, which says otherwise for itself; and on a switch of the first model by itself, while another of that model has the model's, which is not set; the second model has two links, one with no text" \
        "$made $(json '[[i["serial_number"], i["do_not_renew"], i["effective"]["do_not_renew"]["value"], i["effective"]["do_not_renew"]["source"]] for i in d["items"]]')" \
        '200 [true, [["Data sheet", "https://docs.example.com/uw-24s/datasheet.pdf"], ["", "https://docs.example.com/uw-24s"]]] 200 200 [["UWN0000F001", false, false, "own"], ["UWN0000F002", null, true, "catalog"], ["UWN0000S003", null, false, "catalog"], ["UWN0000S004", true, true, "own"]]'

    # A support agreement whose renewal is entered early, with its two members. The
    # first is to have a new number with the next term, which waits on it; it covers
    # the switch that took the place of one in the first stack, which follows, and an
    # endpoint that is not to be renewed, which is left behind: its cover ends with the
    # present term. The second ends with the present term, with the agreement's dates
    # as its own, and covers a controller.
    start=$(day_from_today -200)
    end=$(day_from_today 80)
    next_start=$(day_from_today 81)
    next_end=$(day_from_today 446)
    api POST /agreements "{\"name\": \"Upgrade Witness Wireless Agreement\", \"number\": \"UW-EA-0003\", \"vendor_hid\": \"$vendor\", \"starts_on\": \"$start\", \"ends_on\": \"$end\", \"support_level\": \"8x5, next business day\"}"
    made=$status
    wireless=$(json_field hid)
    api POST /contracts "{\"number\": \"UW-CON-1007\", \"agreement_hid\": \"$wireless\", \"annual_cost\": \"700.00\"}"
    made="$made $status"
    member=$(json_field hid)
    api POST /contracts "{\"number\": \"UW-CON-1008\", \"agreement_hid\": \"$wireless\"}"
    made="$made $status"
    ender=$(json_field hid)
    api POST "/contracts/$member/coverage" "{\"items\": [{\"item_hid\": \"${item[UWN0000S009]}\"}, {\"item_hid\": \"${item[UWN0000A001]}\"}]}"
    made="$made $status"
    api POST "/contracts/$ender/coverage" "{\"items\": [{\"item_hid\": \"${item[UWN0000W001]}\"}]}"
    made="$made $status"
    api POST "/agreements/$wireless/renew" "{\"row_version\": 1, \"starts_on\": \"$next_start\", \"ends_on\": \"$next_end\", \"purchase_reference\": \"UW-PO-0009\", \"members\": [{\"contract_hid\": \"$member\", \"renewal\": \"new_number\", \"number\": \"UW-CON-2007\", \"annual_cost\": \"750.00\"}, {\"contract_hid\": \"$ender\", \"renewal\": \"ends\"}]}"
    made="$made $status $(json '[[m["number"], m["renewal"], m["left_behind"]] for m in d["members"]] + [d["left_behind"], d["ends_on"], d["next_term"]["starts_on"]]')"
    api GET "/contracts/$member"
    made="$made | $(json '[d["number"], d["ends_with_term"], d["effective"]["ends_on"]["value"], d["next_term"]["number"], d["next_term"]["starts_on"], d["next_term"]["with_agreement"]]')"
    api GET "/contracts/$ender"
    made="$made $(json '[d["number"], d["ends_with_term"], d["next_term"], d["starts_on"], d["ends_on"], d["agreement"]["name"]]')"
    api GET "/contracts/$member/coverage"
    expect "pkg a support agreement whose renewal is entered early with its two members: the first keeps its number and its period, and the new number waits on the agreement's next term; it covers a switch, which follows, and an endpoint that is not to be renewed, which is left behind, its cover ending with the present term; the second ends with the present term, with the agreement's dates as its own, and stays in the agreement" \
        "$made $(json 'sorted([c["item"]["serial_number"], c["ends_on"]] for c in d["items"])')" \
        "201 201 201 201 201 200 [[\"UW-CON-2007\", \"new_number\", 1], [\"UW-CON-1008\", \"ends\", 0], 1, \"$end\", \"$next_start\"] | [\"UW-CON-1007\", false, \"$end\", \"UW-CON-2007\", \"$next_start\", true] [\"UW-CON-1008\", true, null, \"$start\", \"$end\", \"Upgrade Witness Wireless Agreement\"] [[\"UWN0000A001\", \"$end\"], [\"UWN0000S009\", null]]"

    # A request bought through procurement: a line of tape that this inventory does
    # not track, which has no model and waits for nothing, and a spare switch of the
    # first model with the part number that procurement gave it.
    api POST /purchase-requests "{\"reference\": \"UW-REQ-1004\", \"status\": \"ordered\", \"lines\": [{\"part_number\": \"UW-TAPE-25\", \"description\": \"Hook-and-loop tape, 25 m\", \"quantity\": 10}, {\"catalog_entry_hid\": \"$witness_entry\", \"part_number\": \"UW-48P=\", \"description\": \"Spare switch, as procurement wrote it\", \"quantity\": 1, \"destination_site_hid\": \"$witness_site\"}]}"
    expect "pkg a purchase request with a line that this inventory does not track, with the part number and the description that procurement gave and no model, and a line of the first model with a part number: the request waits for the one line that is tracked" \
        "$status $(json '[[l["name"], l["tracked"], (l["catalog"] or {}).get("pid"), l["part_number"], l["quantity"], l["pending_quantity"]] for l in d["lines"]] + [d["quantity"], d["pending_quantity"]]')" \
        '201 [["UW-REQ-1004/1", false, null, "UW-TAPE-25", 10, 0], ["UW-REQ-1004/2", true, "UW-48P", "UW-48P=", 1, 1], 1, 1]'

    # A line that multiplies: tools that make half of the engineers from before half
    # as able again, which is three quarters of a unit more, counted under tools.
    api GET '/capacity-lines?limit=1000'
    engineer=$(json '[l["hid"] for l in d["items"] if l["name"] == "Upgrade Witness Engineer"][0]')
    api POST /capacity-lines "{\"side\": \"supply\", \"category\": \"tools\", \"name\": \"Upgrade Witness Automation\", \"effect\": \"multiply\", \"factor\": \"1.5\", \"share\": \"0.5\", \"applies_to\": [\"$engineer\"]}"
    made="$status $(json '[d["effect"], d["factor"], d["share"], [a["name"] for a in d["applies_to"]], d["quantity"], d["units_each"]]')"
    api GET /reports/capacity
    expect "pkg a line that multiplies, of tools that make half of the three engineers from before half as able again: 0.75 units more under tools, and a supply of 4.25 units" \
        "$made $status $(json '[d["active"]["supply"], [[m["name"], m["units"], [[a["name"], a["units"]] for a in m["applies_to"]]] for m in d["active"]["multiplying_lines"]]]')" \
        '201 ["multiply", "1.5", "0.5", ["Upgrade Witness Engineer"], null, null] 200 ["4.25", [["Upgrade Witness Automation", "0.75", [["Upgrade Witness Engineer", "3"]]]]]'

    # The capacity balance of the week, recorded by hand in place of what the service
    # recorded when it started, and then corrected, with the reason.
    api POST /capacity-records '{"note": "Recorded by hand with the release before"}'
    made="$status $(json '[d["active"]["supply"], d["adjusted"]]')"
    record=$(json_field hid)
    api PATCH "/capacity-records/$record" "{\"row_version\": $(json_field row_version), \"note\": \"The demand of the project was counted short\", \"active\": {\"demand\": \"2.50\"}}"
    made="$made $status $(json '[d["active"]["demand"], d["active"]["supply"], d["active"]["balance"], d["adjusted"], d["note"]]')"
    api GET '/capacity-records?limit=1000'
    expect "pkg the capacity balance of the week is recorded by hand, in place of what the service recorded when it started, and then corrected with the reason: a demand of 2.5 against a supply of 4.25 is a balance of 1.75, the record says that it was adjusted, and it is the one record of the week" \
        "$made $status $(json_field total)" \
        '201 ["4.25", false] 200 ["2.5", "4.25", "1.75", true, "The demand of the project was counted short"] 200 1'

    # Links on the three places from before, and what an item shows of its model's.
    made="$(said_of "$land" regions '"links": [{"url": "https://wiki.example.net/upgrade-land", "text": "Region page"}]')"
    made="$made $(said_of "$witness_site" sites '"links": [{"url": "https://wiki.example.net/upgrade-site", "text": ""}]')"
    made="$made $(said_of "$witness_room" locations '"links": [{"url": "https://intranet.example.net/upgrade-site/room-701/plan.pdf", "text": "Floor plan"}, {"url": "http://intranet.example.net/upgrade-site/room-701/racks", "text": "Racks"}]')"
    api GET "/items/${item[UWN0000F002]}"
    made="$made $(json '[l["text"] for l in d["catalog"]["links"]]')"
    api GET "/locations/$witness_room"
    expect "pkg links on each kind of record that takes them: the second model, whose items show its links; the region; the site, with a link that has no text; and the room, with two in their order, one of them over http" \
        "$made $(json '[[l["text"], l["url"]] for l in d["links"]]')" \
        '200 200 200 ["Data sheet", ""] [["Floor plan", "https://intranet.example.net/upgrade-site/room-701/plan.pdf"], ["Racks", "http://intranet.example.net/upgrade-site/room-701/racks"]]'

    # The renewal alert after sign-in: the contract whose renewal is pending is on its
    # list, which the Admin has not seen; once seen, it is not shown again.
    api GET /renewals/alert
    made="$status $(json '[d["show"], d["lapsed"]["count"], d["renewal_pending"]["count"], d["renewal_pending"]["new"], d["ending"]["count"], d["overdue"]]')"
    api POST /renewals/alert/seen "{\"version\": \"$(json_field version)\"}"
    made="$made $status"
    api GET /renewals/alert
    expect "pkg the renewal alert after sign-in shows the Admin the contract whose renewal is pending, which is new to them; once they have seen it, it is not shown again" \
        "$made $(json '[d["show"], d["renewal_pending"]["count"], d["renewal_pending"]["new"]]')" \
        '200 [true, 0, 1, 1, 0, 0] 200 [false, 1, 0]'

    # What no contract covers and is not to be renewed, counted by model, as the items
    # themselves say it.
    api GET "$every_item"
    wanted=$(json 'sorted([pid, count] for pid, count in __import__("collections").Counter(i["catalog"]["pid"] for i in d["items"] if i["record_status"] == "active" and i["is_major"] and (i["effective"]["lifecycle_state"]["value"] or "") in ("Assigned", "Test", "Prod", "Down") and not i["covered"] and i["effective"]["do_not_renew"]["value"]).items())')
    api GET /reports/coverage
    expect "pkg the coverage report counts by itself, by model, each item in service that no contract covers and that is not to be renewed, as the items say it, and leaves them off what no contract covers: $wanted" \
        "$status $(json 'sorted([m["pid"], m["count"]] for m in d["sections"]["not_renewed"]["by_model"])') $(json 'd["totals"]["not_renewed"] == sum(m["count"] for m in d["sections"]["not_renewed"]["by_model"]) > 0')" \
        "200 $wanted true"

    # Taken out first by the upgrade pass: the contacts are removed outright, and the
    # two contracts and then their agreement are retired.
    witness_undo=("${undo[@]}" "contracts/$member" "contracts/$ender" "agreements/$wireless" "${witness_undo[@]}")
    witness_lists+=("agreement-contacts /agreements/$agreement/contacts?limit=1000"
        "contract-contacts /contracts/$overriding/contacts?limit=1000"
        "capacity-records /capacity-records?limit=1000")
    witness_answers+=('renewals|/reports/renewals|d["totals"]|GET /reports/renewals counts on each of its lists what it counted: what ends soon, what has lapsed, what is pending and overdue, what ends with its term, and what more than one contract covers'
        'alert|/renewals/alert|[d["show"], d["overdue"]] + [[d[k]["count"], d[k]["new"]] for k in ("lapsed", "renewal_pending", "ending")]|GET /renewals/alert shows the Admin, who has seen it, nothing new, and counts what it counted'
        'not-renewed|/reports/coverage|sorted([m["pid"], m["count"]] for m in d["sections"]["not_renewed"]["by_model"])|GET /reports/coverage counts by model, as it did, the items in service that no contract covers and that are not to be renewed')
}

# The six weights of the settings, a default and a minimum of each kind, and beside them
# the side a new circuit counts at.
weight_settings="default_item_weight minimum_item_weight default_site_weight minimum_site_weight default_circuit_weight minimum_circuit_weight circuit_cost_side"

# put_setting KEY VALUE: give a setting a value as the Admin, VALUE being JSON, null
# returning it to its default. Prints the status and the value in force.
put_setting() {
    api GET /settings
    api PUT "/settings/$1" "{\"row_version\": $(json '[s["row_version"] for s in d if s["key"] == "'"$1"'"][0]'), \"value\": $2}"
    echo "$status $(json_field value)"
}

# witness_circuits: what came with revision 0010, made through the API of the previous
# release for an upgrade to carry: a circuit of each shape, three carriers, which are
# vendors, contacts of a carrier and of circuits, a circuit group, the weights of
# places, and the settings that weigh what has none and say where a new circuit counts.
# The first circuit is between the room and the hall of the draft site, from before,
# with the item with every value on its A side and the cluster on its Z side; the local
# exchange is its second carrier, with an ID of its own; it has four cost lines with
# dates, a rate that ended and a credit that ends, and a site contact of its own for its
# Z side. The second has its far end in the carrier's network, with a note and two
# rates below its port's, and names an account manager of its own in place of the
# carrier's. The third is a dark fiber that a business partner lends, switched to count
# at its Z side. The carrier names an account manager and a support desk. Two of the
# circuits are in a group. The region, the site and the room from before are given
# weights, and once the circuits are made the Admin sets the six weights and makes z
# the side that a new circuit counts at, which changes none of them.
#
# witness_structure runs this where previous_at says that the previous release is at
# revision 0010, after witness_renewals, so the places, the people and the cluster are
# there. No release before 0.8.0 can store any of it: the upgrade to 0.8.0 starts from a
# release that could not, and this is for the upgrades after it. Every name is
# invented, and every address is of a domain reserved for examples.
witness_circuits() {
    local land building hall pat sam telecom exchange partner morgan desk link internet dark group
    local made wanted entry key value
    local undo=() settings=()
    # From 0.9.18 the dates of a circuit are its A side's, and the names that 0.9.17
    # took are refused (P-317, P-320).
    local installed=installed_on activated=activated_on
    if previous_at 0019; then installed=a_installed_on activated=a_activated_on; fi
    # From 0.9.20 the ID a carrier gives a circuit has one name, the primary carrier's
    # and another's, and the two that 0.9.19 took are refused (P-340).
    local primary_id=carrier_circuit_number other_id=circuit_number
    if previous_at 0021; then primary_id=carrier_circuit_id other_id=carrier_circuit_id; fi

    witness_circuited=yes
    api GET '/regions?limit=1000'
    land=$(json '[r["hid"] for r in d["items"] if r["name"] == "Upgrade Land"][0]')
    api GET '/locations?include_drafts=true&limit=1000'
    building=$(json '[l["hid"] for l in d["items"] if l["name"] == "Building 7"][0]')
    hall=$(json '[l["hid"] for l in d["items"] if l["name"] == "Hall"][0]')
    api GET '/contacts?limit=1000'
    pat=$(json '[c["hid"] for c in d["items"] if c["email"] == "upgrade.pat@example.net"][0]')
    sam=$(json '[c["hid"] for c in d["items"] if c["email"] == "upgrade.sam@example.net"][0]')

    # The carriers, and the account manager and the support desk of the first, each a
    # contact record, named once on the carrier.
    api POST /vendors '{"name": "Upgrade Witness Telecom", "notes": "A fictional carrier"}'
    made=$status
    telecom=$(json_field hid)
    api POST /vendors '{"name": "Upgrade Witness Exchange", "notes": "A fictional local exchange carrier"}'
    made="$made $status"
    exchange=$(json_field hid)
    api POST /vendors '{"name": "Upgrade Witness Fiber", "notes": "A fictional business partner that lends its dark fiber"}'
    made="$made $status"
    partner=$(json_field hid)
    api POST /contacts '{"name": "Upgrade Morgan", "email": "upgrade.morgan@example.org", "phone": "+1 555 0184", "organization": "Upgrade Witness Telecom"}'
    made="$made $status"
    morgan=$(json_field hid)
    api POST /contacts '{"name": "Upgrade Witness Repair Desk", "email": "upgrade.repair@example.org", "phone": "+1 555 0185", "organization": "Upgrade Witness Telecom"}'
    made="$made $status"
    desk=$(json_field hid)
    api POST "/vendors/$telecom/contacts" "{\"contact_hid\": \"$morgan\", \"role\": \"account_manager\"}"
    made="$made $status"
    undo+=("vendors/$telecom/contacts/$(json_field hid)")
    api POST "/vendors/$telecom/contacts" "{\"contact_hid\": \"$desk\", \"role\": \"support_contact\"}"
    made="$made $status"
    undo+=("vendors/$telecom/contacts/$(json_field hid)")
    api GET "/vendors/$telecom"
    expect "pkg $previous_version holds three carriers, which are vendors: a carrier, a local exchange carrier and a business partner that lends its dark fiber; the carrier names its account manager and its support desk, each a contact record" \
        "$made $(json '[[c["role"], c["priority"], c["contact"]["name"]] for c in d["contacts"]]')" \
        '201 201 201 201 201 201 201 [["account_manager", 1, "Upgrade Morgan"], ["support_contact", 1, "Upgrade Witness Repair Desk"]]'

    # Between two locations from before, with a second carrier, cost lines with dates,
    # a rate that ended and a credit that ends, a device on each side, and a site
    # contact of its own for the Z side.
    api POST /circuits "{\"name\": \"Upgrade Witness Link\", \"enterprise_circuit_id\": \"UW-EC-0001\", \"description\": \"Between the room and the hall\", \"circuit_type\": \"point_to_point\", \"port_mbps\": \"1000\", \"a_location_hid\": \"$witness_room\", \"a_note\": \"demarc in the basement\", \"z_location_hid\": \"$hall\", \"carrier_hid\": \"$telecom\", \"$primary_id\": \"UWT/0001/000/UWTL\", \"billing_account\": \"UW-BA-0001\", \"billing_contract\": \"UW-MSA-0001\", \"$installed\": \"$(day_from_today -400)\", \"$activated\": \"$(day_from_today -390)\", \"support_weight\": \"0.75\", \"owner_hid\": \"$witness_owner\", \"notes\": \"Made with the release before\", \"tags\": [\"upgrade-witness\"]}"
    made=$status
    link=$(json_field hid)
    api POST "/circuits/$link/carriers" "{\"vendor_hid\": \"$exchange\", \"role\": \"local_exchange\", \"$other_id\": \"UWX-0001\", \"notes\": \"Hands it over at the hall\"}"
    made="$made $status"
    for entry in "\"description\": \"Port, first rate\", \"monthly_cost\": \"900.00\", \"starts_on\": \"$(day_from_today -390)\", \"ends_on\": \"$(day_from_today -191)\"" \
        "\"description\": \"Port\", \"monthly_cost\": \"800.00\", \"starts_on\": \"$(day_from_today -190)\"" \
        "\"description\": \"Local loop\", \"monthly_cost\": \"150.00\", \"vendor_hid\": \"$exchange\"" \
        "\"description\": \"Promotional credit\", \"monthly_cost\": \"-50.00\", \"ends_on\": \"$(day_from_today 100)\", \"notes\": \"For the first year\""; do
        api POST "/circuits/$link/costs" "{$entry}"
        made="$made $status"
    done
    api POST "/circuits/$link/devices" "{\"devices\": [{\"item_hid\": \"$witness_full\", \"side\": \"a\"}, {\"group_hid\": \"$witness_cluster\", \"side\": \"z\", \"notes\": \"The pair that shares it\"}]}"
    made="$made $status"
    api POST "/circuits/$link/contacts" "{\"contact_hid\": \"$sam\", \"side\": \"z\", \"role\": \"technical\"}"
    made="$made $status"
    undo+=("circuits/$link/contacts/$(json_field hid)")
    api GET "/circuits/$link"
    expect "pkg a circuit between the room and the hall of the draft site, from before, counted at its A side, the site of the room: the local exchange is its second carrier, with an ID of its own; of its four cost lines the first rate has ended and the credit has not, so it costs 900.00 a month and 10800.00 a year; the item with every value is on its A side and the cluster on its Z side; it has the carrier's account manager and support desk, and for its Z side a technical contact of its own in place of the region's" \
        "$made $(json '[d["cost_side"], d["cost_site_path"], d["speed"], [[c["vendor"], c["role"], c["'"$other_id"'"]] for c in d["carriers"]], [[c["description"], c["in_date"]] for c in d["costs"]], d["monthly_cost"], d["annual_cost"], sorted(x["side"] for x in d["devices"]), [d["effective"][k]["source"] for k in ("account_managers", "support_contacts")], [[e["role"], e["source"], [c["contact"]["name"] for c in e["value"]]] for e in d["effective"]["site_contacts"]["z"]]]')" \
        '201 201 201 201 201 201 201 201 ["a", "Upgrade Land > North > Upgrade Site", "1G", [["Upgrade Witness Exchange", "local_exchange", "UWX-0001"]], [["Local loop", true], ["Port", true], ["Port, first rate", false], ["Promotional credit", true]], "900.00", "10800.00", ["a", "z"], ["vendor", "vendor"], [["technical", "own", ["Upgrade Sam"]]]]'

    # Its far end in the carrier's network, with a note, and rates below its port's; it
    # names an account manager of its own in place of the carrier's.
    api POST /circuits "{\"name\": \"Upgrade Witness Internet\", \"enterprise_circuit_id\": \"UW-EC-0002\", \"circuit_type\": \"internet\", \"port_mbps\": \"1000\", \"down_mbps\": \"500\", \"up_mbps\": \"50\", \"a_location_hid\": \"$building\", \"z_note\": \"carrier network\", \"carrier_hid\": \"$telecom\", \"$primary_id\": \"UWT/0002/000/UWTL\", \"$activated\": \"$(day_from_today -100)\"}"
    made=$status
    internet=$(json_field hid)
    api POST "/circuits/$internet/costs" '{"description": "Port", "monthly_cost": "500.00"}'
    made="$made $status"
    api POST "/circuits/$internet/contacts" "{\"contact_hid\": \"$sam\", \"role\": \"account_manager\"}"
    made="$made $status"
    undo+=("circuits/$internet/contacts/$(json_field hid)")
    api GET "/circuits/$internet"
    expect "pkg a circuit whose far end is in the carrier's network, with no location and a note of where it ends, and two rates below the speed of its port; it names an account manager of its own in place of the carrier's, and has the carrier's support desk" \
        "$made $(json '[d["z_side"], d["z_note"], d["speed"], [d["effective"][k]["value"] for k in ("down_mbps", "up_mbps")], [[d["effective"][k]["source"], [c["contact"]["name"] for c in d["effective"][k]["value"]]] for k in ("account_managers", "support_contacts")], d["monthly_cost"]]')" \
        '201 201 201 [null, "carrier network", "1G / 500M / 50M", ["500.00", "50.00"], [["own", ["Upgrade Sam"]], ["vendor", ["Upgrade Witness Repair Desk"]]], "500.00"]'

    # A dark fiber that a business partner lends, with no ID of the carrier's,
    # switched to count at its Z side, the draft site of the hall.
    api POST /circuits "{\"name\": \"Upgrade Witness Dark Fiber\", \"enterprise_circuit_id\": \"UW-EC-0003\", \"circuit_type\": \"dark_fiber\", \"port_mbps\": \"10000\", \"a_location_hid\": \"$building\", \"z_location_hid\": \"$hall\", \"carrier_hid\": \"$partner\", \"production\": false, \"notes\": \"Lit for failover tests only\"}"
    made="$status $(json_field cost_side)"
    dark=$(json_field hid)
    api POST "/circuits/$dark/costs" "{\"description\": \"Fiber lease\", \"monthly_cost\": \"300.00\", \"starts_on\": \"$(day_from_today -30)\"}"
    made="$made $status $(said_of "$dark" circuits '"cost_side": "z"')"
    api GET "/circuits/$dark"
    made="$made $(json '[d["cost_side"], d["cost_site_path"], d["speed"], d["production"], d["'"$primary_id"'"]]')"

    # A group of two of them.
    api POST /circuit-groups "{\"name\": \"Upgrade Witness Links\", \"description\": \"The circuits between the places\", \"owner_hid\": \"$witness_owner\", \"tags\": [\"upgrade-witness\"]}"
    made="$made $status"
    group=$(json_field hid)
    api POST "/circuit-groups/$group/members" "{\"circuit_hids\": [\"$link\", \"$dark\"]}"
    made="$made $status"
    api GET "/circuit-groups/$group"
    expect "pkg a dark fiber that a business partner lends, with no ID of the carrier's and not for production, switched to count at its Z side, the draft site of the hall; and a circuit group of it and the first, which counts both as in service and costs 1200.00 a month" \
        "$made $(json '[d["circuits"], d["in_service"], d["monthly_cost"], d["annual_cost"]]')" \
        '201 a 201 200 ["z", "Upgrade Land > North > Upgrade New Site", "10G", false, null] 201 201 [2, 2, "1200.00", "14400.00"]'

    # The weights of the places from before, and then the settings: the six weights,
    # and z for the side a new circuit counts at, which changes no circuit there is.
    made="$(said_of "$land" regions '"support_weight": "1.5"') $(said_of "$witness_site" sites '"support_weight": "2"') $(said_of "$witness_room" locations '"support_weight": "0.25"')"
    wanted="200 200 200"
    for entry in default_item_weight=1 minimum_item_weight=0.75 default_site_weight=1 minimum_site_weight=1.5 default_circuit_weight=0.5 minimum_circuit_weight=0.6 'circuit_cost_side="z"'; do
        key=${entry%%=*}
        value=${entry#*=}
        made="$made $(put_setting "$key" "$value")"
        wanted="$wanted 200 ${value//\"/}"
        settings+=("settings/$key")
    done
    api GET "/circuits/$link"
    made="$made $(json_field cost_side)"
    api GET /reports/capacity
    expect "pkg weights on the region, the site and the room from before, and the six weights and the side a new circuit counts at set by the Admin: the circuit from before still counts at its A side; the capacity report counts 3.75 of places, and 5.25 with the draft site at the default raised to the minimum, and 1.95 of circuits, the two with none of their own at the default raised to the minimum" \
        "$made $(json '[[d[v]["places_weight"], d[v]["circuits_weight"], d[v]["defaulted"]["sites"], d[v]["defaulted"]["circuits"], d[v]["raised"]["sites"], d[v]["raised"]["circuits"]] for v in ("active", "with_drafts")]')" \
        "$wanted a [[\"3.75\", \"1.95\", 0, 2, 0, 2], [\"5.25\", \"1.95\", 1, 2, 1, 2]]"

    # Taken out first by the upgrade pass: the contacts named by the circuits and by
    # the carrier are removed outright, the circuits, their group and the two contacts
    # of the carrier are retired, and the settings are blank, or a, once more.
    witness_undo=("${undo[@]}" "circuits/$link" "circuits/$internet" "circuits/$dark" "circuit-groups/$group"
        "contacts/$morgan" "contacts/$desk" "${settings[@]}" "${witness_undo[@]}")
    witness_lists+=("circuits /circuits?include_drafts=true&include_archived=true&limit=1000"
        "circuit-link /circuits/$link"
        "circuit-internet /circuits/$internet"
        "circuit-dark /circuits/$dark"
        "circuit-link-contacts /circuits/$link/contacts?limit=1000"
        "circuit-internet-contacts /circuits/$internet/contacts?limit=1000"
        "vendor-contacts /vendors/$telecom/contacts?limit=1000"
        "circuit-groups /circuit-groups?include_drafts=true&include_archived=true&limit=1000"
        "circuit-group-members /circuit-groups/$group/members?limit=1000")
    # The totals name the list of the circuits behind them by a filter of their fields,
    # which is left out here: the fields are named anew by migration 0019, whose file
    # looks at that filter by itself.
    witness_answers+=('costs-by-carrier|/reports/circuit-costs?by=carrier|[d["fiscal_year"], {k: v for k, v in d["totals"].items() if k != "filter"}, sorted([r["label"] or "", r["circuits"], r["cost"], r["monthly_cost"], r["annual_cost"]] for r in d["rows"])]|GET /reports/circuit-costs counts by the carrier that bills each line what it counted: how many circuits, what the year costs, and what a month and a year cost'
        'costs-by-site|/reports/circuit-costs?by=site|sorted([r["label"] or "", r["circuits"], r["monthly_cost"], r["annual_cost"]] for r in d["rows"])|and by the site that each circuit counts at, its A side or the Z side it was switched to'
        'costs-by-group|/reports/circuit-costs?by=group|sorted([r["label"] or "", r["circuits"], r["monthly_cost"], r["annual_cost"]] for r in d["rows"])|and by the group of the circuits'
        'weights|/reports/capacity|[[d[v][k] for k in ("support_weight", "items_weight", "places_weight", "circuits_weight", "defaulted", "raised")] + [sorted([r["path"] or "", r["support_weight"]] for r in d[v]["demand_by_region"])] for v in ("active", "with_drafts")]|GET /reports/capacity counts the support weight in its parts as it did, the items, the places and the circuits, with what counted at a default and what was raised to a minimum, and the demand of each region'
        "weights-set|/settings|sorted([s[\"key\"], s[\"value\"], s[\"is_default\"]] for s in d if s[\"key\"] in \"$weight_settings\".split())|GET /settings has the six weights and the side a new circuit counts at as the Admin set them")
}

# witness_references: what came with revision 0011, made through the API of the previous
# release for an upgrade to carry: on each of the six kinds of record that take one, the
# catalog entry, the region, the site and the room from before, the first circuit and the
# item with every value, a file of its own and a link; and one file more, on all six at
# once. The content of the files is in the store beside the database, and each must
# come back from it byte for byte after the upgrade.
#
# witness_structure runs this where previous_at says that the previous release is at
# revision 0011, after witness_circuits, so the places, the circuit and the item are
# there. No release before 0.9.0 can store any of it: the upgrade to 0.9.0 starts from a
# release that could not, and this is for the upgrades after it. Every name is
# invented, and every address is of a domain reserved for examples.
witness_references() {
    local land link entry records="" records_of type value hid made="" wanted="" number=0 sums="" hids=()

    witness_referenced=yes
    api GET '/regions?limit=1000'
    land=$(json '[r["hid"] for r in d["items"] if r["name"] == "Upgrade Land"][0]')
    api GET '/circuits?limit=1000'
    link=$(json '[c["hid"] for c in d["items"] if c["name"] == "Upgrade Witness Link"][0]')
    for entry in "catalog-entries $witness_entry pdf data_sheet" "regions $land pdf map" \
        "sites $witness_site png photograph" "locations $witness_room pdf floor_plan" \
        "circuits $link pdf letter_of_authorization" "items $witness_full png photograph"; do
        read -r records_of hid type value <<<"$entry"
        number=$((number + 1))
        reference_file "$work/witness-$number.$type" "$type" 0.05
        upload "$work/witness-$number.$type" "witness-$number.$type" "$value" "Upgrade witness file $number" "$hid"
        made="$made $status"
        wanted="$wanted 201"
        witness_files+=("$(json_field hid):$work/witness-$number.$type")
        witness_undo=("reference-files/$(json_field hid)" "${witness_undo[@]}")
        api POST /reference-files/links "{\"title\": \"Upgrade witness link $number\", \"kind\": \"other\", \"url\": \"https://www.example.net/upgrade/witness-$number\", \"notes\": \"Made with the release before\", \"attach_to\": [\"$hid\"]}"
        made="$made $status"
        wanted="$wanted 201"
        witness_undo=("reference-files/$(json_field hid)" "${witness_undo[@]}")
        records="${records:+$records, }\"$hid\""
        witness_lists+=("references-$records_of /$records_of/$hid/references?limit=1000")
    done
    reference_file "$work/witness-all.pdf" pdf 0.1
    upload "$work/witness-all.pdf" witness-all.pdf other "Upgrade witness on every kind of record" "$witness_entry"
    made="$made $status"
    hid=$(json_field hid)
    api POST "/reference-files/$hid/attachments" "{\"records\": [${records#*, }]}"
    made="$made $status $(json_field attachment_count)"
    witness_files+=("$hid:$work/witness-all.pdf")
    witness_undo=("reference-files/$hid" "${witness_undo[@]}")
    for entry in "${witness_files[@]}"; do
        hids+=("${entry%%:*}")
        sums="$sums $(sha "${entry#*:}")"
    done
    expect "pkg $previous_version holds a file and a link on each of the six kinds of record from before, the catalog entry, the region, the site, the room, the first circuit and the item with every value, and one file more on all six, and gives back each file byte for byte" \
        "$made $(stored_sums "${hids[@]}" | xargs)" "$wanted 201 200 6$sums"
    witness_lists+=("references /reference-files?limit=1000")
}

# witness_tools: what came with revision 0021, made through the API of the previous
# release for an upgrade to carry: a linked external system, and the ID of the site from
# before in it; how a tool recognizes the first model, by the number of its vendor,
# another spelling of its PID and an SNMP identifier; the time zone of the site; what was
# seen of the hardware of the item with every value, and of the members of the first
# stack; and on the link between the places a second segment of its local exchange, the
# last mile at its Z side, with the interface that it lands on at its A side.
#
# witness_structure runs this where previous_at says that the previous release is at
# revision 0021, after witness_references, so the site, the stack and the circuit are
# there. No release before 0.9.20 can store any of it: the upgrade to 0.9.20 starts from a
# release that could not, and this is for the upgrades after it. The number of the vendor
# is the one reserved for documentation, and every name is invented.
witness_tools() {
    local link exchange vendor portal known device made

    witness_tooled=yes
    api POST /external-systems '{"name": "Upgrade Witness Buildings", "kind": "other", "integration": "linked", "shows_on": ["sites"], "link_template": "https://building.example/detail/{external_id}"}'
    made=$status
    portal=$(json_field hid)
    api POST /external-ids "{\"system_hid\": \"$portal\", \"record_type\": \"site\", \"record_hid\": \"$witness_site\", \"external_id\": \"UW-B-0001\"}"
    made="$made $status"
    known=$(json_field hid)
    api GET "/sites/$witness_site/systems"
    expect "pkg $previous_version holds a linked external system, and the ID of the site from before in it, by which the site has its link" \
        "$made $status $(json '[[s["system"]["name"], [l["url"] for l in s["links"]]] for s in d["items"]]')" \
        '201 201 200 [["Upgrade Witness Buildings", ["https://building.example/detail/UW-B-0001"]]]'

    api GET /vendors
    vendor=$(json '[v["hid"] for v in d["items"] if v["name"] == "Upgrade Witness Networks"][0]')
    # The highest number hirdir takes, far above any that is given out: the one for examples,
    # 32473, is that of a vendor in examples/, which are loaded after the upgrade.
    made="$(said_of "$vendor" vendors '"enterprise_number": 1000000000')"
    made="$made $(said_of "$witness_entry" catalog-entries '"pid_aliases": ["UW-48P-A"], "sys_object_ids": ["1.3.6.1.4.1.1000000000.1.48"]')"
    made="$made $(said_of "$witness_site" sites '"time_zone": "America/Chicago"')"
    made="$made $(said_of "$witness_full" items '"observed_vendor": "Upgrade Witness Networks", "observed_pid": "UW-48P-A", "observed_serial_number": "UWN0000X099", "hardware_observed_at": "2026-11-02T15:00:00Z"')"
    made="$made $(said_of "$witness_stack" device-groups '"observed_members": [{"position": 1, "serial_number": "UWN0000S001", "vendor": "Upgrade Witness Networks", "pid": "UW-48P", "role": "active"}, {"position": 2, "serial_number": "UWN0000S098", "vendor": "Upgrade Witness Networks", "pid": "UW-48P", "role": "member"}], "members_observed_at": "2026-11-02T15:00:00Z"')"
    api GET "/items/$witness_full"
    made="$made $(json '[d["hardware_differs"], d["observed_serial_number"]]')"
    api GET "/device-groups/$witness_stack"
    expect "pkg the vendor from before has its number, its first model another spelling of its PID and an identifier, and the site a time zone; the item with every value is seen with another serial number than its own, and the first stack with another second member than the one on record: each is marked as it differs" \
        "$made $(json '[[m["position"], m["reason"]] for m in d["members_differ"] if m["reason"] == "other"]')" \
        '200 200 200 200 200 [true, "UWN0000X099"] [[2, "other"]]'

    api GET '/circuits?limit=1000'
    link=$(json '[c["hid"] for c in d["items"] if c["name"] == "Upgrade Witness Link"][0]')
    api GET "/circuits/$link"
    exchange=$(json 'd["carriers"][0]["vendor_hid"]')
    device=$(json '[x["hid"] + " " + str(x["row_version"]) for x in d["devices"] if x["side"] == "a"][0]')
    api POST "/circuits/$link/carriers" "{\"vendor_hid\": \"$exchange\", \"role\": \"last_mile\", \"side\": \"z\", \"carrier_circuit_id\": \"UWX-0009\"}"
    made=$status
    api PATCH "/circuits/$link/devices/${device% *}" "{\"row_version\": ${device#* }, \"interface\": \"Gi0/0/1\"}"
    made="$made $status"
    api GET "/circuits/$link"
    expect "pkg the link between the places has a second segment of its local exchange, the last mile at its Z side, and the interface that it lands on at its A side, as it was typed" \
        "$made $(json '[[[c["role"], c["side"], c["carrier_circuit_id"]] for c in d["carriers"]], [x["interface"] for x in d["devices"] if x["side"] == "a"]]')" \
        '201 200 [[["local_exchange", null, "UWX-0001"], ["last_mile", "z", "UWX-0009"]], ["Gi0/0/1"]]'

    witness_undo=("external-ids/$known" "external-systems/$portal" "${witness_undo[@]}")
    witness_lists+=("external-ids /external-ids?limit=1000")
    witness_answers+=("site-links|/sites/$witness_site/systems|[[s[\"system\"][\"name\"], [l[\"url\"] for l in s[\"links\"]]] for s in d[\"items\"]]|the site from before has the link into the system that it has an ID in")
}

# counted_now [QUERY]: what a release counts of a view of the items: items, components,
# managed nodes and the support weight as a number, the estimated value and the annual
# support cost. The first four are in the summary. The money is in the management
# report, and in the summary of a release from before there was one. QUERY is the query
# of both requests, with its question mark.
counted_now() {
    local first
    api GET "/reports/summary${1:-}"
    first=$(json '(lambda t: [t["items"], t["component_count"], t["managed_node_count"], float(t["support_weight"])] + [t[k] for k in ("est_value", "annual_support_cost") if k in t])(d["totals"])')
    if [ "$(json '"est_value" in d["totals"]')" = true ]; then
        echo "$first"
        return 0
    fi
    api GET "/reports/management${1:-}"
    python3 -c 'import json, sys; print(json.dumps(json.loads(sys.argv[1]) + json.loads(sys.argv[2])))' \
        "$first" "$(json '[d["totals"]["est_value"], d["totals"]["annual_support_cost"]]')"
}

# The lists that hold every item, every device group and every address there is: the
# drafts, the archived and the retired too.
every_item='/items?include_archived=true&include_drafts=true&limit=1000'
every_group='/device-groups?include_archived=true&include_drafts=true&limit=1000'
every_address='/addresses?include_archived=true&include_drafts=true&limit=1000'

# witness_kept: keep the inventory as the previous release gives it, to compare with
# later: the items, the history of each, the groups with every membership they have
# had, the first stack as it says of itself, the networks, the addresses, the owners,
# the choices,
# what the items are counted as, and the tables of all of it as the database file has
# them. It runs when everything is made, also what the file of a migration makes.
witness_kept() {
    local hid table entry name path expression held=""
    [ -n "$witness_entry" ] || return 0
    api GET "$every_item"
    keep items
    expect "pkg $previous_version lists the ${#witness_items[@]} items, the draft and the retired one among them" \
        "$status $(json_field total)" "200 ${#witness_items[@]}"
    for hid in "${witness_items[@]}"; do
        api GET "/items/$hid/history?limit=1000"
        keep "history-$hid"
    done
    api GET /choices
    keep choices
    api GET '/owners?limit=1000'
    keep owners
    witness_tables="items vendors catalog_entries owners tags choices"
    if [ "${#witness_groups[@]}" -gt 0 ]; then
        witness_tables="$witness_tables item_replacements device_groups device_group_members networks addresses"
        api GET "$every_group"
        keep device-groups
        expect "pkg and the ${#witness_groups[@]} device groups, the draft among them" \
            "$status $(json_field total)" "200 ${#witness_groups[@]}"
        for hid in "${witness_groups[@]}"; do
            api GET "/device-groups/$hid/members?include_past=true&limit=1000"
            keep "members-$hid"
        done
        api GET "/device-groups/$witness_stack"
        keep stack
        api GET '/networks?limit=1000'
        keep networks
        api GET "$every_address"
        keep addresses
        expect "pkg and the $addresses_made addresses" "$status $(json_field total)" "200 $addresses_made"
        # What the previous release counts, to compare with what the new version counts
        # of the same items: all of them, or the view that the file of a migration
        # names, the cluster, and the stack that is one switch where there is one.
        counted_before=$(counted_now "$counted_view")
        cluster_before=$(counted_now '?filter=group.name:eq:upgrade-cluster')
        if [ -n "$witness_lone" ]; then lone_before=$(counted_now '?filter=group.name:eq:upgrade-lone'); fi
        duplicates_before=$(duplicates 192.0.2.101)
    fi
    # What came after the groups: each list record for record, and each answer that
    # is worked out of the records by what its expression makes of it.
    for entry in "${witness_lists[@]}"; do
        api GET "${entry#* }"
        keep "${entry%% *}"
        held="$held${entry%% *} $(json 'd["total"] if isinstance(d, dict) else len(d)'), "
    done
    for entry in "${witness_answers[@]}"; do
        IFS='|' read -r name path expression _ <<<"$entry"
        api GET "$path"
        answers_before[$name]="$status $(json "$expression")"
    done
    if [ -n "$witness_site" ]; then
        witness_tables="$witness_tables contacts operators regions sites locations contact_assignments owner_members"
        check "pkg and what came after the groups, the records of each list: ${held%, }" test -n "$held"
    fi
    if [ -n "$witness_contracts" ]; then
        witness_tables="$witness_tables agreements contracts contract_coverage purchase_requests purchase_lines external_systems registrations capacity_lines"
    fi
    if [ -n "$witness_renewed" ]; then
        witness_tables="$witness_tables contract_contacts capacity_line_targets capacity_records renewal_alert_views"
    fi
    if [ -n "$witness_circuited" ]; then
        witness_tables="$witness_tables circuits circuit_carriers circuit_costs circuit_devices vendor_contacts circuit_contacts circuit_groups circuit_group_members"
    fi
    if [ -n "$witness_referenced" ]; then
        witness_tables="$witness_tables reference_files reference_attachments"
    fi
    if [ -n "$witness_tooled" ]; then
        witness_tables="$witness_tables external_ids observed_members"
    fi
    # And the tables beside the inventory that the file of a migration names. The
    # tables are named here one by one, and kept_answers is not among them, also where
    # the previous release has it: see "the long reports, worked out ahead".
    witness_tables="$witness_tables${more_tables:+ $more_tables}"
    for table in $witness_tables; do
        columns_before[$table]=$(table_read "$table" columns)
        keys_before[$table]=$(table_read "$table" keys)
        rows_before[$table]=$(table_rows "$table" "$(table_columns "$table")")
        # Where a file says that rows of the table are meant to change, that rows may
        # be added to it, or that columns are dropped from it, the others are kept by
        # themselves as well, in the columns that are to be left.
        if [ -n "${rows_apart[$table]:-}${may_add[$table]:-}${gone_columns[$table]:-}$unwritten" ]; then
            rest_of[$table]=$(table_read "$table" hids "${rows_apart[$table]:-}")
            rest_before[$table]=$(table_rows "$table" "$(columns_left "$table")" "${rest_of[$table]}")
        fi
    done
    check "pkg and its items table is read from the database file: $(printf '%s\n' "${columns_before[items]}" | wc -l) columns, $(printf '%s\n' "${keys_before[items]}" | wc -l) indexes and foreign keys, ${rows_before[items]%% *} rows" \
        test "${rows_before[items]%% *}" = "${#witness_items[@]}"
    if [ "${#witness_groups[@]}" -gt 0 ]; then
        expect "pkg and so are the tables of the replacements, the groups, their members, the networks and the addresses: their rows" \
            "${rows_before[item_replacements]%% *} ${rows_before[device_groups]%% *} ${rows_before[device_group_members]%% *} ${rows_before[networks]%% *} ${rows_before[addresses]%% *}" \
            "$replacements_made ${#witness_groups[@]} $members_made 2 $addresses_made"
    fi
}

# meant_in HOW LIST: the fields of the records of a list that the comparison passes
# over, because the file of a migration or of a release says that they are meant to
# change. Only the new version changes anything: where the previous release serves
# again, HOW is exact and nothing is passed over.
meant_in() {
    if [ "$1" != exact ]; then printf '%s' "${meant[$2]:-}"; fi
}

# how_of HOW LIST: how the records of a list are compared with those that were kept:
# as HOW has it, and on the new version with records beside them let be, where a file
# says that the new version may add some, and while a migration of the upgrade has no
# file to say what it adds.
how_of() {
    if [ "$1" != exact ] && [ -n "${may_add[$2]:-}$unwritten" ]; then
        printf '%s more' "$1"
    else
        printf '%s' "$1"
    fi
}

# but_for HOW LIST: the words that say either in the line of that comparison.
but_for() {
    if [ -n "$(meant_in "$1" "$2")" ]; then
        printf ', but for what is meant to change, which is looked at by itself'
    fi
    case $(how_of "$1" "$2") in
        *more) printf ', beside what the new version may have added' ;;
    esac
}

# as_before NOW BEFORE: an answer that is worked out of the records, as the new version
# gave it, NOW, shown in the shape of the one that was kept, BEFORE: each is a status
# and what json printed. A newer version may give an answer more fields, as it may a
# record: a field that the kept answer has not is left out, also within what it holds,
# so that the coverage report may count a section more, and the rest is shown as it is.
as_before() {
    python3 -c '
import json, sys

def split(text):
    status, _, rest = text.partition(" ")
    try:
        return status, json.loads(rest)
    except ValueError:
        return status, None

def shaped(now, was):
    if isinstance(now, dict) and isinstance(was, dict):
        return {key: shaped(value, was[key]) for key, value in now.items() if key in was}
    if isinstance(now, list) and isinstance(was, list) and len(now) == len(was):
        return [shaped(*pair) for pair in zip(now, was)]
    return now

status, now = split(sys.argv[1])
_, was = split(sys.argv[2])
if isinstance(now, (dict, list)):
    print(status, json.dumps(shaped(now, was), sort_keys=True))
else:
    print(sys.argv[1])' "$1" "$2"
}

# witness_carried HOW WHEN: the items and the history of each, the groups, their
# memberships, the networks, the addresses, the owners and the choices are as witness_kept found
# them. HOW is "fields" on the new version, which may give a record more fields, and
# "exact" where the previous release serves again. WHEN begins the lines.
#
# What the new version is meant to change, or to say differently of what it holds, is
# passed over in "fields" by name, as the file of its migration or of its release has
# it in $meant, and that file then looks at it by itself, in its changed_ function.
witness_carried() {
    local how=$1 when=$2 hid found differing="" entry name path expression words listed=""
    [ -n "$witness_entry" ] || return 0
    api GET "$every_item"
    expect "pkg $when every item from before is as it was, field for field and at the row_version it had (${#witness_items[@]} items)$(but_for "$how" items)" \
        "$status $(unchanged items "$(how_of "$how" items)" "$(meant_in "$how" items)")" "200 same"
    for hid in "${witness_items[@]}"; do
        api GET "/items/$hid/history?limit=1000"
        found=$(unchanged "history-$hid" "$how")
        [ "$found" = same ] || differing="$differing$hid: $found. "
    done
    expect "pkg $when the history of each is as it was, event for event" "$differing" ""
    if [ "${#witness_groups[@]}" -gt 0 ]; then
        api GET "$every_group"
        expect "pkg $when every device group is as it was, field for field and at the row_version it had (${#witness_groups[@]} groups)$(but_for "$how" device-groups)" \
            "$status $(unchanged device-groups "$(how_of "$how" device-groups)" "$(meant_in "$how" device-groups)")" "200 same"
        differing=""
        for hid in "${witness_groups[@]}"; do
            api GET "/device-groups/$hid/members?include_past=true&limit=1000"
            found=$(unchanged "members-$hid" "$(how_of "$how" members)" "$(meant_in "$how" members)")
            [ "$found" = same ] || differing="$differing$hid: $found. "
        done
        expect "pkg $when every membership of each is as it was, those that were ended too, with the day they ended$(but_for "$how" members)" "$differing" ""
        api GET "/device-groups/$witness_stack"
        expect "pkg $when the first stack says of itself what it said: its serial number and where that is from, its master, its members, and whatever else $previous_version said of it$(but_for "$how" stack)" \
            "$status $(unchanged stack "$how" "$(meant_in "$how" stack)")" "200 same"
        api GET '/networks?limit=1000'
        found=$(unchanged networks "$(how_of "$how" networks)" "$(meant_in "$how" networks)")
        api GET "$every_address"
        expect "pkg $when the two networks and the $addresses_made addresses are as they were$(but_for "$how" networks)$(but_for "$how" addresses)" \
            "$found $status $(unchanged addresses "$(how_of "$how" addresses)" "$(meant_in "$how" addresses)")" "same 200 same"
    fi
    if [ "${#witness_lists[@]}" -gt 0 ]; then
        differing=""
        for entry in "${witness_lists[@]}"; do
            name=${entry%% *}
            api GET "${entry#* }"
            found=$(unchanged "$name" "$(how_of "$how" "$name")" "$(meant_in "$how" "$name")")
            [ "$found" = same ] || differing="$differing$name: $status $found. "
            listed="${listed:+$listed, }$name"
        done
        expect "pkg $when every record of what came after the groups is as it was, field for field and at the row_version it had, the drafts and the retired among them: $listed" \
            "$differing" ""
        if [ "${#witness_files[@]}" -gt 0 ]; then
            hid=""
            found=""
            for entry in "${witness_files[@]}"; do
                hid="$hid ${entry%%:*}"
                found="$found $(sha "${entry#*:}")"
            done
            # shellcheck disable=SC2086  # The HIDs are words of their own.
            expect "pkg $when the content of each of the ${#witness_files[@]} files from before comes back from the store byte for byte" \
                "$(stored_sums $hid | xargs)" "${found# }"
        fi
        for entry in "${witness_answers[@]}"; do
            IFS='|' read -r name path expression words <<<"$entry"
            api GET "$path"
            found="$status $(json "$expression")"
            if [ "$how" != exact ]; then found=$(as_before "$found" "${answers_before[$name]}"); fi
            expect "pkg $when $words" "$found" "${answers_before[$name]}"
        done
    fi
    api GET '/owners?limit=1000'
    expect "pkg $when every owner is the record it was$(but_for "$how" owners)" \
        "$status $(unchanged owners "$(how_of "$how" owners)" "$(meant_in "$how" owners)")" "200 same"
    api GET /choices
    case $(how_of "$how" choices) in
        *more)
            expect "pkg $when every choice from before is the record it was, those of the site's own and the labels of the site's among them$(but_for "$how" choices)" \
                "$status $(unchanged choices "$how more" "$(meant_in "$how" choices)")" "200 same"
            ;;
        *)
            expect "pkg $when every choice is the record it was, those of the site's own and the labels of the site's among them, and no choice is added$(but_for "$how" choices)" \
                "$status $(unchanged choices "$how" "$(meant_in "$how" choices)")" "200 same"
            ;;
    esac
    if [ "$how" != exact ]; then particular changed "$when"; fi
}

# columns_then TABLE: the names of the columns that the table had when witness_kept
# read it.
columns_then() { printf '%s\n' "${columns_before[$1]}" | cut -d' ' -f1 | xargs; }

# columns_left TABLE: the names of the columns that the table had when witness_kept read
# it and that the migrations of the upgrade do not drop, on one line. The rows that are
# kept are compared in these.
columns_left() {
    local name left=""
    for name in $(columns_then "$1"); do
        case " ${gone_columns[$1]:-} " in *" $name "*) ;; *) left="$left $name" ;; esac
    done
    printf '%s' "${left# }"
}

# columns_meant TABLE: the columns that a table is to have after the migrations of the
# upgrade, as table_read columns prints them: those it had and that the files do not
# say are dropped, in their places, each under its new name where the files say that it
# is renamed, and as the files say that it is declared now where they say it is
# declared otherwise, and after them those that the files say are added.
columns_meant() {
    python3 -c '
import sys
before, altered, added, renamed = (text.splitlines() for text in sys.argv[1:5])
gone = set(sys.argv[5].split())
named = dict(line.split() for line in renamed if line)
now = {line.split(" ", 1)[0]: line for line in altered if line}

def under(line):
    name, _, rest = line.partition(" ")
    return f"{named.get(name, name)} {rest}"

kept = [under(line) for line in before if line.split(" ", 1)[0] not in gone]
print("\n".join([now.get(line.split(" ", 1)[0], line) for line in kept] + [line for line in added if line]))' \
        "${columns_before[$1]}" "${altered_columns[$1]:-}" "${new_columns[$1]:-}" "${renamed_columns[$1]:-}" "${gone_columns[$1]:-}"
}

# columns_now TABLE "COLUMN ...": the names of those columns of a table as the migrations
# of the upgrade leave it, on one line and in their order: each that the files say is
# renamed by its new name, and the others as they are. The rows of the table after the
# upgrade are read in these, to be compared with what they held in the columns named.
columns_now() {
    python3 -c '
import sys
named = dict(line.split() for line in sys.argv[1].splitlines() if line)
print(" ".join(named.get(name, name) for name in sys.argv[2].split()))' "${renamed_columns[$1]:-}" "$2"
}

# keys_meant TABLE: the indexes, uniquenesses and foreign keys that the table is to have
# after the upgrade, as table_read keys prints them: those it had and that the files do
# not say are dropped, and those that the files say are added, in table_read's order. A
# key that a file says is dropped and that the table did not have is printed as such,
# so that the comparison fails on it.
keys_meant() {
    python3 -c '
import sys
before, gone, added = ([line for line in text.splitlines() if line] for text in sys.argv[1:4])
missing = []
for line in gone:
    if line in before:
        before.remove(line)
    else:
        missing.append(f"never there: {line}")
print("\n".join(sorted(before + added) + missing))' \
        "${keys_before[$1]}" "${gone_keys[$1]:-}" "${new_keys[$1]:-}"
}

# every_line_in BEFORE NOW: whether every line of the first text is a line of the second.
every_line_in() {
    python3 -c '
import sys
sys.exit(0 if set(sys.argv[1].splitlines()) <= set(sys.argv[2].splitlines()) else 1)' "$1" "$2"
}

# tables_carried WHEN [migrated]: every table of the inventory, read from the database
# file, is as witness_kept found it.
#
# With nothing more said, each has the columns, the indexes, uniquenesses and foreign
# keys, and the rows it had: for an upgrade with no migration, which changes nothing
# that is held, and where the previous release serves again.
#
# With "migrated", each has every column it had, as it was, but for those that the files
# of the migrations say are dropped, each that they say is renamed under its new name,
# and after them those that the files say are added, and no other; the indexes,
# uniquenesses and foreign keys likewise, those that the files say are dropped gone and
# those they say are added there; and every row holds
# what it held in the columns it had and keeps, but for the rows that a file says are
# meant to change. While a migration of the upgrade
# has no file, nobody has said what is added: what a table had must then still be
# there, its rows too, and what is there beside it is not looked at.
tables_carried() {
    local when=$1 how=${2:-exact} table differing="" columns keys added

    if [ "$how" = exact ]; then
        for table in $witness_tables; do
            [ "$(table_read "$table" columns)" = "${columns_before[$table]}" ] || differing="$differing$table: columns. "
            [ "$(table_read "$table" keys)" = "${keys_before[$table]}" ] || differing="$differing$table: keys. "
            [ "$(table_rows "$table" "$(columns_then "$table")")" = "${rows_before[$table]}" ] || differing="$differing$table: rows. "
        done
        expect "pkg $when every table of the inventory has the columns, the indexes, uniquenesses and foreign keys, and the rows it had, each row as it was: $(echo "$witness_tables" | wc -w) tables ($witness_tables)" \
            "$differing" ""
        return 0
    fi
    for table in $witness_tables; do
        differing=""
        added=""
        columns=$(table_read "$table" columns)
        keys=$(table_read "$table" keys)
        if [ -n "$unwritten" ]; then
            every_line_in "${columns_before[$table]}" "$columns" || differing="${differing}columns. "
            every_line_in "${keys_before[$table]}" "$keys" || differing="${differing}keys. "
            added=", and whatever migration ${unwritten// /, }, which has no file yet, adds to them"
        else
            if [ -n "${new_columns[$table]:-}${altered_columns[$table]:-}${gone_columns[$table]:-}${renamed_columns[$table]:-}" ]; then
                [ "$columns" = "$(columns_meant "$table")" ] || differing="${differing}columns. "
                if [ -n "${gone_columns[$table]:-}" ]; then
                    added=", but for $(echo "${gone_columns[$table]}" | xargs | sed 's/ /, /g'), which the migration drops"
                fi
                if [ -n "${renamed_columns[$table]:-}" ]; then
                    added="$added, but for $(printf '%s\n' "${renamed_columns[$table]}" | sed '/^$/d; s/ / as /' | paste -sd, - | sed 's/,/, /g'), which the migration renames, each in its place and holding what it held"
                fi
                if [ -n "${altered_columns[$table]:-}" ]; then
                    added="$added, but for $(printf '%s\n' "${altered_columns[$table]}" | cut -d' ' -f1 | xargs | sed 's/ /, /g'), which the migration declares as it says"
                fi
                if [ -n "${new_columns[$table]:-}" ]; then
                    added="$added, and after its columns $(printf '%s\n' "${new_columns[$table]}" | cut -d' ' -f1 | xargs | sed 's/ /, /g')"
                fi
            else
                [ "$columns" = "${columns_before[$table]}" ] || differing="${differing}columns. "
            fi
            if [ -n "${new_keys[$table]:-}${gone_keys[$table]:-}" ]; then
                [ "$keys" = "$(keys_meant "$table")" ] || differing="${differing}keys. "
                if [ -n "${gone_keys[$table]:-}" ]; then
                    added="$added, but for $(printf '%s\n' "${gone_keys[$table]}" | wc -l) of its keys, which the migration drops"
                fi
                if [ -n "${new_keys[$table]:-}" ]; then
                    added="$added, and with its keys $(printf '%s\n' "${new_keys[$table]}" | wc -l) more"
                fi
            else
                [ "$keys" = "${keys_before[$table]}" ] || differing="${differing}keys. "
            fi
        fi
        if [ -n "${rest_of[$table]+kept}" ]; then
            [ "$(table_rows "$table" "$(columns_now "$table" "$(columns_left "$table")")" "${rest_of[$table]}")" = "${rest_before[$table]}" ] || differing="${differing}rows. "
            if [ -n "${rows_apart[$table]:-}" ]; then
                added="$added; the rows that are meant to change are left out, and looked at by themselves"
            fi
            if [ -n "${may_add[$table]:-}" ]; then
                added="$added; the migration may add rows beside them"
            elif [ -z "$unwritten" ] && [ "$(table_rows "$table" hid | cut -d' ' -f1)" != "${rows_before[$table]%% *}" ]; then
                differing="${differing}rows added or gone. "
            fi
        else
            [ "$(table_rows "$table" "$(columns_now "$table" "$(columns_then "$table")")")" = "${rows_before[$table]}" ] || differing="${differing}rows. "
        fi
        expect "pkg $when the $table table has the columns and the indexes, uniquenesses and foreign keys it had, each as it was, and every row of it holds what it held in those columns (${rows_before[$table]%% *} rows)$added" \
            "$differing" ""
    done
}

# carried_inventory: what the upgrade to this version did with the inventory of the
# previous release, by the API and by the database file. Where there is no migration,
# the schema stays where it was and nothing that is held is changed. Where there is
# one, what it adds and what it is meant to change is what its file says, and the rest
# must be as it was.
carried_inventory() {
    local full how=exact
    if migrating; then how=migrated; fi
    witness_carried fields "after the upgrade,"
    tables_carried "after the upgrade," "$how"

    # The uniquenesses are tried as well as read: a duplicate must still be refused.
    api GET "/items/$witness_full"
    full="$(json '[d["catalog_entry_hid"], d["serial_number"], d["asset_tag"]]')"
    api POST /items "{\"catalog_entry_hid\": \"$witness_entry\", \"serial_number\": \"uwn0000x002\"}"
    expect "pkg the serial number is still unique within a model: a second UWN0000X002 of UW-48P, written in lower case, is refused" \
        "$full $status $(json 'd["errors"][0]["field"]')" "[\"$witness_entry\", \"UWN0000X002\", \"UW-AT-0002\"] 409 serial_number"
    api POST /items '{"asset_tag": "uw-at-0003", "name": "Upgrade witness, a second draft"}'
    expect "pkg and the asset tag among all items: a second UW-AT-0003, which the draft has, is refused" \
        "$status $(json 'd["errors"][0]["field"]')" "409 asset_tag"
    if [ "${#witness_groups[@]}" -gt 0 ]; then
        api POST /device-groups '{"type": "custom", "name": "UPGRADE-STACK"}'
        expect "pkg and the name of a group: a second upgrade-stack, written in capitals, is refused" \
            "$status $(json 'd["errors"][0]["field"]')" "409 name"

        expect "pkg the inventory is counted as $previous_version counted it: items, components, managed nodes, support weight, value and cost ($counted_before)${counted_view:+, but for the items that are meant to be counted otherwise, which are looked at by themselves}" \
            "$(counted_now "$counted_view")" "$counted_before"
        if [ -n "$witness_lone" ]; then
            expect "pkg and so are the cluster, by how it is managed, and the stack that is one switch alone, with no discount" \
                "$(counted_now '?filter=group.name:eq:upgrade-cluster') $(counted_now '?filter=group.name:eq:upgrade-lone')" \
                "$cluster_before $lone_before"
        else
            expect "pkg and so is the cluster, by how it is managed" \
                "$(counted_now '?filter=group.name:eq:upgrade-cluster')" "$cluster_before"
        fi
        expect "pkg GET /reports/duplicates lists the address that is twice under one network as it did" \
            "$(duplicates 192.0.2.101)" "$duplicates_before"
    fi
    # What was carried over, which is the inventory most like a site's that this test
    # has, exported whole by the new version, every table of it, loads back as nothing to
    # change, before anything is written to it.
    loads_back "after the upgrade, of what was carried over:"
    # Last, what is new is tried on what was carried over, by the files that have it.
    particular after
}

# witness_undone: take out again, with the new version, what witness_places,
# witness_money, witness_renewals, witness_circuits, witness_references and witness_tools made, so that
# the rest of the upgrade pass starts from lists, a tree and reports as empty as those of
# a new installation. The items and the groups are retired by then. Nothing is deleted
# but what the API removes outright, an assignment, a person of an owner, a contact that
# a contract, a vendor or a circuit names, the ID of a record in another system, and a
# reference, which is erased with its content first: a capacity line, an external system, a
# contract, an agreement, a circuit, a circuit group, an operator, a contact and a place
# are retired, a registration is marked as removed, a coverage is ended with a day, a
# purchase request is cancelled, and a setting is returned to its default. A circuit is
# retired before the places of its sides, which are not retired while it is not.
witness_undone() {
    local entry made="" wanted="" day row linked
    day=$(day_from_today -30)
    if [ -n "$witness_contracts" ]; then
        api GET '/capacity-lines?include_drafts=true&limit=1000'
        for entry in $(json '" ".join(x["hid"] + ":" + str(x["row_version"]) for x in d["items"])'); do
            api POST "/capacity-lines/${entry%:*}/retire" "{\"row_version\": ${entry#*:}}"
            made="$made$status "
            wanted="${wanted}200 "
        done
        api GET '/registrations?limit=1000'
        for entry in $(json '" ".join(x["hid"] + ":" + str(x["row_version"]) for x in d["items"] if x["status"] != "removed")'); do
            api PATCH "/registrations/${entry%:*}" "{\"row_version\": ${entry#*:}, \"status\": \"removed\"}"
            made="$made$status "
            wanted="${wanted}200 "
        done
        api GET '/contract-coverage?limit=1000'
        for entry in $(json '" ".join(x["contract_hid"] + "/coverage/" + x["hid"] + ":" + str(x["row_version"]) for x in d["items"] if x["in_force"] or x["left_service"])'); do
            api PATCH "/contracts/${entry%:*}" "{\"row_version\": ${entry#*:}, \"ends_on\": \"$day\", \"left_service\": false}"
            made="$made$status "
            wanted="${wanted}200 "
        done
        api GET '/purchase-requests?limit=1000'
        for entry in $(json '" ".join(x["hid"] + ":" + str(x["row_version"]) for x in d["items"] if x["status"] != "cancelled")'); do
            api PATCH "/purchase-requests/${entry%:*}" "{\"row_version\": ${entry#*:}, \"status\": \"cancelled\"}"
            made="$made$status "
            wanted="${wanted}200 "
        done
    fi
    for entry in "${witness_undo[@]}"; do
        case $entry in
            # A reference is erased outright, with its content (P-160).
            contact-assignments/* | owners/*/members/* | */contacts/* | reference-files/* | external-ids/*)
                api DELETE "/$entry"
                wanted="${wanted}204 "
                ;;
            settings/*)
                put_setting "${entry#settings/}" null >/dev/null
                wanted="${wanted}200 "
                ;;
            contacts/* | operators/*)
                # From 0.9.14 the retirement of a contact or an operator says what
                # becomes of each linked record that is not retired (P-297): each is
                # kept. The operators are retired before the contacts behind them.
                api GET "/$entry"
                row=$(json_field row_version)
                linked=""
                if dpkg --compare-versions "$version" ge 0.9.14; then linked=", \"linked\": $(linked_kept "$entry")"; fi
                api POST "/$entry/retire" "{\"row_version\": $row$linked}"
                wanted="${wanted}200 "
                ;;
            *)
                api GET "/$entry"
                api POST "/$entry/retire" "{\"row_version\": $(json_field row_version)}"
                wanted="${wanted}200 "
                ;;
        esac
        made="$made$status "
    done
    api GET /geography/tree
    expect "pkg what came after the groups is taken out again with $version, $(echo "$wanted" | wc -w) records: whatever references there were are erased, the assignments, the people of the owner and whatever contacts the agreements, the contracts, the vendors and the circuits named and whatever IDs in other systems there were are removed, the operators, the contacts and the places are retired, whatever there was of capacity lines, registrations, coverage, purchase requests, external systems, contracts, agreements, circuits and circuit groups is retired, marked as removed, ended or cancelled, and whatever weights were set are blank again; the tree of places is empty" \
        "$made$status $(json 'd["roots"]')" "${wanted}200 []"
}

previous_release() {
    local engineer_hid group_hid held

    section "the previous release, $previous_version, with accounts and a changed configuration"
    previous_package
    pair_said
    install_previous

    # What an operator does to the conffiles: another prefix, which hirdir-setup writes
    # into the nginx snippet, and a value changed in the configuration file.
    prefix=/before-upgrade
    if inside hirdir-setup --self-signed --prefix "$prefix" --yes >"$work/setup-previous.log" 2>&1; then
        pass "pkg hirdir-setup of $previous_version puts it under $prefix/"
    else
        fail "pkg hirdir-setup of $previous_version puts it under $prefix/"
        cat "$work/setup-previous.log"
    fi
    inside sed -i 's/^# session_hours = 12$/session_hours = 11/' /etc/hirdir/config.toml
    check "pkg the configuration file is edited: session_hours = 11" \
        inside grep -qx 'session_hours = 11' /etc/hirdir/config.toml
    inside systemctl restart hirdir.service || true
    if wait_ready; then
        pass "pkg $previous_version answers through nginx under $prefix/"
    else
        fail "pkg $previous_version answers through nginx under $prefix/ (got $status)"
    fi

    create_user upgrade-admin
    old_admin_code=$code
    check "pkg an Admin is created with $previous_version" test -n "$old_admin_code"
    sign_in upgrade-admin "$old_admin_code"
    expect "pkg that Admin signs in, and the session lasts the 11 hours of the edited configuration" \
        "$status $(session_hours)" "200 11.0"
    old_session=$token

    # From 0.9.3 a person is a contact, made with the user, and a user takes no display
    # name of its own (P-172); a release before it took one.
    if dpkg --compare-versions "$previous_version" ge 0.9.3; then
        person='"contact": {"name": "An engineer of the upgrade test"}'
    else
        person='"display_name": "An engineer of the upgrade test"'
    fi
    api POST /user-groups '{"name": "Network Engineering", "description": "Made before the upgrade"}'
    expect "pkg a user group is created" "$status" 201
    group_hid=$(json_field hid)
    api POST /role-grants "{\"role\": \"inventory\", \"group_hid\": \"$group_hid\"}"
    expect "pkg the Inventory role is granted to the group" "$status" 201
    # From 0.9.15 a person is made with a role, of its own or through a group (P-299),
    # and from 0.9.13 New user puts the person in its groups (P-283): the engineer is
    # made in the group, whose role it holds. The membership put again changes nothing.
    if dpkg --compare-versions "$previous_version" ge 0.9.13; then
        person="$person, \"group_hids\": [\"$group_hid\"]"
    fi
    api POST /users "{\"username\": \"upgrade-engineer\", $person}"
    expect "pkg a second user is created" "$status" 201
    engineer_hid=$(json 'd["user"]["hid"]')
    engineer_code=$(json 'd["access_code"]')
    api PUT "/user-groups/$group_hid/members/$engineer_hid"
    expect "pkg the second user is put in the group" "$status" 204
    # From 0.9.17 an account is made of a kind, where it was a service account or not
    # (P-316), and is_service_account is refused as a field the API does not know.
    if dpkg --compare-versions "$previous_version" ge 0.9.17; then
        api POST /users '{"username": "upgrade-robot", "kind": "service", "role": "viewer"}'
    else
        api POST /users '{"username": "upgrade-robot", "is_service_account": true, "role": "viewer"}'
    fi
    expect "pkg a service account is created with the View-only role" "$status" 201
    robot_hid=$(json 'd["user"]["hid"]')
    api POST "/users/$robot_hid/service-tokens" '{"name": "nightly export"}'
    expect "pkg a service token is created for it" "$status" 201
    service_secret=$(json_field secret)

    # A previous release that already keeps the inventory is given some to carry over,
    # and with it what the files of this pair make for their migration or release.
    witness_inventory
    particular before

    sign_in upgrade-engineer not-the-access-code
    expect "pkg a wrong access code is refused" "$status" 401
    sign_in upgrade-engineer "$engineer_code"
    api GET /auth/me
    expect "pkg the second user signs in and holds Inventory through the group" \
        "$status $(json_field role)" "200 inventory"
    token=$service_secret
    api GET /auth/me
    expect "pkg the service token authenticates as the service account" \
        "$status $(json_field username) $(json_field role)" "200 upgrade-robot viewer"

    # Everything as it is now, read with the session that is kept in hand. The retired
    # users too, from 0.9.14, where a file of the pair makes one: the list leaves them
    # out unless they are asked for, and a release before knows no such question.
    token=$old_session
    api GET '/users?retired=yes&limit=1000'
    keep users
    users_before=$(json 'len(d["items"])')
    api GET /user-groups
    keep groups
    held="$users_before users, $(json 'len(d)') groups, Network Engineering with $(json '[g["member_count"] for g in d if g["name"] == "Network Engineering"]') member"
    api GET /role-grants
    keep grants
    held="$held, $(json 'len(d)') role grants"
    api GET "/users/$robot_hid/service-tokens"
    keep tokens
    held="$held, $(json 'len(d)') service token"
    api GET '/audit-events?limit=1000'
    keep events
    events_before=$(json 'd["total"]')
    expect "pkg $previous_version now holds the accounts, the group, the grants and the token$([ "$((users_made + groups_made + grants_made))" -gt 0 ] && echo ", and the $users_made users, $groups_made groups and $grants_made grants that the files of this pair made")" \
        "$held" "$((3 + users_made)) users, $((1 + groups_made)) groups, Network Engineering with [1] member, $((3 + grants_made)) role grants, 1 service token"
    check "pkg and an audit event for each thing done ($events_before events)" test "$events_before" -ge 10
    if [ -n "$witness_entry" ]; then
        api GET /vendors
        keep vendors
    fi
    witness_kept
    # A previous release whose snippet sets no limit leaves nginx at its own, a megabyte.
    # The same file is sent again after the upgrade, when nginx must let it through.
    if ! grep -q client_max_body_size < <(shipped_snippet "$previous"); then
        large_file "$work/large-upgraded.csv" "Upgrade Witness Networks" UW-48P
        send "/imports/preview?entity=items&file_name=large-upgraded.csv" "$work/large-upgraded.csv"
        expect "pkg behind the nginx snippet of $previous_version a file of $(megabytes "$work/large-upgraded.csv") is refused by nginx, with its 413 page" \
            "$status $(header content-type)" "413 text/html"
    fi
    conffiles_before=$(conffiles)
    settings_file >"$work/settings-before.toml"
    tables_then=$(sqlite_value /var/lib/hirdir/hirdir.db "SELECT count(*) FROM sqlite_master WHERE type = 'table'")
    schema_then=$(schema_sum /var/lib/hirdir/hirdir.db)
    events_then=$(table_rows audit_events "$(table_columns audit_events)")
    events_hids_then=$(table_read audit_events hids)
}

upgrade() {
    local backup renewed created name line put_in="" missing="" unsaid=""

    section "apt upgrades $previous_version to $version"
    upgrade_days=$(date -u +%F)
    if apt_get install /srv/debs/hirdir-new.deb; then
        upgrade_days="$upgrade_days $(date -u +%F)"
        pass "pkg apt upgrades hirdir $previous_version to $version"
    else
        fail "pkg apt upgrades hirdir $previous_version to $version"
        tail -n 30 "$work/apt.log"
    fi
    cp "$work/apt.log" "$work/install.log"
    # Read before anything is asked of the new version: a sign-in is an event too.
    if ! migrating || [ -n "$writes_no_event$upgrade_events" ]; then no_event_written "$events_then" "$events_hids_then"; fi
    expect "pkg the installed version is $version" "$(installed_version)" "$version"

    backup=$(sed -n 's/^hirdir: the database as it was before this upgrade is kept at //p' "$work/install.log")
    check "pkg the upgrade says where it kept a backup of the database (${backup:-nowhere})" test -n "$backup"
    check "pkg that backup exists" inside test -s "${backup:-/nonexistent}"
    expect "pkg the backup holds the database as it was before the upgrade: its schema is at revision $revision_before" \
        "$(sqlite_value "${backup:-/nonexistent}" 'SELECT version_num FROM alembic_version')" "$revision_before"
    expect "pkg the backup holds the $users_before users" \
        "$(sqlite_value "${backup:-/nonexistent}" 'SELECT count(*) FROM users')" "$users_before"
    expect "pkg the backup belongs to hirdir and is its alone" \
        "$(inside stat -c '%a %U' "${backup:-/nonexistent}" 2>&1)" "600 hirdir"
    check "pkg the upgrade prints no first-install hints" \
        bash -c "! grep -q 'hirdir admin create-user' '$work/install.log'"
    check "pkg the upgrade prints no warning that a unit file changed on disk" \
        bash -c "! grep -q 'daemon-reload' '$work/install.log'"
    expect "pkg the conffile of the nginx upstream is as the operator left it, and dpkg left no second copy of it, of the settings file or of the nginx snippet" \
        "$(conffiles | sha256sum)" "$(printf '%s\n' "$conffiles_before" | sha256sum)"

    # The settings file is no conffile either, and the operator edited it. Where
    # $version has a setting that $previous_version had not, dpkg would have stopped
    # this upgrade to ask: the package puts the new setting into the file, commented
    # out at its default, and changes nothing that was there. Which settings those are
    # is read from the two packages. Where the new version has none that the previous
    # one had not, the file is left as it is.
    new_settings >"$work/new-settings.txt"
    if [ -s "$work/new-settings.txt" ]; then
        expect "pkg the settings file holds every line the operator had, each as it was and in its order, with the new settings put in among them" \
            "$(settings_kept "$work/settings-before.toml")" "kept more"
        while IFS=$'\t' read -r name line; do
            grep -qxF -- "$line" "$work/settings-now.toml" || missing="$missing$name "
            case $name in "["*) continue ;; esac
            put_in="${put_in:+$put_in, }$name"
            grep -q "^hirdir: /etc/hirdir/config.toml has the new settings of this version.*[ ,]${name}[,.].*Nothing you set was changed" "$work/install.log" ||
                unsaid="$unsaid$name "
        done <"$work/new-settings.txt"
        expect "pkg the value the operator set is still set, and every setting that $version has and $previous_version had not is there, commented out at its default, under its heading ($put_in)" \
            "$(inside grep -cx 'session_hours = 11' /etc/hirdir/config.toml 2>&1) $missing" "1 "
        expect "pkg the file as it was is kept beside it" \
            "$(inside bash -c 'cat /etc/hirdir/config.toml.*.bak | sha256sum' 2>&1)" "$(sha256sum <"$work/settings-before.toml")"
        expect "pkg the upgrade says which settings it put in, each by its name, and that nothing the operator set was changed" \
            "$unsaid" ""
    else
        expect "pkg $version has no setting that $previous_version had not, and the file is as the operator left it, with no copy made beside it" \
            "$(settings_kept "$work/settings-before.toml") $(inside ls /etc/hirdir 2>&1 | grep -c '\.bak$')" "kept same 0"
        check "pkg and the upgrade says nothing of the settings file" \
            bash -c "! grep -q '/etc/hirdir/config.toml' '$work/install.log'"
    fi
    expect "pkg run again, hirdir-setup --settings finds nothing to change" \
        "$(inside hirdir-setup --settings --yes 2>&1)" \
        "Nothing to change: /etc/hirdir/config.toml has every setting of this version of hirdir."
    # From 0.7.0 the application writes a complete file of its own (D-187): from the
    # file the operator edited, it sets what that file sets, and nothing else.
    if inside hirdir admin config --help >/dev/null 2>&1; then
        expect "pkg hirdir admin config --current writes a complete file that sets what the one the operator edited sets, session_hours = 11, and nothing else, with every other key of this version commented out at its default" \
            "$(inside bash -c 'hirdir admin config --current | /opt/hirdir/python/bin/python3 -I -c "import json, sys, tomllib; print(json.dumps({k: v for k, v in tomllib.loads(sys.stdin.read()).items() if v}))"; hirdir admin config --current | grep -c "^# [a-z_]* = "; hirdir admin config | grep -c "^# [a-z_]* = "' 2>&1 | xargs)" \
            "{access: {session_hours: 11}} $(($(shipped_settings "$deb" | grep -c '^# [a-z_]* = ') - 1)) $(shipped_settings "$deb" | grep -c '^# [a-z_]* = ')"
    fi

    # The nginx snippet is no conffile, because hirdir-setup writes the prefix into it:
    # dpkg would have stopped this upgrade to ask about it. The package writes it again
    # as the new version ships it, keeps the prefix, and has nginx reload.
    expect "pkg the nginx snippet is the one $version ships, in all but its prefix" \
        "$(snippet_body | sha256sum)" "$(shipped_snippet "$deb" | grep -v '# prefix$' | sha256sum)"
    expect "pkg and its three prefix lines still say $prefix, as the operator had it" \
        "$(inside grep -c "$prefix.*# prefix\$" /etc/nginx/snippets/hirdir.conf 2>&1)" 3
    renewed="hirdir: /etc/nginx/snippets/hirdir.conf is now as this version of hirdir ships it, for $prefix/. nginx was reloaded."
    if [ "$(shipped_snippet "$previous" | sha256sum)" != "$(shipped_snippet "$deb" | sha256sum)" ]; then
        check "pkg the upgrade says that it wrote the snippet again, for $prefix/, and that nginx was reloaded" \
            grep -qxF "$renewed" "$work/install.log"
    else
        check "pkg $version ships the snippet $previous_version did, and the upgrade says nothing of it" \
            bash -c "! grep -q 'snippets/hirdir.conf' '$work/install.log'"
    fi
    check "pkg nginx accepts its configuration" inside nginx -t
    expect "pkg hirdir-setup --renew finds nothing left to change" "$(inside hirdir-setup --renew --yes 2>&1)" \
        "Nothing to change: /etc/nginx/snippets/hirdir.conf is as this version of hirdir ships it, for $prefix/"

    if ! migrating; then
        expect "pkg hirdir admin check: the schema is at revision $head, where it was, because $version has no migration after it" \
            "$(inside hirdir admin check 2>&1 | sed -n 's/^schema revision: *//p')" "$head (this version expects $head)"
    else
        expect "pkg hirdir admin check: $crossing brought the schema from $revision_before to $head" \
            "$(inside hirdir admin check 2>&1 | sed -n 's/^schema revision: *//p')" "$head (this version expects $head)"
    fi
    check "pkg hirdir admin check exits 0" inside hirdir admin check
    created=$(migrations "$deb" tables "$revision_before")
    if ! migrating; then
        expect "pkg and the schema is the same, statement for statement: every table, index and trigger" \
            "$(schema_sum /var/lib/hirdir/hirdir.db)" "$schema_then"
    elif [ -n "$created" ]; then
        expect "pkg every table that the migration creates is there ($created)" "$(tables_there "$created")" "$created"
    else
        expect "pkg the migration creates no table: the database has the $tables_then tables it had" \
            "$(sqlite_value /var/lib/hirdir/hirdir.db "SELECT count(*) FROM sqlite_master WHERE type = 'table'")" "$tables_then"
    fi
    expect "pkg hirdir.service is running again" "$(inside systemctl is-active hirdir.service 2>&1)" active
    if wait_ready; then
        pass "pkg the readiness probe answers through nginx under $prefix/, the prefix from before"
    else
        fail "pkg the readiness probe answers through nginx under $prefix/, the prefix from before (got $status)"
    fi
    upgraded_units

    token=$old_session
    api GET /auth/me
    expect "pkg the session token issued before the upgrade is still accepted" \
        "$status $(json_field username) $(json_field role)" "200 upgrade-admin admin"
    api GET /about
    expect "pkg GET $prefix/api/v1/about says version $version and schema revision $head" \
        "$status $(json_field version) $(json_field schema_revision)" "200 $version $head"

    # The accounts, read before anything is asked of the inventory, which a file of the
    # pair may try what is new on. What the files say is meant to change of a user, such
    # as a name that is now its contact's, is passed over here and looked at by them.
    api GET '/users?retired=yes&limit=1000'
    expect "pkg every user is as before the upgrade ($users_before)${meant[users]:+, but for what is meant to change, which is looked at by itself}" \
        "$(unchanged users exact "${meant[users]:-}")" same
    api GET /user-groups
    expect "pkg the user group is as before, with its member and its role" "$(unchanged groups)" same
    api GET /role-grants
    expect "pkg every role grant is as before" "$(unchanged grants)" same
    api GET "/users/$robot_hid/service-tokens"
    expect "pkg the service token is as before" "$(unchanged tokens)" same
    api GET '/audit-events?limit=1000'
    expect "pkg every audit event from before is there and unchanged ($events_before)" \
        "$(unchanged events more)" same

    # An import on the upgraded installation, under the prefix from before, where nobody
    # has run hirdir-setup or reloaded nginx since the upgrade: a file larger than the
    # megabyte nginx takes when it is left to itself. It is previewed and not applied,
    # so the inventory stays as it was carried over. The examples are imported below,
    # with everything else the fresh pass does. From 0.9.19 a file of so many rows is
    # previewed by the second process (P-325), which send follows.
    large_file "$work/large-upgraded.csv" "Upgrade Witness Networks" UW-48P
    send "/imports/preview?entity=items&file_name=large-upgraded.csv" "$work/large-upgraded.csv"
    expect "pkg under $prefix/, where the upgrade alone changed nginx, a file of $(megabytes "$work/large-upgraded.csv") is taken and previewed: $large_rows items to create" \
        "$status $(job_counts)" "$(preview_status "$large_rows") [\"previewed\", $large_rows, $large_rows, 0, 0, 0]"

    if [ -n "$witness_entry" ]; then
        local hid retired wanted place
        api GET /vendors
        # A newer version may give the records that a vendor holds, such as the people
        # it names, more fields: every field that was there must be there as it was.
        expect "pkg the vendor from before is as it was, field for field, in what it holds too" "$status $(unchanged vendors fields)" "200 same"
        expect "pkg and every vendor there was is marked reviewed" \
            "$(json '[len(d["items"]) > 0, sorted({v.get("review_status") for v in d["items"]})]')" '[true, ["reviewed"]]'
        api GET "/catalog-entries/$witness_entry"
        expect "pkg the catalog entry from before has its value, and its support weight to two places" \
            "$status $(json_field est_value) $(json_field support_weight)" "200 18000.00 $witness_weight_after"
        api GET "/items/$witness_item"
        expect "pkg the item from before has its own support weight and inherits the value" \
            "$status $(json_field support_weight) $(json 'd["effective"]["est_value"]["value"]')" "200 1.5 18000.00"
        carried_inventory
        # Retired, so that the rest of this pass starts from lists as empty as a new
        # installation's. An item, a group and a catalog entry are never deleted; an
        # address is removed outright, and so is a network that no address is under.
        # The items are taken newest first, a minor item before the item it is in. The
        # catalog entry is read again, since a file of the pair may have changed it.
        api GET "/catalog-entries/$witness_entry"
        api POST "/catalog-entries/$witness_entry/retire" "{\"row_version\": $(json_field row_version)}"
        retired="$status:"
        wanted="200:"
        for ((place = ${#witness_items[@]} - 1; place >= 0; place--)); do
            api GET "/items/${witness_items[place]}"
            if [ "$(json_field record_status)" != retired ]; then
                api POST "/items/${witness_items[place]}/retire" "{\"row_version\": $(json_field row_version)}"
                retired="$retired $status"
                wanted="$wanted 200"
            fi
        done
        expect "pkg the catalog entry and the $(($(echo "$wanted" | wc -w) - 1)) items that were not retired, of ${#witness_items[@]}, can be retired with $version" \
            "$retired" "$wanted"
        if [ "${#witness_groups[@]}" -gt 0 ]; then
            api GET "/device-groups/$witness_stack/members?include_past=true"
            expect "pkg retiring its members ended their memberships of the stack, which has no current member now" \
                "$status $(json 'sum(1 for m in d["items"] if not m["left_on"])')" "200 0"
            retired=""
            wanted=""
            for hid in "${witness_groups[@]}"; do
                api GET "/device-groups/$hid"
                api POST "/device-groups/$hid/retire" "{\"row_version\": $(json_field row_version)}"
                retired="$retired$status "
                wanted="${wanted}200 "
            done
            api GET "$every_address"
            for hid in $(json '" ".join(a["hid"] for a in d["items"])'); do
                api DELETE "/addresses/$hid"
                retired="$retired$status "
                wanted="${wanted}204 "
            done
            api GET '/networks?limit=1000'
            for hid in $(json '" ".join(n["hid"] for n in d["items"])'); do
                api DELETE "/networks/$hid"
                retired="$retired$status "
                wanted="${wanted}204 "
            done
            api GET "$every_address"
            expect "pkg the ${#witness_groups[@]} groups are retired, and the $addresses_made addresses and then the two networks are removed, with $version" \
                "$retired$(json_field total)" "${wanted}0"
            if [ "${#witness_undo[@]}" -gt 0 ]; then witness_undone; fi
        fi
    fi

    token=$service_secret
    api GET /auth/me
    expect "pkg the service token from before still authenticates" \
        "$status $(json_field username) $(json_field role)" "200 upgrade-robot viewer"
    api GET /items
    expect "pkg with View-only it reads the new item list, which is empty" "$status $(json_field total)" "200 0"
    api POST /vendors '{"name": "Cisco"}'
    expect "pkg and is refused when it tries to create a vendor" "$status" 403
    sign_in upgrade-engineer "$engineer_code"
    api GET /auth/me
    expect "pkg the second user signs in with the access code from before, and holds Inventory through the group" \
        "$status $(json_field role) $(json 'd["groups"][0]["name"]')" "200 inventory Network Engineering"
    sign_in upgrade-admin "$old_admin_code"
    expect "pkg the Admin signs in with the access code from before, for the 11 hours of the kept configuration" \
        "$status $(session_hours)" "200 11.0"
    api GET '/audit-events?limit=1'
    check "pkg sign-ins after the upgrade are added to the audit trail" \
        test "$(json 'd["total"]')" -gt "$events_before"
}
