# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- helpers --------------------------------------------------------------------------

section() { printf '\n== %s\n' "$*"; }
note() { printf 'note  %s\n' "$*"; }
pass() {
    printf 'PASS  %s\n' "$*"
    passes=$((passes + 1))
}
skip() {
    printf 'SKIP  %s\n' "$*"
    skips=$((skips + 1))
}
fail() {
    printf 'FAIL  %s\n' "$*"
    failures=$((failures + 1))
}

# check DESCRIPTION COMMAND...: pass when the command succeeds.
check() {
    local what=$1
    shift
    if "$@" >/dev/null 2>&1; then pass "$what"; else fail "$what"; fi
}

# expect DESCRIPTION GOT WANTED: pass when the two are equal, and show GOT when not.
expect() {
    if [ "$2" = "$3" ]; then pass "$1"; else fail "$1 (got '$2', wanted '$3')"; fi
}

contains() { case $1 in *"$2"*) return 0 ;; *) return 1 ;; esac; }

# inside [--fed] [--token] [--clean] COMMAND...: run a command in the container, as root.
#   --fed    the command gets the input of this script: a script for bash -s, or an access
#            code, which a command line would show to every user of the host
#   --token  HIRDIR_TOKEN is set to the token in $token. docker exec reads it from a file
#            that only this user can read. On its command line, every user of the host
#            would see it in ps
#   --clean  in the second container, which has never had hirdir: see reference_files
inside() {
    local into=$container options=(--env DEBIAN_FRONTEND=noninteractive)
    while :; do
        case $1 in
            --fed) options+=(--interactive) ;;
            --token)
                (umask 077 && printf 'HIRDIR_TOKEN=%s\n' "$token" >"$work/token.env")
                options+=(--env-file "$work/token.env")
                ;;
            --clean) into=$clean_container ;;
            *) break ;;
        esac
        shift
    done
    docker exec "${options[@]}" "$into" "$@"
}

# admin_code RELEASE CODE ARGUMENT...: run hirdir admin ARGUMENT... in the container with
# an access code of a person's choosing, CODE, given as hirdir RELEASE takes it. From
# 0.9.26 --access-code takes no value and the code goes on the input (P-382), so it is
# on no command line. A release before takes it only as the value of --access-code.
admin_code() {
    local release=$1 code=$2
    shift 2
    if dpkg --compare-versions "$release" ge 0.9.26; then
        printf '%s\n' "$code" | inside --fed hirdir admin "$@" --access-code
    else
        inside hirdir admin "$@" --access-code "$code"
    fi
}

# request METHOD PATH [curl options]: one request from the host through nginx. It sets
# $status, leaves the body in $work/body, and keeps the headers of every response of
# the run in $work/headers.all for the check that none of them set a cookie.
request() {
    local method=$1 path=$2
    shift 2
    status=$(curl --silent --insecure --max-time 20 --request "$method" \
        --dump-header "$work/headers" --output "$work/body" --write-out '%{http_code}' \
        "$@" "https://127.0.0.1:$port$path") || status=000
    if [ -s "$work/headers" ]; then
        cat "$work/headers" >>"$work/headers.all"
        responses=$((responses + 1))
    fi
}

# Send a request with the session token in $token. curl reads the header from a file that
# only this user can read. On its command line, every user of the host would see the token
# in ps.
authorized() {
    local method=$1 path=$2
    shift 2
    (umask 077 && printf 'Authorization: Bearer %s\n' "$token" >"$work/token.header")
    request "$method" "$path" --header "@$work/token.header" "$@"
}

