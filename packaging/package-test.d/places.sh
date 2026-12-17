# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- regions, sites, locations, contacts and the people of an owner --------------------------

# places PATH...: for each path, the items and the components that the tree of the last
# answer has at or beneath that place, or null where the tree has no such place.
places() {
    python3 -c '
import json, sys

found = {}

def walk(node):
    found[node["path"]] = [node["items"], node["component_count"]]
    for child in node["children"]:
        walk(child)

for root in json.load(open(sys.argv[1], encoding="utf-8"))["roots"]:
    walk(root)
print(json.dumps([found.get(path) for path in sys.argv[2:]]))' "$work/body" "$@"
}

# What the three counts beside the tree of the last answer say, each as items and
# components: totals, unplaced and hidden.
beside() {
    json '[[d[k]["items"], d[k]["component_count"]] for k in ("totals", "unplaced", "hidden")]'
}

# Whether the roots of the last tree, what is nowhere and what is hidden add up to the
# totals, in items and in components.
adds_up() {
    json 'all(sum(r[k] for r in d["roots"]) + d["unplaced"][k] + d["hidden"][k] == d["totals"][k] for k in ("items", "component_count"))'
}

# in_force ROLE: what the last answer of .../effective has for one role: the level it
# is from, the path of that level, whether a level stopped the search, and the names.
in_force() {
    json '[[c["source"], c["source_path"], c["stopped"], [p["name"] for p in c["contacts"]]] for c in d["contacts"] if c["role"] == "'"$1"'"][0]'
}

# examples_within PATH: how many items examples/items.csv has at or beneath a place, in
# the view a list shows by default: its own location, or that of the item it is in, and
# neither a draft nor an archived one. With no path, those that are nowhere.
examples_within() {
    python3 -c '
import csv, sys

rows = list(csv.DictReader(open("examples/items.csv", encoding="utf-8", newline="")))
known = {r[key]: r for r in rows for key in ("serial_number", "hostname", "asset_tag", "name") if r[key]}

def own(r, field):
    while not r[field] and r["parent"]:
        r = known[r["parent"]]
    return r[field]

def within(r, path):
    where = own(r, "location")
    return (where == path or where.startswith(path + " > ")) if path else not where

view = [r for r in rows if r["record_status"] == "active" and own(r, "lifecycle_state") != "Archived"]
print(sum(1 for r in view if within(r, sys.argv[1])))' "${1:-}"
}

# location_at PATH: the HID of the location that has that path.
location_at() {
    authorized GET "$prefix/api/v1/locations" --get --data-urlencode "filter=location:within:$1" \
        --data-urlencode 'include_drafts=true'
    json '[l["hid"] for l in d["items"] if l["path"] == "'"$1"'"][0]'
}

# How many regions, sites, locations, contacts, operators, contact assignments and
# members of owners there are, the drafts and the retired among them, on one line.
people_and_places() {
    local name counted=""
    for name in regions sites locations contacts operators contact-assignments; do
        api GET "/$name?include_drafts=true&include_archived=true&limit=1000"
        counted="$counted$(json 'd["total"] if isinstance(d, dict) else len(d)') "
    done
    api GET '/owners?include_archived=true&limit=1000'
    echo "$counted$(json 'sum(len(o["members"]) for o in d["items"])')"
}

# examples_places BEFORE: what the examples show of 0.5.0, looked for while they are
# loaded: the tree of places with what the files put in each, a draft site that the
# default view leaves out, the contacts of a room with the level each came from, an
# office that takes no shipments, and the one item that is with an owner outside the
# team. BEFORE is what people_and_places said before the files were loaded: after an
# upgrade, the places that the upgrade pass made are there, retired.
examples_places() {
    local name made room rack store office wanted=""
    room='Americas > Central > Site-2 > Building 1 > Floor 1 > Room 102'
    rack="$room > Rack A1"
    store='Americas > Central > Site-2 > Store Room'
    office='Americas > East > Site-1 > Comms Room'

    for name in regions sites locations contacts operators contact-assignments owner-members; do
        wanted="$wanted$(table 'len(rows)' "examples/$name.csv") "
    done
    expect "S12 the regions, the sites, the locations, the contacts, the operators, the assignments and the members of the owners of the examples are there, the draft site and its room among them: each list holds what its file holds ($wanted), beside what there was ($1)" \
        "$(people_and_places)" \
        "$(python3 -c 'import sys; print(*(int(a) + int(b) for a, b in zip(sys.argv[1].split(), sys.argv[2].split())))' "$1" "$wanted")"

    api GET '/geography/tree?locations=false'
    expect "S24 GET $prefix/api/v1/geography/tree?locations=false shows the regions and sites of the examples: Americas with its two regions, Central with Site-2 and East with Site-1, and not Site-3, which is a draft" \
        "$status $(json '(lambda walk: [walk(walk, r) for r in d["roots"]])(lambda walk, n: [n["level"], n["name"]] + [walk(walk, c) for c in n["children"]])')" \
        '200 [["region", "Americas", ["region", "Central", ["site", "Site-2"]], ["region", "East", ["site", "Site-1"]]]]'
    api GET '/geography/tree'
    expect "S24 with its locations, the tree counts at each place the items that examples/items.csv puts at or beneath it, a minor item where the item it is in is: Americas, Site-2, Room 102 and the rack within it, and those that are nowhere" \
        "$status $(places Americas 'Americas > Central > Site-2' "$room" "$rack" | python3 -c 'import json, sys; print(json.dumps([place[0] for place in json.load(sys.stdin)]))') $(json 'd["unplaced"]["items"]')" \
        "200 [$(examples_within Americas), $(examples_within 'Americas > Central > Site-2'), $(examples_within "$room"), $(examples_within "$rack")] $(examples_within)"
    expect "S24 and what is in the tree, what is nowhere and what is hidden add up to the totals" "$(adds_up)" true
    made=$(places "$rack")
    authorized GET "$prefix/api/v1/reports/summary" --get --data-urlencode "filter=location:within:$rack"
    expect "S24 the rack holds the components that the summary counts for the items within it, and the item list finds as many items there" \
        "$made" "[[$(json 'd["totals"]["items"]'), $(json 'd["totals"]["component_count"]')]]"
    api GET '/geography/tree?include_drafts=true&locations=false'
    expect "S24 asked for with the drafts, the tree has Site-3 too, with the one item that is there" \
        "$status $(places 'Americas > Central > Site-3')" "200 [[1, 1]]"

    api GET "/locations/$(location_at "$room")/effective"
    expect "S25 GET $prefix/api/v1/locations/{hid}/effective for Room 102 of the examples: the shipping contact of its site, the technical contact of its building and not the two of the region, the operational and the escalation contact of Americas, and nobody for the federal role" \
        "$status $(in_force shipping) $(in_force technical) $(in_force operational) $(in_force escalation) $(in_force federal)" \
        '200 ["site", "Americas > Central > Site-2", false, ["Sam Okafor"]] ["location", "Americas > Central > Site-2 > Building 1", false, ["Lee Marchetti"]] ["region", "Americas", false, ["Network Operations Desk"]] ["region", "Americas", false, ["Robin Achterberg"]] ["none", null, false, []]'
    expect "S25 its shipping address is the street address of its site, which says that deliveries go there and has no other entered, in place of the address of the region above; the instructions are those of the site, in place of the region's" \
        "$(json '[d["ship_address"]["source"], d["ship_address"]["same_as_address"], d["ship_address"]["value"]["address1"], d["ship_address"]["value"]["city"], d["ship_address"]["overrides_path"], d["ship_instructions"]["source"], d["ship_instructions"]["value"], d["ship_instructions"]["overrides_path"]]')" \
        '["site", true, "100 Example Way", "Springfield", "Americas > Central", "site", "Dock B, weekdays 08:00 to 15:00", "Americas"]'
    api GET "/locations/$(location_at 'Americas > Central > Site-3 > Suite 300')/effective"
    expect "S25 the room of the site that is a draft, which has no address at all, has the shipping address that its region has, taken whole, and the instructions of the region above that, by themselves" \
        "$status $(json '[d["ship_address"]["source"], d["ship_address"]["source_path"], d["ship_address"]["same_as_address"], d["ship_address"]["value"]["address1"], d["ship_instructions"]["source"], d["ship_instructions"]["source_path"]]')" \
        '200 ["region", "Americas > Central", false, "500 Depot Road", "region", "Americas"]'
    api GET "/locations/$(location_at "$store")/effective"
    expect "S26 the store room, which is in no building, has the two technical contacts of the region, in their order, and instructions of its own" \
        "$status $(in_force technical) $(json '[d["ship_instructions"]["source"], d["ship_instructions"]["value"]]')" \
        '200 ["region", "Americas", false, ["Dana Whitfield", "Robin Achterberg"]] ["own", "Leave with the store keeper; a signature is needed"]'
    api GET "/locations/$(location_at "$office")/effective"
    expect "S26 the small office says that nobody takes shipments there: its room has no shipping contact, and the search stopped at its site; its shipping address is the one its site has entered, which is not its street address" \
        "$status $(in_force shipping) $(json '[d["ship_address"]["source"], d["ship_address"]["same_as_address"], d["ship_address"]["value"]["address1"], d["ship_address"]["value"]["address2"]]')" \
        '200 ["site", "Americas > East > Site-1", true, []] ["site", false, "210 Sample Street", "Mail room"]'

    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=owner_exception:eq:true hostname:glob:site?-*' --data-urlencode 'include_archived=true'
    made=$(table '[[r["label"], r["exception_reason"]] for r in rows if r["is_external"] == "true"][0]' examples/owners.csv)
    expect "S28 one item of the examples is with an owner outside the team: it is marked as an exception, with the reason that examples/owners.csv gives for that owner, and has none of its own" \
        "$status $(json '[[i["hostname"], [i["owner"]["label"], i["owner_exception_reason"]], i["owner_exception"]] for i in d["items"]]')" \
        "200 $(table '[[r["hostname"], '"$made"', True] for r in rows if r["owner"] == '"$made"'[0]]' examples/items.csv)"

    # The operators of the examples: one label is open, a stack gives its switches its
    # operator, a controller domain the controllers of the cluster within it, a room
    # what is in it, and a site what is there.
    api GET '/operators?limit=1000'
    made="$status $(json 'sorted([o["label"], o["is_open"]] for o in d["items"] if o["is_open"])')"
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=hostname:in:site2-sw-core-01,site2-wlc-01,site2-fw-oob-01,site1-sw-floor-01' --data-urlencode 'include_archived=true' --data-urlencode 'sort=hostname'
    expect "pkg the one operator of the examples that has nobody behind it is open; a switch of the core stack has the operator of its stack, a controller that of the domain its cluster is in, a firewall its own, and the switch of the small office that of its site, which is the open one" \
        "$made $status $(json '[[i["hostname"], i["effective"]["operator_hid"]["label"], i["effective"]["operator_hid"]["source"], i["effective"]["operator_hid"]["source_label"], i["effective"]["operator_hid"]["is_open"]] for i in d["items"]]')" \
        '200 [["OP6", true]] 200 [["site1-sw-floor-01", "OP6", "site", "Americas > East > Site-1", true], ["site2-fw-oob-01", "PR", "own", null, false], ["site2-sw-core-01", "LM", "device_group", "site2-sw-core", false], ["site2-wlc-01", "TL", "device_group", "site2-wireless", false]]'
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=location:within:Americas > Central > Site-2 > Building 1 > Lab'
    made=$(json 'sorted({(i["effective"]["operator_hid"]["label"], i["effective"]["operator_hid"]["source"]) for i in d["items"]})')
    api GET '/reports/summary?by=operator&operators=true'
    expect "pkg what is in the lab has the operator of that room; the summary by operator has a row for each label that is in force for something and one for what nobody is assigned to, each item in one row, and with operators=true each row names its own operator" \
        "$made $status $(json '[sorted(r["label"] or "" for r in d["rows"]), sum(r["items"] for r in d["rows"]) == d["totals"]["items"], all([o["label"] for o in r["operators"]] == [r["label"]] for r in d["rows"])]')" \
        '[["RA", "location"]] 200 [["", "DW", "LM", "PR", "RA", "TL"], true, true]'

    # What is planned: a spare that is in the store room is meant for the site that is
    # a draft, and stays where it is until that site is in use.
    api GET '/items?filter=hostname:eq:site2-sw-access-08'
    made=$(json '[[i["location"]["name"], i["planned_location"]["path"], i["effective"]["planned_location_hid"]["source"]] for i in d["items"]]')
    api GET '/geography/tree?include_drafts=true&locations=false'
    expect "pkg a spare of the examples is in the store room and planned for the room of the draft site; the tree, asked for with the drafts, says that one item is planned for that site, and counts it where it is" \
        "$made $status $(json '(lambda walk: [n for r in d["roots"] for n in walk(walk, r)])(lambda walk, n: ([[n["name"], n["planned"], n["planned_groups"]]] if n["planned"] else []) + [m for c in n["children"] for m in walk(walk, c)])')" \
        '[["Store Room", "Americas > Central > Site-3 > Suite 300", "own"]] 200 [["Americas", 1, 0], ["Central", 1, 0], ["Site-3", 1, 0]]'
    api GET '/reports/management'
    made=$(json '[d["by"], sorted(r["label"] or "" for r in d["rows"]), sum(r["items"] for r in d["rows"]) == d["totals"]["items"]]')
    api GET '/reports/management?by=region'
    expect "pkg GET $prefix/api/v1/reports/management with no by is by site: a row for Site-2 and one for the items that are nowhere, which add up to the totals; by region, Americas and Central hold the same items, each of them once in the totals" \
        "$made $status $(json '[sorted([r["label"] or "", r["items"] == d["totals"]["items"] - [n["items"] for n in d["rows"] if n["key"] is None][0]] for r in d["rows"] if r["key"])]')" \
        '["site", ["", "Americas > Central > Site-2"], true] 200 [[["Americas", true], ["Americas > Central", true]]]'
}

