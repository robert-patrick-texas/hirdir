# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the same version, installed again -----------------------------------------------------

reinstall() {
    section "the same version installed again (apt-get install --reinstall)"
    if apt_get install --reinstall /srv/debs/hirdir-new.deb; then
        pass "pkg apt-get install --reinstall succeeds"
    else
        fail "pkg apt-get install --reinstall succeeds"
        tail -n 30 "$work/apt.log"
    fi
    check "pkg it keeps a backup of the database first, and says where" \
        grep -q '^hirdir: the database as it was before this upgrade is kept at /var/lib/hirdir/backups/' "$work/apt.log"
    check "pkg it prints no first-install hints" bash -c "! grep -q 'hirdir admin create-user' '$work/apt.log'"
    expect "pkg dpkg holds hirdir $version as installed" \
        "$(inside dpkg-query -W -f "\${Version} \${Status}" hirdir 2>&1)" "$version install ok installed"
    if wait_ready; then
        pass "pkg the service came back"
    else
        fail "pkg the service came back (got $status)"
    fi
    api GET /choices
    expect "pkg the default choices are the same records as before: none added, none changed" \
        "$status $(unchanged choices)" "200 same"
    api GET /lifecycle-rules
    expect "pkg the lifecycle rules are the same records as before: none added, none changed" \
        "$status $(unchanged rules)" "200 same"
    api GET /items
    expect "pkg the items are still there" "$status $(json_field total)" "200 $items_total"
    expect "pkg the schema is still at revision $head" "$(revision_now)" "$head"

    # hirdir-setup --upgrade is how an operator installs a newer package: it checks the
    # file and hands over to apt with no question left to answer. Given the package
    # that is installed, it installs it again.
    local code=0 when
    inside hirdir-setup --upgrade /srv/debs/hirdir-new.deb --yes >"$work/setup-upgrade.log" 2>&1 </dev/null || code=$?
    expect "pkg hirdir-setup --upgrade PACKAGE.deb, with nobody to answer, installs the package through apt" \
        "$code $(grep -c "^hirdir $version -> $version\$" "$work/setup-upgrade.log") $(grep -c '^hirdir: the database as it was before this upgrade is kept at' "$work/setup-upgrade.log")" \
        "0 1 1"
    if wait_ready; then
        pass "pkg and the service came back"
    else
        fail "pkg and the service came back (got $status)"
    fi
    expect "pkg and the hirdir-setup of the package that was installed finishes it: it reports the version and that the service runs" \
        "$(grep -c "^hirdir $version is installed, and is running\.\$" "$work/setup-upgrade.log") $(grep -c '^hirdir.service: active$' "$work/setup-upgrade.log")" "1 1"
    # The nightly upgrade is shipped switched off, and runs late at night when on.
    expect "pkg hirdir-upgrade.timer is installed and is not enabled: a site turns it on" \
        "$(inside systemctl is-enabled hirdir-upgrade.timer 2>&1) $(inside systemctl is-active hirdir-upgrade.timer 2>&1)" \
        "disabled inactive"
    inside systemctl enable --now hirdir-upgrade.timer >/dev/null 2>&1 || true
    when=$(inside --fed bash -s 2>&1 <<'SH'
next=$(systemctl show hirdir-upgrade.timer --property=NextElapseUSecRealtime --value)
hour=$(date --date="$next" +%-H)
if [ "$hour" -ge 21 ] || [ "$hour" -lt 3 ]; then echo late at night; else echo "at $next"; fi
SH
)
    expect "pkg turned on, it waits for a time between 21:00 and 03:00 in the host's local time" "$when" "late at night"
    expect "pkg and what it will run is hirdir-setup --upgrade --yes" \
        "$(inside systemctl show hirdir-upgrade.service --property=ExecStart --value 2>&1 | grep -c 'argv\[\]=/usr/sbin/hirdir-setup --upgrade --yes ')" 1
    inside systemctl disable --now hirdir-upgrade.timer >/dev/null 2>&1 || true
    expect "pkg turned off again, it is off" "$(inside systemctl is-enabled hirdir-upgrade.timer 2>&1)" disabled

    # Asking GitHub is not done here: a test must not hang on the network. What is shown
    # is that a proxy named with --proxy is the way the request goes, and that a proxy
    # which does not answer is said plainly, with nothing changed.
    code=0
    inside hirdir-setup --check --proxy http://127.0.0.1:9/ >"$work/setup-check.log" 2>&1 </dev/null || code=$?
    expect "pkg hirdir-setup --check --proxy goes through the proxy named, and says so when the proxy does not answer" \
        "$code $(grep -c 'GitHub could not be reached through the proxy http://127.0.0.1:9' "$work/setup-check.log") $(grep -c Traceback "$work/setup-check.log")" \
        "1 1 0"
    if inside test -e /srv/debs/hirdir-previous.deb; then
        code=0
        inside hirdir-setup --upgrade /srv/debs/hirdir-previous.deb --yes >"$work/setup-upgrade.log" 2>&1 </dev/null || code=$?
        expect "pkg given an older package it refuses, and installs nothing" \
            "$code $(grep -c 'older than' "$work/setup-upgrade.log") $(installed_version)" "1 1 $version"
    fi
}
