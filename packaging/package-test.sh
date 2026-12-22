#!/bin/bash
# shellcheck source-path=SCRIPTDIR/..  # The sections below are read from packaging/package-test.d/.
# Install the package in a clean Ubuntu 26.04 container that runs systemd, and exercise
# it through nginx over HTTPS under a URL prefix. "make package-test" runs this, and
# "make e2e" runs it with --e2e. It needs docker, curl, python3, make and dpkg-deb on
# the host.
#
# Usage: packaging/package-test.sh [--e2e] [--upgrade | --upgrade-alone | --failed-upgrade | --fresh | --browser-check]
#
# There are four passes, each in a container of its own. With none named, all four run:
# the first three side by side when the host has cores and memory free for it and one
# after another when it has not, and the short browser check by itself after them; and a
# summary of them all ends the run. A release runs them one after another, each named
# (docs/release-process.md).
#
#   --upgrade          install the previous release, put accounts, a group, a role grant,
#                      a service token, audit events, an inventory and a changed
#                      configuration into it, upgrade it with apt, and see that all of
#                      it is still there and still works, under the prefix it had; then
#                      everything the fresh pass does. The inventory is made for what an
#                      upgrade could harm, of everything the previous release can
#                      store: items with every kind of value between them, minor items,
#                      stacks, clusters, a controller domain, their members, a
#                      replacement, conditions, what is observed and when, addresses,
#                      and choices of the site's own; from 0.5.0 places, contacts and
#                      operators, with items and a stack among them; from 0.6.0
#                      agreements, contracts, coverage, purchases, external systems,
#                      registrations and capacity lines; from 0.7.0 the contacts of
#                      contracts, the flag not to renew, renewals with their members,
#                      lines that are not tracked, a line that multiplies, the record
#                      of the capacity balance, links and the renewal alert seen; from
#                      0.8.0 circuits of each shape with their carriers, cost lines,
#                      devices and contacts, the contacts of a carrier, a circuit
#                      group, the weights of places and the six weights set; from 0.9.20
#                      a linked system with the ID of a site in it, how a model is
#                      recognized, what was seen of the hardware of an item and of a stack,
#                      and a second segment and an interface of a circuit; and every
#                      table of what was carried over is exported whole by the new
#                      version and previewed back as nothing to change
#   --failed-upgrade   install the previous release, with the same inventory, and make
#                      the migration of the new one fail, in the database: by a table in
#                      the way of one it creates, or, where it creates none, by a
#                      trigger that refuses the new revision once everything else is
#                      done. The upgrade must stop, name the backup and leave the
#                      inventory as it was, and the way back that its message gives
#                      must work. A release with no migration has nothing that could
#                      fail: the pass says so in a SKIP line, upgrades, and goes back by
#                      installing the older package alone
#   --upgrade-alone    the upgrade pass up to where it goes on to what the fresh pass
#                      does, and no further. For work on the upgrade passes, and for a
#                      pair of older releases, whose package cannot do what the fresh
#                      pass asks of this tree's. It says in a SKIP line what it left out,
#                      and is not the release check
#   --fresh            install on a system that never had hirdir, as a new installation
#                      does, and exercise it: the examples imported and exported through
#                      nginx, minor items, a stack, a replacement and addresses made
#                      beside them, condition, observation and health, a cluster counted
#                      in its three ways, regions, sites, locations and contacts with what
#                      a place has in force, a site moved, an item with an owner outside
#                      the team, operators, deliveries to a street address, planned
#                      locations and a site made active, what a group gives its members,
#                      contracts and what they cover, a purchase received, a stack
#                      registered, a draft site and an archived item, from 0.9.20 the
#                      levels of an external system, the box that registers a switch and
#                      a stack, the bundle that another tool reads, through nginx and by
#                      the command line, and what such a tool reports, every table exported
#                      whole, at once as a zip and one by one, an empty one as its
#                      template, and previewed back as nothing to change, a person made a
#                      user, a contact and an operator in one request, the gaps of the
#                      users, the colours and the users as a file, a person's own
#                      profile and access code, an account retired and brought
#                      back and a person retired together, an account with no role
#                      refused and the access codes that the server makes, hirdir admin
#                      create-user refusing a person with no role unless --no-role, the
#                      kind of each account and an agent answerable to a person, held to
#                      that person's role, never Admin and handed over when that person is
#                      retired, and each role of a user with where it comes from, the
#                      lists of countries and states as the package loads them, reference files
#                      uploaded and downloaded through nginx and a backup of them restored
#                      on a second, clean host, then the inventory made by hand, and the
#                      capacity balance of the worked example; and, where the package has
#                      the unit of the background work, the two units of the service: an
#                      import applied by the second process, the server answering alone
#                      while that unit is stopped, from 0.9.19 a preview of more than a
#                      hundred rows waiting for it, and a stop, a start and a restart of
#                      hirdir acting on both; and, where the second process keeps the long
#                      reports in the database, that it works them out by itself, again
#                      after a change when the setting says and not with the setting at 0,
#                      that the server answers a long report without it, and that a reset
#                      clears what is kept and a restore brings it back
#   --browser-check    the short browser check through nginx (P-305, P-309): install on
#                      a system that never had hirdir, behind nginx under /hirdir/, as
#                      the fresh pass does, and run in a browser what only the
#                      installed package can get wrong, which curl does not see: signing
#                      in under the prefix, a list, a download, and a page reached by its
#                      address, reloaded and opened afresh; the scenarios of
#                      web/e2e/browser-check.spec.ts, each with a line of its own. About
#                      two minutes, where --e2e takes about fifty
#   --e2e              in the fresh pass, also run every browser scenario of web/
#                      against the container (npm --prefix web run e2e). The browser,
#                      for this and for --browser-check, runs in Playwright's container
#                      image unless E2E_HOST_BROWSER=1 asks for the host's, or
#                      PW_TEST_CONNECT_WS_ENDPOINT names one.
# Environment:
#   DEB            the package to test (default: dist/hirdir_<version>_amd64.deb, for
#                  the version of this tree). The version that is tested is read from
#                  the package.
#   PREVIOUS_DEB   the package of the previous release, for the two upgrade passes.
#                  Left out, it is the hirdir_*_amd64.deb beside DEB with the highest
#                  version below the one being tested.
#
# When no previous package is found, the two upgrade passes are skipped and the run
# says so with a SKIP line that names what was not tested and how to test it. The
# fresh install is tested all the same. --fresh alone asks for just that.
#
# The two upgrade passes are written for no pair of releases. They read from the two
# packages which versions they are and which revision the migrations of each end at,
# and so whether there is a migration between them and which. What every upgrade must
# show is in this file and its sections, each a file of its own in packaging/package-test.d/
# that is read below. What one migration, or one release, alone has is in a file of its
# own there too, which is read when the pair crosses it: see "what one upgrade alone
# has" in particulars.sh. A release with no migration needs no change here.
#
# Every check prints a line that starts with PASS, FAIL or SKIP. A failed check is
# counted and the run goes on, so that one run reports every problem. The exit status
# is 0 only when no check failed. A run that stops before its summary, as set -e stops
# it at a command that fails, says so in a FAIL line that names the command. The container
# and its image are always removed.
#
# A check that belongs to a scenario of docs/build-plan.md carries its number, S01 or
# S02 for the package and sign-in, S06 to S11 for the inventory, S12, S13 and S16 for
# files, S18 to S21 and S23 for minor items, stacks, a replacement and addresses, S24 to
# S28 for places, contacts, a site that is moved and an owner outside the team, S29 to
# S35 for contracts and coverage, the end of life, the portfolio of a vendor, purchases,
# registrations, drafts and archived items, S39 and S40 for the capacity balance, S56
# to S58 for a person's own profile, a retired account and a person retired together, S59
# and S60 for an account with no role and the access codes that are made, S61 and S62 for
# agents, the kind of an account and where a role comes from, and S63 to S65 for the two
# sides of a circuit and the network it reaches, the lists of countries and states, and
# the input formats, and S66, S67, S69, S72, S73 and S78 for the levels of an external system
# and the box, what a tool reports, the bundle that another tool reads, and what an upgrade
# makes of the systems and the files of 0.9.19, and S80 for the platform of a model and of
# an item. The others, marked pkg, are about the package alone, or about a record that has no
# scenario of its own yet, such as the condition of an item and the health of a stack.
#
# The files are sent with curl, as the API takes them. The client commands of the
# command line (hirdir import, hirdir export, hirdir items, hirdir groups, hirdir
# report, hirdir geography, hirdir locations, hirdir regions, hirdir sites, hirdir
# operators, hirdir agreements, hirdir contracts, hirdir purchases, hirdir systems,
# hirdir registrations, hirdir capacity and hirdir vendors) are then run in the
# container, from the package, by client_commands(), and hirdir profile, hirdir
# whoami, hirdir sign-in, hirdir users, hirdir contacts retire and hirdir operators
# retire by own_and_retired(), and hirdir sign-in of an account with no role, hirdir
# admin create-user without a role and hirdir profile access-code --generate by
# roles_and_codes().
set -Eeuo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
self=packaging/package-test.sh

