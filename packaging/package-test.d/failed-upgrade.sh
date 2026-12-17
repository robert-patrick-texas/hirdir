# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the pass whose migration fails --------------------------------------------------------

failed_upgrade() {
    local witness_code planted tables_before backup good_backup command body
    local schema_before snippet_before created database=/var/lib/hirdir/hirdir.db
    local cause cause_sql said cure cure_sql table events_then events_hids found

    section "the previous release, $previous_version, with an account in it"
    previous_package
    pair_said
    if ! apt_get update; then
        fail "pkg apt-get update succeeds"
        tail -n 20 "$work/apt.log"
    fi
    install_previous
    create_user upgrade-witness
    witness_code=$code
    check "pkg an Admin is created with $previous_version" test -n "$witness_code"
    body=$(sign_in_body upgrade-witness "$witness_code")
    wait_local_ready || true
    expect "pkg that Admin signs in" "$(local_status POST /api/v1/auth/sign-in "$body")" 200
    # The inventory that the upgrade pass makes, for the migration to fail over: it has
    # changed the tables of that inventory before it comes to what is in its way.
    token=""
    sign_in upgrade-witness "$witness_code"
    witness_inventory
    particular before
    witness_kept

    if ! migrating; then
        skip "pkg a migration that fails stops the upgrade: $version has no migration after revision $revision_before, the schema of $previous_version, so there is nothing that could fail and this pass tested no failure. It upgrades and goes back all the same, to see that going back needs no backup"
        without_migration "$body"
        return
    fi

    # The migration is made to fail by the database, not by the package, which is
    # installed exactly as it was built. Where the new version creates a table, the
    # table it creates last is already there. Where it creates none, or where the file
    # of the migration asks for it, a trigger refuses the last thing every migration
    # does, which is to write its revision into alembic_version, for the revision of the
    # new version alone: by then every migration of the upgrade has made every change it
    # makes, to the tables and to what they hold, the earlier ones of an upgrade that
    # runs several among it, and all of it has to be undone. A column of a name the migration adds would not do: SQLite
    # refuses it where the column is added to the table as it stands, and at the first
    # statement, with nothing to undo, and where the table is rebuilt the column is
    # taken over without a word.
    planted=""
    if [ "$fail_by" != trigger ]; then planted=$(migrations "$deb" created "$revision_before"); fi
    if [ -n "$planted" ]; then
        cause="a table named $planted, which the migration creates last, is put in its way"
        cause_sql="CREATE TABLE \"$planted\" (planted_by_package_test INTEGER)"
        said="table \"\?$planted\"\? already exists"
        cure="the table that was in the way is taken out"
        cure_sql="DROP TABLE \"$planted\""
    else
        cause="no migration of $version after revision $revision_before creates a table"
        if [ "$fail_by" = trigger ]; then cause="the file of the migration asks for it"; fi
        cause="$cause, so a trigger is put on alembic_version that refuses the new revision, $head: the last migration fails at its last statement, with everything else that the upgrade does done"
        cause_sql="CREATE TRIGGER planted_by_package_test BEFORE UPDATE ON alembic_version WHEN NEW.version_num = '$head' BEGIN SELECT RAISE(ABORT, 'refused by the trigger of the package test'); END"
        said="refused by the trigger of the package test"
        cure="the trigger that refused the revision is taken out"
        cure_sql="DROP TRIGGER planted_by_package_test"
    fi
    if sqlite_run "$cause_sql" >/dev/null 2>&1; then
        pass "pkg $cause"
    else
        fail "pkg $cause"
    fi
    expect "pkg $previous_version is not disturbed by it: hirdir admin check exits 0, and the service answers" \
        "$(inside hirdir admin check >/dev/null 2>&1 && echo checked) $(local_status GET /api/v1/health/ready)" "checked 200"
    tables_before=$(sqlite_value "$database" "SELECT count(*) FROM sqlite_master WHERE type = 'table'")
    events_then=$(sqlite_value "$database" 'SELECT count(*) FROM audit_events')
    schema_before=$(schema_sum "$database")
    snippet_before=$(inside sha256sum /etc/nginx/snippets/hirdir.conf 2>&1)
    settings_file >"$work/settings-before-failure.toml"

    section "the upgrade to $version, whose migration fails"
    if apt_get install /srv/debs/hirdir-new.deb; then
        fail "pkg apt reports that the upgrade failed (it reported success)"
    else
        pass "pkg apt reports that the upgrade failed"
    fi
    cp "$work/apt.log" "$work/failed.log"
    check "pkg the message says that the migration failed and the service was not started" \
        grep -qxF 'hirdir: the migration failed, and the service was not started.' "$work/failed.log"
    check "pkg and what stopped it is what was put in its way, and nothing else: the error of the database is in the output" \
        grep -q "$said" "$work/failed.log"
    backup=$(sed -n 's/^hirdir: the database as it was before the upgrade is at //p' "$work/failed.log")
    check "pkg the message names the backup of the database (${backup:-nothing})" test -n "$backup"
    check "pkg that backup exists" inside test -s "${backup:-/nonexistent}"
    expect "pkg the backup holds the schema as it was, at revision $revision_before" \
        "$(sqlite_value "${backup:-/nonexistent}" 'SELECT version_num FROM alembic_version')" "$revision_before"
    expect "pkg the backup holds the account" \
        "$(sqlite_value "${backup:-/nonexistent}" "SELECT count(*) FROM users WHERE username = 'upgrade-witness'")" 1
    for command in \
        "sudo apt install --allow-downgrades ./hirdir_${previous_version}_amd64.deb" \
        "sudo systemctl stop hirdir" \
        "sudo hirdir admin restore $backup" \
        "sudo systemctl start hirdir"; do
        check "pkg the message gives the way back: $command" \
            grep -qxF "hirdir:     $command" "$work/failed.log"
    done
    expect "pkg dpkg holds hirdir $version as not configured" \
        "$(inside dpkg-query -W -f "\${Version} \${Status}" hirdir 2>&1)" "$version install ok half-configured"
    expect "pkg the service was not started" "$(inside systemctl is-active hirdir.service 2>&1)" inactive
    if has_worker; then
        expect "pkg neither of its two units: the process of the background work is stopped too, and nothing of hirdir runs" \
            "$(units_are) $(inside pgrep -c -f '[h]irdir admin (serve|work)' 2>&1)" "inactive inactive 0"
    fi
    expect "pkg the database still says revision $revision_before" "$(revision_now)" "$revision_before"
    expect "pkg the failed migration was undone as a whole: the database has the tables it had, and none of the migration's" \
        "$(sqlite_value "$database" "SELECT count(*) FROM sqlite_master WHERE type = 'table'")" "$tables_before"
    expect "pkg and no table from before is changed: the schema is, statement for statement, as it was" \
        "$(schema_sum "$database")" "$schema_before"
    expect "pkg and the account is still in it" \
        "$(sqlite_value "$database" "SELECT count(*) FROM users WHERE username = 'upgrade-witness'")" 1
    expect "pkg and the audit trail holds the events it held, and none that the migration had written before it failed ($events_then)" \
        "$(sqlite_value "$database" 'SELECT count(*) FROM audit_events')" "$events_then"
    for table in $witness_tables; do
        expect "pkg the $table table, which the migration had its hands on before it failed, has the columns it had and no other" \
            "$(table_read "$table" columns)" "${columns_before[$table]}"
        expect "pkg and the indexes, uniquenesses and foreign keys it had" \
            "$(table_read "$table" keys)" "${keys_before[$table]}"
        expect "pkg and its rows, each as it was (${rows_before[$table]})" \
            "$(table_rows "$table" "$(columns_then "$table")")" "${rows_before[$table]}"
    done
    expect "pkg the upgrade that stopped left the nginx snippet as $previous_version had it" \
        "$(inside sha256sum /etc/nginx/snippets/hirdir.conf 2>&1)" "$snippet_before"
    expect "pkg and the settings file as it was" \
        "$(settings_kept "$work/settings-before-failure.toml")" "kept same"

    section "the way back that the message gives"
    if apt_get install --allow-downgrades /srv/debs/hirdir-previous.deb; then
        pass "pkg apt install --allow-downgrades puts $previous_version back"
    else
        fail "pkg apt install --allow-downgrades puts $previous_version back"
        tail -n 20 "$work/apt.log"
    fi
    expect "pkg dpkg holds hirdir $previous_version as installed" \
        "$(inside dpkg-query -W -f "\${Version} \${Status}" hirdir 2>&1)" "$previous_version install ok installed"
    gone_back_worker
    check "pkg systemctl stop hirdir succeeds" inside systemctl stop hirdir.service
    check "pkg hirdir admin restore BACKUP succeeds" inside hirdir admin restore "${backup:-/nonexistent}"
    check "pkg systemctl start hirdir succeeds" inside systemctl start hirdir.service
    expect "pkg the database has the tables it had before the upgrade was tried, and no more" \
        "$(sqlite_value "$database" "SELECT count(*) FROM sqlite_master WHERE type = 'table'")" "$tables_before"
    check "pkg hirdir admin check of $previous_version exits 0" inside hirdir admin check
    if wait_local_ready; then
        pass "pkg $previous_version serves again"
    else
        fail "pkg $previous_version serves again"
    fi
    expect "pkg the Admin signs in with the access code from before" \
        "$(local_status POST /api/v1/auth/sign-in "$body")" 200
    witness_carried exact "with $previous_version back and the backup restored,"

    section "the upgrade again, with its cause put right"
    check "pkg $cure" sqlite_run "$cure_sql"
    events_then=$(table_rows audit_events "$(table_columns audit_events)")
    events_hids=$(table_read audit_events hids)
    upgrade_days=$(date -u +%F)
    if apt_get install /srv/debs/hirdir-new.deb; then
        upgrade_days="$upgrade_days $(date -u +%F)"
        pass "pkg apt upgrades hirdir $previous_version to $version"
    else
        fail "pkg apt upgrades hirdir $previous_version to $version"
        tail -n 30 "$work/apt.log"
    fi
    # Read before anything is asked of the new version: a sign-in is an event too.
    if [ -n "$writes_no_event$upgrade_events" ]; then no_event_written "$events_then" "$events_hids"; fi
    good_backup=$(sed -n 's/^hirdir: the database as it was before this upgrade is kept at //p' "$work/apt.log")
    expect "pkg dpkg holds hirdir $version as installed" \
        "$(inside dpkg-query -W -f "\${Version} \${Status}" hirdir 2>&1)" "$version install ok installed"
    expect "pkg the schema is at revision $head" "$(revision_now)" "$head"
    check "pkg hirdir admin check exits 0" inside hirdir admin check
    created=$(migrations "$deb" tables "$revision_before")
    if [ -n "$created" ]; then
        expect "pkg every table that the migration creates is there now ($created)" "$(tables_there "$created")" "$created"
        if [ -z "$planted" ]; then
            expect "pkg and nothing of the trigger is left" \
                "$(sqlite_value "$database" "SELECT count(*) FROM sqlite_master WHERE type = 'trigger'")" 0
        fi
    else
        expect "pkg the migration creates no table: the database has the tables it had, and nothing of the trigger is left" \
            "$(sqlite_value "$database" "SELECT count(*) FROM sqlite_master WHERE type = 'table'") $(sqlite_value "$database" "SELECT count(*) FROM sqlite_master WHERE type = 'trigger'")" \
            "$tables_before 0"
    fi
    # No nginx is installed in this pass. The snippet is written all the same, for the
    # day there is one.
    expect "pkg the nginx snippet is the one $version ships, though no nginx is installed" \
        "$(snippet_body | sha256sum)" "$(shipped_snippet "$deb" | grep -v '# prefix$' | sha256sum)"
    if wait_local_ready; then
        pass "pkg $version serves"
    else
        fail "pkg $version serves"
    fi
    upgraded_units
    expect "pkg the Admin signs in with the access code from before" \
        "$(local_status POST /api/v1/auth/sign-in "$body")" 200
    witness_carried fields "after the upgrade that went through,"
    tables_carried "after the upgrade that went through," migrated

    # The settings file, which nobody edited in this pass, as the upgrade pass has one
    # that the operator edited: every line of it stays, and the settings of the new
    # version that it lacks are put in, each at the end of its table. A line that only
    # says more of a setting the file has is not put in.
    new_settings >"$work/new-settings.txt"
    found=$(settings_kept "$work/settings-before-failure.toml")
    if [ -s "$work/new-settings.txt" ]; then
        expect "pkg the settings file, which nobody edited, holds every line it had, each as it was and in its order, and among them every setting that $version has and $previous_version had not ($(cut -f1 "$work/new-settings.txt" | xargs))" \
            "$found $(cut -f2 "$work/new-settings.txt" | grep -cvxF -f "$work/settings-now.toml" || true)" "kept more 0"
    else
        expect "pkg the settings file, which nobody edited, is as $previous_version wrote it: $version has no setting that it had not" \
            "$found" "kept same"
    fi
    expect "pkg and hirdir-setup --settings finds nothing to change in it" \
        "$(inside hirdir-setup --settings --yes 2>&1)" \
        "Nothing to change: /etc/hirdir/config.toml has every setting of this version of hirdir."

    # The way docs/install.md gives under "Going back to the release before". The first
    # step is the older package meeting a database it cannot read: it must stop there.
    section "going back from $version to $previous_version after a good upgrade"
    if apt_get install --allow-downgrades /srv/debs/hirdir-previous.deb; then
        fail "pkg $previous_version stops at the database that $version has changed (it went on)"
    else
        pass "pkg $previous_version stops at the database that $version has changed"
    fi
    expect "pkg and leaves that database as it is, at revision $head" \
        "$(sqlite_value /var/lib/hirdir/hirdir.db 'SELECT version_num FROM alembic_version')" "$head"
    expect "pkg the service is not running" "$(inside systemctl is-active hirdir.service 2>&1)" inactive
    check "pkg hirdir admin restore of the backup that the upgrade took succeeds (${good_backup:-no backup})" \
        inside hirdir admin restore "${good_backup:-/nonexistent}"
    check "pkg dpkg --configure hirdir succeeds" inside dpkg --configure hirdir
    expect "pkg dpkg holds hirdir $previous_version as installed" \
        "$(inside dpkg-query -W -f "\${Version} \${Status}" hirdir 2>&1)" "$previous_version install ok installed"
    gone_back_worker
    # The older package takes the nginx snippet for its conffile again. dpkg must not
    # ask about it: there is nobody to answer, and the installation would stop there.
    expect "pkg dpkg kept the nginx snippet that $version wrote, and left no second copy of it" \
        "$(snippet_body | sha256sum) $(inside ls /etc/nginx/snippets 2>&1 | grep -c '\.dpkg-')" \
        "$(shipped_snippet "$deb" | grep -v '# prefix$' | sha256sum) 0"
    expect "pkg the schema is at revision $revision_before again" "$(revision_now)" "$revision_before"
    if wait_local_ready; then
        pass "pkg $previous_version serves again"
    else
        fail "pkg $previous_version serves again"
    fi
    expect "pkg the Admin signs in with the access code from before" \
        "$(local_status POST /api/v1/auth/sign-in "$body")" 200
    witness_carried exact "gone back to $previous_version from the good upgrade,"
    if apt_get purge hirdir; then
        pass "pkg the package purges"
    else
        fail "pkg the package purges"
        tail -n 20 "$work/apt.log"
    fi
}

