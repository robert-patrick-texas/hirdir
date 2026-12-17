# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- purge ----------------------------------------------------------------------------

purge() {
    section "apt-get purge hirdir"
    local path
    # A site that turned the nightly upgrade on: the purge must leave no link to it.
    inside systemctl enable --now hirdir-upgrade.timer >/dev/null 2>&1 || true
    expect "pkg the nightly upgrade is turned on before the purge, as a site may have it" \
        "$(inside systemctl is-enabled hirdir-upgrade.timer 2>&1)" enabled
    if apt_get purge hirdir; then
        pass "S01 the package purges"
    else
        fail "S01 the package purges"
        tail -n 20 "$work/apt.log"
    fi
    for path in /opt/hirdir /var/lib/hirdir /var/cache/hirdir /etc/hirdir /usr/bin/hirdir /etc/nginx/snippets/hirdir.conf \
        /etc/nginx/conf.d/hirdir.conf /usr/share/hirdir /usr/share/doc/hirdir; do
        check "S01 the purge leaves no $path" inside test ! -e "$path"
    done
    expect "pkg the purge leaves no unit of hirdir in /usr/lib/systemd/system, and nothing of the unit of the background work: no process, no unit, nothing that enabled it" \
        "$(inside ls /usr/lib/systemd/system 2>&1 | grep -c '^hirdir') $(worker_left)" "0 nothing"
    check "S01 the purge leaves no hirdir user" inside bash -c '! getent passwd hirdir'
    check "S01 the purge leaves no hirdir group" inside bash -c '! getent group hirdir'
    check "S01 the purge leaves no unit enabled" \
        inside bash -c '! find /etc/systemd/system -name "hirdir*" | grep -q .'
    check "S01 after the purge nginx still accepts its configuration" inside nginx -t
    check "pkg the purge took the include out of the site hirdir-setup had edited" \
        inside bash -c "! grep -q hirdir '$site'"
    request GET /status
    expect "pkg and that site still answers" "$status" 204
    expect "S01 after the purge nginx is still running" "$(inside systemctl is-active nginx.service 2>&1)" active
}
