# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- contracts and coverage, purchases, external systems, capacity lines -----------------------

# How many agreements, contracts, coverages, purchase requests, purchase lines,
# external systems, registrations and capacity lines there are, the drafts and the
# retired among them, on one line.
records_of() {
    local name counted=""
    for name in agreements contracts contract-coverage purchase-requests purchase-lines external-systems registrations capacity-lines; do
        api GET "/$name?include_drafts=true&include_archived=true&limit=1"
        counted="$counted$(json_field total) "
    done
    echo "${counted% }"
}

# examples_service DAY WITHIN: what the coverage report must count of the examples on
# a day, worked out from the files, by the rules of D-140 to D-142, D-149 and D-150:
# the major items that are in Assigned, Test, Prod or Down, how many of them a
# contract covers on that day and how many none does, the items out of service that a
# contract still counts, the items in service whose cover runs out within so many
# days, the items that more than one contract covers, and the items under a contract
# whose renewal is pending, and the items in service that no contract covers and that
# are not to be renewed (D-182), which are left off what is not covered and what runs
# out soon.
#
# A contract covers on a day within its period when its status is active, and from
# the first day of its period on when its status is renewal_pending. Its period is
# its agreement's where it has none of its own, and the next term's from the day that
# starts. A coverage has the period of its contract where it has none of its own. An
# item is out of service and still counted when it is covered, or when its coverage
# was ended because it left service and the term of its contract still runs. The
# dates of the examples are fixed, so the answer moves with the calendar.
examples_service() {
    python3 -c '
import csv, json, sys
from datetime import date, timedelta

def rows(name):
    with open(f"examples/{name}.csv", encoding="utf-8", newline="") as source:
        return list(csv.DictReader(source))

def day_of(text):
    return date.fromisoformat(text) if text else None

day, within = date.fromisoformat(sys.argv[1]), timedelta(days=int(sys.argv[2]))
agreements = {r["name"]: r for r in rows("agreements")}
contracts = {(r["vendor"], r["number"]): r for r in rows("contracts")}
models = {(r["vendor"], r["pid"]): r for r in rows("catalog-entries")}
items = rows("items")
known = {r[key]: r for r in items for key in ("asset_tag", "serial_number", "hostname", "name") if r[key]}

def state(r):
    while not r["lifecycle_state"] and r["parent"]:
        r = known[r["parent"]]
    return r["lifecycle_state"]

def flagged(r):
    """Whether the item is not to be renewed: by its own flag, or by that of its model."""
    own = r.get("do_not_renew", "")
    return (own or models.get((r["vendor"], r["pid"]), {}).get("do_not_renew", "")) == "true"

def term(record):
    """The first and the last day in force on the day, and the last day that is known."""
    start, end = day_of(record.get("starts_on", "")), day_of(record.get("ends_on", ""))
    ahead, last = day_of(record.get("next_starts_on", "")), day_of(record.get("next_ends_on", ""))
    if ahead and ahead <= day:
        return ahead, last, last
    return start, end, last if ahead else end

def period(contract):
    own, above = term(contract), term(agreements.get(contract["agreement"], {}))
    return [mine if text else theirs for mine, theirs, text in zip(
        own, above, (contract["starts_on"], contract["ends_on"], contract["ends_on"]))]

cover = {}
for r in rows("contract-coverage"):
    contract = contracts[r["vendor"], r["contract"]]
    if contract["record_status"] != "active" or contract["status"] not in ("active", "renewal_pending"):
        continue
    start, end, last = period(contract)
    pending = contract["status"] == "renewal_pending"
    cover.setdefault(id(known[r["item"]]), []).append({
        "contract": (r["vendor"], r["contract"]),
        "start": day_of(r["starts_on"]) or start,
        # A renewal that is pending covers past the last day of the period.
        "end": day_of(r["ends_on"]) or (None if pending else end),
        "last": day_of(r["ends_on"]) or last,
        "runs": (not start or start <= day) and (pending or not end or day <= end),
        "left": r.get("left_service", "") == "true",
        "pending": pending,
        "active": contract["status"] == "active",
    })

def covering(r):
    return [c for c in cover.get(id(r), [])
            if (not c["start"] or c["start"] <= day) and (not c["end"] or day <= c["end"])]

def until(r):
    ends = [c["last"] for c in cover.get(id(r), []) if c["active"]]
    return None if not ends or None in ends else max(ends)

view = [r for r in items if r["record_status"] == "active" and state(r) != "Archived"]
service = [r for r in view if not r["parent"] and state(r) in ("Assigned", "Test", "Prod", "Down")]
gone = [r for r in items if r["record_status"] == "retired" or state(r) in ("Pending-Removal", "Released", "Archived")]
print(json.dumps({
    "covered": sum(bool(covering(r)) for r in service),
    "expiring": sum(1 for r in service if covering(r) and until(r) and until(r) <= day + within and not flagged(r)),
    "in_service": len(service),
    "not_renewed": sum(not covering(r) and flagged(r) for r in service),
    "out_of_service": sum(1 for r in gone if covering(r) or any(c["left"] and c["runs"] for c in cover.get(id(r), []))),
    "overlapping": sum(len({c["contract"] for c in covering(r)}) > 1 for r in view),
    "renewal_pending": sum(any(c["pending"] for c in covering(r)) for r in view),
    "uncovered": sum(not covering(r) and not flagged(r) for r in service),
}, sort_keys=True))' "$1" "$2"
}

# examples_end_of_life DAY WITHIN: what the end-of-life report must count of the
# examples on a day, worked out from the files: for each of the four dates, the items
# of the default view whose date in force, their own or their model's, is before the
# day, and those whose date is from the day to so many days ahead.
examples_end_of_life() {
    python3 -c '
import csv, json, sys
from datetime import date, timedelta

def rows(name):
    with open(f"examples/{name}.csv", encoding="utf-8", newline="") as source:
        return list(csv.DictReader(source))

day = date.fromisoformat(sys.argv[1])
ahead = day + timedelta(days=int(sys.argv[2]))
models = {(r["vendor"], r["pid"]): r for r in rows("catalog-entries")}
items = rows("items")
known = {r[key]: r for r in items for key in ("asset_tag", "serial_number", "hostname", "name") if r[key]}

def state(r):
    while not r["lifecycle_state"] and r["parent"]:
        r = known[r["parent"]]
    return r["lifecycle_state"]

view = [r for r in items if r["record_status"] == "active" and state(r) != "Archived"]
counted = {}
for name in ("end_of_sale", "end_of_sw_support", "end_of_hw_support", "ldos"):
    dates = [r[name] or models.get((r["vendor"], r["pid"]), {}).get(name, "") for r in view]
    dates = [date.fromisoformat(d) for d in dates if d]
    counted[name] = {"approaching": sum(day <= d <= ahead for d in dates), "past": sum(d < day for d in dates)}
print(json.dumps(counted, sort_keys=True))' "$1" "$2"
}

