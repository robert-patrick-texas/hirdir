# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the capacity balance -------------------------------------------------------------------

# Scenarios S39 and S40 of docs/build-plan.md, through nginx under the prefix. The
# capacity report is of the whole installation, so they are worked here, where the
# inventory holds the four items of inventory() and no capacity line: the examples and
# what was made beside them are gone again. The worked example of docs/data-model.md
# is against a support weight of 2,400: one more item is given the support weight that
# brings the inventory to that. The lines carry the names of the worked example behind
# a word of the test's own, so that nothing else can have taken them. What is made
# here is retired again, and the inventory and the report are left as they were.
capacity_balance() {
    section "the capacity balance through nginx under $prefix/"
    local made wanted item weight side category name quantity units lines=() partner="" hid

    api GET /reports/capacity
    expect "pkg with no capacity line entered, GET $prefix/api/v1/reports/capacity has no supply and no other work: the demand is that of the inventory alone, and the balance is short by it" \
        "$status $(json '[d["active"]["supply"], d["active"]["other_demand"], d["active"]["demand"] == d["active"]["infrastructure_demand"], float(d["active"]["balance"]) == -float(d["active"]["demand"]), sum(c["lines"] for c in d["active"]["by_category"])]')" \
        '200 ["0", "0", true, true, 0]'
    weight=$(json 'format(2400 - __import__("decimal").Decimal(d["active"]["support_weight"]), "f")')
    api POST /items "{\"catalog_entry_hid\": \"$(hid_of catalog-entries 'pid:eq:C9500-24Y4C')\", \"serial_number\": \"PKG0000K001\", \"lifecycle_state\": \"Prod\", \"support_weight\": \"$weight\"}"
    made=$status
    item=$(json_field hid)
    wanted=201
    while IFS='|' read -r side category name quantity units; do
        api POST /capacity-lines "{\"side\": \"$side\", \"category\": \"$category\", \"name\": \"pkgtest $name\", \"quantity\": \"$quantity\", \"units_each\": \"$units\"}"
        made="$made $status"
        wanted="$wanted 201"
        lines+=("$(json_field hid)")
        if [ "$category" = professional_services ]; then partner=$(json_field hid); fi
    done <<'LINES'
demand|other_work|Site consolidation project|1|1.5
demand|other_work|Organization transition|1|0.5
supply|staff|Junior network engineer|2|0.6
supply|staff|Network engineer|3|1.0
supply|staff|Senior network engineer|1|1.8
supply|professional_services|Escalation partner|1|1.0
supply|smart_hands|Colocation smart hands|1|0.5
supply|tools|Automation and tooling|1|1.5
LINES
    api GET /reports/capacity
    expect "S39 an item is given the support weight that brings the inventory to 2,400, $weight, and the eight active lines of the worked example are entered: GET $prefix/api/v1/reports/capacity gives 8 units of infrastructure demand at 300 to the unit and 2 of other work, a demand of 10, a supply of 9 by category, a balance of -1 and a coverage of 90%, two thirds of the supply the team's own six units" \
        "$made $status $(json '[d["weight_per_resource_unit"]] + [d["active"][k] for k in ("support_weight", "infrastructure_demand", "other_demand", "demand", "supply", "balance", "coverage_pct", "own_units", "outside_units", "own_share_pct")] + [{c["category"]: c["units"] for c in d["active"]["by_category"] if c["lines"]}]')" \
        "$wanted 200 [\"300\", \"2400\", \"8\", \"2\", \"10\", \"9\", \"-1\", \"90\", \"6\", \"3\", \"66.67\", {\"professional_services\": \"1\", \"smart_hands\": \"0.5\", \"staff\": \"6\", \"tools\": \"1.5\"}]"

    api POST /capacity-lines '{"side": "supply", "category": "services", "name": "pkgtest AI assistant", "quantity": "1", "units_each": "1.0", "record_status": "draft"}'
    made=$status
    lines+=("$(json_field hid)")
    api GET /reports/capacity
    expect "S40 the services line is added as a draft: without the drafts the supply is 9 and the balance -1 as before, and with them the supply is 10, the balance zero and the coverage 100%, against the same support weight" \
        "$made $status $(json '[d["active"]["supply"], d["active"]["balance"]] + [d["with_drafts"][k] for k in ("support_weight", "supply", "balance", "coverage_pct")]')" \
        '201 200 ["9", "-1", "2400", "10", "0", "100"]'
    api PATCH "/capacity-lines/$partner" "{\"row_version\": 1, \"ends_on\": \"$(day_from_today -30)\"}"
    made="$status $(json_field in_date)"
    api GET /reports/capacity
    expect "S40 the professional services line is given a last day that is past: it drops out of the supply in both views, which is 8 with a balance of -2, and 9 with a balance of -1 with the drafts, and its category supplies nothing in either" \
        "$made $status $(json '[d[v][k] for v in ("active", "with_drafts") for k in ("supply", "balance")] + [c["units"] for v in ("active", "with_drafts") for c in d[v]["by_category"] if c["category"] == "professional_services"]')" \
        '200 false 200 ["8", "-2", "9", "-1", "0", "0"]'

    made=""
    wanted=""
    for hid in "${lines[@]}"; do
        api GET "/capacity-lines/$hid"
        api POST "/capacity-lines/$hid/retire" "{\"row_version\": $(json_field row_version)}"
        made="$made$status "
        wanted="${wanted}200 "
    done
    api POST "/items/$item/retire" '{"row_version": 1}'
    made="$made$status"
    api GET /reports/capacity
    expect "pkg the nine lines and the item are retired again: the capacity report has no supply and no other work, as before" \
        "$made $status $(json '[d["active"]["supply"], d["active"]["other_demand"], d["with_drafts"]["supply"], float(d["active"]["support_weight"]) == 2400 - float("'"$weight"'")]')" \
        "${wanted}200 200 [\"0\", \"0\", \"0\", true]"
}
