# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- what one upgrade alone has ------------------------------------------------------------

# Everything else in the two upgrade passes is what every upgrade must show. What only
# one migration has, or only one release, is in a file of its own in
# packaging/package-test.d/:
#
#   migration-REVISION.sh   read when the upgrade runs that migration: its revision is
#                           after the schema of the previous release, and the new
#                           version has it
#   release-VERSION.sh      read when the upgrade crosses that release: the previous
#                           release is older than it, and the new version is not. For a
#                           release that says or reads differently, with no migration,
#                           something that it holds as before. Most releases have none
#
# Such a file says what it has to say in up to three functions. They are named for its
# revision, as before_0006 is, or for its version with _ for each dot, as before_0_4_2
# is. Any of them may be left out.
#
#   before_KEY        runs with the previous release serving, when the inventory is
#                     made and before it is kept. It makes what the migration could
#                     harm, or is meant to change, through the API of the previous
#                     release, and says what is meant to change, in the names below
#   changed_KEY WHEN  runs with the new version serving, each time the inventory has
#                     been compared with what was kept. It looks, by itself, at what
#                     was left out of that comparison by name, and at what the
#                     migration puts into what it creates. It changes nothing. WHEN
#                     begins its lines
#   after_KEY         runs in the upgrade pass alone, last of what is asked of the
#                     inventory. It tries what is new on what was carried over, and
#                     may write
#
# What a file says is meant to change, so that the comparison passes over it by name:
#
#   meant[LIST]          fields of records, each as HID.field, with a space before each,
#                        or as HID.field.field for one field of a block that the
#                        record holds. LIST is items, device-groups, members,
#                        networks, addresses, owners, choices, users, the name of a
#                        list that came after the groups, or stack, which is the first
#                        stack read by itself. users is compared in the upgrade pass
#                        alone, before anything is asked of the inventory
#   may_add[NAME]        set when the new version may add records to that list, or
#                        rows to the table of that name: choices is both
#   rows_apart[TABLE]    the HIDs of the rows of a table that are meant to change, with
#                        a comma between them
#   new_columns[TABLE]   the columns that the migration adds to a table, as table_read
#                        columns prints them, one on a line
#   altered_columns[TABLE]
#                        the columns that it declares otherwise, each in its place, such
#                        as one that may now be blank, as table_read columns prints them
#                        afterwards, one on a line
#   gone_columns[TABLE]  the names of the columns that it drops from a table, with a
#                        space between them: they must be gone, and the rows are
#                        compared in the columns that are left
#   renamed_columns[TABLE]
#                        the columns that it renames, each as its name before and its
#                        name after with a space between them, one on a line: each
#                        must be in its place under its new name, declared as it was,
#                        and the rows are compared with what each held under its old
#                        one
#   new_keys[TABLE]      the indexes and foreign keys that it adds, as table_read keys
#                        prints them, one on a line
#   gone_keys[TABLE]     the indexes, uniquenesses and foreign keys that it drops, as
#                        table_read keys printed them before, one on a line: they must
#                        be gone
#   more_tables          tables that hold what a site made and are no part of the
#                        inventory, which the migration changes, such as its import jobs,
#                        with a space between them: they are read from the database
#                        file, kept and compared as the tables of the inventory are.
#                        Never kept_answers, which from 0.9.11 holds nothing that a
#                        site made: the second process writes its rows by itself as
#                        the upgrade starts it, and a comparison would take them for
#                        something the upgrade changed
#   counted_view         the view of the items that must be counted as before, as a
#                        query with its question mark, where the migration is meant to
#                        change how some are counted. Empty, it is all of them
#   writes_no_event=yes  the migration writes no audit event: the audit trail must
#                        then hold the events it held and no other when the upgrade
#                        is done, as after an upgrade with no migration
#   upgrade_events=ID    the migration writes audit events, each with this request
#                        ID: the audit trail must then hold, when the upgrade is done,
#                        the events it held and beside them those and no other, which
#                        the file looks at by itself
#   fail_by=trigger      make the migration fail by the trigger on alembic_version
#                        though it creates a table: for a migration that creates its
#                        tables before it changes those that hold a site's records
#   tidied[FILE]=N       for a release whose input formats write what an earlier one
#                        held in another form: N records of that table, exported by the
#                        new version and loaded back, are each an update of the fields
#                        that a format writes otherwise, each change with as_in_file,
#                        where every other row is unchanged. The file looks at them by
#                        itself, and unsets this once it has tidied them
#
# The tables that a migration creates are read from the package and are not named. A
# file may also set, as it is read, what the inventory is to expect of the previous
# release where that differs from every release since: see $zoneless_moment and
# $witness_weight. Its first function adds to $users_made each user that it makes
# beside the accounts of the pass, and to $groups_made and $grants_made each user group
# and each grant of a role.
#
# A migration that has no file is given what every upgrade is given, and a SKIP line
# that says so, in both passes. Nobody has then said what it adds, so what was there
# must be as it was, and what is there beside it, columns, rows or records, is let be
# until its file names it. Its file is then still to be written, or to be made with
# nothing in it but the reason why it needs nothing.
particulars_dir=packaging/package-test.d
particulars=()
particular_files=()
unwritten=""
declare -A meant=() may_add=() rows_apart=() new_columns=() altered_columns=() gone_columns=() renamed_columns=() new_keys=() gone_keys=() tidied=()
more_tables=""
counted_view=""
writes_no_event=""
upgrade_events=""
fail_by=""
# The days, in UTC, that the upgrade which went through began and ended on.
upgrade_days=""