# examples_cover BEFORE: what the examples show of 0.6.0, looked for while they are
# loaded: support agreements with the contracts grouped into them and a contract that
# stands by itself, what the contracts cover on the day of the test, a spare that
# arrived on a purchase line and took the place of a switch, a stack that is
# registered where its switches are not, the capacity lines of the worked example
# against the support weight of the examples, and the portfolio of a vendor. BEFORE is
# what records_of said before the files were loaded: after an upgrade, what the
# upgrade pass made of these is there, retired or ended.
examples_cover() {
    local name made wanted="" day cisco received

    for name in agreements contracts contract-coverage purchase-requests purchase-lines external-systems registrations capacity-lines; do
        wanted="$wanted$(table 'len(rows)' "examples/$name.csv") "
    done
    expect "S12 the agreements, the contracts, their coverage, the purchase requests, their lines, the external systems, the registrations and the capacity lines of the examples are there, the draft line among them: each list holds what its file holds (${wanted% }), beside what there was ($1)" \
        "$(records_of)" \
        "$(python3 -c 'import sys; print(*(int(a) + int(b) for a, b in zip(sys.argv[1].split(), sys.argv[2].split())))' "$1" "$wanted")"

    # D-139: a contract in an agreement has from it what it does not say itself.
    authorized GET "$prefix/api/v1/contracts" --get --data-urlencode 'filter=agreement.name:eq:Cisco Enterprise Agreement' --data-urlencode 'sort=number'
    expect "pkg the two contracts that the examples group into the Cisco agreement have no period of their own and have the agreement's; the first has its support level too, and the second overrides it with its own" \
        "$status $(json '[[c["number"], c["starts_on"], c["ends_on"]] + [c["effective"][k][x] for k in ("starts_on", "ends_on", "support_level") for x in ("value", "source")] for c in d["items"]]')" \
        '200 [["CON-2025-0001", null, null, "2025-01-01", "agreement", "2027-12-31", "agreement", "24x7, four-hour response", "agreement"], ["CON-2025-0002", null, null, "2025-01-01", "agreement", "2027-12-31", "agreement", "8x5, next business day", "own"]]'
    api GET '/contracts?filter=number:eq:CON-2026-0107'
    made=$(json '[[c["agreement"], c["starts_on"], c["effective"]["ends_on"]["source"], c["effective"]["reseller_hid"]["label"], c["effective"]["account_manager"]["source"]] for c in d["items"]]')
    api GET '/agreements?sort=name'
    expect "pkg the contract for the switches bought lately stands by itself: it is in no agreement, has a period and a reseller of its own, and nobody to ask; each agreement counts the contracts that are grouped into it" \
        "$made $status $(json '[[a["name"], a["vendor"]["name"], a["contracts"]] for a in d["items"]]')" \
        '[[null, "2026-09-01", "own", "Example Reseller", "none"]] 200 [["Cisco Enterprise Agreement", "Cisco", 2], ["Juniper Enterprise Agreement", "Juniper", 1]]'

    # What is covered on the day of the test. The dates of the examples are fixed, so
    # what is looked for is worked out from the files for the day the report is of.
    api GET /reports/coverage
    day=$(json_field as_of)
    expect "S29 GET $prefix/api/v1/reports/coverage counts of the examples, on $day, what their files give for that day: the major items in Assigned, Test, Prod or Down, those of them that a contract covers and those that none does, what is out of service and still counted by a contract, what runs out within 90 days, what more than one contract covers, and what is under a contract whose renewal is pending" \
        "$status $(json 'd["totals"]')" "200 $(examples_service "$day" 90)"
    api GET '/reports/coverage?section=uncovered&limit=1000'
    made="$status $(json '[d["section"], d["total"] == d["sections"]["uncovered"]["count"] == d["totals"]["uncovered"] == len(d["items"]), sorted({(i["is_major"], i["covered"], i["effective"]["lifecycle_state"]["value"] in d["service_states"]) for i in d["items"]})]')"
    wanted=$(json 'sorted(i["hid"] for i in d["items"])')
    api POST /items/query "$(json '{"filter": d["sections"]["uncovered"]["filter"], "include_archived": d["sections"]["uncovered"]["include_archived"], "limit": 1000}')"
    expect "S30 asked for the section of what is in service with no cover, the report holds a page of those items, each a major item in service that is not covered, as many as it counts; the filter that the section gives lists the very same items on POST $prefix/api/v1/items/query" \
        "$made $status $([ "$(json 'sorted(i["hid"] for i in d["items"])')" = "$wanted" ] && echo the same items)" \
        '200 ["uncovered", true, [[true, false, true]]] 200 the same items'
    api GET /reports/end-of-life
    expect "S30 GET $prefix/api/v1/reports/end-of-life counts for each of the four dates the items of the examples whose date in force, their own or their model's, is past on $day, and those whose date is within two years of it, as examples/items.csv and examples/catalog-entries.csv give them" \
        "$status $(json '[d["date"], d["within_days"]]') $(json '{k: {s: v[s]["items"] for s in ("approaching", "past")} for k, v in d["dates"].items()}')" \
        "200 [\"ldos\", 730] $(examples_end_of_life "$day" 730)"

    # A spare that arrived on a purchase line, was put under the contract that stands
    # by itself, and took the place of a switch.
    api GET '/items?filter=asset_tag:in:AT-000107,AT-000133&sort=asset_tag&include_archived=true'
    expect "pkg a spare of the examples arrived on a purchase line, took the place of a switch of the floor stack, and is under the contract that stands by itself; the switch that left is not covered, its cover having been ended by a person on the day it was replaced, and its registration is marked as removed" \
        "$status $(json '[[i["asset_tag"], (i["purchase_line"] or {}).get("name"), (i["replaces"] or {}).get("serial_number"), (i["replaced_by"] or {}).get("serial_number"), [[c["contract"]["number"], c["ends_on"], c["left_service"]] for c in i["coverage"]], [[x["system"]["name"], x["status"]] for x in i["registrations"]]] for i in d["items"]]') $(json '[[i["covered"], i["contract_count"]] for i in d["items"]][1:]')" \
        '200 [["AT-000107", "RITM0012345/1", "JAE0000X003", null, [["CON-2026-0107", "2027-08-31", false]], []], ["AT-000133", null, null, "FCW0000X007", [["CON-2025-0001", "2026-06-30", false]], [["NetWatch", "removed"]]]] [[false, 0]]'
    received=$(table 'sum(r["purchase_line"] == "RITM0012345/1" for r in rows)' examples/items.csv)
    api GET '/purchase-lines?filter=request.reference:eq:RITM0012345&sort=line'
    expect "S32 the first line of a purchase request of the examples is for four switches: the $received that examples/items.csv says arrived on it are received and the rest are still to come, and nothing has arrived on its second line, which has its part number as procurement gave it; the third, of tape, has no model, is not tracked and waits for nothing (D-186)" \
        "$status $(json '[[l["name"], (l["catalog"] or {}).get("pid"), l["part_number"], l["tracked"], l["quantity"], l["received_quantity"], l["pending_quantity"], l["destination_site"]["path"]] for l in d["items"]]')" \
        "200 [[\"RITM0012345/1\", \"C9300-48P\", null, true, 4, $received, $((4 - received)), \"Americas > Central > Site-3\"], [\"RITM0012345/2\", \"PWR-C1-715WAC-P\", \"PWR-C1-715WAC-P=\", true, 4, 0, 4, \"Americas > Central > Site-3\"], [\"RITM0012345/3\", null, \"HLT-100\", false, 20, 0, 0, \"Americas > Central > Site-3\"]]"
    api GET '/reports/replacements?filter=reference:eq:CHG0031877'
    expect "pkg GET $prefix/api/v1/reports/replacements lists the one replacement of the examples, with the switch that left, the one that took its place, the reason and the day, and counts it under its reason" \
        "$status $(json '[[r["old_item"]["serial_number"], r["new_item"]["serial_number"], r["reason"], r["replaced_on"]] for r in d["items"]]') $(json '[[r["reason"], r["count"]] for r in d["by_reason"]]')" \
        '200 [["JAE0000X003", "FCW0000X007", "refresh", "2026-06-30"]] [["refresh", 1]]'

    # S33 on the examples: the core stack is registered, and its switches are not.
    authorized GET "$prefix/api/v1/device-groups" --get --data-urlencode 'filter=registration.system:eq:NetWatch'
    made="$status $(json '[[g["name"], sorted([x["system"]["name"], x["external_id"]] for x in g["registrations"])] for g in d["items"]]')"
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=registration.system:eq:NetWatch' --data-urlencode 'include_archived=true' --data-urlencode 'sort=hostname'
    expect "S33 the core stack of the examples is registered with the monitoring system and with the SDN controller, and is the one device group that filter=registration.system:eq:NetWatch finds; among the items the filter finds what that system knows: the router that is registered itself, and the two switches of the stack, which have no registration of their own and say what their stack is registered with, and not the switch whose registration was removed" \
        "$made $status $(json '[[i["hostname"], len(i["registrations"]), sorted(x["system"]["name"] for x in i["group_registrations"])] for i in d["items"]]')" \
        '200 [["site2-sw-core", [["Fabric Director", "site2-sw-core"], ["NetWatch", "node-1001"]]]] 200 [["site2-rtr-wan-01", 2, []], ["site2-sw-core-01", 0, ["Fabric Director", "NetWatch"]], ["site2-sw-core-02", 0, ["Fabric Director", "NetWatch"]]]'

    # The capacity lines of the examples are those of the worked example, and the
    # examples weigh 34 where the worked example has 2,400: the supply is the same,
    # and the demand of the infrastructure is 34 / 300.
    api GET /reports/capacity
    expect "S39 GET $prefix/api/v1/reports/capacity of the examples: a support weight of 34 at 300 to the resource unit is a demand of 0.11, with 2 of other work 2.11; the supply is the 9 of the worked example by category, the balance 6.89 and the coverage 425.87%, two thirds of the supply the team's own; with the draft line the supply is 10 and the balance 7.89" \
        "$status $(json '[d["weight_per_resource_unit"]] + [d["active"][k] for k in ("support_weight", "infrastructure_demand", "other_demand", "demand", "supply", "balance", "coverage_pct", "own_units", "outside_units", "own_share_pct")] + [{c["category"]: c["units"] for c in d["active"]["by_category"] if c["lines"]}] + [d["with_drafts"][k] for k in ("supply", "balance")]')" \
        '200 ["300", "34", "0.11", "2", "2.11", "9", "6.89", "425.87", "6", "3", "66.67", {"professional_services": "1", "smart_hands": "0.5", "staff": "6", "tools": "1.5"}, "10", "7.89"]'

    # S31 on the examples: everything from one vendor in one place.
    cisco=$(hid_of vendors 'name:eq:Cisco')
    api GET "/vendors/$cisco/portfolio"
    made="$status $(json '[[k["kind"], k["items"] > 0] for k in d["kinds"]]') $(json '[a["name"] for a in d["agreements"]]') $(json 'sorted(c["number"] for c in d["contracts"])')"
    wanted=$(json 'd["totals"]["items"]')
    api POST /items/query "{\"filter\": $(json 'd["filter"]'), \"limit\": 1}"
    expect "S31 GET $prefix/api/v1/vendors/{hid}/portfolio for Cisco has a row for each of the six kinds, of which the examples have hardware alone, the agreement with Cisco and the three Cisco contracts; the filter it gives lists on the item list as many items as its totals count ($wanted)" \
        "$made $status $(json_field total)" \
        "200 [[\"hardware\", true], [\"virtual_machine\", false], [\"virtual_context\", false], [\"container\", false], [\"software\", false], [\"service\", false]] [\"Cisco Enterprise Agreement\"] [\"CON-2025-0001\", \"CON-2025-0002\", \"CON-2026-0107\"] 200 $wanted"
    made=$(hid_of vendors 'name:eq:Example Reseller')
    api GET "/vendors/$made/portfolio"
    expect "pkg the portfolio of the reseller of the examples, which makes nothing, lists the contracts that were bought through it, by the reseller in force: the one that names it, and the two that have it from the Cisco agreement; and the capacity line that names it" \
        "$status $(json '[d["totals"]["items"], sorted(c["number"] for c in d["contracts"]), [l["name"] for l in d["capacity_lines"]]]')" \
        '200 [0, ["CON-2025-0001", "CON-2025-0002", "CON-2026-0107"], ["Escalation partner"]]'

    # P-104: by contract, an item is in the row of each contract that covers it today.
    api GET '/contracts?limit=1000'
    wanted=$(json 'sorted(c["number"] + " (" + c["vendor"]["name"] + ")" for c in d["items"] if c["covered_items"])')
    api GET '/reports/management?by=contract'
    expect "pkg GET $prefix/api/v1/reports/management?by=contract has a row for each contract of the examples that covers something on $day, labelled with its number and its vendor, and one row of what no contract covers" \
        "$status $(json 'sorted(r["label"] for r in d["rows"] if r["key"])') $(json 'sum(r["key"] is None for r in d["rows"])')" \
        "200 $wanted 1"
}

