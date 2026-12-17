# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the team's other tools -----------------------------------------------------------------

# bundle_of FILE: what a bundle in the format of the projects says, in FILE: the format,
# whether it is whole, for whom, by whom, and each of its devices, by name, with its form,
# the code of its site and its registrations.
bundle_of() {
    cp "$1" "$work/body"
    json '[d["contract"], d["mode"], d.get("audience"), d["producer"]["system"], d["producer"]["version"], (lambda sites: sorted([x["name"], x["form"], sites.get(x.get("site_id")), [[r["system"], r["status"]] for r in x["registrations"]]] for x in d["devices"]))({s["id"]: s["code"] for s in d["sites"]})]'
}

# bundles_same FILE FILE: "same" where two bundles hold the same, whenever each was made.
bundles_same() {
    python3 -c '
import json, sys

try:
    first, second = (json.load(open(path, encoding="utf-8")) for path in sys.argv[1:3])
    made = [document.pop("generated_at") for document in (first, second)]
except Exception as error:
    print(f"<{type(error).__name__}: {error}>")
    sys.exit()
print("same" if all(made) and first == second else "other: " + " ".join(k for k in {**first, **second} if first.get(k) != second.get(k)))' "$1" "$2"
}

# reported FILE QUERY [TYPE]: send a file of what the system of tools_and_bundle reports,
# everything it reports, in the mode update, and apply it. Prints the counts of the
# preview, with what each row that found no record named, and then of the apply.
reported() {
    local found hid
    send "/imports/preview?mode=update&system=package-test-poller&complete=true&$2" "$1" "${3:-text/csv}"
    found="$status $(json '[[d["job"][k] for k in ("created", "updated", "unchanged", "unmatched", "rejected")], [u["key"] for u in d["job"]["unmatched_first"]]]')"
    hid=$(json 'd["job"]["hid"]')
    apply_job "/imports/$hid/apply"
    printf '%s %s %s' "$found" "$status" "$(json '[d[k] for k in ("status", "created", "updated", "unchanged", "unmatched", "rejected", "not_reported")]')"
}

