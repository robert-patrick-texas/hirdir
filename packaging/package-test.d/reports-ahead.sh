# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the long reports and the second process ------------------------------------------------

# worked_ahead: what the second process does with the long reports, and what the server
# does without it (P-275, P-276), tried on the installation as it stands, with the Admin
# whose token is in $token: the four are worked out with nobody asking, and the check
# finds each row to be what the records give; after a change they are worked out again,
# no sooner than reports_ahead_after_seconds says and not much later; with the setting
# at 0 they are not; with the unit stopped the server answers a long report by itself,
# and keeps it in its memory alone; started again, the second process works them out
# whatever the setting says; and a restart of the service works nothing out again, the
# rows being good still. The setting is set low for it and put back, and the tag that
# is the change is taken out again.
#
# The moments are the server's own, the audit event's and the row's, so nothing here is
# timed by this script but how long it waits. Five past midnight in the application's
# time zone, when the reports are worked out whatever the setting says, would be taken
# for a failure of the one line that says they are not: the ten seconds it lasts are
# let be.
worked_ahead() {
    local made tag changed_at kept listed after=3 within=30

    if wait_ahead 90; then
        pass "pkg the second process has worked out the four long reports by itself, with nobody asking: GET /kept-answers lists the capacity balance, the coverage report, the renewal worklist and the summary of the renewal alert, each as worked out ahead"
    else
        fail "pkg the second process has worked out the four long reports by itself, with nobody asking: GET /kept-answers lists the capacity balance, the coverage report, the renewal worklist and the summary of the renewal alert, each as worked out ahead (got $status, and worked out ahead: $(ahead_times))"
    fi
    expect "pkg kept_answers holds a row to each of the four, and each names $version as the version that worked it out" \
        "$(sqlite_text 'SELECT report, version FROM kept_answers ORDER BY report' | xargs)" \
        "capacity $version coverage $version renewal_alert $version renewals $version"
    api POST /kept-answers/check
    expect "pkg POST /kept-answers/check, by the Admin, works out each of them anew and finds none that differs from its row" \
        "$status $(json '[d["checked"] >= 4, d["differed"]]')" '200 [true, []]'

    # After a change. The setting is itself one; the tag is the one that is timed.
    made=$(put_setting reports_ahead_after_seconds "$after")
    api POST /tags '{"label": "pkgtest-ahead"}'
    made="$made $status"
    tag=$(json_field hid)
    api GET '/audit-events?limit=1'
    changed_at=$(json 'd["items"][0]["at"]')
    made="$made $(json '[d["items"][0]["action"], d["items"][0]["record_type"]]')"
    wait_ahead $((after + within)) "$changed_at" || true
    expect "pkg with reports_ahead_after_seconds set to $after by the Admin, a tag is made, an audited change, which leaves the four stale: the second process works them out again, each no sooner than $after seconds after that change and within $((after + within)) of it, and GET /kept-answers lists the four as worked out ahead once more, each with the newer kept_at" \
        "$made $status $(ahead_after "$changed_at" "$after" $((after + within)))" \
        "200 $after 201 [\"create\", \"tag\"] 200 all four"

    # With the setting at 0, which is a change as well, nothing is worked out by day.
    made=$(put_setting reports_ahead_after_seconds 0)
    sleep 10
    api GET /kept-answers
    expect "pkg with the setting at 0, which is a change too and leaves them stale again, nothing is worked out by day: ten seconds later GET /kept-answers lists nothing as worked out ahead" \
        "$made $status $(ahead_times)" "200 0 200 []"

    # The server alone: it works a long report out itself, and keeps it in its memory,
    # from which it gives it to the next who asks. What it has worked out itself and
    # given has no use yet; each time it is given again is one.
    check "pkg systemctl stop hirdir-worker stops the second process" inside systemctl stop hirdir-worker.service
    api GET /reports/capacity
    made="$(units_are) $status $(json '"active" in d')"
    api GET /reports/capacity
    made="$made $status $(json '"active" in d')"
    api GET /kept-answers
    expect "pkg with hirdir-worker stopped and nothing worked out ahead, the server still answers GET /reports/capacity, twice: it works the capacity balance out itself and keeps it in its memory alone, from which it gives it the second time, used once and not as worked out ahead" \
        "$made $status $(json '[[e["ahead"], e["uses"]] for e in d if e["report"] == "capacity"]') $(ahead_times)" \
        'active inactive 200 true 200 true 200 [[false, 1]] []'

    # Started again, with the setting still at 0.
    check "pkg systemctl start hirdir-worker starts it again" inside systemctl start hirdir-worker.service
    wait_worker || true
    if wait_ahead 90; then
        pass "pkg started, with the setting still at 0, the second process works the four out, as it does whenever it starts, whatever the setting says: GET /kept-answers lists the four as worked out ahead, the capacity balance that the server gave among them"
    else
        fail "pkg started, with the setting still at 0, the second process works the four out, as it does whenever it starts, whatever the setting says: GET /kept-answers lists the four as worked out ahead, the capacity balance that the server gave among them (got $status, and worked out ahead: $(ahead_times))"
    fi
    api POST /kept-answers/check
    expect "pkg and the check finds none that differs, of what the server has given and of what the database holds" \
        "$status $(json '[d["checked"] >= 4, d["differed"]]')" '200 [true, []]'
    kept=$(ahead_rows)

    # A restart of the service, both units: nothing has changed, so the rows are good
    # still, the second process leaves them as they are, and the server, which has
    # given nothing yet, lists them as the database holds them.
    check "pkg systemctl restart hirdir succeeds" inside systemctl restart hirdir.service
    if wait_ready; then
        api GET /kept-answers
        listed="$status $(ahead_times) $(json 'sorted({e["uses"] for e in d})')"
    else
        listed="the service did not come back ($status)"
    fi
    expect "pkg a restart of the service works nothing out: the server answers with nothing in its memory, and GET /kept-answers lists the four as the database holds them, each row as it was before the restart, at the moment it was worked out then, and given by nobody yet" \
        "$listed $(ahead_rows)" "200 $kept [0] $kept"

    # Put back.
    made=$(put_setting reports_ahead_after_seconds null)
    api DELETE "/tags/$tag"
    made="$made $status"
    api GET /settings
    expect "pkg the setting is put back to its default, 30, and the tag is taken out again" \
        "$made $(json '[[s["value"], s["is_default"]] for s in d if s["key"] == "reports_ahead_after_seconds"]')" \
        '200 30 204 [[30, true]]'
}

# In the fresh pass, where the installation has the second process and the table.
reports_ahead() {
    keeps_ahead || return 0
    section "the long reports worked out ahead by the second process"
    sign_in "$admin" "$admin_code"
    worked_ahead
}
