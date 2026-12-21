# Integrations

`hirdir`, [vakr](https://github.com/robert-patrick-texas/vakr) and
[sunstone](https://github.com/robert-patrick-texas/sunstone) are three projects for one
network operations team. `hirdir` keeps what the team has and what it intends for each
thing. vakr watches the network: interface traffic, reachability and latency, the way MRTG
and SmokePing do. sunstone draws the network: maps, topology, live state, problems,
on-call and the shift handover.

This page says how the three projects move toward one another:
- who owns each fact;
- the keys they share;
- the fields that have the same name and content in each;
- how data moves between them, as bundles in one shared format.

It is the one page that describes the three together. Each project's own decisions say
what that project will change, and the [tracking table](#tracking) at the end says where
each change stands.

The owner, on 2026-11-26: "The goal is to shape these projects to move toward one
another to enable integration and move to common approaches where it makes sense,
ultimately toward a common reference keys for a device, a site, an operator. Circuit ID
in all its forms should be shared across each project, carrier/provider circuit ID,
enterprise circuit ID, same fields with same content across the tools/projects."

Everything on this page is proposed unless the tracking table says it is built:
- P-329 to P-341, P-346 to P-352 and O-04 in hirdir's [Decisions](decisions.md#proposed);
- ADR-037 and ADR-038 in vakr;
- SI-01 to SI-10 in sunstone's Decisions.

The format itself, and the decisions that bind every project, are in a repository of
their own, [netops-contract](https://github.com/robert-patrick-texas/netops-contract).
The owner settled the approach, the keys, the first match, the measure of utilization
and the access to vakr there on 2026-12-12.

## Who owns what

Each fact has one owner. Another project holds a copy only where it needs one to work
on its own, and that copy is read-only and carries the owner's key. Otherwise it links
to the owner.

| Fact | Owner | What the others hold |
|---|---|---|
| Regions, sites and locations: names, codes, coordinates, time zone | hirdir | vakr: regions and sites, read-only. It ignores locations, and puts a device at the site of its location. sunstone: regions, sites and locations, generated |
| Devices, stacks and clusters: name, host name, model, serial number, lifecycle, whether each is meant to be online | hirdir | vakr: what it polls. sunstone: what it draws |
| The catalog: vendors and models, and each model's kind, type and function | hirdir | vakr and sunstone: a read-only copy |
| Operators, owners, contacts, and the carriers' account teams and support desks | hirdir | the operator's key and label; a link to hirdir for the rest |
| Circuits: their IDs, carriers, rates, sides, and the carrier networks they reach | hirdir | vakr: on the interface where the circuit lands. sunstone: on the link it draws |
| Interfaces as a device reports them: ifIndex and ifName, MAC address, speed | vakr | not copied. hirdir names a port only where a circuit lands |
| What is seen: reachability from each monitoring position, traffic, errors, history, how fresh each reading is, and the hardware a device reports | vakr | hirdir: the observed fields, kept apart from the record. sunstone: live state |
| Cables and links, layers (VLAN, VNI, VRF), expected neighbours | sunstone, with discovery | hirdir: none for now (see [Cabling](#cabling-if-hirdir-takes-it-later)) |
| Layouts, overrides, priorities, maintenance windows, on-call rotations, incidents, the handover | sunstone | nothing |

A copy cannot be changed where it lands. vakr already refuses, through its web UI, a
change to a record that comes from a file (`409 managed_by_file`). sunstone never writes
its topology file. A change is made in the owner, and reaches the copies from there.

## The common keys

**In every project, a record's key is its HID in hirdir.** An HID is a UUID version 7,
written in lower-case canonical text. hirdir assigns it and never reuses it. A record
carries its own HID as `hid`. A reference to another record is `<name>_hid`, for example
`site_hid`, `operator_hid`, `circuit_hid`, `catalog_entry_hid` or `carrier_hid`.

Each project also keeps its own ID, for its own history: vakr's `id` for a device's
graphs, and sunstone's link IDs for its problems and incidents.

**What a project sends carries both keys.** Each record has the sender's own `id`
always, and its `hid` where the sender knows it. A copy of another project's record
names the owner in `origin`, and is never sent back as new. So two projects can share
records without hirdir, and one that starts alone can join later.

| Key | In hirdir | In vakr and sunstone |
|---|---|---|
| A device | The HID of an item that stands alone, or of a stack or cluster that is managed as one device | `hid` on the device. It names the managed node: a stack is one device, whatever its members |
| A site | The HID of a site, with its `code` and `name` | `hid` on the site, with hirdir's `code` and `name` |
| A location | The HID of a location | `hid` on sunstone's location |
| An operator | The HID of an operator, with its `label` | `operator_hid`, with the label as `operator`, on a device, a site or a circuit |
| A circuit | The HID of a circuit, with its IDs ([below](#circuit-ids-in-all-their-forms)) | `circuit_hid`, with the circuit's block of fields |
| A model | The HID of a catalog entry, with its vendor and PID | `catalog_entry_hid`, with the model's fields ([below](#one-catalog-for-the-three)) |
| A person, a team | The HID of a contact or of an owner | sunstone's on-call people carry `contact_hid`, and its teams `owner_hid` |

**A device is the managed node, and its hardware may change.** When a switch that stands
alone is replaced, hirdir records a new item with a new HID. From then on that new HID is
the `hid` that vakr's and sunstone's device carries. vakr's device keeps its own `id`,
and its history with it, so a replacement changes the device's `hid` but not its graphs.

hirdir tells the others in its bundle. The new item lists the old HID in `replaces`, and
a tombstone says that the old item was `replaced`. A project that keeps its own state by
the HID, as sunstone does from its milestone 37, moves that state to the new HID. hirdir
also moves a registration that follows the node over to the new item (P-332).

A stack keeps its own HID when one of its members is replaced, so nothing changes
outside hirdir.

**Names are for people, and for the first match.** A device's `name` in vakr and sunstone
is hirdir's name in force: its name, or its host name where it has no name. A rename in
hirdir renames it in the others.

Matching by host name, FQDN, address or site code is only for the first time two records
are joined, before either carries the other's key. The project that reads the bundle
proposes each match, and a person confirms it. The result is stored, and never worked
out again. A match that is not certain is reported, never guessed. vakr requires its
device names to be unique and hirdir does not. When two hirdir records share a name,
vakr's plan names both, and takes neither until one is renamed.

**A shared site has a code.** Codes are unique without regard to case, and a site is
matched by its code before its HID is known. So hirdir shares only the sites that have
one (P-346). vakr no longer fills a blank code with the site's name (since its 0.8.0).

## Shared fields: one name, hirdir's

A field that two projects hold for the same fact has the same name and the same content
in each. The name is hirdir's, and it is used in each project's model, files and API. A
field that only one project has keeps that project's own name.

| Fact | hirdir | vakr now → proposed | sunstone now → proposed |
|---|---|---|---|
| The record's key | `hid` | nothing → `hid` | nothing → `hid` |
| A site's code and name | `code`, `name` | `code`, `name` | `code`, `name` |
| A site's region | its region, by name and path | `region` (free text) → `region_hid`, and `region`, hirdir's name for it | `region` → `region` |
| A site's coordinates | `latitude`, `longitude` | none | `lat`, `lon` (required) → `latitude`, `longitude` (optional) |
| A site's time zone | `time_zone` (P-339) | `timezone` → `time_zone` | `time_zone`, built in 0.14.0 |
| A device's name, host name and FQDN | `name`, `hostname`, `fqdn` | `name` → `name`, and adds `hostname` and `fqdn` | `name` → `name` |
| A device's site | the site of its location | `site` (by name) → `site_hid` | `site` (by code) → `site_hid` |
| A device's operator | `operator_hid` and its label | nothing → `operator_hid`, `operator` | nothing → `operator_hid`, `operator` |
| A device's model | `catalog_entry_hid`, vendor, `pid`, `model_name`, `kind`, `type`, `function` | nothing → the same | `platform` (the model, as free text) → renamed `model`, and the same (the owner, 2026-12-20) |
| A device's platform | `platform`, the item's own, else its model's (P-393) | nothing → the same | nothing → the same, after the rename |
| A device's management address | its primary address of the role `management` | `address`, what vakr polls (vakr's own field), filled from it | `mgmt_ip`, shown (sunstone's own field), filled from it |
| A circuit | [below](#circuit-ids-in-all-their-forms) | [below](#circuit-ids-in-all-their-forms) | [below](#circuit-ids-in-all-their-forms) |

Times that pass between the projects are written in ISO 8601, in UTC, ending in `Z`. A
blank means nothing is known. It is never read as zero, and never as down.

## Circuit IDs in all their forms

A circuit has the same block of fields in all three projects, under hirdir's names.

| Field | What it holds |
|---|---|
| `circuit_hid` | the circuit's HID |
| `name` | hirdir's name for the circuit |
| `enterprise_circuit_id` | the enterprise's own ID for it: one value for the whole circuit |
| `circuit_type` | from hirdir's list: `internet`, `mpls`, `point_to_point`, `dark_fiber`, `wavelength`, `voice`, `other` |
| `carrier`, `carrier_hid` | the primary carrier, by its vendor's name and HID |
| `carrier_circuit_id` | the ID the primary carrier gives the circuit, as the carrier writes it (P-340) |
| `port_mbps`, `down_mbps`, `up_mbps` | the speed of the port, and the download and upload rates the circuit is limited to, in Mbps. A blank rate means the port's speed. Download is what the interface at each end receives, upload what it sends (P-388) |
| `interface` | the port where the circuit lands (P-330) |

**The primary carrier is all that the other tools get** (the owner, 2026-12-12). A circuit
may be made of segments, each with a carrier of its own: a local carrier's last mile, a
transit provider, a cross-connect in a data centre. hirdir keeps those (P-347). vakr and
sunstone name the primary carrier, which answers for the circuit.

What each project changes:
- **hirdir.** `carrier_circuit_number` became `carrier_circuit_id`, and so did the
  other carriers' `circuit_number` (P-340). It is an ID, not a number to count with.
  `enterprise_circuit_id` stays a single value for the whole circuit, as the owner
  confirmed on 2026-11-26.
- **vakr.** `provider` becomes `carrier`. `circuit_id` becomes `carrier_circuit_id`.
  `contracted_bps` becomes `down_mbps` and `up_mbps`, in Mbps as hirdir writes them.
  `circuit_hid`, `enterprise_circuit_id`, `circuit_type` and `port_mbps` are
  added. `capacity_override_bps` stays, as vakr's own. The filter `provider`
  becomes `carrier`.
- **sunstone.** `enterprise_cid`, which holds a value for each side, becomes the single
  `enterprise_circuit_id`. `circuit.provider` becomes `carrier`. `circuit.circuit_id`,
  which also holds a value for each side, becomes the single `carrier_circuit_id`. An ID
  that belongs to one side alone is a segment's, and hirdir keeps it. `circuit_hid`,
  `circuit_type` and the rates are added. `type` (`carrier`, `cross-connect`), `service`
  and `technology` stay sunstone's own until hirdir holds them.
- **sunstone references.** A resource's `circuits` name a circuit by its
  `enterprise_circuit_id`, as they do now, or by its `circuit_hid`. On-call's
  `carriers[].provider` becomes `carrier`.

**Which way is down** (P-330, P-388). A circuit's rates have no side. `down_mbps` is the
rate into the interface the circuit lands on, what it receives. `up_mbps` is the rate out
of it, what it sends. This holds at the A end and the Z end alike. vakr compares an
interface's incoming traffic with `down_mbps` and its outgoing traffic with `up_mbps`, at
every end. A blank rate is the port's speed: a circuit with no rates of its own runs at
the port's speed both ways. Before 0.9.27, `down_mbps` was the rate toward the A side.

**Utilization is measured against the circuit's rate, not the port's speed,** in each
direction. A full 100 Mb/s circuit on a 1 Gb/s port shows 100%, not 10%. With each
percentage, vakr sends the capacity it used and where that came from: the circuit, an
override in vakr, or the port.

## One catalog for the three

hirdir's catalog has vendors and catalog entries.
- A **vendor** has its `name`, its `aliases`, and its `enterprise_number` (P-337).
- A **catalog entry** has its vendor, `pid`, `pid_aliases`, `model_name`, `kind`,
  `type`, `function`, `sys_object_ids` (P-337) and `platform` (P-393).

**The platform** is the operating system family that a device runs, such as `cisco_ios`
for Cisco IOS and IOS XE (netops-contract D-10). A model has its usual platform, or none
where it runs more than one, such as a Nexus 9000 in NX-OS or ACI mode. An item that runs
another platform has its own, which wins; a blank inherits its model's. The values are
karvi's built-in names, by which karvi chooses its commands, all but its fallback
`generic`, which a blank stands for. Six of them are also the platform names of NetBox and
Nautobot, of Network to Code's TextFSM templates (ntc-templates) and Netmiko's
`device_type`. The seventh, `linux_shell`, is `linux` reached through the shell, for a
server that refuses exec. The Inventory role adds a platform to the list under Choices.

vakr keeps a read-only copy, which it takes from the bundle, not from hirdir's API
(P-391, netops-contract D-21). sunstone reads no catalog yet (its SI-04).

**The catalog in the bundle.** Every bundle, the one for one tool too, holds two lists,
`vendors` and `catalog_entries` (contract 1.2.0; `platform` from 1.4.0). Each record has `id` and `hid`, and
the fields above; a catalog entry names its vendor in `vendor_id`. An empty list is `[]`,
and a number that is not there is `null`. Each device still gives its vendor, PID, model
name, kind, type and function, and names its entry in `catalog_entry_hid`. It gives its
platform in force too: the item's own, else its model's. A stack or a cluster that is one
device gives the platform of the member it answers as. Where no member answers, it gives
that of the one model all its members share (P-393).

The lists hold the whole catalog, not only the models of the bundle's devices. A tool
recognizes a model by what a device reports, and a switch may be swapped for a model
that its record does not name. So every vendor goes in, and every active model. A model
not yet reviewed goes in too: a tool needs every spelling that a person entered. A draft
model or a retired model goes in only where a device of the bundle, or a unit of a
stack, names it, as the bundle leaves out every other draft. So each `catalog_entry_hid` and each
`vendor_id` names a record of the lists. No cost, support date, description, note,
successor or contact goes in.

The catalog has no tombstones. A tool replaces its whole copy of the catalog with the
lists of each bundle: a vendor or a model that is not in them is gone.

vakr keeps such a copy from its ADR-038 phase 1b, which is built but not released yet.
It refuses a bundle of more than 20,000 models or 2,000 vendors. sunstone keeps no copy
yet (its SI-04).

**How a model is recognized.** vakr takes the model name that the chassis reports in
ENTITY-MIB (`entPhysicalModelName`) and looks for a catalog entry of that vendor with
that PID or one of its aliases. Failing that, it looks for the device's `sysObjectID`
among the entries' `sys_object_ids`. The vendor is found from the enterprise arc of the
`sysObjectID`: `1.3.6.1.4.1.`, then the vendor's `enterprise_number`. An identifier that
several models answer is on none of the entries (P-351).

A model that matches neither is reported to hirdir as the vendor and PID that were
seen. hirdir shows them beside the record. The catalog gains the model only when a
person adds it.

**Device type stays matched.** A device carries its `catalog_entry_hid`, and hirdir's
`kind`, `type` and `function` with it.
- sunstone's `role` (`wan-edge`, `core`, `distribution`, `access`) places a device in a
  row of its hierarchy view. Until its SI-04, a table fixed in sunstone's code works it
  out from hirdir's `function`: `core` gives `core`, `aggregation` gives `distribution`,
  and `edge` and `wan` give `wan-edge`. A device whose function the table does not map is
  drawn as `access`, and `sunstone import` names each such device.
- vakr's collection policies and object sets match on the same fields
  ([below](#observed-hardware-and-what-vakr-polls-by-model)).

**What a tool sees is compared, never written.** vakr's observed model is shown beside
hirdir's intended model, and a difference is marked in both projects. hirdir keeps the
observed model apart from the record (P-336).

## Stacks and clusters in each project

| In hirdir | In vakr | In sunstone |
|---|---|---|
| A **stack** | One device, with the stack's `hid`, name and address, `form` `stack` and `expected_members`. The members are entries within that device: switch number, role, state, serial number and model, read by the stack's object set. The active switch it sees becomes hirdir's observed master | One node, named for the stack. Its panel lists the members, with switch number, role, serial number and state. It is marked when fewer members are seen than are expected, or when one is not ready. On Cisco, an interface's first number is its member's switch number: `Gi2/0/1` is on member 2 |
| A **cluster** managed as `one` | One device, at the cluster's address, with the group's `hid` | One node |
| A **cluster** managed as `members` | Each member is a device with its own item's `hid`, in a vakr group of the type `cluster` that carries the cluster's `hid` | Each member is a node, inside a frame named for the cluster. The frame shows the cluster's state: degraded while a member is down, failed when all of them are |
| A **cluster** managed as `members_and_cluster` | Both: a device for each member, and one more for the cluster's own (virtual) address | The member nodes, inside a frame whose state is read from the cluster's own address |
| A **controller domain** | The controller is a device. Its endpoints, the access points, are not polled unless an object set reads their state from the controller | The controller is a node. Its endpoints are counted at each site, for example "access points 42 of 44 up", and are not drawn one by one |
| A **custom group** | A vakr group, with the group's `hid`, whose members are named by their `hid` | A tag on each of its members |

**What a bundle says of them.** A stack, and a cluster managed as `one`, is one device.
Its members are the units of a device group with the same `id`. A member of any other
cluster is a device that names the cluster in `group_id`. A controller domain and a
custom group are sent as groups, and each of their members as a device. The format has no
place yet to say which devices are the members of such a group, nor which group is within
another. So vakr's group and sunstone's tag for a custom group, and sunstone's count of a
domain's endpoints, wait for a field in the format.

hirdir works out the health of a stack and of a cluster from their members and from what
is observed of each group. Once vakr reports, hirdir's colours follow what vakr sees.

## Observed hardware and what vakr polls by model

This is vakr's ADR-038, and hirdir's P-336 and P-337. vakr built its phase 1a in 0.13.0:
what discovery keeps, the two sets that it ships, and policy rules on these facts. Phase
1b, the copy of the catalog and the model recognized, is built but not released yet. An
operator's own sets come in phase 2.

**What discovery keeps.** vakr reads `sysName`, `sysDescr`, `sysObjectID`,
`sysContact` and `sysLocation`, and keeps them. It also reads ENTITY-MIB's physical
table, `entPhysicalTable` (`1.3.6.1.2.1.47.1.1.1`). For each entry of the class
chassis(3) or stack(11), it keeps:
- the class, name and description;
- the model name (`entPhysicalModelName`);
- the serial number (`entPhysicalSerialNum`);
- the software revision;
- the entry's position within its parent.

vakr keeps each value as it is now, with a history of its changes.

**Object sets.** An object set is a named list of SNMP objects. Each object is a scalar
or a table, of text or of numbers, and is either inventory or a metric. A rule of vakr's
collection policy adds an object set to every device that matches its facts:
- the vendor or its `enterprise_number`;
- the `pid`, or the `catalog_entry_hid`;
- the model's `kind`, `type` or `function`;
- the device's `form`: `single`, `stack`, `cluster_member` or `cluster`;
- the `sysObjectID`;
- and the facts vakr's policies already match: site, tags and groups.

The sets that match a device add up. A set may name an object that has to answer before
the set is polled. That way a stack is found even where hirdir has not said that the
device is one.

vakr ships two sets:
- `entity-physical`, for every device;
- `cisco-stackwise`, for a device of the form `stack` or one where CISCO-STACKWISE-MIB's
  switch table answers. It reads each switch's number, role and state, and the state of
  its stack ports.

An operator adds more sets in a file of their own. A switch stack then answers more
objects than a router of the same vendor, because the router matches neither the form
`stack` nor the stack set's required object.

An inventory object is read at the discovery interval, and kept as its current value
with a history of its changes. A metric object is read at the poll interval and kept as
a time series, which comes in a second phase.

**In hirdir.** An item keeps the serial number and model that were seen, and a stack
keeps the members that were seen at each switch number, apart from the record (P-336).
A difference is marked for review. Nothing in the record changes by itself: a person
takes in what was seen, or records the replacement.

## Interface names

The three projects compare an interface's name by one rule (P-331):
1. Take out the spaces around the name, and between its type and its number.
2. Write it in lower case.
3. Where its type is a short form in the shared table, write that type out in full.
4. Keep the rest of the name as it is.

A type that is not in the table is compared as it is, in lower case. Prefixes are never
guessed: `Tw` and `Twe` are two different types.

For example, `Gi1/0/1`, ` gi1/0/1 ` and `GigabitEthernet 1/0/1` are all compared as
`gigabitethernet1/0/1`. `Twe1/0/1` is compared as `twentyfivegige1/0/1`, and
`ge-0/0/0` stays as it is.

**The table and its test vectors are in one file**, `contract/interface-names.json` in
[netops-contract](https://github.com/robert-patrick-texas/netops-contract). Each project
keeps a copy, and tests its code against the same vectors.

The table is a starting point, written from Cisco IOS XE and NX-OS. A new form is added
to that file first, marked as proposed. `Et` for `Ethernet` and the long form
`HundredGigabitEthernet` are two that wait there. A project uses a proposed form only
after it is checked against the names that real devices give.

hirdir compares `circuit_devices.interface` by this rule. Its copy of the file is
`src/hirdir/domain/interface_names.json`, word for word, and the proposed forms are left
out by name in `src/hirdir/domain/interfaces.py` (P-351).

## What is seen, and what is not known

From vakr's report to hirdir's `observed_status`:

| vakr sees | hirdir's `observed_status` |
|---|---|
| reachable from every monitoring position | `online` |
| reachable from some positions only, or with loss or latency over its threshold | `degraded` |
| unreachable from every position, with readings that are fresh | `unreachable` |
| readings that are stale, a device never polled, or one in maintenance | a row that names the device and gives no status. It confirms the registration, so that `complete` does not mark the device as no longer reported. hirdir's value stays as it is, and its `observed_at` shows its age |

**The state that people set in vakr** comes in the same report (P-389). A row may carry
`own_admin_state`. hirdir keeps it on the record's registration with vakr, and shows it
beside what was seen. It never becomes hirdir's own intent, and the health of the device
does not read it.

| `own_admin_state` | hirdir shows |
|---|---|
| `enabled` | vakr: Active |
| `maintenance` | vakr: Maintenance |
| `ping` | vakr: Ping |
| `disabled` | vakr: Disabled |
| `retired` | vakr: Retired |

A row without it leaves the state as it was. It is cleared when the registration is no
longer reported, is removed, or is set back to pending. vakr sends it from 0.12.0, and
only to a hirdir whose bundle says `contract_version` `1.1.0` or later, since an earlier
hirdir refuses a file with a column that it does not know.

From hirdir's intent to what vakr polls and what sunstone counts:

| hirdir says | In the bundle | hirdir's state in vakr | sunstone |
|---|---|---|---|
| expected online | `admin_state` `enabled` | `enabled` | counted as usual |
| expected online, and watched by ping only (P-389) | `admin_state` `ping` | `ping`: vakr goes on with ICMP and stops SNMP polling | counted as usual, as it is expected online (P-389). Its links show as not monitored, since no port of it is polled |
| not expected online, with the reason `maintenance` | `admin_state` `maintenance` | `maintenance` | `priority: ignored` |
| not expected online, for any other reason | `admin_state` `disabled` | `disabled` | `priority: ignored` |
| nothing, where an item has no lifecycle state | no `admin_state`: hirdir does not know | vakr's own to say | sunstone's own to say |
| Released, Archived, or retired | no device, but a tombstone, `retired` | `retired` | left out |

The sunstone column is what sunstone's reader of the bundle (its SI-09) does. sunstone
built the reader in its milestone 37, which is not released yet.

In vakr, this state stands beside vakr's own and does not replace it (vakr's ADR-040). A
person can also stop a device in vakr, set it to ping only, or put it in maintenance
there. Neither side undoes the other's: the stricter of the two states counts, in the
order `retired`, `disabled`, `ping`, `maintenance`, `enabled`. While either side says
`maintenance`, vakr marks the device so. vakr reads `ping` from 0.12.0. An earlier vakr
does not know the word: it leaves the device as it is, and its plan lists it.

A stack and a cluster have no intent of their own. Each is watched as the most watched of
its members is: `enabled`, then `maintenance`, then `ping`, then `disabled`.

None of the three projects deletes a record in the normal course. Each one retires or
disables it, and keeps its history. Only an Admin of hirdir deletes a record, one that
was a mistake (P-227). The bundle then says `deleted` in a tombstone, and the others
retire their copy.

## How data moves

**Rules:**
- A project reads what it needs from a **bundle** that the owner writes: one JSON file in
  the [shared format](#the-shared-format). No project reads another's API for its
  inventory, so none depends on the version of another's API.
- What a tool sees goes back to hirdir as a file of what that tool reports (P-248).
  hirdir previews the file and applies it, as it does any import.
- No project writes into another's records by any other route.
- Nothing is sent at the moment of a change. hirdir writes a bundle when it is asked for
  one.

| From → to | What | How | Account |
|---|---|---|---|
| hirdir → vakr | the devices whose box is selected for vakr, and those whose box was cleared (P-341), with their sites, regions, models and operators, circuits on interfaces, and the catalog (P-391) | `vakr inventory pull` reads the bundle hirdir writes for vakr (P-346), from a file or an HTTPS address. `vakr inventory plan` shows each change before it is applied | for an HTTPS address, a hirdir service account, View-only |
| vakr → hirdir | observed status, observed hardware, registrations, and the state that people set in vakr | vakr writes what it reports under the shared names, as two JSON files, one of items and one of device groups, each row leaving out what it does not say. It sends them as two imports: `system` vakr, mode `update` (P-334), `complete` | a hirdir service account, Inventory |
| hirdir → sunstone | regions, sites, locations, devices, circuits and carrier networks (SI-09). Groups, stacks and operators wait for its SI-06 and SI-07 | `sunstone import` reads a copied file of the bundle of everything hirdir shares, and writes the generated part of its topology (SI-09). Its first import proposes the first matches, and a person confirms them (SI-01) | none: it reads a file, not an HTTPS address |
| vakr → sunstone | live state and history | sunstone's live-state source for vakr (SI-08): interfaces and what is seen of them in the shared format, and history from vakr's own routes | vakr's integration reader, never a kiosk token |
| sunstone → hirdir | fixes to what hirdir owns, such as a circuit's ends | a file that a person previews and applies in hirdir. sunstone has no sign-in, so it never writes with an account of its own | the person's |
| hirdir → others, later | what changes add, remove and alter, read from the audit trail | P-223, after 1.0.0 | — |

The two HTTPS addresses are hirdir's `GET /api/v1/exports/netops?audience=vakr` and
`GET /api/v1/exports/netops`. `hirdir export --format netops` writes the same two as
files. See [The bundle for other tools](interfaces.md#the-bundle-for-other-tools).

Because the fields share their names, a file from one project needs little translation
before another can load it.

**In order:**
1. **Now, with nothing changed in any project.**
   - A vakr export is turned into a hirdir file of items, matched by host name and
     loaded with `--system vakr`. The rows that would make new items are left out at
     the preview.
   - A stack is registered by hand.
   - A file is generated from a hirdir export for `vakr inventory plan`.
2. **With hirdir 0.9.20, vakr's ADR-037 and sunstone's SI-01 to SI-09.** vakr builds its
   ADR-037 in two parts. The shared names go in before vakr's production install, so
   that production starts on them (the owner, 2026-11-26). The pull, the first matches
   and the report follow hirdir 0.9.20. This step brings:
   - the keys, the shared fields and the circuit block;
   - hirdir's bundle, and the bundle written for one tool;
   - the mode `update`, and files of device groups from a tool;
   - the copy of the catalog;
   - the generated topology, and live state from vakr.
3. **With vakr's ADR-038, after vakr's 14-day parallel run:** observed hardware and object
   sets, and hirdir showing what differs.
4. **After 1.0.0:**
   - hirdir's sync from the audit trail (P-223), read in the order of each event's HID,
     so that a batch resumes where the last one ended;
   - vakr's feed of events, and Server-Sent Events;
   - object sets of metrics.

### The shared format

netops-contract holds the format, its examples and its checker. Each project keeps a
copy of a released version, and runs without the others.

- **A bundle for one tool** names it as its `audience`, by the short name that hirdir
  keeps for it. It holds only the records registered with that tool, the removed ones
  included, each with the status of its registration, and the places, operators and
  circuits they are tied to.
- **A bundle with no audience** holds everything hirdir shares. Its devices are what
  hirdir counts as managed nodes, and whatever is registered with a tool. An Admin who
  changes what hirdir counts changes what the others get (P-352).
- **Missing is never zero, never down and never deleted.** A field left out says
  nothing. A record left out is not reported. Only a tombstone, or a record marked
  `retired`, ends a record. hirdir sends a tombstone for good, with why: `retired`,
  `replaced`, `merged`, `deleted` or `not_shared`. The catalog is the one exception: see
  [One catalog for the three](#one-catalog-for-the-three).
- **One address is primary.** Where a device has a primary address of each family, the
  IPv4 one is marked. vakr's `address` and sunstone's `mgmt_ip` are filled from it.
- **What hirdir cannot share is named.** A site with no code is left out, and what is at
  it is sent with no site. `GET /exports/netops/left-out` lists such sites, and what is
  registered with a tool and is no device.
- **What is never in it:** credentials, contacts, people, contracts and costs.

## External systems in hirdir: general, linked, registered

hirdir knows every system the team uses, at one of three levels (P-341). Each level has
all that the level before it has.

| Level | What it does | Examples |
|---|---|---|
| **general** | Named and kept with its kind, home address and notes. It shows on no other page | a ticketing system, a wiki |
| **linked** | Shows as a link on the records it relates to: the kinds named in `shows_on`, and only a vendor's records where the system belongs to a vendor | sunstone on items, sites and circuits; a building system on locations; a carrier's portal on that carrier's circuits; a maker's support portal on its items |
| **registered** | Items and device groups are registered with it. Each one's page has a box that asks the system to take it | vakr |

**The link.** A link is built from the system's `link_template`, which may hold:
- `{hid}`, `{name}` and `{external_id}`, for any record;
- `{hostname}` and `{fqdn}`, for an item or a group;
- `{serial_number}`, `{asset_tag}` and `{pid}`, for an item;
- `{code}`, for a place;
- `{enterprise_circuit_id}` and `{carrier_circuit_id}`, for a circuit.

A record with no value for a placeholder in the template shows no link, rather than a
broken one.

The site of the address, the part after `https://`, is written out, or is the device's own
name: `https://{fqdn}/` links each device to its own web page. No other placeholder can
stand there.

| System | Its template |
|---|---|
| vakr, which keeps hirdir's keys | `https://vakr.example.net/devices?hid={hid}` |
| A building system | `https://building.example/detail/{external_id}`, where the ID is the one a person enters on the building |
| A carrier's portal | `https://carrier.example/portal/`, or `https://carrier.example/portal/circuits/{carrier_circuit_id}` where the portal takes the carrier's ID |

**The box.** Selecting the box makes a registration `pending`. The system takes it at its
next exchange, and confirms it, and the registration becomes `registered`. vakr takes it
from the bundle written for it. Another system may take it from hirdir's API, an export,
or a file of its own. Clearing the box makes it `removed`, which for vakr disables the
device. With no registered system, a page shows no box.

## Access between the projects

- **hirdir** gives each project a service account of its own, which holds tokens and
  never Admin. A reader has View-only. vakr's report needs Inventory, to apply its
  imports.
- **vakr** gives sunstone its integration reader, the read-only role its design calls
  for (API-003). Until that role exists, no other project reads vakr: a kiosk token
  (`vkk_`) has the operator role, and is not for machines. Nothing writes to vakr except
  its inventory file.
- **sunstone** has no sign-in. It keeps its tokens for hirdir and vakr in its settings
  file, reads with them from its own server and never from the browser, and stays
  behind nginx's password.

## Cabling, if hirdir takes it later

For now, hirdir holds no cables. sunstone's own file and discovery hold them. If hirdir
takes cabling after 1.0.0 (O-04), it could look like this.

- **Ports, from the catalog.** A catalog entry gets a template of its ports, a pattern
  for each row of them, for example 48 × `GigabitEthernet{member}/0/{1-48}` and 8 ×
  `TenGigabitEthernet{member}/1/{1-8}`. A module's catalog entry adds its own ports, in
  the slot where the module is installed.
- **Ports are worked out, not stored.** An item's ports are worked out from its model
  and its minor items when it is read, and stored nowhere, as every inherited value is.
  A port gets a row of its own only where the team has recorded something on it: a
  cable, an address, a circuit or a note. 50,000 items do not become two million rows.
- **Cables.** A cable has an A end and a B end. Each end is a port of an item (the
  item's HID and the port's name, in the form of P-331), a front or rear port of a patch
  panel, or a side of a circuit. A cable also has a label (its tag), a kind (`patch`,
  `trunk`, `dac`, `aoc`, `cross_connect`), its media, colour and length, and the dates
  it was installed and removed. It is retired, never deleted, and every change to it is
  audited.
- **Patch panels.** A patch panel is an item whose model's template pairs each front
  port with a rear port. The path from a port, through the panels, to the far port is
  worked out when it is read.
- **Stacks and replacements.** A port belongs to the member that has it. A replacement
  hands that member's cables to the item that takes its place, as it hands over circuit
  connections now.
- **Circuits.** Where a circuit's `interface` names one of a device's ports, it becomes
  a reference to that port, in the migration that brings ports.
- **What is seen.** LLDP and CDP neighbours, from vakr (an object set on LLDP-MIB) or
  from sunstone's discovery, are compared with the cables on record. A difference is a
  finding for review and never a change, as with a registration that is `not_reported`.
- **sunstone.** sunstone's fixes to cables become files for hirdir. sunstone draws
  hirdir's cables, and keeps its own layers, expectations and layouts.

The work is about the size of 0.8.0, circuits. The catalog's port templates would come
first, since vakr and sunstone could use them on their own, for example to know how many
ports a model has.

## Example data for testing the three together

A test of what moves between the projects needs one fictional network, written in each
project's own files:
- a hirdir export;
- a vakr inventory file and its SNMP simulator's walks;
- a sunstone topology.

It follows hirdir's rule for example data: no name of a real place or organization, host
names under `.example`, and addresses from `192.0.2.0/24`, `198.51.100.0/24`,
`203.0.113.0/24` and `2001:db8::/32`. sunstone's own samples use real city names and
coordinates and addresses in `10.0.0.0/8`. They stay sunstone's, and are not this
fixture.

## Tracking

| What | hirdir | vakr | sunstone |
|---|---|---|---|
| The common keys: `hid` and `<name>_hid` | P-329; HIDs exist already | ADR-037 (1), built in 0.9.0 | SI-01, built in milestone 37 |
| The shared format: hirdir's bundle, and the bundle for one tool | P-346, P-352, built in 0.9.20 | ADR-037 (4), built in 0.9.0 | SI-09, built in milestone 37: it reads a bundle of everything hirdir shares, from a file |
| A shared site has a code; a person confirms each first match | P-346, built in 0.9.20; codes are unique already | ADR-037 (2) and (4), built in 0.8.0 and 0.9.0 | SI-01, built in milestone 37 |
| Shared fields under hirdir's names, operators on devices | P-329, built in 0.9.20 | ADR-037 (2), built in 0.8.0 and 0.9.0 | SI-02, built in 0.15.0; SI-07, proposed |
| The circuit block, and which way is down | P-330, P-340, P-347, built in 0.9.20; rates with no side, P-388, built in 0.9.27 | ADR-037 (3), built in 0.8.0; rates with no side since 0.10.0 | SI-03, built in 0.15.0; rates with no side in milestone 37 |
| One rule for an interface's name | P-331, built in 0.9.20 | ADR-037 (6), built in 0.9.0 | SI-05, built in 0.15.0 |
| Registrations follow the node through a replacement | P-332, built in 0.9.20 | none | none |
| What a tool reports: files of device groups, the mode `update` | P-333, P-334, built in 0.9.20 | ADR-037 (4), built in 0.9.0 | none |
| External systems that are general, linked or registered, and the box | P-341, built in 0.9.20 | ADR-037 (2) and (4), built in 0.9.0 | none |
| The hardware a tool sees | P-336, built in 0.9.20 | ADR-038 (1), built in 0.13.0 | none |
| How a model is recognized; one catalog | P-337, built in 0.9.20; the catalog in the bundle, P-391, built in 0.9.28 | ADR-038 (2), built in phase 1b | SI-04, proposed |
| A site's time zone | P-339, built in 0.9.20 | ADR-037 (2), built in 0.8.0 | SI-02, built in 0.14.0 |
| Stacks and clusters | held already, and in the bundle since 0.9.20. The members of a controller domain and of a custom group are not in the format yet | ADR-038 (3): a stack as one device, built in 0.13.0; clusters later | SI-06, proposed. Until then a stack is one device |
| Object sets by model and form | none | ADR-038 (4): the two sets that vakr ships, built in 0.13.0; an operator's own sets later | none |
| Access for each project's own account | held already | ADR-037 (5), API-003, proposed | SI-08, proposed |
| Topology generated from hirdir; coordinates optional | none | none | SI-09, built in milestone 37; coordinates optional since 0.15.0 |
| Fixes back to hirdir as a file | none | none | SI-10, proposed |
| Sync from the audit trail | P-223, after 1.0.0 | none | none |
| Cabling | O-04, after 1.0.0 | none | none |

vakr's ADR-038 phase 1b and sunstone's milestone 37 are built, and not released yet.