# The records that 0.5.0 added, made through nginx under the prefix: scenarios S24 to
# S28 of docs/build-plan.md, each in small, and the location half of S18. files() runs
# this while the examples are loaded, so everything here has a name of its own, and the
# tree is asked for with a filter that finds these items alone. Every name is invented.
# What is made here stays, for hirdir admin reset to clear with the examples.
geography() {
    section "regions, sites, locations, contacts and the people of an owner through nginx under $prefix/"
    local land central east site building room other elsewhere staging made number
    local switch_model supply_model switches=() supply nowhere staged placed=""
    local pat sam lee robin desk assigned events team outside member second annex annex_room
    local view='serial_number:glob:PKG0000G*'
    local here='Package Test Land > Central > Package Test Site'

    # S24: paths, and roll-up counts at every level.
    api POST /regions '{"name": "Package Test Land", "code": "PTL", "ship_instructions": "Ring the package test desk a day ahead"}'
    made="$status $(json_field path)"
    land=$(json_field hid)
    api POST /regions "{\"name\": \"Central\", \"parent_region_hid\": \"$land\"}"
    made="$made $status $(json_field path)"
    central=$(json_field hid)
    api POST /regions "{\"name\": \"East\", \"parent_region_hid\": \"$land\"}"
    east=$(json_field hid)
    expect "S24 POST $prefix/api/v1/regions makes a region and two regions beneath it, whose names the examples have beneath a region of their own: each has its path" \
        "$made $status $(json_field path)" \
        "201 Package Test Land 201 Package Test Land > Central 201 Package Test Land > East"
    api POST /sites "{\"name\": \"Package Test Site\", \"region_hid\": \"$central\", \"code\": \"PTS\", \"address1\": \"1 Sample Square\", \"city\": \"Riverton\", \"ship_address1\": \"1 Sample Square\", \"ship_address2\": \"Rear gate\", \"ship_city\": \"Riverton\", \"ship_state\": \"NY\", \"ship_postal_code\": \"00000\", \"ship_country\": \"US\"}"
    made="$status $(json_field path)"
    site=$(json_field hid)
    api POST /locations "{\"name\": \"Building 9\", \"site_hid\": \"$site\", \"kind\": \"building\"}"
    made="$made | $status $(json_field path)"
    building=$(json_field hid)
    api POST /locations "{\"name\": \"Room 902\", \"site_hid\": \"$site\", \"parent_location_hid\": \"$building\", \"kind\": \"room\"}"
    room=$(json_field hid)
    expect "S24 POST $prefix/api/v1/sites and $prefix/api/v1/locations: a site in the region beneath, a building in it and a room in the building, each with its path" \
        "$made | $status $(json '[d["path"], d["depth"], d["kind"]]')" \
        "201 $here | 201 $here > Building 9 | 201 [\"$here > Building 9 > Room 902\", 1, \"room\"]"
    api POST /locations "{\"name\": \"Building 8\", \"site_hid\": \"$site\", \"kind\": \"building\"}"
    other=$(json_field hid)
    api POST /locations "{\"name\": \"Room 801\", \"site_hid\": \"$site\", \"parent_location_hid\": \"$other\", \"kind\": \"room\"}"
    elsewhere=$(json_field hid)
    api POST /locations "{\"name\": \"Staging\", \"site_hid\": \"$site\", \"record_status\": \"draft\"}"
    staging=$(json_field hid)
    api POST /locations "{\"name\": \"Room 902\", \"site_hid\": \"$site\", \"parent_location_hid\": \"$building\"}"
    made="$status $(json 'd["errors"][0]["field"]')"
    api POST /locations "{\"name\": \"Hall > Annex\", \"site_hid\": \"$site\"}"
    expect "pkg a second building with a room, and a location that is a draft; a second Room 902 in the same building is refused, and so is a name that holds the mark between the names of a path" \
        "$made $status $(json 'd["errors"][0]["field"]')" "409 name 422 name"

    api GET '/catalog-entries?filter=pid:eq:PT-48P'
    switch_model=$(json 'd["items"][0]["hid"]')
    api GET '/catalog-entries?filter=pid:eq:PT-PWR-715'
    supply_model=$(json 'd["items"][0]["hid"]')
    # Two switches in the room, one in the building, one that is nowhere, one in the
    # location that is a draft, and a power supply in the first switch of the room.
    made=""
    for number in "1:$room" "2:$room" "3:$building" "4:" "5:$staging"; do
        made=${number#*:}
        api POST /items "{\"catalog_entry_hid\": \"$switch_model\", \"serial_number\": \"PKG0000G00${number%%:*}\", \"hostname\": \"pkgtest-geo-0${number%%:*}\", \"lifecycle_state\": \"Prod\"${made:+, \"location_hid\": \"$made\"}}"
        placed="$placed$status "
        switches+=("$(json_field hid)")
    done
    api POST /items "{\"catalog_entry_hid\": \"$supply_model\", \"serial_number\": \"PKG0000G0P1\", \"parent_item_hid\": \"${switches[0]}\", \"position\": \"PS-A\"}"
    supply=$(json_field hid)
    expect "S24 five switches are made, two in the room, one in the building, one nowhere and one in the location that is a draft, and a power supply in the first: it is where its switch is, with the source parent_item" \
        "$placed$status $(json '[d["location_hid"], d["effective"]["location_hid"]["label"], d["effective"]["location_hid"]["source"], d["effective"]["location_hid"]["site"]]')" \
        "201 201 201 201 201 201 [null, \"$here > Building 9 > Room 902\", \"parent_item\", \"Package Test Site\"]"
    authorized GET "$prefix/api/v1/geography/tree" --get --data-urlencode "filter=$view"
    expect "S24 GET $prefix/api/v1/geography/tree for these items alone: three items and two components in the room, four and three in the building, the site and both regions above it, none in the other region" \
        "$status $(places "$here > Building 9 > Room 902" "$here > Building 9" "$here" 'Package Test Land > Central' 'Package Test Land' 'Package Test Land > East' "$here > Staging")" \
        '200 [[3, 2], [4, 3], [4, 3], [4, 3], [4, 3], [0, 0], null]'
    expect "S24 beside the tree: six items and five components in all, one of each nowhere, and one of each hidden, in the location that is a draft, which the tree leaves out; the three add up to the totals" \
        "$(beside) $(adds_up)" '[[6, 5], [1, 1], [1, 1]] true'
    authorized GET "$prefix/api/v1/geography/tree" --get --data-urlencode "filter=$view" --data-urlencode 'include_drafts=true' --data-urlencode "root=$here"
    expect "S24 asked for with the drafts and from the site alone, the tree is the site with the draft location in it and nothing hidden, beside the counts of the whole view" \
        "$status $(json '[[r["level"], r["name"], r["items"]] for r in d["roots"]]') $(places "$here > Staging") $(beside)" \
        '200 [["site", "Package Test Site", 5]] [[1, 1]] [[6, 5], [1, 1], [0, 0]]'
    api GET '/geography/tree'
    expect "S24 and over everything there is, the examples too, what is in the tree, what is nowhere and what is hidden add up to the totals" \
        "$status $(adds_up)" "200 true"
    made=""
    for number in "location:within:$here > Building 9 > Room 902" 'location:within:Package Test Land' "location:within:$site" 'location:empty:true' 'site:eq:Package Test Site' 'region:eq:East'; do
        authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=$view $number" --data-urlencode 'limit=1'
        made="$made$status $(json_field total) "
    done
    expect "S24 the item list finds by the same paths: three within the room, five within the region, the one in the draft location among them, five within the site by its HID, one that is nowhere, five by the name of the site and none by the name of the other region" \
        "$made" "200 3 200 5 200 5 200 1 200 5 200 0 "

    # S18, the half that came with 0.5.0: a switch is moved, and its minor item with it.
    api GET "/items/${switches[0]}"
    api PATCH "/items/${switches[0]}" "{\"row_version\": $(json_field row_version), \"location_hid\": \"$elsewhere\"}"
    made="$status $(json 'd["location"]["path"]')"
    api GET "/items/$supply"
    expect "S18 the first switch is moved to a room of the other building: its power supply is there too, from its parent, and nothing was written to it" \
        "$made | $status $(json '[d["effective"]["location_hid"]["label"], d["effective"]["location_hid"]["source"], d["location_hid"], d["row_version"]]')" \
        "200 $here > Building 8 > Room 801 | 200 [\"$here > Building 8 > Room 801\", \"parent_item\", null, 1]"
    authorized GET "$prefix/api/v1/geography/tree" --get --data-urlencode "filter=$view"
    expect "S18 and the tree follows: two items less in the room, two more in the other, and as many in the site" \
        "$status $(places "$here > Building 9 > Room 902" "$here > Building 8 > Room 801" "$here")" '200 [[1, 1], [2, 1], [4, 3]]'

    # S25: contacts are shown with the level they came from.
    made=""
    for number in 'Pat Whitfield:pat.whitfield' 'Sam Lindqvist:sam.lindqvist' 'Lee Raman:lee.raman' 'Robin Okafor:robin.okafor' 'Package Test Desk:pkgtest.desk'; do
        api POST /contacts "{\"name\": \"${number%%:*}\", \"email\": \"${number#*:}@example.net\", \"organization\": \"Package Test Team\"}"
        made="$made$status "
        case ${number%% *} in
            Pat) pat=$(json_field hid) ;;
            Sam) sam=$(json_field hid) ;;
            Lee) lee=$(json_field hid) ;;
            Robin) robin=$(json_field hid) ;;
            *) desk=$(json_field hid) ;;
        esac
    done
    api POST /contacts '{"name": "Somebody Else", "email": "PAT.WHITFIELD@example.net"}'
    expect "S25 POST $prefix/api/v1/contacts makes five contacts; a sixth with the email address of the first, written in capitals, is refused" \
        "$made$status $(json 'd["errors"][0]["field"]')" "201 201 201 201 201 409 email"
    api POST /contact-assignments "{\"contact_hid\": \"$pat\", \"role\": \"technical\", \"region_hid\": \"$land\"}"
    made=$status
    assigned=$(json_field hid)
    api POST /contact-assignments "{\"contact_hid\": \"$sam\", \"role\": \"shipping\", \"site_hid\": \"$site\"}"
    made="$made $status"
    api GET "/locations/$room/effective"
    expect "S25 a technical contact on the region and a shipping contact on the site: GET $prefix/api/v1/locations/{hid}/effective shows the room both, each with the level it came from, and an entry with nobody for a role that no level has" \
        "$made $status $(in_force technical) $(in_force shipping) $(in_force escalation)" \
        "201 201 200 [\"region\", \"Package Test Land\", false, [\"Pat Whitfield\"]] [\"site\", \"$here\", false, [\"Sam Lindqvist\"]] [\"none\", null, false, []]"
    api GET "/sites/$site/effective"
    made="$status $(json_field level) $(in_force shipping)"
    api GET "/regions/$central/effective"
    expect "pkg GET $prefix/api/v1/sites/{hid}/effective and $prefix/api/v1/regions/{hid}/effective answer the same for a site and a region: the site has the shipping contact as its own, and the region beneath has the technical contact of the one above and no shipping contact" \
        "$made | $status $(json_field level) $(in_force technical) $(in_force shipping)" \
        "200 site [\"own\", \"$here\", false, [\"Sam Lindqvist\"]] | 200 region [\"region\", \"Package Test Land\", false, [\"Pat Whitfield\"]] [\"none\", null, false, []]"

    # S26: an override on a building holds when the contact of the region changes.
    api POST /contact-assignments "{\"contact_hid\": \"$lee\", \"role\": \"technical\", \"location_hid\": \"$building\"}"
    made=$status
    api PATCH "/contact-assignments/$assigned" "{\"row_version\": 1, \"contact_hid\": \"$robin\"}"
    made="$made $status"
    api GET "/locations/$room/effective"
    made="$made $status $(in_force technical)"
    api GET "/locations/$elsewhere/effective"
    expect "S26 the building is given a technical contact of its own, and the one of the region is changed: the room keeps the building's, and the room of the other building shows the new one of the region" \
        "$made | $status $(in_force technical)" \
        "201 200 200 [\"location\", \"$here > Building 9\", false, [\"Lee Raman\"]] | 200 [\"region\", \"Package Test Land\", false, [\"Robin Okafor\"]]"
    # None here, and do not look further up: an assignment with no contact.
    api POST /contact-assignments "{\"role\": \"shipping\", \"location_hid\": \"$other\", \"stop_inheritance\": true}"
    made=$status
    api POST /contact-assignments "{\"contact_hid\": \"$desk\", \"role\": \"shipping\", \"location_hid\": \"$other\"}"
    made="$made $status"
    api GET "/locations/$elsewhere/effective"
    made="$made $status $(in_force shipping)"
    api GET "/locations/$room/effective"
    expect "S26 the other building says that nobody takes shipments there, and takes no shipping contact beside that: its room has none, the search stopped at the building, and the room of the first building has the site's still" \
        "$made | $status $(in_force shipping)" \
        "201 409 200 [\"location\", \"$here > Building 8\", true, []] | 200 [\"site\", \"$here\", false, [\"Sam Lindqvist\"]]"
    # The shipping address is taken whole, and the instructions by themselves.
    expect "S26 the room has the shipping address of its site and the instructions of the region above" \
        "$(json '[d["ship_address"]["source"], d["ship_address"]["value"]["address2"], d["ship_address"]["value"]["state"], d["ship_instructions"]["source"], d["ship_instructions"]["value"]]')" \
        '["site", "Rear gate", "NY", "region", "Ring the package test desk a day ahead"]'
    api GET "/locations/$building"
    api PATCH "/locations/$building" "{\"row_version\": $(json_field row_version), \"ship_address1\": \"9 Sample Square\", \"ship_city\": \"Riverton\"}"
    made=$status
    api GET "/locations/$room"
    api PATCH "/locations/$room" "{\"row_version\": $(json_field row_version), \"ship_instructions\": \"Hand to the room keeper\"}"
    made="$made $status"
    api GET "/locations/$room/effective"
    expect "S26 the building is given two lines of a shipping address, and the room instructions of its own: the room has the address of the building whole, with nothing of the site's in the lines the building left out, its blank country read as the United States, and its own instructions" \
        "$made $status $(json '[d["ship_address"]["source"], d["ship_address"]["source_path"], d["ship_address"]["value"], d["ship_instructions"]["source"], d["ship_instructions"]["value"]]')" \
        "200 200 200 [\"location\", \"$here > Building 9\", {\"address1\": \"9 Sample Square\", \"address2\": null, \"city\": \"Riverton\", \"country\": null, \"country_name\": \"United States\", \"postal_code\": null, \"state\": null, \"state_name\": null}, \"own\", \"Hand to the room keeper\"]"

    # S27: a site is moved to another region.
    api POST /contact-assignments "{\"contact_hid\": \"$desk\", \"role\": \"operational\", \"region_hid\": \"$central\"}"
    made=$status
    api POST /contact-assignments "{\"contact_hid\": \"$pat\", \"role\": \"operational\", \"region_hid\": \"$east\"}"
    made="$made $status"
    api GET "/locations/$room/effective"
    expect "S27 an operational contact on each of the two regions beneath: the room shows the one of the region its site is in" \
        "$made $status $(in_force operational)" \
        '201 201 200 ["region", "Package Test Land > Central", false, ["Package Test Desk"]]'
    authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=$view" --data-urlencode 'include_drafts=true' --data-urlencode 'sort=serial_number'
    keep placed
    api GET '/audit-events?limit=1'
    events=$(json_field total)
    api GET "/sites/$site"
    api PATCH "/sites/$site" "{\"row_version\": $(json_field row_version), \"region_hid\": \"$east\"}"
    made="$status $(json_field path)"
    api GET "/locations/$room"
    expect "S27 PATCH $prefix/api/v1/sites/{hid} gives the site the other region: its path and the path of the room follow, and the room was not written to" \
        "$made | $status $(json '[d["path"], d["row_version"]]')" \
        "200 Package Test Land > East > Package Test Site | 200 [\"Package Test Land > East > Package Test Site > Building 9 > Room 902\", 2]"
    api GET "/locations/$room/effective"
    made="$status $(in_force operational)"
    authorized GET "$prefix/api/v1/geography/tree" --get --data-urlencode "filter=$view"
    expect "S27 the room shows the operational contact of the region its site is in now, and the tree has the items beneath that region and none beneath the other" \
        "$made | $status $(places 'Package Test Land > East' 'Package Test Land > Central' 'Package Test Land' 'Package Test Land > East > Package Test Site')" \
        '200 ["region", "Package Test Land > East", false, ["Pat Whitfield"]] | 200 [[4, 3], [0, 0], [4, 3], [4, 3]]'
    authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=$view" --data-urlencode 'include_drafts=true' --data-urlencode 'sort=serial_number'
    made=$(python3 -c '
import json, sys

was, now = (json.load(open(path, encoding="utf-8"))["items"] for path in sys.argv[1:3])
same = [(i["hid"], i["row_version"], i["updated_at"]) for i in was] == [(i["hid"], i["row_version"], i["updated_at"]) for i in now]
regions = sorted({i["effective"]["location_hid"]["label"].split(" > ")[1] for i in now if i["effective"]["location_hid"]["label"]})
print(json.dumps([len(now), same, regions]))' "$work/kept-placed.json" "$work/body")
    authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=$view location:within:Package Test Land > East" --data-urlencode 'limit=1'
    expect "S27 no item was written to: each of the six is the record it was, at the row_version it had, and those that are somewhere show the new path; the item list finds five within the region the site is in now" \
        "$made $status $(json_field total)" '[6, true, ["East"]] 200 5'
    api GET '/audit-events?limit=1'
    expect "S27 and the move is one audit event, an update of the site that changed its region and nothing else" \
        "$status $(($(json_field total) - events)) $(json '[[e["record_type"], e["record_hid"], e["action"], e["changes"]] for e in d["items"]]')" \
        "200 1 [[\"site\", \"$site\", \"update\", [{\"field\": \"region_hid\", \"new\": \"$east\", \"old\": \"$central\"}]]]"

    # The reports, by site and by region.
    authorized GET "$prefix/api/v1/reports/summary" --get --data-urlencode "filter=$view" --data-urlencode 'by=site'
    made="$status $(json 'sorted([r["label"] or "", r["items"], r["component_count"]] for r in d["rows"])') $(json '[d["totals"]["items"], d["totals"]["component_count"]]')"
    authorized GET "$prefix/api/v1/reports/management" --get --data-urlencode "filter=$view" --data-urlencode 'by=region'
    expect "S27 the summary by site has a row for the site, labelled with its path, and one for the item that is nowhere; the management report by region has the items in the row of each region above them, and counts each once in its totals" \
        "$made | $status $(json 'sorted([r["label"] or "", r["items"]] for r in d["rows"])') $(json 'd["totals"]["items"]')" \
        '200 [["", 1, 1], ["Package Test Land > East > Package Test Site", 5, 4]] [6, 5] | 200 [["", 1], ["Package Test Land", 5], ["Package Test Land > East", 5]] 6'

    # A place is not retired while something is in it.
    api POST "/locations/$room/retire" '{"row_version": 2}'
    made="$status $(grep -c 'still holds 1 item' "$work/body")"
    api POST "/sites/$site/retire" '{"row_version": 2}'
    made="$made $status"
    api POST "/regions/$east/retire" '{"row_version": 1}'
    made="$made $status"
    api POST "/regions/$central/retire" '{"row_version": 1}'
    expect "pkg a room with an item in it is not retired, and the answer says what it still holds; nor is the site with its locations, nor the region with the site; the region that holds nothing now is" \
        "$made $status $(json_field record_status)" "409 1 409 409 200 retired"

    # A place is not brought back while what it is in is retired.
    api POST /locations "{\"name\": \"Annex\", \"site_hid\": \"$site\", \"kind\": \"building\"}"
    made=$status
    annex=$(json_field hid)
    api POST /locations "{\"name\": \"Annex Room\", \"site_hid\": \"$site\", \"parent_location_hid\": \"$annex\", \"kind\": \"room\"}"
    made="$made $status"
    annex_room=$(json_field hid)
    api POST "/locations/$annex_room/retire" '{"row_version": 1}'
    made="$made $status"
    api POST "/locations/$annex/retire" '{"row_version": 1}'
    made="$made $status"
    api PATCH "/locations/$annex_room" '{"row_version": 2, "record_status": "active"}'
    made="$made $status $(json 'd["errors"][0]["field"]')"
    api PATCH "/locations/$annex" '{"row_version": 2, "record_status": "active"}'
    made="$made $status"
    api PATCH "/locations/$annex_room" '{"row_version": 2, "record_status": "active"}'
    expect "pkg a building and the room in it are retired, the room first: the room is not brought back while its building is retired, and is once the building is" \
        "$made $status $(json_field record_status)" "201 201 200 200 422 record_status 200 200 active"

    # S28: an owner outside the team says why it is an exception, once, and what is
    # given to it is marked by that alone.
    authorized GET "$prefix/api/v1/owners" --get --data-urlencode 'filter=label:eq:Package Test Team'
    team=$(json 'd["items"][0]["hid"]')
    api POST /owners '{"label": "Package Test Facilities", "organization": "Building Services", "is_external": true}'
    made="$status $(json '[e["field"] for e in d["errors"]]')"
    api POST /owners '{"label": "Package Test Facilities", "organization": "Building Services", "is_external": true, "exception_reason": "Looks after the door controllers"}'
    expect "S28 POST $prefix/api/v1/owners refuses an owner outside the team that gives no reason, and takes it with one" \
        "$made $status $(json_field exception_reason)" '422 ["exception_reason"] 201 Looks after the door controllers'
    outside=$(json_field hid)
    nowhere=${switches[3]}
    api PATCH "/items/$nowhere" "{\"row_version\": 1, \"owner_hid\": \"$team\"}"
    made="$status $(json_field owner_exception)"
    api PATCH "/items/$nowhere" "{\"row_version\": 2, \"owner_hid\": \"$outside\", \"owner_exception_reason\": \"A reason of the item's own\"}"
    made="$made $status $(json '[e["field"] for e in d["errors"]]')"
    api PATCH "/items/$nowhere" "{\"row_version\": 2, \"owner_hid\": \"$outside\"}"
    expect "S28 an item with an owner of the team is no exception; given the owner outside the team, it has no reason of its own to give, and with nothing more said it is marked as an exception, with the reason of that owner" \
        "$made $status $(json '[d["owner"]["label"], d["owner_exception"], d["owner_exception_reason"]]')" \
        '200 false 422 ["owner_exception_reason"] 200 ["Package Test Facilities", true, "Looks after the door controllers"]'
    authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=$view owner_exception:eq:true"
    made="$status $(json '[i["serial_number"] for i in d["items"]]')"
    api GET "/items/${switches[0]}"
    api PATCH "/items/${switches[0]}" "{\"row_version\": $(json_field row_version), \"owner_hid\": \"$outside\"}"
    made="$made $status"
    api GET "/items/$supply"
    expect "S28 GET $prefix/api/v1/items?filter=owner_exception:eq:true finds it; a minor item of an item that is with such an owner is marked too, with the same reason, and has its owner from the item it is in" \
        "$made $(json '[d["owner_exception"], d["owner_exception_reason"], d["effective"]["owner_hid"]["source"]]')" \
        '200 ["PKG0000G004"] 200 [true, "Looks after the door controllers", "parent_item"]'
    api POST /device-groups "{\"type\": \"custom\", \"name\": \"pkgtest-doors\", \"owner_hid\": \"$outside\"}"
    made="$status $(json '[d["owner_exception"], d["owner_exception_reason"]]')"
    api GET "/owners/$outside"
    api PATCH "/owners/$outside" "{\"row_version\": $(json_field row_version), \"exception_reason\": \"Runs the door controllers\"}"
    made="$made $status"
    api GET "/items/${switches[0]}"
    made="$made $(json '[d["owner_exception_reason"], d["row_version"]]')"
    api PATCH "/items/$nowhere" "{\"row_version\": 3, \"owner_hid\": \"$team\"}"
    expect "S28 a device group that is given that owner is marked likewise; the reason is changed on the owner, and the item shows the new one with nothing written to it; an item given back to an owner of the team is no exception and shows no reason" \
        "$made $status $(json '[d["owner_exception"], d["owner_exception_reason"]]')" \
        '201 [true, "Looks after the door controllers"] 200 ["Runs the door controllers", 3] 200 [false, null]'

    # The people of an owner: one primary where there are any.
    api POST "/owners/$team/members" "{\"contact_hid\": \"$pat\", \"role\": \"alternate\"}"
    made="$status $(json 'd["errors"][0]["field"]')"
    api POST "/owners/$team/members" "{\"contact_hid\": \"$pat\"}"
    made="$made $status $(json_field role)"
    member=$(json_field hid)
    api POST "/owners/$team/members" "{\"contact_hid\": \"$lee\"}"
    made="$made $status $(json_field role)"
    second=$(json_field hid)
    api POST "/owners/$team/members" "{\"contact_hid\": \"$lee\"}"
    expect "pkg POST $prefix/api/v1/owners/{hid}/members: the first person of an owner is its primary, and is refused as an alternate; the second is an alternate; the same person a second time is refused" \
        "$made $status" "422 role 201 primary 201 alternate 409"
    api PATCH "/owners/$team/members/$second" '{"row_version": 1, "role": "primary"}'
    made=$status
    api GET "/owners/$team"
    made="$made $(json 'sorted([m["contact"]["name"], m["role"]] for m in d["members"])')"
    api DELETE "/owners/$team/members/$second"
    made="$made $status"
    api DELETE "/owners/$team/members/$member"
    made="$made $status"
    api DELETE "/owners/$team/members/$second"
    made="$made $status"
    api GET "/owners/$team"
    expect "pkg the second is made primary, and the first is an alternate by the same change; the primary is not removed while another remains, the alternate is, and then the primary, which leaves the owner with nobody" \
        "$made $(json 'd["members"]')" \
        '200 [["Lee Raman", "primary"], ["Pat Whitfield", "alternate"]] 409 204 204 []'
    api POST "/owners/$team/members" "{\"contact_hid\": \"$sam\"}"
    expect "pkg and it is given a person again, who is its primary" "$status $(json_field role)" "201 primary"

    # In a file of the people of an owner, the row of the primary is worked first,
    # wherever it stands.
    printf '%s\n' 'owner,contact,role' 'Package Test Facilities,robin.okafor@example.net,alternate' 'Package Test Facilities,pkgtest.desk@example.net,primary' >"$work/people.csv"
    send "/imports/preview?entity=owner_members&file_name=people.csv" "$work/people.csv"
    made="$status $(job_counts)"
    apply_job "/imports/$(json 'd["job"]["hid"]')/apply"
    made="$made $status $(job_counts)"
    api GET "/owners/$outside/members"
    expect "pkg a file of the people of an owner that has none, with the row of the alternate before that of the primary, is previewed and applied whole, and GET $prefix/api/v1/owners/{hid}/members lists the two as a page" \
        "$made $status $(json '[d["total"], sorted([m["contact"]["name"], m["role"]] for m in d["items"])]')" \
        '201 ["previewed", 2, 2, 0, 0, 0] 202 ["applied", 2, 2, 0, 0, 0] 200 [2, [["Package Test Desk", "primary"], ["Robin Okafor", "alternate"]]]'

    # Every record of the new kinds, the examples' and these, exported and imported back.
    for number in contacts operators regions sites locations contact_assignments owners owner_members; do
        api POST /exports "{\"entity\": \"$number\", \"format\": \"csv\", \"own_values\": true, \"include_archived\": true, \"include_drafts\": true}"
        cp "$work/body" "$work/back-$number.csv"
        staged=$(table 'len(rows)' "$work/back-$number.csv")
        send "/imports/preview?entity=$number&file_name=$number.csv" "$work/back-$number.csv"
        made="$status $(job_counts)"
        api POST /exports "{\"entity\": \"$number\", \"format\": \"json\", \"own_values\": true, \"include_archived\": true, \"include_drafts\": true}"
        cp "$work/body" "$work/back-$number.json"
        send "/imports/preview?file_name=$number.json" "$work/back-$number.json" application/json
        expect "pkg an export of every record of $number ($staged rows) is imported back as it is, as CSV and as JSON: every row finds its record by HID, unchanged" \
            "$made $status $(job_counts)" \
            "$(preview_status "$staged") [\"previewed\", $staged, 0, 0, $staged, 0] $(preview_status "$staged") [\"previewed\", $staged, 0, 0, $staged, 0]"
    done
    api POST /exports '{"entity": "items", "format": "csv", "own_values": true, "include_drafts": true, "filter": "serial_number:glob:PKG0000G*", "sort": ["serial_number"]}'
    cp "$work/body" "$work/back-placed.csv"
    send "/imports/preview?entity=items&file_name=placed.csv" "$work/back-placed.csv"
    expect "pkg and an export of these items with their own values has the location of each as its path and its owner, no column for a reason of the item's own, and nothing for the minor item, which has both from its switch; it is imported back unchanged" \
        "$(table '["owner_exception_reason" in head, [[r["serial_number"], r["location"].rsplit(" > ", 1)[-1], r["owner"]] for r in rows]]' "$work/back-placed.csv") $status $(job_counts)" \
        '[false, [["PKG0000G001", "Room 801", "Package Test Facilities"], ["PKG0000G002", "Room 902", ""], ["PKG0000G003", "Building 9", ""], ["PKG0000G004", "", "Package Test Team"], ["PKG0000G005", "Staging", ""], ["PKG0000G0P1", "", ""]]] 201 ["previewed", 6, 0, 0, 6, 0]'
}

