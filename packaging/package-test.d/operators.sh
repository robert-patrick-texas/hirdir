# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- operators, deliveries to the street address, planned locations, and what a group gives ----

# hid_of LIST FILTER: the HID of the one record of a list that a filter finds, a draft
# or a retired one too.
hid_of() {
    authorized GET "$prefix/api/v1/$1" --get --data-urlencode "filter=$2" \
        --data-urlencode 'include_drafts=true' --data-urlencode 'include_archived=true'
    json 'd["items"][0]["hid"]'
}

# What the items of a view have as their operator in force, by serial number: the
# label, where it came from, the person behind it, and whether it is open.
operators_of() {
    authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=$1" --data-urlencode 'sort=serial_number'
    json '[[i["serial_number"][-4:]] + [i["effective"]["operator_hid"][k] for k in ("label", "source", "contact", "is_open")] for i in d["items"]]'
}

# What the items of a view have as their location and their planned location, by serial
# number: the last name of each path, where it came from, and the item's own HIDs.
whereabouts() {
    authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=$1" --data-urlencode 'sort=serial_number'
    json '[[i["serial_number"][-4:]] + [x for k in ("location_hid", "planned_location_hid") for x in ((i["effective"][k]["label"] or "").rsplit(" > ", 1)[-1], i["effective"][k]["source"], i[k] is not None)] for i in d["items"]]'
}

