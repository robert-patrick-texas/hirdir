# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- hirdir-setup ---------------------------------------------------------------------

setup() {
    section "hirdir-setup --self-signed --prefix /hirdir"
    local before
    prefix=/hirdir
    if inside hirdir-setup --self-signed --prefix /hirdir --yes >"$work/setup.log" 2>&1; then
        pass "S01 hirdir-setup --self-signed --prefix /hirdir --yes succeeds"
    else
        fail "S01 hirdir-setup --self-signed --prefix /hirdir --yes succeeds"
        cat "$work/setup.log"
    fi
    check "S01 it says plainly that the certificate is not for production" \
        grep -q 'not for production' "$work/setup.log"
    before=$(tree_sum)
    inside hirdir-setup --self-signed --prefix /hirdir --yes >"$work/setup-again.log" 2>&1 || true
    check "S01 run a second time, it says there is nothing to change" \
        grep -q 'Nothing to change' "$work/setup-again.log"
    expect "S01 run a second time, it changes no file" "$(tree_sum | sha256sum)" "$(printf '%s\n' "$before" | sha256sum)"
    check "S01 nginx accepts its configuration" inside nginx -t
}
tree_sum() { inside bash -c 'find /etc/nginx /etc/hirdir -type f -print0 | sort -z | xargs -0 sha256sum; ls -l /etc/nginx/sites-enabled'; }
