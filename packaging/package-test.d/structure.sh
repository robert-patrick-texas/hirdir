# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- minor items, groups, a replacement and addresses ---------------------------------------

# summary FILTER: GET /reports/summary for the items a filter finds, under $prefix.
summary() {
    authorized GET "$prefix/api/v1/reports/summary" --get --data-urlencode "filter=$1"
}

# management FILTER: GET /reports/management for the items a filter finds, under $prefix.
management() {
    authorized GET "$prefix/api/v1/reports/management" --get --data-urlencode "filter=$1"
}

# What the totals of the last summary say: items, components, managed nodes, and the
# support weight as a number.
totals() {
    json '(lambda t: [t["items"], t["component_count"], t["managed_node_count"], float(t["support_weight"])])(d["totals"])'
}

# What the totals of the last management report say: items, components, the estimated
# value and the annual support cost.
money() {
    json '(lambda t: [t["items"], t["component_count"], t["est_value"], t["annual_support_cost"]])(d["totals"])'
}

# duplicates ADDRESS: what GET /reports/duplicates lists for one address: for each
# network it is held more than once under, how often, and how many holders are named.
duplicates() {
    api GET '/reports/duplicates?limit=1000'
    json '[[p["network"], p["count"], len(p["holders"])] for p in d["items"] if p["address"] == "'"$1"'"]'
}

