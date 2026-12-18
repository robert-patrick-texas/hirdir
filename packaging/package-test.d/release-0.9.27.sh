# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # Read by packaging/package-test.sh, whose names these are.
#
# hirdir 0.9.27 names an item one way in every answer (P-383 (2)): by its name, else its host
# name, its serial number or its asset tag.
#
# packaging/package-test.sh reads this file when the upgrade it tests crosses 0.9.27:
# the previous release is older, and the new version is 0.9.27 or a later one. It calls
# the two functions below: see "what one upgrade alone has" there.
#
# Nothing that is stored differs by it. Where a record names an item, as a membership, a
# coverage or a minor item does, every release before 0.9.27 gives a blank name for an item
# that has neither a name nor a host name. And a reference file names an item it is on by
# its host name first. docs/install.md says so under "From 0.9.26 to 0.9.27". So each such
# name is left out of the comparison, by its place, and looked at by itself.
noted_0_9_27=""

# answers_0_9_27: the answers that may name an item, one on a line: the name that the
# comparison has for the list, and its path.
answers_0_9_27() {
    local hid
    printf '%s\n' "items $every_item" "device-groups $every_group" "stack /device-groups/$witness_stack" "addresses $every_address"
    for hid in "${witness_groups[@]}"; do
        printf '%s\n' "members /device-groups/$hid/members?include_past=true&limit=1000"
    done
    printf '%s\n' "${witness_lists[@]}"
}

# names_0_9_27 meant: the names in the last response that 0.9.27 says otherwise, each as
# meant[] has a field, with a space before it: a blank name of a record named within
# another, and what a reference file calls an item.
# names_0_9_27 wrong: the places in the last response where a record named within another
# has a blank name, or where an item is not called as it is to be, by the items in
# $work/items-0927.json.
names_0_9_27() {
    python3 -c '
import json, sys

def records(path):
    document = json.load(open(path, encoding="utf-8"))
    return document["items"] if "items" in document else [document]

question = sys.argv[1]
called = {}
if question == "wrong":
    for item in records(sys.argv[3]):
        by = ("name", "hostname", "serial_number", "asset_tag", "hid")
        called[item["hid"]] = next(item[name] for name in by if item[name])
found = set()

def look(node, path, within):
    if isinstance(node, list):
        for one in node:
            look(one, path, within)
    if not isinstance(node, dict):
        return
    hid = node.get("hid")
    if within and "name" in node:
        otherwise = hid in called and node["name"] != called[hid]
        if node["name"] is None or otherwise:
            found.add(f"{path}.name")
    if within and node.get("record_type") == "item" and "label" in node:
        if question == "meant" or node["label"] != called[node["record_hid"]]:
            found.add(f"{path}.label")
    for name, value in node.items():
        look(value, f"{path}.{name}", True)

for record in records(sys.argv[2]):
    look(record, record["hid"], False)
    # Of the files of an item, the one of them that the list was asked for.
    item = record.get("source_hid")
    if any(one["record_type"] == "item" and one["record_hid"] == item for one in record.get("attachments", [])):
        if question == "meant" or record["source_label"] != called[item]:
            found.add(record["hid"] + ".source_label")
print("".join(f" {one}" for one in sorted(found)))' "$1" "$work/body" "$work/items-0927.json"
}

# What the new version is meant to say otherwise, asked of the previous release once the
# inventory is made.
before_0_9_27() {
    local list path
    [ -n "$witness_stack" ] || return 0
    noted_0_9_27=yes
    while read -r list path; do
        api GET "$path"
        # shellcheck disable=SC2004  # An array by name, which particulars.sh declares.
        meant[$list]="${meant[$list]:-}$(names_0_9_27 meant)"
    done < <(answers_0_9_27)
    expect "pkg $previous_version gives a blank name where it names an item that has a serial number alone: of a minor item, a member, an address and a coverage" \
        "$(for list in items members addresses contract-coverage; do [ -n "${meant[$list]}" ] && echo "$list"; done | xargs)" \
        "items members addresses contract-coverage"
}

# Every such name with the new version serving. It changes nothing.
changed_0_9_27() {
    local when=$1 list path wrong=""
    [ -n "$noted_0_9_27" ] || return 0
    api GET "$every_item"
    cp "$work/body" "$work/items-0927.json"
    while read -r list path; do
        api GET "$path"
        wrong="$wrong$(names_0_9_27 wrong)"
    done < <(answers_0_9_27)
    expect "pkg $when no item is named with a blank name: in each answer that names one, and on each reference file, it is called by its name, else its host name, its serial number or its asset tag" \
        "$wrong" ""
}