usage() {
    echo "usage: $self [--e2e] [--upgrade | --upgrade-alone | --failed-upgrade | --fresh | --browser-check]" >&2
    exit 2
}

e2e=0
mode=""
alone=0
for argument in "$@"; do
    case $argument in
        --e2e) e2e=1 ;;
        --upgrade | --failed-upgrade | --fresh | --browser-check)
            [ -z "$mode" ] || usage
            mode=${argument#--}
            ;;
        --upgrade-alone)
            [ -z "$mode" ] || usage
            mode=upgrade
            alone=1
            ;;
        *) usage ;;
    esac
done

# The package under test is the one of this tree's version unless DEB names another. Its
# version is then read from the package itself, as that of the previous one is.
tree_version=$(make -s version)
deb=${DEB:-dist/hirdir_${tree_version}_amd64.deb}
if [ ! -f "$deb" ]; then
    echo "package-test: there is no $deb. Build the package first: make deb" >&2
    exit 2
fi

# A run that stops before its summary says so in a FAIL line. stopped_by FILE LINE COMMAND
# notes the command that set -e stops it at, in $stopped_at. stopped STATUS prints the
# line, where $ended does not say that the summary was printed; every trap on EXIT calls
# it. What the command said of itself stands above the line.
ended=""
stopped_at=""
stopped_by() { stopped_at="${1##*/}, line $2: ${3%%$'\n'*}"; }
stopped() {
    if [ -n "$ended" ]; then return 0; fi
    printf 'FAIL  pkg the %s ran to its end (it stopped with status %s%s)\n' \
        "${mode:+$mode }pass" "$1" "${stopped_at:+ at $stopped_at}"
}
trap 'stopped_by "${BASH_SOURCE[0]}" "$LINENO" "$BASH_COMMAND"' ERR
trap 'stopped $?' EXIT