# counted_in FILTER SITE DRAFTS: what every count says of the items of a view, with
# the drafts when DRAFTS is true: how many the item list holds, whether the list of
# sites has the site of that name, the components, the managed nodes and the support
# weight of the summary, the cost and the value of the management report, the items
# of the tree of places, and the items in service of the coverage report.
counted_in() {
    local counted
    authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=$1" --data-urlencode "include_drafts=$3" --data-urlencode 'limit=1'
    counted=$(json_field total)
    authorized GET "$prefix/api/v1/sites" --get --data-urlencode "filter=name:eq:$2" --data-urlencode "include_drafts=$3"
    counted="$counted $(json_field total)"
    authorized GET "$prefix/api/v1/reports/summary" --get --data-urlencode "filter=$1" --data-urlencode "include_drafts=$3"
    counted="$counted $(json '[d["totals"]["component_count"], d["totals"]["managed_node_count"], d["totals"]["support_weight"]]')"
    authorized GET "$prefix/api/v1/reports/management" --get --data-urlencode "filter=$1" --data-urlencode "include_drafts=$3"
    counted="$counted $(json '[d["totals"]["annual_support_cost"], d["totals"]["est_value"]]')"
    authorized GET "$prefix/api/v1/geography/tree" --get --data-urlencode "filter=$1" --data-urlencode "include_drafts=$3"
    counted="$counted $(json 'd["totals"]["items"]')"
    authorized GET "$prefix/api/v1/reports/coverage" --get --data-urlencode "filter=$1" --data-urlencode "include_drafts=$3"
    echo "$counted $(json 'd["totals"]["in_service"]')"
}

# The support weight that the capacity report counts, without the drafts and with
# them, on one line.
weighed() {
    api GET /reports/capacity
    json 'd["active"]["support_weight"] + " " + d["with_drafts"]["support_weight"]'
}

# gained BEFORE: by how much the two support weights that weighed prints have risen
# since it printed BEFORE.
gained() {
    python3 -c 'import sys
from decimal import Decimal
print(*(format((Decimal(now) - Decimal(was)).normalize(), "f") for was, now in zip(sys.argv[1].split(), sys.argv[2].split())))' "$1" "$(weighed)"
}

