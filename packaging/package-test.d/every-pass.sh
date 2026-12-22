# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- every pass ---------------------------------------------------------------------------

# How many passes may run at once: as many as the host has cores and memory free, which
# scripts/test_load.py says after waiting for a busy host, ten minutes at the most. One
# at a time where that cannot be asked.
passes_at_once() {
    local width
    width=$(python3 "$(dirname "$self")/../scripts/test_load.py" --wait) || width=1
    case $width in '' | *[!0-9]*) width=1 ;; esac
    if [ "$width" -gt "$1" ]; then width=$1; fi
    if [ "$width" -lt 1 ]; then width=1; fi
    echo "$width"
}

# one_pass OPTION...: run one pass as a command of its own.
one_pass() {
    # A pass finds the previous package as this run did: by PREVIOUS_DEB when the
    # person set it, which the pass inherits, and beside the package otherwise.
    DEB=$deb PACKAGE_TEST_EVERY_PASS=1 bash "$self" "$@" 2>&1
}

# With no pass named: run each one as a command of its own, and sum them up. Each pass
# has a container, an image and a port of its own, so the first three run side by side
# when the host has room for it. The output of each is then shown whole, in the order of
# the passes, when all have ended. The short browser check runs after them, by itself: a
# container that starts while a browser drives a page changes the host's network under
# the browser, which then stops with net::ERR_NETWORK_CHANGED.
every_pass() {
    local log logs failed=0 code option earlier options arguments width running=0 started
    log=$(mktemp)
    logs=$(mktemp -d)
    # shellcheck disable=SC2064  # The names are fixed now, on purpose.
    trap "stopped \$?; rm -rf '${log:?}' '${logs:?}'" EXIT
    if [ -n "$previous" ]; then
        options=(--upgrade --failed-upgrade --fresh)
        echo "package-test: hirdir $previous_version, with its schema at revision $previous_head, to $version, at $head: the upgrade runs $crossing"
    else
        options=(--fresh)
        earlier=$(earlier_release)
        if [ -n "$earlier" ]; then
            echo "SKIP  pkg upgrade from the previous release: hirdir $earlier was released before $version, and no package older than $version is in $(dirname "$deb")/, so no upgrade was tested by this run. Put the package of the previous release there, or name it with PREVIOUS_DEB, to test it" | tee -a "$log"
        else
            echo "SKIP  pkg upgrade from the previous release: docs/releases/ holds no release before $version, so there is nothing to upgrade from" | tee -a "$log"
        fi
    fi
    started=$SECONDS
    width=$(passes_at_once "${#options[@]}")
    if [ "$width" -gt 1 ]; then
        echo "package-test: $width passes at once; what each says is shown when all have ended, and is written meanwhile to $logs/"
        # Built once here, so that the passes find the image's layers made and do not
        # each make them.
        docker build --quiet - <packaging/container/Dockerfile.systemd >/dev/null
    fi
    for option in "${options[@]}"; do
        arguments=("$option")
        if [ "$e2e" = 1 ] && [ "$option" = --fresh ]; then arguments+=(--e2e); fi
        if [ "$width" -gt 1 ]; then
            while [ "$running" -ge "$width" ]; do
                wait -n || true
                running=$((running - 1))
            done
            (
                code=0
                one_pass "${arguments[@]}" >"$logs/${option#--}.log" || code=$?
                echo "$code" >"$logs/${option#--}.status"
            ) &
            running=$((running + 1))
            continue
        fi
        code=0
        one_pass "${arguments[@]}" | tee "$logs/${option#--}.log" || code=$?
        echo "$code" >"$logs/${option#--}.status"
    done
    wait
    if [ "$width" -gt 1 ]; then
        for option in "${options[@]}"; do cat "$logs/${option#--}.log"; done
    fi
    # With --e2e every browser scenario runs in the fresh pass, the short check's among
    # them, so it is not run again by itself.
    if [ "$e2e" = 1 ]; then
        echo "package-test: the short browser check is not run as a pass of its own: its scenarios, in web/e2e/browser-check.spec.ts, are among those that --e2e ran in the fresh pass"
    else
        code=0
        one_pass --browser-check | tee "$logs/browser-check.log" || code=$?
        echo "$code" >"$logs/browser-check.status"
        options+=(--browser-check)
    fi
    for option in "${options[@]}"; do
        cat "$logs/${option#--}.log" >>"$log"
        code=$(cat "$logs/${option#--}.status" 2>/dev/null || echo 1)
        if [ "$code" -ne 0 ]; then
            failed=1
            # A pass that stopped has said so itself, unless it was killed.
            grep -Eq "^(package-test: ${option#--}: |FAIL  pkg the ${option#--} pass ran to its end )" "$log" ||
                echo "FAIL  pkg the ${option#--} pass ran to its end (it stopped with status $code)" | tee -a "$log"
        fi
    done

    printf '\n== every pass, in %s s, %s at once\n' "$((SECONDS - started))" "$width"
    grep -E '^package-test: [a-z-]+: [0-9]+ PASS, ' "$log" || true
    echo "package-test: in all: $(grep -c '^PASS  ' "$log" || true) PASS," \
        "$(grep -c '^FAIL  ' "$log" || true) FAIL, $(grep -c '^SKIP  ' "$log" || true) SKIP"
    grep -E '^(FAIL|SKIP)  ' "$log" || true
    ended=yes
    if [ "$failed" -ne 0 ]; then
        echo "package-test: FAILED"
        exit 1
    fi
    echo "package-test: all checks passed"
    exit 0
}

if [ -z "$mode" ]; then every_pass; fi

case $mode in
    upgrade | failed-upgrade)
        if [ -z "$previous" ]; then
            echo "package-test: --$mode needs the package of the previous release, and no" >&2
            echo "package-test: package older than $version is in $(dirname "$deb")/." >&2
            echo "package-test: Put it there, or name it with PREVIOUS_DEB." >&2
            exit 2
        fi
        ;;
esac

# Names of this run alone, so that two runs at once do not collide.
run_id=$$-$RANDOM
image=hirdir-package-test:$run_id
container=hirdir-package-test-$run_id
work=$(mktemp -d)
admin=package-test-admin
passes=0
failures=0
skips=0
responses=0
status=""
port=""
prefix=""
token=""
code=""
answered=""
web_ui=no

browser=hirdir-package-test-browser-$run_id

cleanup() {
    docker rm --force "$container" >/dev/null 2>&1 || true
    # The second host of reference_files, where a pass stopped before it was removed.
    docker rm --force "$container-clean" >/dev/null 2>&1 || true
    docker rm --force "$browser" >/dev/null 2>&1 || true
    docker image rm --force "$image" >/dev/null 2>&1 || true
    rm -rf "${work:?}"
}
trap 'stopped $?; cleanup' EXIT
