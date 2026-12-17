# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- on the host: files, restart, backup ---------------------------------------------

state() {
    section "state, restart and backup"
    local name file_mode backup count
    check "S01 hirdir admin check exits 0" inside hirdir admin check
    expect "S01 every file in /var/lib/hirdir is owned by hirdir" \
        "$(inside find /var/lib/hirdir ! -user hirdir 2>&1)" ""
    for name in hirdir.db secret.key; do
        file_mode=$(inside stat -c '%a' "/var/lib/hirdir/$name" 2>&1)
        case $file_mode in
            [0-7][0-7]0) pass "S01 /var/lib/hirdir/$name is not readable by other users (mode $file_mode)" ;;
            *) fail "S01 /var/lib/hirdir/$name is not readable by other users (mode $file_mode)" ;;
        esac
    done
    expect "S01 nothing under /var/lib/hirdir is readable by other users" \
        "$(inside find /var/lib/hirdir -perm /o=rwx 2>&1)" ""
    # From 0.7.0 one server runs on one state directory, which it holds a lock on (D-185),
    # so that a second could not take for stopped an import that the first is applying.
    if inside test -e /var/lib/hirdir/server.lock; then
        code=0
        inside timeout 30 runuser -u hirdir -- /opt/hirdir/venv/bin/hirdir admin serve >"$work/second.log" 2>&1 || code=$?
        expect "pkg the service holds its lock on the state directory, /var/lib/hirdir/server.lock, which the hirdir user made; a second server started on it is refused, and says so, and the one that runs goes on" \
            "$(inside stat -c '%U %a' /var/lib/hirdir/server.lock 2>&1) $code $(grep -c 'another hirdir server is running on /var/lib/hirdir: stop it first' "$work/second.log") $(inside systemctl is-active hirdir.service 2>&1)" \
            "hirdir 640 1 1 active"
    fi
    if has_worker; then
        local worker_pid
        worker_pid=$(unit_pid hirdir-worker.service)
        code=0
        inside timeout 30 runuser -u hirdir -- /opt/hirdir/venv/bin/hirdir admin work >"$work/second-worker.log" 2>&1 || code=$?
        expect "pkg the process of the background work holds its own lock, /var/lib/hirdir/worker.lock, an empty file that the hirdir user made; a second one started on the state directory is refused, and says so, and the one that runs goes on" \
            "$(inside stat -c '%U %a %s' /var/lib/hirdir/worker.lock 2>&1) $code $(grep -c 'another process of the background work is running on /var/lib/hirdir: stop it first' "$work/second-worker.log") $(inside systemctl is-active hirdir-worker.service 2>&1) $([ "$(unit_pid hirdir-worker.service)" = "$worker_pid" ] && echo same)" \
            "hirdir 640 0 1 1 active same"
    fi
    # Root has run hirdir admin by now. Apart from the byte-code that postinst compiled and
    # prerm removes, every file under /opt/hirdir must be one dpkg installed.
    expect "S01 nothing is under /opt/hirdir that the package did not install" \
        "$(inside bash -c 'comm -23 <(find /opt/hirdir ! -type d ! -path "*/__pycache__/*" | sort) <(dpkg -L hirdir | sort) | head -n 3' 2>&1)" ""

    local pids_before=""
    if has_worker; then pids_before="$(unit_pid hirdir.service) $(unit_pid hirdir-worker.service)"; fi
    check "S02 systemctl restart hirdir succeeds" inside systemctl restart hirdir.service
    if wait_ready; then
        pass "S02 after the restart the health probe answers again"
    else
        fail "S02 after the restart the health probe answers again (got $status)"
    fi
    if has_worker; then
        local server_now worker_now
        server_now=$(unit_pid hirdir.service)
        worker_now=$(unit_pid hirdir-worker.service)
        expect "pkg systemctl restart hirdir restarted both units of the service: each runs, as a process it was not before" \
            "$(units_are) $([ "$server_now" != "${pids_before% *}" ] && echo new) $([ "$worker_now" != "${pids_before#* }" ] && echo new)" \
            "active active new new"
    fi
    token=$first_token
    authorized GET /hirdir/api/v1/auth/me
    expect "S02 after the restart the earlier token is still good" "$status" 200
    sign_in "$admin" "$admin_code"
    expect "S02 after the restart the account still signs in" "$status" 200

    backup=$(inside hirdir admin backup 2>"$work/backup.log" || true)
    check "pkg hirdir admin backup prints the file it wrote" contains "$backup" /var/lib/hirdir/backups/hirdir-
    expect "pkg the backup belongs to hirdir and is its alone" \
        "$(inside stat -c '%a %U' "${backup:-/nonexistent}" 2>&1)" "600 hirdir"
    expect "pkg hirdir-backup.timer is enabled" "$(inside systemctl is-enabled hirdir-backup.timer 2>&1)" enabled
    expect "pkg hirdir-backup.timer is waiting" "$(inside systemctl is-active hirdir-backup.timer 2>&1)" active
    sleep 1 # A backup is named by the second it was made in.
    count=$(inside ls /var/lib/hirdir/backups | wc -l || true)
    check "pkg hirdir-backup.service runs" inside systemctl start hirdir-backup.service
    expect "pkg and writes one more backup" "$(inside ls /var/lib/hirdir/backups | wc -l)" "$((count + 1))"
}