# api METHOD PATH [JSON]: a request to the API under $prefix with the token in $token,
# and a JSON body when one is given. The body may hold an access code, so curl reads it
# from a file that only this user can read, as it reads the token. The pass that
# installs no nginx makes the same request inside the container, straight to the
# service: see local_api.
api() {
    local method=$1 path=$2
    shift 2
    if [ "$mode" = failed-upgrade ]; then
        local_api "$method" "$path" "$@"
    elif [ $# -gt 0 ]; then
        (umask 077 && printf '%s' "$1" >"$work/request.json")
        authorized "$method" "$prefix/api/v1$path" --header 'Content-Type: application/json' \
            --data-binary "@$work/request.json"
    else
        authorized "$method" "$prefix/api/v1$path"
    fi
}

# posted PATH FILE [TYPE]: POST a file as the body of a request to the API under $prefix,
# which is how an import is sent, and leave the answer as it came. PATH carries the
# query. The type is text/csv unless given. A large file has two minutes.
posted() {
    authorized POST "$prefix/api/v1$1" --header "Content-Type: ${3:-text/csv}" \
        --data-binary "@$2" --max-time 120
}

# send PATH FILE [TYPE]: what posted does, and where the file is sent to be previewed
# and is answered 202, the preview followed until it is worked: see followed.
send() {
    posted "$@"
    case $1 in /imports/preview*) followed ;; esac
}

# The most rows that a preview is worked in its request, from 0.9.19 (P-325). A file of
# more is stored as a job that is previewing, the answer is a 202, and the process of the
# background work previews it, as it applies an import. It is IN_PLACE_UP_TO of
# hirdir.io.imports, which a test in packaging/tests/ holds it to.
in_request_rows=100

# preview_status ROWS: what POST /imports/preview of the package under test answers a file
# of that many rows with: 202 from 0.9.19 where it has more than $in_request_rows, and
# 201 otherwise, as every release before it answers every file it previews.
preview_status() {
    if [ "$1" -gt "$in_request_rows" ] && dpkg --compare-versions "$version" ge 0.9.19; then
        echo 202
    else
        echo 201
    fi
}

# previewed_by HID [SECONDS]: look at an import job until it is no longer previewing, two
# minutes at the most unless SECONDS says otherwise. The body is then the job as it was
# last seen. Where it is still previewing by then, a note says how far it has got, and
# this fails.
previewed_by() {
    local hid=$1 most=${2:-120} began=$SECONDS
    while :; do
        api GET "/imports/$hid"
        [ "$(json_field status)" = previewing ] || return 0
        if [ $((SECONDS - began)) -ge "$most" ]; then
            note "the preview $hid is still previewing after $most s, at $(json_field rows_previewed) of $(json_field row_count) rows"
            return 1
        fi
        sleep 0.2
    done
}

# followed: where the last response is a 202 to a preview, a job of more than
# $in_request_rows rows that the process of the background work previews (P-325), wait
# for it with previewed_by and leave in $work/body what a preview worked in its request
# answers: the job as it ended, its first hundred rows, and the first items that a
# complete import would mark; so whatever reads the answer of a preview reads either
# alike. $status stays the 202, and the answer as it came, the job previewing with no
# rows, is kept in $work/begun.json. Any other answer is left as it is.
followed() {
    local hid
    [ "$status" = 202 ] || return 0
    cp "$work/body" "$work/begun.json"
    hid=$(json 'd["job"]["hid"]')
    previewed_by "$hid" || true
    cp "$work/body" "$work/followed-job.json"
    api GET "/imports/$hid/rows?limit=100"
    python3 -c '
import json, sys

job = json.load(open(sys.argv[1], encoding="utf-8"))
try:
    rows = json.load(open(sys.argv[2], encoding="utf-8")).get("items", [])
except (OSError, ValueError, AttributeError):
    rows = []
print(json.dumps({"job": job, "rows": rows, "not_reported_first": job.get("not_reported_first", [])}))' \
        "$work/followed-job.json" "$work/body" >"$work/followed.json" 2>&1 || true
    cp "$work/followed.json" "$work/body"
    status=202
}

# json_field KEY: the value of a top-level key of the JSON in $work/body. A string is
# printed as it is, anything else as JSON.
json_field() {
    python3 -c '
import json, sys
try:
    value = json.load(open(sys.argv[1], encoding="utf-8")).get(sys.argv[2])
except (OSError, ValueError, AttributeError):
    value = None
print(value if isinstance(value, str) else json.dumps(value, sort_keys=True))' "$work/body" "$1"
}

