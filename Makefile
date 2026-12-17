.PHONY: help version dev web check fmt test test-changed acceptance browser e2e deb package-test docs docs-watch facts release-body upgrade guard contract examples fixture time-filters time-import time-burst

# The tests run several at once: as many as the host has cores and memory free. Before
# they start, a busy host is waited for, ten minutes at the most. HIRDIR_TEST_WORKERS
# sets the number outright and HIRDIR_TEST_WAIT the longest wait, in seconds. See
# scripts/test_load.py.
WORKERS = $$(uv run python scripts/test_load.py --wait)
PYTEST = uv run pytest --numprocesses $(WORKERS) --dist worksteal
# shellcheck, of the development dependencies, on every shell script that git tracks: each
# file whose first line runs sh or bash, or names the shell of a file that another script
# reads with source by a name that it works out. A file that a script reads with source
# by its own name, as packaging/package-test.sh reads its sections, is checked there, with
# the names of the whole (-x -a). tests/unit/test_shell_scripts.py finds them by the same
# rule.
SHELLCHECK = git ls-files -z | xargs -0 awk 'FNR == 1 && /^[\#](!.*[\/ ](ba)?sh( |$$)| shellcheck shell=)/ { print FILENAME } { nextfile }' | xargs uv run shellcheck --external-sources --check-sourced

help:           ## list the targets
	@grep -E '^[a-z-]+: .*##' Makefile | sed -E 's/:.*## /\t/' | expand -t 16

version:        ## print the version
	@sed -n 's/^__version__ = "\(.*\)"/\1/p' src/hirdir/__init__.py

dev:            ## run the server for development on 127.0.0.1:8715 with data in ./dev-data, the background work in the same process
	HIRDIR_CONFIG=dev-data/config.toml uv run hirdir admin serve --dev --work

web:            ## build the web UI into src/hirdir/static
	npm --prefix web ci
	npm --prefix web run build

fmt:            ## format the Python
	uv run ruff format .
	uv run ruff check --fix .

check: guard    ## format check, lint, type check, shellcheck and tests, for the server and the web UI
	uv run ruff format --check .
	uv run ruff check .
	uv run ty check
	$(SHELLCHECK)
	$(PYTEST) tests/unit tests/api packaging/tests
	@if [ -d web/node_modules ]; then npm --prefix web run check; else echo "web: skipped, run 'make web' first"; fi

test:           ## the Python tests only
	$(PYTEST) tests/unit tests/api packaging/tests

test-changed:   ## only the Python tests that what has changed since their last run can reach; for use while working, never in place of `make check`
	$(PYTEST) --testmon tests/unit tests/api packaging/tests

guard:          ## refuse to go on if a tracked file holds a term listed in .publish-guard
	@uv run python scripts/publish_guard.py

contract:       ## write the OpenAPI document to contract/openapi.json
	uv run python scripts/write_contract.py

examples:       ## write examples/ by exporting the seeded example database
	uv run python scripts/seed_examples.py

fixture:        ## fill fixture-data/ with 50,000 fictional items, for timing
	uv run python scripts/seed_fixture.py

time-filters:   ## time the item list's filters and the reports on fixture-data/, which make fixture fills
	uv run python scripts/time_filters.py

time-import:    ## time a preview and an apply of 10,000 new items, on a copy of fixture-data/
	uv run python scripts/time_import.py

time-burst:     ## time bursts of 60 to 1,000 reads at once, on an empty inventory and on the examples
	uv run python -m scripts.time_burst

acceptance:     ## the scenarios of docs/build-plan.md against a server started from an empty database
	$(PYTEST) tests/acceptance

browser:        ## the browser scenarios in a container with no network, on a fresh scratch inventory, with one list of every failure; ARGS="--last-failed", "--since <commit>", "--built", "--plan", "--host" or spec files
	scripts/browser.sh $(ARGS)

e2e:            ## package-test, with the browser scenarios run against the fresh install
	packaging/package-test.sh --e2e

deb: web        ## build dist/hirdir_<version>_amd64.deb in a clean container, with the web UI and the documentation of this tree
	packaging/build-deb.sh

package-test:   ## install the package in systemd containers and exercise it through nginx: upgraded from the previous release, with a migration that fails, fresh, and the short browser check
	packaging/package-test.sh

docs:           ## render every .md file into html/
	uv run --only-group docs python scripts/build_docs.py

docs-watch:     ## and rebuild whenever a source changes
	uv run --only-group docs python scripts/build_docs.py --watch

facts:          ## print the release notes' Lines of code and Versions, after make deb
	@uv run python scripts/release_facts.py

release-body:   ## print the release notes as the GitHub release takes them: each paragraph on one line
	@uv run python scripts/release_body.py $(VERSION)

upgrade:        ## move every dependency to its latest production release, then check
	uv --version
	uv python install "$$(uv run python scripts/latest_python.py)"
	uv python pin "$$(uv run python scripts/latest_python.py)"
	uv lock --upgrade
	uv sync --all-groups
	uv run python scripts/latest_npm.py
	npm --prefix web install
	npm --prefix web update
	npm --prefix web run build
	$(MAKE) check
