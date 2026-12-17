# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the lists of countries and states -------------------------------------------------------

# countries_and_states: from 0.9.18, the lists that the address of a place takes its
# country and its state from, as the migrations loaded them from the data file that the
# package carries beside migration 0019 (P-318, P-321), read through nginx under the
# prefix: every country of the Americas, the United States first and the rest by name,
# and their states, each country's by name, the names that are not ASCII among them as
# the data file writes them; and no address that no list holds, which a new
# installation has none of, nor an upgrade once the files of its migrations have had
# what was carried over chosen. It changes nothing.
countries_and_states() {
    local data=src/hirdir/db/migrations/versions/0019_iso3166_americas.json made wanted
    package_at 0019 || return 0
    expect "pkg the package carries the data file that migration 0019 reads, beside it, as the repository has it" \
        "$(inside bash -c 'sha256sum /opt/hirdir/venv/lib/python3.*/site-packages/hirdir/db/migrations/versions/0019_iso3166_americas.json' 2>&1 | cut -d' ' -f1)" \
        "$(sha256sum "$data" | cut -d' ' -f1)"
    api GET /countries
    made="$status $(json '(lambda c: [len(c), c[0]["code"], c[0]["name"], [x["name"].casefold() for x in c[1:]] == sorted(x["name"].casefold() for x in c[1:])])(d["items"] if isinstance(d, dict) else d)')"
    expect "S64 GET $prefix/api/v1/countries lists the 55 countries of the Americas, the United States first and the rest by name" \
        "$made" "200 [55, \"US\", \"United States\", true]"
    expect "pkg and they are those of the data file that the package carries beside migration 0019, each its code and its name" \
        "$(json 'sorted([c["code"], c["name"]] for c in (d["items"] if isinstance(d, dict) else d))')" \
        "$(python3 -c 'import json, sys; print(json.dumps(sorted(json.load(open(sys.argv[1], encoding="utf-8"))["countries"])))' "$data")"
    api GET /states
    made="$status $(json 'len(d["items"] if isinstance(d, dict) else d)')"
    api GET '/states?country=US'
    made="$made $status $(json '(lambda s: [len(s), sorted({"DC", "PR", "GU", "VI", "AS", "MP"} - {x["code"] for x in s}), [x["name"].casefold() for x in s] == sorted(x["name"].casefold() for x in s)])(d["items"] if isinstance(d, dict) else d)')"
    authorized GET "$prefix/api/v1/states" --get --data-urlencode 'country=mexico'
    made="$made $status $(json '[[x["country"], x["code"], x["name"]] for x in (d["items"] if isinstance(d, dict) else d) if x["code"] == "NLE"]')"
    wanted=$(python3 -c 'import json, sys; print(json.dumps([s for s in json.load(open(sys.argv[1], encoding="utf-8"))["states"] if s[:2] == ["MX", "NLE"]]))' "$data")
    expect "S64 GET $prefix/api/v1/states lists their 633 states, and ?country=US the 56 of the United States by name, DC, PR, GU, VI, AS and MP among them; ?country= takes the name of a country too, and a name that is not ASCII comes through nginx as the data file writes it" \
        "$made" "200 633 200 [56, [], true] 200 $wanted"
    api GET /places/unlisted-addresses
    expect "S64 GET $prefix/api/v1/places/unlisted-addresses lists no country and no state that no list holds" \
        "$status $(json_field total)" "200 0"
}
