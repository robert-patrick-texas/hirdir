# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the two units of the service ---------------------------------------------------------
#
# From 0.9.10 the service is two units (P-267): hirdir.service, the server, and
# hirdir-worker.service, the process of the background work, which is started, stopped
# and restarted with it. Nothing here names a release: what is asked of the second unit
# is asked of a package that has it, and of an installation that has it.

# ships_worker DEB: whether a package has the unit of the background work. The list of
# its files is read to its end, and once for each package: a reader that stops at the
# first match ends dpkg-deb with a broken pipe, which this script takes for a failure.
declare -A worker_shipped=()
ships_worker() {
    if [ -z "${worker_shipped[$1]:-}" ]; then
        worker_shipped[$1]=$(dpkg-deb -c "$1" | grep -c '/usr/lib/systemd/system/hirdir-worker\.service$' || true)
    fi
    [ "${worker_shipped[$1]}" -gt 0 ]
}

# Whether the installation in the container has it.
has_worker() { inside test -e /usr/lib/systemd/system/hirdir-worker.service; }

# Whether the process of the background work has said, since its unit was last started,
# that it is under way. What it does as it starts is done by then: the record of a week
# that has none, which the releases before made before their server answered, and the
# marking of a job found applying. So what is asked of the installation next finds
# both done, as it did when one process did both. From 0.9.11 the long reports are
# worked out by then as well, which the server did before it listened (P-275): but an
# answer worked out across a change is thrown away, and the reports that a change left
# stale are worked out only once the change is as old as the setting says, so whoever
# needs them worked out asks, with wait_ahead, and does not take it from this.
worker_under_way() {
    inside --fed bash -s >/dev/null 2>&1 <<'SH'
id=$(systemctl show --property InvocationID --value hirdir-worker.service) &&
    [ -n "$id" ] &&
    journalctl --quiet --no-pager --output cat _SYSTEMD_INVOCATION_ID="$id" | grep -q 'is under way$'
SH
}

# wait_worker: where the installation has the second process, wait until it is under
# way, 30 seconds at the most. An installation that has none has nothing to wait for.
wait_worker() {
    has_worker || return 0
    for _ in $(seq 30); do
        if worker_under_way; then return 0; fi
        sleep 1
    done
    return 1
}

# units_are: what systemd says of the two units, the server first: is-active of each.
units_are() {
    echo "$(inside systemctl is-active hirdir.service 2>&1) $(inside systemctl is-active hirdir-worker.service 2>&1)"
}

# unit_pid UNIT: the process a unit runs.
unit_pid() { inside systemctl show --property MainPID --value "$1" 2>&1; }

# listening_sockets PID: how many TCP sockets a process listens on, read from /proc in
# the container: the sockets it holds that the kernel lists as listening.
listening_sockets() {
    inside /opt/hirdir/python/bin/python3 -I -c '
import os, sys

held = set()
for name in os.listdir(f"/proc/{sys.argv[1]}/fd"):
    try:
        target = os.readlink(f"/proc/{sys.argv[1]}/fd/{name}")
    except OSError:
        continue
    if target.startswith("socket:["):
        held.add(target[len("socket:["):-1])
listening = 0
for table in ("/proc/net/tcp", "/proc/net/tcp6"):
    with open(table, encoding="ascii") as lines:
        next(lines)
        for line in lines:
            fields = line.split()
            listening += fields[3] == "0A" and fields[9] in held
print(listening)' "$1" 2>&1
}

# Nothing of the unit of the background work is left: no process, no unit file, nothing
# that enabled it, nothing that deb-systemd-helper remembers of it, which would have a
# later upgrade take it for a unit that the site disabled, and systemd knows no such
# unit that runs. Prints "nothing", or what is left. For a purge, and for going back to
# a release that has no such unit.
worker_left() {
    inside --fed bash -s 2>&1 <<'SH'
left=""
pgrep -f "[h]irdir admin work" >/dev/null && left="$left a process"
[ -e /usr/lib/systemd/system/hirdir-worker.service ] && left="$left the unit file"
[ -n "$(find /etc/systemd/system -name "hirdir-worker*" 2>/dev/null)" ] && left="$left a link under /etc/systemd/system"
[ -e /etc/systemd/system/hirdir.service.wants ] && left="$left hirdir.service.wants"
[ -n "$(find /var/lib/systemd/deb-systemd-helper-enabled /var/lib/systemd/deb-systemd-helper-masked -name "hirdir-worker*" 2>/dev/null)" ] && left="$left what the helper of the package remembers of it"
[ "$(systemctl is-active hirdir-worker.service 2>/dev/null)" = active ] && left="$left an active unit"
echo "${left:-nothing}"
SH
}