version=$(dpkg-deb -f "$deb" Version)

# ---- the sections ------------------------------------------------------------------------
#
# Each section of the test is a file of its own in packaging/package-test.d/, read here in
# this order. A section may use the names of those before it, and what it has outside its
# functions runs as it is read. shellcheck -x reads each one from here, with the names of
# the whole.
. packaging/package-test.d/previous.sh
. packaging/package-test.d/pair.sh
. packaging/package-test.d/every-pass.sh
. packaging/package-test.d/helpers.sh
. packaging/package-test.d/units.sh
. packaging/package-test.d/ahead.sh
. packaging/package-test.d/container.sh
. packaging/package-test.d/particulars.sh
. packaging/package-test.d/failed-upgrade.sh
. packaging/package-test.d/previous-state.sh
. packaging/package-test.d/install.sh
. packaging/package-test.d/setup.sh
. packaging/package-test.d/through-nginx.sh
. packaging/package-test.d/files.sh
. packaging/package-test.d/every-table.sh
. packaging/package-test.d/reference-files.sh
. packaging/package-test.d/client-commands.sh
. packaging/package-test.d/structure.sh
. packaging/package-test.d/health.sh
. packaging/package-test.d/places.sh
. packaging/package-test.d/operators.sh
. packaging/package-test.d/contracts.sh
. packaging/package-test.d/tools.sh
. packaging/package-test.d/first-file.sh
. packaging/package-test.d/countries.sh
. packaging/package-test.d/inventory.sh
. packaging/package-test.d/capacity.sh
. packaging/package-test.d/reinstall.sh
. packaging/package-test.d/second-process.sh
. packaging/package-test.d/reports-ahead.sh
. packaging/package-test.d/state.sh
. packaging/package-test.d/browser.sh
. packaging/package-test.d/browser-check.sh
. packaging/package-test.d/another-prefix.sh
. packaging/package-test.d/own-site.sh
. packaging/package-test.d/purge.sh

