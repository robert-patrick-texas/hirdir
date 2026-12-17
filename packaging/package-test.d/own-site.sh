# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- a site of the host's own -------------------------------------------------------------

site=/etc/nginx/sites-available/package-test

own_site() {
    section "hirdir-setup on a site that already terminates TLS"
    local before
    check "pkg hirdir-setup --remove --yes succeeds" inside hirdir-setup --remove --yes
    wait_status 000 GET /inventory/api/v1/health/ready || true
    expect "pkg after --remove nothing listens on port 443" "$status" 000
    check "pkg --remove takes the self-signed site and its certificate away" inside bash -c \
        '! ls -d /etc/nginx/sites-*/hirdir-self-signed /etc/hirdir/self-signed 2>/dev/null | grep -q .'

    # What an operator has before hirdir arrives: a site with a certificate of its own.
    inside openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 2 \
        -subj /CN=localhost -keyout /etc/ssl/private/package-test.key \
        -out /etc/ssl/certs/package-test.pem >/dev/null 2>&1 || true
    inside --fed tee "$site" >/dev/null <<'SITE'
server {
    listen 443 ssl;
    server_name localhost;
    ssl_certificate     /etc/ssl/certs/package-test.pem;
    ssl_certificate_key /etc/ssl/private/package-test.key;

    location = /status { return 204; }
}
SITE
    inside ln -s "$site" /etc/nginx/sites-enabled/package-test
    inside systemctl reload nginx.service || true
    wait_status 204 GET /status || true
    expect "pkg a TLS site of the host's own answers" "$status" 204

    if inside hirdir-setup --site /etc/nginx/sites-enabled/package-test --yes >"$work/setup-site.log" 2>&1; then
        pass "pkg hirdir-setup --site FILE --yes succeeds"
    else
        fail "pkg hirdir-setup --site FILE --yes succeeds"
        cat "$work/setup-site.log"
    fi
    check "pkg it shows the change as a diff before making it" \
        grep -qF '+    include snippets/hirdir.conf;  # added by hirdir-setup' "$work/setup-site.log"
    if wait_ready; then
        pass "pkg GET /inventory/api/v1/health/ready is 200 on that site"
    else
        fail "pkg GET /inventory/api/v1/health/ready is 200 on that site (got $status)"
    fi
    request GET /status
    expect "pkg the site's own location still answers" "$status" 204
    before=$(inside sha256sum "$site")
    inside hirdir-setup --site /etc/nginx/sites-enabled/package-test --yes >"$work/setup-again.log" 2>&1 || true
    check "pkg run a second time, it says there is nothing to change" \
        grep -q 'Nothing to change' "$work/setup-again.log"
    expect "pkg run a second time, it leaves the site as it is" "$(inside sha256sum "$site")" "$before"

    check "pkg hirdir-setup --prefix / --yes succeeds" inside hirdir-setup --prefix / --yes
    prefix=""
    if wait_ready; then
        pass "pkg served at the root, GET /api/v1/health/ready is 200"
    else
        fail "pkg served at the root, GET /api/v1/health/ready is 200 (got $status)"
    fi
    sign_in "$admin" "$admin_code"
    authorized GET /api/v1/openapi.json --header 'X-Forwarded-Prefix: /chosen-by-the-client'
    expect "pkg served at the root, a prefix header sent by the client is not passed on" \
        "$status $(json_field servers)" "200 null"
    if [ "$web_ui" = yes ]; then
        request GET /
        check "pkg served at the root, GET / contains <base href=\"/\" />" \
            grep -qF '<base href="/" />' "$work/body"
    fi
    check "pkg hirdir-setup --prefix /hirdir --yes puts the packaged prefix back" \
        inside hirdir-setup --prefix /hirdir --yes
    check "pkg the snippet is again as the package ships it" \
        inside cmp /etc/nginx/snippets/hirdir.conf /usr/share/hirdir/nginx/snippet.conf
    prefix=/hirdir

    # A site that hirdir cannot be added to: it has the same location already.
    inside hirdir-setup --remove --yes >/dev/null 2>&1 || true
    inside sed -i 's|^    location = /status .*|&\n    location ^~ /hirdir/ { return 204; }|' "$site"
    inside systemctl reload nginx.service || true
    before=$(inside sha256sum "$site")
    if inside hirdir-setup --site "$site" --yes >"$work/setup-refused.log" 2>&1; then
        fail "pkg hirdir-setup fails when nginx -t refuses the result"
    else
        pass "pkg hirdir-setup fails when nginx -t refuses the result"
    fi
    check "pkg it says that every file was put back, with what nginx said" \
        grep -q 'every file was put back' "$work/setup-refused.log"
    expect "pkg and the site is as it was before" "$(inside sha256sum "$site")" "$before"
    check "pkg nginx still accepts its configuration" inside nginx -t
    inside sed -i '\|location ^~ /hirdir/ { return 204; }|d' "$site"
    check "pkg with the clash gone, hirdir-setup --site FILE --yes succeeds" \
        inside hirdir-setup --site "$site" --yes
    if wait_ready; then
        pass "pkg GET /hirdir/api/v1/health/ready is 200 again"
    else
        fail "pkg GET /hirdir/api/v1/health/ready is 200 again (got $status)"
    fi
}