# json EXPRESSION: the value of a Python expression over the JSON in $work/body, which
# the expression calls d. A string is printed as it is, anything else as JSON.
json() {
    python3 -c '
import json, sys
try:
    d = json.load(open(sys.argv[1], encoding="utf-8"))
    value = eval(sys.argv[2])
except Exception as error:
    value = f"<{type(error).__name__}: {error}>"
print(value if isinstance(value, str) else json.dumps(value, sort_keys=True))' "$work/body" "$1"
}

# table EXPRESSION [FILE]: the value of a Python expression over a CSV file, which is the
# body of the last response when none is named. The expression calls the names of the
# columns head, and the rows, each a dict by column, rows.
table() {
    python3 -c '
import csv, json, sys
try:
    with open(sys.argv[2], encoding="utf-8", newline="") as source:
        reader = csv.DictReader(source)
        rows = list(reader)
        head = list(reader.fieldnames or [])
    value = eval(sys.argv[1])
except Exception as error:
    value = f"<{type(error).__name__}: {error}>"
print(value if isinstance(value, str) else json.dumps(value, sort_keys=True))' "$1" "${2:-$work/body}"
}

# job_counts: what the import job in the last response says: its status, how many rows
# it has, and how many of them create, update, find their record unchanged and are
# rejected. An apply answers with the job, and a preview with the job and its rows.
job_counts() {
    json '(lambda j: [j["status"], j["row_count"], j["created"], j["updated"], j["unchanged"], j["rejected"]])(d.get("job", d))'
}

# apply_job PATH [curl options]: POST the apply of a stored preview, which answers 202 at
# once while the server applies it in the background (D-185), then look at the job
# until it is no longer queued or applying, two minutes at the most. $status is the
# answer to the POST, and the body is the job as it ended, for job_counts to read. With
# curl options the POST goes through nginx with them, as `authorized` sends it.
apply_job() {
    local path=$1 begun hid looked=0
    shift
    if [ $# -gt 0 ]; then
        authorized POST "$prefix/api/v1$path" "$@"
    else
        api POST "$path"
    fi
    begun=$status
    hid=$(json_field hid)
    while [ "$begun" = 202 ] && [ "$looked" -lt 1200 ]; do
        case $(json_field status) in
        queued | applying) ;;
        *) break ;;
        esac
        sleep 0.1
        looked=$((looked + 1))
        api GET "/imports/$hid"
    done
    status=$begun
}

# keep NAME: keep the JSON of the last response for unchanged to compare with.
keep() { cp "$work/body" "$work/kept-$1.json"; }

# unchanged NAME [more | fields | "fields more"]: print "same" when every record kept
# under NAME is in the last response with the same HID and every field as it was, and
# no record was added. With "more", records may have been added. With "fields", a newer
# version may have given a record more fields, also inside a record it holds, such as
# the block of effective values, and inside each record of a list it holds, such as its
# addresses: every field that was there must still be there as it was. Both may be
# said, with a space between them. A third word names what is
# meant to have changed and is looked at by itself, each as HID.field, with a space
# between them: those fields are passed over. With "fields", one field of a block that
# the record holds is named as HID.field.field, as HID.effective.owner_hid is, and the
# rest of that block is compared. Otherwise print what differs. What was kept may be a
# list of records, a page of them, or one record by itself.
unchanged() {
    python3 -c '
import json, sys

def records(path):
    document = json.load(open(path, encoding="utf-8"))
    if isinstance(document, dict):
        return document["items"] if "items" in document else [document]
    return document

how = sys.argv[3].split()

def same(was, now, path):
    if "fields" in how and isinstance(was, dict) and isinstance(now, dict):
        return all(
            f"{path}.{key}" in meant or (key in now and same(value, now[key], f"{path}.{key}"))
            for key, value in was.items()
        )
    if "fields" in how and isinstance(was, list) and isinstance(now, list):
        return len(was) == len(now) and all(same(*pair, path) for pair in zip(was, now))
    return was == now

try:
    before = records(sys.argv[1])
    now = {record["hid"]: record for record in records(sys.argv[2])}
except Exception as error:
    print(f"<{type(error).__name__}: {error}>")
    sys.exit()
problems = []
meant = set(sys.argv[4].split())
if len(now) != len(before) and "more" not in how:
    problems.append(f"{len(now)} records where there were {len(before)}")
for record in before:
    hid = record["hid"]
    found = now.get(hid)
    if found is None:
        problems.append(hid + " is gone")
        continue
    changed = sorted(
        key
        for key, value in record.items()
        if f"{hid}.{key}" not in meant and (key not in found or not same(value, found[key], f"{hid}.{key}"))
    )
    if changed:
        problems.append(hid + " changed in " + ", ".join(changed))
print("; ".join(problems[:3]) if problems else "same")' "$work/kept-$1.json" "$work/body" "${2:-exact}" "${3:-}"
}