# What 0.5.0 added to the command line, on the examples: the tree of places, a location
# with what it has in force, the regions, a site that is moved and moved back, the
# management report by site, and the operators: listed, one handed over and left open
# again, one released, and the summary with the operators of each row. client_commands
# runs this, while the examples are loaded.
client_places() {
    local code=0 wanted site made room='Americas > Central > Site-2 > Building 1 > Floor 1 > Room 102'

    api GET '/geography/tree'
    wanted="$(json '[d["totals"]["items"], d["totals"]["component_count"]]' | tr -d '[],') | $(json '[d["unplaced"]["items"], d["unplaced"]["component_count"]]' | tr -d '[],') | $(places "$room > Rack A1" | tr -d '[],')"
    cli_run "$work/cli.tree" geography tree
    expect "S24 hirdir geography tree prints the regions, the sites and the locations of the examples with the items and the components that GET /geography/tree counts: all of them, those that are nowhere, and those of the rack" \
        "$code $(head -n 1 "$work/cli.tree" | xargs) | $(sed -n 's/^(all) *//p' "$work/cli.tree" | xargs) | $(sed -n 's/^(nowhere) *//p' "$work/cli.tree" | xargs) | $(sed -n 's/^ *Rack A1 *location *//p' "$work/cli.tree" | xargs)" \
        "0 PLACE LEVEL ITEMS COMPONENT_COUNT | $wanted"
    expect "S24 each place is beneath what it is in, and indented by how deep that is: Americas at the edge, and the rack six steps in" \
        "$(grep -c '^Americas ' "$work/cli.tree") $(grep -c '^            Rack A1 ' "$work/cli.tree")" "1 1"
    cli_run "$work/cli.tree" geography tree --root 'Americas > Central' --no-locations --include-drafts
    expect "S24 hirdir geography tree --root --no-locations --include-drafts starts from one region and stops at its sites, the draft among them" \
        "$code $(sed -n '2,4p' "$work/cli.tree" | awk '{print $1 ":" $2}' | xargs)" "0 Central:region Site-2:site Site-3:site"
    cli_run "$work/cli.place" locations show "$room"
    expect "S25 hirdir locations show takes a location by its path and prints what it has in force, each with the level it came from: the technical contact of the building, the shipping contact of the site, the shipping address, which is the street address of the site, its state and its country by their names in the lists, and the instructions of the site" \
        "$code | $(sed -n 's/^technical: *//p' "$work/cli.place") | $(sed -n 's/^shipping: *//p' "$work/cli.place") | $(sed -n 's/^ship_address: *//p' "$work/cli.place") | $(sed -n 's/^ship_instructions: *//p' "$work/cli.place")" \
        "0 | Lee Marchetti lee.marchetti@example.net +1 555 0102 (from Americas > Central > Site-2 > Building 1) | Sam Okafor sam.okafor@example.net +1 555 0110 (from Americas > Central > Site-2) | 100 Example Way, Springfield, Illinois, 00000, United States, its street address (from Americas > Central > Site-2) | Dock B, weekdays 08:00 to 15:00 (from Americas > Central > Site-2)"
    cli_run "$work/cli.regions" regions list --sort name
    expect "pkg hirdir regions list is a table of the three regions of the examples, each with its path" \
        "$code $(head -n 1 "$work/cli.regions" | xargs) | $(tail -n +2 "$work/cli.regions" | sed -E 's/^[0-9a-f-]{36} +//; s/  +.*//' | paste -sd ';')" \
        "0 HID PATH CODE RECORD_STATUS | Americas;Americas > Central;Americas > East"
    cli_run "$work/cli-regions.csv" regions list --format csv
    api POST /exports '{"entity": "regions", "format": "csv"}'
    expect "pkg and as csv it is the file that POST /exports gives for regions" \
        "$code $(sha256sum <"$work/cli-regions.csv")" "0 $(sha256sum <"$work/body")"

    api GET '/sites?filter=code:eq:S1'
    site=$(json 'd["items"][0]["hid"]')
    cli_run "$work/cli.move" sites move 'Americas > East > Site-1' 'Americas > Central'
    api GET "/sites/$site"
    expect "S27 hirdir sites move gives a site another region, and says what its path is now" \
        "$code $(cat "$work/cli.move" "$work/cli.err" | grep -c 'Americas > East > Site-1 is now Americas > Central > Site-1') $(json_field path)" \
        "0 1 Americas > Central > Site-1"
    api GET "/audit-events?record_hid=$site&limit=1"
    wanted=$(json '[[e["via"], e["action"], [c["field"] for c in e["changes"]]] for e in d["items"]]')
    cli_run "$work/cli.move" sites move "$site" 'Americas > East'
    api GET "/sites/$site"
    expect "S27 the move is one change of the site, made through the command line; moved back, by its HID, the site is where the examples have it" \
        "$wanted $code $(json_field path)" '[["cli", "update", ["region_hid"]]] 0 Americas > East > Site-1'
    cli_run "$work/cli.move" sites move 'Americas > East > Site-9' 'Americas > Central'
    expect "pkg a site that there is not exits with 4, and nothing is moved" "$code" 4

    one_day GET /reports/management -- cli_run "$work/cli-management.json" report management --format json
    cp "$work/cli-management.json" "$work/body"
    expect "pkg hirdir report management with no --by, as json, is what GET /reports/management gives, which is by site" \
        "$code $(json_field by) $(json 'd')" "0 site $answered"
    cli_run "$work/cli.management" report management
    expect "pkg and on a terminal it is a table with a line for the one site that has items, by its path, one for the items that are nowhere, and one for all" \
        "$code $(head -n 1 "$work/cli.management" | xargs) $(grep -c '^Americas > Central > Site-2 ' "$work/cli.management") $(grep -c '^(none) ' "$work/cli.management") $(grep -c '^(all) ' "$work/cli.management")" \
        "0 SITE ITEMS COMPONENT_COUNT EST_VALUE ANNUAL_SUPPORT_COST 1 1 1"

    # The operators: the labels of the examples, one handed over and left open again,
    # one of the test's own released, and the summary with the operators of each row.
    cli_run "$work/cli.operators" operators list
    expect "pkg hirdir operators list is a table of the six labels of the examples, each with the person behind it and, from 0.9.3, whether that person is a user, its scope, and says which is open" \
        "$code $(head -n 1 "$work/cli.operators" | xargs) | $(tail -n +2 "$work/cli.operators" | awk '{print $2 ":" $(NF - 1)}' | xargs) | $(grep -cw external "$work/cli.operators")" \
        "0 HID LABEL DESCRIPTION CONTACT SCOPE IS_OPEN RECORD_STATUS | DW:false LM:false OP6:true PR:false RA:false TL:false | 5"
    cli_run "$work/cli-operators.csv" operators list --format csv
    api POST /exports '{"entity": "operators", "format": "csv"}'
    expect "pkg and as csv it is the file that POST /exports gives for operators" \
        "$code $(sha256sum <"$work/cli-operators.csv")" "0 $(sha256sum <"$work/body")"
    cli_run "$work/cli.assign" operators assign OP6 facilities@example.net
    api GET '/operators?filter=label:eq:OP6'
    wanted="$code $(json '[[o["contact"]["name"], o["is_open"]] for o in d["items"]]')"
    api GET '/items?filter=hostname:eq:site1-sw-floor-01&include_archived=true'
    wanted="$wanted $(json '[[i["effective"]["operator_hid"]["contact"], i["effective"]["operator_hid"]["is_open"], i["row_version"]] for i in d["items"]]')"
    cli_run "$work/cli.assign" operators assign OP6 --open
    api GET '/operators?filter=label:eq:OP6'
    expect "pkg hirdir operators assign puts a person behind the open label, by an email address, and what the label is on shows that person with nothing written to it; with --open the label is left open again, as the examples have it" \
        "$wanted $code $(json '[[o["contact"], o["is_open"]] for o in d["items"]]')" \
        '0 [["Facilities Help Desk", false]] [["Facilities Help Desk", false, 1]] 0 [[null, true]]'
    api POST /operators '{"label": "CLI1"}'
    made=$(json_field hid)
    cli_run "$work/cli.release" operators release CLI1
    api GET "/operators/$made"
    wanted="$code $(json_field record_status)"
    cli_run "$work/cli.release" operators release NO-SUCH-LABEL
    expect "pkg hirdir operators release retires a label, which then stands for nothing; a label that there is not exits with 4" \
        "$wanted $code" "0 retired 4"
    one_day GET '/reports/summary?by=site&operators=true' -- cli_run "$work/cli-summary.json" report summary --by site --operators --format json
    cp "$work/cli-summary.json" "$work/body"
    expect "pkg hirdir report summary --by site --operators, as json, is what GET /reports/summary gives with operators=true: each site with the operators in force among its items" \
        "$code $(json 'd')" "0 $answered"
    cli_run "$work/cli.summary" report summary --by site --operators
    expect "pkg and on a terminal the table has a column of them at its end, each label with the support weight it carries, the most first" \
        "$code $(head -n 1 "$work/cli.summary" | awk '{print $NF}') $(grep -c '^Americas > Central > Site-2 .* TL [0-9.]*, PR ' "$work/cli.summary")" \
        "0 OPERATORS 1"
}

