# Install and operate

How to put `hirdir` on a host, reach it through nginx, and look after it. The design
behind these steps is in [architecture.md](architecture.md).

## What you need

- Ubuntu 26.04 LTS on amd64.
- nginx from Ubuntu, with a site that already terminates TLS. `hirdir` adds itself to
  that site; it does not bring certificates of its own. `hirdir` runs behind nginx only:
  see [Put it behind nginx](#put-it-behind-nginx).
- The package, `hirdir_<version>_amd64.deb`. It carries its own Python and every Python
  dependency, so nothing is downloaded at install time except what apt needs.

## Install

```bash
sudo apt install ./hirdir_0.3.0_amd64.deb
```

This creates the `hirdir` user, the state directory `/var/lib/hirdir`, the database and
the key that signs sessions, and starts the service: `hirdir.service`, the server,
listening on `127.0.0.1:8715`, and `hirdir-worker.service` beside it, which does the
work that no person waits for and listens on nothing. See [The service](#the-service).
The database begins with no account and no inventory, and with the lists of choices
and the lifecycle rules at their defaults. Nothing is reachable from outside the host
yet.

It also writes `/etc/hirdir/config.toml`, with every setting in it commented out at
its default.

On a host that already has `hirdir`, the same command upgrades it: see
[Upgrade](#upgrade).

## Create the first Admin

```bash
sudo hirdir admin create-user --role admin --name 'Ada Example' --email ada@example.org ada
```

The command prints an access code once. Give `--access-code` to choose the code instead.
On a terminal it then asks for the code twice, and shows it nowhere:

```bash
sudo hirdir admin create-user --role admin ada --access-code
```

Where its input is not a terminal, it reads the code from the first line of its input
and asks nothing. Give it from a file, or from a variable that `read -rs` fills as you
type, so that the code is never on a command line or in the shell's history:

```bash
sudo hirdir admin create-user --role admin ada --access-code <ada-code.txt
read -rs CODE   # type the code, which is shown nowhere
printf '%s\n' "$CODE" | sudo hirdir admin create-user --role admin ada --access-code
```

A code that is typed has at least 12 characters, unless the setting
`access_code_min_length` says another length. `hirdir admin reset-access-code
--access-code` takes a code of your choosing in the same way.
`--name`, `--email`, `--phone` and `--phone2` make the contact that the user is: every
person is a contact, and a user is a contact who signs in. Left out, the user has no
contact and is shown by its username until an Admin gives it one.
Everyone else is created in the web UI by an Admin.

## Put it behind nginx

`hirdir` runs behind nginx only. Clients on other hosts reach it through nginx, and no
other proxy or tunnel stands in front of `127.0.0.1:8715`. nginx reads the body of each
request whole before it passes the request on, and it ends a request whose body stops
coming. `hirdir` does neither. It works on 40 requests at a time, and it waits for a body
as long as the sender takes. Without nginx, 40 clients that each send half a body hold all
40 places, and every other request waits (P-372).

```bash
sudo hirdir-setup
```

`hirdir-setup` reads the running nginx configuration, lists the sites that terminate
TLS, shows the one line it will add to the site you choose, checks the result with
`nginx -t` and reloads. `hirdir` is then at `https://<your host>/hirdir/`.

| Option | Effect |
|---|---|
| `--site FILE` | Choose the site file without being asked |
| `--prefix /inventory` | Serve under another prefix. `/` serves at the root of the site |
| `--yes` | Ask nothing |
| `--remove` | Take `hirdir` out of the site again |
| `--renew` | Write the nginx snippet again as this version ships it, under the prefix it has, with the limit of a body that `/etc/hirdir/config.toml` gives. The package does this itself at install and at each upgrade |
| `--self-signed` | Create a site with a throwaway certificate. For test containers only |

The prefix lives in one file, `/etc/nginx/snippets/hirdir.conf`. Running
`sudo hirdir-setup --prefix /inventory` again later moves `hirdir` and needs no
restart of the service.

That file is written by the package and by `hirdir-setup`, from
`/usr/share/hirdir/nginx/snippet.conf`. Change the prefix in it with `hirdir-setup`,
the limit of a body in `/etc/hirdir/config.toml`, and leave the rest as it is: an
upgrade writes the file again as the new version ships it and keeps the prefix, but a
file that was changed by hand in anything else is left alone, and then lacks whatever
the new version added.

### Uploads

An import sends its file through nginx as the body of a request, and so does an upload
of a reference file, a photograph of a site or the administration guide of a model.
`hirdir` takes an import of up to 20 MB and a reference file of up to 100 MB, and the
snippet tells nginx to let the larger through, where nginx left to itself stops at
1 MB:

```nginx
client_max_body_size 100m;
```

A larger body is refused by nginx, with `413 Request Entity Too Large` and a page of
its own, and never reaches `hirdir`; an import between 20 and 100 MB is refused by
`hirdir` itself, with the reason. If a load balancer or another proxy stands in front
of nginx, it has to let 100 MB through as well. When an upload of a file between 1 and
100 MB is answered with the page of nginx, the snippet is not the one this version
ships: `sudo hirdir-setup --renew` says why and puts it right.

A site that wants another limit sets it in the configuration file, and `hirdir-setup
--renew` gives nginx the larger of the two:

```toml
# /etc/hirdir/config.toml
[files]
max_megabytes = 50                  # an import
max_reference_megabytes = 250       # a reference file
```

```bash
sudo hirdir-setup --renew && sudo systemctl restart hirdir
```

A file of an import still holds at most 100,000 rows. The kinds of file a reference may
be are a setting of the inventory, `reference_file_types`, that an Admin changes on the
Settings page; a web page, an SVG drawing, a script or a program is never taken.

## Sign in

Open the address in a browser and sign in with the username and access code. The
session lasts 12 hours and is kept in the browser's local storage. `hirdir` sets no
cookies.

To change the look of the pages, press the theme button beside **Sign in** or **Sign
out** and choose a theme. The browser keeps the choice, and nothing is sent to the server.

From a terminal on any machine that has the `hirdir` command:

```bash
hirdir sign-in --url https://inventory.example.net/hirdir
hirdir whoami
```

## Accounts and roles

An Admin manages accounts under **Admin** in the web UI.

| Role | May |
|---|---|
| View-only | Read everything |
| Inventory | Read and change inventory records |
| Admin | All of that, and manage users, groups, roles and tokens |

A role is granted to a user or to a user group. A user holds the highest role granted
either way. A user with no role does not sign in: the sign-in page says that the
account holds no role and that an Admin gives it one, with whom to ask. A person is
given a role, or a group that grants one, when the account is made and when it is
brought back. A change of role takes effect on the user's next request, and a user
whose last role is taken away is signed out at once. The page of a user says each role
it holds and where it comes from, of its own or through which group, and a change that
would leave somebody with no role says so before it is made.

### How roles are best given

Give roles to groups, and put people in them (P-308):

1. The first Admin is made with a role of its own, `--role admin`, as above.
2. Make a group for each team, with the role the team needs: say `Network team` with
   Inventory and `Help desk` with View-only, under **Admin › Groups**.
3. Put each person in their group when the account is made, on New user or with
   `hirdir admin create-user --group 'Network team' NAME`. Somebody who moves to another
   team moves to its group, and their role follows.
4. Grant a role to an account itself only for an exception, and for a few Admins.
   Once there are several Admins, make an `Admins` group for them, and keep one or two
   Admins with a role of their own as a way back in, should the group be changed by
   mistake.

The highest role wins: a grant of View-only to somebody in an Inventory group leaves
them Inventory. A person is given less by being taken out of a group, not by a lower
grant.

Resetting a user's access code, disabling the user or choosing "Sign out everywhere"
ends every session that user has. From the server:

```bash
sudo hirdir admin reset-access-code ada
```

An access code that is typed, by an Admin for a user or by a person for themselves, has
at least 12 characters. The length is a setting of the inventory,
`access_code_min_length`, from 1 to 64, that an Admin changes on the Settings page. A
code that `hirdir` makes, groups of four such as `k7mp-2qxa-9rtw`, has as many groups
as make it as long, and a code that is held already is not looked at: nobody is
signed out when the setting changes. Generate, beside each box of a new code, has
`hirdir` make one.

A person who signs in changes what is their own on their profile, which the name in
the menu bar opens, or with `hirdir profile`: the name, email, numbers and organization
of the contact they are, the label and colour of each operator they stand behind, and
their access code, for which the code they have is asked, and which is not taken back
as the new one. Changing it ends every other session they have. Every role does that
for itself, an Admin too, and nobody for another.

An account is active, disabled or retired. A disabled account may not sign in for now
and is to come back. A retired account is that of somebody who has left: it signs in
with nothing, is in no group and holds no role, and the list of users leaves it out
until the retired are asked for. An Admin retires an account and brings one back, and
an Admin alone brings back a retired contact or operator.

## Automation

Scripts and other tools use a token that belongs to a service account, never a person's
access code. In the web UI, create a user of the kind Service, grant it a role, and
create a token for it. The token is shown once, and is refused until the account holds
a role.

```bash
curl -H "Authorization: Bearer $HIRDIR_TOKEN" https://inventory.example.net/hirdir/api/v1/auth/me
```

The token acts with the role of its service account. With View-only it reads the
inventory, for example every item in production, by host name:

```bash
curl -H "Authorization: Bearer $HIRDIR_TOKEN" \
    'https://inventory.example.net/hirdir/api/v1/items?filter=lifecycle_state:eq:Prod&sort=hostname'
```

The routes and the filter grammar are on the [interfaces](interfaces.md) page. The
`hirdir` command reads the same token from `HIRDIR_TOKEN`, and the server from
`HIRDIR_URL`.

### Agents

A service does a fixed job, such as a monitoring tool or a sync. An agent decides what
to change, as a person does: an assistant that somebody runs, or a job that reconciles
the inventory against what it finds. Give it an account of the kind Agent, not a
service account and never a person's access code (P-316):

- An Admin makes it, on New user with Kind Agent, or with
  `sudo hirdir admin create-user --kind agent --for sam agent-reconcile`, and names the
  person answerable for it, who holds a role.
- It holds tokens, as a service account does, and a role through a group or of its
  own, but never Admin, and never more than the role of its person: if Sam is moved to
  View-only, the agent reads and changes nothing more. While Sam is disabled or holds
  no role, its tokens are refused.
- Every change it makes is in the audit trail as the agent's, for its person, and the
  Audit page shows the changes of agents together.
- When Sam leaves, retiring Sam says what becomes of each of Sam's agents: retired with
  Sam, or handed to another person.

## Try it with the examples

The package carries a small, fictional inventory in `/usr/share/doc/hirdir/examples/`:
one file for each kind of record, as CSV and as JSON, the same records in both. They
are the files of [Examples](../examples/README.md). Use them to try an import, and take
the columns from them for a file of your own.

**Load them where the inventory can be cleared again.** Nothing is deleted from an
inventory in the web UI or through the API. On the server, `sudo hirdir admin reset`
clears the whole inventory, the examples and anything else in it: see
[Start over](#start-over). Where real records are already in, do not load the examples
beside them.

On the server, one command loads them all into an inventory that holds nothing yet:

```bash
sudo systemctl stop hirdir
sudo hirdir admin load-examples            # says how many records each file made
sudo systemctl start hirdir
```

It refuses while the service is running, and refuses an inventory that holds any
record, so that the examples are never mixed with your own: a reset afterwards takes
the examples, and whatever was added beside them, and nothing else. Accounts and
settings are not touched, nor are the lists of countries and states, which every
inventory has from its install and a reset keeps: their two files are not loaded. Each
other file is loaded as an import, and the imports page lists it. A file that the
site's set-up rejects a row of, a choice that was removed, say, stops it there and
names the row; `sudo hirdir admin reset` clears what came before.

To see what an import does, load the files one at a time instead.
Sign in as a user who holds Inventory or Admin, then load them in this order, because a
record names the ones it refers to:

```bash
cd /usr/share/doc/hirdir
hirdir import examples/countries.csv --entity countries --apply
hirdir import examples/states.csv --entity states --apply
hirdir import examples/tags.csv --entity tags --apply
hirdir import examples/vendors.csv --entity vendors --apply
hirdir import examples/catalog-entries.csv --entity catalog_entries --apply
hirdir import examples/contacts.csv --entity contacts --apply
hirdir import examples/vendor-contacts.csv --entity vendor_contacts --apply
hirdir import examples/operators.csv --entity operators --apply
hirdir import examples/regions.csv --entity regions --apply
hirdir import examples/sites.csv --entity sites --apply
hirdir import examples/locations.csv --entity locations --apply
hirdir import examples/contact-assignments.csv --entity contact_assignments --apply
hirdir import examples/owners.csv --entity owners --apply
hirdir import examples/owner-members.csv --entity owner_members --apply
hirdir import examples/networks.csv --entity networks --apply
hirdir import examples/external-systems.csv --entity external_systems --apply
hirdir import examples/agreements.csv --entity agreements --apply
hirdir import examples/contracts.csv --entity contracts --apply
hirdir import examples/contract-contacts.csv --entity contract_contacts --apply
hirdir import examples/purchase-requests.csv --entity purchase_requests --apply
hirdir import examples/purchase-lines.csv --entity purchase_lines --apply
hirdir import examples/device-groups.csv --entity device_groups --apply
hirdir import examples/items.csv --entity items --apply
hirdir import examples/device-group-members.csv --entity device_group_members --apply
hirdir import examples/item-replacements.csv --entity item_replacements --apply
hirdir import examples/addresses.csv --entity addresses --apply
hirdir import examples/contract-coverage.csv --entity contract_coverage --apply
hirdir import examples/registrations.csv --entity registrations --apply
hirdir import examples/capacity-lines.csv --entity capacity_lines --apply
hirdir import examples/circuit-groups.csv --entity circuit_groups --apply
hirdir import examples/circuits.csv --entity circuits --apply
hirdir import examples/circuit-carriers.csv --entity circuit_carriers --apply
hirdir import examples/circuit-costs.csv --entity circuit_costs --apply
hirdir import examples/circuit-contacts.csv --entity circuit_contacts --apply
hirdir import examples/circuit-devices.csv --entity circuit_devices --apply
hirdir import examples/external-ids.csv --entity external_ids --apply
```

Without `--apply` a command shows what the file would do and changes nothing. Loaded a
second time, every row is `unchanged`. The first two, new in 0.9.18, are the lists of
countries and states as a new inventory has them: every row of them is `unchanged`
the first time too, and a row that adds or changes a country or a state is an Admin's
to apply (P-321). Four of the files are new in 0.4.0: the networks,
the device groups, which are stacks, clusters and a controller domain, their members,
and the addresses of items and of groups. So are the minor items among the items. From
0.4.1 the same nine files also show the condition of an item and what is observed of
it, a stack whose master is seen to be another switch than the one intended, clusters
that say how they are managed, and an address that two routers share, which their
cluster holds.

Seven of the files are new in 0.5.0: the contacts, the operators, which are the labels
of who looks after what, the regions, the sites and the locations within them, who is
the contact of which place in which role, and the people of each owner. The items and
the device groups say where they are and which operator they have of their own.

Nine of the files are new in 0.6.0: the external systems and what is registered with
them; two support agreements, a Cisco one and a Juniper one, with the contracts
grouped into them, a contract that stands by itself for switches bought lately, and
what each contract covers; two purchase requests with their lines, on one of which two
switches have arrived; the capacity lines of the worked example on the
[data model](data-model.md#capacity-balance) page, one of them a draft; and one
replacement. The dates of the contracts are fixed in the files, so what the coverage
report says of them changes as the calendar moves on. The capacity report of the
examples is not the one of that page: the lines are the same, a supply of 9.0, but
the examples have a support weight of 34 where the worked example has 2,400, so the
demand is 2.11 and the balance 6.89, where the page has a demand of 10.0 and a
balance of −1.0.

One of the files is new in 0.7.0: the contacts of the contracts, by which the Cisco
agreement names two account managers, in their order, and one contract in it names an
account manager of its own in place of the agreement's, while the other has the
agreement's. The files from before say more as well. The model of the IP telephones is
marked not to be renewed, so that the one of them in Prod that no contract covers is
counted by itself on the coverage report, and not as a gap. The C9300-48P has a link to
its data sheet, Site-2 one to its page and Room 102 two, to its floor plan and its
racks. The second line of the request for Site-3 has, beside its model, the part number
of a spare power supply as procurement wrote it, and a third line,
of hook-and-loop tape, has no model: it is not tracked, takes no item and waits for
nothing. The capacity lines have the columns of a line that multiplies, though none of
them does.

Five of the files are new in 0.8.0: a group of circuits, the circuits, the carriers of a
circuit beside its primary one, the lines of what each costs a month, and the devices
each connects. An internet circuit of Site-2 has its far end in the carrier's network,
with no location and a note; a point-to-point circuit between Site-1 and Site-2 has three
segments, a local exchange carrier's last mile at each end and a data center's cross-connect,
each with an ID of its own beside the primary carrier's; and a dark fiber
lent by a business partner has an enterprise circuit ID and no carrier's ID, and
counts at its far end. Each device that a circuit connects has the interface it lands on.
The carriers are among the vendors, and a circuit names a contact of its own.

The contacts of vendors are new in 0.8.0: Example Telecom, a fictional carrier, names
its account manager and its repair desk once, and every circuit of that carrier has them
unless it names its own.

A script sends a file straight to the API, with a token whose service account holds
Inventory. The file is the body of the request:

```bash
curl -H "Authorization: Bearer $HIRDIR_TOKEN" -H 'Content-Type: text/csv' \
    --data-binary @/usr/share/doc/hirdir/examples/tags.csv \
    'https://inventory.example.net/hirdir/api/v1/imports/preview?entity=tags'
```

The answer is the preview: what each row would do, and the HID of the stored job. A
file of more than a hundred rows is previewed in the background from 0.9.19: the answer
is a `202` with the job `previewing` and no rows yet, and
`GET /api/v1/imports/<that HID>` says how far it has got, `rows_previewed` of
`row_count`, until its `status` is `previewed`;
`GET /api/v1/imports/<that HID>/rows` then lists what each row would do.
`POST /api/v1/imports/<that HID>/apply` then loads it in the background: it answers at
once, and `GET /api/v1/imports/<that HID>` says how far it has got, until its `status`
is `applied`. A script waits for that before it previews the next file of the load
order, whose rows refer to what this one makes; `hirdir import --apply` waits by
itself. The rules of an import are under "Import and export" on the
[interfaces](interfaces.md#import-and-export) page.

## Configuration

`/etc/hirdir/config.toml`. Every key is optional and is shown there commented out with
its default. An upgrade puts the settings of a new version into the file in the same
way and changes nothing you set. Restart the service after a change:

```bash
sudo systemctl restart hirdir
```

To start again from a complete file, rather than from a copy kept somewhere, ask the
application for one. `hirdir admin config` prints every key with its default and what
it is for, each commented out; `--current` sets in it what the present file sets, as
it sets it; and `--output` writes it to a file, which it does not write over without
`--force`. Written with `--current`, the file has the mode and the group of the one it
was read from, since it may hold the password of a proxy:

```bash
sudo hirdir admin config --current --output /etc/hirdir/config.toml.new
sudo diff /etc/hirdir/config.toml /etc/hirdir/config.toml.new
sudo mv /etc/hirdir/config.toml.new /etc/hirdir/config.toml && sudo systemctl restart hirdir
```

The settings of the inventory, the stack discount or the warning period of renewals,
are in the database and not in this file. An Admin lists them with their defaults and
changes them on the Settings page or by `PUT /settings/{key}`, and `null` returns one
to its default.

## The service

From 0.9.10 the service is two processes, each a unit of systemd, on the one database:

| Unit | Runs | What it does |
|---|---|---|
| `hirdir.service` | `hirdir admin serve` | The server. It answers the web page, the API and the command line, on `127.0.0.1:8715`. |
| `hirdir-worker.service` | `hirdir admin work` | The process of the background work. It previews the files and bulk edits of more than a hundred rows, applies the imports and bulk edits that were asked for, records the capacity balance of the week each Monday just after midnight, and works out the long reports ahead, at night and after a change, and keeps them in the database for the server to give. It listens on nothing. |

What nobody waits for is so kept off the processor that answers people. Both run as
the `hirdir` user, under the same limits, and write to `/var/lib/hirdir` and nowhere
else.

**Stopping and starting.** The two are stopped, started and restarted as one, by the
name of the server:

```bash
sudo systemctl stop hirdir           # both
sudo systemctl start hirdir          # both
sudo systemctl restart hirdir        # both
systemctl status hirdir hirdir-worker
```

`systemctl stop hirdir` comes back once both have stopped. The second process can be
restarted by itself, which no person signed in notices:

```bash
sudo systemctl restart hirdir-worker
```

**Logs.** Each unit has its own:

```bash
journalctl -u hirdir                 # the server: requests that failed, with their request ID
journalctl -u hirdir-worker          # the background work: an apply that stopped, a job of the clock that failed
journalctl -u hirdir -u hirdir-worker    # both, in the order things happened
```

When it has started, the second process says `hirdir: the background work of
/var/lib/hirdir is under way`, and when it is stopped, `hirdir: the background work of
/var/lib/hirdir is stopped`.

**While the second process is not running** the server answers as always: every page,
every list, every change. What is asked of the background waits. An import or a bulk
edit that is applied then is taken and shown as waiting to be applied, `queued`, and
nothing of it is applied; when the process starts it applies it, and the others that
waited, in the order they were asked for. A job that was being applied when the
process stopped is `stopped`, with the reason, and Apply on the job, or the same
`POST`, resumes it from the first row it had not applied; nothing is applied twice. From
0.9.19 a file or a bulk edit of more than a hundred rows that is sent to be previewed
then is taken likewise, and shown as `previewing`, with no row worked, until the process
starts and previews it; one that was being previewed when the process stopped is
previewed again from its first row, since nothing of a preview is kept until it ends.
A file of a hundred rows or fewer is previewed at once by the server, as always. The record
of a week that was missed is made when the process next starts. The long reports are
not worked out ahead meanwhile: the first person to open the first page, the coverage
report, the renewal worklist or the capacity report after a change, or on a new day,
waits while the server works it out, some seconds on a large inventory, and everybody
after that person has it at once, as before 0.9.11. systemd starts the
process again by itself, three seconds after it fails.

**One of each to a state directory.** While it runs, the server holds a lock on
`/var/lib/hirdir/server.lock` and the second process one on
`/var/lib/hirdir/worker.lock`, files of their own that they make there. A second
`hirdir admin serve` on the same directory stops at once with `another hirdir server
is running on /var/lib/hirdir: stop it first`, and a second `hirdir admin work`, after
two seconds, with `another process of the background work is running on
/var/lib/hirdir: stop it first`. A third file, `/var/lib/hirdir/writing.lock`, empty,
is shared: every process that writes to the database, the two of the service and a
`hirdir admin` command alike, holds it from its first change until it is stored, and
the second process looks at it between two batches of an apply, to let a change by
somebody else go first (P-324). Nothing is to be done with it.

**The commands that need the service stopped** need both stopped: `hirdir admin
restore`, `hirdir admin reset` and `hirdir admin load-examples`. `sudo systemctl stop
hirdir` stops both. Each refuses while either runs and says which, for instance:

```text
hirdir: the service is running, the process of the background work (hirdir-worker.service): stop it first, so that nobody is at work while the inventory goes. `sudo systemctl stop hirdir` stops the server and the background work.
```

**A state directory elsewhere.** A site that moved `state_dir` and gave
`hirdir.service` and `hirdir-backup.service` a drop-in with its `ReadWritePaths` gives
`hirdir-worker.service` the same one.

## Backup and restore

A timer backs the database up every day into `/var/lib/hirdir/backups/` and keeps the
newest 14. The content of the reference files, which is kept beside the database in
`/var/lib/hirdir/files/`, goes into `/var/lib/hirdir/backups/files/` with each backup,
each file once however many backups hold it. An upgrade puts its own backup in the same directory, and it counts as one
of the 14. A backup is named for when it was made, in the application's time zone:
`hirdir-20261111T210000-0500.db` was made at 21:00 on 11 November, five hours behind
UTC. Backups made by 0.2.0 carry a time in UTC, marked `Z`, and are kept in order with
the rest. Copying those files off the host is up to you: copy `backups/files/` with
them, since a backup names the reference files it holds and the content is there.
A file that is erased in the application stays in `backups/files/` until the last
backup that holds it is rotated out, 14 days unless `[backup] keep` says otherwise.

```bash
sudo hirdir admin backup                   # one more backup, now; prints its path
sudo systemctl stop hirdir
sudo hirdir admin restore /var/lib/hirdir/backups/hirdir-20261111T210000-0500.db
sudo systemctl start hirdir
```

`restore` refuses while the service is running, the server or the process of the
background work, and says which. It checks the file first and keeps the database as it
was beside the restored one, named `hirdir.db.before-restore`. It takes the reference files from the `files/`
beside the backup and checks, before it changes anything, that it has every one the
backup names, byte for byte. It then puts them into `/var/lib/hirdir/files/`, linked
to those of `backups/files/` as a backup links them, and copied from anywhere else;
sets aside the files that the restored database does not name in
`/var/lib/hirdir/files.before-restore/`; and puts the database in place last. A restore
that stops on the way leaves every file in one of the two. `files.before-restore/`
holds what undoing the last restore takes, the files that `hirdir.db.before-restore`
names and the restored database does not, and each restore lets go of what an earlier
one set aside for a copy of the database that is gone since: to keep what a restore set
aside beyond the next one, copy `hirdir.db.before-restore` and `files.before-restore/`
elsewhere first. One backup or restore is at work at a time: a second waits for it, and
says so.

To undo a restore, restore the database as it was, from a copy of it, with the files
that were set aside. A restore writes over `hirdir.db.before-restore` before it reads
the file it restores, so it refuses that file itself, and says so:

```bash
sudo systemctl stop hirdir
sudo cp -p /var/lib/hirdir/hirdir.db.before-restore /var/lib/hirdir/backups/before-restore.db
sudo hirdir admin restore /var/lib/hirdir/backups/before-restore.db --files /var/lib/hirdir/files.before-restore
sudo systemctl start hirdir
```

To restore on another host, install the package there, copy the backup and the
`files/` beside it into its `/var/lib/hirdir/backups/`, and restore as above:

```bash
sudo rsync -a /path/to/copy/hirdir-20261111T210000-0500.db /path/to/copy/files /var/lib/hirdir/backups/
sudo chown -R hirdir:hirdir /var/lib/hirdir/backups
sudo systemctl stop hirdir
sudo hirdir admin restore /var/lib/hirdir/backups/hirdir-20261111T210000-0500.db
sudo systemctl start hirdir
```

`--files DIR` names another place to take the files from. Where some are lost, the
restore refuses and says how many; `--allow-missing-files` restores all the same, and
lists them, and each says so when it is downloaded.

## Start over

A site that has loaded the examples, with `hirdir admin load-examples` or by hand, or
test data of its own, clears the inventory and begins again. This is done on the server and cannot be done from the web UI or the
API, whatever role a person holds.

```bash
sudo systemctl stop hirdir
sudo hirdir admin reset                    # says what goes, backs up, asks for the word "reset"
sudo systemctl start hirdir
```

`reset` refuses while the service is running. It removes every item with its
replacements, addresses and memberships, every device group, network, catalog entry,
vendor, owner with its people, region, site, location, operator and contact with its
assignments, every support agreement and contract with what it covers, every purchase
request with its lines, every external system with its registrations, every capacity
line, every circuit with its parts and groups, every reference with the content of its
file, and every tag, the stored imports, and the history of those records. It keeps
the accounts, groups, roles and service tokens, so people sign in as before, with the
contact each user is and its history, and the settings, choices, lists of countries
and states and lifecycle rules, so the site's set-up is as it was. The backup it
takes first is one of the 14 that are kept, and its path is printed: `hirdir admin
restore` puts it back.

```bash
sudo hirdir admin reset --everything       # back to a fresh installation
sudo hirdir admin create-user --role admin NAME
```

`--everything` removes the accounts, the settings and the audit trail as well. The
signing key and the backups stay. `--yes` goes on without asking, for a script.

## Check

```bash
sudo hirdir admin check
systemctl status hirdir hirdir-worker
journalctl -u hirdir
journalctl -u hirdir-worker
curl -s http://127.0.0.1:8715/api/v1/health/ready
```

`hirdir admin check` says which schema revision the database is at, whether it is
whole, and how many reference files there are and what they take in
`/var/lib/hirdir/files/`. It names each file whose content is not there, which is a
failure and exits with an error, and each content that no reference names, which is
not: the server removes it when it starts, a day after it was put there. The two
units and their logs are under [The service](#the-service).

## Upgrade

`hirdir-setup` is part of the package, so the tool that upgrades `hirdir` is already on
the host. Nothing but the package is ever downloaded.

```bash
sudo hirdir-setup --check        # is a newer release published?
sudo hirdir-setup --upgrade      # fetch it, check it, install it
```

`--check` asks GitHub for the latest release of `hirdir` and says whether it is newer
than the one installed. It changes nothing. `--upgrade` fetches the package of that
release and the checksum published beside it, into `/var/cache/hirdir/`, and installs
the package only when the two agree. It says what is about to happen and asks before
it goes on; `--yes` goes on without asking, for a script or a timer. When the release
installed is the latest, it says so and does nothing.

Where the way out to GitHub is through a proxy, name it:

```bash
sudo hirdir-setup --check --proxy http://proxy.example.com:2025/
sudo hirdir-setup --upgrade --proxy http://proxy.example.com:2025/
```

Both requests then go through that proxy: to `api.github.com` for the release, and to
`github.com` and the file servers it redirects to for the package. The tool fetches
from GitHub over HTTPS and from nowhere else. A name and password in the proxy's
address are used and never shown.

On a host with no way out at all, copy the package to it, with its `.sha256` file
beside it when you have it, and name the file:

```bash
sudo hirdir-setup --upgrade ./hirdir_<new version>_amd64.deb
```

Plain apt does the same upgrade, and is what a package manager or a configuration
management tool will use:

```bash
sudo apt install ./hirdir_<new version>_amd64.deb
```

Every one of these ways asks nothing once it has begun, so an upgrade with nobody at
the keyboard goes through. `hirdir-setup --upgrade` refuses a package older than the
one installed, and when apt is done it runs the `hirdir-setup` that the new package
brought, which finishes whatever that version wants done and reports how the upgrade
went: the schema revision, whether the service is running, each of its two units, and
where the release notes are. So a later version can add a step to an upgrade without a new tool having to
be fetched first.

### Upgrades by themselves

The package ships a timer that does `hirdir-setup --upgrade --yes` each night. It is
off until a site turns it on:

```bash
sudo systemctl enable --now hirdir-upgrade.timer     # on
sudo systemctl disable --now hirdir-upgrade.timer    # off again
systemctl list-timers hirdir-upgrade.timer           # when it runs next
journalctl -u hirdir-upgrade.service                 # what it did
```

Turned on, it asks GitHub once a night, at a time of its own between 21:00 and 03:00 in
the host's local time, and installs a newer release when one has been published. Most
nights there is none, and it changes nothing. A night the host was off is skipped, not
made up for by day.

Where GitHub is reached through a proxy, name the proxy in `/etc/hirdir/config.toml`,
because the timer has nobody to give it `--proxy`:

```toml
[upgrades]
proxy = "http://proxy.example.com:2025/"
```

`hirdir-setup --check` and `--upgrade` use it too whenever `--proxy` is left out. The
file can be read by every user of the host. For a proxy that takes a name and a
password, make it readable by root and the `hirdir` group alone first:
`sudo chgrp hirdir /etc/hirdir/config.toml && sudo chmod 640 /etc/hirdir/config.toml`.

Think before turning it on. An upgrade stops the service for as long as the database
takes to back up and migrate, and people who are at work at that hour wait. If a
migration fails, the upgrade stops with the service down and the backup named, as
under [If the upgrade stops](#if-the-upgrade-stops), and it stays down until somebody
looks. `systemctl --failed` shows a night that went wrong.

The checksum shows that the package arrived as it was published. It does not show who
published it: that rests on GitHub and on HTTPS. A site that needs more verifies the
package by its own means before `--upgrade PACKAGE.deb`.

The upgrade does six things, in this order:

1. It stops the service, the server and the process of the background work, so that
   nothing writes to the database while its schema changes.
2. It backs the database up into `/var/lib/hirdir/backups/` and says where:
   `hirdir: the database as it was before this upgrade is kept at
   /var/lib/hirdir/backups/hirdir-20261111T210000-0500.db`.
3. It applies the schema changes of the new version.
4. It writes `/etc/nginx/snippets/hirdir.conf` again as the new version ships it, under
   the prefix the file has and with the limit of a body that `/etc/hirdir/config.toml`
   gives. When that changes the file, it reloads nginx and says so:
   `hirdir: /etc/nginx/snippets/hirdir.conf is now as this version of hirdir ships it,
   for /hirdir/. nginx was reloaded.`
5. It puts the settings that are new in this version into `/etc/hirdir/config.toml`,
   each commented out at its default, and says which: `hirdir: /etc/hirdir/config.toml
   has the new settings of this version, commented out at their defaults:
   files.max_megabytes. Nothing you set was changed.` A file you have edited is treated
   the same: every line of yours stays where it is, a new setting goes to the end of
   its table, and the file as it was is kept beside it as `config.toml.<when>.bak`.
6. It starts the service again, both its units.

It keeps every account, user group, role grant, service token and audit event, so
access codes and service tokens go on working. It keeps the key that signs sessions,
so people who are signed in stay signed in, with the session they have. It changes no
value in `/etc/hirdir/config.toml`, and leaves `/etc/nginx/conf.d/hirdir.conf` as you
have it, and the site that includes the snippet. `hirdir` stays under the prefix it had, and
`hirdir-setup` is not run again.

Step 4 is checked with `nginx -t` before nginx is reloaded, and the snippet is put back
as it was when nginx objects. A snippet that was changed by hand in more than its
prefix and its limit is not written again. The upgrade goes on and says so:

```text
hirdir-setup: /etc/nginx/snippets/hirdir.conf differs from what hirdir ships in more than its prefix and its limit, so it is left as it is. This version ships /usr/share/hirdir/nginx/snippet.conf: bring over by hand what is new there, then run: sudo nginx -t && sudo systemctl reload nginx
hirdir: /etc/nginx/snippets/hirdir.conf was left as it was, for the reason given above.
hirdir: nginx refuses an import or a file of more than 1 MB until it is as this
hirdir: version ships it. With the cause put right, run: sudo hirdir-setup --renew
```

Installing the version that is already installed does the same six things and changes
nothing in the database, in the snippet or in the settings file.

A settings file that is not well-formed TOML is left alone, and the upgrade says so
and goes on. With the file put right, `sudo hirdir-setup --settings` brings it up to
date, and shows what it would put in before it does.

Afterwards, `sudo hirdir admin check` names the schema revision the database is at and
the one this version expects, and exits with an error when they differ.

The backup of step 2 is one of the 14 that are kept, so the daily timer removes it
about two weeks later. Copy it off the host if you want it for longer.

### From 0.1.0 to 0.2.0

The schema goes from revision `0001` to `0002`. The tables of the inventory are added:
vendors, catalog entries, owners, items, tags, choices, settings and lifecycle rules.
The lists of choices and the lifecycle rules are filled with their defaults. Nothing
that 0.1.0 stored is changed. The Inventory role, which had nothing to act on in
0.1.0, now lets its holders create and change inventory records.

### From 0.2.0 to 0.2.1

The schema goes from revision `0002` to `0003`. No table changes. Support weight is kept
to two decimal places from now on, as money is, so a weight that 0.2.0 stored with three
is rounded to the nearest hundredth: `0.125` becomes `0.13`. Nothing else that was
stored is changed.

Every time is now shown in one time zone, the same for everybody: the `time_zone`
setting, which is America/New_York until an Admin changes it under Admin, Settings.
Backups are named in that zone from now on. Those that 0.2.0 made keep their names and
their place in the order.

### From 0.2.1 to 0.3.0

The schema goes from revision `0003` to `0004`. Three tables are added: `import_jobs`
and `import_rows`, which hold the previews of imports and bulk edits, and
`idempotency_keys`, which holds the answers to requests that may be sent twice. A
vendor gains `review_status`, as a catalog entry has, and every vendor there is so far
is `reviewed`. Nothing else that 0.2.1 stored is changed.

nginx now lets a file of up to 20 MB through to `hirdir`, for imports: see
[Uploads](#uploads). The line that does it is new in `/etc/nginx/snippets/hirdir.conf`,
which this upgrade writes again and keeps under the prefix it had, and nginx is
reloaded. Up to 0.2.1 that file was a conffile of the package. It no longer is,
because `hirdir-setup --prefix` changes it, and apt would have stopped this upgrade to
ask about every such file. As it is, apt asks nothing. `dpkg --status hirdir` lists the
file as `obsolete` from now on, and that is as it should be.

`/etc/hirdir/config.toml` gains one setting, `max_megabytes` under `[files]`, commented
out at its default of 20. Up to 0.2.1 the file was a conffile of the package too. It no
longer is, for the same reason: a site that had edited it would have been asked at
this upgrade. `dpkg --status hirdir` lists it as `obsolete` as well.

The package now carries the files of `examples/` in
`/usr/share/doc/hirdir/examples/`: see
[Try it with the examples](#try-it-with-the-examples).

Going back to 0.2.1 is as under
[Going back to the release before](#going-back-to-the-release-before). The backup of
this upgrade is at revision `0003`. The snippet stays as 0.3.0 wrote it, which 0.2.1
serves under just as well, and apt asks nothing about it.

### From 0.3.0 to 0.4.0

The schema goes from revision `0004` to `0005`. Five tables are added:
`item_replacements`, `device_groups`, `device_group_members`, `networks` and
`addresses`. They hold what is new in this release: replacements, stacks, clusters and
controller domains with their members, and the addresses of items and of groups.

The `items` table gains two columns, `parent_item_hid` and `position`, for minor items.
To add them, SQLite makes the table anew and copies every row across, inside the one
transaction that the whole upgrade runs in. Nothing you have is changed by it. Every
item is as it was, field for field, at the `row_version` it had and with its history,
and every item there is so far is a major item, as before: it has no parent. A serial
number is still unique within its model, and an asset tag among all items.

The list of reasons for a replacement, `replacement_reason`, is filled with its
defaults: `rma`, `refresh`, `project`, `upgrade` and `other`. A reason you entered in
that list yourself stays as it is, also where it has the value of a default: it keeps
your label, and the default is not added beside it.

`/etc/hirdir/config.toml` gains no setting, and `/etc/nginx/snippets/hirdir.conf` is the
one 0.3.0 wrote, so the upgrade says nothing of either and nginx is not reloaded.

The package now carries nine example files, where it carried five: see
[Try it with the examples](#try-it-with-the-examples). `hirdir admin reset` clears the
new records with the rest of the inventory.

Going back to 0.3.0 is as under
[Going back to the release before](#going-back-to-the-release-before). The backup of
this upgrade is at revision `0004`, and it holds no group, network or address, because
0.3.0 had none: whatever was entered with 0.4.0 is lost with the rest.

### From 0.4.0 to 0.4.1

The schema goes from revision `0005` to `0006`. No table is added.

The `items` table gains three columns, `condition`, `observed_status` and
`observed_at`. The `device_groups` table gains six: `managed_as`, `expected_members`,
`observed_status`, `observed_at`, `observed_master_hid` and `master_observed_at`. To
add those six, SQLite makes the table of groups anew and copies every row across,
inside the one transaction that the whole upgrade runs in. Nothing you have is changed
by it. Every item, device group, membership, network and address is as it was, field
for field and at the `row_version` it had, and every item has its history, with one
exception that is meant: the memberships of items that had left the team's hands,
below. A serial number is still unique within its model, an asset tag among all
items, and the name of a group among groups.

What is new is empty until somebody fills it in. No item has a condition and nothing
is observed of any, so the health of each is `unknown`. A stack or a cluster is
`unknown` too, unless one of its members is in Down or in Pending-Removal, which shows
it as `degraded` from the start. A stack shows the serial number of its master as
before: the master you marked is the one intended, and none is recorded as seen.

Every cluster there is counts as before. 0.4.0 counted each cluster as one managed
node, and the upgrade says so on each: `managed_as` is `one`. The managed-node count,
the component count and the support weight of a view are what 0.4.0 gave, but for a
stack that loses a member at the upgrade, below. A cluster
whose members are each managed at an address of their own, as a pair of firewalls is,
was counted as one node all the same, and still is until you say how it is managed:
`members`, or `members_and_cluster` where the cluster answers as a node of its own as
well. See "Counting and weight" on the [data model](data-model.md#counting-and-weight)
page.

The list of conditions, `item_condition`, is filled with its defaults: `untested`,
`good`, `degraded`, `suspect`, `failed` and `dead`.

The upgrade ends the memberships of items that had left the team's hands. From 0.4.1
an item that is retired, or moved to Released or to Archived, leaves its groups on
that day, and joins no group afterwards. 0.4.0 left an item that was moved to Released
or to Archived in its stack, cluster or domain. Each membership that it left standing
so is ended by the upgrade, on the day of the upgrade. The membership stays on record
with that day, at its next `row_version`, and the audit trail holds one event for
each, made by the system and not by a person. Nothing else of the item or of its group
is changed.

The numbers of such a group follow. It has one member fewer. A stack that is left
with one switch earns no stack discount for it any more, so the support weight of that
switch is whole where it was lowered, and the stack shows as `degraded`, as one switch
alone, until it is given a second switch or is told to expect one member. Before the
upgrade, `GET /api/v1/items?filter=lifecycle_state:in:Released,Archived` with
`include_archived=true` lists the items this may concern, each with the groups it is
in.

Two things answer differently from now on, for a script that reads them:

- `GET /reports/summary` and `hirdir report summary` hold no money. Estimated value
  and annual support cost are in `GET /reports/management` and `hirdir report
  management`. The summary counts the components by health and by condition instead.
- The record of an address says which `family` it is of, 4 or 6, and an item or a
  group may have a primary management address of each.

`/etc/hirdir/config.toml` gains no setting, and `/etc/nginx/snippets/hirdir.conf` is the
one 0.4.0 wrote, so the upgrade says nothing of either and nginx is not reloaded.

Going back to 0.4.0 is as under
[Going back to the release before](#going-back-to-the-release-before). The backup of
this upgrade is at revision `0005`. 0.4.0 knows no condition, no observation and no
`managed_as`, so whatever was entered of those with 0.4.1 is lost with the rest that
was entered since the upgrade.

### From 0.4.1 to 0.4.2

The schema stays at revision `0006`: 0.4.2 has no migration. Nothing that is held is
changed by the upgrade. Every item, device group, membership, network, address and
choice is as it was, at the `row_version` it had, and the upgrade writes no audit
event. It takes its backup and stops and starts the service all the same.
`/etc/hirdir/config.toml` gains no setting, and `/etc/nginx/snippets/hirdir.conf` is the
one 0.4.1 wrote, so the upgrade says nothing of either and nginx is not reloaded.

One thing answers differently from now on. **A time that names no zone is in the
application's time zone**, the `time_zone` setting, which is America/New_York until
an Admin changes it. 0.4.1 read such a time as UTC. It holds wherever a time is given:

- in a request: `observed_at` on an item or a device group, and `master_observed_at`
  on a stack;
- in a file: the columns `observed_at` and `master_observed_at`;
- in a filter: `observed_at:gte:2026-11-02T10:00`.

So `2026-11-03T09:00:00` is nine in the morning where the application is, as a person
reads it on a page, and with the zone as it is installed that is
`2026-11-03T14:00:00Z`. A time that names its zone, `2026-11-03T09:00:00Z` or
`2026-11-03T09:00:00-05:00`, is that moment, as before. **A script that means UTC
writes the `Z`.** One that has been sending times with no zone and meaning UTC adds
it, or its times are read as local ones from this release on.

The moments that are already stored are not changed. A moment that 0.4.1 took from a
time with no zone was stored as that hour in UTC, and it stays that moment: the API
gives every time in UTC with a `Z`, and a page shows it in the application's zone, as
both did. Where such a time was meant as a local one, enter it again.

Two smaller things read differently. The reason that an item gives for a health that
is not known names the condition it has: `its condition is in-repair, which says
nothing of its health, and nothing is observed` for a condition of your own, and `its
condition is untested, and nothing is observed`. The health itself is as it was. And
the item grid of the web UI shows Estimated value only when it is asked for, in the
column chooser; a layout that a person has saved is as they saved it.

In the examples, NetConfig Manager is one licence, of quantity 1, where it had 250,
which multiplied its support cost. Where the examples of 0.4.1 are loaded, loading
`examples/items.csv` again changes that one item.

Going back to 0.4.1 needs no backup, because the schema is the same and 0.4.1 reads
the database as 0.4.2 leaves it:

```bash
sudo apt install --allow-downgrades ./hirdir_0.4.1_amd64.deb
```

The command goes through and starts the service, and that is all. What was entered
with 0.4.2 stays, and a moment that 0.4.2 read from a time with no zone stays the
moment it was read as.

### From 0.4.2 to 0.5.0

The schema goes from revision `0006` to `0007`. Seven tables are added: `contacts`,
`operators`, `regions`, `sites`, `locations`, `contact_assignments` and `owner_members`. All of
them are empty after the upgrade.

The `items` table gains three columns, `location_hid`, `planned_location_hid` and
`operator_hid`, and the `device_groups` table the same three. To add a column that refers to another
table, SQLite makes each of the two tables anew and copies every row across, inside
the one transaction that the whole upgrade runs in. Nothing you have is changed by it.
Every item, device group, membership, network, address, owner and choice is as it was,
field for field and at the `row_version` it had, and every item has its history. The
audit trail holds no event of the upgrade.

What is new is empty until somebody fills it in. No item and no group has an operator:
a report by operator has one row, of what nobody is assigned to. No item and no group is anywhere:
each has no location, the tree of places is empty, and every item is counted under
"nowhere". An item or a device group that is already with an owner outside the team is
marked as an exception from now on, with the reason that owner has always had to have.
`GET /api/v1/items?filter=owner_exception:eq:true` lists the items.

**The counts by owner may change.** From 0.5.0 an item with no owner of its own, and
none from an item above it, has the owner of the device group it is a member of.
Nothing that is held changes, and no item is written to, but such an item is no longer
counted as nobody's: in a report by owner it moves from the blank row to its group's
row, and where that owner is outside the team it is marked as an exception. To see
before the upgrade what will move, list the members of groups that have an owner and
have none themselves; after it,
`GET /api/v1/items?filter=owner_hid:empty:true effective.owner_hid:empty:false` lists
every item that has its owner from above.

The lists of contact roles and of location kinds are filled with their defaults:
`shipping`, `technical`, `federal`, `operational` and `escalation`, and `building`,
`floor`, `room`, `rack`, `warehouse` and `other`. A value that a site had entered in
either list is left as it is.

Three things answer differently from now on, for a script that reads them:

- `GET /reports/management` and `hirdir report management` with no `by` are by site:
  the answer has one row for each site, and `by` says `site` where it was `null`.
  Until items are given locations there is one row, of the items that are nowhere,
  beside the totals, which are as they were.
- The record of an owner lists its `tags` and its `members`, and the record of an item
  and of a device group the `location` it is at and its `operator`.
- A file of items or of device groups may have a `location` column, which 0.4.2
  rejected as unknown. An export of the columns that can be set writes it.

`/etc/hirdir/config.toml` gains no setting, and `/etc/nginx/snippets/hirdir.conf` is
the one 0.4.2 wrote, so the upgrade says nothing of either and nginx is not reloaded.

The package now carries sixteen example files, where it carried nine: see
[Try it with the examples](#try-it-with-the-examples).

Going back to 0.4.2 is as under
[Going back to the release before](#going-back-to-the-release-before). The backup of
this upgrade is at revision `0006`. 0.4.2 knows no region, site, location or contact,
so whatever was entered of those with 0.5.0 is lost with the rest that was entered
since the upgrade.

### From 0.5.0 to 0.6.0

The schema goes from revision `0007` to `0008`. Eight tables are added: `agreements`,
`contracts`, `contract_coverage`, `purchase_requests`, `purchase_lines`,
`external_systems`, `registrations` and `capacity_lines`, and with them the list of
capacity categories is filled. All of the tables are empty after the upgrade.

The `items` table gains one column, `purchase_line_hid`. To add a column that refers
to another table, SQLite makes the table anew and copies every row across, inside the
one transaction that the whole upgrade runs in. Nothing you have is changed by it.
Every record is as it was, field for field and at the `row_version` it had, and every
item has its history. The audit trail holds no event of the upgrade.

What is new is empty until somebody fills it in. No item is under a contract: on the
coverage report every major item in Assigned, Test, Prod or Down is in service with no cover,
which is true until the contracts are entered, and the first page says how many. No
item arrived on a purchase line, nothing is registered with an external system, and
there is no capacity line: the capacity report shows the support weight of the
inventory as demand, and no supply.

The list of capacity categories is filled with its defaults: `staff`,
`professional_services`, `smart_hands`, `tools`, `services` and `other_work`. A value
that a site had entered in the list is left as it is.

Three things answer differently from now on, for a script that reads them:

- The record of an item has `covered`, `covered_until`, `contract_count`, `coverage`,
  `registrations`, `group_registrations`, `purchase_line_hid` and `purchase_line`, and
  the record of a device group has `registrations`.
- `GET /reports/summary` and `GET /reports/management` take `by=contract`, which 0.5.0
  refused.
- A file of items may have a `purchase_line` column, which 0.5.0 rejected as unknown.
  An export of the columns that can be set writes it.

Among the settings that an Admin changes in the application, which `GET
/api/v1/settings` lists, there is one more, `service_states`, the lifecycle states in
which an item is in service for the coverage report: Assigned, Test, Prod and Down
until it is changed. It is no setting of the configuration file:
`/etc/hirdir/config.toml` gains none, and `/etc/nginx/snippets/hirdir.conf` is the one
0.5.0 wrote, so the upgrade says nothing of either and nginx is not reloaded.

The package now carries twenty-five example files, where it carried sixteen: see
[Try it with the examples](#try-it-with-the-examples).

Going back to 0.5.0 is as under
[Going back to the release before](#going-back-to-the-release-before). The backup of
this upgrade is at revision `0007`. 0.5.0 knows no contract, purchase request,
external system or capacity line, so whatever was entered of those with 0.6.0 is lost
with the rest that was entered since the upgrade.

### From 0.6.0 to 0.6.1

The schema stays at revision `0008`: 0.6.1 has no migration. Nothing that is held is
changed by the upgrade. Every record is as it was, field for field and at the
`row_version` it had, and the upgrade writes no audit event. It takes its backup and
stops and starts the service all the same. `/etc/hirdir/config.toml` gains no setting,
and `/etc/nginx/snippets/hirdir.conf` is the one 0.6.0 wrote, so the upgrade says
nothing of either and nginx is not reloaded.

Some of what is held is said or read differently from now on, for a script that reads
it. Each is a field, a route or a column more beside what 0.6.0 gave; the one value
that reads otherwise is the dates of an earlier term:

- **An earlier term of a contract has the dates it had.** A contract with no dates of
  its own takes its period from its agreement, and 0.6.0 gave an earlier term of such
  a contract, in `GET /contracts/{hid}/terms`, with blank dates. 0.6.1 gives those of
  the agreement's term that was in force when the contract's term began, as the
  agreement stood then, read from its audit trail: a renewal of the agreement entered
  afterwards does not change them (D-163).
  Each date says where it came from, `starts_on_source` and `ends_on_source`, `own`,
  `agreement` or `none`, and the term names the agreement the contract was in,
  `agreement_hid`. This holds for the renewals entered with 0.6.0 as well.
- **An agreement lists its own earlier terms**, `GET /agreements/{hid}/terms`, which
  0.6.0 did not have: each with its number, its period, its cost, its purchase
  reference, and when the renewal that ended it was entered and by whom, read from
  the audit trail in the same way, so the agreements that were renewed with 0.6.0 have
  theirs. A renewal entered early, whose term is still to begin, has ended no term yet.
- **A contract says what its agreement gives.** Each field of `effective` on a contract
  has `from_agreement` beside its value and its source, and the reseller
  `from_agreement_label`: what the agreement gives for that field today, whether the
  contract overrides it or not. It is blank for a contract in no agreement.
- **An item on a purchase line is of the line's model.** 0.6.0 let an item be put on a
  line of another model, by hand or by a file. From 0.6.1 an item that is put on a line
  and names no model takes the line's, one that names another is refused with `422` on
  `catalog_entry_hid`, and the model of an item on a line is not changed to another
  while it is there. **What 0.6.0 let in is left as it is**, and an edit of anything
  else of such an item goes through. It is reported, to be put right: the record of an
  item and the item list have `purchase_line_mismatch`, and each purchase line counts
  its own, `mismatched_items`. `GET /api/v1/items?filter=purchase_line_mismatch:eq:true`
  lists them, and with `include_archived=true` the retired and the archived among
  them. An item is put right by giving it the line's model, or by taking it off the
  line. The `purchase_line` of an item's record names the line's model,
  `catalog_entry_hid`.
- **The contracts that still count an item out of service** are on its record,
  `out_of_service_contracts`, and are fields of the item list,
  `out_of_service_contract.number` and `out_of_service_contract.hid`, to filter and
  sort by, as `contract.number` and `contract.hid` are for the contracts that cover it
  today. They are blank for an item in service.
- A file of items has the columns `out_of_service_contracts`, the numbers of those
  contracts, and `purchase_line_mismatch`, and a file of purchase lines the column
  `mismatched_items`. An export writes them when they are asked for, and an import
  passes over them, so such a file is taken back as it is.
- `hirdir agreements show` prints an agreement with its earlier terms, and `hirdir
  contracts show` marks a date of an earlier term that was the agreement's, and says
  beside an override what the agreement gives.

Going back to 0.6.0 needs no backup, because the schema is the same and 0.6.0 reads
the database as 0.6.1 leaves it:

```bash
sudo apt install --allow-downgrades ./hirdir_0.6.0_amd64.deb
```

The command goes through and starts the service, and that is all. What was entered
with 0.6.1 stays. 0.6.0 then gives the earlier terms of a contract with no dates of its
own blank dates again, has no list of the earlier terms of an agreement, and lets an
item onto a line of another model again. It refuses a file of items with the column
`out_of_service_contracts` or `purchase_line_mismatch`, and one of purchase lines with
`mismatched_items`, as having a column it does not know.

### From 0.6.1 to 0.7.0

The schema goes from revision `0008` to `0009`. Four tables are added:
`contract_contacts`, the contacts that an agreement or a contract names;
`capacity_line_targets`, the staff lines that a line of capacity multiplies;
`renewal_alert_views`, what each person last saw of the renewal alert; and
`capacity_records`, the capacity balance kept week by week. Columns are added to what
is there, and each of them holds nothing, or says no, until somebody sets it:

- `catalog_entries` gains `do_not_renew`, false, and `links`, none, and `items`
  gains `do_not_renew`, blank, so that every item has its model's;
- `regions`, `sites` and `locations` gain `links`, none;
- `contracts` gains `ends_with_term` and `next_with_agreement`, both false;
- `purchase_lines` gains `part_number` and `description`, blank, and its model may now
  be blank. To change what a column may hold, SQLite makes the table anew and copies
  every row across, inside the one transaction that the whole upgrade runs in. Every
  line keeps its model;
- `capacity_lines` gains `effect`, `add` on every line, and `factor` and `share`,
  blank, and its `quantity` and `units_each` may now be blank. It is made anew in the
  same way, and every line keeps its quantity and its units;
- `import_jobs` gains `rows_done`, `applied` and `stale`, and `import_rows`
  `applied_outcome` and `applied_reasons`.

**One thing that is held changes, and is meant to.** A job that 0.6.1 applied was
applied whole, in one transaction: the upgrade gives it the counts that an apply keeps
from now on, `rows_done` its rows and `applied` the rows it applied, so that
`GET /api/v1/imports/<HID>` says what it was. Nothing else is changed: every other
record is as it was, field for field and at the `row_version` it had, and every item
has its history. No model or item is flagged not to be renewed, no contract is marked,
no line loses its model, and the upgrade writes no audit event.

**What the server does by itself.** From 0.7.0 the service has two things to do at
set times, by the clock of the application's time zone. Each Monday just after
midnight it records the capacity balance of the week, and it does so when it starts in
a week that has none. So the first start after the upgrade makes the first record, of
what was carried over, with one audit event that the system makes, `create` of a
`capacity_record` with `via` of `system`; somebody may record the week again by hand,
or correct its figures with a reason. Each day just after midnight, and when it starts,
it works out the renewal alert of the day, which writes nothing. A time that passed
while the service was stopped is not made up for, but the record of a week is made at
the next start.

**One server to a state directory.** While it runs, the service holds a lock on
`/var/lib/hirdir/server.lock`, a file of its own that it makes there. A second
`hirdir admin serve` on the same directory stops at once with `another hirdir server
is running on /var/lib/hirdir: stop it first`, so that it cannot take for stopped an
import that the first is applying. `systemctl restart hirdir` lets the lock go before
the service starts again.

**Imports are applied in the background.** For a script this is the change to look
at:

- `POST /api/v1/imports/<HID>/apply`, and the apply of a bulk edit, answer `202` at
  once with the job, which is `queued` or `applying`, where 0.6.1 answered `200` with
  the job applied. The server applies it in a worker of its own, 50 rows to a
  transaction. A script waits for `GET /api/v1/imports/<HID>` to say `applied`, or
  `stopped`, before it goes on; one that previews the next file of the load order
  straight away finds the records of this one not yet there. `hirdir import --apply`
  waits by itself and shows how far it has got, unless it is given `--no-wait`.
- A row whose record was changed by somebody after the preview is no longer a `409`
  for the whole file: it is left out as `stale`, with the reason, and the rest are
  applied. The job counts them, `applied` and `stale`, and each row says what the
  apply did with it, `applied_outcome`.
- A job that stopped partway, because the service stopped, is `stopped`, and the same
  `POST` resumes it from the first row it had not applied.
- A job that failed with 0.6.1 stays `failed`, and cannot be applied: preview the file
  again.

**Settings in place of what was held in the code.** Five values that were fixed in
0.6.1 are settings of the inventory, each at the value 0.6.1 used until an Admin
changes it on the Settings page or by `PUT /api/v1/settings/<key>`:
`renewal_warning_days`, 90, how far ahead a contract counts as ending soon;
`renewal_pending_overdue_days`, 60, how long a renewal may be pending before it is
overdue; `end_of_life_within_days`, 730, and `end_of_life_date`, `ldos`, what the
end-of-life report looks for unless asked; and `max_items_per_request`, 1000, how many
items one request may cover, add to a group or receive. `GET /api/v1/settings` lists
them with the rest, and then the values that stay fixed, each with `fixed` true and
the decision that fixed it. Nothing reads differently until one of them is changed.

**The configuration file is written by the application.** `hirdir admin config`
writes a complete `/etc/hirdir/config.toml`, every key at its default and commented
out, and the file the package ships is written by it; see
[Configuration](#configuration). 0.7.0 adds no setting to the file, only a line that
says what `[database] url` is for, so the upgrade leaves `/etc/hirdir/config.toml` as
it is, edited or not, keeps no copy beside it and says nothing of it, and `sudo
hirdir-setup --settings` finds nothing to change. A site that wants the new comments
writes the file afresh from the one it has, and compares the two:

```bash
sudo hirdir admin config --current --output /etc/hirdir/config.toml.new
sudo diff /etc/hirdir/config.toml /etc/hirdir/config.toml.new
```

`/etc/nginx/snippets/hirdir.conf` is the one 0.6.1 wrote, so the upgrade says nothing
of it and nginx is not reloaded.

Some of what is held is read differently from now on, for a script that reads it:

- The coverage report counts a sixth section, `not_renewed`: an item in service that
  no contract covers and is flagged not to be renewed is no gap, and is left off
  `uncovered` and `expiring`. Until something is flagged it counts nothing, and the
  other counts are those of 0.6.1.
- The capacity report lists the lines that multiply, `multiplying_lines`, and beside
  its one balance the demand of each region, `demand_by_region`.
- The earlier terms of a contract, `GET /api/v1/contracts/<HID>/terms`, are the parts
  of its history, each with when and how it began, and a contract that joined or left
  an agreement with 0.6.1 has a part more for it, read from the audit trail.
- A purchase line says whether it is `tracked`, and a request is received in full
  once every tracked line has arrived.
- The records of a catalog entry, an item, a place, an agreement and a contract have
  the fields above, and the files of them the columns, which 0.6.1 rejected as unknown.
- `GET /api/v1/reports/renewals`, `GET /api/v1/renewals/alert` and
  `/api/v1/capacity-records` are new.

The package now carries twenty-six example files, where it carried twenty-five: the
contacts of the contracts are new. See [Try it with the examples](#try-it-with-the-examples).

Going back to 0.6.1 is as under
[Going back to the release before](#going-back-to-the-release-before), with the backup
of this upgrade, which is at revision `0008`:

```bash
sudo apt install --allow-downgrades ./hirdir_0.6.1_amd64.deb
sudo hirdir admin restore /var/lib/hirdir/backups/hirdir-<time of the upgrade>.db
sudo dpkg --configure hirdir
```

The first command stops at the database, as it is meant to. 0.6.1 knows no contact of
a contract, no flag not to renew, no line that is not tracked or that multiplies, no
record of the balance and no link, so whatever was entered of those with 0.7.0 is lost
with the rest that was entered since the upgrade.

### From 0.7.0 to 0.8.0

The schema goes from revision `0009` to `0010`. Eight tables are added, for the
circuits and what is known of them:

- `circuits`, the telecommunication circuits, each with its two sides, its primary
  carrier and the number that carrier gives it;
- `circuit_carriers`, the carriers of a circuit beside its primary one, each with its
  part and its own number;
- `circuit_costs`, the lines of what a circuit costs a month, a credit among them;
- `circuit_devices`, the items and device groups that a circuit connects, each on a
  side;
- `vendor_contacts`, the account team and the support desk that a vendor names once,
  for every circuit of that carrier;
- `circuit_contacts`, the contacts that a circuit names of its own, in place of its
  carrier's or of what the location of a side gives;
- `circuit_groups` and `circuit_group_members`, the groups that circuits are looked
  at and costed in.

`regions`, `sites` and `locations` each gain `support_weight`, blank. To add it,
SQLite makes each of the three tables anew and copies every row across, with its
indexes, inside the one transaction that the whole upgrade runs in: every place keeps
its addresses, its shipping instructions, its operator, its links and the contacts
assigned there. Two lists are loaded with their defaults: `circuit_type`, seven types
from `internet` to `other`, and `carrier_role`, four parts from `local_exchange` to
`other`. 0.7.0 has neither list, and a value that a site has put into one by other
means is left as it is.

**Nothing that is held changes.** Every record is as it was, field for field and at
the `row_version` it had, and every item has its history. No place is given a weight,
no setting is set, there is no circuit and no contact of a vendor until somebody enters
one, and the upgrade writes no audit event.

**What the server does by itself.** Each day just after midnight, and when it starts,
the service works out the long reports and keeps them, for the view each page opens
with: the coverage report, the renewal worklist and the summary of the renewal alert, as
0.7.0 did, and now the capacity report as well. It writes nothing. A report so kept is
given to every person alike while nothing has changed that it is worked out of; any
change leaves it to be worked out again when it is next asked for. An Admin can see
what is kept, `GET /api/v1/kept-answers`, and have each kept answer worked out anew and
compared, `POST /api/v1/kept-answers/check`, which should find none that differs. The
record of the capacity balance of each week is made as it was.

**Settings.** Seven settings of the inventory are new. Six are the weights, each blank
until an Admin sets one, and so changing nothing until then: `default_item_weight` and
`minimum_item_weight`, for the major items, `default_site_weight` and
`minimum_site_weight`, and `default_circuit_weight` and `minimum_circuit_weight`. A
default is had by what has no weight of its own, and a minimum raises a weight below
it. `GET /api/v1/settings` lists each with a `default` of null. The seventh,
`circuit_cost_side`, is `a`: a new circuit counts its cost and its support weight at
the site of its A side unless an Admin makes it `z`, and a change of it changes no
circuit that there is. 0.8.0 adds no setting to `/etc/hirdir/config.toml`, so the
upgrade leaves the file as it is, edited or not, and says nothing of it, and
`/etc/nginx/snippets/hirdir.conf` is the one 0.7.0 wrote, so nginx is not reloaded.

Some of what is held is read differently from now on, for a script that reads it:

- The capacity report gives its `support_weight` in its parts, `items_weight`,
  `places_weight` and `circuits_weight`, with how many items, sites and circuits
  counted at a default, `defaulted`, and how many were raised to a minimum, `raised`.
  Until a place or a circuit is given a weight, or an Admin sets a default, the whole
  is the items', as it was, and the other counts are 0. A record of the capacity
  balance made before 0.8.0 has no parts, and gives them as null.
- The capacity report is kept, as above, and `POST /api/v1/reports/capacity/try`
  answers it beside what other weights and staff lines would make of it, saving
  nothing.
- A region, a site and a location have `support_weight`, and a site its weight in
  force, `effective.support_weight`; the weight in force of an item says
  `raised_from`, which is null until a minimum raises it.
- The record of an item and of a device group lists the circuits it is connected to,
  `circuits`, and that of a vendor its contacts, `contacts`: both empty until one is
  entered.
- The files of regions, sites and locations have a `support_weight` column, which
  0.7.0 rejected as unknown, and there are seven kinds of file more, of the contacts
  of vendors, circuit groups, circuits, their carriers, their cost lines, their
  contacts and their devices.
- `/api/v1/circuits`, `/api/v1/circuit-groups`, `/api/v1/vendors/<HID>/contacts`,
  `GET /api/v1/reports/circuit-costs` and `/api/v1/kept-answers` are new, and so are
  `hirdir circuits`, `hirdir circuit-groups`, `hirdir report circuit-costs` and
  `hirdir report capacity --try`.

The package now carries thirty-three example files, where it carried twenty-six: the
contacts of vendors, and six of circuits. See
[Try it with the examples](#try-it-with-the-examples).

Going back to 0.7.0 is as under
[Going back to the release before](#going-back-to-the-release-before), with the backup
of this upgrade, which is at revision `0009`:

```bash
sudo apt install --allow-downgrades ./hirdir_0.7.0_amd64.deb
sudo hirdir admin restore /var/lib/hirdir/backups/hirdir-<time of the upgrade>.db
sudo dpkg --configure hirdir
```

The first command stops at the database, as it is meant to. 0.7.0 knows no circuit, no
circuit group, no contact of a vendor, no weight of a place and none of the seven
settings, so whatever was entered of those with 0.8.0 is lost with the rest that was
entered since the upgrade.

### From 0.8.0 to 0.9.0

The schema goes from revision `0010` to `0011`. Two tables are added, for the reference
files:

- `reference_files`, the references: each a file kept by `hirdir`, with the name it
  was uploaded with, its type, its size and the checksum of its content, or a link to
  a file kept elsewhere, and each with a title, a kind and notes;
- `reference_attachments`, the records a reference is on, each a catalog entry, a
  region, a site, a location, a circuit or an item.

One list is loaded with its defaults: `reference_kind`, twelve kinds from `photograph`
to `other`. 0.8.0 has no such list, and a value that a site has put into one by other
means is left as it is.

**Nothing that is held changes.** Every record is as it was, field for field and at
the `row_version` it had, and every item has its history. There is no reference until
somebody adds one, and the upgrade writes no audit event.

**Where the files are.** The content of a reference file is kept beside the database
and never in it, in `/var/lib/hirdir/files/`, which the upgrade makes, for the `hirdir`
user alone, empty. Each backup puts the content its database names into
`/var/lib/hirdir/backups/files/`, as under [Backup and restore](#backup-and-restore);
the backup that the upgrade takes is of the database of 0.8.0, which names none. When
the service starts it removes what an upload that was cut short left behind, and
content that no reference names and that is more than a day old.

**Settings.** One setting of the inventory is new, `reference_file_types`: the
extensions of the files a reference may be, twenty-four of them, from `jpg` to `zip`,
until an Admin changes it. `GET /api/v1/settings` lists it, and beside it two values
that are fixed, `refused_file_types`, the web pages, scripts and programs that are never
taken, and `max_attachments_per_request`. The configuration file has one key more,
`max_reference_megabytes` under `[files]`, the largest reference file, 100 MB unless it
says otherwise. The upgrade puts it into `/etc/hirdir/config.toml`, commented out at its
default, and says so: `hirdir: /etc/hirdir/config.toml has the new settings of this
version, commented out at their defaults: files.max_reference_megabytes. Nothing you set
was changed.`

**nginx.** The limit of a body in `/etc/nginx/snippets/hirdir.conf` goes from `20m` to
`100m`, the larger of the two limits of the configuration file, and the upgrade writes
the snippet again and reloads nginx, and says so, as in step 4 above. From now on the
line is written from the configuration file, by every upgrade and by `sudo
hirdir-setup --renew`, and is no longer changed by hand. A site that raised it by hand
with 0.8.0, together with `max_megabytes`, as this page then said to, has its snippet
written again all the same, with the larger of its two limits: with `max_megabytes =
50` the line says `100m`, and with `max_megabytes = 250` it says `250m`. A limit
raised in the snippet alone, which 0.8.0 did not take either, and one lowered there,
come to the larger of the two of the configuration file as well: set the limits you
want there, and run `sudo hirdir-setup --renew && sudo systemctl restart hirdir`. A
snippet changed by hand in anything more is left as it is, as before, and then lets
no upload over 20 MB through: bring over the new limit by hand. A load balancer or
another proxy in front of nginx has to let 100 MB through for an upload.

Some of what is held is read differently from now on, for a script that reads it:

- A body between 20 and 100 MB that is not the upload of a reference file, an import
  among them, which nginx refused with its own page, is refused by `hirdir` itself,
  with a `413` problem document that says the limit.
- The page's `Content-Security-Policy` allows `img-src 'self' blob:`: a picture that
  the page has fetched itself, which is how it shows a photograph of a reference.
- `/api/v1/reference-files` and `GET /api/v1/<records>/<HID>/references`, for catalog
  entries, regions, sites, locations, circuits and items, are new, and so is `hirdir
  references`.
- `hirdir admin backup` puts the files into `backups/files/`; `hirdir admin restore`
  takes them back from the `files/` beside the backup or from `--files DIR`, and
  refuses, before it changes anything, where some are missing, unless
  `--allow-missing-files` is given; `hirdir admin reset` erases every reference with
  its content; and `hirdir admin check` has a line for the files, `reference files:`,
  and fails where a reference names content that is not there.

Going back to 0.8.0 is as under
[Going back to the release before](#going-back-to-the-release-before), with the backup
of this upgrade, which is at revision `0010`:

```bash
sudo apt install --allow-downgrades ./hirdir_0.8.0_amd64.deb
sudo hirdir admin restore /var/lib/hirdir/backups/hirdir-<time of the upgrade>.db
sudo dpkg --configure hirdir
```

The first command stops at the database, as it is meant to. 0.8.0 knows no reference
and no kind of file, so every file that was uploaded and every link that was made with
0.9.0 is lost with the rest that was entered since the upgrade. 0.8.0 reads neither
`/var/lib/hirdir/files/` nor `/var/lib/hirdir/backups/files/`, and leaves both as they
are, with what was uploaded in them: remove them once you are sure, or leave them for
0.9.0 to tidy when it is installed again. 0.8.0 does not know the snippet that 0.9.0
wrote either, takes it for one changed by hand, leaves it as it is and says so: nginx
then lets 100 MB through, and 0.8.0 refuses an import over 20 MB itself, or nginx
answers it with a `502`. To have the snippet of 0.8.0 back, copy
`/usr/share/hirdir/nginx/snippet.conf` over it, then give it the prefix it had with
`sudo hirdir-setup --prefix`, or, under `/hirdir/`, run `sudo nginx -t && sudo
systemctl reload nginx`.

### From 0.9.0 to 0.9.1

The schema stays at revision `0011`: 0.9.1 has no migration. Nothing that is held is
changed by the upgrade. Every record and every reference file is as it was, at the
`row_version` it had, and the upgrade writes no audit event. It takes its backup and
stops and starts the service all the same. `/etc/hirdir/config.toml` gains no setting,
and `/etc/nginx/snippets/hirdir.conf` is the one 0.9.0 wrote, so the upgrade says
nothing of either and nginx is not reloaded.

Two things are new:

- **`hirdir admin load-examples`** loads the examples into an empty inventory with one
  command, with the service stopped, and `hirdir admin reset` takes them again: see
  [Try it with the examples](#try-it-with-the-examples). The package carries a copy of
  the examples inside the application for it, in `/opt/hirdir/venv/`, beside the one in
  `/usr/share/doc/hirdir/examples/`. It refuses an inventory that holds any record.
- **A restore tidies what it sets aside.** `/var/lib/hirdir/files.before-restore/` holds
  what undoing the last restore takes, and no more, as under
  [Backup and restore](#backup-and-restore). What the restores of 0.9.0 set aside there
  stays until the first restore of 0.9.1, which lets go of what undoing it does not
  take, and says how many files: to keep them, copy the folder elsewhere first.

Going back to 0.9.0 needs no backup, because the schema is the same and 0.9.0 reads
the database as 0.9.1 leaves it:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.0_amd64.deb
```

The command goes through and starts the service, and that is all. What was entered
with 0.9.1 stays, the examples among it, but 0.9.0 has no `hirdir admin load-examples`,
and its restores let `files.before-restore/` grow again.

### From 0.9.1 to 0.9.2

The schema stays at revision `0011`: 0.9.2 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting, and `/etc/nginx/snippets/hirdir.conf` is the one 0.9.1 left, so the upgrade says
nothing of either and nginx is not reloaded.

What is new is in the web page:

- **A page opens with the menu bar in view.** Until 0.9.1 most pages opened scrolled
  down, past the menu bar.
- **The name of the product.** An Admin gives it the site's own name in Admin ›
  Settings, `product_name`, such as `Example Inventory`: the menu bar, the browser's tab, the sign-in
  page and the names of downloaded files then use it. The commands, the package, the
  service and the paths on the host keep the name hirdir.
- **Whom to ask.** An Admin names the team that runs the installation in the same
  place, `help_organization`, `help_email`, `help_phone` and `help_url`, and About lists
  them for everybody who signs in. `help_on_sign_in` lists them on the sign-in page too,
  which anyone who reaches the site sees; it is off unless an Admin turns it on.

For a script that reads the API: `GET /about` answers `product_name` and `help` as well;
`GET /settings` lists the six new settings; and once a product name is set, the file
`POST /exports` names in `Content-Disposition` begins with it, as
`Example-Inventory-items-20261116T091500-0500.csv`, not with `hirdir-`.

Going back to 0.9.1 needs no backup, because the schema is the same and 0.9.1 reads
the database as 0.9.2 leaves it:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.1_amd64.deb
```

The page is named hirdir again and About names nobody. The settings of 0.9.2 stay in
the database, unread by 0.9.1, and are in force again after the next upgrade.

### From 0.9.2 to 0.9.3

The schema goes from revision `0011` to `0012`. **This upgrade changes what is held**,
which a release before 1.0.0 may do:

- **Every person is a contact.** A user no longer keeps a display name or an email of
  its own: it is the contact it names, and shows that contact's name, email and two
  numbers. The upgrade gives each user that is no service account and has a display
  name or an email a contact: the contact that already has that email, which is left as
  it is; for a user with no email, or one not of the form name@host, the one contact
  of its display name, as a file finds a contact by name; or a new contact with the user's display name, or its
  username where it had none, and its email where it is of the form name@host. The users that may sign in go
  before those that are disabled, so of two users of one email the one still in use is
  given the contact and the other none. Then `display_name` and `email` are dropped
  from the users, so a service account is shown by its username and loses the display
  name it had. The audit event of each user that had either, by `system`, holds what was
  dropped and the contact it was given; each contact made and each contact given to a
  user has one too.
- **Contacts gain `phone2`**, a second number, blank.
- **A reset keeps the contact each user is**, with its history, as it keeps the accounts.
- **The kinds of external system are a list**, `system_kind`, loaded with the eight
  kinds that were fixed, `monitoring` to `other`, which an Admin or Inventory now
  renames, adds to and makes inactive in Admin › Choices. Every system keeps its kind.

An operator keeps its contact. It is **internal** where that contact is a user's and
**external** where it is not, so after the upgrade an operator whose contact the upgrade
gave to a user is internal, and the others are external until somebody puts a user's
contact behind them; one whose contact is retired is open, and is neither.

What else is new:

- **A setting is changed where it is listed**: Change opens the form beneath the row
  of the setting.
- **A username is changed** by an Admin, on the page of the user. The user signs in
  under the new name; its sessions and tokens are kept.

For a script that reads the API: a user answers `contact`, and `display_name` and
`email` from it, which `PATCH /users/{hid}` no longer takes; it takes `username` and
`contact_hid`, and `POST /users` takes `contact_hid` or `contact`. A contact answers
`is_user`, `user` and `phone2`; an operator answers `scope` and its contact's numbers; and
`external_systems.kind` is any value of the `system_kind` list, up to 40 characters,
which `GET /choices?list=system_kind` gives. `hirdir admin create-user` takes `--name`,
`--email`, `--phone` and `--phone2`.

Going back to 0.9.2 is by the backup the upgrade took, as under
[Going back to the release before](#going-back-to-the-release-before): what was entered
since is lost, and the users have their display names and emails again.

### From 0.9.3 to 0.9.4

The schema stays at revision `0012`: 0.9.4 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting, so the
upgrade says nothing of it.

What is new:

- **A minor item's own groups come first.** A minor item that is a member of a group of
  its own, an optic in a group of optics, has that group's operator, location, planned
  location and owner where it has none of its own, before those of the item it is in. Such
  an item may show another value in force after the upgrade; it is worked out when it is
  read, and nothing is written to it. A retired group passes nothing down to the groups
  nested in it.
- **Why a value is what it is**, on the page of an item and of a group; **what an operator
  is on**, drawn on its page; and **a leaderboard**: a rank and a bar on every table of the
  reports, the operators, how each has its items, and the device groups on the Scoreboard.
- **The reports by group and by model**, and the items of each model on the Catalog.

For a script that reads the API: `GET /items/{hid}/resolution`,
`GET /device-groups/{hid}/resolution` and `GET /operators/{hid}/assignments` are new; the
item list has `effective.operator_hid.source`, `effective.operator_hid.source_hid` and
`group`; `by` on the summary and the management report takes `group` and `model`, and a row
answers what is said of its group, its model or how its operator's items have it; and a
catalog entry answers `items`.

Going back to 0.9.3 needs no backup, because the schema is the same and 0.9.3 reads the
database as 0.9.4 leaves it:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.3_amd64.deb
```

### From 0.9.4 to 0.9.5

The schema stays at revision `0012`: 0.9.5 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting, so the
upgrade says nothing of it.

What is new is in the web UI alone, for the work of each day:

- **Finding.** A box in the menu bar, Find an item, on every page; plain words in the
  filter box of every list; and a box, Find a place, on Geography.
- **Adding and changing an item.** Create and add another like it, on the form of a new
  item; Change beside the first facts of an item, which moves to that field; Save in
  reach at the foot of the window; and what a page answers to a change kept in view.
- **Places and counts.** A place's contacts above its files, with links to write and to
  call; Home's totals sooner, and its totals of health as links; the Scoreboard in
  tables of twenty rows with the rest behind a button.

A layout of the list of items that a person kept before the upgrade, which sorting or
filtering the list once does, stays as it was. Reset layout and filters, under the list,
brings the columns of 0.9.5: Site and Location shown from the start, within a window
1280 pixels wide.

For a script that reads the API: nothing changed. The OpenAPI document differs from
that of 0.9.4 only in its version.

Going back to 0.9.4 needs no backup, because the schema is the same and 0.9.4 reads the
database as 0.9.5 leaves it:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.4_amd64.deb
```

A minor item then has its values from the item it is in first, as 0.9.3 had it.

### From 0.9.5 to 0.9.6

The schema stays at revision `0012`: 0.9.6 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting, so the
upgrade says nothing of it.

What is new, for the work of each day:

- **Stacks.** A switch joins a stack in one step, taking the stack's name and place; a
  member that leaves is given what becomes of it; a stack is found by its name in Find
  an item; and a member's page says which stack it is in.
- **Forms and lists.** A catalog entry is chosen by searching, and a model that is not
  in the catalog is added from New item; a list keeps its place when a person opens a
  row and comes back; what is typed after a save is kept.
- **Contacts, reports and refusals.** A contact's page lists every record that names
  it; a count of the summary and of the management report opens the items it counts; a
  duplicate that is refused names the record that has the value.
- **Purchases, vendors and contracts.** Receiving opens ready to type at the line's
  destination site; a vendor's page is a third as long, with its items filtered there;
  the renewal form starts from the term that follows, and the items a contract covers
  are left out of its renewal from the contract's page.

A position in a stack is now held by one member: adding a member at a position that
another current member holds is refused, by the API and by a file. A stack that holds
two members at one position already is left as it is, and nothing else of it is
stopped, until one of the two is changed.

A layout of the list of items that a person kept before the upgrade stays as it was.
Reset layout and filters, under the list, brings the columns of 0.9.6, with Stack
beside Name.

For a script that reads the API: nothing is taken away. `GET /contacts/{hid}/uses` is
new; the summary and the management report answer a `filter` with each count; a
duplicate that is refused has `existing` in its problem document; a member added to a
device group may carry `drop_identity`, `disposition` and `expected_online`, and a
membership ended may carry `item`; and a device group answers `next_position`. A
script that added a member of a stack with no `position` now finds it given the lowest
free one.

Going back to 0.9.5 needs no backup, because the schema is the same and 0.9.5 reads the
database as 0.9.6 leaves it:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.5_amd64.deb
```

### From 0.9.6 to 0.9.7

The schema stays at revision `0012`: 0.9.7 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting, so the
upgrade says nothing of it.

A web page that was open while the upgrade ran goes on working, and says under its menu
bar, the next time its person comes back to it, that a new version has been installed,
with a button, Load again. Nothing is loaded again unasked.

What is new, for the work of each day:

- **A page never stands empty.** One that cannot be drawn says so, with the text of the
  fault to copy, and offers Load again and the first page; and a page that has not
  loaded yet says that it is loading. If the fault page is ever seen, its text is what
  to send to whoever looks after the installation.
- **Lists.** Every value that names another record, a stack, a place, an owner, a
  vendor, a model, opens that record; rows are selected by a box at their left; and the
  rows selected are retired at once by the Inventory role.
- **A wrong import.** A past import lists the records it made. Those that should never
  have been are retired there, or deleted by an Admin where nothing else depends on
  them, with a reason, and the audit trail keeps each record as it was. "Fixing a wrong
  import", in [Interfaces](interfaces.md#fixing-a-wrong-import), says what to do in
  each case.
- **Places.** A place is named in a file, a filter and a command by its codes, as
  `S2 > R102`, as well as by its path of names; and the coordinates of a site or a
  location open a map.

There is one new setting of the inventory, `map_link`, under Admin, Settings: the
address of the map that a place's coordinates open, with `{latitude}` and `{longitude}`
where they go. It is Google Maps unless changed. On a network with no way out to the
internet, blank it, and the coordinates are plain numbers again. Following the link
sends the two coordinates of that place to the map's site, and nothing else.

A layout of a list that a person kept before the upgrade stays as it was, with the
column of boxes added at its left.

For a script that reads the API: nothing is taken away. New are
`POST /items/retire`, `POST /device-groups/retire`, `POST /items/delete`,
`POST /device-groups/delete` and `GET /imports/{hid}/created`; `map_url` on a site and
a location; `place_codes` on an export; `catalog_entry_hid` on an item named by another
record and `vendor_hid` on a contract named so; and a `404` for an item or a device
group that was deleted says so, with when, by whom and why in `deleted`. A script that
asks for a record by a HID it kept must now expect that answer.

Going back to 0.9.6 needs no backup, because the schema is the same and 0.9.6 reads the
database as 0.9.7 leaves it; a `map_link` that was set is kept and not used:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.6_amd64.deb
```

### From 0.9.7 to 0.9.8

The schema goes from revision `0012` to `0014`, in two steps. Neither changes anything
that is held, and neither writes an audit event. The upgrade takes its backup and stops
and starts the service as always. `/etc/hirdir/config.toml` gains no setting, so the
upgrade says nothing of it.

- **`0013`: an item is replaced more than once.** `item_replacements` loses its two
  uniquenesses, of the item that left and of the item that came. Each of the two
  columns gets an index in their place, and the table gets one new uniqueness: the two
  items with the day. Every replacement stays as it was. Each item still says which
  item it replaces and which item replaced it, and lists that one replacement in its
  new `replacements`.
- **`0014`: what runs on a host, and what an external system reports.** `items` gains
  `host_item_hid`, `host_group_hid`, `observed_host_hid` and `host_observed_at`. The
  first three each have a foreign key and an index, and a check says that an item
  names an item or a group as its host, never both. `import_jobs` gains `system_hid`,
  with a foreign key to the external systems, `complete`, and `not_reported`, which is
  0. After the upgrade all of them are empty: no item has a host, and no import was
  read from a system.

Every item of 0.9.7 answers with no host, nothing that runs on it, and nothing to be
looked at, but for one case: **an item of a model of the kind `virtual_machine` is
marked to be looked at, `no_host`**, because it names no host. That includes one that
was entered as installed in its server, as a minor item of it. The counts are as they
were: `count_kinds` gains `virtual_context` and `container`, which no model has yet.

What is new, for the work of each day:

- **What runs on another is an item that names its host.** A model may be of the kind
  Virtual context or Container, beside Virtual machine. An item of those three kinds
  names what it runs on, an item or a stack or a cluster, and what it was seen on. It
  has its location, planned location, owner and operator from its host where it has
  none of its own. Its page says Runs on, and the page of a host lists What runs on it.
- **What runs on a stack runs on the stack.** A member of a stack named as a host
  stands for its stack, and is kept as what the item was seen on. A switch that joins
  a stack, or is made one, hands what runs on it to the stack.
- **A virtual context shows its switch's serial number.** The serial number given for
  one names its switch, which becomes its host, and is not kept on the context.
- **Retiring a host retires what runs on it.** Retire lists them first and asks. A
  stack or a cluster that something runs on is not retired until each is given
  another host or retired. A replacement hands what runs on the item that left to the
  item that came, unless its box is cleared.
- **An import may be read from an external system.** The import of items has Read
  from, a system, and its rows `external_id`, that system's identifier of each: a
  thing renamed or moved in the tool is the same record. With This file is everything
  it reports, an item the system no longer reports is marked Not reported, and is
  neither retired nor changed otherwise. A file that only confirms what is there, as
  a nightly file of a tool mostly does, writes one audit event for the import, not one
  for each thing it confirms.
- **What is to be looked at says so.** An item lists why it is to be looked at: no
  host, a host that is gone, or not reported by a system. The item list filters by it,
  and the first page counts them, each reason a link to the list.
- **Like columns stand in one order on every list**: Location, Site, Region, Planned
  location, then Operator, Owner. A field that must be filled says so in amber.

What to do after the upgrade:

- **Virtual machines entered before 0.9.8.** One of a model of the kind Virtual
  machine is now on the first page's count of what is to be looked at: name its host.
  One whose model was entered as hardware is not marked: give the model the kind
  Virtual machine, or Virtual context or Container, and then name the host. A machine
  entered as installed in its server is put
  right in one change, which takes it out of the server and names the server as its
  host: one press on its page, or a file of items with `host` and `parent` `!clear` on
  its row.
- **`count_kinds`.** An installation that never set it counts virtual contexts and
  containers from now on. One that set it itself keeps what it set, and adds
  `virtual_context` and `container` there, under Admin, Settings, where it wants them
  counted.
- **The columns of the lists.** A browser that kept a layout of a list, from the first
  time its person sorted, filtered or moved a column, keeps the old order until Reset
  layout and filters, under the list. Everyone else sees the new order.

- **An item is replaced, and takes another's place, as often as that happens.** A spare
  that took a place goes back to the pool and takes another. A switch that comes back
  from the manufacturer can take the place of the spare that took its own. The same two
  items cannot be swapped the same way twice on one day: that is refused. An item's page
  lists every replacement it is part of, the latest first.
- **Replace is one press on a member's row** of a group. The form asks for the item that
  comes, the reason and a reference. In a stack it also asks whether the new item takes
  the stack's name and place, and what becomes of the item that left, its condition
  among it. One request does all of it.
- **Make it a stack**, on the page of a switch that stands alone, makes the stack and
  moves the switch's host name, addresses and place to it. New group offers the first
  members of a stack the same box as a member that joins one.
- **An Admin removes a replacement that was a mistake**, with a reason, from the item's
  page. The audit trail keeps the replacement as it was.
- **A region and a site cannot share a code.** A region and a site that already share a
  code are left as they are, and either can still be saved with the code it holds.
- **More links.** For an Admin, the username in the list of contacts links to the user.
  Who made a change, in the audit trail, is a link, and so are the rows of the summary
  and the management report by vendor, owner, site and region.

For a script that reads the API: nothing is taken away. New are
`POST /items/{hid}/make-stack` and, for an Admin, `POST /item-replacements/{hid}/remove`.
An item answers `replacements`, and its `replaces` and `replaced_by` are now the latest
of each. `POST /items/{hid}/replace` takes `drop_identity`, `disposition`,
`expected_online` and `old_item`, and what an item that leaves a group is to have may
name its `condition`. A script that expected `409` for a replacement of an item that was
replaced, or by one that took a place, now gets the replacement made. A row of a file of
replacements is matched by its HID, or by its two items and its day, no longer by the
item that left. An item answers `host_item_hid`, `host_group_hid`, `observed_host_hid`,
`host_observed_at`, `host`, `observed_host`, `host_differs`, `hosted_count` and
`review`; `GET /items/{hid}/hosted` and `GET /device-groups/{hid}/hosted` are new;
`POST /items/retire` takes `dry_run` and answers `hosted`; and `POST /imports/preview`
takes `system` and `complete`, the job answering both and `not_reported`. A script that
retires an item that something runs on now retires that too.

Going back to 0.9.7 is by the backup the upgrade took, as under
[Going back to the release before](#going-back-to-the-release-before). Everything
entered since is lost, including any second replacement of an item and every host
named.

### From 0.9.8 to 0.9.9

The schema stays at revision `0014`: 0.9.9 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting, so the
upgrade says nothing of it.

0.9.9 mends one fault, in the web page. With 0.9.8, a person who opened Items,
Circuits, Catalog, External systems or Capacity, went to another tab of the browser for
five seconds or more and came back, was shown "This page could not be drawn" with the
text `TypeError: Cannot read properties of undefined (reading 'filter')` where the list
had been; with 0.9.6 and before, the window was left blank. The list now stays as it
was, with its rows, its place and what was selected. Nothing was lost by the fault: Load
again brought the list back each time.

A web page that was open while the upgrade ran says under its menu bar, the next time
its person comes back to it, that a new version has been installed, with a button, Load
again. Until it is loaded again it is the page of 0.9.8, and has the fault still.

For a script that reads the API: nothing is changed.

Going back to 0.9.8 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.8_amd64.deb
```

### From 0.9.9 to 0.9.10

The schema stays at revision `0014`: 0.9.10 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same.

**The service is two processes.** The upgrade installs a second unit,
`hirdir-worker.service`, enables it and starts it with the server. It runs `hirdir
admin work`, as the `hirdir` user and under the limits of `hirdir.service`, and does
what no person waits for, which until now was done by threads of the server: it
applies the imports and bulk edits that are asked for, and records the capacity
balance of the week. It listens on nothing. The server, `hirdir.service`, answers
people and does none of that work, so a long import no longer takes the processor
that answers them; both still write through the one writer of the database, so a save
waits its turn behind a batch of an import as before. [The service](#the-service) has
the whole of it. For whoever operates the host:

- `sudo systemctl stop hirdir`, `start` and `restart` act on both units, as they acted
  on the one. Nothing in a script that stops and starts `hirdir` needs to change.
- `systemctl status hirdir-worker` and `journalctl -u hirdir-worker` show the second
  process, whose lines `journalctl -u hirdir` no longer has: an apply that stopped,
  and a record of the week that could not be made.
- `hirdir admin restore`, `hirdir admin reset` and `hirdir admin load-examples` need
  both stopped, which `sudo systemctl stop hirdir` does, and say which of the two
  runs. `restore`, which until now went on whatever ran, refuses too.
- Monitoring that watches `hirdir.service` watches `hirdir-worker.service` as well
  from now on. With the second process down the server answers and nothing looks
  wrong but that no import is applied.
- A site that moved `state_dir`, with a drop-in that gives `hirdir.service` and
  `hirdir-backup.service` their `ReadWritePaths`, gives `hirdir-worker.service` the
  same drop-in before the upgrade, or the second process cannot write there and
  systemd starts it over and over:
  `/etc/systemd/system/hirdir-worker.service.d/`.
- The state directory gains one file, `worker.lock`, empty, which the second process
  holds a lock on while it runs.

**What is done by the clock.** The record of the week's capacity balance is made by
the second process, each Monday a minute after midnight and when it starts in a week
that has none. The long reports are worked out by the server, as before, when it
starts and each night, now at five minutes after midnight: they are kept in the
memory of the process that answers, so that process works them out.

**An apply begins within a second.** The second process looks for work every second.
The server stores an apply that is asked for as `queued`, and the second process makes
it `applying` as it takes it up. So an apply that is asked for while that process is
not running, in the seconds of a restart of `hirdir-worker` for instance, waits as
`queued` and is applied when the process starts. A job that was being applied when
that process stopped is `stopped`, and its reason now reads `the background work
stopped while it was being applied; apply it again to resume`, where it named the
server.

**The server says how it is doing.** The menu bar of every page has a mark of the
server's health, read from the answers the page gets anyway: green where answers are
quick, yellow, orange and red as the slowest of them take longer, each with its own
shape and its word, and it leads to About. About shows, for everyone signed in, the
last ten minutes as the server kept them in its memory: how long answers took, the
least, the average, the most and the 50th, 95th and 99th in a hundred; how many
requests fell in each band of time; how many were answered well, not taken as asked,
failed, and refused as busy; the share of a processor the server used; the memory and
the disk of the host; whether the second process runs; a graph of the times beside the
processor; the ten slowest requests, by their route and never by what was searched
for, with who asked and the request ID to find each in the journal; and who was
active, with what each met, whoever had it worst first. Nothing of it is stored: it
starts empty whenever the server starts.

**Past a ceiling the server answers at once to wait.** There are three new settings of
the inventory, under Admin, Settings, in force from the upgrade with no migration:
`busy_response_ms`, 3000 unless set, `busy_cpu_percent`, 95 unless set, and
`busy_over_seconds`, 30 unless set. The colour is by the time of the slowest answers
of the last `busy_over_seconds`, the 95th in a hundred, or the slowest where there are
twenty or fewer: green under a third of `busy_response_ms`, yellow to two thirds,
orange to the whole, red past it. Nothing is refused at green and yellow. At orange the
reports, the exports and the previews are answered `503` Busy with `Retry-After`, and
at red every read is, the lists among them; the page says that the server is busy and
offers to try again. What is refused is decided by the reads alone, and only with more
than twenty of them in that time: a few slow answers on a quiet server are no load to
shed, and changes that wait their turn behind a long import make the mark red and
turn no read away. The
processor past `busy_cpu_percent` for that time makes the server orange and never red;
it is a share of one processor and can pass 100 on a host with several, where several
requests are in the database at once, so the setting takes up to 100 for each
processor. Never refused: the page itself, a sign-in, every change that is stored,
About and the settings. Either setting at 0 switches that measure off, and both at 0
refuse nothing, ever; the mark then goes by the thirds of three seconds. What
monitors the server through a proxy will see these `503` answers under load, where it
saw requests time out.

Every answer of the API carries `X-Hirdir-Health`, as `busy; refusing=reads`, for a
script that wishes to wait by itself.

For a script that reads the API: `POST /api/v1/imports/<HID>/apply`, and the apply
of a bulk edit, answer `202` with the job `queued`, always, where the job could be
`applying` in that answer. A script that waits for `GET /api/v1/imports/<HID>` to say
`applied` or `stopped`, as [From 0.6.1 to 0.7.0](#from-061-to-070) had it, needs no
change; one that took `queued` to mean that another job is ahead takes it now to mean
that the job waits to be taken up. `hirdir import --apply` waits as before.

`hirdir admin serve --work` is the one process that does both, for development.

Going back to 0.9.9 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.9_amd64.deb
```

The second process is stopped and its unit removed with the package that brought it,
and `/var/lib/hirdir/worker.lock` is left, an empty file that 0.9.9 does not look at.

### From 0.9.10 to 0.9.11

The schema goes from revision `0014` to `0015`. One table is added, `kept_answers`,
which the migration leaves empty; nothing that is held is changed, and the upgrade
writes no audit event. It takes its backup and stops and starts the service as every
upgrade does, and the second process, as it starts, writes the four rows of the table,
so that is what it holds once the upgrade is done.

**The long reports are worked out by the second process.** The coverage report, the
renewal worklist, the summary of the renewal alert and the capacity balance, each for
the view its page opens with, were worked out ahead by the server, when it started and
each night, and kept in its memory. From 0.9.11 `hirdir-worker.service` works them
out, on a processor of its own, and keeps them in the new table, a row to each, where
the server finds them:

- when the second process starts, and each night at five minutes after midnight, as
  the server did;
- and by day, once nothing has changed for half a minute. After a change the reports
  of the night are stale, and until now the next person to open the first page waited
  while the server worked them out again. Now the second process does it, 30 seconds
  after the last change of a run of them, and whoever comes after that has them at
  once. Somebody who looks sooner is answered by the server as before.

There is one new setting, under Admin, Settings: `reports_ahead_after_seconds`, 30
unless set, a whole number from 0 to 3,600. A longer time suits a team that changes
records all day and reads the reports seldom; 0 turns the work by day off, and leaves
the start and the night.

For whoever operates the host:

- Nothing is to be done at the upgrade, and no report answers otherwise than it did.
  Two answers of the API have more in them: each entry of `GET /kept-answers` has one
  field more, `ahead`, and the list holds what the database holds beside what the
  server has given; and `GET /settings` lists the new setting.
- A restart of the server no longer works the reports out, so it answers its first
  request sooner; what the table holds is still good after it.
- With the second process down, nothing is worked out ahead: see
  [The service](#the-service). About says whether it runs.
- `journalctl -u hirdir-worker` has a line where working ahead failed, `the long
  reports could not be worked out ahead; it is tried again in 60 seconds`. The server
  answers all the same, working each report out when it is asked for.
- The table is in every backup, four rows at the most, and comes back with a restore:
  a row is given only for the very state of the inventory it was worked out of, so
  nothing of a later day is given after going back to an earlier backup. `hirdir admin
  reset` clears it.
- Admin, Settings, Check kept reports lists what the database holds as well, marked
  as worked out ahead, and checks it with the rest. A check that a change overtakes
  says so, with how many it compared before the change, and is asked again.
- A report or an export asked for with a service token no longer holds up the saves
  of everybody else while it is worked out: when the token was last used is stored at
  once, where it was stored with the request.
- The first page counts the cover that runs out within the days of
  `renewal_warning_days`, and says how many they are, where it said 90 whatever the
  setting was. With the setting at its default nothing differs.
- A clock of the host that is set back no longer leaves a report as it was after a
  change: what a kept report is good for is the change stored last, whatever its time.

Going back to 0.9.10 is by the backup the upgrade made, as
[Going back to the release before](#going-back-to-the-release-before) says, since the
schema changed. What the table held is lost with it and is nothing to keep: 0.9.10
works the reports out itself when it starts.

### From 0.9.11 to 0.9.12

The schema stays at revision `0015`: 0.9.12 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting, so the
upgrade says nothing of it.

0.9.12 mends one fault, in the web page. Under Admin, Settings, Change on a setting
whose description is long, `busy_response_ms`, `busy_cpu_percent` or
`reference_file_types`, opened the form beneath the setting's row with the row's own
buttons out of sight above the window: the row is taller than what the window has left
beside the form. While the form of a row is open, the row's buttons now stand at the
foot of the row, directly above the form, and at its head again once the form is
closed. The form itself was in view and worked before, and nothing was lost by the
fault.

A web page that was open while the upgrade ran says under its menu bar, the next time
its person comes back to it, that a new version has been installed, with a button, Load
again. Until it is loaded again it is the page of 0.9.11.

For a script that reads the API: nothing is changed.

Going back to 0.9.11 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.11_amd64.deb
```

### From 0.9.12 to 0.9.13

The schema goes from revision `0015` to `0016`. One column is added, `notes` of the
users, blank for every user; no table is added, nothing that is held is changed, and the
upgrade writes no audit event. It takes its backup and stops and starts the service as
every upgrade does. `/etc/hirdir/config.toml` gains no setting, so the upgrade says
nothing of it.

Every user from before is as it was: it signs in with its access code, its sessions and
its service tokens go on, and it keeps its contact, its role and its groups. What 0.9.13
says of who is which is worked out when it is read, so it holds for the users from
before at once: each answers the operators that its contact stands behind, and a contact
whether it stands behind one.

What an Admin sees that is new:

- **Who is a user, a contact and an operator**, on each of the three lists, as a link to
  the other record, and Show narrows each list to its gaps: the users with no contact
  and those with no operator, the contacts that are no user and those behind no
  operator, the operators with no user behind them. A service account is in no gap; a
  user that is disabled is, until it is put right or removed; and a user whose contact
  is retired is among those with no contact and no operator, so that what is left of
  somebody who left is found.
- **A user's notes**: what the account is for, who asked for it, when it is to end. They
  are blank for every user after the upgrade, and a change of them is audited. They
  are an Admin's to read as to write: a person's own sign-in does not give them.
- **A new person in one step.** The New user form makes the user, the contact it is and
  the operator it works as, with its role and its groups, in one Create; Also a contact
  and Also an operator are selected from the start, and the operator's label is the
  username and its colour the next that no operator has. A user's groups are changed
  from its page. The page of a user or a contact behind no operator has Make an
  operator, and the page of an operator has Details first.
- **A colour from a grid of 64 or a slider of 32**, or typed, wherever a colour is
  entered, an operator's and a tag's. A colour from before that is none of them is kept
  as it is, and is as good as one that is.
- **Every table exported from the Import page**, each with how many records it holds,
  as CSV and as JSON, in the form that loads back; a table that holds nothing gives the
  header row of its file, the template of its import. Export everything is one zip of
  every table, in the order of loading, and is audited. Geography exports its regions,
  sites and locations.
- **The users as a file**, for an Admin, under Admin, Users: a row to each user with its
  person, its role, its groups, its operators, its kind, its state, when it last signed
  in and its notes, and no access code, no token and no hash of either. It is audited.
  No file makes or changes a user.

For a script that reads the API: a user answers `operators` and `notes`, and a contact
`operators` and `is_operator`; `GET /users` takes `contact` and `operator`, each `any`,
`some` or `none`; `POST /users` takes `notes`, `group_hids` and `operator`, and answers
the operator it made; `PATCH /users/{hid}` takes `notes`. `GET /colours`,
`GET /exports/tables`, `POST /exports/all` and `POST /users/export` are new, and so is
`hirdir export --all`; `POST /exports` takes `whole`, the whole table in the form that
loads back. Nothing is taken away. One thing is newly refused: the name of a user group
may hold no semicolon, which separates the groups of a user in the users' file; a
group that has one keeps its name until it is renamed.

Going back to 0.9.12 is by the backup the upgrade took, as
[Going back to the release before](#going-back-to-the-release-before) says, since the
schema changed: what was entered since is lost, the notes of the users with it.

### From 0.9.13 to 0.9.14

The schema goes from revision `0016` to `0017`. One column is added, `record_status` of
the users, `active` for every user; no table is added, nothing that is held is changed,
and the upgrade writes no audit event. It takes its backup and stops and starts the
service as every upgrade does. `/etc/hirdir/config.toml` gains no setting, so the
upgrade says nothing of it.

Every user from before is as it was, and active: it signs in with its access code, its
sessions and its service tokens go on, and it keeps its contact, its role and its
groups. The upgrade works nothing out of what is held. A user that is disabled stays
disabled and is not retired, and neither is a user whose contact is retired: an Admin
retires the accounts of those who have left, each when it is looked at.

What an Admin sees changed:

- **A typed access code has at least 12 characters.** The length is a new setting,
  under Admin, Settings: `access_code_min_length`, 12 unless set, a whole number from 1
  to 64. It holds wherever a code is typed: by an Admin on the New user form and under
  Access code on a user's page, which say the length under the field, by `POST /users`
  and `POST /users/{hid}/access-code`, and by `--access-code` of `hirdir admin
  create-user` and `hirdir admin reset-access-code`; and by a person for themselves. A
  shorter code is refused, and the refusal says the length. A code that `hirdir`
  makes, three groups of four, is not held to it. The length holds for the codes typed
  from now on and for none that is held: nobody is signed out by the upgrade or when
  the setting changes, and a shorter code from before signs in until it is changed.
- **Profile**, at `/profile`, which the name in the menu bar opens for whoever is
  signed in. Details is the name, email, numbers and organization of the contact they
  are; Operator is the label and the colour of each operator they stand behind; and
  Access code asks for the code they have and for the new one twice, and ends their
  other sessions. Every role changes these for itself, View-only too, and nobody for
  another; each change is audited as that person's. An account with no contact is told
  to ask an Admin for one, and changes its access code alone.
- **A retired account.** A user is active, disabled or retired, and State says which,
  in the list and on the user's page. Disabled is what it was, an account that may not
  sign in for now. Retired is the account of somebody who has left, kept for the audit
  trail. Retire, at the foot of a user's page, ends its sessions, erases its access
  code, takes it out of its groups, and revokes its own roles and the tokens of a
  service account, each audited; the last Admin who can sign in is not retired. The
  list of users leaves the retired out, and Show has Retired users for them alone;
  Export CSV saves what the view shows. A retired account keeps its username, which
  is refused to another account, with the retired one named, until an Admin renames
  the retired one. Bring back, in the place of Retire, makes the account active
  again, with a new access code shown once, and no role and no group.
- **One person, retired together.** The pages of a user, of a contact and of an
  operator show, under One person, the operators, the contact and the user of the
  person the record belongs to, each a link. Retire account, Retire contact and
  Release open one confirmation, which lists each linked record that is not retired,
  with Retire selected: the account, the contact, and each label with a choice of
  Release, Hand over to, Leave open and Keep. One press makes one change. A contact
  is not retired while its account or a label stands on it, which the confirmation
  holds before anything is sent.
- **A retired user, contact or operator is brought back by an Admin alone.** Until now
  the Inventory role brought back a contact or an operator. Retiring one is still the
  Inventory role's, where no account is retired with it, and every other kind of
  record is brought back as before.
- **Who**, among the filters of the audit trail, for an Admin: every account by its
  username, a retired one marked, since what it did is still in the trail.

Before the upgrade, look at what types an access code: a script that gives a code
shorter than 12 characters to `POST /users`, to `POST /users/{hid}/access-code` or to
`--access-code` of `hirdir admin` is refused from 0.9.14. Lengthen the code, leave it
out so that `hirdir` makes one, or set `access_code_min_length` once the upgrade is
done.

After the upgrade:

- Set `access_code_min_length` under Admin, Settings, where 12 does not suit the site.
- Retire the accounts of those who have left. Under Admin, Users, Show narrows the
  list to the users with no contact, where a user whose contact is retired is found,
  and State says which accounts are disabled. An account whose contact was retired
  under it before the upgrade is retired by itself, with nothing to say of the
  contact.
- Tell those with the Inventory role that a retired contact or operator is now an
  Admin's to bring back.

For a script that reads the API: a user answers `record_status`, and `GET /users` and
`POST /users/export` take `retired`, `no`, `yes` or `only`, and leave the retired out
unless it is given; the users' file has a `record_status` column after `state`.
`GET /auth/me` answers the contact the person is with `organization` and
`row_version`, and of their operators those that are not retired, each with
`row_version`, where it listed the retired too. A contact whose account is retired
answers `is_user` false, and an operator behind it `scope` `external`.
`PATCH /auth/me/contact`, `PATCH /auth/me/operators/{hid}`, `POST /auth/me/access-code`,
`POST /users/{hid}/retire`, `POST /users/{hid}/bring-back`, `GET /users/{hid}/linked`,
`GET /contacts/{hid}/linked` and `GET /operators/{hid}/linked` are new, and so are
`hirdir profile`, `hirdir users retire`, `hirdir users bring-back`,
`hirdir contacts retire` and `hirdir operators retire`, and `--retired` and
`--retired-only` of `hirdir users list`. These are newly refused:

- an access code that is typed shorter than the setting, a `422` on `access_code`;
- `POST /contacts/{hid}/retire` and `POST /operators/{hid}/retire` of a record with
  something linked that is not retired, until the request says in `linked` what becomes
  of each, a `409` that names them. `hirdir operators release` is the same request:
  for a label with somebody behind it, it now takes `--contact keep`, `--user keep`
  where that person has an account, and `--operator LABEL=keep` for each other label
  of theirs;
- `record_status` of a contact or an operator changed from `retired` by anybody but an
  Admin, a `403` by `PATCH`, and a row of a file that does it is rejected for any other
  role. A row of a file that retires a record was rejected before, and still is;
- a retired operator brought back while the contact behind it is still retired, a
  `409` on `record_status` by `PATCH /operators/{hid}` that names the contact, and a
  row of a file that does it is rejected: bring the contact back first, or take it
  off the label, which the same request may do, the label then coming back open;
- a username that a retired account has, a `409` on `username`, and a code, a token, a
  group or a role for a retired account, each a `409`.

Going back to 0.9.13 is by the backup the upgrade took, as
[Going back to the release before](#going-back-to-the-release-before) says, since the
schema changed: what was entered since is lost, and an account retired since is as it
was before.

### From 0.9.14 to 0.9.15

The schema stays at revision `0017`: 0.9.15 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting. An account
that holds no role is refused at sign-in from now on, and so are its sessions and its
tokens: an account brought back under 0.9.14, and not yet given a role, cannot sign in
until an Admin gives it one. A session that such an account held before the upgrade is
refused, and does not come back when the account is given a role, which ends it: the
person signs in again. Every other account signs in, and keeps its sessions and its
tokens, as before.

What an Admin sees changed:

- **An account with no role does not sign in.** With the right code it is told that it
  holds no role and that an Admin gives it one, with whom to ask as About lists them,
  whether or not the sign-in page lists them. A role taken away while somebody is
  signed in, the last they had, of their own or through a group, signs them out at
  once. A service account with no role has its tokens refused until it is given one.
- **New user and Bring back ask for the role.** A person is made with a role, or a
  group that grants one, and is brought back with one; a service account may have none.
- **Generate**, beside the box of a new access code on the Profile, on New user and
  under Access code on a user's page, has the server make a code and puts it in the
  box, to be saved with the form.
- **A code the server makes is as long as the setting asks**: groups of four, three of
  them against the default of 12 characters, more against a longer one.
- **A new code on the Profile is not the one in hand**: the same code again is refused.
  An Admin who sets somebody else's code may give the one they had.

Before the upgrade, look at the accounts that hold no role, of their own or through a
group: under Admin, Users, where Role is blank, or in `hirdir users list`, where it is
`-`. Give each person the role it is to have, or retire the account; give a service
account whose tokens are in use the role they need.

For a script that reads the API: `POST /auth/sign-in` of an account that holds no role
with the right code is a `403`, `No role`, with `help`, where it was a session; a
session or a service token of an account with no role is a `401`. `POST /users` of a
person with no role, and `POST /users/{hid}/bring-back` of a person with no `role`, are
each a `422` on `role`. `POST /auth/me/access-code` with the code in hand as the new
one is a `422` on `access_code`. `GET /auth/new-access-code` is new, and so are
`--role` of `hirdir users bring-back` and `--generate` of `hirdir profile access-code`;
`hirdir sign-in` of an account with no role exits `3`. `hirdir admin create-user`
without `--role` still makes the person, and says that it cannot sign in until it is
given a role. The audit trail has a new action, `sign_in_no_role`.

Going back to 0.9.14 needs no backup, because the schema is the same. An account with
no role then signs in again, as it did:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.14_amd64.deb
```

### From 0.9.15 to 0.9.16

The schema stays at revision `0017`: 0.9.16 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting, and no
route, page or answer changes. `hirdir admin create-user` takes `--group NAME`, once for
each group: a group that grants a role gives the new user that role, and a name that no
group has is refused before anything is made (P-304).

Going back to 0.9.15 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.15_amd64.deb
```

### From 0.9.16 to 0.9.17

The schema goes from revision `0017` to `0018`. The table of the users is made anew:
`kind` takes the place of `is_service_account`, `service` for every service account and
`person` for every other account, and `answerable_hid` is added, empty for each; the
audit trail gains `for_hid`, empty for every event, and two indexes, by who acted and by
whom an agent acted for. No table is added, nothing else that
is held is changed, there is no agent until an Admin makes one, and the upgrade writes
no audit event. It takes its backup and stops and starts the service as every upgrade
does. `/etc/hirdir/config.toml` gains no setting, so the upgrade says nothing of it.

Every account from before is what it was, in another word: it signs in, or is refused,
as it did, and keeps its contact, its role, its groups and its row version, and the
tokens of a service account are taken as they were, or refused as they were for want of
a role. A disabled account stays disabled and a retired one retired.

What an Admin sees changed:

- **The kind of each account.** Kind says Person, Service or Agent, in the list of users
  and on a user's page, where it said whether the account was a service account, and
  `hirdir users list --kind agent` lists the accounts of one kind. `hirdir admin
  create-user` takes `--kind person`, `--kind service` or `--kind agent`, a person
  where it is left out, in the place of `--service-account`, which is gone. The kind is
  set when the account is made, and not changed after.
- **Agents**, as [Agents](#agents) says: an account for a tool that decides what to
  change, as a person does. An Admin makes one on New user with Kind Agent, naming the
  person answerable for it, or with `sudo hirdir admin create-user --kind agent --for
  sam agent-reconcile`. It holds tokens and a role, never Admin and never more than its
  person's, and its tokens are refused while that person holds no role or is disabled.
  Each change it makes is in the audit trail as the agent's, for its person, and the
  Audit page shows the changes of agents together. Retiring a person says what becomes
  of each of their agents, retired with them or handed to another person, and
  `hirdir users retire` takes `--agent` for each.
- **A person is made with a role, by the command line too** (P-313). `hirdir admin
  create-user` of a person with no `--role` and no `--group` that grants one is refused,
  exit `4`, before anything is made, and says to give `--role`, a `--group` that grants
  one, or `--no-role`. With `--no-role` the person is made with no role, and is told, as
  before, that it cannot sign in until an Admin gives it one. `--role` with `--no-role`
  is a mistake of usage, exit `2`. A service account is made with no role as before,
  with its warning.
- **Where a role comes from** (P-307). The page of a user names each role it holds and
  where from: of its own, or through a group, named and a link, the highest first.
- **Active users.** Show, on the list of users, says Active users where it said Every
  user, for every account that is not retired, beside Retired users.
- **Files keep their HIDs, and may hold the retired** (P-311). A row whose HID no record
  has makes the record with that HID, where it was rejected, unless the HID is not one
  `hirdir` makes, is or was the HID of a record of any table, or the row's own key, a
  serial number, an asset tag, an email, finds another record. A row that makes a
  record, and gives its HID, may make it retired, with what a retired record keeps; and
  a record that is not retired may name a retired one where `hirdir` keeps such a link
  after a retirement, as an item its model. The preview says so of each such row. A
  file still never retires a record that is there. So Export everything, retired
  records and all, loads whole into an empty inventory. Device groups now load before
  items, in the order of the import commands above. From 0.9.18 a region, a site or a
  location whose address holds a country or a state that no list holds is the
  exception: its row is rejected at that field, so choose those values first, from the
  unlisted addresses, before an inventory is moved (P-321).
- **Exported times end with `Z`**, as the API writes them, where they ended `+00:00`; a
  file with either is read alike.
- **A name another contact has** (P-315) is saved as before, and the contact's page and
  the Profile say that another contact is named so and that a file tells them apart by
  the email or the HID.
- **The audit trail** (P-310): every event of an address says the address and whose it
  is, and a retirement or a bringing back holds the names and the addresses of the
  record, for the sync to IPAM, DNS and monitoring that is to read it after 1.0.0.

Before the upgrade, look at the scripts that read `is_service_account` from a user, send
it to `POST /users`, or call `hirdir admin create-user --service-account`: from 0.9.17
they read and send `kind`, and call `--kind service`. Look also at any that makes a
person with `hirdir admin create-user` and no `--role` or `--group`: it is refused from
0.9.17, and is given a role, a group that grants one, or `--no-role`. And look at any
that loads files in an order of its own: device groups come before items from 0.9.17.

For a script that reads the API: every user answers `kind`, `person`, `service` or
`agent`, where it answered `is_service_account`, which is gone; `POST /users` takes
`kind`, and `is_service_account` is a `422` there as any field it does not know is;
`PATCH /users/{hid}` with another `kind` is a `422` on `kind`. A user answers also
`answerable_hid`, `answerable`, `agents`, `grants`, `role_in_force` and
`role_capped_by`, and `GET /users` takes `kind`. An event of the audit trail answers
`actor_kind`, `for_hid` and `for_name`, and `GET /audit-events` takes `actor_kind` and
`for_hid`. The users' file has a column `answerable` after `kind`, blank but for an
agent. `GET /users/{hid}/linked`, `GET /contacts/{hid}/linked` and
`GET /operators/{hid}/linked` answer `agents`, and a retirement of a person who has an
agent that is not retired says in `linked.agents` what becomes of each, or is a `409`
that names it. These are newly refused: a grant of Admin to an agent, an agent put in a
group that grants Admin, and Admin granted to a group that holds an agent.

Going back to 0.9.16 is by the backup the upgrade took, as
[Going back to the release before](#going-back-to-the-release-before) says, since the
schema changed: what was entered since is lost, every agent made since among it.

### From 0.9.17 to 0.9.18

The schema goes from revision `0018` to `0019`. The upgrade takes its backup and stops
and starts the service as every upgrade does. `/etc/hirdir/config.toml` gains no
setting, so the upgrade says nothing of it. What the migration changes:

- **A circuit's dates are its A side's** (P-317, P-320). `installed_on`, `activated_on`
  and `disconnected_on` are renamed `a_installed_on`, `a_activated_on` and
  `a_disconnected_on`, each holding what it held, and `z_installed_on`,
  `z_activated_on` and `z_disconnected_on` are added beside them, blank for every
  circuit. A blank date of the Z side is read as the A side's, never copied, so no
  circuit's dates change, nor whether it is in service, nor the months its cost counts
  in: a circuit whose `cost_side` is `z` reads its A side's dates, as it did.
  `z_group_hid` is added, blank for every circuit: the network that a Z side reaches.
- **Every circuit group is a collection** (P-319): `kind` is added, `collection` for
  every group, and `carrier_hid`, blank. A group of the kind `network`, a carrier's
  network that a Z side may name, is made by a person from 0.9.18; the upgrade makes
  none.
- **The lists of countries and states** (P-318, P-321) are made and loaded with every
  country of the Americas, 55 of them, the United States first, and their 633 states
  and other subdivisions, from the ISO 3166 data of `iso-codes` 4.20.1, as a new
  installation has them.
- **The addresses are turned into codes where they match exactly.** On the street
  address and the shipping set of every region, site and location, a country written
  as a listed code or name, in any case and with spaces before or after it, or as
  `USA`, `U.S.`, `U.S.A.` or `United States of America`, is written as its code, `usa`
  as `US` and ` Mexico ` as `MX`; and a state written as a code or a name of the
  country in force, a blank country being read as the United States, is written as its
  code, `texas` as `TX` and `Coahuila de Zaragoza` as `COA`. A blank country stays
  blank, and one of spaces alone is made blank. Anything else is kept as it was typed,
  and nothing is guessed: `Untied States`
  stays `Untied States`, to be chosen by a person. Each place it changes is at its next
  row version and has an audit event of the upgrade, an update by `system` with the
  request ID `upgrade-0019` that holds each value before and after; the upgrade writes
  no other event.

Nothing else that is held is changed, and every other record is at the row version it
had. **Nothing held is tidied by the input formats**: a telephone number, an email
address and a name are kept as they were written, also where a format would write them
otherwise now.

What an Admin sees changed:

- **Countries and States under Choices**, an Admin's to change and every role's to
  read. The United States is first, however it is named, and is renamed but not
  removed nor given another code; a country or a state that an address holds is not
  removed, and removing a country removes its states. Both lists are files of the
  Import page, `countries.csv` and `states.csv`, loaded before every other, and in
  Export everything; a row of them that makes or changes a country or a state is an
  Admin's to apply. `hirdir admin reset` keeps them, as it keeps the choices, and
  `hirdir admin load-examples` leaves them as they are.
- **An address takes its country and its state from the lists.** A form shows a blank
  country as the United States, chosen, and offers the states of the chosen country,
  or a box of text where it has none listed. The API, a file and the command line take
  a country or a state by its code or its name and keep the code; a value that no list
  holds is refused at its field. A value held from before that no list holds is shown
  as it was typed, marked not in the list, and kept until the country or the state of
  that address is changed; anything else of the place may be changed meanwhile.
  `GET /places/unlisted-addresses` lists each such value, with the place and the field
  that holds it. A row of a file that makes a region, a site or a location with a
  country or a state that no list holds is rejected at that column until a person
  chooses the value, and so is one that changes an address to such a value; a row that
  gives back what a place holds changes nothing, so an export loaded back into the
  inventory it came from is still nothing to change. Export everything loads whole into
  an empty inventory only once every address is in the lists: choose each value that
  `GET /places/unlisted-addresses` lists before an inventory is moved.
- **The Z side of a circuit has dates of its own** and may name a network, a circuit
  group of the kind Network, in the place of a location. The dates of the side that
  `cost_side` names decide whether a circuit is in service and the months its cost
  counts in, a blank date of the Z side being the A side's.
- **Input formats** (P-293, P-322), three settings of an Admin's under Settings.
  `phone_formats` is empty, so no telephone number is formatted until an Admin chooses
  a pattern, `###-###-####`, `+1 (###) ###-####` or one of their own.
  `email_lower_case` is on: the email address of a contact, and `help_email`, are kept
  in lower case wherever they come in, by the page, the API, a file and the command
  line. `title_case_names` is on, and only the web page reads it: a person's name typed
  there in lower case is given its capitals as the box is left, and a name sent by the
  API, a file or the command line is kept as it is given. The formats are applied to
  what comes in from now on, never to what is held, nor when a setting is changed: an
  export loaded back is the way to tidy what is held, its preview showing each value a
  format would write in another form beside the value in the file.

Before the upgrade, look at the scripts and files that use `installed_on`,
`activated_on` or `disconnected_on` of a circuit: from 0.9.18 they use
`a_installed_on`, `a_activated_on` and `a_disconnected_on`, and no alias of the old
names is kept. A request that sends an old name is a `422`, as a field the API does not
know is, a file with a column of one is rejected, naming the column, and a filter or a
sort by one is refused. Look also at any script that sends a country or a state that
the lists do not hold, which is refused from 0.9.18, and at any that compares the email
address of a contact it sent with capitals in it, which is answered in lower case.

For a script that reads the API: a circuit answers `a_installed_on`, `a_activated_on`,
`a_disconnected_on`, `z_installed_on`, `z_activated_on`, `z_disconnected_on` and
`z_group_hid`, and in `effective` the Z side's dates in force, each with its source,
`own`, `a_side` or `none`; a circuit group answers `kind` and `carrier_hid`, and each
circuit of `GET /circuit-groups/{hid}/members` answers `z_side`. The circuits' file has
the six dates and `z_group` among its columns, and the circuit groups' file `kind` and
`carrier`. A site and a location answer `country_name`, `state_name`,
`ship_country_name` and `ship_state_name` beside their fields, and a region the two of
its shipping set. `GET /countries`, `GET /states` and `GET /places/unlisted-addresses`
are new, and so are `POST`, `PATCH` and `DELETE` of a country and of a state, an
Admin's. `GET /settings` has `phone_formats`, `email_lower_case` and
`title_case_names`, and each change of a preview has `as_in_file`.

Going back to 0.9.17 is by the backup the upgrade took, as
[Going back to the release before](#going-back-to-the-release-before) says, since the
schema changed: what was entered since is lost, every country and state added or
changed since among it.

### From 0.9.18 to 0.9.19

The schema goes from revision `0019` to `0020`. One column is added, `rows_previewed`
of the import jobs, which says how far a preview in the background has got; it is set
to the `row_count` of every job, since every job before it was previewed whole in its
request. No table is added, nothing else that is held is changed, and the upgrade
writes no audit event. It takes its backup and stops and starts the service as every
upgrade does. `/etc/hirdir/config.toml` gains no setting, so the upgrade says nothing
of it.

Every import and bulk edit from before is as it was: one that waits to be applied, of
whatever size, is `previewed`, lists what each row would do, and is applied as before.

0.9.19 is the round of speed (P-323). What a person sees changed:

- **A preview of more than a hundred rows is worked in the background** (P-325), as an
  apply is: a file on the Import page, by `hirdir import` or sent to
  `POST /imports/preview`, and a bulk edit of more than a hundred items. It is stored at
  once as a job that is `previewing`, and the process of the background work previews
  it, taking the previews and the applies one at a time, in the order they were asked
  for. The Import page follows it as it follows an apply, Previewing 3,200 of 10,000
  rows, and may be left and come back to; so does the bulk edit of the item list. A
  file of a hundred rows or fewer is previewed at once, in its request, as before.
  `hirdir import` and `hirdir items set` wait for it and say how far it has got, and
  `--no-wait` leaves it to the server. A preview is worked as the person who sent the
  file, whose role is looked at again as it is taken up. One that a stop of the process
  cut short is worked again from its first row when the process starts again; one that
  an error ended, or a role that was lost, is `failed`, with the reason, and is not
  applied: the file is sent again.
- **An import takes less time for each row** (P-143, P-324), in its preview and in its
  apply, and does with each row what it did.
- **The item list answers sooner** under the filters and the sorts of what covers an
  item (P-326), with every page as it was.

For whoever operates the host:

- **The second process must run for a large preview to be worked**, as for an apply.
  While `hirdir-worker.service` is stopped, a preview of more than a hundred rows is
  taken and shown as `previewing`, and waits until the process starts again: see
  [The service](#the-service). About says whether it runs.
- **A preview of more than a hundred rows is worked on a copy of the database**, as it
  was in 0.9.18, now in the private temporary directory of `hirdir-worker.service`
  where it was the server's: the copy is the size of the database, one at a time, and
  is thrown away when the preview ends. A host whose `/tmp` is smaller than the
  database ends such a preview `failed`.
- The state directory gains one file, `writing.lock`, empty, which every process that
  writes holds while it writes, and the second process looks at between two batches of
  an apply (P-324).
- Nothing is to be set or done at the upgrade.

Before the upgrade, look at the scripts that send a file to `POST /imports/preview`, or
more than a hundred items to `POST /items/bulk-update`, and read from the answer what
each row would do: from 0.9.19 a file of more than a hundred rows is answered `202`,
with the job `previewing` and no rows, where it was answered `201` with the preview.
Such a script follows `GET /imports/{hid}` until its `status` is `previewed`, as it
follows an apply, and then reads the rows with `GET /imports/{hid}/rows`. A script that
uses `hirdir import` or `hirdir items set` needs no change.

For a script that reads the API: an import job answers `rows_previewed`, how many of
its `row_count` rows the preview has worked, and its `status` may be `previewing`;
while it is, `GET /imports/{hid}/rows` and `POST /imports/{hid}/apply` answer `409`. A
job that is `failed` may be a preview that an error or a lost role ended, with why in
`failure`. Nothing is taken away.

Going back to 0.9.18 is by the backup the upgrade took, as
[Going back to the release before](#going-back-to-the-release-before) says, since the
schema changed: what was entered since is lost, every import previewed or applied since
among it.

### From 0.9.19 to 0.9.20

The schema goes from revision `0020` to `0021`. The upgrade takes its backup and stops
and starts the service as every upgrade does. `/etc/hirdir/config.toml` gains no
setting, so the upgrade says nothing of it. What the migration changes:

- **The ID a carrier gives a circuit is `carrier_circuit_id`** (P-340).
  `carrier_circuit_number` of a circuit, the ID its primary carrier gives it, is renamed
  so, and so is `circuit_number` of each of its other carriers. Each holds what it held.
  An ID is still one circuit's with its carrier, without regard to case. No audit event
  is written of the new name, and every circuit is at the row version it had.
- **An import that waits goes on.** An import of circuits, or of the carriers of
  circuits, that waits to be previewed, applied or resumed has its column renamed too,
  and is applied as it was previewed, but for the rows said next. One that was applied
  shows what it showed then.
- **A waiting import of items that was read from a system with no registration yet is
  rejected until you set that system's `integration` to `registered`**, since the upgrade
  makes such a system `general`. Set it first, and then apply the import. If you apply the
  import first, its rows are rejected and it is done: set the system, and send the file
  again.
- **A waiting import of the carriers of circuits may leave rows out as `stale`.** A
  carrier may now have several segments on a circuit (P-347), so a row must say which one
  it means. A row with its `hid` does, and is applied. A row with no `hid` is left out
  where it gives a carrier another ID than it has, or names neither the carrier's role
  nor the ID it has. Nothing of that row is changed. Send it again with the `hid`, which
  an export of `circuit_carriers` gives.
- **Each external system is given its level** (P-341). `integration` is `registered` for
  a system that has a registration, also where that registration was removed, and
  `general` for every other. A registered system shows on items and device groups.
- **Each external system is given what it identifies and a short name** (P-332, P-349).
  `identifies` is `hardware` for a system of the kind Cloud service or SDN controller,
  and `node` for every other. An Admin changes it. `short_name` is worked out from the
  name: "Config Vault" is `config-vault`. Where an older system has that short name
  already, the next has a number after it, `config-vault-2`.
- **A carrier may have several segments on one circuit** (P-347). Each other carrier of a
  circuit is now a segment of its path, and takes a `side`, blank for every one from
  before. The list of carrier roles gains `transit`, Transit provider, unless your site
  has that value already.
- **The rest is new and blank**: the IDs of records in linked systems, the interface a
  circuit lands on, the number of a vendor, the other spellings of a product ID, the time
  zone of a site, and what a tool sees of the hardware.

Nothing else that is held is changed. Every record is at the row version it had, and the
upgrade writes no audit event.

**The audit trail keeps the old names.** The event of a change made before the upgrade
says `carrier_circuit_number` or `circuit_number`. One made after it says
`carrier_circuit_id`.

0.9.20 is the round of integration: how hirdir works with the team's other tools. What a
person sees changed:

- The label is **Carrier circuit ID** in the grid of circuits, on a circuit's page and
  in its forms, where it was Carrier's number, Carrier's circuit number or Circuit
  number. The grid's column of every carrier's ID is **IDs of all its carriers**, where it
  was Numbers of its carriers.
- Import and the exports call the table `circuit_carriers` **Segments of circuits**, where
  it was Carriers of circuits. The name of the table and of its file is as it was.
- **A browser drops the old column from its own layout of the grid of circuits**: its
  place, its width, a sort by it and a filter in its header. The new column stands where
  a new reader finds it. Text left in the filter box that names an old field is refused
  until it is changed.
- **A box on an item or a group registers it with a system** (P-341, P-349). It is in
  place of the form Register with a system. There is a box for each registered system,
  and only where that system takes the record. A system that identifies the node takes a
  stack and not its members, and the page of a member names the stack. A cleared box
  stays cleared. A tool's next report does not select it again, as it did before.
- **A linked system shows as a link** on the records it relates to: a carrier's portal on
  the circuits of that carrier, a building system on a building. No system is linked
  until a person makes it so.
- **A replacement takes the registrations with it** (P-332). The item that comes is
  registered, under the same ID, with each system that identifies the node. The item
  that leaves has its registration removed. A system that identifies the hardware keeps
  the item that leaves. A switch made into a stack hands its registrations to the stack.
- **The other carriers of a circuit are its Segments**, each with its side. A circuit's
  device has the interface where the circuit lands (P-330).
- **An item and a stack show what a tool sees of their hardware** beside the record, with
  a mark where the two differ (P-336). The record itself is never changed by it.
- A page that was open during the upgrade still sends the old names. Load it again.

Before the upgrade, look at the files and the scripts that name either field. No alias
of the old names is kept:

| Where | In 0.9.19 | From 0.9.20 |
|---|---|---|
| A file of `circuits` | the column `carrier_circuit_number` | `carrier_circuit_id` |
| A file of `circuit_carriers` | the column `circuit_number` | `carrier_circuit_id` |
| The API, a circuit | `carrier_circuit_number` | `carrier_circuit_id` |
| The API, each of a circuit's `carriers` | `circuit_number` | `carrier_circuit_id` |
| A filter or a sort of circuits | `carrier_circuit_number`, `carriers.circuit_number` | `carrier_circuit_id`, `carriers.carrier_circuit_id` |
| `hirdir circuits set` | `carrier_circuit_number=` | `carrier_circuit_id=` |

- **A file saved from 0.9.19 loads once its column is renamed.** A file with an old name
  is refused whole, and the refusal names the column.
- **A file of `circuit_carriers` needs the `hid` to change an ID.** A row with no `hid`
  that gives a carrier another ID makes another segment.
- **A script sends and reads the new name.** A request that sends an old name is a
  `422`, and so is a filter or a sort by one. An export, a list as CSV and an answer of
  the API hold the new name alone.

Look also at the scripts that register things, and at the files of what a tool reports:

- **A system must be `registered` before anything is registered with it.** A system that
  is made with no `integration` is `general`. A registration with it is refused at
  `system_hid`, with a `422`. A row of a file of registrations is rejected, and a file
  that gives `external_id` or `complete` for such a system is refused. Make the system with `"integration": "registered"`, or change it first. A system
  that has a registration at the upgrade needs nothing.
- **A stack is registered, and not its members.** A request that registers a member of a
  stack, or a minor item, is refused at `item_hid` where the system identifies the node.
  Register the stack. A registration that a member has from before is kept, and a file of
  registrations is not held to this.
- **A file of external systems saved from 0.9.19 says nothing of the level.** Loaded into
  an empty inventory, it makes each system `general`, and the rows of their registrations
  are then rejected, but for those that are `removed`. Add the column `integration` to it
  first, with `registered`.
- **A report leaves a removed registration removed.** To register a record again, set its
  registration to `pending`, or select its box.
- **A report that moves only the time something was seen** writes no audit event and no
  new row version (P-350). Its rows are `unchanged`. A reading older than the one on
  record is passed over, and its row says so.
- **A `complete` file in which no row finds a record marks nothing as `not_reported`.**
  It may have been sent under the name of another system. Its job says `none_found` in
  `not_reported_held`.
- **A replacement with a day to come is refused** where it has a registration to hand
  on. Send `"keep_registrations": true` to leave the registrations where they are.

**Accounts for vakr and sunstone.** Neither reads hirdir's API for the inventory. Each
reads a bundle, one JSON file of what hirdir shares, in the format that the three
projects share (P-346, P-352). To set them up after the upgrade:

1. Make an external system for vakr, of the kind Monitoring and the integration Registered, or
   use the one you have. Give it the short name `vakr`, by which its bundle is asked for.
2. Give vakr a service account with View-only, and a token, to read its bundle,
   `GET /exports/netops?audience=vakr`.
3. Give vakr a second service account, with Inventory, and a token, to send what it sees
   as files of items and of device groups.
4. Give sunstone a service account with View-only, and a token, to read the bundle of
   everything hirdir shares, `GET /exports/netops`.
5. Select vakr's box on each item and stack that it is to watch, or on many at once with a
   bulk edit. What was registered with it before the upgrade is selected already. The
   bundle for vakr holds no other device.

`hirdir export --format netops --audience vakr --output vakr.json` writes the same bundle
to a file, where a tool cannot reach the server. It names on its error output what it
left out: a site needs a code to be shared. [Integrations](integrations.md) says what
each tool takes, and [Automation](#automation) how a service account is made.

For a script that reads the API: an external system answers `short_name`, `integration`,
`identifies`, `shows_on`, `vendor_hid`, `vendor` and `link_template`, and wherever a
record names a system, its short name, its level and what it identifies come too. A
segment in a circuit's `carriers` answers `side`, and a device of a circuit `interface`.
An item answers `observed_vendor`, `observed_pid`, `observed_serial_number`,
`hardware_observed_at` and `hardware_differs`. A device group answers `review`,
`made_of_item_hid`, `observed_members`, `members_observed_at` and `members_differ`. A
vendor answers `enterprise_number`, a catalog entry `pid_aliases` and `sys_object_ids`,
and a site `time_zone`, with the zone in force in `effective`. An import takes the mode
`update`, which changes only what is there, and its job answers `unmatched`, the rows
that found no record (P-334). A file of device groups may be what a tool reports, as a
file of items may (P-333). A file of the members of device groups has the column
`made_of`, true on the row of the switch that the stack was made of. `/external-ids`, `GET /exports/netops` and `GET /exports/netops/left-out` are new, and so
is `systems` beneath each record that a system may show on, as `GET /items/{hid}/systems`.
`POST /device-groups/registrations` registers many groups, or ends their registrations,
and answers which were `changed`, `already` so, `refused` and `missing`.

Going back to 0.9.19 is by the backup the upgrade took, as
[Going back to the release before](#going-back-to-the-release-before) says, since the
schema changed: what was entered since is lost, every box selected since among it.

### If the upgrade stops

In both cases below the service is left stopped, apt reports an error for `hirdir`,
and the lines above the message say what went wrong.

**The backup could not be made**, for instance because the disk is full. Nothing was
changed. Put the cause right, then finish the upgrade:

```bash
sudo dpkg --configure hirdir
```

**A schema change failed.** The message names the backup and gives the way back:

```text
hirdir: the migration failed, and the service was not started.
hirdir: the database as it was before the upgrade is at /var/lib/hirdir/backups/hirdir-20261111T210000-0500.db
hirdir: A migration that fails is undone as a whole. To go back, install the
hirdir: package of version 0.1.0 again and put that backup in its place:
hirdir:     sudo apt install --allow-downgrades ./hirdir_0.1.0_amd64.deb
hirdir:     sudo systemctl stop hirdir
hirdir:     sudo hirdir admin restore /var/lib/hirdir/backups/hirdir-20261111T210000-0500.db
hirdir:     sudo systemctl start hirdir
```

Run those four commands as they are printed. `hirdir` then runs as it did before the
upgrade, with everything it held. A schema change that fails is undone as a whole, so
the database is as it was; the backup is put back all the same, so that going back
never depends on that. Once the cause is known and put right, install the new package
again.

### Going back to the release before

An older `hirdir` cannot read a database that a newer one has changed, so going back
means going back to the backup the upgrade took. Everything entered since the upgrade
is lost.

```bash
sudo apt install --allow-downgrades ./hirdir_<old version>_amd64.deb
sudo hirdir admin restore /var/lib/hirdir/backups/hirdir-<time of the upgrade>.db
sudo dpkg --configure hirdir
```

The first command stops with "the migration failed" and leaves the service stopped
and the database untouched. That is the older version meeting the newer database, and
it is expected. The second puts the backup in place, and the third finishes the
installation and starts the service.

A release that changed no schema is gone back from by the first command alone: it
goes through, nothing is restored and nothing is lost. 0.4.2, 0.6.1, 0.9.1, 0.9.2,
0.9.4, 0.9.5, 0.9.6, 0.9.7, 0.9.9, 0.9.10, 0.9.12, 0.9.15 and 0.9.16 are such releases. The section of each release above says what its upgrade changed.

### From 0.9.20 to 0.9.21

The schema stays at revision `0021`: 0.9.21 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting. Look at the
scripts that send any of these:

- **A day to come is refused in a membership** (P-354), in `joined_on` and in `left_on`,
  with a `422` at that field. Send the day it happens, or leave it out for today.
- **A replacement dated ahead is refused** where the item that leaves is in a stack, a
  cluster or another group, with a `422` on `replaced_on`.
- **A `priority` of `null` is refused** for a person of an owner and for a contact of a
  place, with a `422`. It was answered `200` and changed nothing.

A membership that holds a day to come keeps it. An export that has one loads: the row is
taken, and its notes ask for the date to be corrected. To correct it, open the group,
select Show past memberships, and press Correct dates on the row.

Going back to 0.9.20 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.20_amd64.deb
```

### From 0.9.21 to 0.9.22

The schema stays at revision `0021`: 0.9.22 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting. Look at the
scripts that send this:

- **A replacement dated ahead is refused** where the item that leaves is connected to a
  circuit that is not retired (P-356), with a `422` on `replaced_on`. Send it on the day it
  is made, or later with its own day.
- **Fewer records are marked `not_reported`** by a file read from a system with `complete`
  in the mode `update` (P-357). A row may give the HID of a deleted record beside an
  identifier that another record is registered under. That other record is no longer
  marked. The row is `unmatched`, as before: correct its HID in the system that sends it.
  A record marked before the upgrade stays so until a row finds it, or a person sets its
  status.

Going back to 0.9.21 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.21_amd64.deb
```

### From 0.9.22 to 0.9.23

The schema stays at revision `0021`: 0.9.23 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting. Look at the
scripts that read this:

- **The `note` of an `unmatched` row** (P-358). It may now name the record that the system
  knows under the row's identifier, where the row gives the HID of no record. It was null.
- **What the command line prints of an import** (P-358, P-359). After a preview and after an
  apply it prints, on standard output, the note of each of the first ten `unmatched` rows
  that has one, also in a file of more than a hundred rows. `hirdir imports apply HID` and
  `hirdir imports show HID --wait` printed nothing there for such a file. Where a file that
  is everything its system reports marked any record, two lines follow the counts on the
  error output: what the list is, and the command that prints it. `--format json` prints
  none of these.

Going back to 0.9.22 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.22_amd64.deb
```

### From 0.9.23 to 0.9.24

The schema stays at revision `0021`: 0.9.24 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting. The worker's
unit, `hirdir-worker.service`, gains words in its description and nothing else. Look at
the scripts that read this:

- **`in_service` of a draft circuit is false** (P-362), on the list of circuits, on its
  record, in a file of circuits and in the report of circuit costs. It was true in a view
  that included drafts. Its `monthly_cost` and `annual_cost` are still what it will cost,
  where drafts are shown. `GET /circuit-groups/{hid}/members` and
  `hirdir circuit-groups show` now give a draft member's planned cost, where they gave
  0.00. A group's own count and cost still leave drafts out.
- **A row that names a retired record is rejected** (P-363). In the mode `update` it is
  rejected however the row names the record: by its HID, its serial number, its asset tag
  or its name. In a file read from a system it is rejected in `upsert` too. Its words say
  to bring the record back first. Such a row was applied before. A file with rejected rows
  ends the command with exit code 4, as before.
- **What the command line prints of an import** (P-364). After a preview and after an
  apply it prints the first ten `unmatched` rows that have a note, wherever they are in
  the file. It printed the notes among the first ten `unmatched` rows only. A command that
  it prints for a person to run next names the server with `--url`, where `--url` was
  given.
- **New in the API, nothing taken away:** `noted=true` on `GET /imports/{hid}/rows`, and
  `ahead` on an import job and a bulk edit's job: how many jobs the background work takes
  before it.
- **A catalog file is applied in the order of its preview** (P-365), and the words of a
  `stale` row say what is in its way.
- **Many requests at once wait their turn** (P-368). A burst of requests is answered in
  turn, where 100 or more at once stalled for 30 s and many were answered 500. The wait
  for a turn counts in the server's measures, saves and lists asked for with `POST`
  included. So a long burst turns the mark red and may refuse reads. `/health/live`
  waits for no turn, so a monitor gets its answer at once.
- **A compressed answer offers no byte ranges, and its `ETag` is weak** (P-369). A browser
  that resumes a cut download of the web UI asks for the whole file again. An answer that
  is not compressed keeps `Accept-Ranges: bytes` and its strong `ETag`.

Going back to 0.9.23 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.23_amd64.deb
```

### From 0.9.24 to 0.9.25

The schema stays at revision `0021`: 0.9.25 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting. The package
no longer ships `/usr/share/doc/hirdir/html/CLAUDE.html`, the instructions for those who
build hirdir. 0.9.25 makes the code simpler (P-370), and most answers stay as they were.
Look at the scripts that read these:

- **Null in a `PATCH` is read one way for every field** (P-373 (7)). Null clears a field that
  may be blank. A field that always has a value refuses null with 422: `true or false` for a
  yes or no field, `must not be blank` for any other. About 30 fields answered 200 to null
  and kept their value, or set a default, and now refuse it, among them a contract's
  `status`, an item's `quantity`, an address's `role`, a cluster's `managed_as` and the
  `share` of a capacity line that multiplies. A group's `description` sent as null is
  cleared. On the command line, `field=` for such a field is refused the same way, as in
  `hirdir contracts set status=`.
- **New in the API, nothing taken away:** `worker` on every answer that holds an import job or
  a bulk edit's job (`running`, `not_running` or `in_process`, as on `GET /about/load`), and
  `at_other_side` on a circuit's record: whether it would be in service today, and what it
  would cost a month, if its other side's dates decided.
- **Records are named one way in the words of an import** (P-373 (5), P-377 (3)). A stale
  reason, a refusal, a note and what an import made name a site, a location and a region in
  a region by their path, a country and a state by their name, a model by its vendor and
  PID, and a circuit by its enterprise circuit ID, or else its name. A create row that is
  refused names the record its key finds. Two records under one identifier are "A and B are
  registered". A script that matches these words reads them again.
- **A file read from a system makes no retired record** (P-373 (6)): such a row is rejected
  at `record_status`, with or without its `external_id`. A catalog file counts in its order a
  row that names its model by its HID alone (P-377 (6)).
- **The command line** (P-377 (2)) says the jobs ahead in words, as
  `previewing: waiting, 2 jobs ahead`. `hirdir imports show` prints `ahead: N` and the noted
  rows without `--wait`. `hirdir circuits show` of a draft says that it is not yet in
  service. A wait reads the job's `worker` and no longer asks `GET /about/load`.
  `hirdir contracts cover --filter` refuses more than 10,000 items before it reads them.
- **A request whose client has gone gives back its turn** (P-372). It is not run, and the
  server's measures count it as failed.
- **An export holds one connection** (P-373 (9)). `/exports/all` stores its audit event just
  before its first piece, where it stored it just after.
- **Run hirdir behind nginx only** (P-372), as the package sets it up: see
  [Put it behind nginx](#put-it-behind-nginx).

Going back to 0.9.24 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.24_amd64.deb
```

### From 0.9.25 to 0.9.26

The schema goes from revision `0021` to `0022`. One index is added, `import_jobs_status`,
on the status of the import jobs (P-379). The process of the background work finds the next
job by it, once a second, and a job that waits counts the jobs ahead of it by it. Before,
both read every job kept. Nothing that is held is changed, and the upgrade writes no audit
event. It takes its backup and stops and starts the service as every upgrade does.
`/etc/hirdir/config.toml` gains no setting.

Every import and bulk edit from before is as it was, and one that waits to be applied is
applied as before. A row of it that clears a field that always has a value is the one
exception: it is refused when it is applied, as the first point below says.

Look at the files and the scripts that meet these:

- **A file's `!clear` is refused in a field that always has a value** (P-381 (1)). It is
  rejected at that field: `true or false` in each yes or no field that does not inherit,
  and `must not be blank` in an external system's `kind`, a capacity line's `effect`, an
  address's `role`, a network's `kind`, and the `status` of an agreement, a contract, a
  purchase request and a registration. Before, it set the field's default: `false`,
  `true` in a circuit's `production`, and the default choice in each of the others. A
  preview made by 0.9.25 that holds such a row has that row refused when it is applied.
  A blank cell still leaves the field as it is, and a row that makes a record still
  leaves a cleared field out.
- **Retire waits for the day a circuit's cost side is disconnected** (P-380). A circuit
  whose cost side is disconnected on a day still to come is not retired: `the circuit is
  disconnected on 2027-03-31: retire it on that day or after`, exit `4` on the command
  line. A later disconnection of the other side does not hold it back. A retired
  circuit's disconnection, or its cost side, is not moved to a day to come: `the circuit
  is retired: bring it back first`. A file that makes such a circuit retired, as Export
  everything writes one, still loads, with a note that asks for the date to be corrected.
- **`--access-code` takes no value** (P-382). `hirdir admin create-user --access-code` and
  `hirdir admin reset-access-code --access-code` ask for the code twice on a terminal, and
  read it from one line of their input where that is not a terminal. So the code is no
  longer on a command line, where `ps` and the shell's history show it. A script gives
  it on the input, as `sudo hirdir admin reset-access-code ada --access-code <ada-code.txt`
  does. A script of before, which gives the code after `--access-code`, is refused as a
  mistake of usage, exit `2`, and nothing is made or changed. Without `--access-code`,
  hirdir makes the code and prints it once, as before.
- **`hirdir profile access-code` reads two lines from its input** where that is not a
  terminal: the code the person has, and then the new one. Before, it read the new one
  twice, on a third line. A script of before still works, since the third line is not
  read. On a terminal it still asks for the new code twice.

**Circuits retired before 0.9.26** whose cost side is disconnected on a day still to come
stay as they are: the upgrade changes none of them, and each costs until that day, as
before. To find them, list the retired circuits whose cost side is disconnected after
today. Write today's date in place of `2026-12-17`:

```bash
hirdir circuits list --include-archived \
  --filter "record_status:eq:retired cost_side:eq:a a_disconnected_on:gt:2026-12-17"
hirdir circuits list --include-archived \
  --filter "record_status:eq:retired cost_side:eq:z effective.z_disconnected_on:gt:2026-12-17"
```

Give all the conditions in one `--filter`: a second one takes the place of the first.
Correct each circuit's disconnection to the day it was disconnected, or bring it back and
retire it on its day.

Going back to 0.9.25 is by the backup the upgrade took, as
[Going back to the release before](#going-back-to-the-release-before) says, since the
schema changed: what was entered since is lost, every import previewed or applied since
among it.

### From 0.9.26 to 0.9.27

The schema goes from revision `0022` to `0023`. Two columns are added (P-389): `watch` of
the items, how a tool is to watch each, and `own_admin_state` of the registrations, the
state that people set in the tool. Every item is given `watch` `full`, which is how each
was watched before. Every registration has a blank state until a report gives one. Nothing
else that is held is changed, and the upgrade writes no audit event. It takes its backup
and stops and starts the service as every upgrade does. `/etc/hirdir/config.toml` gains no
setting. Pages that are open ask to be loaded again, as after every upgrade.

An import or a bulk edit that waits to be applied is applied as before, but for a row that
is refused now: one with a `!clear` that is no longer taken, or one with a character that
cannot be seen. See below for both. A row that waits to make an item says `watch` `full`
too, since the item will have it.

These are new:

- **A device can be watched by ping only** (P-389). Set `watch` of an item to `ping`, and
  the bundle gives the device `admin_state` `ping` while it is expected online. The bundle
  says `contract_version` `1.1.0` now. No device has `ping` until a person sets it.
- **vakr sends the state that people set in it** (P-389), from vakr 0.12.0, once it has
  read a bundle of 0.9.27. It comes in the same files, in `own_admin_state`. hirdir shows
  it beside what was seen of the device, and changes nothing else by it. An earlier vakr
  reports as before. There is nothing to set.
- **A file of items has the column `watch`**, after `expected_online`, in every export. A
  script that reads the columns by their place reads them by name now. A file from before,
  which has no such column, loads: it leaves the field as it is, and a new item has `full`.

Look at the scripts and the files that meet these:

- **Null is refused in every field that always has a value** (P-383), `must not be blank`,
  with a `422` at that field. Most such fields refused null before, in other words. Two took
  it and kept their value: the `category` of a demand line of capacity, and the `vendor_hid`
  of a contract in an agreement. Leave the field out to leave it alone. A client made from
  the contract sees these fields without null now.
- **An item's `name` in another record is never null** (P-383): on a coverage, a membership,
  an address, a registration, a purchase line, a replacement and a group's master. It is the
  item's name, else its host name, serial number or asset tag. A script that tested it for
  null finds a value. A reference file's `label` and `source_label` give the same name, not
  the host name first.
- **A change made from an old version is always a `409`, `Stale version`** (P-386), before
  any rule of the change. A script that read a record, and sends its change after someone
  else changed it, gets the `409`, where a rule could answer a `422` or another `409`, such
  as `the account ... is retired already`. Read the record again, and send the change with
  its new `row_version`.
- **`PATCH /auth/me/contact` needs `contact_hid`** (P-386), the contact that was read, as
  `GET /auth/me` gives it. Without it the answer is a `422`. Where it is not the account's
  contact now, the answer is the `409`, and nothing is written. `hirdir profile set` sends
  it. `PATCH /auth/me/operators/{hid}` of a label the person is not behind is the `409` too,
  where it was a `404`.
- **A file's `!clear` is refused in more columns** (P-385): a member's `role`, a system's
  `identifies`, a location's `site`, the `vendor` of an agreement or a contract, an item's
  `quantity`, a capacity line's `category`, and the columns that say what a record belongs
  to, such as the contract and the item of a coverage. Before, it was passed over there. A
  preview made by 0.9.26 that holds such a row has that row refused when it is applied. A
  blank cell still leaves the field as it is.
- **A circuit's rates have no side** (P-388). `down_mbps` is what the interface at each end
  receives, and `up_mbps` what it sends. Until now, down was the rate toward the A side. No
  number changes. Check each circuit that has two different rates and a device on its Z side
  alone: its device received at the upload rate until now, and receives at the download
  rate. vakr has read the rates so since 0.10.0.
- **A text with a character that cannot be seen is refused** (P-390), such as a zero-width
  space pasted from a web page, in a name, a note or any other text. It is refused at its
  field, `holds a character that cannot be seen`, also in a file. A preview made by 0.9.26
  that holds a row with one has that row refused when it is applied. A record that holds
  one stays as it is until that field is changed. One in a name of a device or a place
  stops every pull of vakr, so find those first, in the bundle:

  ```bash
  hirdir export --format netops --output bundle.json
  LC_ALL=C.UTF-8 grep -nP '[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\x{2800}\x{1D159}\x{2028}\x{2029}]|(?<!\\)(\\\\)*\\(u00[01]|[bfnrt])' bundle.json
  ```

  No line printed is none found. To look in every table, run `hirdir export --all --output
  all.zip`, unpack it, and search its CSV files:

  ```bash
  LC_ALL=C.UTF-8 grep -nP '(?![\t\r])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\x{2800}\x{1D159}\x{2028}\x{2029}]' *.csv
  ```

  Each line printed begins with the file, the line and the HID of the record. This search
  passes over tabs and line breaks, which a note may hold.

On the pages, a save that meets another person's change says "Record changed." with Reload,
in every form. Reload drops what was typed. A warning is orange and an error is red.

Going back to 0.9.26 is by the backup the upgrade took, as
[Going back to the release before](#going-back-to-the-release-before) says, since the
schema changed: what was entered since is lost, every import previewed or applied since
among it. Then run `vakr inventory pull` where vakr reads hirdir. Until it has read a
bundle of 0.9.26, vakr sends the column `own_admin_state`, and 0.9.26 refuses the file.

### From 0.9.27 to 0.9.28

The schema stays at revision `0023`: 0.9.28 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting. Look at the
tools that read this:

- **The bundle holds the catalog** (P-391). Every bundle, the one for one tool too, has
  two more lists, `vendors` and `catalog_entries`, and says `contract_version` `1.2.0`.
  vakr 0.13.0 accepts both lists, but does not read them yet. A tool with an older copy of
  the format passes over the fields that it does not know, and refuses nothing. A large
  catalog makes every bundle larger: [Timing at scale](architecture.md#timing-at-scale)
  gives the size of 10,000 models.
- **Refusals are in plain words** (P-290). A script that matches the words of a refusal
  must change. `required` replaces `must not be blank`, `… is not valid` replaces `… is not
  acceptable`, and `no such …` or `no … <name>` replaces `there is no …`. A session
  that ended says `session ended`, and a busy server says `server busy. Try again in 5
  seconds`. The status codes, and the fields that each refusal names, stay the same.

Going back to 0.9.27 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.27_amd64.deb
```

### From 0.9.28 to 0.9.29

The schema stays at revision `0023`: 0.9.29 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting. Look at the
scripts that read this:

- **`hirdir users bring-back`** prints "klee brought back, with the viewer role and no
  group", where it printed "klee is active again, with …" (P-392). A script that matches
  that line must change.
- **`hirdir circuit-groups add` and `remove`** print "1 circuit in all" for one circuit,
  where they printed "1 circuits in all".

Going back to 0.9.28 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.28_amd64.deb
```

### From 0.9.29 to 0.9.30

The schema goes from revision `0023` to `0024`. Two columns are added (P-393): `platform` of
the catalog entries, the platform that each model usually runs, and `platform` of the
items, an item's own. Both are blank: every item inherits its model's, which is blank too.
The list `platform` is added, with seven values: `cisco_ios`, `cisco_nxos`, `cisco_xr`,
`juniper_junos`, `arista_eos`, `linux` and `linux_shell`. Nothing else that is held is changed, and the
upgrade writes no audit event. It takes its backup and stops and starts the service as
every upgrade does. `/etc/hirdir/config.toml` gains no setting.

These are new:

- **A model and an item have a platform** (P-393), the operating system family that a
  device runs. Choose a model's on its page, or give it in a file of models. Set an item's
  own on its page, by Bulk edit, or in a file of items, where it runs another platform than
  its model's. The item list has Platform as a column to turn on, with a filter. The Inventory
  role adds a platform to the list under Choices.
- **The bundle says `contract_version` `1.4.0`**, and gives `platform` on each catalog
  entry and on each device. A reader that does not know the field passes it over.
- **A file of models has the column `platform`**, after `function`, and **a file of items
  has `platform`**, after `do_not_renew`, with `platform_source`. A script that reads the
  columns by their place reads them by name now. A file from before, which has no such
  column, loads: it leaves the field as it is.

Going back to 0.9.29 is by the backup the upgrade took, as
[Going back to the release before](#going-back-to-the-release-before) says, since the
schema changed: what was entered since is lost, every import previewed or applied since
among it.

### From 0.9.30 to 0.9.31

The schema stays at revision `0024`: 0.9.31 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting. Look at the
scripts that read this:

- **The refusal to remove a choice in use** says "… is in use on 1 record; make it inactive
  instead of removing it" for one record, where it said "1 records" (P-394). A script that
  matches that text must change.

The examples in `/usr/share/doc/hirdir/examples/` have one more model, a Nexus switch, and
one switch of it with its own platform (P-394).

Going back to 0.9.30 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.30_amd64.deb
```

### From 0.9.31 to 0.9.32

The schema stays at revision `0024`: 0.9.32 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting. Two things
look or read differently:

- **Every page has a new look** (P-395), with a menu of themes beside Sign out. Each
  person's browser keeps the theme they choose, in its local storage under `hirdir.theme`.
  There is nothing to set on the server.
- **The coverage and the balance of a recorded week** are now those that the report
  answered (D-147). They were worked out again from rounded figures, so a week could read
  426.54% beside the report's 425.87%. A week recorded before the upgrade keeps its old
  figure, as its exact numbers were not kept.

Going back to 0.9.31 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.31_amd64.deb
```

### From 0.9.32 to 0.9.33

The schema stays at revision `0024`: 0.9.33 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting. Look at the
scripts that read this:

- **A count of one is said as one** (P-397), in what the command line prints and in the
  refusals of the API: "1 item is covered by CON-1", "1 address is under Crimson". Both
  said "1 items are" and "1 addresses are". `hirdir admin` too: "the content of 1 file was
  deleted". So is one of several: `hirdir purchases receive` says "1 of 3 is still to come".
  A script that matches such a text must change.
- **`hirdir items show`** prints `do_not_renew` as `true` or `false`, as every other yes
  or no, where it printed `True` or `False`. It no longer prints `planned_location_hid`:
  the place is in `planned_location`, by its path. `--format json` is as it was (P-397).
- **`hirdir report coverage`** prints `not_renewed` too, the items in service that nobody is
  to renew, and **`hirdir renewals`** prints `to_review` too, the members of an agreement to
  look at. As CSV, and in the table of `hirdir renewals`, each is the last column. In the
  table of `hirdir report coverage` it is the line before `lapsed contracts`. The API gave
  both, and the command line left them out (P-397).
- **A refused row of a file** names the columns of the file (P-397). A file of circuits
  said "needs carrier_hid", and says "needs carrier". A file of capacity lines said "at
  most one of region_hid and site_hid", and says "at most one of region and site".
- **A place that is not there** is refused on the command line as `place: no region, site or
  location Nowhere`. The line said `root:`, which nobody typed (P-397).
- **An item put on a purchase line that is full** is refused with "2 of 2 arrived on this
  line; raise its quantity first". The refusal said "all 2 of this line have arrived" (P-397).
- **An item with nothing to know it by** is refused with "a serial number with a catalog
  entry, an asset tag, a name or a hostname". The refusal began "or a catalog entry with it"
  (P-397).
- **Try**, `POST /reports/capacity/try`, refuses text that is no number with what the setting
  takes, as "a number above 0, with at most two decimal places". It said "a number", and its
  detail was "the request has the wrong shape" (P-396).
- **`hirdir circuits show`** prints a space after `enterprise_circuit_id:`, as after every
  other name. There was none (P-397).
- **A filter that is not complete is refused** (P-397): one with half a condition after its
  first word, as `site:eq:Dallas model:like`, and one with no value, as `site:eq:`. Both are
  the `422` of any filter that cannot be read. The half was taken as a part of the value, so
  the records found were not those meant. A MAC or an IPv6 address stays a value.
- **The filter that a report gives with an empty list** is one that the list takes. The
  renewals and the coverage reports gave `in` with no HID, which the API refused with `422`.
  They give `hid:empty:true`, which finds no record (P-397).
- **A purchase request that nothing arrived on** stays `pending` or `ordered` when its last
  line is lowered to 0. It became `received` (P-397).
- **`contract/openapi.json`** says of each refusal what the API sends:
  the problem document `Problem`, as `application/problem+json`. It said that a `422` was
  `HTTPValidationError`, which is gone from it (P-397). The API answers as it did. Make a
  client that is generated from the document again.

Going back to 0.9.32 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.32_amd64.deb
```

### From 0.9.33 to 0.9.34

The schema stays at revision `0024`: 0.9.34 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting. Tell the people
who use hirdir what looks and works differently:

- **The menu bar** shows eight pages, and the others are under More (P-398). Every page
  keeps its address.
- **The page of an item and of a circuit** (P-399, P-402) starts with the facts. Edit opens
  the form, which stood open before. Each part below is a line that opens. A print shows
  every part open.
- **The priority of a contact** has no box on the pages for a contact that is already named
  (P-400). Drag the row, use its arrows, or use Move to place. Priority is typed when you
  name a contact, and in a file or by the API as before. Contacts that share a priority keep
  sharing it until someone moves one of them.
- **A change made while someone else changes the same list** is refused whole, with "Record
  changed." and Reload (P-400).
- **The API** has seven new routes, each a `POST` that ends in `/order` (P-400): for the
  choices, for the contacts of a place, a vendor, an agreement, a contract and a circuit,
  and for the alternates of an owner. None is renamed or removed.

Going back to 0.9.33 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.33_amd64.deb
```

### From 0.9.34 to 0.9.35

The schema stays at revision `0024`: 0.9.35 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting.

For scripts and other tools:

- **Three routes answer `422` where they answered `404`** (P-403), when a record that the
  request names is not there: `POST /contact-assignments`, `POST /contact-assignments/order`
  and `POST /role-grants`. The answer names the field, such as `site_hid`. A script that looks
  for the `404` of these routes must look for the `422`.
- **A number with an underscore**, such as `1_000`, is refused in a file, a setting, a
  filter, a request and an option of the command line (P-407). It was read as 1000. Write
  `1000`.
- **The bundle says `contract_version` `1.4.1`**, where it said `1.4.0`. No field changes.

For the people who use hirdir:

- **A form asks before typed text is lost** (P-406), on nearly every page where a record is
  typed. A link, Back, Forward and Sign out ask first.
- **A coverage cannot be given an end before its contract starts** on a form (P-404). After
  a renewal, that includes a day of the earlier term. A file and the API still take one.

Going back to 0.9.34 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.34_amd64.deb
```

### From 0.9.35 to 0.9.36

The schema stays at revision `0024`: 0.9.36 has no migration. Nothing that is held is
changed by the upgrade, and it writes no audit event. It takes its backup and stops and
starts the service all the same. `/etc/hirdir/config.toml` gains no setting.

For scripts and other tools:

- **A refusal of `POST /items/{hid}/replace` for the registrations** names
  `keep_registrations` among its fields (P-410). Its sentence no longer holds that word. The
  status is as before. A script that looks for the word in the sentence must look among the
  fields.

Going back to 0.9.35 needs no backup, because the schema is the same:

```bash
sudo apt install --allow-downgrades ./hirdir_0.9.35_amd64.deb
```

## Remove

```bash
sudo hirdir-setup --remove
sudo apt remove hirdir        # keeps /var/lib/hirdir and /etc/hirdir
sudo apt purge hirdir         # removes them, and the hirdir user
```

A purge also removes `/etc/nginx/snippets/hirdir.conf`, and takes the `include` line
out of the nginx site if it is still there, so that nginx is never left pointing at a
snippet that no longer exists.
