# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the short browser check through nginx --------------------------------------------------

# The scenarios of what only the installed package can get wrong, which no request of
# curl sees (P-305, P-309): signing in under the prefix, with every file of the page and
# every request of it under the prefix and no cookie; a list; a download; and a page
# reached by its address, reloaded and opened afresh. They are the browser scenarios of
# one spec file, run against the fresh install behind nginx under /hirdir/, each said in
# a line of its own, as Playwright's report of the run has it.
check_spec=web/e2e/browser-check.spec.ts

browser_check() {
    section "the short browser check through nginx, under /hirdir/ ($check_spec)"
    local started report said line verdict title
    if [ "$web_ui" != yes ]; then
        skip "S02 the short browser check: this package has NO WEB UI (build it with make deb)"
        return
    fi
    if ! has_e2e || [ ! -f "$check_spec" ]; then
        skip "S02 the short browser check: this tree has no $check_spec to run with npm --prefix web run e2e"
        return
    fi
    create_user e2e-admin
    check "S02 hirdir admin create-user --role admin makes the Admin of the browser check" test -n "$code"
    start_browser
    started=$SECONDS
    report=$work/browser-check.json
    E2E_BASE_URL="$(browser_site)" E2E_USERNAME=e2e-admin E2E_ACCESS_CODE="$code" \
        E2E_WORKERS=1 PLAYWRIGHT_JSON_OUTPUT_NAME="$report" \
        npm --prefix web run e2e -- --reporter=list,json "${check_spec#web/}" || true
    note "the browser check took $((SECONDS - started)) s, with the browser started"
    # One line for each scenario: whether it passed, failed or did not run, its title,
    # and the first line of what went wrong.
    said=$(python3 -c '
import json, re, sys

def specs(suite):
    yield from suite.get("specs", [])
    for inner in suite.get("suites", []):
        yield from specs(inner)

def first_line(text):
    text = re.sub(r"\x1b\[[0-9;]*m", "", str(text or ""))
    return next((line.strip() for line in text.splitlines() if line.strip()), "")[:200]

try:
    report = json.load(open(sys.argv[1], encoding="utf-8"))
except (OSError, ValueError):
    sys.exit()
for suite in report.get("suites", []):
    for spec in specs(suite):
        for test in spec.get("tests", []):
            status = test.get("status")
            verdict = "PASS" if status == "expected" else "SKIP" if status == "skipped" else "FAIL"
            why = [first_line(result.get("error", {}).get("message")) for result in test.get("results", [])]
            print(verdict, "[" + str(test.get("projectName")) + "] " + spec["title"], next((one for one in why if one), ""), sep="\t")
for error in report.get("errors", []):
    print("FAIL", "the run itself", first_line(error.get("message")), sep="\t")' "$report" 2>&1)
    if [ -z "$said" ]; then
        fail "S02 the short browser check ran its scenarios against $(browser_site) (Playwright wrote no report of them)"
        return
    fi
    while IFS=$'\t' read -r verdict title why; do
        line="S02 browser check through nginx under /hirdir/: $title"
        case $verdict in
            PASS) pass "$line" ;;
            # Playwright runs no scenario of a file after one of it that failed.
            SKIP) skip "$line: not run, after a scenario before it failed or as the file skips it" ;;
            *) fail "$line${why:+ ($why)}" ;;
        esac
    done <<<"$said"
}
