# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the second process of the service ----------------------------------------------------

# tag_file LABEL: write a file of one tag, and print its path.
tag_file() {
    printf 'label\n%s\n' "$1" >"$work/tag-$1.csv"
    echo "$work/tag-$1.csv"
}

# job_said: what the import job in the last response says of an apply: its status, how
# many rows are done and applied, and how its failure begins.
job_said() {
    json '(lambda j: [j["status"], j["rows_done"], j["applied"], (j.get("failure") or "")[:45]])(d.get("job", d))'
}

# What the two processes do, each by itself (P-267). It is asked of an installation
# that has the unit of the background work, and of no other.
second_process() {
    has_worker || return 0
    section "the second process of the service"
    local hid code worker_pid many="" waiting="" more=$((in_request_rows + 1))
    sign_in "$admin" "$admin_code"
    expect "pkg both units of the service run" "$(units_are)" "active active"

    # With both running, an import is applied within moments of being asked for.
    send "/imports/preview?entity=tags" "$(tag_file pkgtest-worker-1)"
    hid=$(json 'd["job"]["hid"]')
    apply_job "/imports/$hid/apply"
    expect "pkg an import asked for through the API is applied in the background, both units running" \
        "$status $(job_said)" '202 ["applied", 1, 1, ""]'

    # The second process stopped, by itself: the server answers alone, and applies nothing.
    worker_pid=$(unit_pid hirdir-worker.service)
    check "pkg systemctl stop hirdir-worker succeeds, by itself" inside systemctl stop hirdir-worker.service
    expect "pkg and stops that unit alone: the server runs, and no process of the background work is left" \
        "$(units_are) $(inside pgrep -c -f '[h]irdir admin work' 2>&1)" "active inactive 0"
    request GET "$prefix/api/v1/health/ready"
    code=$status
    api GET /about
    expect "pkg the server alone answers: the readiness probe, and a request of somebody signed in" \
        "$code $status $(json_field version)" "200 200 $version"
    api GET /about/load
    if [ "$status" = 200 ]; then
        expect "pkg and says that the process of the background work is not running, in worker of GET /about/load" \
            "$(json_field worker)" not_running
    else
        note "this package has no GET /about/load ($status), where the server says whether the process of the background work runs"
    fi
    api POST /tags '{"label": "pkgtest-worker-by-hand"}'
    expect "pkg a change is stored by the server alone" "$status" 201
    send "/imports/preview?entity=tags" "$(tag_file pkgtest-worker-2)"
    hid=$(json 'd["job"]["hid"]')
    expect "pkg and so is a preview of an import" "$status" 201
    api POST "/imports/$hid/apply"
    code=$status
    # From 0.9.19 a preview of more rows than a preview is worked in its request waits for
    # the second process too (P-325). It is asked for after the apply, which is taken up
    # first. posted leaves the answer as it came, and follows nothing.
    if dpkg --compare-versions "$version" ge 0.9.19; then
        { echo label; seq -f 'pkgtest-worker-many-%03g' 1 "$more"; } >"$work/many-tags.csv"
        posted "/imports/preview?entity=tags&file_name=many-tags.csv" "$work/many-tags.csv"
        many=$(json 'd["job"]["hid"]')
        waiting="$status $(json '[d["job"]["status"], d["job"]["row_count"], d["job"]["rows_previewed"], d["rows"]]')"
    fi
    sleep 5
    api GET "/imports/$hid"
    expect "pkg an apply asked for while the unit is stopped is taken, 202, and nothing of it is applied, by the server or by anything else: it waits, queued" \
        "$code $status $(job_said)" '202 200 ["queued", 0, 0, ""]'
    api GET /tags
    expect "pkg its tag is not there" "$status $(json 'sum(t["label"] == "pkgtest-worker-2" for t in d)')" "200 0"
    if [ -n "$many" ]; then
        api GET "/imports/$many"
        waiting="$waiting $status $(json '[d["status"], d["rows_previewed"]]')"
        api GET "/imports/$many/rows?limit=1"
        waiting="$waiting $status"
        api POST "/imports/$many/apply"
        expect "pkg a preview of a file of $more tags, more rows than a preview is worked in its request, asked for while the unit is stopped is taken, 202, with its job previewing and no rows, and waits so, no row of it worked by the server or by anything else; meanwhile its rows are not listed and it is not applied, each a 409" \
            "$waiting $status" "202 [\"previewing\", $more, 0, []] 200 [\"previewing\", 0] 409 409"
    fi

    # Started again, it applies what waited: a job is applying only once a process has
    # taken it up, so one that waited queued was never cut short, and nobody asks again.
    check "pkg systemctl start hirdir-worker succeeds, by itself" inside systemctl start hirdir-worker.service
    if wait_worker; then
        pass "pkg and the process of the background work says that it is under way, as another process than before"
    else
        fail "pkg and the process of the background work says that it is under way, as another process than before"
    fi
    for _ in $(seq 30); do
        api GET "/imports/$hid"
        case $(json_field status) in queued | applying) sleep 1 ;; *) break ;; esac
    done
    expect "pkg the apply that waited is applied when the unit starts, by the second process, with nobody asking again" \
        "$status $(job_said) $([ "$(unit_pid hirdir-worker.service)" != "$worker_pid" ] && echo new)" \
        '200 ["applied", 1, 1, ""] new'
    api GET /tags
    expect "pkg and its tag is there" "$status $(json 'sum(t["label"] == "pkgtest-worker-2" for t in d)')" "200 1"
    # And the preview that waited, after it, which nobody applies: no tag of it is made.
    if [ -n "$many" ]; then
        previewed_by "$many" 60 || true
        expect "pkg and the preview that waited is worked once the unit has started, by the second process, with nobody asking again: previewed, each of its $more rows a tag to create, every row worked" \
            "$status $(json '[d["status"], d["row_count"], d["created"], d["rows_previewed"]]')" "200 [\"previewed\", $more, $more, $more]"
    fi
    api GET /about/load
    if [ "$status" = 200 ]; then
        expect "pkg the server says that the process of the background work is running" "$(json_field worker)" running
    fi

    # One service to an operator: a stop of hirdir stops both, and comes back once both
    # have stopped, which the commands that need the service stopped rely on.
    check "pkg systemctl stop hirdir succeeds" inside systemctl stop hirdir.service
    expect "pkg and has stopped both units when it comes back: nothing of hirdir runs" \
        "$(units_are) $(inside pgrep -c -f '[h]irdir admin (serve|work)' 2>&1)" "inactive inactive 0"
    # The process of the background work alone, with no server: a command that needs
    # the service stopped refuses, and names the one that runs. hirdir admin reset is
    # asked without the word it wants, so that it changes nothing whatever it finds.
    check "pkg systemctl start hirdir-worker starts the second unit without the server" \
        inside systemctl start hirdir-worker.service
    wait_worker || true
    code=0
    echo no | inside --fed hirdir admin reset >"$work/worker-alone.out" 2>&1 || code=$?
    expect "pkg with the process of the background work alone running, hirdir admin reset refuses, names it and not the server, and says that systemctl stop hirdir stops both" \
        "$(units_are) $code $(grep -c "the service is running, the process of the background work (hirdir-worker.service): stop it first, so that nobody is at work while the inventory goes. \`sudo systemctl stop hirdir\` stops the server and the background work." "$work/worker-alone.out") $(grep -c 'the server on' "$work/worker-alone.out")" \
        "inactive active 1 1 0"
    check "pkg systemctl stop hirdir-worker" inside systemctl stop hirdir-worker.service
    code=0
    echo no | inside --fed hirdir admin reset >"$work/worker-alone.out" 2>&1 || code=$?
    expect "pkg with both stopped it goes on, asks for the word reset, and without it changes nothing" \
        "$code $(grep -c 'nothing was changed' "$work/worker-alone.out") $(grep -c 'the service is running' "$work/worker-alone.out")" \
        "1 1 0"
    check "pkg systemctl start hirdir succeeds" inside systemctl start hirdir.service
    if wait_ready; then
        pass "pkg hirdir answers again through nginx"
    else
        fail "pkg hirdir answers again through nginx (got $status)"
    fi
    expect "pkg and a start of hirdir has started both units" "$(units_are)" "active active"
    # What was made here is taken out again, so that what follows finds what it expects.
    api GET /tags
    for hid in $(json '" ".join(t["hid"] for t in d if t["label"].startswith("pkgtest-worker-"))'); do
        api DELETE "/tags/$hid"
    done
    api GET /tags
    expect "pkg the three tags that these checks made are taken out again" \
        "$status $(json 'sum(t["label"].startswith("pkgtest-worker-") for t in d)')" "200 0"
}
