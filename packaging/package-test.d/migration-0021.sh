# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # Read by packaging/package-test.sh, whose names these are.
#
# Migration 0021, which comes with hirdir 0.9.20: the ID a carrier gives a circuit is
# carrier_circuit_id wherever it is held (P-340).
#
# packaging/package-test.sh reads this file when the upgrade it tests runs the
# migration, and calls the functions below: see "what one upgrade alone has" there. The
# previous release is then at revision 0020: the ID its primary carrier gives a circuit
# is carrier_circuit_number, and the one another of its carriers gives it is
# circuit_number, in its API, its files and its filters. P-306: the upgrade to 0.9.20 is
# tested from 0.9.19 alone, so this file talks to that release in its own API, and asks
# of nothing older.
#
# The migration renames the two columns carrier_circuit_id, and the key of each,
# carrier_number_key and circuit_number_key, carrier_circuit_id_key, each in its place
# and holding what it held. The index of each key is made again under the key's new name,
# and the uniqueness of an ID with its carrier holds the renamed key. No ID changes, nor
# any other field of a circuit, and no audit event is written. An import of circuits or of
# their carriers that waits at the upgrade has the column of its rows renamed, so that it
# is applied as it was previewed. Going back is by the backup the upgrade took.
# docs/install.md says all of it under "From 0.9.19 to 0.9.20", and what is said there is
# what is looked for here.
writes_no_event=yes
also renamed_columns circuits 'carrier_circuit_number carrier_circuit_id
carrier_number_key carrier_circuit_id_key'
also gone_keys circuits 'index - on carrier_hid,carrier_number_key unique=1 origin=u partial=0
index ix_circuits_carrier_number_key on carrier_number_key unique=0 origin=c partial=0'
also new_keys circuits 'index - on carrier_hid,carrier_circuit_id_key unique=1 origin=u partial=0
index ix_circuits_carrier_circuit_id_key on carrier_circuit_id_key unique=0 origin=c partial=0'
also renamed_columns circuit_carriers 'circuit_number carrier_circuit_id
circuit_number_key carrier_circuit_id_key'
also gone_keys circuit_carriers 'index - on vendor_hid,circuit_number_key unique=1 origin=u partial=0
index ix_circuit_carriers_circuit_number_key on circuit_number_key unique=0 origin=c partial=0'
also new_keys circuit_carriers 'index - on vendor_hid,carrier_circuit_id_key unique=1 origin=u partial=0
index ix_circuit_carriers_carrier_circuit_id_key on carrier_circuit_id_key unique=0 origin=c partial=0'

# Set by before_0021 where the previous release holds what this file looks at.
noted_0021=""

# What the migration is meant to change: the circuits from before are those that
# witness_circuits made, and the ID each of their carriers gives them is named anew, so
# the comparison passes over the old names.
before_0021() {
    local wanted
    previous_at 0020 || return 0
    [ -n "$witness_circuited" ] || return 0
    noted_0021=yes
    api GET '/circuits?include_drafts=true&include_archived=true&limit=1000'
    wanted=$(json '"".join(" " + c["hid"] + "." + k for c in d["items"] for k in ("carrier_circuit_number", "carriers.circuit_number"))')
    meant[circuits]="${meant[circuits]:-}$wanted"
    meant[circuit-link]="${meant[circuit-link]:-}$wanted"
    meant[circuit-internet]="${meant[circuit-internet]:-}$wanted"
    meant[circuit-dark]="${meant[circuit-dark]:-}$wanted"
}

# What the migration made, looked at by itself with the new version serving. It changes
# nothing.
changed_0021() {
    local when=$1 made link
    [ -n "$noted_0021" ] || return 0
    api GET '/circuits?include_drafts=true&include_archived=true&limit=1000'
    made="$status $(json '[[c["name"], c.get("carrier_circuit_id"), "carrier_circuit_number" in c] for c in sorted(d["items"], key=lambda c: c["name"])]')"
    link=$(json '[c["hid"] for c in d["items"] if c["name"] == "Upgrade Witness Link"][0]')
    api GET "/circuits/$link"
    made="$made $status $(json '[[c["vendor"], c.get("carrier_circuit_id"), "circuit_number" in c] for c in d["carriers"]]')"
    expect "pkg $when each circuit answers the ID its primary carrier gave it as carrier_circuit_id, the dark fiber with none; the second carrier of the link answers its own by the same name, and nothing is answered by an old one" \
        "$made" \
        '200 [["Upgrade Witness Dark Fiber", null, false], ["Upgrade Witness Internet", "UWT/0002/000/UWTL", false], ["Upgrade Witness Link", "UWT/0001/000/UWTL", false]] 200 [["Upgrade Witness Exchange", "UWX-0001", false]]'
}