# The value of the header named $1 in the last response.
header() { tr -d '\r' <"$work/headers" | sed -n "s/^$1: //Ip" | tail -n 1; }

# events_of REQUEST: the audit events of one request, oldest first, each as its action
# and the kind of record it is of.
events_of() {
    api GET "/audit-events?request_id=$1&limit=200"
    json '[[e["action"], e["record_type"]] for e in reversed(d["items"])]'
}

# linked_kept KIND/HID: what a retirement of a contact or an operator says of the
# records linked to it, from 0.9.14, where each that is not retired is to be said
# (P-297): every one of them kept, which is what a retirement did before. KIND is
# users, contacts or operators. It prints the `linked` of the request, as JSON.
linked_kept() {
    api GET "/$1/linked"
    json '(lambda kind, hid: {name: said for name, said in {"user": "keep" if kind != "users" and d["user"] and d["user"]["record_status"] != "retired" else None, "contact": "keep" if kind != "contacts" and d["contact"] and d["contact"]["record_status"] != "retired" else None, "operators": [{"hid": o["hid"], "action": "keep"} for o in d["operators"] if o["record_status"] != "retired" and o["hid"] != hid]}.items() if said})(*"'"$1"'".split("/"))'
}

# sign_in_body USERNAME ACCESS_CODE: the JSON that asks for a session. python3 is given the
# access code on its input: on its command line, every user of the host would see it in ps.
sign_in_body() {
    printf '%s\n%s' "$1" "$2" | python3 -c '
import json, sys

username, code = sys.stdin.read().split("\n", 1)
print(json.dumps({"username": username, "access_code": code}))'
}

# sign_in USERNAME ACCESS_CODE: ask for a session through api, with no token. Sets $status
# and, on 200, $token. Otherwise $token is left as it was.
sign_in() {
    local body
    body=$(sign_in_body "$1" "$2")
    token="" api POST /auth/sign-in "$body"
    if [ "$status" = 200 ]; then token=$(json_field token); fi
}

# How many hours the session of the sign-in just made lasts, to one decimal place.
session_hours() {
    python3 -c '
import json, sys
from datetime import UTC, datetime

expires = datetime.fromisoformat(json.load(open(sys.argv[1], encoding="utf-8"))["expires_at"])
if expires.tzinfo is None:
    expires = expires.replace(tzinfo=UTC)
print(f"{(expires - datetime.now(UTC)).total_seconds() / 3600:.1f}")' "$work/body" 2>&1
}

# Wait until the health probe under $prefix answers 200, for at most 30 seconds.
wait_ready() {
    for _ in $(seq 30); do
        request GET "$prefix/api/v1/health/ready"
        if [ "$status" = 200 ]; then
            if wait_worker; then return 0; fi
            status="200 from the server, while hirdir-worker.service did not get under way"
            return 1
        fi
        sleep 1
    done
    return 1
}
