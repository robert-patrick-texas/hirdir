# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- condition, observation and health; one switch alone; how a cluster is managed ------------

# health: what the last item or group says of its health, the value and its reasons.
health() { json '[d["health"]["value"], d["health"]["reasons"]]'; }

# What 0.4.1 added, made through nginx under the prefix, beside the examples and what
# structure() made: the condition of an item and what is observed of it, with the
# health that follows; a stack that is one switch alone; a cluster counted in each of
# its three ways; and a move out of the team's hands that ends a membership. These have
# no scenario of their own in docs/build-plan.md, so they are marked pkg. Every name is
# invented, the model too. What is made here stays, for hirdir admin reset to clear.
health_and_counting() {
    section "condition, observation and health, one switch alone, and a cluster counted three ways, under $prefix/"
    local vendor model item lone second stack members cluster first other made number row_version day

    api GET '/vendors?limit=1000'
    vendor=$(json '[v["hid"] for v in d["items"] if v["name"] == "Package Test Networks"][0]')
    api POST /catalog-entries "{\"vendor_hid\": \"$vendor\", \"pid\": \"PT-24S\", \"type\": \"switch\", \"support_weight\": \"1.0\", \"est_value\": \"9000.00\", \"annual_support_cost\": \"700.00\"}"
    expect "pkg a second model of the vendor made above, with a support weight of 1.0, a value and a cost" "$status" 201
    model=$(json_field hid)

    # The three facts of an item, and the health that is worked out from them.
    api POST /items "{\"catalog_entry_hid\": \"$model\", \"serial_number\": \"PKG0000H001\", \"hostname\": \"pkgtest-health-01\", \"lifecycle_state\": \"Prod\"}"
    item=$(json_field hid)
    expect "pkg POST $prefix/api/v1/items: a new item has no condition and nothing observed, and its health is unknown, with the reason" \
        "$status $(json '[d["condition"], d["observed_status"], d["observed_at"], d["expected_online"]]') $(health)" \
        '201 [null, null, null, true] ["unknown", ["nothing is said of its condition, and nothing is observed"]]'
    api PATCH "/items/$item" '{"row_version": 1, "condition": "good"}'
    expect "pkg PATCH $prefix/api/v1/items/{hid} sets its condition to good, and its health is good" \
        "$status $(json_field condition) $(health)" '200 good ["good", ["its condition is good"]]'
    api PATCH "/items/$item" '{"row_version": 2, "observed_status": "unreachable"}'
    expect "pkg it is observed unreachable while it is expected online: its health is failed, whatever its condition, and the moment of the observation is kept" \
        "$status $(json '[d["condition"], d["observed_status"], d["observed_at"] is not None]') $(health)" \
        '200 ["good", "unreachable", true] ["failed", ["it is expected online and is observed unreachable"]]'
    api PATCH "/items/$item" '{"row_version": 3, "observed_status": "online", "observed_at": "2026-11-02T15:00:00Z", "condition": "degraded"}'
    expect "pkg observed online at a moment that the request gives, with a condition of degraded: its health is degraded, the worse of the two" \
        "$status $(json '[d["condition"], d["observed_status"], d["observed_at"]]') $(health)" \
        '200 ["degraded", "online", "2026-11-02T15:00:00Z"] ["degraded", ["its condition is degraded"]]'
    api PATCH "/items/$item" '{"row_version": 4, "condition": "as-new"}'
    # After an upgrade the list may hold conditions of the site's own beside the six.
    expect "pkg a condition that the item_condition list does not offer is refused, and the answer names those that it offers, the six defaults among them" \
        "$status $(json '[d["errors"][0]["field"], sorted({"untested", "good", "degraded", "suspect", "failed", "dead"} - set(d["errors"][0]["message"].removeprefix("one of ").split(", ")))]')" \
        '422 ["condition", []]'
    # The moment of an observation. A person who says again what is observed has looked
    # again, and the moment is now. It is not cleared by itself, it is not in the
    # future, and with no zone it is in the application's time zone, which is
    # America/New_York on an installation that has not changed it.
    api PATCH "/items/$item" '{"row_version": 4, "observed_status": "online"}'
    expect "pkg observed online is stated again, as it is, with no moment: the moment is now and no longer the one given before, at the next row_version" \
        "$status $(json '[d["observed_status"], d["observed_at"] not in (None, "2026-11-02T15:00:00Z"), d["row_version"]]')" \
        '200 ["online", true, 5]'
    api PATCH "/items/$item" '{"row_version": 5, "observed_at": null}'
    made="$status $(json 'd["errors"][0]["field"]')"
    api PATCH "/items/$item" "{\"row_version\": 5, \"observed_status\": \"online\", \"observed_at\": \"$(date -u --date='+3 days' +%FT%TZ)\"}"
    made="$made $status $(json 'd["errors"][0]["field"]')"
    api PATCH "/items/$item" '{"row_version": 5, "observed_status": "online", "observed_at": "2026-11-03T09:00:00"}'
    expect "pkg the moment is not cleared by itself, and one that is three days ahead is refused; one written with no zone is in the application's time zone, so nine in the morning in New York is two in the afternoon in UTC" \
        "$made $status $(json '[d["observed_at"], d["row_version"]]')" \
        '422 observed_at 422 observed_at 200 ["2026-11-03T14:00:00Z", 6]'
    made=""
    for number in '2026-11-03T09:00:00' '2026-11-03T09:00:00Z' '2026-11-03T14:00:00Z' '2026-11-03T09:00:00-05:00'; do
        authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=hostname:eq:pkgtest-health-01 observed_at:eq:$number"
        made="$made$status $(json_field total) "
    done
    expect "pkg a filter on the moment reads a value with no zone the same way: 09:00 finds the item; 09:00Z, which is that hour in UTC, does not; 14:00Z and 09:00-05:00, which are that moment, do" \
        "$made" "200 1 200 0 200 1 200 1 "
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=hostname:eq:pkgtest-health-01 observed_at:gte:2026-11-03T09:00 observed_at:lt:2026-11-03T09:01'
    made="$status $(json_field total)"
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=hostname:eq:pkgtest-health-01 observed_at:gte:2026-11-03T09:00Z observed_at:lt:2026-11-03T09:01Z'
    expect "pkg and so does a filter for a stretch of time: the minute from 09:00 holds the item when it is written with no zone, and not when it is written with Z" \
        "$made $status $(json_field total)" "200 1 200 0"
    api PATCH "/items/$item" '{"row_version": 6, "observed_status": null}'
    expect "pkg the observation is taken back: its moment goes with it, and the condition alone decides the health" \
        "$status $(json '[d["observed_status"], d["observed_at"], d["lifecycle_state"]]') $(health)" \
        '200 [null, null, "Prod"] ["degraded", ["its condition is degraded"]]'
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=health:eq:degraded hostname:glob:pkgtest-*'
    expect "pkg GET $prefix/api/v1/items finds it by its health, which is stored nowhere" \
        "$status $(json '[i["hostname"] for i in d["items"]]')" '200 ["pkgtest-health-01"]'
    api GET "/items/$item/history"
    expect "pkg each of those changes is in its history, the condition and the observation as fields like any other, and a second look as a change of the moment alone" \
        "$status $(json '[sorted(c["field"] for c in e["changes"]) for e in d["items"][:6]]')" \
        '200 [["observed_at", "observed_status"], ["observed_at"], ["observed_at"], ["condition", "observed_at", "observed_status"], ["observed_at", "observed_status"], ["condition"]]'
    summary 'hostname:eq:pkgtest-health-01'
    expect "pkg GET $prefix/api/v1/reports/summary counts it as one component that is degraded" \
        "$status $(totals) $(json 'd["totals"]["by_health"]')" \
        '200 [1, 1, 1, 1.0] {"degraded": 1, "failed": 0, "good": 0, "unknown": 0}'

    # A condition that a site adds to the list says nothing of health either way, and
    # the reason for a health that is not known names the condition that is there.
    api POST /choices '{"list": "item_condition", "value": "on-the-bench", "label": "On the bench"}'
    made=$status
    api POST /items "{\"catalog_entry_hid\": \"$model\", \"serial_number\": \"PKG0000H002\", \"hostname\": \"pkgtest-health-02\", \"lifecycle_state\": \"Prod\", \"condition\": \"on-the-bench\"}"
    expect "pkg a condition of the site's own is added to the list, and an item that has it has a health that is not known: the reason names the condition and says that it says nothing of health" \
        "$made $status $(json_field condition) $(health)" \
        '201 201 on-the-bench ["unknown", ["its condition is on-the-bench, which says nothing of its health, and nothing is observed"]]'
    second=$(json_field hid)
    api PATCH "/items/$second" '{"row_version": 1, "condition": "untested"}'
    made="$status $(health)"
    api PATCH "/items/$second" '{"row_version": 2, "condition": "on-the-bench", "observed_status": "present"}'
    expect "pkg untested, its health is not known either, and the reason says untested; with the site's condition again and observed present, what is observed decides: good" \
        "$made $status $(json 'd["health"]["value"]')" \
        '200 ["unknown", ["its condition is untested, and nothing is observed"]] 200 good'

    # A stack may be one switch alone, with no master. It is degraded, and it earns no
    # discount: one switch takes the full effort to look after.
    api POST /items "{\"catalog_entry_hid\": \"$model\", \"serial_number\": \"PKG0000L001\", \"hostname\": \"pkgtest-lone-01\", \"lifecycle_state\": \"Prod\"}"
    lone=$(json_field hid)
    api POST /device-groups "{\"type\": \"stack\", \"name\": \"pkgtest-lone\", \"members\": [{\"item_hid\": \"$lone\", \"position\": 1}]}"
    expect "pkg POST $prefix/api/v1/device-groups makes a stack of one switch with no master: it has no serial number, and it is degraded because it is one switch alone" \
        "$status $(json '[d["member_count"], d["master"], d["serial_number"], d["serial_source"]]') $(health)" \
        '201 [1, null, null, null] ["degraded", ["it is one switch alone"]]'
    stack=$(json_field hid)
    summary 'group.name:eq:pkgtest-lone'
    expect "pkg the summary of it: one component, one managed node, and the whole support weight of 1.0, with no stack discount" \
        "$status $(totals)" '200 [1, 1, 1, 1.0]'
    api PATCH "/device-groups/$stack" "{\"row_version\": 1, \"observed_master_hid\": \"$lone\"}"
    expect "pkg the switch is seen to be master, though none is intended: the stack shows its serial number as the observed one" \
        "$status $(json '[d["serial_number"], d["serial_source"], d["master"], d["master_as_intended"]]')" \
        '200 ["PKG0000L001", "observed", null, null]'
    api PATCH "/device-groups/$stack" "{\"row_version\": $(json_field row_version), \"expected_members\": 1}"
    expect "pkg said to be meant as one switch, with expected_members, it is no longer degraded for being alone" \
        "$status $(json_field expected_members) $(json 'd["health"]["value"]')" "200 1 unknown"
    api POST /items "{\"catalog_entry_hid\": \"$model\", \"serial_number\": \"PKG0000L002\", \"hostname\": \"pkgtest-lone-02\", \"lifecycle_state\": \"Prod\", \"condition\": \"good\"}"
    second=$(json_field hid)
    api POST "/device-groups/$stack/members" "{\"members\": [{\"item_hid\": \"$second\", \"position\": 2}]}"
    made=$status
    summary 'group.name:eq:pkgtest-lone'
    expect "pkg a second switch joins: two components, one managed node, and now the discount of 50 on both, a support weight of 1.0 for the two" \
        "$made $status $(totals)" '201 200 [2, 2, 1, 1.0]'
    management 'group.name:eq:pkgtest-lone'
    expect "pkg GET $prefix/api/v1/reports/management of the stack: the value and the cost of two switches, with no discount" \
        "$status $(money)" '200 [2, 2, "18000.00", "1400.00"]'
    api POST "/items/$second/transition" '{"to": "Pending-Removal", "reason": "rma", "row_version": 1}'
    made="$status $(json '[g["name"] for g in d["groups"]]')"
    api GET "/device-groups/$stack"
    expect "pkg the second switch is moved to Pending-Removal: it is a member still, and the stack is degraded for it" \
        "$made $(json '[d["member_count"], d["health"]["value"]]')" '200 ["pkgtest-lone"] [2, "degraded"]'

    # A cluster says how it is managed, and is counted so. The components and the
    # support weight do not depend on it.
    members=""
    for number in 1 2; do
        api POST /items "{\"catalog_entry_hid\": \"$model\", \"serial_number\": \"PKG0000F00$number\", \"hostname\": \"pkgtest-fw-0$number\", \"lifecycle_state\": \"Prod\"}"
        if [ "$number" = 1 ]; then first=$(json_field hid); else other=$(json_field hid); fi
        members="$members${members:+, }{\"item_hid\": \"$(json_field hid)\", \"role\": \"member\"}"
    done
    api POST /device-groups "{\"type\": \"cluster\", \"name\": \"pkgtest-fw\", \"members\": [$members]}"
    cluster=$(json_field hid)
    made="$status $(json_field managed_as)"
    summary 'group.name:eq:pkgtest-fw'
    expect "pkg a cluster of two that does not say how it is managed is managed as one: two components, one managed node" \
        "$made $status $(totals)" '201 one 200 [2, 2, 1, 2.0]'
    api PATCH "/device-groups/$cluster" '{"row_version": 1, "managed_as": "members"}'
    made=$status
    summary 'group.name:eq:pkgtest-fw'
    expect "pkg managed by its members, it is two managed nodes, and the components and the support weight are as they were" \
        "$made $status $(totals)" '200 200 [2, 2, 2, 2.0]'
    api PATCH "/device-groups/$cluster" '{"row_version": 2, "managed_as": "members_and_cluster"}'
    made=$status
    summary 'group.name:eq:pkgtest-fw'
    expect "pkg managed by its members and as a cluster too, it is three: one more than its members" \
        "$made $status $(totals)" '200 200 [2, 2, 3, 2.0]'

    # The item list sorted by health: the worst first, and what is not known before the
    # good. Four of the items made here have the four kinds between them.
    api PATCH "/items/$first" '{"row_version": 1, "condition": "failed"}'
    made=$status
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'sort=health' \
        --data-urlencode 'filter=hostname:in:pkgtest-health-01,pkgtest-lone-01,pkgtest-lone-02,pkgtest-fw-01'
    expect "pkg GET $prefix/api/v1/items sorted by health puts the worst first: failed, degraded, unknown, good" \
        "$made $status $(json '[[i["hostname"], i["health"]["value"]] for i in d["items"]]')" \
        '200 200 [["pkgtest-fw-01", "failed"], ["pkgtest-health-01", "degraded"], ["pkgtest-lone-01", "unknown"], ["pkgtest-lone-02", "good"]]'
    api GET "/device-groups/$stack"
    api PATCH "/device-groups/$stack" "{\"row_version\": $(json_field row_version), \"managed_as\": \"members\"}"
    expect "pkg a stack is always one managed node: managed_as is refused on it" \
        "$status $(json 'd["errors"][0]["field"]')" "422 managed_as"

    # An item that leaves the team's hands leaves its groups. Released and Archived end
    # the membership on that day; no other move does.
    row_version=1
    made=""
    for number in Pending-Removal:decommissioned Released:disposed; do
        api POST "/items/$other/transition" "{\"to\": \"${number%:*}\", \"reason\": \"${number#*:}\", \"row_version\": $row_version}"
        row_version=$(json_field row_version)
        made="$made$status $(json '[g["name"] for g in d["groups"]]') "
    done
    expect "pkg a member of the cluster is moved to Pending-Removal, and is a member still; moved on to Released, it is in no group" \
        "$made" '200 ["pkgtest-fw"] 200 [] '
    api POST "/device-groups/$cluster/members" "{\"members\": [{\"item_hid\": \"$other\", \"role\": \"member\"}]}"
    made="$status $(json 'd["errors"][0]["field"]')"
    api GET "/items/$first"
    api POST "/items/$first/replace" "{\"row_version\": $(json_field row_version), \"reason\": \"rma\", \"new_item_hid\": \"$other\"}"
    check "pkg an item that is Released joins no group: it is refused as a member of the cluster again, and as the item that takes a member's place in a replacement ($made $status)" \
        bash -c "[ '$made $status' = '422 item_hid 422' ] && grep -q \"has left the team's hands\" '$work/body'"
    api GET "/items/$first"
    api POST "/items/$first/transition" "{\"to\": \"Archived\", \"reason\": \"disposed\", \"row_version\": $(json_field row_version), \"force\": true}"
    made="$status $(json '[d["lifecycle_state"], d["groups"]]')"
    api GET "/device-groups/$cluster/members?include_past=true"
    day=$(json 'd["items"][0]["left_on"]')
    expect "pkg the other is moved straight to Archived, by an Admin who forces the move: that ends its membership too, and both memberships stay on record with the day they ended" \
        "$made $status $(json '[len(d["items"]), sorted({m["left_on"] for m in d["items"]}) == ["'"$day"'"], sum(1 for m in d["items"] if not m["left_on"])]')" \
        '200 ["Archived", []] 200 [2, true, 0]'
    check "pkg and that day is written as a date, YYYY-MM-DD ($day)" \
        bash -c "[[ '$day' =~ ^20[0-9]{2}-[0-9]{2}-[0-9]{2}\$ ]]"
    api GET "/device-groups/$cluster"
    expect "pkg the cluster is the same record, with no member" \
        "$status $(json '[d["hid"], d["member_count"]]')" "200 [\"$cluster\", 0]"
}
