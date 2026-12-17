# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- reference files --------------------------------------------------------------------

# reference_file PATH png|pdf MEGABYTES: write a file of about that size that is what its
# name says, a PNG picture or a PDF, made of bytes that no other file has, so that no
# two are ever the same content.
reference_file() {
    python3 -c '
import os, sys, zlib

path, kind, size = sys.argv[1], sys.argv[2], int(float(sys.argv[3]) * 1024 * 1024)
if kind == "png":
    def chunk(name, data):
        body = name + data
        return len(data).to_bytes(4, "big") + body + zlib.crc32(body).to_bytes(4, "big")
    width = 1024
    height = max(1, size // (width * 3 + 1))
    rows = b"".join(b"\x00" + os.urandom(width * 3) for _ in range(height))
    header = width.to_bytes(4, "big") + height.to_bytes(4, "big") + bytes([8, 2, 0, 0, 0])
    content = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows, 0))
               + chunk(b"IEND", b""))
else:
    head, tail = b"%PDF-1.7\n% A fictional document, for the package test\n%", b"\n%%EOF\n"
    content = head + os.urandom(max(0, size - len(head) - len(tail))) + tail
with open(path, "wb") as out:
    out.write(content)' "$@"
}

# sha FILE: the SHA-256 of a file on the host.
sha() { sha256sum "$1" | cut -d' ' -f1; }

# upload FILE NAME KIND TITLE RECORD...: POST a file as the body of a request to
# /reference-files under $prefix, to be put on the records named by their HIDs, as the
# web UI and hirdir references add do. A large file has two minutes. The pass that
# installs no nginx sends it inside the container, straight to the service, as api does.
upload() {
    local file=$1 query
    query=$(python3 -c '
import sys, urllib.parse
print(urllib.parse.urlencode([("file_name", sys.argv[1]), ("kind", sys.argv[2]), ("title", sys.argv[3])]
                             + [("attach_to", record) for record in sys.argv[4:]]))' "${@:2}")
    if [ "$mode" = failed-upgrade ]; then
        # Not into /tmp: systemd mounts a tmpfs there inside the container, over the
        # directory that docker cp writes into, so a file copied there is never seen.
        docker cp --quiet "$file" "$container:/srv/upload" || true
        inside --token /opt/hirdir/python/bin/python3 -I -c '
import os, sys, urllib.error, urllib.request

with open("/srv/upload", "rb") as sent:
    request = urllib.request.Request(
        "http://127.0.0.1:8715/api/v1/reference-files?" + sys.argv[1],
        data=sent.read(),
        method="POST",
        headers={"Content-Type": "application/octet-stream", "Authorization": "Bearer " + os.environ["HIRDIR_TOKEN"]},
    )
try:
    answer = urllib.request.urlopen(request, timeout=120)
except urllib.error.HTTPError as error:
    answer = error
print(answer.code)
sys.stdout.write(answer.read().decode())' "$query" >"$work/answer" 2>&1 || true
        status=$(head -n 1 "$work/answer")
        tail -n +2 "$work/answer" >"$work/body"
        return 0
    fi
    authorized POST "$prefix/api/v1/reference-files?$query" --header 'Content-Type: application/octet-stream' \
        --data-binary "@$file" --max-time 120
}

# downloaded HID FILE: download the content of a reference through nginx, asking for it
# compressed, and say how it came: its status, whether it is FILE byte for byte, its
# type, and the headers that keep a browser from running it.
downloaded() {
    authorized GET "$prefix/api/v1/reference-files/$1/content" --header 'Accept-Encoding: gzip' --max-time 120
    local same=differs
    if [ "$(sha "$work/body")" = "$(sha "$2")" ]; then same=same; fi
    printf '%s %s %s %s %s %s encoding:%s' "$status" "$same" "$(header content-type)" \
        "$(header content-disposition | cut -d';' -f1)" "$(header x-content-type-options)" \
        "$(header content-security-policy | grep -o sandbox)" "$(header content-encoding)"
}

# stored_sums HID...: the SHA-256 of the content of each reference, downloaded straight
# from the service inside the container with the token in $token, one to a line, or the
# status where it was not given. For every pass, the one with no nginx among them.
stored_sums() {
    inside --token /opt/hirdir/python/bin/python3 -I -c '
import hashlib, os, sys, urllib.error, urllib.request

for hid in sys.argv[1:]:
    request = urllib.request.Request(
        f"http://127.0.0.1:8715/api/v1/reference-files/{hid}/content",
        headers={"Authorization": "Bearer " + os.environ["HIRDIR_TOKEN"]},
    )
    try:
        print(hashlib.sha256(urllib.request.urlopen(request, timeout=60).read()).hexdigest())
    except urllib.error.HTTPError as error:
        print(error.code)' "$@" 2>&1
}

clean_container=""

# clean_install: start a second container from the same image, with no port published,
# and install the package in it, as on another host. Prints nothing; says how it went.
clean_install() {
    local state=starting
    clean_container=$container-clean
    if ! docker run --detach --name "$clean_container" --privileged --cgroupns=private \
        --tmpfs /run --tmpfs /run/lock "$image" >/dev/null 2>"$work/docker-run-clean.log"; then
        cat "$work/docker-run-clean.log"
        return 1
    fi
    for _ in $(seq 60); do
        state=$(inside --clean systemctl is-system-running 2>/dev/null || true)
        case $state in running | degraded) break ;; esac
        sleep 1
    done
    inside --clean mkdir -p /srv/debs
    docker cp --quiet "$deb" "$clean_container:/srv/debs/hirdir-new.deb"
    inside --clean chmod -R a+rX /srv/debs
    inside --clean apt-get -o Dpkg::Use-Pty=0 --yes update >"$work/apt-clean.log" 2>&1 &&
        inside --clean apt-get -o Dpkg::Use-Pty=0 --yes install /srv/debs/hirdir-new.deb >>"$work/apt-clean.log" 2>&1
}

