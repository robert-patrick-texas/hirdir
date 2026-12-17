# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the container --------------------------------------------------------------------

start_container() {
    section "container"
    check "S01 the package ships no byte-code from the build" \
        bash -c "! dpkg-deb -c '$deb' | grep -Eq '__pycache__|\\.pyc\$'"
    # A status file or notes kept beside the tree, which git ignores, must never be
    # published as a page (P-342). Each page is asked about by its source: X.html is of
    # X.md, and a directory's index.html of its README.md.
    expect "pkg the package has no HTML page of a file that git ignores" \
        "$(dpkg-deb -c "$deb" | sed -n 's:.* \./usr/share/doc/hirdir/html/\(.*\)\.html$:\1:p' |
            sed -E 's:(^|/)index$:\1README:; s:$:.md:' | git check-ignore --stdin 2>&1)" ""

    docker build --quiet --tag "$image" - <packaging/container/Dockerfile.systemd >/dev/null
    # systemd as init needs a privileged container with a cgroup tree of its own. HTTPS is
    # published on the loopback address of the host only, on a port docker chooses.
    local start state
    start=(docker run --detach --name "$container" --privileged --cgroupns=private
        --tmpfs /run --tmpfs /run/lock --publish 127.0.0.1::443 "$image")
    if ! "${start[@]}" >/dev/null 2>"$work/docker-run.log"; then
        echo "package-test: docker refused to start the systemd container. The command was:" >&2
        printf '   ' >&2
        printf ' %q' "${start[@]}" >&2
        printf '\n' >&2
        cat "$work/docker-run.log" >&2
        echo "package-test: systemd-nspawn is the other runner named in docs/architecture.md;" >&2
        echo "package-test: this script does not drive it. Nothing was tested." >&2
        exit 2
    fi
    state=starting
    for _ in $(seq 60); do
        state=$(inside systemctl is-system-running 2>/dev/null || true)
        case $state in running | degraded) break ;; esac
        sleep 1
    done
    case $state in
        running | degraded) pass "systemd is the init of an ubuntu:26.04 container (state: $state)" ;;
        *)
            fail "systemd is the init of an ubuntu:26.04 container (state: $state)"
            echo "package-test: systemd did not come up, so nothing else can be tested." >&2
            exit 1
            ;;
    esac
    port=$(docker port "$container" 443/tcp | sed -n 's/^127\.0\.0\.1://p' | head -n 1)
    [ -n "$port" ] || {
        echo "package-test: docker published no port on 127.0.0.1 for the container." >&2
        exit 1
    }

    # apt's sandbox user must be able to read the packages, so they are copied in.
    inside mkdir -p /srv/debs
    docker cp --quiet "$deb" "$container:/srv/debs/hirdir-new.deb"
    case $mode in
        upgrade | failed-upgrade) docker cp --quiet "$previous" "$container:/srv/debs/hirdir-previous.deb" ;;
    esac
    inside chmod -R a+rX /srv/debs
}

# Checks of the previous package itself, before it is installed.
previous_package() {
    note "the previous release is $(basename "$previous"), $previous_found"
    check "pkg the previous package, $previous_version, is older than $version" \
        dpkg --compare-versions "$previous_version" lt "$version"
    if [ -f "$previous.sha256" ]; then
        expect "pkg the previous package has the SHA-256 written beside it" \
            "$(sha256sum "$previous" | cut -d' ' -f1)" "$(cut -d' ' -f1 "$previous.sha256")"
    fi
    local earlier
    earlier=$(earlier_release)
    if [ -n "$earlier" ] && [ "$earlier" != "$previous_version" ]; then
        note "docs/releases/ says the release before $version is $earlier; this pass upgrades from $previous_version"
    fi
}

install_previous() {
    if apt_get install /srv/debs/hirdir-previous.deb; then
        pass "pkg the previous package installs ($(basename "$previous"))"
    else
        fail "pkg the previous package installs ($(basename "$previous"))"
        tail -n 20 "$work/apt.log"
    fi
    expect "pkg the installed version is $previous_version" "$(installed_version)" "$previous_version"
    revision_before=$(revision_now)
    expect "pkg hirdir admin check of $previous_version names its schema revision, which is the one that the migrations of its package end at" \
        "$revision_before" "$previous_head"
}
