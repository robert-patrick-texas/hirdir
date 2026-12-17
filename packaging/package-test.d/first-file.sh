# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- a first file ---------------------------------------------------------------------------

# The file a site is likely to have before anything else: host names and addresses, under
# the column names of its own spreadsheet. It loads as it is, and a second time changes
# nothing. The addresses are from the ranges reserved for documentation.
first_file() {
    section "a first file of host names and addresses, through nginx under $prefix/"
    local hid
    printf '%s\n' 'hostname,IP_address' \
        'pkgtest-first-01,198.51.100.101' \
        'pkgtest-first-02,2001:0DB8:0000:0051:0000:0000:0000:0102' \
        'pkgtest-first-03,' >"$work/first.csv"
    send "/imports/preview?entity=items&file_name=first.csv" "$work/first.csv"
    expect "pkg POST $prefix/api/v1/imports/preview takes a file whose columns are hostname and IP_address, as it is: each of its 3 rows is to be created" \
        "$status $(job_counts)" '201 ["previewed", 3, 3, 0, 0, 0]'
    hid=$(json 'd["job"]["hid"]')
    apply_job "/imports/$hid/apply"
    expect "pkg applied, it creates the 3 items" "$status $(job_counts)" '202 ["applied", 3, 3, 0, 0, 0]'
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=hostname:glob:pkgtest-first-*' --data-urlencode 'sort=hostname'
    expect "pkg each has its host name, and its address as the primary management address of its family, IPv4 or IPv6, in the short form; the one with no address has none" \
        "$status $(json '[[i["hostname"], [[a["address"], a["family"], a["role"], a["is_primary"], a["network"]] for a in i["addresses"]]] for i in d["items"]]')" \
        '200 [["pkgtest-first-01", [["198.51.100.101", 4, "management", true, null]]], ["pkgtest-first-02", [["2001:db8:0:51::102", 6, "management", true, null]]], ["pkgtest-first-03", []]]'
    send "/imports/preview?entity=items&file_name=first.csv" "$work/first.csv"
    expect "pkg the same file a second time: each row finds its item by its host name, unchanged" \
        "$status $(job_counts)" '201 ["previewed", 3, 0, 0, 3, 0]'
    printf '%s\n' 'hostname,ipv4,ipv6,observed_status' \
        'pkgtest-first-02,198.51.100.102,,online' \
        'pkgtest-first-03,198.51.100.103,2001:db8:0:51::103,present' >"$work/second.csv"
    send "/imports/preview?entity=items&file_name=second.csv" "$work/second.csv"
    hid=$(json 'd["job"]["hid"]')
    apply_job "/imports/$hid/apply"
    expect "pkg a file with ipv4 and ipv6 columns and what was observed of each: both rows update their items" \
        "$status $(job_counts)" '202 ["applied", 2, 0, 2, 0, 0]'
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=hostname:glob:pkgtest-first-*' --data-urlencode 'sort=hostname'
    send "/imports/preview?entity=items&file_name=second.csv" "$work/second.csv"
    expect "pkg that file a second time, which states again what was observed and gives no moment, changes nothing: both rows are unchanged" \
        "$status $(job_counts)" '201 ["previewed", 2, 0, 0, 2, 0]'
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=hostname:glob:pkgtest-first-*' --data-urlencode 'sort=hostname'
    expect "pkg an item has a primary management address of each family now, and what was observed of it, with a health of good" \
        "$status $(json '[[i["hostname"], sorted([a["family"], a["address"], a["is_primary"]] for a in i["addresses"]), i["observed_status"], i["health"]["value"]] for i in d["items"][1:]]')" \
        '200 [["pkgtest-first-02", [[4, "198.51.100.102", true], [6, "2001:db8:0:51::102", true]], "online", "good"], ["pkgtest-first-03", [[4, "198.51.100.103", true], [6, "2001:db8:0:51::103", true]], "present", "good"]]'

    # A file that knows its devices by host name alone, with what another tool says of
    # each, finds the items that have those host names, serial numbers and all.
    printf '%s\n' 'hostname,observed_status' 'pkgtest-stack-01,online' 'pkgtest-stack-04,unreachable' >"$work/seen.csv"
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=hostname:in:pkgtest-stack-01,pkgtest-stack-04' --data-urlencode 'sort=hostname'
    expect "pkg two switches made above have a host name and a serial number each, and nothing is observed of them" \
        "$status $(json '[[i["hostname"], i["serial_number"], i["observed_status"]] for i in d["items"]]')" \
        '200 [["pkgtest-stack-01", "PKG0000S001", null], ["pkgtest-stack-04", "PKG0000S004", null]]'
    send "/imports/preview?entity=items&file_name=seen.csv" "$work/seen.csv"
    expect "pkg a file of hostname and observed_status finds each by its host name, though it has a serial number that the file does not give: 2 rows to update, none to create" \
        "$status $(job_counts)" '201 ["previewed", 2, 0, 2, 0, 0]'
    hid=$(json 'd["job"]["hid"]')
    apply_job "/imports/$hid/apply"
    expect "pkg applied, it updates the 2" "$status $(job_counts)" '202 ["applied", 2, 0, 2, 0, 0]'
    authorized GET "$prefix/api/v1/items" --get --data-urlencode 'filter=hostname:in:pkgtest-stack-01,pkgtest-stack-04' --data-urlencode 'sort=hostname'
    expect "pkg there is still one item of each host name, the one with the serial number, and it has what was observed and the health that follows: no second item was made" \
        "$status $(json '[[i["hostname"], i["serial_number"], i["observed_status"], i["health"]["value"]] for i in d["items"]]')" \
        '200 [["pkgtest-stack-01", "PKG0000S001", "online", "good"], ["pkgtest-stack-04", "PKG0000S004", "unreachable", "failed"]]'
}