# without_migration SIGN_IN_BODY: what the failed-upgrade pass does for a release that
# has no migration, once it has said in its SKIP line that no failure was tested. It
# upgrades, with no nginx installed, and goes back. The schema is the same on both
# sides, so the older package reads the database as the newer one leaves it: going back
# is installing the older package again, with nothing to restore, and what was entered
# since the upgrade stays.
# gone_back_worker: once the previous release is installed again in place of the new
# version. Where the new version has the unit of the background work and the previous
# release has not, nothing of it may be left: the previous release's own scripts stop
# the server alone, and know nothing of what enabled the unit. Where both have it, it
# is the previous release's unit by then, and what is asked of it is asked elsewhere.
gone_back_worker() {
    ships_worker "$deb" || return 0
    if ships_worker "$previous"; then return 0; fi
    expect "pkg going back to $previous_version, which has no unit of the background work, leaves nothing of it: no process, no unit, nothing that enabled it" \
        "$(worker_left)" nothing
}

without_migration() {
    local body=$1 backup database=/var/lib/hirdir/hirdir.db schema_before events_before events_hids

    section "the upgrade to $version, which has no migration"
    schema_before=$(schema_sum "$database")
    events_before=$(table_rows audit_events "$(table_columns audit_events)")
    events_hids=$(table_read audit_events hids)
    if apt_get install /srv/debs/hirdir-new.deb; then
        pass "pkg apt upgrades hirdir $previous_version to $version"
    else
        fail "pkg apt upgrades hirdir $previous_version to $version"
        tail -n 30 "$work/apt.log"
    fi
    backup=$(sed -n 's/^hirdir: the database as it was before this upgrade is kept at //p' "$work/apt.log")
    expect "pkg dpkg holds hirdir $version as installed" \
        "$(inside dpkg-query -W -f "\${Version} \${Status}" hirdir 2>&1)" "$version install ok installed"
    check "pkg the upgrade kept a backup of the database all the same, and says where (${backup:-nowhere})" \
        inside test -s "${backup:-/nonexistent}"
    expect "pkg the schema is at revision $head, as it was, and is the same statement for statement" \
        "$(revision_now) $(schema_sum "$database")" "$revision_before $schema_before"
    no_event_written "$events_before" "$events_hids"
    check "pkg hirdir admin check exits 0" inside hirdir admin check
    if wait_local_ready; then
        pass "pkg $version serves"
    else
        fail "pkg $version serves"
    fi
    upgraded_units
    expect "pkg the Admin signs in with the access code from before" \
        "$(local_status POST /api/v1/auth/sign-in "$body")" 200
    tables_carried "after the upgrade,"
    witness_carried fields "after the upgrade,"
    # Something that is no part of the inventory, so that its tables stay as they were.
    api POST /user-groups '{"name": "Entered since the upgrade"}'
    expect "pkg a user group is entered with $version" "$status" 201

    # What docs/install.md says of going back from a release that changed no schema.
    section "going back from $version to $previous_version, with no migration between them"
    if apt_get install --allow-downgrades /srv/debs/hirdir-previous.deb; then
        pass "pkg apt install --allow-downgrades puts $previous_version back, and it does not stop at the database: there is nothing in it that $previous_version cannot read"
    else
        fail "pkg apt install --allow-downgrades puts $previous_version back, and it does not stop at the database: there is nothing in it that $previous_version cannot read"
        tail -n 20 "$work/apt.log"
    fi
    expect "pkg dpkg holds hirdir $previous_version as installed, and the service runs" \
        "$(inside dpkg-query -W -f "\${Version} \${Status}" hirdir 2>&1) $(inside systemctl is-active hirdir.service 2>&1)" \
        "$previous_version install ok installed active"
    gone_back_worker
    expect "pkg the schema is at revision $revision_before still, the same statement for statement" \
        "$(revision_now) $(schema_sum "$database")" "$revision_before $schema_before"
    check "pkg hirdir admin check of $previous_version exits 0" inside hirdir admin check
    if wait_local_ready; then
        pass "pkg $previous_version serves again, with no backup put back"
    else
        fail "pkg $previous_version serves again, with no backup put back"
    fi
    expect "pkg the Admin signs in with the access code from before" \
        "$(local_status POST /api/v1/auth/sign-in "$body")" 200
    tables_carried "gone back to $previous_version,"
    witness_carried exact "gone back to $previous_version,"
    api GET /user-groups
    expect "pkg and what was entered with $version is still there: nothing was restored" \
        "$status $(json 'sum(g["name"] == "Entered since the upgrade" for g in d)')" "200 1"
    if apt_get purge hirdir; then
        pass "pkg the package purges"
    else
        fail "pkg the package purges"
        tail -n 20 "$work/apt.log"
    fi
}

# upgraded_units: once an upgrade has gone through and the server answers. Where the
# new version has the unit of the background work, the upgrade leaves it enabled and
# running beside the server, whether the previous release had such a unit or not.
upgraded_units() {
    ships_worker "$deb" || return 0
    local had="as it was with $previous_version"
    if ! ships_worker "$previous"; then
        had="which $previous_version did not have: the upgrade installed it, enabled it and started it with the server"
    fi
    expect "pkg after the upgrade both units of the service are enabled and running, hirdir.service and hirdir-worker.service, $had" \
        "$(inside systemctl is-enabled hirdir.service 2>&1) $(inside systemctl is-enabled hirdir-worker.service 2>&1) $(units_are)" \
        "enabled enabled active active"
    expect "pkg and the process of the background work has said that it is under way" \
        "$(worker_under_way && echo yes || echo no)" yes
}
