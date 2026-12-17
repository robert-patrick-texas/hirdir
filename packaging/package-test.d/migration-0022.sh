# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # Read by packaging/package-test.sh, whose names these are.
#
# Migration 0022, which comes with hirdir 0.9.26: an index on the status of import jobs
# (P-379).
#
# packaging/package-test.sh reads this file when the upgrade it tests runs the
# migration, and calls the three functions below: see "what one upgrade alone has"
# there. The previous release is then at revision 0021: the process of the background
# work finds the next job, and a job that waits counts the jobs ahead of it, by reading
# every job kept. P-306: the upgrade to 0.9.26 is tested from 0.9.25 alone, so this file
# talks to that release in its own API, and asks of nothing older.
#
# The migration adds one index to import_jobs, import_jobs_status on status, as
# import_jobs_created_at is on created_at. It creates no table, so the pass whose
# migration fails puts the trigger on alembic_version in its way, which refuses this
# revision once the index is made, and all of it has to be undone. No job is changed, nor
# any row of one, nor any record, and no audit event is written. Going back is by the
# backup the upgrade took. docs/install.md says all of it under "From 0.9.25 to 0.9.26",
# and what is said there is what is looked for here.
writes_no_event=yes
# The import jobs and their rows are a site's own and no part of the inventory: their two
# tables are kept and compared as the inventory's tables are, every job and every row as
# it was, and the keys of the jobs with the index beside those they had. A file of an
# earlier migration may have named them. The upgrade pass previews a file of its own on
# the new version before it compares them, which is a job and rows beside those that
# were kept.
case " $more_tables " in *" import_jobs "*) ;; *) more_tables="${more_tables:+$more_tables }import_jobs" ;; esac
case " $more_tables " in *" import_rows "*) ;; *) more_tables="${more_tables:+$more_tables }import_rows" ;; esac
may_add[import_jobs]=yes
may_add[import_rows]=yes
also new_keys import_jobs 'index import_jobs_status on status unique=0 origin=c partial=0'

# Set by before_0022 where the previous release holds what this file makes.
noted_0022=""
# How many rows the file of the jobs has.
rows_0022=2
# The jobs that before_0022 makes, by what each is: waits, a file that the previous
# release previewed and that waits to be applied; and applied, the same file, previewed
# and applied.
declare -gA jobs_0022=()

# backup_0022: the backup that the upgrade took, as its log names it.
backup_0022() { sed -n 's/^hirdir: the database as it was before this upgrade is kept at //p' "$work/apt.log"; }

# What the migration could harm, made with the previous release: two import jobs, one that
# waits to be applied and one that is done. Each is a file of the first states that every
# inventory holds, exported by the previous release, so that no row of either changes a
# record.
before_0022() {
    local made name
    previous_at 0021 || return 0
    noted_0022=yes

    api POST /exports "$(whole_body states json)"
    made=$status
    python3 -c '
import json, sys

document = json.load(open(sys.argv[1], encoding="utf-8"))
document["records"] = document["records"][: int(sys.argv[2])]
with open(sys.argv[3], "w", encoding="utf-8") as out:
    json.dump(document, out)' "$work/body" "$rows_0022" "$work/states-0022.json"
    for name in waits applied; do
        api POST '/imports/preview?file_name=states-0022.json' "$(cat "$work/states-0022.json")"
        made="$made $status $(job_counts)"
        jobs_0022[$name]=$(json 'd["job"]["hid"]')
    done
    apply_job "/imports/${jobs_0022[applied]}/apply"
    made="$made $status $(job_counts)"
    expect "pkg $previous_version previews a file of $rows_0022 of its states twice, every row unchanged, and applies one of the two: the other waits to be applied" \
        "$made" \
        "200 201 [\"previewed\", $rows_0022, 0, 0, $rows_0022, 0] 201 [\"previewed\", $rows_0022, 0, 0, $rows_0022, 0] 202 [\"applied\", $rows_0022, 0, 0, $rows_0022, 0]"
}

# What the migration made, looked at by itself with the new version serving. It changes
# nothing. The index itself is looked for by tables_carried, from new_keys above.
changed_0022() {
    local when=$1 backup made
    [ -n "$noted_0022" ] || return 0
    backup=$(backup_0022)

    # The backup that the upgrade took is the way back.
    expect "pkg $when the backup that the upgrade took holds the two import jobs from before, and no index import_jobs_status, so going back to $previous_version is by that backup (${backup:-no backup})" \
        "$(sqlite_value "${backup:-/nonexistent}" "SELECT count(*) FROM sqlite_master WHERE type = 'index' AND name = 'import_jobs_status'") $(sqlite_value "${backup:-/nonexistent}" "SELECT count(*) FROM import_jobs WHERE hid IN ('${jobs_0022[waits]}', '${jobs_0022[applied]}')")" \
        "0 2"

    # And by the API: each with the status it had, and the one that waits with its rows.
    api GET "/imports/${jobs_0022[waits]}"
    made="$status $(json '[d["status"], d["row_count"]]')"
    api GET "/imports/${jobs_0022[applied]}"
    made="$made $status $(json '[d["status"], d["row_count"]]')"
    api GET "/imports/${jobs_0022[waits]}/rows?limit=1"
    made="$made $status $(json_field total)"
    expect "pkg $when each import job from before is as it was: the one that waits, previewed, with its $rows_0022 rows listed, and the one that was applied, applied" \
        "$made" \
        "200 [\"previewed\", $rows_0022] 200 [\"applied\", $rows_0022] 200 $rows_0022"
}

# What is asked of what was carried over, last: the job that waited is applied by the
# process of the background work, which finds it by the index.
after_0022() {
    [ -n "$noted_0022" ] || return 0

    apply_job "/imports/${jobs_0022[waits]}/apply"
    expect "pkg after the upgrade, the import job that $previous_version previewed and that waited is applied by $version, every row unchanged" \
        "$status $(job_counts)" "202 [\"applied\", $rows_0022, 0, 0, $rows_0022, 0]"
}