# What the final decisions of 0.5.0 added, made through nginx under the prefix, each in
# small: an operator is a label with a person behind it, on an item, a group and a
# place (D-122, D-124, D-128); a site or a location says with one flag that deliveries
# go to its street address (D-115); an item and a group have a planned location, and
# are moved in when the place is made active (D-125, D-127); and a member with nothing
# of its own has the location, the plan and the operator of its group (D-129). files()
# runs this after geography(), in the places that made, while the examples are loaded:
# everything here has a name of its own, and what is counted is asked for with a filter
# that finds these items alone. What is made here stays, for hirdir admin reset to
# clear.
operators_and_plans() {
    section "operators, deliveries to the street address, planned locations and what a group gives its members, through nginx under $prefix/"
    local view='serial_number:glob:PKG0000N*'
    local here='Package Test Land > East > Package Test Site > Building 9 > Room 902'
    local land east site room switch_model supply_model pat lee made number entity rows
    local first second third switches=() stack depot yard bay new hall plan events request before

    east=$(hid_of regions 'name:eq:East parent.name:eq:Package Test Land')
    site=$(hid_of sites 'name:eq:Package Test Site')
    room=$(location_at "$here")
    pat=$(hid_of contacts 'name:eq:Pat Whitfield')
    lee=$(hid_of contacts 'name:eq:Lee Raman')
    switch_model=$(hid_of catalog-entries 'pid:eq:PT-48P')
    supply_model=$(hid_of catalog-entries 'pid:eq:PT-PWR-715')

    # An operator is a label, with a person behind it or nobody.
    api POST /operators "{\"label\": \"PT1\", \"description\": \"Package test, the first\", \"colour\": \"#1f6feb\", \"contact_hid\": \"$pat\"}"
    made="$status $(json '[d["label"], d["contact"]["name"], d["is_open"]]')"
    first=$(json_field hid)
    api POST /operators "{\"label\": \"PT2\", \"contact_hid\": \"$lee\"}"
    made="$made $status"
    second=$(json_field hid)
    api POST /operators '{"label": "PT3"}'
    made="$made $status $(json_field is_open)"
    third=$(json_field hid)
    api POST /operators '{"label": "pt1"}'
    expect "pkg POST $prefix/api/v1/operators makes three labels, two with a person behind them and one with nobody, which is open; a second label that differs only in its capitals is refused" \
        "$made $status $(json 'd["errors"][0]["field"]')" \
        '201 ["PT1", "Pat Whitfield", false] 201 201 true 409 label'

    # Five switches and a power supply. The first has an operator of its own, and the
    # power supply in it has that. The second and the third are a stack, which has an
    # operator and is in a room, and they have neither of their own. The fourth is in
    # that room and in no group, and the site it is in has an operator. The fifth is
    # nowhere and nobody's.
    made=""
    for number in "1:\"operator_hid\": \"$first\"" '2:"hostname": "pkgtest-ops-02"' '3:"hostname": "pkgtest-ops-03"' "4:\"location_hid\": \"$room\"" '5:"hostname": "pkgtest-ops-05"'; do
        api POST /items "{\"catalog_entry_hid\": \"$switch_model\", \"serial_number\": \"PKG0000N00${number%%:*}\", \"lifecycle_state\": \"Prod\", ${number#*:}}"
        made="$made$status "
        switches+=("$(json_field hid)")
    done
    api POST /items "{\"catalog_entry_hid\": \"$supply_model\", \"serial_number\": \"PKG0000N0P1\", \"parent_item_hid\": \"${switches[0]}\", \"position\": \"PS-A\"}"
    made="$made$status"
    api POST /device-groups "{\"type\": \"stack\", \"name\": \"pkgtest-ops\", \"operator_hid\": \"$second\", \"location_hid\": \"$room\", \"members\": [{\"item_hid\": \"${switches[1]}\", \"role\": \"master\", \"position\": 1}, {\"item_hid\": \"${switches[2]}\", \"role\": \"member\", \"position\": 2}]}"
    made="$made $status $(json '[d["operator"]["label"], d["location"]["name"]]')"
    stack=$(json_field hid)
    api GET "/sites/$site"
    api PATCH "/sites/$site" "{\"row_version\": $(json_field row_version), \"operator_hid\": \"$third\"}"
    expect "pkg five switches and a power supply are made, two of the switches as a stack that is given an operator and a room, and the site is given the label that is open" \
        "$made $status $(json 'd["operator"]["label"]')" '201 201 201 201 201 201 201 ["PT2", "Room 902"] 200 PT3'
    expect "pkg the operator in force is the item's own; for a minor item, that of the item it is in; for a member of a group, the group's; for an item in no group, that of the place it is at, here its site, which is open; and nobody for the item that is nowhere" \
        "$(operators_of "$view")" \
        '[["N001", "PT1", "own", "Pat Whitfield", false], ["N002", "PT2", "device_group", "Lee Raman", false], ["N003", "PT2", "device_group", "Lee Raman", false], ["N004", "PT3", "site", null, true], ["N005", null, "none", null, false], ["N0P1", "PT1", "parent_item", "Pat Whitfield", false]]'
    expect "pkg and the two switches of the stack are where the stack is, having no location of their own, and say that they have it from the group; the fourth has its own" \
        "$(whereabouts "$view" | python3 -c 'import json, sys; print(json.dumps([row[:4] for row in json.load(sys.stdin)]))')" \
        '[["N001", "", "none", false], ["N002", "Room 902", "device_group", false], ["N003", "Room 902", "device_group", false], ["N004", "Room 902", "own", true], ["N005", "", "none", false], ["N0P1", "", "none", false]]'
    made=""
    for number in 'effective.operator_hid:empty:true' 'operator.is_open:eq:true' "location:within:$here"; do
        authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=$view $number" --data-urlencode 'sort=serial_number'
        made="$made$status $(json '[i["serial_number"][-4:] for i in d["items"]]') "
    done
    expect "pkg the item list finds what nobody is assigned to, what is under a label with nobody behind it, and, within the room, the members of the stack with the switch that is there itself" \
        "$made" '200 ["N005"] 200 ["N004"] 200 ["N002", "N003", "N004"] '
    authorized GET "$prefix/api/v1/reports/summary" --get --data-urlencode "filter=$view" --data-urlencode 'by=operator'
    made="$status $(json 'sorted([r["label"] or "", r["items"], r["component_count"]] for r in d["rows"])')"
    authorized GET "$prefix/api/v1/reports/summary" --get --data-urlencode "filter=$view" --data-urlencode 'by=site' --data-urlencode 'operators=true'
    expect "pkg GET $prefix/api/v1/reports/summary by operator has a row for each label and one for what nobody is assigned to; by site with operators=true, each row names the operators in force among its items, with the items of each, nobody last" \
        "$made | $status $(json 'sorted([(r["label"] or "").rsplit(" > ", 1)[-1], [[o["label"], o["items"]] for o in r["operators"]]] for r in d["rows"])')" \
        '200 [["", 1, 1], ["PT1", 2, 1], ["PT2", 2, 2], ["PT3", 1, 1]] | 200 [["", [["PT1", 2], [null, 1]]], ["Package Test Site", [["PT2", 2], ["PT3", 1]]]]'

    # The person behind a label is changed in one place, and nothing else is written.
    authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=$view" --data-urlencode 'sort=serial_number'
    before=$(json '[[i["row_version"], i["updated_at"]] for i in d["items"]]')
    api PATCH "/operators/$first" "{\"row_version\": 1, \"contact_hid\": \"$lee\"}"
    made=$status
    api PATCH "/operators/$second" '{"row_version": 1, "contact_hid": null}'
    made="$made $status $(json_field is_open)"
    expect "pkg the first label is handed to another person and the second is left open: what each is on follows at once" \
        "$made $(operators_of "$view")" \
        '200 200 true [["N001", "PT1", "own", "Lee Raman", false], ["N002", "PT2", "device_group", null, true], ["N003", "PT2", "device_group", null, true], ["N004", "PT3", "site", null, true], ["N005", null, "none", null, false], ["N0P1", "PT1", "parent_item", "Lee Raman", false]]'
    expect "pkg and none of the items was written to: each is at the row_version it had, changed when it was" \
        "$(json '[[i["row_version"], i["updated_at"]] for i in d["items"]]')" "$before"
    # A label that is released stands for nothing: the next level up, or nobody.
    api POST "/operators/$second/retire" '{"row_version": 2}'
    made="$status $(json_field record_status)"
    expect "pkg the second label is released: the members of the stack have the operator of the next level up, which is that of the site their stack is at" \
        "$made $(operators_of "serial_number:in:PKG0000N002,PKG0000N003")" \
        '200 retired [["N002", "PT3", "site", null, true], ["N003", "PT3", "site", null, true]]'
    api POST "/operators/$third/retire" '{"row_version": 1}'
    authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=$view effective.operator_hid:empty:true" --data-urlencode 'sort=serial_number'
    expect "pkg and with the label of the site released too, nobody is assigned to them or to the fourth switch, and the item list says so" \
        "$status $(json '[i["serial_number"][-4:] for i in d["items"]]')" '200 ["N002", "N003", "N004", "N005"]'

    # Deliveries go to the street address: one flag, and nothing is typed twice.
    api POST /sites "{\"name\": \"Package Test Depot\", \"region_hid\": \"$east\", \"address1\": \"7 Sample Yard\", \"city\": \"Riverton\", \"state\": \"NY\", \"postal_code\": \"00000\", \"country\": \"US\", \"ship_same_as_address\": true}"
    made="$status $(json '[d["ship_same_as_address"], d["ship_address1"]]')"
    depot=$(json_field hid)
    api POST /locations "{\"name\": \"Bay 1\", \"site_hid\": \"$depot\", \"kind\": \"warehouse\"}"
    bay=$(json_field hid)
    api GET "/locations/$bay/effective"
    expect "pkg a site with a street address says that deliveries go there: nothing is stored as its shipping address, and a location in it has the street address of the site as its shipping address, whole, with the names of its state and its country, and is told that this is the street address" \
        "$made $status $(json '[d["ship_address"]["source"], d["ship_address"]["same_as_address"], d["ship_address"]["value"]]')" \
        '201 [true, null] 200 ["site", true, {"address1": "7 Sample Yard", "address2": null, "city": "Riverton", "country": "US", "country_name": "United States", "postal_code": "00000", "state": "NY", "state_name": "New York"}]'
    api POST /sites "{\"name\": \"Package Test Yard\", \"region_hid\": \"$east\", \"address1\": \"8 Sample Yard\", \"city\": \"Riverton\"}"
    made=$status
    yard=$(json_field hid)
    api GET "/sites/$yard/effective"
    made="$made $(json '[d["ship_address"]["source"], d["ship_address"]["value"]]')"
    api GET "/sites/$depot"
    api PATCH "/sites/$depot" "{\"row_version\": $(json_field row_version), \"ship_address1\": \"9 Other Road\"}"
    made="$made $status"
    api POST /sites "{\"name\": \"Package Test Plot\", \"region_hid\": \"$east\", \"ship_same_as_address\": true}"
    expect "pkg a site that has a street address and does not say so has no shipping address: a street address is never taken for one; the flag and a shipping address of the site's own are not both taken, and the flag needs a street address" \
        "$made $status" '201 ["none", null] 422 422'
    api GET "/regions/$east"
    api PATCH "/regions/$east" "{\"row_version\": $(json_field row_version), \"ship_address1\": \"5 Depot Road\", \"ship_city\": \"Riverton\"}"
    made=$status
    api GET "/sites/$yard/effective"
    made="$made $(json '[d["ship_address"]["source"], d["ship_address"]["value"]["address1"]]')"
    api GET "/sites/$depot/effective"
    expect "pkg the region is given a shipping address: the site that said nothing has it, from the region, and the site whose deliveries go to its street address keeps that, and says that it overrides the region's" \
        "$made $status $(json '[d["ship_address"]["source"], d["ship_address"]["value"]["address1"], d["ship_address"]["overrides_path"]]')" \
        '200 ["region", "5 Depot Road"] 200 ["own", "7 Sample Yard", "Package Test Land > East"]'

    # A new site is planned: a draft, with a room, and what is meant for it.
    api POST /sites "{\"name\": \"Package Test New Site\", \"region_hid\": \"$east\", \"record_status\": \"draft\"}"
    made=$status
    new=$(json_field hid)
    api POST /locations "{\"name\": \"Hall\", \"site_hid\": \"$new\", \"kind\": \"room\"}"
    made="$made $status"
    hall=$(json_field hid)
    api POST /device-groups "{\"type\": \"custom\", \"name\": \"pkgtest-plan\", \"members\": [{\"item_hid\": \"${switches[0]}\"}, {\"item_hid\": \"${switches[3]}\"}]}"
    made="$made $status"
    plan=$(json_field hid)
    api PATCH "/items/${switches[4]}" "{\"row_version\": 1, \"planned_location_hid\": \"$room\"}"
    made="$made $status $(json '[e["field"] for e in d["errors"]]')"
    api PATCH "/items/${switches[4]}" "{\"row_version\": 1, \"planned_location_hid\": \"$hall\"}"
    made="$made $status $(json '[d["location_hid"], d["planned_location"]["name"]]')"
    api PATCH "/device-groups/$plan" "{\"row_version\": 1, \"planned_location_hid\": \"$hall\"}"
    expect "pkg a site is made as a draft, with a room in it, and a group of the first switch, which is nowhere, and the fourth, which is in a room of its own; the fifth switch is not planned for a room that is in use, and is planned for the room of the draft site, and so is the group" \
        "$made $status $(json '[d["location_hid"], d["planned_location"]["name"]]')" \
        '201 201 201 422 ["planned_location_hid"] 200 [null, "Hall"] 200 [null, "Hall"]'
    expect "pkg nothing has moved: each is where it was, and the members of the group and the power supply in one of them are planned for where their group is planned for, the fifth switch by a plan of its own" \
        "$(whereabouts "$view")" \
        '[["N001", "", "none", false, "Hall", "device_group", false], ["N002", "Room 902", "device_group", false, "", "none", false], ["N003", "Room 902", "device_group", false, "", "none", false], ["N004", "Room 902", "own", true, "Hall", "device_group", false], ["N005", "", "none", false, "Hall", "own", true], ["N0P1", "", "none", false, "Hall", "device_group", false]]'
    authorized GET "$prefix/api/v1/geography/tree" --get --data-urlencode "filter=$view" --data-urlencode 'include_drafts=true' --data-urlencode "root=$new"
    made="$status $(json '[[r["name"], r["record_status"], r["items"], r["planned"], r["planned_groups"]] + [[c["name"], c["planned"], c["planned_groups"]] for c in r["children"]] for r in d["roots"]]')"
    api POST "/locations/$hall/retire" '{"row_version": 1}'
    made="$made $status"
    authorized GET "$prefix/api/v1/locations" --get --data-urlencode "filter=location:within:$hall in_use:eq:false" --data-urlencode 'include_drafts=true'
    expect "pkg the tree, asked for with the drafts, shows the draft site with nothing in it, four items and one group planned for it, in its room; the room is not retired while something is planned for it, and the list of locations finds it among those that are not in use" \
        "$made $status $(json '[l["name"] for l in d["items"]]')" '200 [["Package Test New Site", "draft", 0, 4, 1, ["Hall", 4, 1]]] 409 200 ["Hall"]'

    # The site is made active, and what is planned for it is moved in by that change.
    api GET '/audit-events?limit=1'
    events=$(json_field total)
    api PATCH "/sites/$new" '{"row_version": 1, "record_status": "active"}'
    expect "pkg PATCH $prefix/api/v1/sites/{hid} makes the site active" "$status $(json_field record_status)" "200 active"
    expect "pkg and what was planned for its room is there: the fifth switch and the group, each with its plan cleared; the first switch and its power supply, which are where their group is; and the fourth switch, which gave up the location of its own to go with its group" \
        "$(whereabouts "$view")" \
        '[["N001", "Hall", "device_group", false, "", "none", false], ["N002", "Room 902", "device_group", false, "", "none", false], ["N003", "Room 902", "device_group", false, "", "none", false], ["N004", "Hall", "device_group", false, "", "none", false], ["N005", "Hall", "own", true, "", "none", false], ["N0P1", "Hall", "device_group", false, "", "none", false]]'
    api GET "/device-groups/$plan"
    made=$(json '[d["location"]["name"], d["planned_location_hid"], d["row_version"]]')
    api GET '/audit-events?limit=20'
    request=$(json '[e["request_id"] for e in d["items"] if e["record_hid"] == "'"$new"'"][0]')
    expect "pkg each record that changed has an audit entry of its own, all under the request that made the site active and no other entry with them: the site, the group, the switch that had the plan, and the switch that gave up its own location" \
        "$made $(($(json_field total) - events)) $(json 'sorted([e["record_type"], e["action"], sorted(c["field"] for c in e["changes"])] for e in d["items"] if e["request_id"] == "'"$request"'")')" \
        '["Hall", null, 3] 4 [["device_group", "update", ["location_hid", "planned_location_hid"]], ["item", "update", ["location_hid"]], ["item", "update", ["location_hid", "planned_location_hid"]], ["site", "update", ["record_status"]]]'
    api GET "/items/${switches[4]}/history?limit=1"
    made=$(json '[[e["action"], sorted(c["field"] for c in e["changes"])] for e in d["items"]]')
    authorized GET "$prefix/api/v1/geography/tree" --get --data-urlencode "filter=$view" --data-urlencode "root=$new"
    expect "pkg the move is in the history of the switch, and the tree, with no drafts asked for, has the site with the four items in its room and nothing planned" \
        "$made $status $(json '[[r["name"], r["items"], r["planned"], r["planned_groups"]] + [[c["name"], c["items"]] for c in r["children"]] for r in d["roots"]]')" \
        '[["update", ["location_hid", "planned_location_hid"]]] 200 [["Package Test New Site", 4, 0, 0, ["Hall", 4]]]'
    authorized GET "$prefix/api/v1/locations" --get --data-urlencode "filter=location:within:$hall in_use:eq:true"
    expect "pkg and the list of locations finds the room among those that are in use now, with the one item that is put there itself" \
        "$status $(json '[[l["name"], l["items"]] for l in d["items"]]')" '200 [["Hall", 1]]'

    # A member with no owner of its own has the owner of its group (D-130), and where
    # that owner is outside the team it is marked as an exception.
    made=$(hid_of owners 'label:eq:Package Test Facilities')
    api PATCH "/device-groups/$plan" "{\"row_version\": 3, \"owner_hid\": \"$made\"}"
    made=$status
    authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=$view owner_hid:empty:true effective.owner_hid:empty:false" --data-urlencode 'sort=serial_number'
    expect "pkg the group is given an owner, one outside the team: its two members and the power supply in one of them, which have no owner of their own, have that owner from the group and are marked as exceptions, with nothing written to them, and filter=owner_hid:empty:true effective.owner_hid:empty:false lists them" \
        "$made $status $(json '[[i["serial_number"][-4:], i["effective"]["owner_hid"]["label"], i["effective"]["owner_hid"]["source"], i["owner_exception"], i["row_version"]] for i in d["items"]]')" \
        '200 200 [["N001", "Package Test Facilities", "device_group", true, 1], ["N004", "Package Test Facilities", "device_group", true, 2], ["N0P1", "Package Test Facilities", "device_group", true, 1]]'

    # What was made here, and the examples' with it, exported and imported back.
    for entity in operators sites locations device_groups; do
        api POST /exports "{\"entity\": \"$entity\", \"format\": \"csv\", \"own_values\": true, \"include_archived\": true, \"include_drafts\": true}"
        cp "$work/body" "$work/back-$entity.csv"
        rows=$(table 'len(rows)' "$work/back-$entity.csv")
        send "/imports/preview?entity=$entity&file_name=$entity.csv" "$work/back-$entity.csv"
        made="$status $(job_counts)"
        api POST /exports "{\"entity\": \"$entity\", \"format\": \"json\", \"own_values\": true, \"include_archived\": true, \"include_drafts\": true}"
        cp "$work/body" "$work/back-$entity.json"
        send "/imports/preview?file_name=$entity.json" "$work/back-$entity.json" application/json
        expect "pkg an export of every record of $entity ($rows rows), with the operators, the flag for deliveries and what was planned and moved, is imported back as it is, as CSV and as JSON: every row finds its record by HID, unchanged" \
            "$made $status $(job_counts)" \
            "$(preview_status "$rows") [\"previewed\", $rows, 0, 0, $rows, 0] $(preview_status "$rows") [\"previewed\", $rows, 0, 0, $rows, 0]"
    done
    api POST /exports '{"entity": "items", "format": "csv", "own_values": true, "filter": "serial_number:glob:PKG0000N*", "sort": ["depth", "serial_number"]}'
    cp "$work/body" "$work/back-operated.csv"
    send "/imports/preview?entity=items&file_name=operated.csv" "$work/back-operated.csv"
    expect "pkg and an export of these items with their own values holds only what each has itself: the operator of the first and the location of the fifth, and nothing that comes from a group; it is imported back unchanged" \
        "$(table '[[r["serial_number"][-4:], r["operator"], r["location"].rsplit(" > ", 1)[-1], r["planned_location"]] for r in rows]' "$work/back-operated.csv") $status $(job_counts)" \
        '[["N001", "PT1", "", ""], ["N002", "", "", ""], ["N003", "", "", ""], ["N004", "", "", ""], ["N005", "", "Hall", ""], ["N0P1", "", "", ""]] 201 ["previewed", 6, 0, 0, 6, 0]'
}
