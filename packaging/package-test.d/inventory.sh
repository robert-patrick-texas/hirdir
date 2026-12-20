# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the inventory ------------------------------------------------------------------------

items_total=0

# Every name here is invented: the host names, the serial numbers, the MAC address from
# the range reserved for documentation, the owner. Vendor and product names are real,
# as docs/requirements.md has it under "Example data".
inventory() {
    section "the inventory through nginx under /hirdir/"
    local vendor c9300 c9500 owner first second filter long

    api GET /choices
    expect "pkg the migrations loaded the default choices of all thirteen lists, contact_role, location_kind, capacity_category, circuit_type, carrier_role, reference_kind system_kind and platform among them" \
        "$status $(json '" ".join(sorted({c["list"] for c in d}))')" "200 capacity_category carrier_role catalog_function catalog_type circuit_type contact_role item_condition location_kind platform reference_kind replacement_reason state_reason system_kind"
    expect "pkg the system_kind list offers at least the eight kinds of external system that were fixed until 0.9.3, from monitoring to other" \
        "$(json 'sorted({"monitoring", "config_backup", "access_control", "sdn_controller", "cloud_service", "dns", "discovery", "other"} - {c["value"] for c in d if c["list"] == "system_kind" and c["active"]})')" "[]"
    expect "pkg the circuit_type list offers at least its seven defaults, and the carrier_role list its five, transit among them from 0.9.20" \
        "$(json '[sorted(set(w.split()) - {c["value"] for c in d if c["list"] == k}) for k, w in (("circuit_type", "internet mpls point_to_point dark_fiber wavelength voice other"), ("carrier_role", "local_exchange cross_connect last_mile transit other"))]')" \
        '[[], []]'
    expect "pkg the replacement_reason list offers at least its five defaults" \
        "$(json 'sorted({"rma", "refresh", "project", "upgrade", "other"} - {c["value"] for c in d if c["list"] == "replacement_reason"})')" "[]"
    expect "pkg and the item_condition list at least its six, from untested to dead" \
        "$(json 'sorted({"untested", "good", "degraded", "suspect", "failed", "dead"} - {c["value"] for c in d if c["list"] == "item_condition"})')" "[]"
    expect "pkg the contact_role list at least its five, and the location_kind list its six" \
        "$(json 'sorted({"shipping", "technical", "federal", "operational", "escalation"} - {c["value"] for c in d if c["list"] == "contact_role"}) + sorted({"building", "floor", "room", "rack", "warehouse", "other"} - {c["value"] for c in d if c["list"] == "location_kind"})')" "[]"
    expect "pkg and the capacity_category list its six: staff, professional_services, smart_hands, tools, services and other_work" \
        "$(json 'sorted({"staff", "professional_services", "smart_hands", "tools", "services", "other_work"} - {c["value"] for c in d if c["list"] == "capacity_category"})')" "[]"
    expect "pkg no choice is there twice ($(json 'len(d)') choices)" \
        "$(json 'len(d) - len({(c["list"], c["value"].casefold()) for c in d})')" 0
    keep choices
    api GET /lifecycle-rules
    expect "pkg the migration loaded the rules of the nine lifecycle states, in their order" \
        "$status $(json '" ".join(r["state"] for r in d)')" \
        "200 Purchased Delivered Assigned Test Prod Down Pending-Removal Released Archived"
    keep rules
    countries_and_states

    api POST /vendors '{"name": "Cisco"}'
    expect "S06 POST /hirdir/api/v1/vendors creates a vendor" "$status" 201
    vendor=$(json_field hid)
    api POST /catalog-entries "{\"vendor_hid\": \"$vendor\", \"pid\": \"C9300-48P\", \"est_value\": \"18000.00\", \"support_weight\": \"1.0\", \"ldos\": \"2034-04-30\"}"
    expect "S06 POST /hirdir/api/v1/catalog-entries creates an entry with value, weight and LDoS" "$status" 201
    c9300=$(json_field hid)
    api POST /catalog-entries "{\"vendor_hid\": \"$vendor\", \"pid\": \"C9500-24Y4C\"}"
    expect "S06 and a second entry" "$status" 201
    c9500=$(json_field hid)
    api POST /owners '{"label": "Network Engineering"}'
    expect "S08 POST /hirdir/api/v1/owners creates an owner" "$status" 201
    owner=$(json_field hid)
    api POST /tags '{"label": "refresh-2030"}'
    expect "S11 POST /hirdir/api/v1/tags creates a tag" "$status" 201

    api POST /items "{\"catalog_entry_hid\": \"$c9300\", \"serial_number\": \"FCW0000X001\", \"hostname\": \"site2-sw-access-01\", \"mac_address\": \"00:00:5E:00:53:01\", \"owner_hid\": \"$owner\", \"lifecycle_state\": \"Delivered\", \"tags\": [\"refresh-2030\"]}"
    expect "S06 POST /hirdir/api/v1/items creates an item" "$status" 201
    first=$(json_field hid)
    api POST /items "{\"catalog_entry_hid\": \"$c9300\", \"serial_number\": \"FCW0000X002\", \"hostname\": \"site2-sw-access-02\", \"owner_hid\": \"$owner\", \"lifecycle_state\": \"Prod\", \"est_value\": \"21500.00\"}"
    expect "S06 a second item of the same model, with a value of its own" "$status" 201
    second=$(json_field hid)
    api POST /items "{\"catalog_entry_hid\": \"$c9500\", \"serial_number\": \"FCW0000X003\", \"hostname\": \"site2-sw-core-01\", \"owner_hid\": \"$owner\", \"lifecycle_state\": \"Prod\"}"
    expect "S11 a third item, of the other model" "$status" 201
    api POST /items "{\"catalog_entry_hid\": \"$c9500\", \"serial_number\": \"FCW0000X004\", \"hostname\": \"site2-sw-dist-01\", \"owner_hid\": \"$owner\", \"lifecycle_state\": \"Test\"}"
    expect "S11 and a fourth" "$status" 201
    api POST /items "{\"catalog_entry_hid\": \"$c9300\", \"serial_number\": \"FCW0000X001\"}"
    expect "S09 the same vendor, PID and serial number a second time is refused" "$status" 409

    api GET "/items/$first"
    expect "S06 the first item shows the catalog's value, with the catalog entry as its source" \
        "$status $(json 'd["est_value"]') $(json 'd["effective"]["est_value"]')" \
        "200 null {\"source\": \"catalog\", \"source_hid\": \"$c9300\", \"value\": \"18000.00\"}"
    expect "S06 and the LDoS date of the catalog entry" \
        "$(json 'd["effective"]["ldos"]["value"] + " " + d["effective"]["ldos"]["source"]')" "2034-04-30 catalog"
    expect "S08 it names its vendor, product ID and owner" \
        "$(json '[d["catalog"]["vendor"], d["catalog"]["pid"], d["owner"]["label"]]')" \
        '["Cisco", "C9300-48P", "Network Engineering"]'
    api GET "/items/$second"
    expect "S06 the second item shows its own value, with itself as the source" \
        "$status $(json 'd["effective"]["est_value"]')" \
        "200 {\"source\": \"own\", \"source_hid\": \"$second\", \"value\": \"21500.00\"}"

    filter='lifecycle_state:in:Delivered,Prod catalog.pid:glob:C93* hostname:regex:^site2-sw-(access|core)-[0-9]+$'
    authorized GET /hirdir/api/v1/items --get --data-urlencode "filter=$filter" --data-urlencode 'sort=-hostname'
    expect "S11 GET /hirdir/api/v1/items with a state list, a PID glob and a hostname regex, sorted downwards" \
        "$status $(json 'd["total"]') $(json '" ".join(i["hostname"] for i in d["items"])')" \
        "200 2 site2-sw-access-02 site2-sw-access-01"
    api POST /items/query '{"filter": {"and": [{"field": "hostname", "op": "regex", "value": "^site2-sw-(core|dist)-[0-9]+$"}, {"field": "catalog.pid", "op": "glob", "value": "C95*"}, {"field": "lifecycle_state", "op": "in", "value": ["Test", "Prod"]}]}, "sort": ["hostname"]}'
    expect "S11 POST /hirdir/api/v1/items/query with the same kind of filter as a tree, sorted upwards" \
        "$status $(json '" ".join(i["hostname"] for i in d["items"])')" "200 site2-sw-core-01 site2-sw-dist-01"
    authorized GET /hirdir/api/v1/items --get --data-urlencode 'filter=tags:has:refresh-2030'
    expect "S11 a filter by tag finds the one item that carries it" \
        "$status $(json '" ".join(i["hostname"] for i in d["items"])')" "200 site2-sw-access-01"
    # The request that docs/install.md shows under "Automation", typed as it is there.
    api GET '/items?filter=lifecycle_state:eq:Prod&sort=hostname'
    expect "S11 the request of docs/install.md, items in Prod by host name, finds its two" \
        "$status $(json '" ".join(i["hostname"] for i in d["items"])')" "200 site2-sw-access-02 site2-sw-core-01"
    long=$(printf '(a|aa)+%.0s' $(seq 40))
    authorized GET /hirdir/api/v1/items --get --data-urlencode "filter=hostname:regex:$long"
    expect "S11 a pattern of ${#long} characters is refused with 422, as a problem with the filter" \
        "$status $(json 'd["errors"][0]["field"]')" "422 filter"
    check "S11 and the message says how long a pattern may be" \
        contains "$(json 'd["errors"][0]["message"]')" "at most 200 characters"
    request GET /hirdir/api/v1/health/ready
    expect "S11 the server still answers its health probe" "$status" 200

    api POST "/items/$first/transition" '{"to": "Assigned", "reason": "received", "row_version": 1}'
    expect "S10 POST /hirdir/api/v1/items/{hid}/transition moves the first item from Delivered to Assigned" \
        "$status $(json_field lifecycle_state) $(json_field disposition)" "200 Assigned Staging"
    api POST "/items/$first/transition" "{\"to\": \"Prod\", \"reason\": \"deployed\", \"row_version\": $(json_field row_version)}"
    expect "S10 a move the rules do not list, Assigned to Prod, is refused" "$status" 422
    api GET "/items/$first/history"
    expect "S10 GET /hirdir/api/v1/items/{hid}/history holds the creation and the move, newest first, each with who" \
        "$status $(json '[[e["action"], e["actor_name"]] for e in d["items"]]')" \
        "200 [[\"transition\", \"$admin\"], [\"create\", \"$admin\"]]"
    expect "S10 the move is recorded with from, to and why" \
        "$(json 'sorted([c["field"], c["old"], c["new"]] for c in d["items"][0]["changes"] if c["field"] in ("lifecycle_state", "state_reason"))')" \
        '[["lifecycle_state", "Delivered", "Assigned"], ["state_reason", null, "received"]]'
    api GET /items
    items_total=$(json_field total)
    expect "pkg the item list holds the four items" "$status $items_total" "200 4"
}
