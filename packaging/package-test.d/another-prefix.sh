# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- another prefix -------------------------------------------------------------------

another_prefix() {
    section "hirdir-setup --prefix /inventory"
    if inside hirdir-setup --prefix /inventory --yes >"$work/setup-prefix.log" 2>&1; then
        pass "S01 hirdir-setup --prefix /inventory --yes succeeds"
    else
        fail "S01 hirdir-setup --prefix /inventory --yes succeeds"
        cat "$work/setup-prefix.log"
    fi
    prefix=/inventory
    if wait_ready; then
        pass "S01 GET /inventory/api/v1/health/ready is 200"
    else
        fail "S01 GET /inventory/api/v1/health/ready is 200 (got $status)"
    fi
    wait_status 404 GET /hirdir/api/v1/health/ready || true
    expect "S01 GET /hirdir/api/v1/health/ready no longer answers" "$status" 404
    sign_in "$admin" "$admin_code"
    expect "S01 POST /inventory/api/v1/auth/sign-in is 200" "$status" 200
    authorized GET /inventory/api/v1/openapi.json
    expect "S01 GET /inventory/api/v1/openapi.json has servers == [{\"url\": \"/inventory\"}]" \
        "$status $(json_field servers)" '200 [{"url": "/inventory"}]'
    request GET /inventory
    expect "S01 GET /inventory redirects to /inventory/" "$status $(header location)" "301 /inventory/"
    if [ "$web_ui" = yes ]; then
        request GET /inventory/
        check "S02 GET /inventory/ contains <base href=\"/inventory/\" />" \
            grep -qF '<base href="/inventory/" />' "$work/body"
    fi
}