# tools_and_bundle: from 0.9.20, how hirdir works with the team's other tools, through
# nginx, beside the examples: an external system of each level and what each shows on a
# record (P-341, P-349); the box that registers a switch and a stack; the bundle that a
# tool reads, as a View-only service account and by the command line, for one system and
# whole (P-346, P-352); and what the tool reports, in the mode update (P-333, P-334,
# P-336, P-350). It leaves a row in external_ids and in observed_members, for hirdir
# admin reset to clear.
tools_and_bundle() {
    package_at 0021 || return 0
    section "the team's other tools, from 0.9.20: the levels of an external system, the box, the bundle and what a tool reports, through nginx under $prefix/"
    local wiki portal poller model land site yard room far one two third fourth stack site made hid own_token seen later row_version code=0
    seen="$(day_from_today -1)T10:00:00Z"
    later="$(day_from_today -1)T11:00:00Z"

    api POST /external-systems '{"name": "Package Test Wiki", "kind": "other"}'
    made="$status $(json '[d["integration"], d["identifies"], d["short_name"], sorted(d["shows_on"] or [])]')"
    wiki=$(json_field hid)
    api POST /external-systems '{"name": "Package Test Buildings", "kind": "other", "integration": "linked", "shows_on": ["sites"], "link_template": "https://building.example/detail/{external_id}"}'
    made="$made $status $(json '[d["integration"], d["identifies"], d["short_name"], sorted(d["shows_on"] or [])]')"
    portal=$(json_field hid)
    api POST /external-systems '{"name": "Package Test Poller", "kind": "monitoring", "integration": "registered"}'
    made="$made $status $(json '[d["integration"], d["identifies"], d["short_name"], sorted(d["shows_on"] or [])]')"
    poller=$(json_field hid)
    expect "S66 an external system of each level is made: one with nothing said is general and shows on nothing, one linked shows on sites, and one registered shows on items and device groups with nothing said; each has its short name from its name" \
        "$made" \
        '201 ["general", "node", "package-test-wiki", []] 201 ["linked", "node", "package-test-buildings", ["sites"]] 201 ["registered", "node", "package-test-poller", ["device_groups", "items"]]'

    # A site with a code and one without, a switch in each, and a stack of two.
    api POST /vendors '{"name": "Package Test Tools"}'
    made=$status
    api POST /catalog-entries "{\"vendor_hid\": \"$(json_field hid)\", \"pid\": \"PT-24\"}"
    made="$made $status"
    model=$(json_field hid)
    api POST /regions '{"name": "Package Test Tools"}'
    made="$made $status"
    land=$(json_field hid)
    api POST /sites "{\"name\": \"Package Test Tools Site\", \"code\": \"pkgtt\", \"region_hid\": \"$land\"}"
    made="$made $status"
    site=$(json_field hid)
    api POST /sites "{\"name\": \"Package Test Tools Yard\", \"region_hid\": \"$land\"}"
    made="$made $status"
    yard=$(json_field hid)
    api POST /locations "{\"name\": \"Room 1\", \"site_hid\": \"$site\", \"kind\": \"room\"}"
    made="$made $status"
    room=$(json_field hid)
    api POST /locations "{\"name\": \"Shed\", \"site_hid\": \"$yard\", \"kind\": \"room\"}"
    made="$made $status"
    far=$(json_field hid)
    for hid in "01 $room" "02 $far" "03 $room" "04 $room"; do
        api POST /items "{\"catalog_entry_hid\": \"$model\", \"serial_number\": \"PKG0000T0${hid%% *}\", \"hostname\": \"pkgtest-tools-${hid%% *}\", \"lifecycle_state\": \"Prod\", \"location_hid\": \"${hid#* }\"}"
        made="$made $status"
        case $hid in 01*) one=$(json_field hid) ;; 02*) two=$(json_field hid) ;; 03*) third=$(json_field hid) ;; *) fourth=$(json_field hid) ;; esac
    done
    api POST /device-groups "{\"type\": \"stack\", \"name\": \"pkgtest-tools-stack\", \"location_hid\": \"$room\", \"members\": [{\"item_hid\": \"$third\", \"role\": \"master\", \"position\": 1}, {\"item_hid\": \"$fourth\", \"role\": \"member\", \"position\": 2}]}"
    stack=$(json_field hid)
    expect "pkg a site with a code and one without, a switch that stands alone in each, and a stack of two are made for it" \
        "$made $status" "201 201 201 201 201 201 201 201 201 201 201 201"

    # The ID of a site in the linked system, and the link it gives, the value encoded.
    api POST /external-ids "{\"system_hid\": \"$portal\", \"record_type\": \"site\", \"record_hid\": \"$site\", \"external_id\": \"B 42/7\"}"
    made=$status
    for hid in "sites/$site" "sites/$yard" "locations/$room"; do
        api GET "/$hid/systems"
        made="$made $status $(json '[[s["system"]["name"], [l["url"] for l in s["links"]], (s["external_id"] or {}).get("external_id")] for s in d["items"] if s["system"]["name"].startswith("Package Test")]')"
    done
    expect "S66 the site is given its ID in the linked system, and GET $prefix/api/v1/sites/{hid}/systems has the link to it, with the ID encoded for an address; the other site has no link, for want of an ID, and a location in the site shows nothing of that system" \
        "$made" \
        '201 200 [["Package Test Buildings", ["https://building.example/detail/B%2042%2F7"], "B 42/7"]] 200 [["Package Test Buildings", [], null]] 200 []'

    # The box, ticked on both switches and on the stack.
    made=""
    for hid in "\"item_hid\": \"$one\"" "\"item_hid\": \"$two\"" "\"group_hid\": \"$stack\""; do
        api POST /registrations "{\"system_hid\": \"$poller\", $hid, \"status\": \"pending\"}"
        made="$made$status $(json_field status) "
    done
    for hid in "items/$one" "device-groups/$stack" "items/$third"; do
        api GET "/$hid/systems"
        made="$made$status $(json '[[s["box"], (s["no_box"] or {}).get("reason"), ((s["no_box"] or {}).get("group") or {}).get("name"), (s["registration"] or {}).get("status")] for s in d["items"] if s["system"]["name"] == "Package Test Poller"]') "
    done
    api POST /registrations "{\"system_hid\": \"$wiki\", \"item_hid\": \"$one\", \"status\": \"pending\"}"
    expect "S66 the box of the registered system is ticked on both switches and on the stack: each is pending, and its page has the box; a member of the stack has no box and names its stack; and the general system takes no registration, a 422 at system_hid" \
        "$made$status $(json '[e["field"] for e in d["errors"]]')" \
        '201 pending 201 pending 201 pending 200 [[true, null, null, "pending"]] 200 [[true, null, null, "pending"]] 200 [[false, "member", "pkgtest-tools-stack", null]] 422 ["system_hid"]'

    # The bundle, as the tool reads it: a service account that holds View-only.
    api POST /users '{"username": "pkgtest-poller", "kind": "service", "role": "viewer"}'
    made=$status
    api POST "/users/$(json 'd["user"]["hid"]')/service-tokens" '{"name": "package test"}'
    made="$made $status"
    own_token=$token
    token=$(json_field secret)
    api GET '/exports/netops?audience=package-test-poller'
    cp "$work/body" "$work/bundle-one.json"
    made="$made $status"
    api GET '/exports/netops/left-out?audience=package-test-poller'
    made="$made $status $(json '[len(d["items"]), "Package Test Tools Yard" in d["items"][0]["label"]]')"
    api GET /exports/netops
    cp "$work/body" "$work/bundle-whole.json"
    made="$made $status"
    token=$own_token
    expect "S72 a service account that holds View-only reads the bundle for the system by its short name, GET $prefix/api/v1/exports/netops?audience=: in the format the projects share, the three records whose box is ticked and no other, each with its registration, the stack as one device, the switch in the site with no code with no site; and that site is what GET $prefix/api/v1/exports/netops/left-out names" \
        "$made $(bundle_of "$work/bundle-one.json")" \
        "201 201 200 200 [1, true] 200 [\"netops/exchange/1\", \"full\", \"package-test-poller\", \"hirdir\", \"$version\", [[\"pkgtest-tools-01\", \"single\", \"pkgtt\", [[\"package-test-poller\", \"pending\"]]], [\"pkgtest-tools-02\", \"single\", null, [[\"package-test-poller\", \"pending\"]]], [\"pkgtest-tools-stack\", \"stack\", \"pkgtt\", [[\"package-test-poller\", \"pending\"]]]]]"
    cp "$work/bundle-whole.json" "$work/body"
    made=$(json '[d["mode"], d.get("audience"), {"pkgtest-tools-01", "pkgtest-tools-02", "pkgtest-tools-stack", "site2-sw-core"} <= {x["name"] for x in d["devices"]}, {"pkgtest-tools-03", "pkgtest-tools-04"} & {x["name"] for x in d["devices"]} == set(), len(d["circuits"]) > 0, sorted({"contacts", "contracts", "agreements", "costs", "owners"} & set(d)), [k for c in d["circuits"] for k in c if k in ("carriers", "costs", "contacts")]]')
    expect "S72 with no audience it is whole: the three and the examples' devices, a member of a stack as no device of its own, the circuits with their primary carrier alone, and no contact, contract, cost or owner" \
        "$made" '["full", null, true, true, true, [], []]'

    # The same bundles by the command line.
    cli_run "$work/bundle-cli.json" export --format netops --audience package-test-poller
    made="$code $(bundles_same "$work/bundle-one.json" "$work/bundle-cli.json") $(matches 'Package Test Tools Yard' "$work/cli.err")"
    inside rm -f /tmp/package-test-bundle.json
    cli_run "$work/bundle-cli.out" export --format netops --output /tmp/package-test-bundle.json
    inside cat /tmp/package-test-bundle.json >"$work/bundle-cli-whole.json" 2>/dev/null || true
    expect "S72 hirdir export --format netops --audience writes the very bundle that the API answers for the system, but for the moment it was made, and names on its error output the site it left out; and with no --audience and with --output, the whole one to the file" \
        "$made $code $(bundles_same "$work/bundle-whole.json" "$work/bundle-cli-whole.json")" "0 same 1 0 same"

    # What the tool reports, in the mode update: its items, one of them of a host that
    # hirdir has not got, and its stack with the members it saw.
    printf 'hostname,external_id,observed_status,observed_at\npkgtest-tools-01,node-1,online,%s\npkgtest-tools-02,node-2,unreachable,%s\npkgtest-nowhere,node-9,online,%s\n' "$seen" "$seen" "$seen" >"$work/poller-items.csv"
    made=$(reported "$work/poller-items.csv" 'entity=items&file_name=poller-items.csv')
    api GET "/items/$one"
    made="$made $(json '[[[r["system"]["name"], r["status"], r["external_id"], r["confirmed_at"] is not None] for r in d["registrations"]], d["observed_status"], d["observed_at"] == "'"$seen"'"]')"
    row_version=$(json_field row_version)
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=hostname:eq:pkgtest-nowhere'
    expect "S67 the tool's file of items in the mode update, everything it reports: both switches are registered, each under the ID the tool knows it by and confirmed, with what was seen; the host that hirdir has not got is unmatched, named in the job, holds back nothing, and no item is made of it" \
        "$made $status $(json_field total)" \
        '201 [[0, 2, 0, 1, 0], ["pkgtest-nowhere"]] 202 ["applied", 0, 2, 0, 1, 0, 0] [[["Package Test Poller", "registered", "node-1", true]], "online", true] 200 0'
    python3 -c '