# The records that 0.6.0 added, made through nginx under the prefix: scenarios S29 to
# S35 of docs/build-plan.md, each in small. files() runs this while the examples are
# loaded, so everything here has a name of its own, and what is counted is asked for
# with a filter that finds these items alone. Every name is invented. What is made
# here stays, for hirdir admin reset to clear with the examples. S39 and S40, the
# capacity balance, are in capacity_balance(): the report is of the whole
# installation, so they are worked where the inventory holds nothing else.
cover_and_purchases() {
    section "contracts and coverage, purchases, external systems and registrations, drafts and archived items, through nginx under $prefix/"
    local view='serial_number:glob:PKG0000V*'
    local vendor maker switch old made wanted number name hid row_version last_year next_year ldos
    local east="" west="" land="" first second bare ending contract request line stack watch fabric
    local site suite kept gone before entity rows received own_token
    local other mistake early late alone registration agreement routes registered=""

    last_year=$(day_from_today -200)
    next_year=$(day_from_today 400)
    ldos="$(($(date +%Y) + 1))-06-30"
    api POST /vendors '{"name": "Package Test Supply"}'
    made=$status
    vendor=$(json_field hid)
    api POST /catalog-entries "{\"vendor_hid\": \"$vendor\", \"pid\": \"PC-48P\", \"est_value\": \"18000.00\", \"support_weight\": \"1.0\", \"annual_support_cost\": \"1200.00\"}"
    made="$made $status"
    switch=$(json_field hid)
    api POST /catalog-entries "{\"vendor_hid\": \"$vendor\", \"pid\": \"PC-24S\", \"ldos\": \"$ldos\"}"
    made="$made $status"
    old=$(json_field hid)

    # S29: one contract covering items in two regions, one of them archived.
    for number in East West; do
        api POST /regions "{\"name\": \"Package Test $number\"}"
        made="$made $status"
        if [ "$number" = East ]; then land=$(json_field hid); fi
        api POST /sites "{\"name\": \"Package Test $number Site\", \"region_hid\": \"$(json_field hid)\"}"
        made="$made $status"
        api POST /locations "{\"name\": \"Room 1\", \"site_hid\": \"$(json_field hid)\", \"kind\": \"room\"}"
        made="$made $status"
        if [ "$number" = East ]; then east=$(json_field hid); else west=$(json_field hid); fi
    done
    api POST /items "{\"catalog_entry_hid\": \"$switch\", \"serial_number\": \"PKG0000V001\", \"lifecycle_state\": \"Prod\", \"location_hid\": \"$east\"}"
    made="$made $status"
    first=$(json_field hid)
    api POST /items "{\"catalog_entry_hid\": \"$switch\", \"serial_number\": \"PKG0000V002\", \"lifecycle_state\": \"Prod\", \"location_hid\": \"$west\"}"
    made="$made $status"
    second=$(json_field hid)
    api POST /contracts "{\"number\": \"PKG-CON-0001\", \"vendor_hid\": \"$vendor\", \"starts_on\": \"$last_year\", \"ends_on\": \"$next_year\"}"
    made="$made $status"
    contract=$(json_field hid)
    api POST "/contracts/$contract/coverage" "{\"items\": [{\"item_hid\": \"$first\"}, {\"item_hid\": \"$second\"}]}"
    made="$made $status $(json 'sorted([c["item"]["serial_number"], c["in_force"]] for c in d)')"
    authorized GET "$prefix/api/v1/reports/coverage" --get --data-urlencode "filter=$view"
    expect "S29 a vendor, a model and a contract of a period that today is in are made, and two switches in Prod, each in a room of a site in a region of its own, are put under the contract by one request: GET $prefix/api/v1/reports/coverage, asked for these items alone, counts both as in service and covered" \
        "$made $status $(json 'd["totals"]')" \
        '201 201 201 201 201 201 201 201 201 201 201 201 201 [["PKG0000V001", true], ["PKG0000V002", true]] 200 {"covered": 2, "expiring": 0, "in_service": 2, "not_renewed": 0, "out_of_service": 0, "overlapping": 0, "renewal_pending": 0, "uncovered": 0}'
    row_version=1
    made=""
    for number in Pending-Removal Released Archived; do
        api POST "/items/$second/transition" "{\"to\": \"$number\", \"row_version\": $row_version}"
        made="$made$status "
        row_version=$(json_field row_version)
    done
    authorized GET "$prefix/api/v1/reports/coverage" --get --data-urlencode "filter=$view" --data-urlencode 'section=out_of_service'
    made="$made$status $(json '[d["totals"]["in_service"], d["totals"]["out_of_service"], [[i["serial_number"], i["effective"]["lifecycle_state"]["value"], [[c["contract"]["number"], c["ends_on"] == d["as_of"], c["left_service"]] for c in i["coverage"]]] for i in d["items"]]]')"
    api POST /items/query "$(json '{"filter": {"and": [d["sections"]["out_of_service"]["filter"], {"field": "serial_number", "op": "glob", "value": "PKG0000V*"}]}, "include_archived": d["sections"]["out_of_service"]["include_archived"]}')"
    expect "S29 the second is moved to Archived in three moves: its coverage ended on that day, and says that the item left service; the report counts one item in service and lists the other as out of service under a contract that still runs; the filter of that section lists the same item on the item list" \
        "$made $status $(json '[i["serial_number"] for i in d["items"]]')" \
        '200 200 200 200 [1, 1, [["PKG0000V002", "Archived", [["PKG-CON-0001", true, true]]]]] 200 ["PKG0000V002"]'
    api GET "/contracts/$contract/coverage"
    made="$status $(json '[d["total"], sorted([c["item"]["serial_number"], c["left_service"], c["ends_on"] is None] for c in d["items"])]')"
    api GET "/items/$first"
    made="$made $(json '[d["covered"], d["contract_count"]]')"
    api GET "/contracts/$contract"
    expect "S29 the contract still runs and still covers the switch that is in service; its coverage of the other is on record, ended: GET $prefix/api/v1/contracts/{hid}/coverage has both, the contract has two items in scope, and counts one as covered, as every count leaves out an archived item" \
        "$made $status $(json '[d["covers_today"], d["items_in_scope"], d["covered_items"], d["lapsed"]]')" \
        '200 [2, [["PKG0000V001", false, true], ["PKG0000V002", true, false]]] [true, 1] 200 [true, 2, 1, false]'

    # S30: an item in Prod with no coverage, and one whose model's LDoS is next year.    # S30: an item in Prod with no coverage, and one whose model's LDoS is next year.
    api POST /items "{\"catalog_entry_hid\": \"$switch\", \"serial_number\": \"PKG0000V003\", \"lifecycle_state\": \"Prod\"}"
    made=$status
    bare=$(json_field hid)
    api POST /items "{\"catalog_entry_hid\": \"$old\", \"serial_number\": \"PKG0000V004\", \"lifecycle_state\": \"Prod\"}"
    made="$made $status"
    ending=$(json_field hid)
    api POST /contracts "{\"number\": \"PKG-CON-0002\", \"vendor_hid\": \"$vendor\", \"starts_on\": \"$last_year\", \"ends_on\": \"$next_year\"}"
    made="$made $status"
    other=$(json_field hid)
    api POST "/contracts/$other/coverage" "{\"items\": [{\"item_hid\": \"$ending\"}]}"
    made="$made $status"
    # A coverage that was a mistake is removed outright: the first switch was never
    # meant to be under the second contract.
    api POST "/contracts/$other/coverage" "{\"items\": [{\"item_hid\": \"$bare\"}]}"
    mistake=$(json 'd[0]["hid"]')
    api DELETE "/contracts/$other/coverage/$mistake"
    made="$made $status"
    api GET "/audit-events?record_hid=$mistake&limit=1"
    made="$made $(json '[[e["record_type"], e["action"]] for e in d["items"]]')"
    authorized GET "$prefix/api/v1/reports/coverage" --get --data-urlencode "filter=$view" --data-urlencode 'section=uncovered'
    expect "S30 a switch in Prod under no contract, and one of a model whose LDoS is on $ldos, under a second contract; the first is put under that contract by mistake and its coverage is removed outright, with an audit event: the coverage report lists the first, and no other, as in service with no cover" \
        "$made $status $(json '[d["totals"]["in_service"], d["totals"]["uncovered"], [[i["hid"] == "'"$bare"'", i["serial_number"], i["covered"], i["coverage"]] for i in d["items"]]]')" \
        '201 201 201 201 204 [["contract_coverage", "delete"]] 200 [3, 1, [[true, "PKG0000V003", false, []]]]'
    authorized GET "$prefix/api/v1/reports/end-of-life" --get --data-urlencode "filter=$view" --data-urlencode 'section=approaching'
    expect "S30 GET $prefix/api/v1/reports/end-of-life, which is of the LDoS date unless asked otherwise, lists the second as approaching it, with nothing past it, in the fiscal year that the date falls in" \
        "$status $(json '[d["date"], d["dates"]["ldos"]["approaching"], d["dates"]["ldos"]["past"], [[i["serial_number"], i["effective"]["ldos"]["value"], i["effective"]["ldos"]["source"]] for i in d["items"]], [[y["fiscal_year"], y["items"]] for y in d["by_fiscal_year"]]]')" \
        "200 [\"ldos\", {\"component_count\": 1, \"items\": 1}, {\"component_count\": 0, \"items\": 0}, [[\"PKG0000V004\", \"$ldos\", \"catalog\"]], [[${ldos%%-*}, 1]]]"

    # D-150: a renewal that is entered early is the next term, and the present one
    # runs on; a renewal that is late is said to be pending, and the contract covers
    # past its last day; one that says nothing has lapsed.
    early=$(day_from_today 500)
    late=$(day_from_today 800)
    api POST "/contracts/$other/renew" "{\"row_version\": 1, \"number\": \"PKG-CON-9002\", \"starts_on\": \"$early\", \"ends_on\": \"$late\", \"purchase_reference\": \"PKG-REQ-0009\"}"
    made="$status $(json '[d["number"], d["ends_on"], d["next_term"]["number"], d["next_term"]["starts_on"], d["next_term"]["purchase_reference"]]')"
    api GET "/items/$ending"
    made="$made $(json '[[c["contract"]["number"] for c in d["coverage"]], d["covered"], d["covered_until"], d["row_version"]]')"
    api POST "/contracts/$other/renew" '{"row_version": 2, "withdraw": true}'
    made="$made $status $(json '[d["number"], d["next_term"]]')"
    api GET "/items/$ending"
    expect "pkg POST $prefix/api/v1/contracts/{hid}/renew with a period that starts after today keeps the renewal as the next term: the contract has the number and the period it had, the item under it is covered to the last day of the next term, and nothing is written to it; withdrawn, the next term is gone and the item is covered to the last day it was" \
        "$made $(json '[d["covered_until"], d["row_version"]]')" \
        "200 [\"PKG-CON-0002\", \"$next_year\", \"PKG-CON-9002\", \"$early\", \"PKG-REQ-0009\"] [[\"PKG-CON-0002\"], true, \"$late\", 1] 200 [\"PKG-CON-0002\", null] [\"$next_year\", 1]"
    api PATCH "/contracts/$other" "{\"row_version\": 3, \"ends_on\": \"$(day_from_today -30)\", \"status\": \"renewal_pending\"}"
    made="$status $(json '[d["status"], d["covers_today"], d["lapsed"]]')"
    authorized GET "$prefix/api/v1/reports/coverage" --get --data-urlencode "filter=$view" --data-urlencode 'section=renewal_pending'
    made="$made $status $(json '[d["totals"]["uncovered"], d["totals"]["renewal_pending"], [[i["serial_number"], i["covered"], [c["contract"]["status"] for c in i["coverage"]]] for i in d["items"]]]')"
    api PATCH "/contracts/$other" '{"row_version": 4, "status": "active"}'
    made="$made | $status $(json '[d["status"], d["covers_today"], d["lapsed"]]')"
    # The count of lapsed contracts follows the report's filter (D-168): asked for these
    # items alone, it is of the one contract that is in their scope, and its filter names
    # it; the report of everything counts every lapsed contract there is.
    authorized GET "$prefix/api/v1/reports/coverage" --get --data-urlencode "filter=$view"
    made="$made $(json '[d["totals"]["uncovered"], d["totals"]["renewal_pending"], d["lapsed_contracts"]["count"], d["lapsed_contracts"]["filter"] == {"and": [{"field": "hid", "op": "in", "value": ["'"$other"'"]}, {"field": "lapsed", "op": "eq", "value": True}]}]')"
    api GET /reports/coverage
    made="$made $(json '[d["lapsed_contracts"]["count"] >= 1, d["lapsed_contracts"]["filter"]]')"
    api GET '/contracts?filter=lapsed:eq:true&limit=1000'
    made="$made $status $(json 'sum(c["number"] == "PKG-CON-0002" for c in d["items"])')"
    api PATCH "/contracts/$other" "{\"row_version\": 5, \"ends_on\": \"$next_year\"}"
    expect "pkg the period of the contract is ended a month ago and its status said to be renewal_pending: it covers still, and the coverage report lists its item under the renewals that are pending, and not as uncovered; said to be active again, with its period past, it has lapsed and covers nothing, its item is uncovered, and the report asked for these items counts the one lapsed contract in their scope, with a filter that names it, where the report of everything counts every lapsed contract, among which the list of contracts finds it; given its last day back, it has not lapsed" \
        "$made | $status $(json '[d["covers_today"], d["lapsed"]]')" \
        '200 ["renewal_pending", true, false] 200 [1, 1, [["PKG0000V004", true, ["renewal_pending"]]]] | 200 ["active", false, true] [2, 0, 1, true] [true, {"field": "lapsed", "op": "eq", "value": true}] 200 1 | 200 [true, false]'

    # S31: a vendor with switches, a virtual machine template, a software application
    # and a service.
    api POST /vendors '{"name": "Package Test Portfolio"}'
    made=$status
    maker=$(json_field hid)
    number=10
    for name in PF-48P:hardware:1.0:1200.00:2 PF-VM:virtual_machine:0.5:300.00:1 PF-NCM:software:2.0:9000.00:1 PF-SVC:service:0.25:20000.00:1; do
        IFS=: read -r hid kept gone before rows <<<"$name"
        api POST /catalog-entries "{\"vendor_hid\": \"$maker\", \"pid\": \"$hid\", \"kind\": \"$kept\", \"support_weight\": \"$gone\", \"annual_support_cost\": \"$before\"}"
        made="$made $status"
        hid=$(json_field hid)
        for _ in $(seq "$rows"); do
            number=$((number + 1))
            api POST /items "{\"catalog_entry_hid\": \"$hid\", \"serial_number\": \"PKG0000V0$number\", \"lifecycle_state\": \"Prod\"}"
            made="$made $status"
        done
    done
    api GET "/vendors/$maker/portfolio"
    expect "S31 a second vendor is given two switches, a virtual machine, a software application and a service, each of a model with a support weight and an annual support cost: GET $prefix/api/v1/vendors/{hid}/portfolio lists the six kinds, each with its items, its cost and its weight, virtual contexts and containers with none, the totals of all five, and the four models" \
        "$made $status $(json '[[k["kind"], k["items"], k["annual_support_cost"], k["support_weight"]] for k in d["kinds"]]') $(json '[d["totals"][k] for k in ("items", "annual_support_cost", "support_weight")]') $(json '[m["pid"] for m in d["models"]]')" \
        '201 201 201 201 201 201 201 201 201 201 200 [["hardware", 2, "2400.00", "2"], ["virtual_machine", 1, "300.00", "0.5"], ["virtual_context", 0, "0.00", "0"], ["container", 0, "0.00", "0"], ["software", 1, "9000.00", "2"], ["service", 1, "20000.00", "0.25"]] [5, "31700.00", "4.75"] ["PF-48P", "PF-NCM", "PF-SVC", "PF-VM"]'
    api POST /exports "{\"entity\": \"items\", \"format\": \"csv\", \"filter\": $(json 'd["filter"]'), \"columns\": [\"pid\", \"kind\", \"serial_number\", \"annual_support_cost\", \"covered\"]}"
    expect "S31 and the filter that the portfolio gives exports its items: POST $prefix/api/v1/exports with it writes the five, each with its kind, its cost and whether it is covered" \
        "$status $(table '[head, sorted(r["kind"] for r in rows), sorted({r["covered"] for r in rows})]')" \
        '200 [["hid", "pid", "kind", "serial_number", "annual_support_cost", "covered"], ["hardware", "hardware", "service", "software", "virtual_machine"], ["false"]]'

    # S32: a purchase request with a line of ten switches, of which six arrive.
    api POST /purchase-requests '{"reference": "PKG-REQ-0001"}'
    made=$status
    request=$(json_field hid)
    api POST "/purchase-requests/$request/lines" "{\"catalog_entry_hid\": \"$switch\", \"quantity\": 10}"
    made="$made $status $(json '[d["name"], d["received_quantity"], d["pending_quantity"]]')"
    line=$(json_field hid)
    row_version=$(json_field row_version)
    authorized GET "$prefix/api/v1/reports/summary" --get --data-urlencode "filter=purchase_line_hid:eq:$line"
    expect "S32 POST $prefix/api/v1/purchase-requests and POST .../{hid}/lines make a request with a line of ten switches: a line is not inventory, and nothing of it is an item or a component" \
        "$made $status $(json '[d["totals"]["items"], d["totals"]["component_count"]]')" \
        '201 201 ["PKG-REQ-0001/1", 0, 10] 200 [0, 0]'
    api POST "/purchase-lines/$line/receive" "{\"row_version\": $row_version, \"items\": [$(printf '{"serial_number": "PKG0000V02%s"}, ' 1 2 3 4 5 | sed 's/, $//'), {\"serial_number\": \"PKG0000V026\"}]}"
    made="$status $(json '[d["received_quantity"], d["pending_quantity"], len(d["items"])]')"
    row_version=$(json_field row_version)
    received=$(header x-request-id)
    authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=purchase_line_hid:eq:$line" --data-urlencode 'sort=serial_number'
    made="$made $status $(json '[d["total"], sorted({(i["lifecycle_state"], i["purchase_line"]["name"], i["catalog"]["pid"]) for i in d["items"]}), [i["serial_number"][-3:] for i in d["items"]]]')"
    authorized GET "$prefix/api/v1/reports/summary" --get --data-urlencode "filter=purchase_line_hid:eq:$line"
    made="$made $(json 'd["totals"]["component_count"]')"
    api GET '/purchase-lines?filter=pending_quantity:gt:0&limit=1000'
    expect "S32 POST $prefix/api/v1/purchase-lines/{hid}/receive with six serial numbers creates six items of the line's model in Delivered, each naming the line, which the item list finds by it; none is a component yet, and GET /purchase-lines?filter=pending_quantity:gt:0 has the line with four still to come" \
        "$made $status $(json '[[l["name"], l["pending_quantity"]] for l in d["items"] if l["hid"] == "'"$line"'"]')" \
        '201 [6, 4, 6] 200 [6, [["Delivered", "PKG-REQ-0001/1", "PC-48P"]], ["021", "022", "023", "024", "025", "026"]] 0 200 [["PKG-REQ-0001/1", 4]]'
    api POST "/purchase-lines/$line/receive" "{\"row_version\": $row_version, \"items\": [$(printf '{"serial_number": "PKG0000V06%s"}, ' 1 2 3 4 | sed 's/, $//'), {\"serial_number\": \"PKG0000V065\"}]}"
    made=$status
    authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=purchase_line_hid:eq:$line" --data-urlencode 'limit=1'
    expect "S32 five more, where four are still to come, are refused, and none of them is created" \
        "$made $status $(json_field total)" "422 200 6"
    api GET '/audit-events?limit=50'
    expect "pkg the receipt is audited: under its one request the audit trail has the receipt of the line and the creation of each of the six items, and nothing else" \
        "$status $(json 'sorted([e["record_type"], e["action"]] for e in d["items"] if e["request_id"] == "'"$received"'")')" \
        '200 [["item", "create"], ["item", "create"], ["item", "create"], ["item", "create"], ["item", "create"], ["item", "create"], ["purchase_line", "receive"]]'

    api GET "/purchase-lines/$line"
    api POST "/purchase-lines/$line/receive" "{\"row_version\": $(json_field row_version), \"quantity\": 4}"
    made="$status $(json '[d["received_quantity"], d["pending_quantity"], [i["name"] for i in d["items"]]]')"
    received=$(header x-request-id)
    api GET "/purchase-requests/$request"
    made="$made $(json_field status)"
    api GET '/audit-events?limit=50'
    expect "S32 the other four arrive with nothing to know them by yet, and are received as a count: each is an item named for its line and its place on it, and the request, all of it arrived, says received by itself, by the same request, with an audit event of its own" \
        "$made $(json 'sorted([e["record_type"], e["action"]] for e in d["items"] if e["request_id"] == "'"$received"'")')" \
        '201 [10, 0, ["PKG-REQ-0001/1-007", "PKG-REQ-0001/1-008", "PKG-REQ-0001/1-009", "PKG-REQ-0001/1-010"]] received [["item", "create"], ["item", "create"], ["item", "create"], ["item", "create"], ["purchase_line", "receive"], ["purchase_request", "update"]]'

    # S33: a stack registered with a monitoring system and an SDN controller.
    made=""
    wanted=""
    for number in 1 2 3 4; do
        api POST /items "{\"catalog_entry_hid\": \"$switch\", \"serial_number\": \"PKG0000V03$number\"}"
        made="$made$status "
        wanted="$wanted${wanted:+, }{\"item_hid\": \"$(json_field hid)\", \"role\": \"$([ "$number" = 1 ] && echo master || echo member)\", \"position\": $number}"
    done
    api POST /device-groups "{\"type\": \"stack\", \"name\": \"pkgtest-registered\", \"members\": [$wanted]}"
    made="$made$status"
    stack=$(json_field hid)
    # From 0.9.20 a thing is registered with a system that is registered (P-341).
    if package_at 0021; then registered=', "integration": "registered"'; fi
    api POST /external-systems "{\"name\": \"Package Test Watch\", \"kind\": \"monitoring\"$registered}"
    made="$made $status"
    watch=$(json_field hid)
    api POST /external-systems "{\"name\": \"Package Test Fabric\", \"kind\": \"sdn_controller\"$registered}"
    made="$made $status"
    fabric=$(json_field hid)
    api POST /registrations "{\"system_hid\": \"$watch\", \"group_hid\": \"$stack\", \"external_id\": \"node-4411\"}"
    made="$made $status $(json '[d["status"], d["group"]["name"]]')"
    api POST /registrations "{\"system_hid\": \"$fabric\", \"group_hid\": \"$stack\", \"external_id\": \"pkgtest-registered\"}"
    made="$made $status"
    api POST /registrations "{\"system_hid\": \"$watch\", \"group_hid\": \"$stack\", \"external_id\": \"node-4412\"}"
    made="$made $status"
    api GET "/device-groups/$stack"
    made="$made | $(json 'sorted([x["system"]["name"], x["external_id"]] for x in d["registrations"])')"
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=serial_number:glob:PKG0000V03*'
    expect "S33 four switches are made a stack, and the stack is registered with a monitoring system and with an SDN controller, and not a second time with the first: both registrations are on the stack, and none is among the registrations of any of its four switches, each of which says in group_registrations what its stack is registered with" \
        "$made $(json '[d["total"], sorted({(len(i["registrations"]), tuple(sorted(x["system"]["name"] + " knows " + x["group"]["name"] for x in i["group_registrations"]))) for i in d["items"]})]')" \
        '201 201 201 201 201 201 201 201 ["registered", "pkgtest-registered"] 201 409 | [["Package Test Fabric", "pkgtest-registered"], ["Package Test Watch", "node-4411"]] [4, [[0, ["Package Test Fabric knows pkgtest-registered", "Package Test Watch knows pkgtest-registered"]]]]'
    api POST /items "{\"catalog_entry_hid\": \"$switch\", \"serial_number\": \"PKG0000V039\"}"
    alone=$(json_field hid)
    authorized GET "$prefix/api/v1/device-groups" --get --data-urlencode 'filter=registration.system:eq:Package Test Watch'
    made="$status $(json '[g["name"] for g in d["items"]]')"
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=registration.system:eq:Package Test Watch' --data-urlencode 'sort=serial_number'
    made="$made $status $(json '[i["serial_number"][-3:] for i in d["items"]]')"
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=registration.system:ne:Package Test Watch serial_number:glob:PKG0000V03*'
    expect "S33 filter=registration.system:eq: finds the stack among the device groups, and among the items what that system knows, which is each of the four switches through their stack; a fifth switch, in no stack, is the one that registration.system:ne: finds, which the system does not know" \
        "$made $status $(json '[i["serial_number"] for i in d["items"]]')" \
        '200 ["pkgtest-registered"] 200 ["031", "032", "033", "034"] 200 ["PKG0000V039"]'
    # A registration that was a mistake is removed outright.
    api POST /registrations "{\"system_hid\": \"$fabric\", \"item_hid\": \"$alone\"}"
    made=$status
    registration=$(json_field hid)
    api DELETE "/registrations/$registration"
    made="$made $status"
    api GET "/audit-events?record_hid=$registration&limit=1"
    made="$made $(json '[[e["record_type"], e["action"]] for e in d["items"]]')"
    api GET "/items/$alone"
    expect "pkg the fifth switch is registered with the SDN controller by mistake, and DELETE $prefix/api/v1/registrations/{hid} removes the registration outright, with an audit event: the switch is registered nowhere" \
        "$made $status $(json 'd["registrations"]')" \
        '201 204 [["registration", "delete"]] 200 []'

    # S34: a draft site with draft items is left out of every count until made active.    # S34: a draft site with draft items is left out of every count until made active.
    view='serial_number:glob:PKG0000V04*'
    before=$(weighed)
    api POST /sites "{\"name\": \"Package Test Draft Site\", \"region_hid\": \"$land\", \"record_status\": \"draft\"}"
    made=$status
    site=$(json_field hid)
    api POST /locations "{\"name\": \"Suite 300\", \"site_hid\": \"$site\", \"kind\": \"room\", \"record_status\": \"draft\"}"
    made="$made $status"
    suite=$(json_field hid)
    for number in 1 2 3; do
        api POST /items "{\"catalog_entry_hid\": \"$switch\", \"serial_number\": \"PKG0000V04$number\", \"lifecycle_state\": \"Prod\", \"location_hid\": \"$suite\", \"record_status\": \"draft\"}"
        made="$made $status"
    done
    expect "S34 a site that is a draft, a room in it and three switches there, all drafts though in Prod: the item list, the list of sites, the summary, the management report, the tree of places and the coverage report, asked for these items, count none of it" \
        "$made | $(counted_in "$view" 'Package Test Draft Site' false)" \
        '201 201 201 201 201 | 0 0 [0, 0, "0"] ["0.00", "0.00"] 0 0'
    expect "S34 asked for with the drafts, they count the three, their site, their support weight and their cost; the capacity report, which is of everything, has the support weight it had without the drafts, and three more with them" \
        "$(counted_in "$view" 'Package Test Draft Site' true) | $(gained "$before")" \
        '3 1 [3, 3, "3"] ["3600.00", "54000.00"] 3 3 | 0 3'
    made=$(said_of "$site" sites '"record_status": "active"')
    made="$made $(said_of "$suite" locations '"record_status": "active"')"
    api GET "/items?filter=$view&include_drafts=true"
    for hid in $(json '" ".join(i["hid"] + ":" + str(i["row_version"]) for i in d["items"])'); do
        api PATCH "/items/${hid%:*}" "{\"row_version\": ${hid#*:}, \"record_status\": \"active\"}"
        made="$made $status"
    done
    expect "S34 the site, the room and then the three items are made active: every count has them with nothing more asked, and the capacity report has their support weight as demand" \
        "$made | $(counted_in "$view" 'Package Test Draft Site' false) | $(gained "$before")" \
        '200 200 200 200 200 | 3 1 [3, 3, "3"] ["3600.00", "54000.00"] 3 3 | 3 3'

    # S35: an archived item is hidden by default, shown when asked for, still reached
    # by its HID, and keeps its history.
    view='serial_number:glob:PKG0000V05*'
    api POST /items "{\"catalog_entry_hid\": \"$switch\", \"serial_number\": \"PKG0000V051\", \"lifecycle_state\": \"Prod\"}"
    kept=$(json_field hid)
    api POST /items "{\"catalog_entry_hid\": \"$switch\", \"serial_number\": \"PKG0000V052\", \"lifecycle_state\": \"Prod\"}"
    gone=$(json_field hid)
    row_version=1
    for number in Pending-Removal Released Archived; do
        api POST "/items/$gone/transition" "{\"to\": \"$number\", \"row_version\": $row_version}"
        row_version=$(json_field row_version)
    done
    authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=$view"
    made="$status $(json '[i["hid"] == "'"$kept"'" for i in d["items"]]')"
    authorized GET "$prefix/api/v1/reports/summary" --get --data-urlencode "filter=$view"
    made="$made $(json 'd["totals"]["items"]')"
    authorized GET "$prefix/api/v1/items" --get --data-urlencode "filter=$view" --data-urlencode 'include_archived=true' --data-urlencode 'sort=serial_number'
    expect "S35 of two switches in Prod one is moved to Archived: the item list and the summary have the other alone, and with include_archived=true the list has both, the archived one told apart by its state" \
        "$made $status $(json '[[i["serial_number"], i["lifecycle_state"], i["record_status"]] for i in d["items"]]')" \
        '200 [true] 1 200 [["PKG0000V051", "Prod", "active"], ["PKG0000V052", "Archived", "active"]]'
    api GET "/items/$gone"
    made="$status $(json '[d["lifecycle_state"], d["record_status"]]')"
    api GET "/items/$gone/history?sort=at"
    expect "S35 the archived item is still reached by its HID, and its history is whole: its creation and each of the three moves, in order, each with who made it" \
        "$made $status $(json '[[e["action"] for e in d["items"]], [[c["old"], c["new"]] for e in d["items"] if e["action"] == "transition" for c in e["changes"] if c["field"] == "lifecycle_state"], sorted({e["actor_name"] for e in d["items"]})]')" \
        "200 [\"Archived\", \"active\"] 200 [[\"create\", \"transition\", \"transition\", \"transition\"], [[\"Prod\", \"Pending-Removal\"], [\"Pending-Removal\", \"Released\"], [\"Released\", \"Archived\"]], [\"$admin\"]]"

    # Every write of 0.6.0 is role-checked on the server: a service account that holds
    # View-only reads the lists and the reports, and is refused each of the writes. What
    # it sends with them is no more than a row_version: the role is asked for first.
    api POST /users '{"username": "pkgtest-reader", "kind": "service", "role": "viewer"}'
    made=$status
    api POST "/users/$(json 'd["user"]["hid"]')/service-tokens" '{"name": "package test"}'
    made="$made $status"
    routes=$(json_field secret)
    # What the writes are tried on: a coverage and a registration made above, and an
    # agreement of the examples.
    api GET "/contracts/$contract/coverage?limit=1"
    mistake=$(json 'd["items"][0]["hid"]')
    api GET "/device-groups/$stack"
    registration=$(json 'd["registrations"][0]["hid"]')
    agreement=$(hid_of agreements 'name:eq:Cisco Enterprise Agreement')
    own_token=$token
    token=$routes
    wanted=""
    for name in agreements contracts "contracts/$contract/terms" "contracts/$contract/coverage" contract-coverage purchase-requests purchase-lines external-systems registrations capacity-lines reports/coverage reports/end-of-life reports/replacements reports/capacity "vendors/$vendor/portfolio"; do
        api GET "/$name"
        made="$made $status"
        wanted="$wanted 200"
    done
    made="$made |"
    routes=0
    for name in "POST /agreements" "PATCH /agreements/$agreement" "POST /agreements/$agreement/renew" "POST /agreements/$agreement/retire" \
        "POST /contracts" "PATCH /contracts/$contract" "POST /contracts/$contract/renew" "POST /contracts/$contract/retire" \
        "POST /contracts/$contract/coverage" "PATCH /contracts/$contract/coverage/$mistake" "DELETE /contracts/$contract/coverage/$mistake" \
        "POST /purchase-requests" "PATCH /purchase-requests/$request" "POST /purchase-requests/$request/lines" \
        "PATCH /purchase-lines/$line" "POST /purchase-lines/$line/receive" \
        "POST /external-systems" "PATCH /external-systems/$watch" "POST /external-systems/$watch/retire" \
        "POST /registrations" "PATCH /registrations/$registration" "DELETE /registrations/$registration" \
        "POST /capacity-lines"; do
        api "${name% *}" "${name#* }" '{"row_version": 1}'
        made="$made $status"
        wanted="$wanted 403"
        routes=$((routes + 1))
    done
    token=$own_token
    api GET "/contracts/$contract/coverage?limit=1"
    made="$made | $(json 'd["items"][0]["hid"] == "'"$mistake"'"')"
    api GET "/device-groups/$stack"
    made="$made $(json 'sum(x["hid"] == "'"$registration"'" for x in d["registrations"])')"
    api GET "/contracts/$contract"
    expect "pkg a service account that holds View-only reads the agreements, the contracts, a contract's terms and coverage, the purchase requests and lines, the external systems, the registrations, the capacity lines, the four reports and the portfolio of a vendor, and is refused every write of them, $routes routes: to make, change, renew, retire, cover, end or remove a coverage, receive, register and remove a registration; the coverage and the registration it tried to remove are there, and the contract is as it was" \
        "$made $status $(json '[d["number"], d["record_status"], d["row_version"]]')" \
        "201 201${wanted/ 403/ | 403} | true 1 200 [\"PKG-CON-0001\", \"active\", 1]"

    # Every record of the new kinds, the examples' and these, exported and imported
    # back, what is retired with them: so that the coverage of a retired contract is
    # among it in every pass, a third contract is made, covers the switch that had no
    # cover, and is retired.
    api POST /contracts "{\"number\": \"PKG-CON-0003\", \"vendor_hid\": \"$vendor\", \"starts_on\": \"$last_year\", \"ends_on\": \"$next_year\"}"
    made=$status
    other=$(json_field hid)
    api POST "/contracts/$other/coverage" "{\"items\": [{\"item_hid\": \"$bare\"}]}"
    made="$made $status"
    api POST "/contracts/$other/retire" '{"row_version": 1}'
    made="$made $status $(json_field record_status)"
    api GET "/items/$bare"
    expect "pkg a third contract is made, covers the switch that had no cover, and is retired: a retired contract covers nothing, and its coverage is on record" \
        "$made $(json '[d["covered"], [[c["contract"]["number"], c["contract"]["record_status"], c["in_force"]] for c in d["coverage"]]]')" \
        '201 201 200 retired [false, [["PKG-CON-0003", "retired", false]]]'
    for entity in agreements contracts contract_coverage purchase_requests purchase_lines external_systems registrations capacity_lines item_replacements; do
        api POST /exports "{\"entity\": \"$entity\", \"format\": \"csv\", \"own_values\": true, \"include_archived\": true, \"include_drafts\": true}"
        cp "$work/body" "$work/back-$entity.csv"
        rows=$(table 'len(rows)' "$work/back-$entity.csv")
        send "/imports/preview?entity=$entity&file_name=$entity.csv" "$work/back-$entity.csv"
        made="$status $(job_counts)"
        api POST /exports "{\"entity\": \"$entity\", \"format\": \"json\", \"own_values\": true, \"include_archived\": true, \"include_drafts\": true}"
        cp "$work/body" "$work/back-$entity.json"
        send "/imports/preview?file_name=$entity.json" "$work/back-$entity.json" application/json
        expect "pkg an export of every record of $entity ($rows rows), the retired and what is under a retired contract among them, is imported back as it is, as CSV and as JSON: every row finds its record, unchanged" \
            "$made $status $(job_counts)" \
            "$(preview_status "$rows") [\"previewed\", $rows, 0, 0, $rows, 0] $(preview_status "$rows") [\"previewed\", $rows, 0, 0, $rows, 0]"
    done
    api POST /exports '{"entity": "items", "format": "csv", "own_values": true, "filter": "serial_number:glob:PKG0000V02*", "sort": ["serial_number"]}'
    cp "$work/body" "$work/back-arrived.csv"
    send "/imports/preview?entity=items&file_name=arrived.csv" "$work/back-arrived.csv"
    expect "pkg and an export of the six items that arrived, with their own values, names in purchase_line the line each arrived on; it is imported back unchanged" \
        "$(table '["purchase_line" in head, sorted({r["purchase_line"] for r in rows})]' "$work/back-arrived.csv") $status $(job_counts)" \
        '[true, ["PKG-REQ-0001/1"]] 201 ["previewed", 6, 0, 0, 6, 0]'
}