# ---- the pass -----------------------------------------------------------------------------

case $mode in
    upgrade) title="upgrade from hirdir $previous_version to $version, with $crossing" ;;
    failed-upgrade)
        title="an upgrade from hirdir $previous_version to $version whose migration fails"
        if ! migrating; then title="an upgrade from hirdir $previous_version to $version and back, with no migration that could fail"; fi
        ;;
    browser-check) title="the short browser check through nginx of a fresh install of hirdir $version" ;;
    *) title="fresh install of hirdir $version" ;;
esac
printf '\n==== package-test, the %s pass: %s\n' "$mode" "$title"
case $mode in upgrade | failed-upgrade) load_particulars ;; esac

start_container
if [ "$mode" = failed-upgrade ]; then
    failed_upgrade
else
    section "nginx"
    if apt_get update && apt_get install nginx; then
        pass "S01 nginx installs with apt"
    else
        fail "S01 nginx installs with apt"
        tail -n 20 "$work/apt.log"
    fi
    if [ "$mode" = upgrade ]; then
        previous_release
        upgrade
    else
        install_fresh
        if [ -z "${PACKAGE_TEST_EVERY_PASS:-}" ] && [ "$mode" = fresh ]; then
            skip "pkg upgrade from the previous release: --fresh asks for the fresh install alone, so no upgrade was tested by this run"
        fi
    fi
    if [ "$mode" = browser-check ]; then
        # As the fresh pass sets it up: the site under /hirdir/ and the first Admin
        # through nginx, and then the browser.
        setup
        through_nginx
        browser_check
    elif [ "$alone" = 1 ]; then
        skip "pkg everything the fresh pass does, on the upgraded installation: --upgrade-alone asks for the upgrade alone, so this run stops where the upgrade pass goes on to it, and is not the release check"
    else
        installed
        setup
        through_nginx
        files
        reference_files
        inventory
        capacity_balance
        reinstall
        second_process
        reports_ahead
        state
        if [ "$e2e" = 1 ]; then browser_scenarios; fi
        another_prefix
        own_site
    fi
    cookies=$(grep -ci '^set-cookie:' "$work/headers.all" || true)
    expect "S02 none of the $responses responses of this pass set a cookie" "$cookies" 0
    if [ "$alone" != 1 ] && [ "$mode" != browser-check ]; then purge; fi
fi

# ---- summary --------------------------------------------------------------------------

section "summary of the $mode pass"
if [ "$mode" != failed-upgrade ] && [ "$alone" != 1 ]; then
    echo "package-test: $(basename "$deb"), web UI in the package: $web_ui"
fi
echo "package-test: $mode: $passes PASS, $failures FAIL, $skips SKIP, in $SECONDS s ($title)"
ended=yes
if [ "$failures" -gt 0 ]; then
    echo "package-test: $failures check(s) FAILED in the $mode pass"
    echo "--- journal of hirdir.service"
    inside journalctl --unit hirdir.service --no-pager --lines 30 2>&1 || true
    echo "--- journal of hirdir-worker.service"
    inside journalctl --unit hirdir-worker.service --no-pager --lines 30 2>&1 || true
    echo "--- /var/log/nginx/error.log"
    inside tail -n 20 /var/log/nginx/error.log 2>&1 || true
    exit 1
fi
echo "package-test: all checks of the $mode pass passed"
