# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- install ----------------------------------------------------------------------------

install_fresh() {
    section "install"
    if apt_get install /srv/debs/hirdir-new.deb; then
        pass "S01 the package installs with apt"
    else
        fail "S01 the package installs with apt"
        tail -n 30 "$work/apt.log"
    fi
    cp "$work/apt.log" "$work/install.log"
    check "S01 the install says how to create the first Admin" \
        grep -q 'sudo hirdir admin create-user --role admin NAME' "$work/install.log"
    check "S01 the install says how to add the site" grep -q 'sudo hirdir-setup' "$work/install.log"
    check "pkg a first install takes no backup, because there is nothing to back up" \
        bash -c "! grep -q 'the database as it was' '$work/install.log'"
    expect "pkg the install wrote the settings file, /etc/hirdir/config.toml, as the package ships it: every setting commented out" \
        "$(inside bash -c 'cmp /etc/hirdir/config.toml /usr/share/hirdir/config.toml && stat -c "%a %U:%G" /etc/hirdir/config.toml && grep -c "^[^#[]" /etc/hirdir/config.toml' 2>&1)" \
        "644 root:root
0"
    # From 0.7.0 the file that the package ships is the one the application writes
    # (D-187), and with --current the application sets in it what the file sets.
    if inside hirdir admin config --help >/dev/null 2>&1; then
        expect "pkg hirdir admin config writes the very file that the package ships, every key at its default and commented out, and with --current it sets in it what the file in force sets, which is nothing" \
            "$(inside bash -c 'hirdir admin config | cmp - /usr/share/hirdir/config.toml && hirdir admin config --current | cmp - /etc/hirdir/config.toml && echo same' 2>&1)" same
    fi
    expect "pkg the install wrote the nginx snippet, /etc/nginx/snippets/hirdir.conf, as the package ships it" \
        "$(inside bash -c 'cmp /etc/nginx/snippets/hirdir.conf /usr/share/hirdir/nginx/snippet.conf && stat -c "%a %U:%G" /etc/nginx/snippets/hirdir.conf' 2>&1)" \
        "644 root:root"
    check "pkg and says nothing of it, nor of nginx, which no site of it is in yet" \
        bash -c "! grep -Eq 'snippets/hirdir.conf|nginx was reloaded' '$work/install.log'"
}

installed() {
    section "installed"
    local main_pid
    expect "S01 the installed version is $version" "$(installed_version)" "$version"
    expect "S01 the hirdir command runs and says its version" "$(inside hirdir version 2>&1)" "$version"
    expect "S01 hirdir.service is enabled" "$(inside systemctl is-enabled hirdir.service 2>&1)" enabled
    expect "S01 hirdir.service is running" "$(inside systemctl is-active hirdir.service 2>&1)" active
    main_pid=$(inside systemctl show --property MainPID --value hirdir.service)
    expect "S01 the service runs as user hirdir" "$(inside ps -o user= -p "$main_pid" 2>&1)" hirdir
    if has_worker; then
        local worker_pid
        # Once the server listens and the second process is under way: the package has
        # only just started them.
        wait_local_ready || true
        worker_pid=$(unit_pid hirdir-worker.service)
        expect "pkg hirdir-worker.service, the second unit of the service, is enabled and running, wanted by hirdir.service and part of it" \
            "$(inside systemctl is-enabled hirdir-worker.service 2>&1) $(inside systemctl is-active hirdir-worker.service 2>&1) $(inside systemctl show --property WantedBy --value hirdir-worker.service 2>&1) $(inside systemctl show --property PartOf --value hirdir-worker.service 2>&1)" \
            "enabled active hirdir.service hirdir.service"
        expect "pkg it runs hirdir admin work as user hirdir, a process of its own" \
            "$(inside ps -o user= -p "$worker_pid" 2>&1) $(inside bash -c "tr '\\0' ' ' </proc/$worker_pid/cmdline | grep -c 'hirdir admin work'" 2>&1) $([ "$worker_pid" != "$main_pid" ] && echo apart)" \
            "hirdir 1 apart"
        expect "pkg the server listens on one socket and the process of the background work on none" \
            "$(listening_sockets "$main_pid") $(listening_sockets "$worker_pid")" "1 0"
    fi
    expect "S01 /var/lib/hirdir belongs to hirdir, mode 0750" \
        "$(inside stat -c '%a %U:%G' /var/lib/hirdir 2>&1)" "750 hirdir:hirdir"
    # Made by the package, so that its mode does not depend on who takes the first backup.
    expect "pkg so does /var/lib/hirdir/backups, which the package makes" \
        "$(inside stat -c '%a %U:%G' /var/lib/hirdir/backups 2>&1)" "750 hirdir:hirdir"
    # From 0.9.0 the content of reference files is kept there, beside the database.
    if dpkg --compare-versions "$version" ge 0.9.0; then
        expect "pkg and so does /var/lib/hirdir/files, the store of reference files, which the package makes" \
            "$(inside stat -c '%a %U:%G' /var/lib/hirdir/files 2>&1)" "750 hirdir:hirdir"
    fi
    check "S01 the install compiled the byte-code, so nothing writes under /opt later" \
        inside bash -c 'test -d /opt/hirdir/venv/lib/python3.*/site-packages/hirdir/__pycache__'
    check "pkg the regex package's compiled module is installed and loads in the package's Python" \
        inside /opt/hirdir/venv/bin/python -c 'import regex._regex'
    expect "pkg nothing of the development tools is installed" \
        "$(inside bash -c 'ls /opt/hirdir/venv/lib/python3.*/site-packages /opt/hirdir/venv/bin | grep -Ei "^(pytest|_pytest|ruff|ty)([-.]|$)"' 2>&1)" ""
    # The command line calls the API with httpx2 from 0.3.0. httpx, which it took the
    # place of, is no longer shipped.
    check "pkg httpx2, which the command line calls the API with, is installed and loads" \
        inside /opt/hirdir/venv/bin/python -c 'import httpx2'
    expect "pkg httpx and httpcore, which httpx2 took the place of, are not installed" \
        "$(inside bash -c 'ls /opt/hirdir/venv/lib/python3.*/site-packages | grep -Ei "^(httpx|httpcore)([-.]|$)"' 2>&1)" ""
    # /etc/nginx/snippets/hirdir.conf is not among them: postinst writes it. After an
    # upgrade from a version that had it as a conffile, dpkg lists it as obsolete.
    expect "pkg dpkg knows one conffile of hirdir, the nginx upstream: the settings file and the nginx snippet are written by the package" \
        "$(inside dpkg-query -W -f "\${Conffiles}\n" hirdir 2>&1 | grep -v ' obsolete$' | awk 'NF {print $1}' | sort | xargs)" \
        "/etc/nginx/conf.d/hirdir.conf"
}