# also NAME TABLE LINES: put LINES after what the files of the earlier migrations of the
# upgrade have said of a table in new_columns, altered_columns, renamed_columns, new_keys
# or gone_keys, which NAME is, so that an upgrade that runs two migrations, each with its
# file, is told of both:
#   also new_columns items 'do_not_renew BOOLEAN NULL -'
also() {
    local -n said=$1
    said[$2]="${said[$2]:+${said[$2]}$'\n'}$3"
}

# Read the files of the migrations that the upgrade runs, and of the releases it crosses.
load_particulars() {
    local revision file found
    for revision in $crossed; do
        file=$particulars_dir/migration-$revision.sh
        if [ -f "$file" ]; then
            # shellcheck source=/dev/null
            . "$file"
            particulars+=("$revision")
            particular_files+=("$file")
        else
            unwritten="${unwritten:+$unwritten }$revision"
        fi
    done
    for file in $(printf '%s\n' "$particulars_dir"/release-*.sh | sort -V); do
        [ -f "$file" ] || continue
        found=${file##*/release-}
        found=${found%.sh}
        if dpkg --compare-versions "$previous_version" lt "$found" &&
            dpkg --compare-versions "$found" le "$version"; then
            # shellcheck source=/dev/null
            . "$file"
            particulars+=("${found//./_}")
            particular_files+=("$file")
        fi
    done
}

# particular WHAT [ARGUMENT...]: run the function WHAT_KEY of every file that was read
# and has one.
particular() {
    local what=$1 key
    shift
    for key in "${particulars[@]}"; do
        if declare -F "${what}_$key" >/dev/null; then "${what}_$key" "$@"; fi
    done
}

# What the pass was told of the pair, and what it read for it.
pair_said() {
    local file revision
    note "hirdir $previous_version has its schema at revision $previous_head, and $version at $head: the upgrade runs $crossing"
    if [ "$version" != "$tree_version" ]; then
        note "the package under test is hirdir $version, which DEB names, and this tree is $tree_version"
    fi
    for file in "${particular_files[@]}"; do
        note "read for this pair: $file"
    done
    for revision in $unwritten; do
        skip "pkg what migration $revision alone has: there is no $particulars_dir/migration-$revision.sh, so this pass shows of that migration what every upgrade must show, and nothing of what it alone is meant to change or to create"
    done
}

# previous_at REVISION: whether the schema of the previous release is at that revision
# or at a later one. The inventory is made through the API of the previous release, and
# each part of it that a release before some revision could not store, or would have
# refused, is made only where this says that the previous release has it.
previous_at() { [[ ! $previous_head < $1 ]]; }

# package_at REVISION: whether the schema of the package under test, $head, is at that
# revision or at a later one, for what the fresh pass asks of a release from then on.
package_at() { [[ ! $head < $1 ]]; }

# tables_there "NAME ...": those of the tables named that the database has, in order.
tables_there() {
    local name found=""
    for name in $1; do
        found="${found:+$found }$(sqlite_value /var/lib/hirdir/hirdir.db "SELECT name FROM sqlite_master WHERE type = 'table' AND name = '$name'")"
    done
    printf '%s' "$found"
}