import json, sys

seen = {"vendor": "Package Test Tools", "pid": "PT-24"}
members = [{"position": 1, "serial_number": "PKG0000T003", "role": "active", **seen}, {"position": 2, "serial_number": "PKG0000T099", "role": "member", **seen}]
record = {"name": "pkgtest-tools-stack", "external_id": "node-3", "observed_status": "online", "observed_at": sys.argv[1], "observed_members": members, "members_observed_at": sys.argv[1]}
print(json.dumps({"schema": "hirdir/1", "entity": "device_groups", "mode": "update", "records": [record]}))' "$seen" >"$work/poller-groups.json"
    made=$(reported "$work/poller-groups.json" 'file_name=poller-groups.json' application/json)
    api GET "/device-groups/$stack"
    expect "S69 its file of device groups registers the stack, and says what it saw of the members: the second is another switch than the one on record, the stack is marked for review, and its members on record are as they were" \
        "$made $(json '[[r["status"], r["external_id"]] for r in d["registrations"]] + [d["observed_status"], [[m["position"], m["reason"], m["member"]["serial_number"], m["seen"]["serial_number"]] for m in d["members_differ"]], [r["reason"] for r in d["review"]], d["member_count"]]')" \
        '201 [[0, 1, 0, 0, 0], []] 202 ["applied", 0, 1, 0, 0, 0, 0] [["registered", "node-3"], "online", [[2, "other", "PKG0000T004", "PKG0000T099"]], ["members_differ"], 2]'
    sed "s/$seen/$later/" "$work/poller-items.csv" >"$work/poller-later.csv"
    made=$(reported "$work/poller-later.csv" 'entity=items&file_name=poller-later.csv')
    api GET "/items/$one"
    expect "S67 the same file an hour later, with later moments alone, moves the moments and changes no version" \
        "$made $(json '[d["observed_at"] == "'"$later"'", d["row_version"] - '"$row_version"']')" \
        '201 [[0, 0, 2, 1, 0], ["pkgtest-nowhere"]] 202 ["applied", 0, 0, 2, 1, 0, 0] [true, 0]'
    made="$(said_of "$(json 'd["registrations"][0]["hid"]')" registrations '"status": "removed"')"
    reported "$work/poller-later.csv" 'entity=items&file_name=poller-later.csv' >/dev/null
    api GET "/items/$one"
    made="$made $(json '[r["status"] for r in d["registrations"]]')"
    api GET '/exports/netops?audience=package-test-poller'
    expect "S67 the box of the first switch is cleared, and the tool's next file leaves it cleared; the bundle holds the switch with its registration removed, so that the tool knows to leave it" \
        "$made $status $(json 'sorted([x["name"], x["registrations"][0]["status"]] for x in d["devices"])')" \
        '200 ["removed"] 200 [["pkgtest-tools-01", "removed"], ["pkgtest-tools-02", "registered"], ["pkgtest-tools-stack", "registered"]]'
}