# The records that 0.4.0 added, made through nginx under the prefix: scenarios S18 to
# S21 and S23 of docs/build-plan.md, each in small. files() runs this while the examples
# are loaded, so everything here is told from them by its name, and the counts are
# those of these records alone. Every name is invented, the models too, and the
# addresses are from the ranges reserved for documentation. What is made here stays,
# for hirdir admin reset to clear with the examples.
structure() {
    section "minor items, a stack, a replacement and addresses through nginx under $prefix/"
    local vendor switch_model supply_model owner chassis supply items_then components_then
    local number members="" switches=() stack third old new day red black entity rows made

    api GET /settings
    expect "pkg the stack discount of the installation is the default of 50" \
        "$status $(json '[s["value"] for s in d if s["key"] == "stack_discount_pct"]')" "200 [50]"
    api POST /vendors '{"name": "Package Test Networks"}'
    made=$status
    vendor=$(json_field hid)
    api POST /catalog-entries "{\"vendor_hid\": \"$vendor\", \"pid\": \"PT-48P\", \"type\": \"switch\", \"support_weight\": \"1.0\", \"annual_support_cost\": \"1450.00\"}"
    made="$made $status"
    switch_model=$(json_field hid)
    api POST /catalog-entries "{\"vendor_hid\": \"$vendor\", \"pid\": \"PT-PWR-715\", \"type\": \"power-supply\"}"
    made="$made $status"
    supply_model=$(json_field hid)
    api POST /owners '{"label": "Package Test Team"}'
    owner=$(json_field hid)
    expect "pkg a vendor, a model of switch with a support weight of 1.0, a model of power supply and an owner are made" \
        "$made $status" "201 201 201 201"

    # S18: a minor item has the owner and the standing of the item it is in.
    api GET /reports/summary
    items_then=$(json 'd["totals"]["items"]')
    components_then=$(json 'd["totals"]["component_count"]')
    api POST /items "{\"catalog_entry_hid\": \"$switch_model\", \"serial_number\": \"PKG0000C001\", \"hostname\": \"pkgtest-chassis-01\", \"owner_hid\": \"$owner\", \"lifecycle_state\": \"Assigned\"}"
    chassis=$(json_field hid)
    api POST /items "{\"catalog_entry_hid\": \"$supply_model\", \"serial_number\": \"PKG0000P001\", \"parent_item_hid\": \"$chassis\", \"position\": \"PS-A\"}"
    expect "S18 POST $prefix/api/v1/items with parent_item_hid makes a minor item, one level beneath its switch, with no owner and no state of its own" \
        "$status $(json '[d["is_major"], d["depth"], d["position"], d["owner_hid"], d["lifecycle_state"]]')" \
        '201 [false, 1, "PS-A", null, null]'
    supply=$(json_field hid)
    expect "S18 it shows the owner of its switch, with the source parent_item and the switch as the record it comes from, by its HID and its name" \
        "$(json 'd["effective"]["owner_hid"]')" \
        "{\"label\": \"Package Test Team\", \"source\": \"parent_item\", \"source_hid\": \"$chassis\", \"source_label\": \"pkgtest-chassis-01\", \"value\": \"$owner\"}"
    expect "S18 and the state of its switch, Assigned, in the same way" \
        "$(json 'd["effective"]["lifecycle_state"]')" \
        "{\"source\": \"parent_item\", \"source_hid\": \"$chassis\", \"value\": \"Assigned\"}"
    api GET /reports/summary
    expect "S18 GET $prefix/api/v1/reports/summary counts two items more and one component more: a minor item is no component" \
        "$status $(json 'd["totals"]["items"]') $(json 'd["totals"]["component_count"]')" \
        "200 $((items_then + 2)) $((components_then + 1))"
    api POST "/items/$chassis/transition" '{"to": "Test", "reason": "staged", "row_version": 1}'
    made=$status
    api GET "/items/$chassis/children"
    expect "S18 the switch is moved to Test: GET $prefix/api/v1/items/{hid}/children shows its minor item in Test, from its parent, and nothing was written to it" \
        "$made $status $(json '[[c["hid"], c["effective"]["lifecycle_state"]["value"], c["effective"]["lifecycle_state"]["source"], c["lifecycle_state"], c["row_version"]] for c in d["items"]]')" \
        "200 200 [[\"$supply\", \"Test\", \"parent_item\", null, 1]]"

    # S19: a stack reads its serial number from its master.
    for number in 1 2 3 4; do
        api POST /items "{\"catalog_entry_hid\": \"$switch_model\", \"serial_number\": \"PKG0000S00$number\", \"hostname\": \"pkgtest-stack-0$number\", \"lifecycle_state\": \"Prod\"}"
        switches+=("$(json_field hid)")
        if [ "$number" = 1 ]; then made=master; else made=member; fi
        members="$members${members:+, }{\"item_hid\": \"$(json_field hid)\", \"role\": \"$made\", \"position\": $number}"
    done
    summary "hid:eq:${switches[0]}"
    expect "S20 the summary of one of the four switches while it stands alone: one component, one managed node and a support weight of 1.0" \
        "$status $(totals)" '200 [1, 1, 1, 1.0]'
    management "hid:eq:${switches[0]}"
    expect "S20 and the management report of it: its annual support cost, and no estimated value, because its model has none" \
        "$status $(money)" '200 [1, 1, "0.00", "1450.00"]'
    api POST /device-groups "{\"type\": \"stack\", \"name\": \"pkgtest-stack\", \"hostname\": \"pkgtest-stack\", \"members\": [$members]}"
    expect "S19 POST $prefix/api/v1/device-groups makes a stack of four switches with its members, one of them the master, and shows the master's serial number" \
        "$status $(json '[d["type"], d["member_count"], d["serial_number"]]')" '201 ["stack", 4, "PKG0000S001"]'
    stack=$(json_field hid)
    api GET "/device-groups/$stack/members"
    expect "S19 GET $prefix/api/v1/device-groups/{hid}/members lists the four by position, the master first" \
        "$status $(json '[[m["position"], m["role"]] for m in d["items"]]')" \
        '200 [[1, "master"], [2, "member"], [3, "member"], [4, "member"]]'
    third=$(json 'd["items"][2]["hid"]')
    api PATCH "/device-groups/$stack/members/$third" "{\"row_version\": $(json 'd["items"][2]["row_version"]'), \"role\": \"master\"}"
    made=$status
    api GET "/device-groups/$stack"
    expect "S19 the third member is made master, and the stack shows its serial number at once" \
        "$made $status $(json_field serial_number)" "200 200 PKG0000S003"
    api GET "/device-groups/$stack/members"
    expect "S19 and the former master is a member, by the same change: there is one master" \
        "$status $(json '[[m["position"], m["role"]] for m in d["items"]]')" \
        '200 [[1, "member"], [2, "member"], [3, "master"], [4, "member"]]'
    # The master that is intended and the one that is seen are two facts. The stack
    # reads its serial number from the one seen, when one is recorded, and says which.
    api GET "/device-groups/$stack"
    expect "S19 nothing is seen of a master yet: the serial number is that of the master intended, and the stack says so" \
        "$status $(json '[d["serial_number"], d["serial_source"], d["observed_master_hid"], d["master_as_intended"]]')" \
        '200 ["PKG0000S003", "intended", null, null]'
    api PATCH "/device-groups/$stack" "{\"row_version\": $(json_field row_version), \"observed_master_hid\": \"${switches[1]}\"}"
    expect "S19 the second switch is seen to be master: the stack shows its serial number, says that it is the observed one and when it was seen, and that it is not the master intended, who stays as it was" \
        "$status $(json '[d["serial_number"], d["serial_source"], d["observed_master"]["serial_number"], d["master"]["serial_number"], d["master_as_intended"], d["master_observed_at"] is not None]')" \
        '200 ["PKG0000S002", "observed", "PKG0000S002", "PKG0000S003", false, true]'
    authorized GET "$prefix/api/v1/device-groups" --get --data-urlencode 'filter=member.serial_number:eq:pkg0000s004'
    expect "S19 GET $prefix/api/v1/device-groups finds the stack by the serial number of any member, the fourth here, which is neither master" \
        "$status $(json '[g["hid"] for g in d["items"]]')" "200 [\"$stack\"]"
    api GET "/device-groups/$stack"
    api PATCH "/device-groups/$stack" "{\"row_version\": $(json_field row_version), \"observed_master_hid\": \"$chassis\"}"
    made="$status $(json 'd["errors"][0]["field"]')"
    api GET "/device-groups/$stack"
    api PATCH "/device-groups/$stack" "{\"row_version\": $(json_field row_version), \"observed_master_hid\": null}"
    expect "S19 a switch that is no member is refused as the master seen; and with the observation taken back, the stack shows the serial number of the master intended again" \
        "$made $status $(json '[d["serial_number"], d["serial_source"], d["master_observed_at"]]')" \
        '422 observed_master_hid 200 ["PKG0000S003", "intended", null]'

    # S20: the stack discount lowers the support weight and never the cost.
    summary 'group.name:eq:pkgtest-stack'
    expect "S20 the summary of the stack: four components, one managed node, and a support weight of 2.0 at the discount of 50" \
        "$status $(totals)" '200 [4, 4, 1, 2.0]'
    management 'group.name:eq:pkgtest-stack'
    expect "S20 the management report of the stack: the cost of four switches, which no discount lowers" \
        "$status $(money)" '200 [4, 4, "0.00", "5800.00"]'
    api GET "/catalog-entries/$switch_model"
    api PATCH "/catalog-entries/$switch_model" "{\"row_version\": $(json_field row_version), \"stack_discount_pct\": \"30\"}"
    made=$status
    summary 'group.name:eq:pkgtest-stack'
    expect "S20 with a discount of 30 set on the model the weight is 2.8, and the counts are as they were" \
        "$made $status $(totals)" '200 200 [4, 4, 1, 2.8]'
    management 'group.name:eq:pkgtest-stack'
    expect "S20 and so is the cost" "$status $(money)" '200 [4, 4, "0.00", "5800.00"]'

    # S21: the master is replaced, and the stack is the same record. The master that is
    # replaced is the one intended and, here, the one seen as well.
    old=${switches[2]}
    api GET "/device-groups/$stack"
    api PATCH "/device-groups/$stack" "{\"row_version\": $(json_field row_version), \"observed_master_hid\": \"$old\"}"
    expect "S21 the master that is to be replaced is seen to be master too: the one intended and the one seen are the same switch" \
        "$status $(json '[d["serial_number"], d["serial_source"], d["master_as_intended"]]')" '200 ["PKG0000S003", "observed", true]'
    api GET "/items/$old"
    api POST "/items/$old/replace" "{\"row_version\": $(json_field row_version), \"reason\": \"rma\", \"reference\": \"RMA-0000-001\", \"new_item\": {\"catalog_entry_hid\": \"$switch_model\", \"serial_number\": \"PKG0000S009\"}}"
    expect "S21 POST $prefix/api/v1/items/{hid}/replace replaces the master for an RMA, with a switch that the request creates" \
        "$status $(json '[d["reason"], d["reference"], d["new_item"]["serial_number"]]')" '201 ["rma", "RMA-0000-001", "PKG0000S009"]'
    new=$(json 'd["new_item"]["hid"]')
    day=$(json_field replaced_on)
    api GET "/items/$old"
    made="$(json 'd["replaced_by"]["item_hid"]') $(json 'd["groups"]')"
    api GET "/items/$new"
    expect "S21 two item records, linked by the replacement: the old one is in no group now, and the new one is in the stack" \
        "$made $(json 'd["replaces"]["item_hid"]') $(json '[g["group_hid"] for g in d["groups"]]')" "$new [] $old [\"$stack\"]"
    api GET "/device-groups/$stack/members?include_past=true"
    expect "S21 the membership of the switch that left has an end date, the day of the replacement, and the new switch has its place from that day: master, at position 3" \
        "$status $(json '[[m["role"], m["position"], m["joined_on"], m["left_on"]] for m in d["items"] if m["item_hid"] == "'"$new"'"] + [m["left_on"] for m in d["items"] if m["item_hid"] == "'"$old"'"]')" \
        "200 [[\"master\", 3, \"$day\", null], \"$day\"]"
    api GET "/device-groups/$stack"
    expect "S21 the stack is the same record, with four members, and reads its serial number from the new master" \
        "$status $(json '[d["hid"], d["member_count"], d["serial_number"]]')" "200 [\"$stack\", 4, \"PKG0000S009\"]"
    expect "S21 the new switch has the role of the one that left, the master intended, and not its observation: nobody has seen it as master, so no master is seen and the serial number is the intended one's" \
        "$(json '[d["master"]["serial_number"], d["observed_master_hid"], d["observed_master"], d["master_observed_at"], d["serial_source"]]')" \
        '["PKG0000S009", null, null, null, "intended"]'
    printf '%s\n' 'group,item,role' 'pkgtest-stack,PKG0000S001,master' 'pkgtest-stack,PKG0000S004,master' >"$work/two-masters.csv"
    send "/imports/preview?entity=device_group_members&file_name=two-masters.csv" "$work/two-masters.csv"
    made="$status $(job_counts)"
    printf '%s\n' 'group,item,observed_master' 'pkgtest-stack,PKG0000S001,true' 'pkgtest-stack,PKG0000S004,true' >"$work/two-seen.csv"
    send "/imports/preview?entity=device_group_members&file_name=two-seen.csv" "$work/two-seen.csv"
    expect "S19 a file of members that names two intended masters of the stack is previewed with its second row rejected, and so is one that names two observed masters" \
        "$made $status $(job_counts)" '201 ["previewed", 2, 0, 1, 0, 1] 201 ["previewed", 2, 0, 1, 0, 1]'

    # S23: one address under two networks is two addresses; twice under one is reported.
    api POST /networks '{"label": "pkgtest-red", "kind": "vrf"}'
    made=$status
    red=$(json_field hid)
    api POST /networks '{"label": "pkgtest-black", "kind": "vrf"}'
    made="$made $status"
    black=$(json_field hid)
    api POST /addresses "{\"item_hid\": \"${switches[0]}\", \"address\": \"203.0.113.210\", \"network_hid\": \"$red\"}"
    made="$made $status"
    api POST /addresses "{\"item_hid\": \"${switches[0]}\", \"address\": \"203.0.113.210\", \"network_hid\": \"$black\"}"
    expect "S23 POST $prefix/api/v1/networks and $prefix/api/v1/addresses: 203.0.113.210 under two networks is accepted, and GET $prefix/api/v1/reports/duplicates does not list it" \
        "$made $status $(duplicates 203.0.113.210)" "201 201 201 201 []"
    api POST /addresses "{\"item_hid\": \"${switches[1]}\", \"address\": \"203.0.113.210\", \"network_hid\": \"$red\"}"
    expect "S23 the same address a second time under one of them, on another switch, is accepted too, and the report lists that pair and no other" \
        "$status $(duplicates 203.0.113.210)" '201 [["pkgtest-red", 2, 2]]'
    authorized GET "$prefix/api/v1/addresses" --get --data-urlencode 'filter=address:eq:203.0.113.210'
    expect "S23 GET $prefix/api/v1/addresses finds the three by the address" "$status $(json_field total)" "200 3"
    api POST /addresses "{\"group_hid\": \"$stack\", \"address\": \"2001:0DB8:0000:0000:0000:0000:0000:0010\", \"is_primary\": true}"
    expect "pkg an IPv6 address of the stack itself, written out in full, is kept in its short form, as the primary management address" \
        "$status $(json '[d["address"], d["role"], d["is_primary"], d["network_hid"]]')" '201 ["2001:db8::10", "management", true, null]'
    api GET "$every_address"
    made=$(json '[sum(1 for a in d["items"] if a["family"] == 6), d["total"] <= 1000]')
    api GET '/addresses?filter=family:eq:6&limit=1000'
    made="$made $(json '[d["total"], sorted({a["family"] for a in d["items"]}), sum(1 for a in d["items"] if a["address"] == "2001:db8::10")]')"
    api GET '/addresses?sort=-family&limit=1000'
    expect "pkg GET $prefix/api/v1/addresses filters by the family of an address, finding the IPv6 addresses there are and no other, and sorts by it" \
        "$made $status $(json '[a["family"] for a in d["items"]] == sorted((a["family"] for a in d["items"]), reverse=True)')" \
        "$(json '[sum(1 for a in d["items"] if a["family"] == 6), True]') $(json '[sum(1 for a in d["items"] if a["family"] == 6), [6], 1]') 200 true"
    api POST /exports '{"entity": "addresses", "format": "csv", "columns": ["address", "family"], "filter": "family:eq:6"}'
    expect "pkg and POST $prefix/api/v1/exports writes the family as a column when it is asked for, and filters by it" \
        "$status $(table '[head, sorted({r["family"] for r in rows}), sum(1 for r in rows if r["address"] == "2001:db8::10")]')" \
        '200 [["hid", "address", "family"], ["6"], 1]'

    # A virtual machine that runs on the chassis has the chassis's owner from its host,
    # and nothing to be looked at (P-246, P-249); the export of every item below carries
    # its host back.
    api POST /catalog-entries "{\"vendor_hid\": \"$vendor\", \"pid\": \"PT-VM\", \"kind\": \"virtual_machine\"}"
    made=$status
    api POST /items "{\"catalog_entry_hid\": \"$(json_field hid)\", \"name\": \"pkgtest-vm-01\", \"lifecycle_state\": \"Prod\", \"host_item_hid\": \"$chassis\"}"
    made="$made $status"
    api GET "/items/$(json_field hid)"
    made="$made $(json "[(d['host'] or {}).get('item_hid') == '$chassis', d['effective']['owner_hid']['source'], d['effective']['owner_hid']['source_hid'] == '$chassis', d['review']]")"
    api GET "/items/$chassis"
    expect "pkg a model of the kind virtual_machine, and a machine of it named as running on the chassis, which has the chassis's owner from its host and nothing to be looked at; the chassis says one thing runs on it" \
        "$made $(json_field hosted_count)" '201 201 [true, "host", true, []] 1'

    # Every record of the new kinds, the examples' and these, exported and imported back.
    for entity in networks device_groups device_group_members addresses; do
        api POST /exports "{\"entity\": \"$entity\", \"format\": \"csv\", \"own_values\": true, \"include_archived\": true, \"include_drafts\": true}"
        cp "$work/body" "$work/back-$entity.csv"
        rows=$(table 'len(rows)' "$work/back-$entity.csv")
        send "/imports/preview?entity=$entity&file_name=$entity.csv" "$work/back-$entity.csv"
        made="$status $(job_counts)"
        api POST /exports "{\"entity\": \"$entity\", \"format\": \"json\", \"own_values\": true, \"include_archived\": true, \"include_drafts\": true}"
        cp "$work/body" "$work/back-$entity.json"
        send "/imports/preview?file_name=$entity.json" "$work/back-$entity.json" application/json
        expect "pkg an export of every record of $entity ($rows rows) is imported back as it is, as CSV and as JSON: every row finds its record by HID, unchanged" \
            "$made $status $(job_counts)" \
            "$(preview_status "$rows") [\"previewed\", $rows, 0, 0, $rows, 0] $(preview_status "$rows") [\"previewed\", $rows, 0, 0, $rows, 0]"
    done
    api POST /exports '{"entity": "items", "format": "csv", "own_values": true, "include_archived": true, "include_drafts": true, "sort": ["depth"]}'
    cp "$work/body" "$work/back-items.csv"
    rows=$(table 'len(rows)' "$work/back-items.csv")
    send "/imports/preview?entity=items&file_name=items.csv" "$work/back-items.csv"
    expect "pkg and so is an export of every item, sorted by depth so that a parent stands before its minor items, $(table 'sum(1 for r in rows if r["parent"])' "$work/back-items.csv") of the $rows rows" \
        "$status $(job_counts)" "$(preview_status "$rows") [\"previewed\", $rows, 0, 0, $rows, 0]"
}
