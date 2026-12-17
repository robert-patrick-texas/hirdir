# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- through nginx, over HTTPS, under the prefix -----------------------------------------

first_token=""
admin_code=""

through_nginx() {
    section "through nginx over HTTPS under /hirdir/ (https://127.0.0.1:$port)"
    local asset
    if wait_ready; then
        pass "S01 GET /hirdir/api/v1/health/ready is 200"
    else
        fail "S01 GET /hirdir/api/v1/health/ready is 200 (got $status)"
    fi
    request GET /hirdir/api/v1/auth/me
    expect "S02 GET /hirdir/api/v1/auth/me without a token is refused" "$status" 401

    create_user "$admin"
    admin_code=$code
    check "S02 hirdir admin create-user --role admin prints an access code" test -n "$admin_code"
    token=""
    sign_in "$admin" "$admin_code"
    expect "S02 POST /hirdir/api/v1/auth/sign-in is 200" "$status" 200
    check "S02 the sign-in returns a token" test -n "$token"
    first_token=$token
    authorized GET /hirdir/api/v1/auth/me
    expect "S02 GET /hirdir/api/v1/auth/me with the token says admin" "$status $(json_field role)" "200 admin"
    authorized GET /hirdir/api/v1/openapi.json
    expect "S01 GET /hirdir/api/v1/openapi.json has servers == [{\"url\": \"/hirdir\"}]" \
        "$status $(json_field servers)" '200 [{"url": "/hirdir"}]'
    api GET /about
    expect "pkg GET /hirdir/api/v1/about says version $version and schema revision $head" \
        "$status $(json_field version) $(json_field schema_revision)" "200 $version $head"

    if inside bash -c 'test -f /opt/hirdir/venv/lib/python3.*/site-packages/hirdir/static/index.html'; then
        web_ui=yes
        request GET /hirdir/
        expect "S02 GET /hirdir/ is 200" "$status" 200
        check "S02 GET /hirdir/ is HTML" contains "$(header content-type)" text/html
        check "S02 GET /hirdir/ contains <base href=\"/hirdir/\" />" \
            grep -qF '<base href="/hirdir/" />' "$work/body"
        # The first script or stylesheet the page names, taken from the page's base.
        asset=$(grep -oE '(src|href)="[^"]*assets/[^"]+"' "$work/body" | head -n 1 | sed -E 's/^[a-z]+="//; s/"$//')
        case $asset in
            "") fail "S02 the page names a script or stylesheet under assets/" ;;
            /*) fail "S02 the page names its assets relative to its base (it names $asset)" ;;
            *)
                request GET "/hirdir/${asset#./}"
                expect "S02 GET /hirdir/${asset#./} is 200" "$status" 200
                ;;
        esac
    else
        web_ui=no
        skip "S02 GET /hirdir/ is HTML with <base href=\"/hirdir/\" />: this package has NO WEB UI (build it with make deb)"
    fi
    request GET /hirdir
    expect "S01 GET /hirdir redirects to /hirdir/" "$status $(header location)" "301 /hirdir/"
}