# What 0.6.0 added to the command line, on the examples: the six lists, a contract
# shown with what it has from its agreement, items put under a contract, a contract
# rolled into an agreement and taken out again, a contract renewed, a purchase request
# shown and a delivery received on one of its lines, the portfolio of a vendor, and
# the coverage, end-of-life, replacements and capacity reports. client_commands runs
# this, while the examples are loaded. What a report says of the examples moves with
# the calendar, so each is held against what the API answers at the same moment, and
# examples_cover() has held that against the files.
client_cover() {
    local code=0 wanted made name contract phones received said early late

    made=""
    for name in agreements:agreements contracts:contracts purchases:purchase_requests systems:external_systems registrations:registrations capacity:capacity_lines; do
        one_day POST /exports "{\"entity\": \"${name#*:}\", \"format\": \"csv\"}" -- \
            cli_run "$work/cli-list.csv" "${name%:*}" list --format csv
        [ "$code $(sha256sum <"$work/cli-list.csv")" = "0 $(sha256sum <"$work/body")" ] || made="$made${name%:*} "
    done
    expect "pkg hirdir agreements list, contracts list, purchases list, systems list, registrations list and capacity list, each as csv, write the very file that POST /exports gives for the agreements, the contracts, the purchase requests, the external systems, the registrations and the capacity lines" \
        "$made" ""
    cli_run "$work/cli.table" contracts list --filter 'agreement.name:eq:Cisco Enterprise Agreement' --sort number
    expect "pkg hirdir contracts list --filter is a table of the two contracts that the examples group into the Cisco agreement, each with the period it has from it" \
        "$code $(head -n 1 "$work/cli.table" | xargs) | $(tail -n +2 "$work/cli.table" | awk '{print $2 ":" $(NF - 4) ":" $(NF - 3)}' | xargs)" \
        "0 HID NUMBER VENDOR AGREEMENT STARTS_ON ENDS_ON STATUS COVERED_ITEMS RECORD_STATUS | CON-2025-0001:2025-01-01:2027-12-31 CON-2025-0002:2025-01-01:2027-12-31"
    cli_run "$work/cli-registrations.csv" registrations list --filter 'system.name:eq:NetWatch' --columns system,item,group,status --format csv
    expect "pkg hirdir registrations list --filter --columns, as csv, has the three registrations of the examples with the monitoring system, of a router, of the core stack, and the one that was removed" \
        "$code $(table '[head, sorted([r["item"], r["group"], r["status"]] for r in rows)]' "$work/cli-registrations.csv")" \
        '0 [["hid", "system", "item", "group", "status"], [["", "site2-sw-core", "registered"], ["AT-000133", "", "removed"], ["AT-000141", "", "registered"]]]'

    # A contract, with what it has from its agreement.
    api GET '/contracts?filter=number:eq:CON-2025-0001'
    wanted=$(json '[d["items"][0]["covered_items"], d["items"][0]["items_in_scope"]]')
    cli_run "$work/cli.contract" contracts show CON-2025-0001
    expect "pkg hirdir contracts show takes a contract by its number and prints it: what it has from its agreement is marked so, and what is its own is not; then the items it covers today and those in scope, as the API counts them, and a line for each item it has covered, the one whose cover was ended among them" \
        "$code | $(sed -n 's/^agreement: *//p' "$work/cli.contract") | $(sed -n 's/^ends_on: *//p' "$work/cli.contract") | $(sed -n 's/^support_level: *//p' "$work/cli.contract") | $(sed -n 's/^purchase_reference: *//p' "$work/cli.contract") | [$(sed -n 's/^items covered: *//p' "$work/cli.contract"), $(sed -n 's/^items in scope: *//p' "$work/cli.contract")] | $(grep -c ' C9300-48P ' "$work/cli.contract") $(grep -c -E '^site2-sw-floor-03 .* 2026-06-30 +no$' "$work/cli.contract")" \
        "0 | Cisco Enterprise Agreement | 2027-12-31 (agreement) | 24x7, four-hour response (agreement) | RITM0009121 | $wanted | 6 1"

    # Items are put under the contract that stands by itself: a preview, then --apply.
    contract=$(hid_of contracts 'number:eq:CON-2026-0107')
    phones=$(table 'sum(r["pid"] == "CP-8851-K9" for r in rows)' examples/items.csv)
    cli_run "$work/cli.out" contracts cover CON-2026-0107 --filter 'catalog.pid:eq:CP-8851-K9'
    made="$code $(matches "^$phones items would be covered by CON-2026-0107, 2026-09-01 to 2027-08-31\$" "$work/cli.out") $(matches 'nothing was changed' "$work/cli.err")"
    api GET "/contracts/$contract/coverage?limit=1"
    made="$made $(json_field total)"
    cli_run "$work/cli.out" contracts cover CON-2026-0107 --filter 'catalog.pid:eq:CP-8851-K9' --apply
    made="$made | $code $(matches "^$phones items are covered by CON-2026-0107" "$work/cli.out")"
    api GET "/contracts/$contract/coverage?limit=1"
    made="$made $(json_field total)"
    cli_run "$work/cli.out" contracts cover CON-2026-0107 --filter 'catalog.pid:eq:CP-8851-K9' --apply
    api GET "/contracts/$contract/coverage?limit=1"
    expect "pkg hirdir contracts cover --filter says how many items it would put under the contract, the $phones telephones of the examples, and changes nothing until --apply is given; with --apply they are covered for the contract's own period; a second time it exits with 5, because the contract covers them already, and nothing is added" \
        "$made | $code $(json_field total)" \
        "0 1 1 2 | 0 1 $((2 + phones)) | 5 $((2 + phones))"

    # It is rolled into the agreement, and taken out again: one change each.
    cli_run "$work/cli.out" contracts set CON-2026-0107 agreement='Cisco Enterprise Agreement'
    api GET "/contracts/$contract"
    made="$code $(matches '^CON-2026-0107 in Cisco Enterprise Agreement: ' "$work/cli.out") $(json '[d["agreement"]["name"], d["effective"]["account_manager"]["source"], d["effective"]["ends_on"]["value"], d["effective"]["ends_on"]["source"]]')"
    api GET "/audit-events?record_hid=$contract&limit=1"
    made="$made $(json '[[e["via"], e["action"], [c["field"] for c in e["changes"]]] for e in d["items"]]')"
    cli_run "$work/cli.out" contracts set CON-2026-0107 agreement=
    api GET "/contracts/$contract"
    expect "pkg hirdir contracts set NUMBER agreement=NAME rolls the contract that stands by itself into the Cisco agreement: it has whom to ask from the agreement, and keeps its own period, which overrides the agreement's; that is one change of the contract, made through the command line; agreement= takes it out again" \
        "$made | $code $(json '[d["agreement"], d["effective"]["account_manager"]["source"]]')" \
        '0 1 ["Cisco Enterprise Agreement", "agreement", "2027-08-31", "own"] [["cli", "update", ["agreement_hid"]]] | 0 [null, "none"]'

    # It is renewed, in one place.
    api GET '/items?filter=asset_tag:eq:AT-000107'
    wanted=$(json 'd["items"][0]["row_version"]')
    cli_run "$work/cli.out" contracts renew CON-2026-0107 --number CON-2027-0107 --from 2026-09-01 --to 2028-08-31 --purchase-reference RITM0019999 --annual-cost 2600.00
    made="$code $(matches "^CON-2026-0107 is now CON-2027-0107, 2026-09-01 to 2028-08-31; $((2 + phones)) items follow\$" "$work/cli.out")"
    api GET "/contracts/$contract/terms"
    made="$made $(json '[[t["number"], t["ends_on"], t["purchase_reference"], t["annual_cost"]] for t in d]')"
    api GET '/items?filter=asset_tag:eq:AT-000107'
    expect "pkg hirdir contracts renew gives the contract a new number, a new period, a new purchase reference and a new cost in one change, and says how many items follow: the spare under it shows the new number and the new last day, at the row_version it had ($wanted), and the term before is kept" \
        "$made $(json '[[[c["contract"]["number"] for c in i["coverage"]], i["covered_until"], i["row_version"]] for i in d["items"]]')" \
        "0 1 [[\"CON-2026-0107\", \"2027-08-31\", \"RITM0012345\", \"2400.00\"]] [[[\"CON-2027-0107\"], \"2028-08-31\", $wanted]]"
    cli_run "$work/cli.contract" contracts show CON-2027-0107
    made="$code | $(sed -n 's/^purchase_reference: *//p' "$work/cli.contract") | $(sed -n 's/^annual_cost: *//p' "$work/cli.contract") | $(sed -n 's/^earlier term: *//p' "$work/cli.contract")"
    cli_run /dev/null contracts renew CON-2027-0107
    made="$made | $code"
    cli_run /dev/null contracts show CON-2026-0107
    made="$made $code"
    # The day of the application, which is the day the contract left the agreement and
    # was renewed.
    api GET '/reports/coverage?limit=1'
    expect "pkg hirdir contracts show finds it by its new number, with the earlier term beneath what it says now: the part of its history that began when it left the agreement today, which the renewal ended on its first day, and is listed as of that day, while the parts that a join and a leave ended on the day they began are not (D-181); a renewal that gives neither a number nor a period exits with 4, and so does a number that no contract has any more" \
        "$made" \
        "0 | RITM0019999 | 2600.00 | CON-2026-0107, 2026-09-01 to 2027-08-31, RITM0012345; $(json_field as_of) to $(json_field as_of), began by left, by itself | 4 4"

    # A renewal that is entered before the term ends is the next term (D-150).
    early=$(day_from_today 700)
    late=$(day_from_today 1000)
    cli_run "$work/cli.out" contracts renew CON-2027-0107 --number CON-2029-0107 --from "$early" --to "$late"
    made="$code $(matches "^CON-2027-0107 renews as CON-2029-0107 on $early, to $late; until then it runs on as it is" "$work/cli.out")"
    api GET "/contracts/$contract"
    made="$made $(json '[d["number"], d["ends_on"], d["next_term"]["number"], d["next_term"]["starts_on"], d["next_term"]["ends_on"]]')"
    api GET '/items?filter=asset_tag:eq:AT-000107'
    made="$made $(json '[[[c["contract"]["number"] for c in i["coverage"]], i["covered_until"], i["row_version"]] for i in d["items"]]')"
    cli_run "$work/cli.contract" contracts show CON-2027-0107
    made="$made | $code $(sed -n 's/^next term: *//p' "$work/cli.contract")"
    cli_run "$work/cli.out" contracts renew CON-2027-0107 --withdraw
    made="$made | $code $(matches '^CON-2027-0107: the term that was to begin is withdrawn$' "$work/cli.out")"
    api GET "/contracts/$contract"
    expect "pkg hirdir contracts renew with a period that begins after today keeps the renewal as the next term and says so: the contract has the number and the period it had, the spare under it is covered to the last day of the next term at the row_version it had ($wanted), and hirdir contracts show prints the term to come; --withdraw takes it back" \
        "$made $(json '[d["number"], d["next_term"]]')" \
        "0 1 [\"CON-2027-0107\", \"2028-08-31\", \"CON-2029-0107\", \"$early\", \"$late\"] [[[\"CON-2027-0107\"], \"$late\", $wanted]] | 0 CON-2029-0107, $early to $late | 0 1 [\"CON-2027-0107\", null]"
    cli_run "$work/cli.out" agreements renew 'Juniper Enterprise Agreement' --from "$early" --to "$late"
    made="$code $(matches "^Juniper Enterprise Agreement renews on $early, to $late; until then it runs on as it is" "$work/cli.out")"
    api GET '/agreements?filter=name:eq:Juniper%20Enterprise%20Agreement'
    made="$made $(json '[[a["ends_on"], a["next_term"]["starts_on"], a["next_term"]["ends_on"]] for a in d["items"]]')"
    cli_run "$work/cli.table" agreements list --sort name
    made="$made | $code $(head -n 1 "$work/cli.table" | xargs) $(awk '$2 == "Juniper" {print $(NF - 1)}' "$work/cli.table")"
    cli_run "$work/cli.out" agreements renew 'Juniper Enterprise Agreement' --withdraw
    api GET '/agreements?filter=name:eq:Juniper%20Enterprise%20Agreement'
    expect "pkg hirdir agreements renew does the same for an agreement, by its name: the Juniper agreement of the examples keeps its period and has a next term, which hirdir agreements list shows the first day of; --withdraw takes it back" \
        "$made | $code $(json '[a["next_term"] for a in d["items"]]')" \
        "0 1 [[\"2026-12-31\", \"$early\", \"$late\"]] | 0 HID NAME NUMBER VENDOR STARTS_ON ENDS_ON STATUS NEXT_STARTS_ON RECORD_STATUS $early | 0 [null]"

    # A purchase request, and a delivery on one of its lines.
    received=$(table 'sum(r["purchase_line"].startswith("RITM0012345/") for r in rows)' examples/items.csv)
    cli_run "$work/cli.purchase" purchases show RITM0012345
    expect "S32 hirdir purchases show takes a request by its reference and prints it with its three lines and what is still to come: all eight of the two lines that are tracked but the $received that arrived; the second line has its part number, and the tape of the third is not tracked and waits for nothing" \
        "$code $(sed -n 's/^still to come: *//p' "$work/cli.purchase") | $(printed_columns "$work/cli.purchase" line pid part_number quantity received pending | grep '^RITM0012345/' | xargs)" \
        "0 $((8 - received)) of 8 | RITM0012345/1:C9300-48P::4:$received:$((4 - received)) RITM0012345/2:PWR-C1-715WAC-P:PWR-C1-715WAC-P=:4:0:4 RITM0012345/3:(not tracked):HLT-100:20:0:0"
    cli_run "$work/cli.out" purchases receive RITM0012345/2 --serial PKG0000R001 --serial PKG0000R002 --location 'Americas > Central > Site-2 > Store Room' --on 2026-11-02
    made="$code $(matches '^2 items received on RITM0012345/2; 2 of 4 are still to come$' "$work/cli.out")"
    api GET '/items?filter=serial_number:glob:PKG0000R00*&sort=serial_number'
    made="$made $(json '[[i["serial_number"], i["catalog"]["pid"], i["lifecycle_state"], i["purchase_line"]["name"], i["location"]["name"], i["delivered_on"]] for i in d["items"]]')"
    cli_run /dev/null purchases receive RITM0012345/2 --serial PKG0000R003 --serial PKG0000R004 --serial PKG0000R005
    made="$made | $code"
    cli_run /dev/null purchases receive RITM0099999/1 --serial PKG0000R009
    made="$made $code"
    api GET '/items?filter=serial_number:glob:PKG0000R00*&limit=1'
    expect "S32 hirdir purchases receive takes a line as REFERENCE/NUMBER and a serial number for each item that arrived, with where and when: two power supplies of the line's model are made, Delivered, in the store room, on that day, each naming the line; three more, where two are still to come, exit with 4 and make nothing, and so does a line that there is not" \
        "$made $(json_field total)" \
        '0 1 [["PKG0000R001", "PWR-C1-715WAC-P", "Delivered", "RITM0012345/2", "Store Room", "2026-11-02"], ["PKG0000R002", "PWR-C1-715WAC-P", "Delivered", "RITM0012345/2", "Store Room", "2026-11-02"]] | 4 4 2'
    cli_run "$work/cli.out" purchases receive RITM0012345/2 --count 2
    made="$code $(matches '^2 items received on RITM0012345/2; 0 of 4 are still to come$' "$work/cli.out")"
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=name:glob:RITM0012345/2-*' --data-urlencode 'sort=name'
    made="$made $(json '[[i["name"], i["serial_number"], i["lifecycle_state"], i["purchase_line"]["name"]] for i in d["items"]]')"
    api GET '/purchase-requests?filter=reference:eq:RITM0012345'
    expect "S32 hirdir purchases receive --count takes the rest of the line as a count: two items are made that are named for the line and their place on it, with no serial number yet; the request, whose other line has not all arrived, keeps its status" \
        "$made $(json '[[r["status"], r["pending_quantity"]] for r in d["items"]]')" \
        "0 1 [[\"RITM0012345/2-003\", null, \"Delivered\", \"RITM0012345/2\"], [\"RITM0012345/2-004\", null, \"Delivered\", \"RITM0012345/2\"]] [[\"ordered\", $((4 - received))]]"

    # The portfolio of a vendor.
    api GET "/vendors/$(hid_of vendors 'name:eq:Cisco')/portfolio"
    wanted=$(json '"{} | {} | {} of {} | {} {}".format(d["totals"]["items"], d["totals"]["annual_support_cost"], d["totals"]["covered"], d["totals"]["covered"] + d["totals"]["uncovered"], len(d["contracts"]), len(d["models"]))')
    received=$(json 'd["totals"]["items"]')
    cli_run "$work/cli.portfolio" vendors portfolio Cisco
    expect "S31 hirdir vendors portfolio prints for Cisco what GET /vendors/{hid}/portfolio answers: its items, their cost and how many of the major ones are covered, its agreement and a line for each of its contracts, a row for each of the six kinds and one for each model" \
        "$code $(sed -n 's/^items: *//p' "$work/cli.portfolio") | $(sed -n 's/^annual_support_cost: *//p' "$work/cli.portfolio") | $(sed -n 's/^covered: *//p' "$work/cli.portfolio") | $(grep -c '^contract: ' "$work/cli.portfolio") $(sed -n '/^PID /,$p' "$work/cli.portfolio" | tail -n +2 | grep -c .) | $(grep -c '^agreement: *Cisco Enterprise Agreement, 2025-01-01 to 2027-12-31, 2 contracts$' "$work/cli.portfolio") $(grep -c -E '^(hardware|virtual_machine|virtual_context|container|software|service) ' "$work/cli.portfolio")" \
        "0 $wanted | 1 6"
    cli_run "$work/cli-portfolio.csv" vendors portfolio Cisco --format csv
    made="$code $(table '[len(rows), [k in head for k in ("covered", "covered_until", "contracts")], [[r["covered"], r["covered_until"], r["contracts"]] for r in rows if r["asset_tag"] == "AT-000107"]]' "$work/cli-portfolio.csv")"
    cli_run /dev/null vendors portfolio Cisco --format json --output /tmp/cli-portfolio.json
    expect "S31 and as csv it writes the items of the vendor, one row each ($received), with whether each is covered, until when and by which contracts: the spare under the contract that was renewed has its new number; with --format json and --output it writes them to a file, as the envelope of an import" \
        "$made | $code $(inside grep -c '"schema": "hirdir/1", "entity": "items"' /tmp/cli-portfolio.json 2>&1)" \
        "0 [$received, [true, true, true], [[\"true\", \"2028-08-31\", \"CON-2027-0107\"]]] | 0 1"

    # The reports of 0.6.0.
    api GET /reports/coverage
    wanted=$(json 'd["totals"]')
    said="$(json '" ".join(str(d["totals"][k]) for k in ("in_service", "covered", "uncovered", "out_of_service", "expiring", "overlapping", "renewal_pending"))') $(json 'd["lapsed_contracts"]["count"]')"
    received=$(json 'd["totals"]["uncovered"]')
    cli_run "$work/cli-coverage.json" report coverage --format json
    cp "$work/cli-coverage.json" "$work/body"
    made="$code $(json 'd["totals"]')"
    cli_run "$work/cli.coverage" report coverage
    expect "pkg hirdir report coverage, as json, counts what GET /reports/coverage counts, and on a terminal prints the day it is of, the seven counts, in service, covered, uncovered, out of service, expiring, overlapping and renewal pending, and how many contracts have lapsed" \
        "$made | $code $(grep -c '^as of: *20[0-9-]*$' "$work/cli.coverage") $(for name in in_service covered uncovered out_of_service expiring overlapping renewal_pending 'lapsed contracts'; do sed -n "s/^$name: *\\([0-9]*\\).*/\\1/p" "$work/cli.coverage"; done | xargs)" \
        "0 $wanted | 0 1 $said"
    cli_run "$work/cli.coverage" report coverage --section uncovered
    made="$code $(head -n 1 "$work/cli.coverage" | xargs) $(($(matches . "$work/cli.coverage") - 1))"
    cli_run "$work/cli.coverage" report coverage --section overlapping
    made="$made | $code $(($(matches . "$work/cli.coverage") - 1))"
    cli_run "$work/cli.coverage" report coverage --section renewal_pending
    made="$made $code $(($(matches . "$work/cli.coverage") - 1))"
    api GET /reports/coverage
    wanted=$(json '"{} 0 {}".format(d["totals"]["overlapping"], d["totals"]["renewal_pending"])')
    cli_run /dev/null report coverage --section nothing-of-the-kind
    expect "pkg hirdir report coverage --section uncovered is a table of the items in service that no contract covers, one line for each of the $received; --section overlapping and --section renewal_pending are tables of as many items as the report counts under each; a section that there is not exits with 4" \
        "$made $code" "0 NAME PID SERIAL_NUMBER LIFECYCLE_STATE SITE COVERED_UNTIL $received | 0 $wanted 4"
    api GET '/reports/end-of-life?date=end_of_sale&section=past&limit=1000'
    wanted=$(json 'd["dates"]')
    received=$(json 'd["total"]')
    cli_run "$work/cli-eol.json" report end-of-life --format json
    cp "$work/cli-eol.json" "$work/body"
    made="$code $(json '[d["date"], d["dates"]]')"
    cli_run "$work/cli.eol" report end-of-life
    made="$made | $code $(head -n 1 "$work/cli.eol" | xargs) $(matches '^(end_of_sale|end_of_sw_support|end_of_hw_support|ldos) ' "$work/cli.eol") $(matches '^FISCAL_YEAR ' "$work/cli.eol")"
    cli_run "$work/cli-eol.csv" report end-of-life --date end_of_sale --section past --format csv
    expect "pkg hirdir report end-of-life, as json, is of the LDoS date and counts for each of the four dates what GET /reports/end-of-life counts; on a terminal it is a table of the four dates and one of the fiscal years; with --date end_of_sale --section past, as csv, it lists the $received items of the examples whose model is no longer sold, each with that date" \
        "$made | $code $(table '[head, len(rows), all(r["end_of_sale"] for r in rows)]' "$work/cli-eol.csv")" \
        "0 [\"ldos\", $wanted] | 0 DATE PAST PAST_COMPONENTS APPROACHING APPROACHING_COMPONENTS 4 1 | 0 [[\"name\", \"pid\", \"serial_number\", \"lifecycle_state\", \"site\", \"end_of_sale\"], $received, true]"
    # The refreshes there are: the examples' one, and on an upgraded installation those
    # that the inventory carried over has beside it.
    api GET '/reports/replacements?filter=reason:eq:refresh&limit=1000'
    received=$(json_field total)
    wanted=$(json 'sorted(r["reference"] for r in d["items"])')
    cli_run "$work/cli.replacements" report replacements
    made="$code $(matches '^2026-06-30 +site2-sw-floor-03 +site2-sw-access-07 +Refresh +CHG0031877$' "$work/cli.replacements") $(matches "^[0-9]+ replacements?: (.*, )?Refresh $received(,|\$)" "$work/cli.replacements")"
    cli_run "$work/cli-replacements.csv" report replacements --filter 'reason:eq:refresh' --format csv
    expect "pkg hirdir report replacements lists the one replacement of the examples, the switch that left and the one that took its place, with the count of each reason beneath, $received of them a refresh, as GET /reports/replacements counts; with --filter, as csv, it is those rows, the examples' CHG0031877 among them" \
        "$made | $code $(table '[head, sorted(r["reference"] for r in rows)]' "$work/cli-replacements.csv") $(contains "$wanted" '"CHG0031877"' && echo listed)" \
        "0 1 1 | 0 [[\"replaced_on\", \"old_item\", \"new_item\", \"reason\", \"reference\"], $wanted] listed"
    one_day GET /reports/capacity -- cli_run "$work/cli-capacity.json" report capacity --format json
    wanted=$answered
    cp "$work/cli-capacity.json" "$work/body"
    made="$code $(json 'd')"
    one_day GET /reports/capacity -- cli_run "$work/cli.capacity" report capacity
    said=$(json '" ".join(d[v][k] for k in ("supply", "balance") for v in ("active", "with_drafts"))')
    received=$(json 'len(d["active"]["by_category"])')
    expect "S39 hirdir report capacity, as json, is what GET /reports/capacity answers; on a terminal it is a table of the measures, without the drafts and with them, the supply and the balance of the examples among them, and a line for the supply of each of the $received categories that supply" \
        "$made | $code $(head -n 1 "$work/cli.capacity" | xargs) | $(awk '$1 == "supply" || $1 == "balance" {print $2, $3}' "$work/cli.capacity" | xargs) | $(grep -c '^supply: ' "$work/cli.capacity")" \
        "0 $wanted | 0 MEASURE ACTIVE WITH_DRAFTS | $said | $received"
}