# clean_downloads USERNAME ACCESS_CODE HID...: in the second container, sign in straight
# to the service and download the content of each reference. Prints the HID and the
# SHA-256 of what came, or the status, one to a line. The access code goes to the command
# on its input, as inside --fed gives it, so that it is on no command line.
clean_downloads() {
    printf '%s\n' "$2" | inside --clean --fed /opt/hirdir/python/bin/python3 -I -c '
import hashlib, json, sys, urllib.error, urllib.request

def call(path, body=None, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    request = urllib.request.Request("http://127.0.0.1:8715/api/v1" + path, data=body, headers=headers)
    return urllib.request.urlopen(request, timeout=60)

code = sys.stdin.readline().rstrip("\n")
signed = call("/auth/sign-in", json.dumps({"username": sys.argv[1], "access_code": code}).encode())
token = json.load(signed)["token"]
for hid in sys.argv[2:]:
    try:
        print(hid, hashlib.sha256(call(f"/reference-files/{hid}/content", token=token).read()).hexdigest())
    except urllib.error.HTTPError as error:
        print(hid, error.code)' "$1" "${@:3}" 2>&1
}

# reference_files: S51 and S53 through nginx under the prefix, and what the acceptance
# test cannot reach: the limits of nginx and of hirdir, which differ, and a backup
# restored on another host with the files beside it. The inventory is backed up first
# and put back at the end, as files() does.
reference_files() {
    section "reference files uploaded and downloaded through nginx under $prefix/, and restored on another host"
    local before backup made region site room photo plan survey listed clean_restore names wanted

    before=$(inside hirdir admin backup 2>/dev/null || true)
    check "pkg hirdir admin backup keeps the inventory as it is before any reference file is uploaded (${before:-no backup})" \
        inside test -s "${before:-/nonexistent}"
    api POST /regions '{"name": "Reference Land"}'
    made=$status
    region=$(json_field hid)
    api POST /sites "{\"name\": \"Reference Site\", \"region_hid\": \"$region\"}"
    made="$made $status"
    site=$(json_field hid)
    api POST /locations "{\"name\": \"Reference Room\", \"site_hid\": \"$site\", \"kind\": \"room\"}"
    expect "pkg a region, a site in it and a room at the site, to put the files on" "$made $status" "201 201 201"
    room=$(json_field hid)

    # A picture and a PDF of a few megabytes on the room, and on the site a file of 30 MB,
    # which is over the limit of an import and under that of a reference file.
    reference_file "$work/rack-row.png" png 3
    reference_file "$work/room-plan.pdf" pdf 4
    reference_file "$work/site-survey.pdf" pdf 30
    upload "$work/rack-row.png" rack-row.png photograph "Rack row" "$room"
    photo=$(json_field hid)
    expect "S51 through nginx under $prefix/, a picture of $(megabytes "$work/rack-row.png") is uploaded to the room: a file, typed image/png, of its size and its checksum, which the page shows, on the room" \
        "$status $(json '[d["form"], d["media_type"], d["size_bytes"], d["sha256"], d["shown_in_page"], [a["record_hid"] for a in d["attachments"]]]')" \
        "201 [\"file\", \"image/png\", $(stat -c %s "$work/rack-row.png"), \"$(sha "$work/rack-row.png")\", true, [\"$room\"]]"
    upload "$work/room-plan.pdf" room-plan.pdf floor_plan "Room plan" "$room"
    plan=$(json_field hid)
    expect "S51 and a PDF of $(megabytes "$work/room-plan.pdf"), a floor plan, which is downloaded rather than shown" \
        "$status $(json '[d["media_type"], d["size_bytes"], d["sha256"], d["shown_in_page"]]')" \
        "201 [\"application/pdf\", $(stat -c %s "$work/room-plan.pdf"), \"$(sha "$work/room-plan.pdf")\", false]"
    upload "$work/site-survey.pdf" site-survey.pdf other "Site survey" "$site"
    survey=$(json_field hid)
    expect "S53 a file of $(megabytes "$work/site-survey.pdf") on the site, over the 20 MB of an import and under the 100 MB of a reference file, passes nginx and is taken" \
        "$status $(json '[d["size_bytes"], d["sha256"]]')" "201 [$(stat -c %s "$work/site-survey.pdf"), \"$(sha "$work/site-survey.pdf")\"]"
    api GET "/locations/$room/references?limit=1000"
    expect "S51 the room lists its two as its own and the survey of its site after them" \
        "$status $(json '[[r["hid"], r["source"]] for r in d["items"]]')" \
        "200 [[\"$photo\", \"own\"], [\"$plan\", \"own\"], [\"$survey\", \"site\"]]"
    expect "S51 the picture comes back through nginx byte for byte, as image/png, as an attachment, not to be sniffed, sandboxed, and not compressed again though the client asks for gzip" \
        "$(downloaded "$photo" "$work/rack-row.png")" "200 same image/png attachment nosniff sandbox encoding:"
    expect "S51 and so does the PDF, as application/pdf" \
        "$(downloaded "$plan" "$work/room-plan.pdf")" "200 same application/pdf attachment nosniff sandbox encoding:"
    expect "S53 and the file of 30 MB" \
        "$(downloaded "$survey" "$work/site-survey.pdf")" "200 same application/pdf attachment nosniff sandbox encoding:"
    # A body over the larger limit is refused by nginx before it reaches hirdir.
    truncate -s $((100 * 1024 * 1024 + 1)) "$work/over-the-reference-limit.pdf"
    upload "$work/over-the-reference-limit.pdf" too-large.pdf other "Too large" "$room"
    expect "S53 a body of 100 MB and one byte is refused by nginx: a 413 with the page of nginx, which is not a problem document and has no request ID of hirdir" \
        "$status $(header content-type) request-id:$(header x-request-id)" "413 text/html request-id:"
    rm -f "${work:?}/over-the-reference-limit.pdf"

    # The backup holds the files beside it, once each, linked to the store.
    backup=$(inside hirdir admin backup 2>"$work/backup.log" || true)
    check "S53 hirdir admin backup prints the file it wrote ($backup), and says nothing more" \
        bash -c "[ -n '$backup' ] && [ ! -s '$work/backup.log' ]"
    made=""
    for listed in "$work/rack-row.png" "$work/room-plan.pdf" "$work/site-survey.pdf"; do
        names=$(sha "$listed")
        made="$made $(inside bash -c "s=/var/lib/hirdir/files/${names:0:2}/$names; b=/var/lib/hirdir/backups/files/${names:0:2}/$names; [ \"\$(stat -c %i \"\$s\")\" = \"\$(stat -c %i \"\$b\")\" ] && stat -c '%a:%U' \"\$b\"" 2>&1 || echo not-linked)"
    done
    expect "S53 the content of each of the three is in /var/lib/hirdir/backups/files/, under its checksum, a hard link to the file in the store, the hirdir user's alone" \
        "$made" " 640:hirdir 640:hirdir 640:hirdir"
    expect "pkg /var/lib/hirdir/backups/files/ is the hirdir user's alone, as the backups are" \
        "$(inside stat -c '%a %U:%G' /var/lib/hirdir/backups/files 2>&1)" "750 hirdir:hirdir"

    # Another host: the package installed, the backup copied there, and then the files
    # beside it, as docs/install.md says to.
    rm -rf "${work:?}/copied" && mkdir -p "$work/copied"
    docker cp --quiet "$container:$backup" "$work/copied/" || true
    docker cp --quiet "$container:/var/lib/hirdir/backups/files" "$work/copied/files" || true
    if clean_install; then
        pass "S53 the package installs on a second, clean host"
    else
        fail "S53 the package installs on a second, clean host"
        tail -n 20 "$work/apt-clean.log"
    fi
    inside --clean systemctl stop hirdir.service || true
    docker cp --quiet "$work/copied/${backup##*/}" "$clean_container:/var/lib/hirdir/backups/" || true
    inside --clean chown -R hirdir:hirdir /var/lib/hirdir/backups || true
    clean_restore=0
    inside --clean hirdir admin restore "/var/lib/hirdir/backups/${backup##*/}" >"$work/restore-clean.log" 2>&1 || clean_restore=$?
    expect "S53 copied there without the files beside it, the backup is not restored: hirdir admin restore says that the three files are missing, names them, and changes nothing" \
        "$clean_restore $(grep -c "3 of the 3 reference files" "$work/restore-clean.log") $(grep -c 'Nothing was changed' "$work/restore-clean.log") $(grep -c "$photo (rack-row.png)" "$work/restore-clean.log") $(inside --clean test -e /var/lib/hirdir/hirdir.db.before-restore && echo aside || echo none)" \
        "1 1 1 1 none"
    docker cp --quiet "$work/copied/files" "$clean_container:/var/lib/hirdir/backups/files" || true
    inside --clean chown -R hirdir:hirdir /var/lib/hirdir/backups || true
    clean_restore=0
    inside --clean hirdir admin restore "/var/lib/hirdir/backups/${backup##*/}" >"$work/restore-clean.log" 2>&1 || clean_restore=$?
    expect "S53 with the files/ beside it, hirdir admin restore puts the backup in place and the content of the three into the store" \
        "$clean_restore $(grep -c '^the content of 3 files was taken from /var/lib/hirdir/backups/files$' "$work/restore-clean.log")" "0 1"
    inside --clean systemctl start hirdir.service || true
    for _ in $(seq 30); do
        if inside --clean /opt/hirdir/python/bin/python3 -I -c 'import urllib.request; urllib.request.urlopen("http://127.0.0.1:8715/api/v1/health/ready", timeout=2)' 2>/dev/null; then break; fi
        sleep 1
    done
    wanted="$photo $(sha "$work/rack-row.png")
$plan $(sha "$work/room-plan.pdf")
$survey $(sha "$work/site-survey.pdf")"
    expect "S53 there, the Admin signs in with the access code from the first host, and every file comes back byte for byte" \
        "$(clean_downloads "$admin" "$admin_code" "$photo" "$plan" "$survey")" "$wanted"
    expect "S53 and hirdir admin check there counts the three, and exits 0" \
        "$(inside --clean hirdir admin check 2>&1 | grep -c '^reference files: 3 with content, kept in 3 files of ') $(inside --clean hirdir admin check >/dev/null 2>&1 && echo 0)" "1 0"
    expect "S53 the store there holds each file once, linked to the files beside the backup as a backup links them, the hirdir user's alone" \
        "$(inside --clean find /var/lib/hirdir/files -type f ! -path '*/.incoming/*' -printf '%m:%u:%n\n' 2>&1 | sort | uniq -c | xargs)" "3 640:hirdir:2"
    docker rm --force "$clean_container" >/dev/null 2>&1 || true
    clean_container=""

    # Back on this host, the inventory as it was before the files: the restore sets their
    # content aside, beside the store, as it does the database.
    check "pkg systemctl stop hirdir, to put the inventory back as it was before the files" inside systemctl stop hirdir.service
    clean_restore=0
    inside hirdir admin restore "${before:-/nonexistent}" >"$work/restore.log" 2>&1 || clean_restore=$?
    expect "pkg hirdir admin restore of the backup taken before them sets aside the content of the three, which that backup does not name, in /var/lib/hirdir/files.before-restore/" \
        "$clean_restore $(grep -c '^the content of 3 files that the restored database does not name is kept at /var/lib/hirdir/files.before-restore$' "$work/restore.log") $(inside find /var/lib/hirdir/files -type f ! -path '*/.incoming/*' 2>&1 | wc -l) $(inside find /var/lib/hirdir/files.before-restore -type f 2>&1 | wc -l)" \
        "0 1 0 3"
    check "pkg systemctl start hirdir" inside systemctl start hirdir.service
    if wait_ready; then
        pass "pkg hirdir answers again through nginx"
    else
        fail "pkg hirdir answers again through nginx (got $status)"
    fi
    api GET '/reference-files?limit=1'
    made="$status $(json_field total)"
    api GET '/regions?include_drafts=true&include_archived=true&limit=1000'
    expect "pkg and there is no reference and no Reference Land, for the checks that follow" \
        "$made $status $(json '[r["name"] for r in d["items"] if r["name"] == "Reference Land"]')" "200 0 200 []"
}
