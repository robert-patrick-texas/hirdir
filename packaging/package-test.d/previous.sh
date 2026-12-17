# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the previous release ---------------------------------------------------------------

# The hirdir package beside $deb with the highest version below $version, or nothing.
find_previous() {
    local candidate found best="" best_version=""
    for candidate in "$(dirname "$deb")"/hirdir_*_amd64.deb; do
        [ -f "$candidate" ] || continue
        found=$(dpkg-deb -f "$candidate" Version 2>/dev/null) || continue
        dpkg --compare-versions "$found" lt "$version" || continue
        if [ -z "$best" ] || dpkg --compare-versions "$found" gt "$best_version"; then
            best=$candidate
            best_version=$found
        fi
    done
    printf '%s' "$best"
}

# The newest release with notes in docs/releases/ that is older than $version, or nothing.
earlier_release() {
    local notes found
    for notes in docs/releases/v*.md; do
        [ -f "$notes" ] || continue
        found=${notes##*/v}
        found=${found%.md}
        if dpkg --compare-versions "$found" lt "$version" 2>/dev/null; then echo "$found"; fi
    done | sort -V | tail -n 1
}

previous=${PREVIOUS_DEB:-}
if [ -n "$previous" ]; then
    if [ ! -f "$previous" ]; then
        echo "package-test: PREVIOUS_DEB names $previous, and there is no such file." >&2
        exit 2
    fi
    previous_found="named by PREVIOUS_DEB"
else
    previous=$(find_previous)
    previous_found="the highest version below $version in $(dirname "$deb")/"
fi
previous_version=""
if [ -n "$previous" ]; then previous_version=$(dpkg-deb -f "$previous" Version); fi
