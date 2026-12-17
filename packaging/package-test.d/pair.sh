# Part of packaging/package-test.sh, which reads it with source, in its order.
#
# ---- the pair of releases -----------------------------------------------------------------

# migrations PACKAGE QUESTION [REVISION]: read the migrations that a package carries.
#   head              the newest revision, which is where the schema of that release ends
#   after REVISION    the revisions after that one, in order, on one line
#   created REVISION  the table that the migrations after REVISION create last, or nothing
#   tables REVISION   every table that the migrations after REVISION create, in order
migrations() {
    local from=$1
    shift
    dpkg-deb --fsys-tarfile "$from" |
        tar --extract --to-stdout --wildcards '*/site-packages/hirdir/db/migrations/versions/*.py' |
        python3 -c '
import re, sys

# Each file names its revision before the tables it creates.
parts = re.split(r"^revision = \"([^\"]+)\"$", sys.stdin.read(), flags=re.M)
tables = {
    revision: re.findall(r"op\.create_table\(\s*\"([^\"]+)\"", source)
    for revision, source in zip(parts[1::2], parts[2::2])
}
if sys.argv[1] == "head":
    print(max(tables, default=""))
    sys.exit()
later = [revision for revision in sorted(tables) if revision > sys.argv[2]]
created = [name for revision in later for name in tables[revision]]
if sys.argv[1] == "after":
    print(" ".join(later))
else:
    print(" ".join(created) if sys.argv[1] == "tables" else created[-1] if created else "")' "$@"
}

# What the two packages say of themselves, which is all that the upgrade passes are told
# of the pair: the revision that the migrations of each end at, and so the migrations
# that the upgrade runs. $crossed is their revisions, in order, and is empty when the
# two releases have the same schema: the upgrade then has no migration.
head=$(migrations "$deb" head)
previous_head=""
crossed=""
if [ -n "$previous" ]; then
    previous_head=$(migrations "$previous" head)
    crossed=$(migrations "$deb" after "$previous_head")
fi

# Whether the upgrade from the previous release runs a migration.
migrating() { [ -n "$crossed" ]; }

# In words, for the lines that say it.
if migrating; then
    crossing="migration $crossed"
    case $crossed in *' '*) crossing="migrations ${crossed// /, }" ;; esac
else
    crossing="no migration"
fi