# multiplied_and_seen: two records of 0.7.0 that the examples do not hold, made beside
# them for hirdir admin reset to clear with them: a line that multiplies the network
# engineers of the examples (D-188), which is a target of a capacity line, and the
# renewal alert as this Admin has seen it (D-179).
multiplied_and_seen() {
    local engineers before made
    api GET '/capacity-lines?limit=1000'
    engineers=$(json '[l["hid"] for l in d["items"] if l["name"] == "Network engineer"][0]')
    api GET /reports/capacity
    before=$(json 'd["active"]["supply"]')
    api POST /capacity-lines "{\"side\": \"supply\", \"category\": \"tools\", \"name\": \"Package Test Automation\", \"effect\": \"multiply\", \"factor\": \"1.5\", \"applies_to\": [\"$engineers\"]}"
    made=$status
    api GET /reports/capacity
    expect "pkg a line that multiplies the three network engineers of the examples by one and a half, for every position, counts 1.5 units more under tools, and the capacity report names it with the line it works on" \
        "$made $status $(python3 -c 'import sys; from decimal import Decimal; print(Decimal(sys.argv[2]) - Decimal(sys.argv[1]))' "$before" "$(json 'd["active"]["supply"]')") $(json '[[m["name"], m["share"], m["units"], [a["name"] for a in m["applies_to"]]] for m in d["active"]["multiplying_lines"]]')" \
        '201 200 1.5 [["Package Test Automation", "1", "1.5", ["Network engineer"]]]'
    api GET /renewals/alert
    api POST /renewals/alert/seen "{\"version\": \"$(json_field version)\"}"
    made=$status
    api GET /renewals/alert
    expect "pkg the renewal alert, once this Admin has seen it, is not shown to them again" "$made $status $(json_field show)" "200 200 false"
}
