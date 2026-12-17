# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the browser scenarios --------------------------------------------------------------

# Whether web/ has the browser scenarios, run by npm --prefix web run e2e.
has_e2e() {
    [ -f web/package.json ] && python3 -c '
import json, sys
sys.exit(0 if "e2e" in json.load(open("web/package.json", encoding="utf-8")).get("scripts", {}) else 1)'
}

# A browser for the scenarios. It runs in Playwright's own container image, at the
# version of the Playwright package in web/, so the test does not depend on which
# libraries the host happens to have. E2E_HOST_BROWSER=1 uses the host's browser
# instead, and a PW_TEST_CONNECT_WS_ENDPOINT already set is left alone. It listens on a
# port that is claimed as make acceptance claims one, by a process that holds the claim
# until this script ends: no other test on the host draws it meanwhile.
# The address the browser scenarios open. The container's port is published on 127.0.0.1
# alone, so "localhost" had each new connection tried on [::1] first and refused; with
# the throwaway certificate's error answered for each, a style sheet that opened one after
# another was given up with net::ERR_TOO_MANY_RETRIES, as Chromium's network log showed
# (0.9.24).
browser_site() { echo "https://127.0.0.1:$port/hirdir/"; }

start_browser() {
    local playwright browser_port
    if [ -n "${PW_TEST_CONNECT_WS_ENDPOINT:-}" ] || [ "${E2E_HOST_BROWSER:-0}" = 1 ]; then return 0; fi
    playwright=$(python3 -c '
import json
print(json.load(open("web/node_modules/@playwright/test/package.json", encoding="utf-8"))["version"])')
    coproc claim { exec python3 tests/acceptance/ports.py; }
    read -r browser_port <&"${claim[0]}" || {
        echo "package-test: no port could be claimed for the browser" >&2
        exit 1
    }
    # The browser has a network of its own, the bridge of its container, so that a change of
    # this host's network, as a container that another session starts or stops, never
    # cancels its requests (net::ERR_NETWORK_CHANGED). Its server is published on 127.0.0.1
    # alone, and it reaches the site through its client: PW_TEST_CONNECT_EXPOSE_NETWORK hands
    # its requests for the loopback to the test runner on this host (the owner, 2026-12-16).
    # --unsafe lets the browser take the arguments its client gives, which a server drops
    # otherwise: Chromium is to take the throwaway certificate from its start (see
    # web/playwright.config.ts). While the pass runs, any process that reaches
    # 127.0.0.1 may so start a program in this container, which docker access gives
    # already (the owner, 2026-12-16).
    docker run --detach --name "$browser" --ipc host \
        --publish "127.0.0.1:$browser_port:$browser_port" \
        "mcr.microsoft.com/playwright:v$playwright" \
        npx --yes "playwright@$playwright" run-server --unsafe \
        --host 0.0.0.0 --port "$browser_port" >/dev/null
    for _ in $(seq 1 120); do
        if curl --silent --output /dev/null "http://127.0.0.1:$browser_port/"; then break; fi
        sleep 1
    done
    export PW_TEST_CONNECT_WS_ENDPOINT="ws://127.0.0.1:$browser_port/"
    export PW_TEST_CONNECT_EXPOSE_NETWORK="<loopback>"
}

browser_scenarios() {
    section "browser scenarios (npm --prefix web run e2e)"
    if has_e2e; then
        create_user e2e-admin
        start_browser
        if E2E_BASE_URL="$(browser_site)" E2E_USERNAME=e2e-admin \
            E2E_ACCESS_CODE="$code" npm --prefix web run e2e; then
            pass "S02 npm --prefix web run e2e against $(browser_site)"
        else
            fail "S02 npm --prefix web run e2e against $(browser_site)"
        fi
    else
        skip "S02 browser scenarios: web/package.json defines no \"e2e\" script"
    fi
}
