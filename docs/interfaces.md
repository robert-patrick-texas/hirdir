# Interfaces

The API, the filter grammar, file import and export, the CLI and the web UI. All four
front doors reach the same rules on the server.

## API

Everything is under `/api/v1`. The OpenAPI document at `/api/v1/openapi.json` is the
contract: it is written and reviewed before the code behind a route, and the web UI's
and CLI's types are generated from it.

### Conventions

| Subject · Rule |
|---|
| **Names** `snake_case` fields, plural kebab-case paths: `/catalog-entries`, `/device-groups` |
| **Record routes** `GET /items`, `POST /items`, `GET /items/{hid}`, `PATCH /items/{hid}`, `POST /items/{hid}/retire` |
| **Lists** `GET` with `filter`, `sort`, `limit`, `offset`, `fields`. Returns `{items, total, limit, offset}`. `limit` is at most 1000 and `offset` at most 10,000,000 |
| **Fewer fields** `fields=hid,name,catalog.pid` returns only the fields named, of each record of a list. A name is a field of the record as the route returns it, or one field of a record within it, written with a dot. `hid` and `row_version` are always returned. A name the record does not have is a `422` |
| **A record named on another** An item that another record names, as the `item` of a coverage and of a membership, holds its `hid`, `name`, `serial_number`, `asset_tag`, `catalog_entry_hid` and `pid`. Its `name`, as in a replacement and in what a tool saw of a stack, is what it is known by: the first it has of its name, host name, serial number and asset tag, else its HID, so it is never blank (P-383 (2)). A list filters and sorts by that name too, in `parent.name`, `item.name`, `old.name` and `new.name`. A contract so named, as the `contract` of a coverage, holds its `hid`, `number`, `vendor_hid`, `vendor`, `status` and `record_status`: each value that names a record comes with its HID, so that a list makes it a link (P-232) |
| **Other paged tables** The users, the audit trail, the stored previews and their rows, the duplicates report, the members of a group, the coverage of a contract, the lines of a purchase request, the records of the capacity balance, and the minor items and the history of an item are paged with `limit` and `offset`, and take `sort` as a list does. With no `sort` each is in the order it always had. See [Sorting](#sorting) |
| **Default view** A list leaves out drafts, retired records and items in Archived. `include_drafts=true` and `include_archived=true` show them. A record is always reachable by its HID |
| **Large filters** `POST /items/query` takes the same parameters as a JSON body, and so does `/query` on catalog entries, device groups, addresses, locations, circuits and circuit groups |
| **Updates** `PATCH` with only the fields to change and the `row_version` it was read at. A field left out is left alone. A field sent as `null` is cleared, and one that inherits then inherits again. A field that always has a value, such as a name, a status or a yes or no, has nothing to be cleared to: `null` in it is a `422` on it in every `PATCH`, `true or false` for a yes or no and `required` for any other (P-373 (7)). Each field of a change that the record never shows blank is such a field, and the contract shows it without null (P-383 (1)). A list that `null` empties, as `[]` does, is not: the tags, the links, the aliases, the staff lines that a capacity line applies to, and the like. Nor is a user group's description, which is read as blank text where it has none. Some fields always have a value on one kind of record only, such as `managed_as` of a cluster, `quantity` and `units_each` of a capacity line that adds, `factor` and `share` of one that multiplies, and `expected_online` of an item with a lifecycle state. There `null` is refused too. On a record of another kind the field is blank, and `null` leaves it so. A change that changes nothing leaves the version alone. Each change that takes a `row_version` checks it before any rule of the change (P-386 (1)): a `PATCH`, a retirement, a renewal, or another `POST` or `PUT`. A change sent at a version that is no longer the record's own is a `409` `Stale version`: `this record is at version 5, and the change was made against version 4`. That is so also where a rule would refuse the change, as where another person retired the record meanwhile. The same change at the record's own version meets the rule, with its words. Only these come before the version. A `401` or a `403` says who is signed in, and the role the route needs. A `404` says that the record is not there, and a `413` that a file is too large. A `422` says that a request is not of the contract's shape, such as text where a number goes: `the request has the wrong shape`, and at each field what it takes, in the words a rule uses, such as `required`, `a whole number` or `at most 100 characters`. A `POST` sent again with its `Idempotency-Key` is answered as the first was. A `PATCH` takes no such key: sent again after the first changed the record, it is a `409` `Stale version`. A row of a file and a bulk edit send no version. An apply leaves out as `stale` a row whose record moved on since the preview, also where a rule would refuse it now. The row What "changed since" means of [Import and export](#import-and-export) says so |
| **Order of a list** A list that people put in order is saved whole, by one `POST` to its `/order` (P-400). See [The order of a list](#the-order-of-a-list) |
| **Retiring** `POST /items/{hid}/retire` with the `row_version`. `PATCH` with `record_status` of `active` or `draft` brings a record back. `POST /items/retire` and `POST /device-groups/retire` retire several at once, each as its own route does (P-228): see [Retiring several, and deleting](#retiring-several-and-deleting) |
| **Removing** `DELETE /addresses/{hid}`, `DELETE /contact-assignments/{hid}`, `DELETE /owners/{hid}/members/{member_hid}`, `DELETE /contracts/{hid}/coverage/{coverage_hid}`, `DELETE /agreements/{hid}/contacts/{link_hid}`, `DELETE /contracts/{hid}/contacts/{link_hid}`, `DELETE /registrations/{hid}`, `DELETE /external-ids/{hid}`, `DELETE /capacity-records/{hid}`, `DELETE /vendors/{hid}/contacts/{link_hid}`, `DELETE /circuits/{hid}/contacts/{link_hid}`, `DELETE /circuits/{hid}/carriers/{link_hid}`, `DELETE /circuits/{hid}/costs/{line_hid}`, `DELETE /circuits/{hid}/devices/{link_hid}`, `DELETE /circuit-groups/{hid}/members/{member_hid}` and `DELETE /reference-files/{hid}/attachments/{attachment_hid}` for one that was a mistake, `DELETE /reference-files/{hid}`, which erases a reference with its content (P-160), and `DELETE` on a network or a tag that nothing uses. An Admin deletes an item or a device group that was a mistake and that nothing else depends on with `POST /items/delete` and `POST /device-groups/delete` (P-227), and removes a replacement that was a mistake with `POST /item-replacements/{hid}/remove` (P-238). Nothing else is removed: a coverage that was true for a time is ended with a date, a registration that ends is given the status `removed`, and a purchase line is lowered to what was received |
| **Errors** RFC 9457 problem documents. `401` not signed in, `403` role too low, `404`, which for an item or a device group that was deleted holds `deleted`, when, by whom and why, read from the audit trail (P-236), `409` stale `row_version` or uniqueness, naming the field that collides and, where another record has the value, a serial number, an asset tag, a PID, a name or a label, naming that record as `existing`: its `hid`, its `record_type`, as the audit trail names a kind, and its `label`, what it is known by (P-207), `422` invalid input with a list of fields. `POST /contact-assignments`, `POST /contact-assignments/order` and `POST /role-grants` answer a `422` at the field, not a `404`, where a record that the body names is not there (P-403). A text with a character that cannot be seen is a `422` at its field (P-390): see [Conventions](data-model.md#conventions). A lifecycle move or combination that the rules refuse is a `422`. Two requests that collide at the same moment are answered like any other collision: `409`. A change that waited more than five seconds for another to be stored is a `503` with `Retry-After`: nothing of it was done, and it may be sent again. An import or a bulk edit that is being applied holds other changes up a batch at a time, a fraction of a second, and lets them in between two batches. An error nobody foresaw is a `500` problem document that names its request ID, and the details go to the log |
| **A busy server** A server refuses where there is load to shed, by how long its reads take: nothing while they are good or slow; what is long by nature, the reports, the exports and the previews, while they are very slow; and every other read of the API as well while they are past the ceiling, with twenty-one reads or more in the measure. What it refuses it answers `503` with the title `Busy`, `Retry-After` and the member `busy`, at once and with nothing of the request done. A change that is stored, a sign-in, the health routes and About are never so answered, and no read is refused because a change was slow. It is told from the `503` of a change that waited for another to be stored by `busy`, which only it has (P-265). See [The server's own measures](#the-servers-own-measures) |
| **Health** Every answer of the API carries `X-Hirdir-Health`, the health of the server in a word and what it refuses, as they are when the answer begins, the request's own time counted: `good`, `slow`, `very_slow` or `busy`, then `; refusing=` and `nothing`, `long` or `reads`, as in `busy; refusing=nothing`. An answer that was slow says so itself. The health is the 95th percentile of how long requests take against the thirds of `busy_response_ms`, under 1, 2 and 3 seconds unless set, for a mark that is green, yellow, orange or red. A request that is refused carries what it was refused by. The page's own files carry none. See [The server's own measures](#the-servers-own-measures) |
| **Request ID** Every response carries `X-Request-Id`. The same value is on the audit events it caused |
| **Idempotency** A `POST` that changes an inventory record, a tag, a choice, a country or a state, an import or a bulk edit accepts `Idempotency-Key`, a value of the caller's choosing of at most 200 characters. The answer to a request that succeeded is kept for 24 hours for that caller and key, and the same request sent again is answered with it, marked `Idempotency-Replayed: true`, and carried out no second time. The same key on a different request is a `422`. While the first request is still being worked on, a second is a `409`. An answer of more than a megabyte is not kept. Should the server stop after storing a change and before keeping its answer, the key stays taken: the request sent again is a `409`, never a second change, and what it was to change is read to see that it was. The answer kept for an apply of an import or a bulk edit is its `202`, the job as it was when the apply was begun: the job itself says how far it has got since. A query, which is a list asked for with a `POST`, takes no key, nor does an upload of a reference, which is refused where its content is on the record already (P-160), and a caller who no longer holds the Inventory role is given no kept answer. The routes of accounts refuse the header with a `422`: their answers may hold an access code or a token, which is shown once and kept nowhere; `POST /users/export`, whose file holds neither, is one of them and refuses it as they do |

### Routes

| Area | Routes |
|---|---|
| Access | `POST /auth/sign-in`, `POST /auth/sign-out-everywhere`, `GET /auth/me`, `PATCH /auth/me/contact`, `PATCH /auth/me/operators/{hid}`, `POST /auth/me/access-code`, `GET /auth/new-access-code` |
| Accounts (Admin) | `/users`, `/user-groups`, `/role-grants`, `/users/{hid}/access-code`, `/users/{hid}/service-tokens` |
| Catalog | `/vendors`, `/catalog-entries`, `GET /vendors/{hid}/portfolio`; `GET` and `POST /vendors/{hid}/contacts`, `PATCH` and `DELETE /vendors/{hid}/contacts/{link_hid}`, `POST /vendors/{hid}/contacts/order` |
| Items | `/items`, `GET /items/{hid}/children`, `GET /items/{hid}/hosted`, `GET /items/{hid}/history`, `GET /items/{hid}/resolution`, `POST /items/{hid}/transition`, `POST /items/{hid}/replace`, `POST /items/{hid}/make-stack`; `POST /items/retire` and, for an Admin, `POST /items/delete`, of several at once; for an Admin, `POST /item-replacements/{hid}/remove` |
| Groups | `/device-groups`, `POST /device-groups/{hid}/retire`, `GET /device-groups/{hid}/hosted`, `GET /device-groups/{hid}/resolution`, `GET` and `POST /device-groups/{hid}/members`, `PATCH /device-groups/{hid}/members/{member_hid}`; `POST /device-groups/retire` and, for an Admin, `POST /device-groups/delete`, of several at once; `POST /device-groups/registrations`, the boxes of external systems selected and cleared on several (P-349) |
| Addresses | `/networks`, `/addresses` |
| Geography | `/regions`, `/sites`, `/locations`, each with `POST .../{hid}/retire`; `GET /geography/tree`; `GET /regions/{hid}/effective`, `GET /sites/{hid}/effective`, `GET /locations/{hid}/effective`; `GET /regions/{hid}/opening`, `GET /sites/{hid}/opening`, `GET /locations/{hid}/opening`; `GET /countries` and `GET /states`, and for an Admin `POST`, and `PATCH` and `DELETE /{hid}`, of each; `GET /places/unlisted-addresses` (P-321) |
| People | `/contacts`, `POST /contacts/{hid}/retire`, `GET /contacts/{hid}/uses`, `/operators`, `GET /operators/{hid}/assignments`, `POST /operators/{hid}/retire`, `/contact-assignments`, `POST /contact-assignments/order`, `/owners`, `GET` and `POST /owners/{hid}/members`, `PATCH` and `DELETE /owners/{hid}/members/{member_hid}`, `POST /owners/{hid}/members/order` |
| Contracts | `/agreements`, `POST /agreements/{hid}/renew`, `POST /agreements/{hid}/retire`, `GET /agreements/{hid}/terms`, `/contracts`, `POST /contracts/{hid}/retire`, `POST /contracts/{hid}/renew`, `GET /contracts/{hid}/terms`, `GET` and `POST /contracts/{hid}/coverage`, `PATCH` and `DELETE /contracts/{hid}/coverage/{coverage_hid}`, `GET /contract-coverage`; `GET` and `POST /agreements/{hid}/contacts`, `PATCH` and `DELETE /agreements/{hid}/contacts/{link_hid}`, `POST /agreements/{hid}/contacts/order`, and the same under `/contracts/{hid}` |
| Purchases | `/purchase-requests`, `GET` and `POST /purchase-requests/{hid}/lines`, `GET /purchase-lines`, `GET` and `PATCH /purchase-lines/{hid}`, `POST /purchase-lines/{hid}/receive` |
| External systems | `/external-systems`, `POST /external-systems/{hid}/retire`, `/registrations`, `DELETE /registrations/{hid}`, `/external-ids`, `DELETE /external-ids/{hid}`; `GET /{kind}/{hid}/systems` under `/items`, `/device-groups`, `/regions`, `/sites`, `/locations`, `/circuits`, `/circuit-groups` and `/vendors`: see [The external systems of a record](#the-external-systems-of-a-record) |
| Capacity | `/capacity-lines`, `POST /capacity-lines/{hid}/retire`, `GET /reports/capacity`, `POST /reports/capacity/try`, `GET` and `POST /capacity-records`, `GET`, `PATCH` and `DELETE /capacity-records/{hid}` |
| Circuits | `/circuits`, `POST /circuits/query`, `POST /circuits/{hid}/retire`; `GET` and `POST /circuits/{hid}/carriers`, `PATCH` and `DELETE /circuits/{hid}/carriers/{link_hid}`; `GET` and `POST /circuits/{hid}/costs`, `PATCH` and `DELETE /circuits/{hid}/costs/{line_hid}`; `GET` and `POST /circuits/{hid}/devices`, `PATCH` and `DELETE /circuits/{hid}/devices/{link_hid}`; `GET` and `POST /circuits/{hid}/contacts`, `PATCH` and `DELETE /circuits/{hid}/contacts/{link_hid}`, `POST /circuits/{hid}/contacts/order`; `/circuit-groups`, `POST /circuit-groups/query`, `POST /circuit-groups/{hid}/retire`, `GET` and `POST /circuit-groups/{hid}/members`, `DELETE /circuit-groups/{hid}/members/{member_hid}` |
| References | `GET` and `POST /reference-files`, `POST /reference-files/links`, `GET`, `PATCH` and `DELETE /reference-files/{hid}`, `GET` and `PUT /reference-files/{hid}/content`, `POST /reference-files/{hid}/attachments`, `DELETE /reference-files/{hid}/attachments/{attachment_hid}`; `GET /catalog-entries/{hid}/references`, `GET /regions/{hid}/references`, `GET /sites/{hid}/references`, `GET /locations/{hid}/references`, `GET /circuits/{hid}/references` and `GET /items/{hid}/references` |
| Labels and lists | `/tags`, `/choices`, `POST /choices/order`, `/settings`, `PUT /settings/{key}`, `/lifecycle-rules`, `GET /colours` (P-285) |
| Bulk | `POST /items/bulk-update`, `POST /items/bulk-update/{hid}/apply` |
| Files | `POST /imports/preview`, `POST /imports/{hid}/apply`, `GET /imports`, `GET /imports/{hid}`, `GET /imports/{hid}/rows`, `GET /imports/{hid}/created`, `POST /exports`, `GET /exports/tables`, `POST /exports/all`; `GET /exports/netops`, `GET /exports/netops/left-out`; `POST /users/export` (Admin) |
| Reports | `GET /reports/summary`, `/reports/management`, `/reports/end-of-life`, `/reports/coverage`, `/reports/renewals`, `/reports/replacements`, `/reports/capacity`, `/reports/circuit-costs`, `/reports/duplicates` |
| Kept answers (Admin) | `GET /kept-answers`, `POST /kept-answers/check` |
| Renewals | `GET /renewals/alert`, `POST /renewals/alert/seen` |
| Audit | `GET /audit-events` |
| About | `GET /about`: the version and what it runs on, the product name and whom to ask (P-168, P-169). `GET /about/load`: the server's own measures of its last ten minutes, its health and what it refuses (P-265, P-266) |
| Health | `GET /health/live`, `GET /health/ready` (no sign-in needed) |

### Roles

| Action | View-only | Inventory | Admin |
|---|:-:|:-:|:-:|
| Read any inventory record, run reports, export | yes | yes | yes |
| Download a reference file | yes | yes | yes |
| Upload, link, change, attach, remove, replace and delete references | | yes | yes |
| Create, change, retire, import, bulk-update inventory records, and retire several at once | | yes | yes |
| Delete an item or a device group that was a mistake (P-227), and remove a replacement that was one (P-238) | | | yes |
| Edit choices, tags | | yes | yes |
| Change what an external system `identifies` from what its kind gave it, by the API or by a file (P-349) | | | yes |
| Edit the lists of countries and states, by the API or by a file (P-321); every role reads them | | | yes |
| Edit settings and lifecycle rules, force a lifecycle move, and so the kinds of file a reference may be | | | yes |
| List and check the kept answers of the long reports | | | yes |
| Users, groups, role grants, access codes, the tokens of service accounts and agents | | | yes |
| Read audit events | yes | yes | yes |
| Read the server's own measures, `GET /about/load`, as `GET /about` is read: signed in, with any role | yes | yes | yes |
| Change what is one's own on the profile, and have an access code made, `GET /auth/new-access-code` | yes | yes | yes |

An account that holds no role, none granted to it and none through any of its groups,
is refused at sign-in and has no session (P-299): see
[Signing in with no role](#signing-in-with-no-role). An agent is never Admin, and its
requests are held to the lower of its role and that of the person answerable for it
(P-316): see [Agents, and where a role comes from](#agents-and-where-a-role-comes-from).

### The order of a list

A list that people put in order is saved whole, in one request, for the Inventory role
(P-400). One rule serves every such list:

| Route | The list | What the request names beside `rows` | The number |
|---|---|---|---|
| `POST /choices/order` | the values of one list of choices | `list` | `sort` |
| `POST /contact-assignments/order` | the contacts of one place in one role | one of `region_hid`, `site_hid` and `location_hid`, and `role` | `priority` |
| `POST /vendors/{hid}/contacts/order` | the contacts of a vendor in one role | `role` | `priority` |
| `POST /agreements/{hid}/contacts/order`, `POST /contracts/{hid}/contacts/order` | the contacts of an agreement, or of a contract's own, in one role | `role` | `priority` |
| `POST /circuits/{hid}/contacts/order` | the contacts of a circuit's own on one side, or of the carrier's, in one role | `side`, `a`, `z` or left out for the carrier's, and `role` | `priority` |
| `POST /owners/{hid}/members/order` | the alternates of an owner | nothing | `priority` |

```json
{ "role": "account_manager",
  "rows": [ { "hid": "0193a1f4-6c2e-7b41-9d0a-5e3f8c1a7b22", "row_version": 2 },
            { "hid": "0193a1f4-6c2e-7b41-9d0a-5e3f8c1a7b23", "row_version": 1 } ] }
```

`rows` holds every row of the list in its new order, 1,000 at most, each by its HID with
the `row_version` it was read at. All of them are checked before any is written, and all
of the order is stored or none of it. Each row whose number changes is audited, as its
`PATCH` audits it, and its version goes up by one. A row whose number stays is left alone.
The answer is the list in its new order, each row as its `GET` answers it.

- **A list that has changed** is a `409` `Stale version`: a row at another version, a row
  of the list that the request leaves out, or a row that is not in the list, as one that
  was removed or was given another role. Nothing is written.
- **The numbers.** A list of choices is numbered 10, 20, 30. Contacts are numbered 1, 2, 3.
  Two contacts next to each other that shared a number, and that stand as they stood, go
  on sharing one. So a tie made on purpose stays until one of the two is moved. A request
  that puts another row between them ends it; the pages never do. The order as it stands
  changes nothing, whatever its numbers.
- **Numbers given.** Each row may give its number itself, `sort` or `priority`, as the page
  does to undo a move. Then every row gives one, and none is lower than the one before it:
  anything else is a `422` at `rows`. Rows of one number are listed by name, as always.
- A row named twice is a `422` at `rows`. The primary of an owner is not one of its
  alternates, and contacts that a record has from a level above are not in its list.

A `PATCH` of one row, a file and the command line set one number, as before.

### Settings

`GET /settings`, which every role reads, lists the settings of the inventory and then
the values that are fixed in the code (D-187). A setting has its `key`, `value`, which
is the value in force, `default`, `is_default`, `meaning`, which says what it is for,
`accepts`, which says what values it takes, `options`, the values to choose from where
it is one or more of a list, and `row_version`, `updated_at` and `updated_by`. A fixed
value has `fixed` true, its `key` and `value`, `meaning`, which says what it limits,
`reason`, which says why it is fixed, and `decision`, the decision that fixed it where
one did, such as `D-142`. It is always at its default, at version 0.

`PUT /settings/{key}` is for an Admin. It takes `row_version` and `value`, and is
audited; `null` returns the setting to its default. A value the setting cannot take is
a `422` that says what it takes, a fixed value refuses every change with a `422`, and a
key that is neither is a `404`. What each setting means is on the
[data model](data-model.md#choices-and-settings) page. Where a request leaves a value
out, these decide it:

| Setting | Where it decides |
|---|---|
| `renewal_warning_days` | `within_days` of `GET /reports/coverage`, how far ahead its list of what runs out soon looks; the renewal worklist and the alert after sign-in |
| `renewal_pending_overdue_days` | when a pending renewal is overdue: the renewal worklist, the alert and the coverage report |
| `end_of_life_date`, `end_of_life_within_days` | `date` and `within_days` of `GET /reports/end-of-life` |
| `circuit_cost_side` | the `cost_side` a new circuit is given where the request, or the row of a file, names none. A circuit that exists keeps its own |
| `default_item_weight`, `minimum_item_weight`, `default_site_weight`, `minimum_site_weight`, `default_circuit_weight`, `minimum_circuit_weight` | the support weight in force of a major item, a site and a circuit that gives none, and the least it counts at, wherever the weight is used; `POST /reports/capacity/try` tries others |
| `reference_file_types` | the extensions a file of `POST /reference-files` and `PUT /reference-files/{hid}/content` may have; any other is a `422` that names the setting. A file that is kept keeps its content when the list changes |
| `product_name` | `product_name` of `GET /about`, the name the page that is served shows before signing in, and the first part of the name in the `Content-Disposition` of `POST /exports`, `Example-Inventory-items-20261116T091500-0500.csv`, as P-168 forms it |
| `help_organization`, `help_email`, `help_phone`, `help_url` | `help` of `GET /about`, each `null` where it is blank |
| `help_on_sign_in` | whether the page that is served before signing in carries `help` as well; while it is false the page holds nothing of it |
| `map_link` | `map_url` of a site and of a location: the setting with the place's latitude and longitude in it, or null where it is blank or the place has none (P-229, P-236) |
| `count_kinds` | the kinds of model whose major items are components, managed nodes and carry weight in the summary and the reports. Its default holds `hardware`, `virtual_machine`, `virtual_context` and `container` from 0.9.8 (P-246); an installation that has set it itself keeps what it set, and adds the two new kinds to count them |
| `max_items_per_request` | how many items one `POST /contracts/{hid}/coverage` covers, how many members one `POST /device-groups/{hid}/members` or a new group adds, and how many items and `quantity` together one receipt takes. More is a `422` that names the setting. The API takes 5,000 at most whatever it says, and the command line and the web UI read it and send their pieces by it |
| `busy_response_ms`, `busy_cpu_percent`, `busy_over_seconds` | the health of the server and what it answers `503` Busy for it, and `ceiling` of `GET /about/load`: the thirds of `busy_response_ms` are the bounds of `health`, of `X-Hirdir-Health` and of `totals.bands`. Each holds from the moment it is saved, and no request reads the database to learn it. `busy_response_ms` or `busy_cpu_percent` at 0 refuses nothing, and both at 0 is no ceiling (P-265). See [The server's own measures](#the-servers-own-measures) |
| `reports_ahead_after_seconds` | how long after the newest change of the inventory or its settings the second process works out again the long reports that the change left stale, each for the view its page opens with; until then, and where it is 0, the first to ask for one is answered by the server, which works it out itself. It changes no answer, only which process works it out and when (P-276). See [Kept answers](#kept-answers) |
| `access_code_min_length` | the least length of an access code that is typed: `access_code` of `POST /auth/me/access-code`, of `POST /users` and of `POST /users/{hid}/access-code`, and the code that `hirdir admin` is given. A shorter one is a `422` on `access_code` that says the length. A code the server makes, by `GET /auth/new-access-code` and for an empty box, has as many groups of four as make it at least as long (P-300), and a code that is held already is not looked at (P-295) |
| `phone_formats`, `email_lower_case`, `title_case_names` | how a telephone number, an email address and a person's name are written as they come in: see [Input formats](#input-formats) |

The fixed values are these. What was decided:

| Key | Value | Decision |
|---|---|---|
| `out_of_service_states` | Pending-Removal, Released, Archived: with a retired item, out of service | D-142 |
| `out_of_hands_states` | Released, Archived: the item leaves its groups and its places | D-103 |
| `received_state` | Delivered, the state of an item received on a purchase line | D-145 |
| `condition_health` | failed and dead say failed, degraded and suspect degraded, good good; any other condition says nothing of health | D-112 |
| `review_status_of_what_a_file_makes` | unreviewed | P-14 |
| `refused_file_types` | the extensions of a web page, a script or a program, which no reference may have whatever `reference_file_types` says | P-159 |
| `busy_fewest_requests` | 21, the fewest reads, answered and in flight over the last `busy_over_seconds`, that let their time refuse work. With fewer, nothing is refused for it, whatever the health says. So the percentile is never of one request alone | P-265 |

And the limits that protect the service: `default_page_size` 100 and `max_page_size`
1000, the rows of a page of a list, and `max_offset` 10,000,000; `max_filter_length`
8000, the characters of a filter in the address of a request, `max_filter_depth` 8,
`max_filter_conditions` 100, `max_filter_values` 1000 and `max_filter_value_length`
1000; `max_pattern_length` 200 and `max_pattern_repeat` 100 of a regular expression,
`pattern_match_seconds` 0.05 and `pattern_request_seconds` 1; `max_file_rows` 100,000,
of a file or a bulk edit, `max_export_hids` 10,000, and `import_batch_rows` 50 (D-185);
`max_minor_item_depth` 3, `max_group_nesting` 8, `max_location_depth` 8 and
`max_region_depth` 16; `max_request_lines` 1000 and `max_line_quantity` 100,000;
`sign_in_max_delay_seconds` 300 and `sign_in_window_seconds` 3600;
`max_attachments_per_request` 1000, the records one `POST /reference-files/{hid}/attachments` or one upload puts a reference on; `idempotency_key_hours` 24, `max_idempotency_key_length` 200 and
`max_kept_answer_bytes` 1,048,576; `writer_wait_seconds` 5, how long a change waits
for the one writer before it is answered `503`; and `busy_retry_seconds` 5, how long a
request that a busy server did not take is told to wait, `load_window_seconds` 600, how
long the server keeps its own measures, and `load_step_seconds` 5, the length of a step
of them. Each is listed with the value the code uses, read from where it is used.


### Input formats

What is typed or pasted is put into one form by formats an Admin turns on (P-293,
P-322). Three settings say which: `phone_formats`, the patterns a telephone number is
written in, a list tried in its order and empty from the start, so that no number is
formatted until an Admin chooses a pattern; `email_lower_case`, true from the start; and
`title_case_names`, true from the start, which the web page alone reads. `GET /settings`
offers `###-###-####` and `+1 (###) ###-####` in `options` of `phone_formats`, beside
which an Admin may add a pattern of their own. A pattern that is not one is a `422` on
`value` that says what a pattern is and what is wrong with the one given; each is kept
without the spaces at either end, and a pattern given twice is kept once. What a pattern
is, and which pattern a number fits, is said under `phone_formats` on the
[data model](data-model.md#choices-and-settings) page.

The server applies `phone_formats` to `phone` and `phone2` of a contact and
`email_lower_case` to its `email`, wherever they come in: `POST /contacts`,
`PATCH /contacts/{hid}`, `PATCH /auth/me/contact`, `contact` of `POST /users`, a file
of contacts, and `hirdir admin create-user`. Both apply to
`help_phone` and `help_email` when an Admin sets them by `PUT /settings/{key}`. What
is answered is what was saved. A number written already in the form of one of the
patterns, its characters exactly as that pattern writes them with a digit at each `#`,
is kept as it is; any other is written in the first pattern that fits its digits. So a
number formatted once is formatted the same again, by the page and then the server, and
by an export loaded back: with `#-###-###-####` and `1 (###) ###-####`, `5550100123` is
`1 (555) 010-0123`, and that is kept, though the first pattern fits its eleven digits
(the review of 0.9.18). A number with a letter in it, such as an extension, or
anything else but digits, spaces and `+ - ( ) . /`, and one that no pattern fits, is
kept as typed: a format never refuses a value, and the rules of each field, such as an
email address of the form `name@host`, are held as before, after the format. Nothing
held is written again by the upgrade, nor when a setting changes: an export loaded back
is the way to tidy what is held, its preview showing each value a format would write
in another form, in `as_in_file` of the change (see [Rules](#rules)).

Formats, field by field. Every place where a person types or pastes a telephone number,
an email address or a person's name was looked at (P-293):

| Field | Where it comes in | Format |
|---|---|---|
| `phone`, `phone2` of a contact | Contacts, the Profile, New user and an operator's new person on the page; `POST /contacts`, `PATCH /contacts/{hid}`, `PATCH /auth/me/contact` and `contact` of `POST /users`; a file of contacts; `--phone` and `--phone2` of `hirdir admin create-user` | `phone_formats`, by the server, and by the page as the person leaves the box or pastes into it |
| `email` of a contact | the same | `email_lower_case`, by the server and by the page in the same way |
| `name` of a contact, a person's name | Contacts, the Profile, New user and an operator's new person on the page | `title_case_names`, by the page alone. The API, a file and `--name` of `hirdir admin create-user` keep it as given |
| `help_phone` | Settings; `PUT /settings/help_phone` | `phone_formats`, by the server when an Admin sets it, and by the page |
| `help_email` | Settings; `PUT /settings/help_email` | `email_lower_case`, by the server when an Admin sets it, and by the page. Its own rule stands beside it, a domain with a dot, since About makes a link of it |
| `organization` of a contact, `help_organization`, a username, an operator's label, the name of a user group, an owner, a vendor, a model, a place, a group, a circuit or a circuit group, a host name, notes and every other text | wherever it is typed | none: a name of a team, a label or a thing is written as its owner writes it, `NOC` and `IT` among them, and a number or an address in notes is left as it is |
| a box that finds, a filter, a search | wherever one is | none: what is looked for is matched, not saved |

### People

Every person is a contact, and a user and an operator are each a part that a contact
plays (P-172). `GET /contacts` answers, with each contact, `is_user`, true where it is
a user's, and filters and sorts by it, and `user`, the `hid` and `username` of that
user, or nothing. Every role reads both.

`POST /users` takes `username`, `kind`, `access_code` and `role` as before, `kind`
having taken the place of `is_service_account` in 0.9.17, with `answerable_hid` for an
agent (see [Agents, and where a role comes from](#agents-and-where-a-role-comes-from)).
A person is made with a role, `role` or a group in `group_hids` that grants
one, since an account with none does not sign in (P-299): one that would hold none is
a `422` on `role` and nothing is made. A service account and an agent may be made with
none. And it takes the person: `contact_hid`, a contact that is no other user's and is
not retired, or `contact`, with `name`, `email`, `organization`, `phone` and `phone2`, a
new contact made in the same change, or neither. A service account and an agent take
neither.
`PATCH /users/{hid}` takes `username`, another name that the same rule holds
(P-173); `contact_hid`, another contact or `null` for none; and `disabled`. `null` in
`username`, `disabled` or `kind` is a `422`, as in every `PATCH`. A user
answers `contact`, its contact's `hid`, `name`, `email`, `phone`, `phone2` and
`record_status`, and `display_name` and `email`, the contact's name and email, which
a change of the user does not take: they are changed on the contact, by
`PATCH /contacts/{hid}`. `q` on `GET /users` finds part of a username or of the
name of its contact.

An operator answers `contact` with that contact's `email`, `phone` and `phone2`;
`scope`, `internal` where the contact is a user's, `external` where it is not, and
`null` where nobody is behind the label, no contact or one that is retired; and
`user`, the user that contact is, where it is one. `GET /operators` filters and sorts
by `scope`.

`GET /contacts/{hid}/uses`, which every role reads, lists every record that names a
contact, by kind (P-205): `places`, the regions, sites and locations it is assigned to;
`owners`, those it is one of the people of; `operators`, those it stands behind; and
`agreements`, `contracts`, `vendors` and `circuits`, those that name it. Each kind has
`total` and `records`, at most 100 of them, in the order of what each is known by, a
place by its own name and not by its path. A
record has its `hid`; `record_type`, as the audit trail names a kind; `label`, a place by
its path, a contract by its number in force and its vendor, `EX-1001 (Example
Carrier)`, a circuit by its enterprise circuit ID or its name, and any other by its name
or label; `record_status`, a retired record being listed as the count counts it;
`role`, the role the contact has there, a value of `contact_role` for a place and for a
side of a circuit, `primary` or `alternate` for an owner, `account_manager` or
`support_contact` for an agreement, a contract, a vendor and the carrier of a circuit,
and null for an operator; `priority`; `side`, of a circuit, `a` or `z`, and null for its
carrier; and `colour`, of an operator. A record that names the contact in two roles is
listed twice. `total` of the answer is `uses` of the contact, and the totals of the kinds
add up to it: both are counted from one list of what names a contact.

Since 0.9.13 each of the three lists says which of the other two a person is, and
finds those that are not (P-280). A user answers `operators`, the operators whose
contact is the user's, in the order of their labels, each with `hid`, `label`, `colour`
and `record_status`, a retired one among them, marked so; a user with no contact has
none. A contact answers `operators`, the same of the contact, and `is_operator`, beside
`is_user` and `user`. One contact may stand behind several operators. `GET /users`
takes `contact` and `operator`, each `any`, which is the same as leaving it out, `some`
or `none`: `contact=some` gives the users that are a contact and `contact=none` those
that are none; `operator=some` those whose contact stands behind an operator that is
not retired, and `operator=none` those behind none, a user with no contact among them.
A contact that is retired is as no contact for these: its user is in `contact=none`,
and, since nobody is behind the operators of a retired contact, as `GET /operators`
says with `scope` null, in `operator=none`, and in neither `some`; the user still
answers its `contact`, with `record_status` `retired`, and its `operators`, so that a
page shows what is left over. The three lists follow the one rule of who is behind a
label, in `hirdir.domain.operators`. A service account is no person and is in neither
`none`, so that `any` is `some`, `none` and the service accounts, and nor is an agent
(P-316). What a page of users
shows of each, its contact, its role in force, its groups and its operators, is read
once for the whole page and never for a row, and so are the size and the roles of each
group of `GET /user-groups`: a page costs the same statements whatever its size. The
users are sorted by `notes` and by `operators`, the first of their labels, as by their
other columns. `GET /contacts` filters and sorts by `is_operator`, true where the
contact is not retired and stands behind an operator that is not retired, as it does by
`is_user`; `GET /operators` finds those with nobody behind them by `scope`, as before.

A user has `notes` (P-281): free text, at most as long as the notes of a contact,
10,000 characters, `null` unless given, and blank is none. `POST /users` and
`PATCH /users/{hid}` take it, `null` or blank clearing it, and a change of it is
audited as any change of a user is, with its old and new text. The notes on an account
are for an Admin: they are answered by `GET /users`, `GET /users/{hid}` and the routes
that make and change a user, and never to the person themselves: `GET /auth/me` and
the user in the answer of `POST /auth/sign-in` give `notes` as `null`, to anybody, an
Admin too, in the one shape of a user, and `hirdir whoami` prints none.

`POST /users` makes, in the one change, what a new person needs (P-282, P-283). It takes
`group_hids`, the user groups the new user is put into, each membership audited as
`PUT /user-groups/{hid}/members/{user_hid}` audits it; a group that is not there
refuses the whole with a `422` on `group_hids`. And it takes `operator`, an object with
`label`, `colour` and `description`, each optional: an operator is made whose contact
is the user's, with the username as its label where none is given, or a blank one, and
the next unused colour where none is given (`next_for_operators`, below); a colour
given as blank or `null` is none, as on `POST /operators`. `operator` needs a contact
in the same request, `contact` or `contact_hid`, and is refused with a `422` on
`operator` without one, as it is for a service account. The label is held to the rules
of any label, at most 40 characters with no semicolon: a username that is no acceptable
label is refused with a `422` on `operator.label`, and never shortened; a label that
another operator has is refused with a `409` on `operator.label` that names that
operator as `existing`. A colour that is not `#rrggbb` is a `422` on `operator.colour`.
The answer has `operator`, the operator made, as `GET /operators/{hid}` answers it, or
`null`. The user, the contact, the operator, the grant of the role and the memberships
are one transaction, each audited as if it were made by itself, with the events of
`POST /contacts`, `POST /operators`, `POST /role-grants` and
`PUT /user-groups/{hid}/members/{user_hid}`: where any part is refused, nothing is made
and no event is kept. Each refusal names the field it is for, as `contact.name`,
`operator.label`, `group_hids` or `role`, so that a form shows it there.

`GET /colours`, which every role reads, gives the colours a form offers (P-285):
`grid`, eight rows of eight, a row to each shade from the lightest to the darkest and
in each row the eight hues in the order of the rainbow, red, orange, yellow, green,
teal, blue, violet and pink; `slider`, 32 of them, the four middle shades of each hue,
hue after hue; and `next_for_operators`, the first colour of a fixed order through
those 32 that no operator that is not retired has, or the least used where all are
taken. The order begins with the darker shades, eight hues far apart. The colours are
fixed in `hirdir.domain.colours`. They are what is offered and not what is allowed: a
colour is stored as `#rrggbb` whatever it is.

Since 0.9.17 a contact answers `same_name` (P-315): how many other contacts have its
name, compared without regard to case or to the spaces round it, as a file matches a
contact by its name, and counted as a file finds them, the retired and the drafts
among them. It is read when the contact is read, by
`GET /contacts`, `GET /contacts/{hid}` and the routes that make and change a contact,
for a whole page of contacts in one statement and never for a row; and so is the
`contact` of `GET /auth/me` and of the routes of a person's own. A name that another
contact has is no fault: `POST /contacts`, `PATCH /contacts/{hid}` and
`PATCH /auth/me/contact` save it as before, nothing is refused and nothing is written
for it, and the field is not filtered or sorted by. It lets a page and the CLI say,
after a save and on the contact's page, that another contact is named so and that a
file then tells them apart by the email or the HID. A file is not changed: a row that
names a contact by a name two have is rejected and asks for the email or the HID, as
before.

### Signing in with no role

An account that holds no role does not sign in (P-299). `POST /auth/sign-in` of a
person who is active, not disabled and not retired, whose access code is right and who
holds no role, is a `403`, titled `No role`, where a wrong code is a `401`:

```json
{
  "type": "about:blank",
  "title": "No role",
  "status": 403,
  "detail": "this account holds no role, and so cannot sign in: an Admin gives it one",
  "errors": [],
  "help": {"organization": "Example Network Tools", "email": "tools@example.net", "phone": null, "url": null}
}
```

`help` is whom to ask, the four settings of P-169, each null where it is not set, and
is given whatever `help_on_sign_in` says, since the person gave the right code. It is
on this answer alone. The throttle counts it as a success, so that a person told this
is not delayed for trying again once given a role, and it is written to the audit
trail as `sign_in_no_role`, of the user, by the user, with the username typed, as
`sign_in_failed` is, kept though the request is refused. Every other refusal is as it
was, in its words and after the same work: a wrong code, an unknown username, a
disabled or retired account and a service account are each the `401` of a wrong code,
whatever role they hold.

A session of an account that holds no role is refused as an ended one, a `401`: a
role lost while signed in, of the account's own or through a group, takes effect at
the next request. And a change that takes the last role from an account ends every
session of that account, so that a role given again later brings no old session
back: `DELETE /role-grants/{hid}` of a grant of the account or of a group it is in,
`DELETE /user-groups/{hid}/members/{user_hid}`, and `DELETE /user-groups/{hid}`. Each
is audited by its own event, as before, with nothing added to it. Each takes the one
writer's place before it reads the roles, so that of two at the same moment, a grant of
the account's own and one of its group revoked together, the second sees the first and
ends the sessions. The other way round, a change that gives an account its first role,
`POST /role-grants` to the account or to a group it is in, and
`PUT /user-groups/{hid}/members/{user_hid}` of a group that grants one, ends every
session the account had, in the writer's place in the same way: no session is given
to an account with no role, but one that 0.9.14 gave, as to an account it brought
back, is refused and would otherwise answer again once a role is given. Bring back
ends the sessions of the account as before. A token of a service
account that holds no role is refused, a `401` that says the account holds no role;
an Admin may make a token for it all the same, which works once the account is given
a role.

### A person's own profile

A person who signs in changes what is their own (P-289, P-294, P-295). `GET /auth/me`
answers the user as before and, with it, `contact`, the contact the person is, with its
`hid`, `name`, `email`, `phone`, `phone2`, `organization`, `record_status`,
`row_version` and, since 0.9.17, `same_name`, as a contact answers it (P-315), or null
where the account has none; and `operators`, every operator
that is not retired whose contact is theirs, in the order of their labels, each with
`hid`, `label`, `colour`, `record_status` and `row_version`. A person whose contact is
retired has none: nobody is behind the labels of a retired contact (P-280). It does
not answer the `record_status` of the user, which the routes of users answer (P-296):
whoever reads `/auth/me` is signed in, and a retired account signs in nowhere, so it
would say `active` always. The answer of signing in carries the same as its `user`.
The three routes below are for a session of any role, View-only too, as `GET /auth/me`
and `POST /auth/sign-out-everywhere` are. An account that holds no role has no session
(P-299), so none of them is for it: in 0.9.14 they were, and are no longer. They change
the records of whoever is signed in and no other. They carry no HID of a user. The HID of
a contact that `PATCH /auth/me/contact` carries says which contact the page read, and a
contact that is not the person's own is refused. A service token is refused by each with a
`403`.

`PATCH /auth/me/contact` takes `row_version` and any of `name`, `email`, `phone`,
`phone2` and `organization`; a field it does not know is a `422`, so that the notes,
the tags and the state of the contact are not changed here. It is held to the rules of
`PATCH /contacts/{hid}`, an email that another contact has being a `409` that names
that contact, and is audited as an `update` of the contact, by the person. A field
given as null or blank is cleared, and a name is never blank; a field left out stays.
An account whose contact is retired answers a `409`: an Admin gives an account its
contact. The answer is that of `GET /auth/me`.

0.9.27: `PATCH /auth/me/contact` takes `contact_hid` too: the HID of the contact that the
page or the command read (P-386). The Profile page and `hirdir profile set` send it. It is
required: a change with no `contact_hid` is a `422` at that field. Where `contact_hid` is
not the account's contact now, the answer is a `409` `Stale version`, and nothing is
written. The page offers Reload, as for any record that changed. The detail is
`Not saved: that contact is not yours now. Check your profile, then try again.` An
account with no contact gets the same answer; it got a `409` that it had no contact
before. This check comes before every other check of the change. Before 0.9.27, a change
made after an Admin gave the account another contact landed on that contact where the
two versions were the same. A change made after the Admin took the contact away got a
`409` with no way to read the profile again.

`PATCH /auth/me/operators/{hid}` takes `row_version` and either of `label` and
`colour`, of an operator that is not retired and whose contact is the person's; an
operator that is not there is a `404`, and a field it does not know a `422`. A version
that is no longer the operator's is a `409` `Stale version` first, as where somebody else
retired it or gave it to another contact meanwhile (P-386 (1)). 0.9.27: any other
operator is a `409` `Stale version` too, at its own version, because the label is not the
person's now (P-386). So it is where an Admin gave the account another contact, or took
its contact away. The detail is
`Not saved: that label is not yours now. Check your profile, then try again.` The page
offers Reload, which shows the labels the person is behind now. Before, it was a `404`,
`there is no operator … that you are behind`. It is held to the rules of
`PATCH /operators/{hid}`, a label that another operator has being a `409` that names
it, and is audited as an `update` of the operator. The answer is that of
`GET /auth/me`.

`POST /auth/me/access-code` takes `current_access_code` and `access_code`. A current
code that is wrong is a `422` on `current_access_code`; it is counted against the
person as a failed sign-in is, a `429` with `Retry-After` following where there have
been too many, and is written to the audit trail as `access_code_refused`. The count
is the one of signing in, by the username and by the address the request came from: a
person delayed here is delayed at sign-in too, and the other way round, and the right
code clears it. While the person is delayed the codes are not looked at, and the
attempt is written as `access_code_delayed`. Both events are kept though the request
is refused. A new code that is the current one is a `422` on `access_code`, "this is
the access code you have now" (P-300); it is looked at once the current code is
accepted, and before the length. A new code shorter than the setting
`access_code_min_length`, or blank, or beginning or ending with a space, is a `422` on
`access_code`; the current code is looked at first, so a request with both wrong is
counted. A new code that is refused changes nothing, ends no session and is no audit
event. Accepted, the code is
changed, every other session of the person ends, and the answer is that of
`POST /auth/sign-in`: a new `token` and `expires_at` for the session in hand, and the
`user`. The token sent with the request is ended with the others. It is audited as
`set_access_code`, by the person.

`access_code_min_length`, a whole number from 1 to 64 and 12 from the start, is the
least length of an access code that is typed: here, and by an Admin on `POST /users`
and `POST /users/{hid}/access-code` and in `hirdir admin`. A code that is held already
is not looked at. A code that an Admin sets for somebody else may be the one they had:
that a new code is not the current one holds where a person changes their own, an
Admin too, who gives the current code on the profile as everybody does (P-300).

A code the server makes is of groups of four letters and digits that are hard to
mistake for one another, parted by hyphens: three groups, or as many more as make it
at least as long as `access_code_min_length`, 14 characters against the default 12,
24 against 20 and 64 against 64 (P-300). It is made so wherever the server makes one:
by `GET /auth/new-access-code`, for an Admin's empty box on `POST /users` and
`POST /users/{hid}/access-code`, at `POST /users/{hid}/bring-back`, and by
`hirdir admin`.

`GET /auth/new-access-code`, for a session or a token that holds a role, answers
`{"access_code": "…"}`, a code made as above. It stores nothing and writes nothing,
so it is no write and has no audit event, and it is answered with
`Cache-Control: no-store`, as every answer of the API is. A page's Generate puts it
in the box, from where it is sent as a typed code is and held to the same checks: on
the profile, with the code in hand, to `POST /auth/me/access-code`, and on an Admin's
forms to `POST /users` and `POST /users/{hid}/access-code`.

### Retired accounts, and a person retired together

A user has `record_status`, `active` or `retired`, beside `disabled` (P-292, P-296).
`GET /users` takes `retired`: `no`, which is the same as leaving it out and leaves the
retired accounts out, `yes`, which lists them with the rest, and `only`. A retired
account is in no gap: `contact=none` and `operator=none` leave it out, whatever
`retired` asks for; `some` is by the contact as before.
`POST /users/export` takes `retired` likewise, in its address, and the users' file has
a `record_status` column after `state`. The list is sorted by `record_status` as by
its other columns.

A retired account is no user for the rest of the inventory, and is shown still where
the chain of a person is shown. `is_user` of a contact is false where its account is
retired, and `GET /contacts` filters and sorts by that; `scope` of an operator is
`external` where the account of its contact is retired, as for a contact that is no
user's. `user`, on a contact and on an operator, still answers the retired account,
with `record_status` beside its `hid` and `username`, so that a page shows it, marked;
and so does `user` of the three `linked` routes below. The contact of a retired
account is still that account's: it is given to no other user until it is taken off
the retired one, by `PATCH /users/{hid}`.

`POST /users/{hid}/retire` is for an Admin and takes `row_version` and `linked`,
below. It ends every session of the account, erases its access code, takes it out of
each of its groups, revokes each role granted to the account itself, and revokes the
tokens of a service account; each is audited as it is when done by itself, and the
account as `retire`: a `remove_member` of each group, a `revoke_role` of the user for
each role, a `revoke` of each token that was not revoked already, and then `retire` of
the user, all under the ID of the one request. The contact of the account, where it
has one, is told: an `update` of the contact with `user_record_status`, `active` to
`retired`, as it is told with `user_hid` when it is given to a user (P-172), since it
is no user's from then on and a kept answer that shows it is no longer good; and it is
told again, `retired` to `active`, when the account is brought back. `disabled` stays
what it was. It is refused with a `409` where it would leave no Admin who can sign in,
and for an account that is retired already; a retired account is no Admin to keep. A
page that read the account before another person retired it is told that it has
changed, a `409` `Stale version`, as for any change (P-386 (1)). The answer is the user.

A retired account is refused at sign-in as an unknown one is, with the same answer
and after the same work, what is typed being checked against no code, and its sessions
and tokens are refused. `PATCH /users/{hid}` changes only its `username`, its `notes`
and its `contact_hid` to `null`; `disabled`, another contact, a new access code, a
service token, a membership and a grant of a role are each a `409` that says the
account is retired. A value that is the one the account has already is no change, and
is not refused. A username that a retired account has is refused to another, on
`POST /users` and `PATCH /users/{hid}`, with a `409` on `username` that says so and
names the retired account as `existing`; and so is its contact, on `contact_hid`.

`POST /users/{hid}/bring-back` is for an Admin and takes `row_version`, `linked` and
`role`, `viewer`, `inventory` or `admin` (P-299). The account is `active` again and
not disabled, with a new access code, which the answer carries once as `POST /users`
does, `access_code` beside `user`; a service account has none. It has no group, and
the role given, granted in the same change and audited as `POST /role-grants` audits
it, `grant_role` after `bring_back`; its old sessions and its old code stay ended. A
person is given a role, since an account with none does not sign in: `role` left out
or null is a `422` on `role` and nothing changes, and so is a role there is not. A
service account may be brought back with no role, and its tokens are refused until it
is given one. It is audited as `bring_back`, with `disabled` among the changes where
it was disabled. An account that is not retired is a `409`. A `row_version` that is
no longer the account's is a `409` `Stale version` before anything else is judged, also
for an account that another person brought back meanwhile (P-386 (1)).

`GET /users/{hid}/linked`, `GET /contacts/{hid}/linked` and
`GET /operators/{hid}/linked`, which every role reads, answer the person a record
belongs to (P-291, P-297): `user`, with `hid`, `username`, `record_status`, `disabled`
and `role`, or null; `contact`, with `hid`, `name`, `email`, `record_status` and
`uses`, or null; and `operators`, every operator of that contact, in the order of
their labels, each with `hid`, `label`, `colour`, `record_status` and `uses`. The
record asked for is among them, and the retired are listed, marked so. A user with no
contact answers itself alone, and so does an operator with none.

`POST /users/{hid}/retire`, `POST /contacts/{hid}/retire` and
`POST /operators/{hid}/retire` take `linked` beside `row_version`:

```json
{
  "row_version": 4,
  "linked": {
    "user": "retire",
    "operators": [
      {"hid": "…", "action": "hand_over", "contact_hid": "…"},
      {"hid": "…", "action": "retire"}
    ]
  }
}
```

`user` and `contact` are each `retire` or `keep`. An operator's `action` is `retire`,
which releases what the label is on; `keep`; `open`, which leaves the label with no
contact; or `hand_over`, with `contact_hid`, a contact that is not retired and is not
this one, who is behind the label from then on. The record the route is on is not
said: it is retired. A request is judged whole before anything of it is written, in
the order of this list.

- `row_version` is of the record the route is on. A stale one is a `409`
  `Stale version` before anything else is judged, also for a record that another
  person retired meanwhile (P-386 (1)).
- What is said of a record that is not linked, or is retired already, or is the one
  the route is on, is a `422` on `linked.user`, `linked.contact` or `linked.operators`;
  and so is an operator said twice, `hand_over` with no `contact_hid` or to a contact
  that is not there, is retired or is the person's own, and `contact_hid` with any
  other action.
- A request that retires a user is an Admin's, a `403` for anybody else. One that
  retires a contact or an operator and keeps the user, or has none, is the Inventory
  role's. So somebody of the Inventory role does not retire a contact that is a
  user's: the user is kept, and the contact stays.
- Every linked record that is not retired is said. Where one is not, nothing changes
  and the answer is a `409` whose `errors` name each, as `linked.user`,
  `linked.contact` and `linked.operators`, and whose `depends_on` lists the records
  that were not said, the operators first, then the user, then the contact, each as
  `existing` names one (P-247), with `record_type` `operator`, `user` or `contact`,
  so that a page or a command shows them and asks.
- A contact is not retired while its account or a label stands on it: where the
  contact is retired, by its own route or as `retire`, `user` is `retire` and each
  operator is `retire`, `open` or `hand_over`, or the request is a `422` on the field
  that keeps one. A contact that was left retired under its account or a label
  before 0.9.14 is read as before, as no contact, and nothing obliges a later request
  to put it right.
- Everything one request says is one transaction, and a refusal at any step leaves
  nothing changed and no event. The operators are changed first, then the user, then
  the contact. Each record is audited as if it were done by itself, under the ID of
  the one request: `retire` of a user, of a contact and of an operator, and `update`
  of an operator that is opened or handed over.

A record with nothing linked that is not retired is retired with `row_version` alone,
as before, and `linked` with nothing in it is the same. A contact or an operator that
is retired already is left as it is by its retire route, as before; where `linked`
says anything, the answer is a `409`: what is linked to a retired record is retired by
its own route. A request that retires a contact, and one that gives a contact to a
user or puts it behind a label, each take the one writer's place before they look, so
that of two at the same moment the second sees what the first did: a contact is not
retired under an account or a label that was given it a moment before.

An import does not retire (see [Rules](#rules)): a row of a file that would change
`record_status` to `retired` is rejected, of a contact and of an operator as of any
record, with something linked or with nothing, so the rule of `linked` has nothing to
hold in a file. A person is retired on a page, by the API or by the command line,
where what becomes of each linked record is said.

A retired user, contact or operator is brought back by an Admin alone (P-298).
`PATCH /contacts/{hid}` and `PATCH /operators/{hid}` that change `record_status` from
`retired`, to `active` or to `draft`, are a `403` for any other role, and a row of a
file that does it is rejected for anybody but an Admin; to retire one is the Inventory
role's as before, and so is any other change of a retired one. Every other kind of
record is brought back as before.

A label is not brought back onto a retired contact, as an account is not: a contact is
not retired while a label stands on it, and this is the same rule from the other side.
`PATCH /operators/{hid}` that changes `record_status` from `retired` while the contact
the operator has is retired is a `409` on `record_status` that names the contact as
`existing` and says the way on: the contact is brought back first, or it is taken off
the label, `contact_hid` to `null`, in the same request, the label then coming back
open, or before, which the Inventory role may do of a retired label. A row of a file
that would do it is rejected with the same words, in the preview and at the apply. The
request takes the one writer's place before it looks at the contact, as a retirement
does, so that a contact retired at the same moment does not slip under.

`linked` of `POST /users/{hid}/bring-back`
has `contact`, `bring_back`, and `operators`, each with `hid` and `action`,
`bring_back`. A user whose contact is retired is brought back with it, or the request
is a `409` on `linked.contact` that names the contact as `existing`; its contact taken
off first, by `PATCH /users/{hid}`, it is brought back alone. The operators are those
of that contact that are retired, and none need be said. A contact that is not retired,
an operator that is not retired or is not of that contact, and one said twice are each
a `422` on the field. The contact is brought back first, then the operators, then the
user, in one transaction, the contact and each operator audited as an `update` of its
`record_status`, as when it is brought back by itself.

### Agents, and where a role comes from

What 0.9.17 adds to accounts (P-307, P-313, P-316). An account is of one of three kinds,
and every user answers `kind`, which takes the place of `is_service_account`: `person`,
who signs in with an access code; `service`, a service account, which does a fixed job,
application to application; and `agent`, which decides what to change as a person does,
and is answerable to one. `POST /users` takes `kind`, `person` where it is left out, and
the kind is not changed after: `PATCH /users/{hid}` with the kind the account has is no
change, and with any other is a `422` on `kind`. `GET /users` takes `kind`, which keeps
the accounts of one kind, and sorts by it, `agent`, `person`, `service`. Migration
`0018` gives every service account the kind `service` and every other account `person`,
and drops `is_service_account`; there is no agent until one is made.

Like a service account, an agent has no contact, no access code, no operator and no
session, and holds tokens, made and revoked by `/users/{hid}/service-tokens` as a
service account's are: a contact, an access code or an operator given for either is a
`422` on its field, a code set by `POST /users/{hid}/access-code` a `409`, and an
agent's sign-in is refused as a service account's is. A service account and an agent
are in no gap of `contact=none` and `operator=none`, and have no profile: the routes of
a person's own refuse their tokens with a `403`.

**The person answerable.** An agent names `answerable_hid`, the user answerable for it:
a user of the kind `person` who is not retired. It is required of an agent and refused
to the other kinds, each a `422` on `answerable_hid` that says why: a user there is not,
an account of another kind, a retired one. It need not hold a role when it is named:
while it holds none, or is disabled, the agent's tokens are refused, as below. An Admin
hands an agent to another person by `PATCH /users/{hid}` with another `answerable_hid`,
audited as an `update` of the user with `answerable_hid` among the changes; null is a
`422`, and a retired agent is handed to nobody, a `409`. Each looks at the person in the
one writer's place, so that a retirement of that person at the same moment waits and
then finds the agent among what is to be said. A user answers `answerable_hid`, and
`answerable`, the person's `hid`, `username`, `name`, its contact's or else its
username, and `record_status`, read now, null for the other kinds; and `agents`, of a
person, every agent answerable to them, the retired among them, by username, each with
`hid`, `username`, `name` and `record_status`, and none for the other kinds.

**Never Admin.** An agent holds a role as anybody does, a grant of its own or a group's,
but never Admin. Each of these is refused and nothing changes:

- `POST /role-grants` of `admin` to an agent: a `422` on `role`, "agent-reconcile is an
  agent, and an agent is never Admin". So is `role` `admin` on `POST /users` and on
  `POST /users/{hid}/bring-back` of an agent.
- `PUT /user-groups/{hid}/members/{user_hid}` of an agent, to a group that grants Admin:
  a `409` on `user_hid`, "the group Admins grants Admin, and agent-reconcile is an agent:
  an agent is never Admin". So is a group that grants Admin in `group_hids` of
  `POST /users` of an agent, a `422` on `group_hids` that names the group.
- `POST /role-grants` of `admin` to a group that holds an agent: a `409` on `role`, "the
  group Ops holds the agent agent-reconcile, and an agent is never Admin: take it out of
  the group first", whose `depends_on` lists each agent of the group, with `record_type`
  `user`.

The last two look in the one writer's place, so that of the two at the same moment the
second sees the first and is refused.

**The role in force.** The role an agent's requests are held to is the lower of its own
highest role and the role of the person answerable for it, read at each request, so
that the person's role caps the agent's as it changes: an agent of Inventory whose
person is moved to View-only reads and changes no more than View-only allows, from its
next request. Where the person holds no role, is disabled or is retired, the agent's
token is refused, a `401` whose words say why, "the token is not accepted: the agent
agent-reconcile is answerable to sam, who holds no role" (`is disabled`, `is retired`),
and nothing of the agent is changed: its tokens answer again once the person can answer
for it. An agent that holds no role itself is refused as a service account is, "the
token is not accepted: the agent agent-reconcile holds no role". An import or a bulk
edit applied in the background for an agent is held to its role in force when each
batch is applied, as a person's is to their role.

A user answers `role`, the highest it holds, as before; `role_in_force`, the role its
requests are held to now, which is `role` for a person and a service account and, for an
agent, the lower of `role` and its person's, null where its tokens are refused for the
person; and `role_capped_by`, of an agent whose `role_in_force` is lower than `role`, why:
`person_role`, the person's role is lower, `person_no_role`, `person_disabled` or
`person_retired`; null where nothing holds it lower, and for the other kinds. An agent
that holds Admin all the same, which no route gives it but a database edited by hand or
restored from one may, is held at Inventory wherever its role is read, beside its
person's: `role` says `admin`, `role_in_force` `inventory`, and `role_capped_by`
`never_admin`, unless its person's role is lower still, `person_role`.
`GET /auth/me`, and the user in the answer of signing in, answer each field of this
section as a user does, `kind`, `answerable_hid`, `answerable`, `agents`, `grants`,
`role_in_force` and `role_capped_by`, so that the token of an agent reads its kind, its
person and the role it is held to.

**Where a role comes from.** Every user answers `grants`, each role it holds and from
where (P-307): each with `hid`, the grant's, as `/role-grants` names it, `role`, and
`group`, the `hid` and `name` of the group it is granted to, which the user is in, or
null for a grant of the account's own; the highest role first, a grant of the account's
own before those of groups, and the groups by name. `role` is the highest of them. It is
read for a whole page of `GET /users` at once, in the statements that read the role, and
never for a row, and so for the members of `GET /user-groups/{hid}`, each a user as
`GET /users` answers one. That is what a page needs to say, before an Admin revokes a
grant, takes somebody out of a group or revokes a group's grant, whom it leaves with no
role (P-314): an account loses its last role where every one of its `grants` is the one
revoked, or of the group it leaves; for a group, each member whose `grants` are all of
that group, or all the grant revoked. `GET /user-groups/{hid}` lists every member with
its `grants`, so nothing else is asked. The server's own rules of the last role (P-299)
are as they were.

**Retiring a person with their agents.** `GET /users/{hid}/linked`,
`GET /contacts/{hid}/linked` and `GET /operators/{hid}/linked` answer `agents`, every
agent answerable to the user of the person, the retired among them, by username, each
with `hid`, `username`, `record_status`, `disabled` and `role`. A request of
`POST /users/{hid}/retire`, `POST /contacts/{hid}/retire` or
`POST /operators/{hid}/retire` that retires that user says what becomes of each of its
agents that is not retired, in `linked.agents`, each `{hid, action}`: `retire`, which
retires the agent with the person, or `hand_over`, with `user_hid`, the person
answerable for it from then on, a user of the kind `person` who is not retired and is
not the one retired.

```json
{
  "row_version": 4,
  "linked": {
    "contact": "retire",
    "agents": [
      {"hid": "…", "action": "hand_over", "user_hid": "…"},
      {"hid": "…", "action": "retire"}
    ]
  }
}
```

It is judged with the rest of `linked`, and in the same order. An agent that is not the
user's, is retired already or is said twice, `hand_over` with no `user_hid`, or to an
account that is not there, is not a person, is retired or is the one retired, and
`user_hid` with `retire`, are each a `422` on `linked.agents`; and so are agents said
where no user is retired by the request. An agent that is not retired and is not said is
the `409` of every linked record left unsaid, `linked.agents` among its `errors` and each
such agent in `depends_on`, with `record_type` `user`, after the operators, the user and
the contact. The operators are changed first, then the agents, then the user, then the
contact, all in one transaction and each audited as if done by itself: an agent retired
as `POST /users/{hid}/retire` retires it, its tokens revoked, and one handed over as an
`update` of its `answerable_hid`. An agent retired keeps naming the person it was
answerable to.

An agent by itself is retired and brought back as a service account is, its tokens
revoked when it is retired. `POST /users/{hid}/bring-back` takes `answerable_hid`, of an
agent alone, a `422` for the other kinds: the person answerable for it from then on, as
`PATCH /users/{hid}` hands one over, audited as an `update` after `bring_back`, and held
to the same rules before anything is changed: a retired person is a `422` on
`answerable_hid`, the one the agent had among them. Left out,
the agent stays its person's; where that person is retired it is a `409` on
`answerable_hid` that names them as `existing`, and nothing changes. An agent may be
brought back with no role, as a service account may.

**The audit trail.** Every event made in a request of an agent's token holds `for_hid`,
the person it was answerable to at that moment, which a later hand-over does not change;
for every other event it is null, and every event of an installation upgraded to 0.9.17
has none. `GET /audit-events` and `GET /items/{hid}/history` answer, with each event,
`actor_kind`, the kind of the account that acted, `person`, `service` or `agent`, and
null for the system; `for_hid`; and `for_name`, the username of that person, read now. A
history writes an agent's change as `agent-reconcile for sam`, the agent's username and
then the person's. `GET /audit-events` takes `actor_kind`, which keeps the events of the
accounts of one kind, `agent` the changes of agents together, and `for_hid`, those made
for one person; and it sorts by `actor_kind` and `for_name` as by its other columns.
Every account an answer names is read once for the whole page. A sign-in typed with
the username of a service account or an agent, neither of which signs in, is an event of
that account as its `record_hid` and by nobody, `actor_hid` null, as one typed for a
username there is not is by nobody: so `actor_kind=agent` holds only what agents did,
and `actor_kind=service` only what service accounts did. The server's own
measures name an agent's requests with the kind `agent` (P-266).

`POST /users/export` has a column `answerable` after `kind`, the username of the person
answerable for an agent and blank for the others, and `kind` is `person`, `service` or
`agent`.

### Why a value, and what an operator is on

`GET /items/{hid}/resolution` answers, for each value an item may have from elsewhere,
the walk that finds it (P-176): `fields`, one entry for each of `location_hid`,
`planned_location_hid`, `operator_hid` and `owner_hid`, and of the eight values of the
catalog, each with `value`, the value in force, `overrides`, the value it would have
without its own where it has its own, and `steps` in the order of the walk. A step has
`level`, one of `own`, `device_group`, `parent_item`, `catalog`, `setting`, `location`,
`site` and `region`; the record it looks at, `hid` and `name`, and for a group its
`type`, its `rank` among the item's groups from 1, and `via_hid` and `via_name`, the group
it is nested in that holds the value where the group holds none of its own; `reached_by`,
what the record is to the one before it in the walk, `member` for a group it is a current
member of, `host` for what it runs on, an item or the stack or the cluster (P-246), and
`parent` for the item it is installed in or the group it is nested in, null for its own
and for the rest; `value`, what that record
holds, with its label; and `outcome`, `decides`, `passed_over`, `nothing`, `retired`, an operator or a group
that is retired, or `raises`, the minimum of a support weight that raises the value found
(P-155), which keeps the source it was found at.
`GET /device-groups/{hid}/resolution` answers the same for a group, its own and then
each group it is nested in. Both are read by every role, and work out what they say by
the same walk as the value in force.

`GET /operators/{hid}/assignments` answers what an operator is on (P-177): `places`,
each place given it as its own, with `level`, `path`, `items`, the items that have it
from that place, `places_beneath`, the places beneath it that have it from there, and
`exceptions`, the items beneath it that have another operator; `groups`, each group given
it as its own, with `type`, `items`, `groups_beneath` and `exceptions`, the items under it,
at any depth of nesting, that have another; `own`, the items given it as
their own, and `from_item`, the items that have it from an item above them, the one they
are installed in or the one they run on (P-246), by `effective.operator_hid.source:in:parent_item,host`;
and `totals`, which the parts add up to. The column `from_item` of `GET
/reports/summary?by=operator` counts the same. Every count has `filter`, the filter of the item list that lists those items,
by `effective.operator_hid`, `effective.operator_hid.source` and
`effective.operator_hid.source_hid`. It takes `include_drafts` and `include_archived` as
the item list does, and lists at most 20 places and 20 groups beneath each, with how many
more there are.

### The members of a device group

`POST /device-groups/{hid}/members` takes `members`, each with `item_hid`, `role`,
`position` and `joined_on`, and `drop_identity`, `disposition` and `expected_online`
(P-217); `POST /device-groups` takes the same in its `members`. `joined_on` is today or
before: a day to come is refused there (P-354). All of them are made, or
none: a refusal of one leaves no member added and no item changed. The answer is the
memberships made. What runs on a switch that joins a stack, each item not retired that
names it as `host_item_hid`, runs on the stack from the same change: its
`host_group_hid` is the stack and its `host_item_hid` is cleared, by an `update` of its
own that holds `joining_group` (P-252). So it is for a file of members and for the item
that comes in a replacement. One retired is left as it is; a new member of a cluster
keeps what runs on it; and a member that leaves, is replaced or is retired takes
nothing from the stack. The answer says nothing more: `hosted_count` of the item says
beforehand how many go.

- `drop_identity`, true, is for a member of a stack: in the same change as the
  membership the item's own `hostname` and `fqdn` are cleared, each of its addresses is
  removed as `DELETE /addresses/{hid}` removes it, and its own `location_hid` is
  cleared, so that the stack's location is in force. Its planned location, owner and
  operator stay as they are. It is refused for a cluster, a controller domain and a
  custom group, and, with `disposition` and `expected_online`, on a row of a file that
  enters a membership that has ended already, with its `left_on`. Left out, false. An
  item known by its host name alone is refused it, a `422` on `members.0.item_hid`,
  since it would be left nothing to be known by: it is given a name, a serial number
  with its model or an asset tag first. So is the item that comes in a replacement with
  `drop_identity`, on `new_item_hid`.
- `disposition` and `expected_online`, given, are the item's from that change, checked
  by the rule of its lifecycle state as `PATCH /items/{hid}` checks them. Left out or
  `null`, each stays as it is: nothing follows from the other, so Production for a
  spare in Prod is sent with `expected_online` true.
- A refusal of one of these names the field with the member's place in the list, from
  0: `members.0.drop_identity`, `members.0.disposition`, `members.0.expected_online`.
- Each change of the item is audited as a change of the item, and each address removed
  as the removal of that address, with the request ID of the request. Each such event
  holds among its `changes` the entry `joining_group`, with the HID of the group as
  `new`. The item's event holds the host name, the FQDN and the location it had, and
  the event of each address what it was: its item, the address, its network and its
  role (P-223).

`PATCH /device-groups/{hid}/members/{member_hid}` that gives `left_on` may carry `item`
(P-218): what the item is to have from the end, any of `hostname`, `fqdn`,
`location_hid`, `lifecycle_state`, `state_reason`, `disposition`, `expected_online` and
`condition`, a value of the `item_condition` list (P-245), which nothing sets by a rule:
a failed member is marked so where a person says it. A field left out stays as it is,
and `null` clears `hostname`, `fqdn`, `location_hid` and `condition`, as on `PATCH
/items/{hid}`. The membership is ended first and the item
is changed after, in the same change, so that the item's rules see an item that has
left: its location in force is no longer the group's. `lifecycle_state` moves the item as
`POST /items/{hid}/transition` does, by a move the rules list and never by force, with
`state_reason` as its reason and `disposition` and `expected_online` as named; a move to
Released or Archived ends the other memberships the item has, as any such move does.
Without `lifecycle_state`, or with the state the item has already, which is no move,
`disposition` and `expected_online` are checked as on `PATCH /items/{hid}`, and a
`state_reason` other than the one the item has is refused, as a file of items has it. A refusal names the field as
`item.hostname`, `item.lifecycle_state` and so on, and leaves the membership and the
item as they were. `item` without `left_on`, or on a membership that has ended, is
refused. Each change of the item is audited as its change, and holds among its
`changes` the entry `leaving_group`, with the HID of the group as `old`; what follows
from a move of the item, the end of its other memberships and of its coverage when it
is released, is audited as it always is, with no such entry.

`left_on` and `joined_on` are today or before, in a membership that is ended and in one
whose dates are corrected (P-354): the item leaves, and its position is free, as the
request is made, so a day to come plans nothing, and is refused at its field. A date that
is held from before and sent again as it is passes. Where the day it joined is itself to
come, no end fits it, and the refusal at `left_on` says to correct that day first; the two
may be sent together.

### What runs on a host

A virtual machine, a virtual context and a container are items of a model of the kind
`virtual_machine`, `virtual_context` or `container`, and name what they run on (P-246):
"What runs on a host" under `items` on the [data model](data-model.md#items) page says
the rules, and this says how the API carries them.

- **The fields.** `POST /items` and `PATCH /items/{hid}` take `host_item_hid`, the item
  it runs on, or `host_group_hid`, a stack or a cluster, and `observed_host_hid` with
  `host_observed_at`, the item it was seen on and when; `host_observed_at` left out is
  the moment of the change, and `null` in `observed_host_hid` clears both. A
  `host_item_hid` that is a current member of a stack names the stack (P-252): the item
  is given `host_group_hid` the stack, `host_item_hid` none, and, where the request
  names no item seen, `observed_host_hid` the member, with the `host_observed_at` of the
  request or else now; the answer says so by its fields, `host` the stack,
  `observed_host` the member and `host_differs` false. A member of a cluster is a host
  itself. Each refusal is a `422` that names its field: `host_group_hid` given with
  `host_item_hid`; a host given to an item of another kind, or of no model, or to an item that has a parent
  (`host_item_hid`, or `host_group_hid`); a parent given to an item that has a host
  (`parent_item_hid`); a host that is not there, is retired, has left the team's
  hands, is of a kind that hosts nothing, is the item itself or runs on it, or makes a
  line of hosts longer than three; a group that is not a stack or a cluster, or is
  retired; an item seen that is the item itself, or an item seen given to an item of a
  kind that runs on nothing (one that holds one from before keeps it until it is
  changed); a moment seen more than a day ahead; and a moment given with no item seen.
  A request that makes an item's model a kind that runs on nothing clears its host and
  the item seen in the same request, `host_item_hid`, `host_group_hid` and
  `observed_host_hid` each `null`. `PATCH /catalog-entries/{hid}` that makes a model a
  kind that runs on nothing, while an item of it that is not retired names a host, is
  refused on `kind`. A refusal by a file or a bulk edit names the file's columns,
  `host`, `host_group`, `observed_host` and `parent`, where the API names its fields.
- **A machine entered as installed in its server**, as one was before 0.9.8 and as
  migration 0014 leaves it, is marked `no_host`, and naming its host alone is refused,
  saying that the parent is cleared with it. It is put right in one change: `PATCH
  /items/{hid}` with `host_item_hid` and `parent_item_hid` `null`, or a file of items
  with `host` and `parent` `!clear` on its row.
- **The answer.** An item answers the four fields, and `host`, what it runs on, with
  `item_hid` or `group_hid`, its `name`, a group's `type`, an item's `pid` and its own
  `lifecycle_state`, and its `record_status`; `observed_host`, the item seen, as an item
  is named on another record; `host_differs`, true where both are known and the item
  seen is neither the host named nor a current member of the stack or the cluster
  named, false where it is, and `null` where either is not known; `hosted_count`, how
  many items not retired name it as their host; and `review`, the reasons it is to be
  looked at (P-249), each `{reason, about}`: `reason` one of `no_host`, `host_gone`,
  `not_reported` and `hardware_differs` (see
  [The hardware a tool sees](#the-hardware-a-tool-sees)), and `about` the host
  (`record_type` `item` or `device_group`) or the external system (`external_system`) it
  is about, with its `hid` and `label`, `null` for `no_host` and `hardware_differs`. A
  retired item has none. A device group answers `hosted_count` too, and a `review` of its
  own (P-350): `not_reported`, with the external system it is about, and `members_differ`.
- **What it has from its host.** `effective.location_hid`, `planned_location_hid`,
  `owner_hid` and `operator_hid` of an item that runs on a host go on through it where
  the item and its groups have none, with `source` `host` and `source_hid` the item
  that holds the value: the item it runs on, or an item that one is installed in or
  runs on in its turn. Where a group holds it the source is `device_group` with that
  group's HID, as for a member: a group a host item is a member of, the stack or the
  cluster it runs on itself, or a group that one is nested in. So `host` always names
  an item and `device_group` a group, in the record, in the list's
  `effective.operator_hid.source` and in a file's `<field>_source`. Each of the four
  has `source_label`, the name of the item or the group it came from, null for the
  item's own, in the record and in the rows of a list; so does the owner of a device
  group. `effective.serial_number`, on every item,
  is its own, or for a virtual context with none the serial number of the item it runs
  on, with `source` `host`. `GET /items/{hid}/resolution` has the steps of each item
  it runs on with `level` `host`, after those of the item and what it is installed in,
  each followed by that item's groups; the stack or the cluster it runs on is a step of
  `level` `device_group`, with its `type` and no `rank`.
- **What runs on a record.** `GET /items/{hid}/hosted` and `GET
  /device-groups/{hid}/hosted`, which every role reads, answer `{total, items}`: each
  item that names the record as its host, and beneath each what runs on that, each as
  `{depth, host_hid, item}`, `depth` 1 for what runs on the record itself, and `item`
  as an item of a list is answered. Each comes after its host, and those of one host by
  name. Retired ones are listed with `include_retired=true`. 0.9.27: the name is the one
  each is shown by, its name, host name, serial number or asset tag (P-383 (2)). One known
  by its asset tag alone came first before, and on PostgreSQL last.
- **The item list** filters and sorts by `host_item_hid`, `host_group_hid`,
  `observed_host_hid`, `host.name`, the name of the item or the group it runs on,
  `observed_host.name`, `host_observed_at`, `host_differs`, `hosted_count`, and
  `review`, which holds each reason: `review:eq:no_host`, and `review:empty:false` for
  every item with one. A filter and a sort by `serial_number` see only a serial number
  of the item's own: a virtual context that shows its switch's is not found by it, and
  is found by what it runs on, `host.name`. `effective.location_hid`, `location`, `site`, `region`,
  `effective.owner_hid`, `effective.operator_hid` and `effective.planned_location_hid`
  answer through the host as the record does, and so do the geography tree and the
  summary, which count what runs on a host where its host is and with its host's owner
  and operator.
- **The serial number of a virtual context** (P-251) given in `serial_number`, by
  `POST /items`, `PATCH /items/{hid}`, a file or a bulk edit, names its host where one
  item that may host, not retired, has it as its own: that item is the host from the
  change, as `host_item_hid` would make it, and the serial number is not stored. A
  request that names another host too is a `422` on `serial_number` naming both, and so
  is one that two such items have, naming them. Where none has it the context keeps it
  and is `no_host`, whose `about` is the item that has it once exactly one does; nothing
  joins them by itself. A context that is given a host by any way has its own
  `serial_number` cleared in the same change. In a file a row of a virtual context is
  not found by vendor, PID and serial number, but by `external_id` with `system`, its
  HID, its asset tag, or its name or host name; so a tool's list of the contexts of one
  chassis, each with the chassis's serial number, finds each context by its name and
  hosts it on the chassis, and the chassis's own row still finds the chassis.
- **The items file** has `host`, the item it runs on, named as `parent` names one;
  `host_group`, a stack or a cluster by its name; `observed_host`, named as `host` is;
  and `host_observed_at`. A row may name a host that an earlier or a later row of the
  same file makes. A row whose `host` is a current member of a stack has the stack as
  its host: its changes show `host_group` the stack and `observed_host` the member, and
  its notes say that the host named is a member of the stack, which is the host; the
  same row loaded again changes nothing. An export writes them, and the reasons of `review`, joined, as a
  column it can write, and loads back changing nothing. A bulk edit sets `host` or
  `host_group` on the rows chosen, one clearing the other, or `null` to clear it.
- **The CLI.** `hirdir items hosted <item>` lists what runs on an item, and `hirdir
  items show` says what an item runs on and how many run on it.

### The hardware a tool sees

What a tool saw of the hardware of an item or a stack is kept beside what the record says
(P-336, P-350). "The hardware that is seen" on the
[data model](data-model.md#condition-observation-and-health) page says the rules, and this
says how the API carries them.

- **An item.** `POST /items` and `PATCH /items/{hid}` take `observed_vendor`,
  `observed_pid`, `observed_serial_number` and `hardware_observed_at`. The first three are
  given together: one given alone clears the other two, and all three `null` clear the
  moment. `hardware_observed_at` left out is the moment of the change. A `422` names it
  where it is ahead, where nothing was seen, or where it is cleared by itself.
- **What an item answers.** The four fields; `observed_model`, the catalog entry that was
  seen, in the form of `catalog`, or `null`; and `hardware_differs`, `true`, `false` or
  `null`. Where it is `true`, `review` has the reason `hardware_differs`.
- **A stack.** `POST /device-groups` and `PATCH /device-groups/{hid}` take
  `observed_members`, a list of at most 100, each `{position, serial_number, vendor, pid,
  role}`, and `members_observed_at`. The list takes the place of the one before it, and
  `null` or an empty list clears both. A `422` on `observed_members` refuses a group that
  is no stack, and a number given twice.
- **What a group answers.** `observed_members`, by the number, empty where nothing was
  seen; `members_observed_at`; and `members_differ`, `null` or a list of `{position,
  reason, member, seen, item, model}`. `reason` is `other`, `not_seen` or `not_recorded`.
  `member` is the item on record, `{hid, name, serial_number, pid}`, and `null` for
  `not_recorded`. `seen` is what was seen, `{serial_number, vendor, pid, role}`, and
  `null` for `not_seen`. `position` is `null` for a member with no position that was not
  seen. `item` is the item on record that has the serial number seen there, `{hid, name,
  member, position, stack}`: with `member` true another current member of the stack, as
  where two changed numbers, and otherwise an item by itself that is not retired, with
  `stack` the other stack, `{hid, name, type}`, that it is a current member of, or `null`.
  An item is in one stack at a time, so its membership there ends before it is added here.
  `item` is `null` where none has it, or where several have and none alone is of the model
  seen. `model` is the catalog entry that was seen there, as `observed_model` is for an
  item. Where the list is not empty, the `review` of the group, a list as an item's is,
  has the reason `members_differ`.

```json
{ "observed_members": [
    { "position": 1, "serial_number": "FOC0000X001", "vendor": "Cisco", "pid": "C9300-48P", "role": "master" },
    { "position": 2, "serial_number": "FOC0000X900", "vendor": "Cisco", "pid": "C9300-48P", "role": "member" } ],
  "members_observed_at": "2026-11-02T15:00:00Z",
  "members_differ": [
    { "position": 2, "reason": "other",
      "member": { "hid": "0193a1f4-...", "name": "site2-sw-02", "serial_number": "FOC0000X002", "pid": "C9300-48P" },
      "seen": { "serial_number": "FOC0000X900", "vendor": "Cisco", "pid": "C9300-48P", "role": "member" },
      "item": { "hid": "0193a1f7-...", "name": "site2-spare", "member": false, "position": null },
      "model": { "hid": "0193a0c2-...", "vendor": "Cisco", "pid": "C9300-48P", "...": "..." } } ],
  "review": [ { "reason": "members_differ", "about": null } ] }
```

- **The lists.** The item list filters and sorts by the four fields and by
  `hardware_differs`. The list of groups filters and sorts by `members_differ`, true or
  false, and by `review`. `hardware_differs:empty:true` finds what was never observed.
- **The files.** `items` has the four columns, and `hardware_differs`, which an export
  can write. `device_groups` has `observed_members` and `members_observed_at`, and
  `review`, which an export can write. `observed_members` is a list of objects, as the API
  takes it: in JSON the list itself, and in a CSV cell that list as JSON text. A row
  that says again what was seen, with no moment, changes nothing. A bulk edit of several
  items sets none of it, since what was seen is of one device.
- **The audit trail.** The list of members is one entry of the stack's event,
  `observed_members`, with the list before and after. The `delete` event of a stack holds
  what was seen of its members.
- **The CLI.** `hirdir items show` has `seen_hardware`, and `hirdir groups show`
  `members_seen`, a `seen_member` for each number and a `member_differs` for each place
  where it is not the member on record. Both have `to_review` for each reason.

A position in a stack is held by one current member (P-219). A member added at a
position that another current member of the stack holds, or moved to it, is refused
with a `409` that names that member's item as `existing`, and two members of one request
at one position with a `422`. A membership that has ended keeps its number and holds
nothing. A stack that holds two members at one position already is left as it is, and
other changes of it go through; either of the two may be moved to a free position. By
the API two members change places by way of a free position, or of none: one is given
`position` `null`, the other its place, and the first the place left. A file of members
is judged when all of its rows are in, so that it may swap two members or renumber
them all: a row that leaves its member at a position another current member still
holds is rejected then. A
member added to a stack with no position takes the lowest from 1 that no current member
holds and that no other member of the same request is given; `next_position` of the
stack, on `GET /device-groups/{hid}` and in the lists of groups, is that position, and
is `null` for a group of another type. A member of a cluster, a controller domain or a
custom group has a position only where one is given, and any. `POST
/items/{hid}/replace` ends the old item's membership and gives the new item its
position, as it is, in the same change.

### Replacing an item

`POST /items/{hid}/replace`, for the Inventory role, is sent on the item that leaves,
with its `row_version`, and records that another took its place (P-241, P-242):

```json
{ "row_version": 7, "new_item_hid": "0193a1f9-...", "reason": "rma",
  "reference": "RMA-0000001", "replaced_on": "2026-11-18",
  "drop_identity": true, "disposition": "Production", "expected_online": true,
  "old_item": { "lifecycle_state": "Pending-Removal", "state_reason": "failed",
                "condition": "failed" } }
```

- `new_item_hid` names an item that exists and is not retired, or `new_item` holds the
  fields of a new item, which this request creates, as `POST /items` takes them; one of
  the two, and not both. `reason` is a value of the `replacement_reason` list,
  `reference` an RMA, service request or ticket number, and `replaced_on`, left out,
  today. The answer, `201`, is the replacement with both of its items.
- An item is replaced, and takes another's place, as often as that happens. Two things
  are refused: an item that takes its own place, a `422` on `new_item_hid`; and a
  replacement of the same item by the same other on the day of one there is, a `409` on
  `new_item_hid` that names that replacement as `existing`, with `record_type`
  `item_replacement` and the two items as its `label`. The `row_version` of the item
  that leaves moves with the replacement, so the same request sent twice is refused the
  second time as stale, a `409`, and makes one replacement.
- The new item takes over the old one's current memberships of groups, with the same
  role and position, and its connections of circuits, on the same sides (P-147). A
  refusal of its joining, where it is a minor item or a current member of another stack
  or cluster or of the same group already, names `new_item_hid`. Where the item that
  leaves is a current member of a group (P-354), or is connected to a circuit that is not
  retired (P-356), `replaced_on` has come, today or before: with a day to come it is
  refused, a `422` on `replaced_on`.
- `drop_identity`, true, is for the replacement of a current member of a stack: in the
  same change the item that comes gives up its own `hostname` and `fqdn`, its
  addresses, each removed as `DELETE /addresses/{hid}` removes it, and its own
  `location_hid`, as a member that joins a stack with `drop_identity` does (P-217).
  Where the item that leaves is a current member of no stack it is refused, a `422` on
  `drop_identity`. Left out, false.
- `disposition` and `expected_online`, given, are the new item's from that change,
  checked by the rule of its lifecycle state as `PATCH /items/{hid}` checks them; left
  out or `null`, each stays as it is. The new item created by the same request may be
  given the three as well. Each of the three is done with the request, so it is given
  with a `replaced_on` that has come, today or before: with a day to come it is
  refused, a `422` on `replaced_on`, since a spare dated ahead would otherwise lose its
  name and place today, months before it joins.
- `keep_registrations`, true, leaves the registrations of both items as they are. Left
  out, it is false, and each registration of the item that leaves with a system that
  identifies the node goes to the item that comes (P-332, P-349). The old one is given
  the status `removed`. The new one has the same `external_id`, is `pending` where the
  old one was and else `registered`, and has `confirmed_at` blank; where the item that
  comes has a `removed` one with that system, that one begins again. What is `removed`
  already, what is with a system that identifies the hardware and what is with a
  retired system stays where it is. Each is an event of the registration whose
  `changes` hold `replacing`, as below. Two things are refused unless
  `keep_registrations` is true. Where the item that comes has a registration with the
  system that is not `removed`, the answer is a `409` on `new_item_hid` that names that
  registration as `existing`, with `record_type` `registration` and the item and the
  system as its `label`. Where there is one to hand on and `replaced_on` is a day to
  come, it is a `422` on `replaced_on`. Each of the two names `keep_registrations` among
  its `errors` too, and a client tells the refusal by that field (P-410).
  In a file of replacements, which has no such column, the row names the first field alone.
- `old_item` is what the item that left is to have from the replacement, as `item` of
  the end of a membership is (P-218): any of `hostname`, `fqdn`, `location_hid`,
  `lifecycle_state`, `state_reason`, `disposition`, `expected_online` and `condition`,
  each meaning what it means there. It is applied once the old item's memberships have
  ended and its circuits are handed over, so that its rules see an item that has left.
  It is done with the request, so it is given with a `replaced_on` that has come, today
  or before: with a day to come it is refused, a `422` on `replaced_on`. `null` or left
  out, nothing of the old item changes but its version.
- A refusal of what the new item is to have names the field as sent, `drop_identity`,
  `disposition`, `expected_online`; of what the old item is to have, as
  `old_item.lifecycle_state`, `old_item.condition` and so on. One request does all of
  it, or nothing: a refusal of any part leaves no replacement, no membership ended or
  begun, and neither item changed.
- Each item has an event `replace` of it in its history. Each change of either item
  that the request names, and each address removed, is audited as its own change, with
  the request ID of the request, and holds among its `changes` the entry `replacing`,
  with the HID of the replacement as `new`; what follows from a move of the old item,
  the end of its other memberships and of its coverage when it is released, is audited
  as it always is, with no such entry.

An item's answer, on `GET /items/{hid}` and in the list, holds `replacements`: each
replacement the item is part of, the latest first, by `replaced_on` and then by when it
was entered. Each holds its `hid`, `part`, which is `left` where this item left and
`item` took its place, and `came` where this item took the place of `item`; `item`, the
other item as another record names it; `reason`, `reference`, `replaced_on` and
`row_version`. `replaces` and `replaced_by` are the latest of each part, or `null`, on
the record of an item and in `hirdir items show`, beside the whole list. The item list
has no field of them to filter by, and an export of items no column: the replacements
travel as the file of `item_replacements`, a row each, and the report of replacements
lists them a row each, so that an item replaced twice is one row of the list of items.

An Admin removes a replacement that was a mistake, that a wrong file or a wrong press
recorded, with `POST /item-replacements/{hid}/remove` (P-238):

```json
{ "reason": "recorded on the wrong switch" }
```

`reason` is required, and is refused blank, a `422`. The answer is `204`, as the
removal of a coverage that was a mistake answers. The audit event of the removal,
`delete` of the replacement, holds every field of the replacement as it was, each as
`old`, and the Admin's reason as `new` of `removal_reason`; each of the two items has
an event `replacement_removed` in its history, whose `changes` hold `replaced_by` or
`replaces`, the other item, as `old`, `replacement`, the HID of the replacement, as
`old`, and `removal_reason`. Both items' versions move with it. What the replacement handed over stays as it is, the
memberships of groups, the connections of circuits and the registrations, each a fact of
its own that is put right on the page of its group, its circuit or its item; and neither
item is changed but in its version. The two items are then as any other: each is deleted by `POST
/items/delete`, or refused, by the rule of P-227, as if the replacement had never been.
Nothing else removes a replacement. A replacement that is not there, or was removed,
answers `404`.

### Making a stack of a switch that stands alone

`POST /items/{hid}/make-stack`, for the Inventory role, makes a stack of an item that
is in none, and puts the item into it as its first member, at position 1 (P-243):

```json
{ "row_version": 4, "name": "site2-sw-stack12",
  "members": [ { "item_hid": "0193a1fa-...", "drop_identity": true,
                 "disposition": "Production", "expected_online": true } ] }
```

- `name` is the stack's; left out or blank, the item's own name, and its host name where
  it has no name. Either of these two is taken as the item has it, also one from before
  0.9.27 with a character that cannot be seen (P-390). A name that another group has is refused, a `409` on `name` that names
  that group as `existing`, as `POST /device-groups` refuses it.
- The stack takes from the item what a stack holds for its members: its `hostname` and
  `fqdn`; each of its addresses, moved to the stack as it is, with its HID, its network,
  its role and whether it is the primary one; and the `location_hid`,
  `planned_location_hid`, `owner_hid` and `operator_hid` that the item has of its own.
  The item gives each of them up in the same change, and has the four from the stack
  from then on, read when it is read, as any member has them: nothing is held twice.
  Its serial number, model, asset tag, state, tags, coverage and
  circuits stay its own, and what runs on it runs on the stack from the same change, as
  for a switch that joins a stack (P-252). Its registrations with the systems that
  identify the node go to the stack, as a replacement hands them to the item that comes
  (P-349), and those of `members` stay theirs. The answer, and every answer of a device
  group, has `made_of_item_hid`, the item the stack was made of, `null` for any other
  group; it is read only. The stack has the item's `record_status`: the stack made of a
  draft is a draft, and of an active item active. It has no parent group.
- `members` are more members, each as `POST /device-groups/{hid}/members` takes one,
  `drop_identity`, `disposition` and `expected_online` among them (P-217), added after
  the first by the rules of that route: a member given no position takes the lowest
  free one, 2 for the first. A refusal of one names its field under `members`: by its
  place in the list, from 0, where that route names it so, `members.0.disposition`,
  and otherwise as `members.item_hid`, `members.position`.
- The item is a member with the role `member`: the intended master is marked on the
  page of the stack, as for any member.
- It is refused, a `422` on `item_hid`, for a minor item, for an item that is retired,
  and for one that has left the team's hands, in Released or Archived; and, a `409` on
  `item_hid`, for one that is a current member of a stack already, naming that stack as
  `existing`; and, a `422` on `name`, where neither the request nor the item gives a
  name. An item known by its host name alone, with no name, no serial number with its
  model and no asset tag, is refused before anything is changed, a `422` on `item_hid`:
  the stack takes the host name, which would leave the item nothing to be known by, so
  it is given a name, a serial number or an asset tag first. A refusal of any part leaves no stack made and the item as it was.
- The answer, `201`, is the new device group, as `POST /device-groups` answers. The
  audit trail holds the stack made, the membership, the change of the item, its host
  name, its FQDN and the four it gives up, each address moved, as an `update` of
  the address whose `item_hid` and `group_hid` change, and for each registration handed
  on the `update` of the old one and the `create` of the stack's. Each of these but the stack's own
  creation holds among its `changes` the entry `joining_group`, with the HID of the
  stack as `new`. All of them share the request ID of the request: from the stack's
  `create`, found by `GET /audit-events?record_hid=` with the stack's HID, and from the
  item's history, each event leads to the others by `request_id`.

### Retiring several, and deleting

`POST /items/retire` and `POST /device-groups/retire`, for the Inventory role, retire the
records named in `hids`, at most 1,000, each as `POST /items/{hid}/retire` and `POST
/device-groups/{hid}/retire` retire one, with an audit event each (P-228, P-236). No
`row_version` is sent: what a person selected is what is retired.

```json
{ "hids": ["0193a1f4-...", "0193a1f5-...", "0193a1f6-..."] }
```

```json
{ "retired": [ { "hid": "0193a1f4-...", "label": "site2-sw-access-01" } ],
  "already": [ { "hid": "0193a1f5-...", "label": "site2-sw-access-02" } ],
  "refused": [],
  "missing": ["0193a1f6-..."] }
```

`retired` is what this request retired; `already` what was retired before it, counted
and not refused; `refused` each that the rules did not let be retired, with why in
`detail`; and `missing` each HID that names no such record, also one that was deleted.
One that is refused leaves the others as they went, and a HID named twice counts once.
`label` is what a record is known by: an item by its name, host name, serial number or
asset tag, the first it has, and a group by its name. What is retired is hidden from a
list as before, shown again with `include_archived`, and brought back with `PATCH`.

`POST /items/delete` and `POST /device-groups/delete`, for an Admin, delete records that
should never have been, as the items a wrong file made (P-227, P-236). The body names
`hids`, at most 1,000, `reason`, which a deletion requires and a dry run does not, and
`dry_run`, false unless given:

```json
{ "hids": ["0193a1f4-...", "0193a1f7-..."], "reason": "a wrong file of 2026-11-18", "dry_run": true }
```

```json
{ "dry_run": true,
  "deleted": [ { "hid": "0193a1f4-...", "label": "site2-sw-access-01" } ],
  "refused": [ { "hid": "0193a1f7-...", "label": "site2-sw-core-01",
                 "depends_on": [ { "record_type": "contract", "hid": "0193a1f8-...",
                                   "label": "CON-2026-0001" } ] } ],
  "missing": [] }
```

Each record is judged by itself, and one that is refused leaves the others as they go.
A record is deleted where nothing depends on it but what goes with it and the records of
the same request that are deleted too: a switch named with the power supplies in it is
deleted with them, and a switch whose power supply is refused is refused, naming the
supply. What goes with an item: its addresses, its tags, its memberships of groups,
current and ended, with the role of master it had there, the mark of the master that is
seen on a stack where it was that one, the `made_of_item_hid` of a stack that was made
of it, its registrations, and its IDs in external systems. An item is refused while a
contract covers it or has covered it, it arrived on a purchase line, an item is installed
in it, it replaced another or was replaced, a circuit is connected to it, or a reference is
attached to it. What goes with a device group: its memberships, current
and ended, its addresses, its tags, its registrations and its IDs in external systems;
its members stay, as items of their own. A group is refused while a group is nested in it
or a circuit is connected to it.

`depends_on` names each record in the way, by `record_type` as the audit trail names a
kind, its `hid` and its `label`: `contract` by its number, for a coverage under it,
ended or not; `purchase_line` by its request and line, `RITM0012345/2`; `item` for an
item installed in it; `item_replacement` for a replacement, labelled with the two items;
`circuit` by its enterprise circuit ID or its name; `reference_file` by its title; and
`device_group` for a group nested in it. Each is taken away first where it can be: a
coverage that was a mistake is removed, a minor item is taken out or deleted with it,
the purchase line is cleared from the item, the circuit's device and the reference's
attachment are removed. A replacement that was a mistake is removed by an Admin, with
a reason, by `POST /item-replacements/{hid}/remove` (P-238); one that happened stays,
and an item that is part of it is retired.

With `dry_run` nothing is changed and the answer is the same: it is what the web page
shows before it asks. Without it, what `deleted` names is gone when the answer comes,
in one change. Each deletion is the audit event `delete` of its record, with who, when,
the reason, every field of the record as it was, and what went with it, as `audit_events`
on the [data model](data-model.md#audit_events) page says. A deletion removes nothing
from the audit trail: the events the record had before stay, and `GET
/audit-events?record_hid=` finds them by its HID; `hirdir admin reset`, on the server,
is the one thing that clears the trail of what it clears. A HID that was deleted is never given again. `GET` and `PATCH`
of a record that was deleted, and its other routes that read the record first, its
retire, history, members and children among them, answer `404`, whose `detail` says that
it was deleted, when and by whom, and whose `deleted` holds `at`, `actor_hid`,
`actor_name` and `reason`; a request that names it among `hids` counts it in `missing`,
and a row of a file that names it by its `hid` is rejected with the same words.
A change of the item that was under way at the same moment, its joining a group or a
contract covering it, either is stored first, and the deletion then sees it and is
refused, or comes second and is refused as a change of a record that is not there.

### The external systems of a record

`GET /items/{hid}/systems`, and the same under `/device-groups`, `/regions`, `/sites`,
`/locations`, `/circuits`, `/circuit-groups` and `/vendors`, lists the external systems
that show on the record, by name (P-341, P-349). Every role reads it.

```json
{ "items": [
  { "system": { "hid": "0193a1f0-...", "name": "Building Desk", "short_name": "building-desk",
                "kind": "other", "integration": "linked", "identifies": "node" },
    "links": [ { "url": "https://building.example/detail/B-1042", "label": null } ],
    "no_link": null,
    "takes_external_id": true,
    "external_id": { "hid": "0193a1f9-...", "row_version": 1, "external_id": "B-1042" },
    "registration": null,
    "box": false,
    "no_box": null } ] }
```

- **Which systems.** Each active one that is linked or registered and relates to the
  record, and for an item or a group each that it has a registration with, whatever that
  system is now. `external_systems` on the
  [data model](data-model.md#external_systems-and-registrations) page says what relates.
- **`links`** holds one link, or on a circuit one for each ID the system's vendor gives
  it, each with its `label`, `Last mile, Z side`. It is empty while the record has no
  value for a placeholder of the template, and while a registered system has not got the
  item or the group. The system is in the list all the same.
- **`no_link`** says why `links` is empty, in words for a person that go on from `No link: `:
  `it needs the carrier circuit ID`, `it is made of the carrier circuit ID, which a vendor
  has not`, `the system has no address`. Where the site of the link is the device's own, it
  says so of a host name that no address takes, or that a browser takes for an IP address or
  for the computer it runs on. It is `null` where there is a link, and while a registered
  system has not got the record.
- **`takes_external_id`** is true where a person is asked for the record's ID there: the
  links of the system take it, `{external_id}`, or the system has no `link_template`; the
  system shows on the kind of the record, and the record is not retired. It is false for an
  item or a group in a registered system, whose ID is on its `registration`. `POST
  /external-ids` takes an ID where the links say nothing of it too, as a file does.
- **`external_id`** is the ID entered for the record, with what it is changed by.
- **`box`** is true where a person may register the record with the system: a registered
  system that is not retired, on an item or a device group that it takes. Where it is false
  for such a system, `no_box` says why (P-349): `reason`, a `message` for a person to read,
  and `group`, the stack or the cluster that the system takes in place of its member, else
  `null`. The reason is `minor_item`, `member`, `not_a_device`, `other_vendor`, where the
  system is a vendor's and the record is not of that vendor, or `retired`, of the record or
  of the system. For every other system `no_box` is `null`. The same words answer `POST
  /registrations` where there is no box. An `external_id` that another registration with
  the system has, and that has not ended, is a `409` at `external_id` of `POST` and `PATCH
  /registrations`, with the item or the group that has it as `existing`.

`/external-ids` holds the IDs themselves. `POST` takes `system_hid`, `record_type`,
`record_hid` and `external_id`, `PATCH /external-ids/{hid}` the `row_version` and another
`external_id`, and `DELETE` removes one; each is Inventory's. A second ID of one record in
one system is a `409` at `record_hid`, and an ID that another record of the kind has a
`409` at `external_id`, each naming what has it. A system that does not show on the kind
is a `422`: at `system_hid` where it is general, and else at `record_type`. The list is
filtered and sorted by `system`, the system's name, `system_hid`, `record_type`,
`record_hid` and `external_id`, and answers the name of each record as `label`.

### What follows from a host

What runs on a host goes with it when the host's record ends, and is handed to the item
that takes its place (P-247): "What follows from a host" under `items` on the
[data model](data-model.md#items) page says the rules, and this says how the API carries
them.

- **Retiring an item** by `POST /items/{hid}/retire` retires, in the same change, each
  item that names it as `host_item_hid` and is not retired, and each that runs on one of
  those, every one as its own retire does: its memberships and its coverage end. Each has
  its own `retire` event, whose `changes` hold `retired_with`, the HID of the item it ran
  on, as `new`; the events share the request ID. The answer is the item as before.
  Bringing an item back with `PATCH` brings back nothing that went with it. Retiring a
  member of a cluster leaves what runs on the cluster as it is: that names the cluster.
- **`POST /items/retire`** takes `dry_run`, false unless given, and answers it, with
  `hosted`: each item that is retired with those named, or would be, as `{hid, label,
  host_hid}`, `host_hid` the item it runs on. An item that is named, and runs on another
  that is named, is counted once, in `retired`. With `dry_run` nothing is changed and the
  answer is the same: it is what the web shows before it asks. `POST
  /device-groups/retire` takes `dry_run` too, and its `hosted` is empty.

```json
{ "dry_run": true,
  "retired": [ { "hid": "0193a1f4-...", "label": "site2-esx-01" } ],
  "already": [], "refused": [], "missing": [],
  "hosted": [ { "hid": "0193a1f5-...", "label": "site2-vm-app01",
                "host_hid": "0193a1f4-..." } ] }
```

- **A stack or a cluster that something runs on is not retired.** `POST
  /device-groups/{hid}/retire` is refused, a `409` whose `depends_on` lists each item
  not retired that names the group as `host_group_hid`, as `existing` names a record:
  `record_type` `item`, its `hid` and its `label`. Each is given another host, by `PATCH`
  or a bulk edit, or is retired, first. `POST /device-groups/retire` counts such a group
  among `refused`, with why in `detail` and the same items in `depends_on`, which is
  empty for every other refusal. No file retires a record, so a file has nothing of it
  to refuse.
- **Deleting** (P-227) an item or a group that an item names as its host, retired or
  not, is refused, naming each such item in `depends_on` as `item`; an item that runs on
  one deleted by the same request, and is deleted itself, does not stand in its way, and
  goes first. Each item that was seen on a deleted item, `observed_host_hid`, has both
  that and `host_observed_at` cleared by an `update` of its own whose `changes` hold
  `deleted_with`, the deleted item's HID, as the master seen on a stack is cleared.
- **A replacement** by `POST /items/{hid}/replace` hands what runs on the item that
  leaves to the item that comes: each item not retired that names it as `host_item_hid`
  names the new one, by an `update` of its own whose `changes` hold `replacing`, the HID
  of the replacement, as `new`; one retired keeps the host it was retired on. `hand_over_hosted` false leaves each where it is;
  left out, it is true. Where something is to be handed over and the item that comes may
  not be a host, being of a kind that hosts nothing, retired, or out of the team's hands,
  the replacement is refused, a `422` on `hand_over_hosted`, whose words at the field say
  that the item that comes may not be their host, why, and to leave them where they are
  or choose another item, and whose `detail` says how many run on the item that leaves;
  nothing of it is done. The hand-over is done with the request, as all that a
  replacement changes of either item is: with a `replaced_on` to come, where something
  runs on the item that leaves and `hand_over_hosted` is not false, the replacement is
  refused, a `422` on `replaced_on` that says, as the refusal of `old_item` with a day to
  come does, `today or before: a replacement changes the items on the day it is
  recorded`; its `detail` names `hand_over_hosted`,
  and that of `old_item` the fields given. The words at a field are for a person, and the
  field beside them for the API's reader.
  `observed_host_hid` of what runs on it is left as it is: it is what was seen.
- **Two requests at once.** Retiring an item and naming it as a host each take the one
  writer's place before they look, so the second sees what the first stored: a host
  retired first is refused as the host of a change that comes after, and an item given
  the host first is retired with it.

### The server's own measures

The server keeps its last ten minutes in memory, in steps of five seconds, and reads
from them its health, in one word, from which what it refuses follows (P-262, P-265).
Nothing of it is written anywhere, and it starts empty when the server starts.

In each step it counts every request it answered, the page and its files among them, by
how it was answered: well, with a status below `400`; not taken as asked, `4xx`; failed,
`5xx`, the `503` of a change that waited for another to be stored among them; and as
refused, below. An answer that was not sent to its last byte, cut short, never begun or
given up with its request, is counted as failed. It keeps the shortest, the average and
the longest time of an answer, and the processor time the process used, every thread of
it, as a percentage of one processor: a share that passes 100 where several requests
are in the database at once, since the database works without holding the others up.
A stretch in which nothing was asked is filled, when something next asks, with the
processor time used in it, spread evenly.

**The time of a request** runs from its arrival to the last byte of its answer, less
each wait of the server for a piece of its body (P-368). So what a sender, or the
network, takes to send is in no time. The wait for a turn at the database is in it,
whether the body has come or not. While the server waits for a piece of the body, the
request is in flight, is in neither measure and has no age: a request whose body never
comes makes nothing busy. One given up so is timed to when that wait began. The same
holds for one refused as too large, whose body the server reads and throws away before
it answers.

**What a request is.** Each route of the API is one of four, by the route and not by
its method alone:

| A request | In the measure of time | Refused |
|---|:-:|---|
| Long by nature: everything under `/reports`, with `POST /reports/capacity/try`; `POST /exports`, `POST /exports/all`, `POST /users/export`, and `GET /exports/netops` with `GET /exports/netops/left-out`, which is found by writing the bundle (P-352); the previews, `POST /imports/preview` and `POST /items/bulk-update`, also where one stores a preview of more than a hundred rows for the background work and answers at once, since what it begins is long (P-325); and `POST /kept-answers/check`. Seconds of one say nothing of the server | no | while the health is `very_slow` or `busy` |
| A read: every other `GET` of the API, the pages of lists among them, and the `POST .../query` that asks for a page of a list | yes | while the health is `busy` |
| Kept: `POST /auth/sign-in` and the rest of `/auth`, and every request that stores a change, which is every other `POST`, `PUT`, `PATCH` and `DELETE`, applying a preview among them. A save that takes four seconds is a slow server | yes | never |
| Apart: `/health/live` and `/health/ready`; `GET /about` and `GET /about/load`; `GET /settings`, so that an Admin who set the ceiling too low can set it again; `GET /openapi.json`; and a request that no route answers. They are asked for by the clock. `/health/live` reads no database, and is answered at once. The rest wait for their turn at the database with every other request of the API (P-368) | no | never |

The page itself and its files are not of the API: never refused, and in no measure.

**The two measures** are read over the last `busy_over_seconds`, 30 unless set:

| Measure | What it is | Its ceiling |
|---|---|---|
| `response_ms` | how long requests take: the 95th percentile, in milliseconds, of the time taken by the requests of the measure that came in that time, whatever each took, and of the time waited so far by those still in flight, however long ago they came. With no such request there is no measure. The percentile is one of the times, by the nearest rank from the top: the k-th slowest, where k is five in a hundred of them rounded up, and one at the least. So of twenty or fewer it is the slowest, of twenty-one to forty the second slowest, and of a hundred the fifth: on a quiet server one slow answer is the measure for as long as it is in it, which is what the person who waited for it met. A request is in it from when its time began: it leaves the measure `busy_over_seconds` after that, not after it was answered, so a stall that is over is not read as one that lasts. Those in flight are in it so that a server from which nothing comes back is not taken for an idle one | `busy_response_ms`, 3000 unless set |
| `cpu_percent` | the processor: the processor time the process used in that time, every thread of it, as a percentage of that time on one processor. It is near 100 where the server works without a pause, and passes it where several requests are in the database at once: four at once read about 200. A server that started later than that used nothing before | `busy_cpu_percent`, 95 unless set |

**The health of the server** is one word, for a mark that is green, yellow, orange or
red. It is how long requests take, `measures.response_ms`, against the thirds of its
ceiling, at any count of requests:

| `health` | Where | With the ceiling unless set | `refusing`, where the reads are so, twenty-one of them or more |
|---|---|---|---|
| `good` | the percentile is under a third of `busy_response_ms`, or there is none, no request having come | under 1 second | `nothing` |
| `slow` | from a third to under two thirds | 1 to 2 seconds | `nothing` |
| `very_slow` | from two thirds to the ceiling | 2 to 3 seconds | `long`: what is long by nature, the reports, the exports and the previews |
| `busy` | past the ceiling | over 3 seconds | `reads`: those, and every other read of the API |

**What is refused** is decided by the reads alone, where there is load to shed, and
nothing is refused until orange:

- **The reads alone.** The health is of everything a person meets, a save that was
  slow among it. What is refused is read of the reads, which are what can be refused:
  the same percentile, of the reads that came in the same time with those in flight,
  `measures.reads_ms`, against the same thirds. What is long is refused where it is at
  two thirds of the ceiling or past it, and every read where it is past the ceiling.
  Where changes are slow and reads are quick, as when one long change holds the others
  up, the mark is red and nothing is refused: no read waits for a change, and refusing
  the reads would shed nothing. The health is never better than what is refused says.
- **Twenty-one reads.** How long the reads take refuses only where twenty-one or more
  of them are in the measure, `measures.reads` against `ceiling.fewest_requests`,
  which is the fixed value `busy_fewest_requests`. With fewer, `refusing` is `nothing`
  for time whatever the health says: the mark is orange or red because a person on a
  quiet server met slow pages, and refusing a handful of requests would shed nothing.
  And of twenty the percentile is the slowest of them, one request alone, which never
  refuses a read. A page that shows red with `refusing` at `nothing` says slow, and
  not busy; where `measures.reads` is under `ceiling.fewest_requests` it can say that
  they are too few to be load, and otherwise that the reads are quick.
- **The processor.** Past `busy_cpu_percent` over the same time, the health is
  `very_slow` at the least, whatever the percentile says, and what is long is refused,
  whatever the count of requests. The processor alone never makes it `busy`, and never
  refuses a read.
- **Coming back.** A server that refused its reads refuses what is long, and is
  `very_slow` at the best, until `busy_over_seconds` have passed since it last did, so
  that what is long does not come back in the same moment as the reads. A red that
  refused nothing leaves nothing behind. Nothing else of before is remembered: there
  is no step that time alone brings.
- **`because`** names the measure the health stands on, `response_ms`, `cpu_percent` or
  both, and is empty while it is `good`.
- **A ceiling of 0.** With `busy_response_ms` at 0 nothing is refused for time, and the
  health is said all the same, by the thirds of 3000. With `busy_cpu_percent` at 0 the
  processor is not looked at. With both at 0 nothing is ever refused.

The health is asked when a request of the API arrives, or `GET /about/load` is read,
and is read again once a second at the most, however many requests arrive. Every
answer of the API carries it with what is refused, in one header, as they are when the
answer begins: an answer that is well, a `4xx` and a `503` alike. The request's own
time is counted, so an answer that took four seconds on a quiet server says `busy`
itself, and not only the answer after it: where the time it has taken so far is in a
higher band than the health held in memory, the measures are read again for it, and
otherwise they are not. A request that is refused carries the health and the
`refusing` it was refused by, as its `busy` member has them.

```http
X-Hirdir-Health: busy; refusing=nothing
```

The first word is `health` and the value after `refusing=` is `refusing`, always both
and always in this form, so that a page tells red with nothing refused, which is
slow, from red with reads refused, which is busy. The page's own files carry no such
header. Its value is read from memory, where the two words are kept with the measures
and worked out with them.

**A request that is refused** is answered at once, before it waits for anything and
before who sent it is looked at, so one with no sign-in is answered so as well:

```http
HTTP/1.1 503 Service Unavailable
Content-Type: application/problem+json
Retry-After: 5
X-Hirdir-Health: very_slow; refusing=long

{ "type": "about:blank", "title": "Busy", "status": 503,
  "detail": "server busy. Try again in 5 seconds",
  "errors": [],
  "busy": { "health": "very_slow", "because": ["response_ms"], "refusing": "long",
            "retry_after": 5 } }
```

Nothing of it was done, and it may be sent again after `Retry-After`, 5 seconds, which
`busy.retry_after` repeats. `busy.health` is `very_slow` or `busy`, `busy.because` the
measure the health stands on, and `busy.refusing` what is refused, `long` or `reads`.
The `503` of a change that waited for another to be stored has the same title and no
`busy`. A request that is refused is counted, in `busy` below, and is in neither
measure: its time is in no time of an answer.

The three settings are the Admin's, `PUT /settings/{key}` as any other: `busy_response_ms`,
a whole number of milliseconds from 0 to 600,000; `busy_cpu_percent`, a whole number
from 0 to 100 for each processor of the host, 400 on a host of four, as `accepts` of the
setting says; `busy_over_seconds`, a whole number of seconds from 5 to 300. Each holds
from the moment it is saved, and when the server starts: the server keeps them in
memory, and no request reads the database to learn them. Of two saves at the same
moment the one stored last is the one in force.

**`GET /about/load`** returns the measures, for anyone signed in (P-266). It asks
nothing of the database but who is signed in, is never refused, and is some
kilobytes, so that it can be asked every few seconds:

| Member | What it holds |
|---|---|
| `health`, `because` | `good`, `slow`, `very_slow` or `busy`, as above; and the measure it stands on, `response_ms`, `cpu_percent` or both, empty while it is `good` |
| `refusing` | what is answered `503` Busy: `nothing`, `long` or `reads`. `X-Hirdir-Health` carries it with `health` |
| `ceiling` | the settings in force, `response_ms`, `cpu_percent` and `over_seconds`, and `fewest_requests`, 21, the reads under which nothing is refused for time |
| `measures` | the measures as the ceiling reads them now: `response_ms`, the 95th percentile of the reads and the changes, null with no request, and `requests`, how many it is of, which say the health; `reads_ms` and `reads`, the same of the reads alone, which say what is refused; and `cpu_percent`, which may pass 100 |
| `window_seconds`, `step_seconds` | 600 and 5 |
| `started_at`, `at` | when the server started, and its measures with it; when this was read |
| `totals` | over the window: `requests`, and of them `ok`, `not_accepted`, `failed` and `busy`, those refused; `response_ms` and `cpu_percent`, each with `low`, `average` and `high`; and `bands`. `low`, `average` and `high` of `response_ms` are of every answer but an answer of busy; its `p50`, `p95` and `p99` are of the requests of the measure, the reads and the changes of the API, answered in the window. The times are null where nothing was answered. Those of the processor are of the steps that are whole, the one under way being read only while there is no other, and each may pass 100 |
| `totals.bands` | the requests of the measure answered in the window, counted by how long each took: `bounds_ms`, three bounds in milliseconds, a third of `busy_response_ms`, two thirds of it and the ceiling, `[1000, 2000, 3000]` unless set, and those of 3000 where the setting is 0; and `counts`, four numbers: under the first bound, from it to under the second, from the second to the third, and past the third |
| `in_flight` | `count`, the requests being answered now, this one not counted and those that wait for a piece of their body counted, and `oldest_ms`, the time of the oldest so far, null with none |
| `process` | `memory_bytes`, the memory the server's process holds |
| `host` | `memory_total_bytes`, `memory_used_bytes` and `memory_free_bytes`, free being what a new process could have; `disk_total_bytes` and `disk_free_bytes`, of the disk the inventory is kept on; `processors`; and `load_1m`, the load average of the last minute. Each is null where the host does not say |
| `worker` | whether the background work is being done: `running`, by the process of its own; `not_running`; or `in_process`, by the server itself (P-267) |
| `points` | the steps of the window, the oldest first, as lists side by side, for a graph: `at`, when the first began, and `requests`, `average_ms`, `high_ms`, `p50_ms`, `p95_ms`, `cpu_percent` and `busy`, entry `i` of each being the step that began `i` times `step_seconds` after `at`. There are as many as the server has run steps, 120 at the most, and the last is under way. A step in which nothing was answered has null for its times, one in which nothing of the measure was has null for `p50_ms` and `p95_ms`, and the step under way has null for `cpu_percent` until a second of it has passed. `cpu_percent` may pass 100 |
| `slowest` | the ten slowest requests of the measure answered in the window, the slowest first, those in flight not among them. Each has `at`, when its time began; `method`; `route`, the route as its pattern, `/api/v1/items/{hid}`, and null for a request that no route answers; `ms`, how long its answer took; `status`; `request_id`, as the log has it; and `who`, with `kind`, `hid` and `username` |
| `slowest_long` | the five slowest of what is long by nature, the reports, the exports and the previews, with the same members: kept apart, since they are in no measure |
| `people` | who asked anything of the API in the window, and what each met: `kind`, `hid` and `username`; `requests`, every request, those refused among them; `bands`, its requests of the measure by how long each took, four counts as in `totals.bands`; `slowest_ms`, the longest of them, null with none; `busy`, how many were answered `503` as busy; `failed`, how many failed, `5xx`; and `last_at`, when the last came |

**The slowest, and who met what.** Every signed-in person is one of the team's own and
sees the names of the others, here as elsewhere: the two lists are for whoever reads the
route, so that whoever supports the team sees who is having a bad time of it.

- **What is kept of a request** is its method, its route as the pattern it was declared
  with, its time, its status, its request ID and who asked. The path as it was asked
  and its query are not kept: no identifier and no word of a search.
- **Who asked** is the account the check of the sign-in found, at no cost to the
  request: `kind` is `person`, `service` for a service account, or `agent` for an agent
  (P-316), each listed by its username as any account is. A request that nothing verifiable names an account
  for, a sign-in, a token that did not hold, a request with none, has a `who` of kind
  `unnamed` with null `hid` and `username`, and all of them are counted together in one
  row of `people`.
- **A request that is refused** is refused before anything looks who asks. It is
  counted for an account only where that is known without the database: its session
  token's signature holds, and its account asked something in the last while and is
  remembered. Otherwise, and for a service token always, it is counted in the unnamed
  row.
- **The order of `people`**: whoever had it worst first, by the requests past the
  ceiling and those refused together, then by the slowest time, then by username.
  After the accounts comes the unnamed row, and last a row of kind `others`, where
  more than fifty accounts asked in one step of five seconds or in the window: the
  rest are counted together in it.
- **`bands` of a person** are counted when each request is answered, by the bounds in
  force then; those of the totals are counted anew when they are read.

Every time is in milliseconds and every share of the processor in percent, to a tenth.
A percentile is one of the times themselves, the k-th longest, k being what the
percentile leaves above it in a hundred of them, rounded up, and one at the least: the
same rule as the measure of time. The times of a step are kept up to its
first thousand requests of the measure, two hundred a second; of a step with more, the
percentiles and the bands are of those thousand.

## Filter grammar

One grammar is used by list routes, exports, bulk updates, the CLI and the grid.

```json
{
  "and": [
    { "field": "lifecycle_state", "op": "in", "value": ["Test", "Prod"] },
    { "field": "hostname", "op": "regex", "value": "^site2-sw-(core|dist)-[0-9]+$" },
    { "or": [
        { "field": "catalog.pid", "op": "glob", "value": "C9300*" },
        { "field": "tags", "op": "has", "value": "refresh-2028" }
    ] },
    { "field": "location", "op": "within", "value": "Americas > Central" },
    { "field": "effective.ldos", "op": "lt", "value": "2029-01-01" }
  ]
}
```

| Operator | Applies to | Meaning |
|---|---|---|
| `eq`, `ne` | any | equal, ignoring case for text. `ne` also finds a blank |
| `in` | any | one of a list of at most 1000 |
| `contains`, `prefix` | text | |
| `glob` | text | `*` and `?`. A `ß` is compared as `ss`, and so is two letters of a pattern |
| `regex` | text | bounded; see [architecture.md](architecture.md). Matches anywhere in the value unless anchored with `^` and `$` |
| `lt`, `lte`, `gt`, `gte`, `between` | numbers, dates, times | A time that names no zone is in the application's time zone |
| `empty` | any | `true` for blank, `false` for not blank |
| `has` | tags | carries the tag. `empty` on `tags` finds records with none |
| `within` | a place | at or beneath the named region, site or location, by HID or path. Takes `empty` as well |

Fields are the record's own, plus dotted fields of related records that the route
allows (`catalog.pid`, `catalog.vendor`, `owner.label`, `contract.number`,
`group.name`, `address`, `network.label`) and `effective.<field>` for inherited ones.
`mac_address` and `address` accept any common notation and are normalized before
comparison, and take `contains` and `prefix`, but neither `glob` nor `regex`. So does
`interface`, of an export of `circuit_devices`, which finds a port in any spelling (P-331). On the item list `is_major` and `depth` tell major items from minor ones,
`parent.name` is what the item a minor item is in is known by, `owner.label` is the label
of the owner in force, and `group.name`, `group.type`, `group.hid`, `address` and
`network.label` find an item by any of its current groups and any of its addresses,
and `condition`, `observed_status`, `observed_at` and the derived `health` say how it
is doing. `watch` is `full` or `ping`, how a tool is to watch it (P-389). `location` is where the item is, by the location in force, its own, that of
the item above it or that of its group, and takes
`within` with a region, a site or a location, and `empty`; `planned_location` is
where it is planned to go, in force in the same way, and takes the same two, and
`planned_location.name` is the name of that location, to sort and to find by;
`effective.location_hid` and `effective.planned_location_hid` are those two as
references, `effective.owner_hid` is the owner in force, the item's own, that of the
item above it or that of its group, and `location_hid` and `planned_location_hid` the item's own; `site` and `region` are the
names of its site and of the region the site is in, `site.code` the site's code, and
`location.name` and `location.kind` those of the location; `operator.label` is the label of the operator in force and `operator.contact` the
name of the person behind it, `effective.operator_hid.source` is how the item has it, `own`,
`parent_item`, `device_group`, `location`, `site` or `region`, and
`effective.operator_hid.source_hid` the record it has it from (P-177), `group`, which takes
`within`, the HID or the name of a device group, for the items under it at any depth of
nesting with their minor items, and `empty` for the items under no group (P-181),
`operator.is_open` is true where nobody is, `operator.scope` is `internal` or
`external` as the operator in force is (P-172),
`effective.operator_hid` is that operator, blank for an item that nobody is assigned
to, and `operator_hid` is the item's own. `owner_exception` is true
for an item whose owner in force is outside the team, and `owner_exception_reason` is
that owner's reason; the list of device groups has `owner_exception` too. `covered` is true for an item that a contract covers today, `covered_until` is the
last day its cover runs to, `contract_count` how many contracts cover it today,
`contract.number`, `contract.hid` and `contract.status` find it by a contract that
covers it today, `out_of_service_cover` is true for an item that is out of service
and that a contract still counts, and `out_of_service_contract.number` and
`out_of_service_contract.hid` find it by such a contract, `catalog.vendor_hid` is the
vendor of its model, `purchase_line_hid` the line it arrived on, and
`purchase_line_mismatch` is true where that line is of another model; `do_not_renew` is
the item's own word that its support is not to be renewed, blank where it has its
model's, and `effective.do_not_renew` the flag in force, its own or its model's, blank
for an item that has neither; the list of catalog entries has `do_not_renew` too;
`platform` is the item's own platform, blank where it has its model's,
`effective.platform` the platform in force, its own or its model's, blank for an item
that has neither, and `catalog.platform` its model's; the list of catalog entries has
`platform` too (P-393);
`registration.system` finds an item by
the name of an external system that knows it, by a registration of its own or of a
stack or a cluster it is a member of, and on the list of device groups a group by its
own, one that is `removed` not counting. `registration.status` finds either by the status
of a registration, `removed` among them. Where one AND joins the two, one registration
meets both (P-350): `registration.system:eq:NetWatch registration.status:eq:pending` finds
what waits for NetWatch, and not what NetWatch has and another system does not yet. Two
conditions on the system are two registrations, each with the status that is named.
Conditions that all say `ne`, and `empty:true`, ask it of every registration, as each does
by itself. `registration.own_admin_state` finds either by the state that people set in a
system, `enabled`, `maintenance`, `ping`, `disabled` or `retired` (P-389), and is joined to
`registration.system` as the status is: `registration.system:eq:vakr
registration.own_admin_state:ne:enabled` finds what vakr has and does not have as Active. One
that is `removed` does not count there, unless a status is named too. On the lists of contracts and of agreements, `number`, `starts_on`, `ends_on`,
`annual_cost`, `purchase_reference` and `status` are those of the term in force,
`next_number` and `next_starts_on` those of a term that is still to begin, and
`lapsed` is true where the period has ended and the status still says active. The lists of device groups and
of locations have `location` with `within` too, and the list of sites has `region`. A
device group is found and sorted by `site` and `region` as an item is, and by
`planned_location` with `within`, each by what the group has in force, its own or
that of the group it is nested in; `effective.operator_hid` and `effective.owner_hid`
are the operator and the owner a group has in force, and `operator.label`,
`owner.label` and `owner_exception` go by those. The list of locations has `in_use`, true for a location that is active
with everything it is in, and false for one that can be planned for. A
location is also found by `site.name`, `site.code` and `region.name`, the name of the
region its site is in. On the list of groups, `member.serial_number` finds a stack by the serial
number of any current member. On the list of circuits, `carrier.name` is the name of
its primary carrier, `carriers.vendor_hid` and `carriers.carrier_circuit_id` find it by any
of its carriers, the primary one and those of its segments, and by the ID any of them gives it,
`carriers.side` by the side of any of its segments, `location` by a side at a
location, and takes `within` with a region, a site or a location, `a_location.name` and
`z_location.name` are the names of its two sides, `a_site.name` and `z_site.name` the
names of their sites, `cost_site_hid` is the site it counts at, `cost_site.name` its
name, and `cost_location` the location it counts at, which takes `within` as `location`
does, `groups.name` and `groups.hid` find it by any of its groups, those it was added
to and the network its Z side names, `z_group_hid` is that network and
`z_group.name` its name, `owner.label` and `owner_exception` go
by its owner, `effective.support_weight` is its weight in force,
`effective.down_mbps` and `effective.up_mbps` its rates in force, the port speed where
it gives none, `a_installed_on`, `a_activated_on` and `a_disconnected_on` are the A
side's dates and `z_installed_on`, `z_activated_on` and `z_disconnected_on` the Z
side's own, `effective.z_installed_on`, `effective.z_activated_on` and
`effective.z_disconnected_on` the Z side's in force, its own or the A side's (P-320),
`billed_by` finds it by its primary carrier or a carrier that bills one of
its lines,
`monthly_cost` and `annual_cost` what it costs today, nothing on a day it is not in
service, and `in_service` is true where it is in service today, by the dates of the
side `cost_side` names. A draft is never in service. On the days of its dates, its
`monthly_cost` and `annual_cost` are what it will cost, in a view that includes drafts
and on its own record (P-362). The list of circuit groups has `kind`, `carrier_hid` and
`carrier.name`, a network's carrier, `owner.label` and
`circuits`, how many it has, those added to it and those whose Z side names it, each
once, and `in_service`, `monthly_cost` and `annual_cost` as its
record has them. The lists of regions, sites and locations have
`support_weight`, the place's own, and the list of sites `effective.support_weight`, the
weight a site counts at: its own or `default_site_weight`, raised to
`minimum_site_weight`. The list of sites has `time_zone`, its own, blank where it has the
application's. The list of purchase lines has `catalog.pid_aliases`, the other spellings of
the PID of a line's model. The list of catalog entries has `pid_aliases` and `sys_object_ids`, each
found by any one of its values, and the list of vendors `enterprise_number`; `pid`
compares the PID alone, and no alias (P-351). For a field an item may have several of, `eq` is true when one of them matches, and `ne` and `empty` when none does.
A field that an item may have several of is sorted by the least of them; see [Sorting](#sorting). A field or operator the route does not allow is a `422`. A field the list does not have is refused with the nearest fields it has, at most three: the same name under a related record first, `catalog.type` for `type` on the item list, then the names spelt nearly alike, and none where nothing is near (P-207). Every comparison
of text ignores case, a regular expression included. A field that is a fixed choice,
such as `lifecycle_state`, takes `eq`, `ne`, `in` and `empty` only.

A filter nests at most 8 deep and holds at most 100 conditions, and a value is at most
1000 characters. Its JSON Schema is `contract/filter.schema.json`. A value that the
field could never hold, such as a number with more decimal places than money has or one
written `1_000`, is a `422`.

The short form used by the CLI and by `filter=` in a URL is one condition per
`field:op:value`, joined by AND: `lifecycle_state:in:Test,Prod hostname:prefix:site2-`.
A value runs to the start of the next condition, so it may hold spaces, and the values
of `in` and `between` are separated by commas. A value that itself looks like the start
of a condition, `word:word:`, is refused, because it is nearly always a mistyped
operator. So is one with half a condition after its first word, as `site:eq:Dallas model:like`
or `site:eq:Dallas model:`, and so is a condition with no value, as `site:eq:`: none is
complete (P-397). A word of hex digits, as a MAC or an IPv6 address, is a value and never
such a condition, whatever its first group is: `mac_address:eq:aa:bb:cc:00:53:02`. The JSON form takes any value. `filter=` also takes the JSON form.

### Sorting

`sort` is a list such as `["site", "-effective.ldos"]`, written `sort=site,-effective.ldos`
in a URL. Text sorts without regard to case, blank values come last in either
direction, and rows that tie keep a steady order, so paging never repeats or skips one.
On the item list, `name` filters and sorts by the hostname when the name is blank. A
field the route is not sorted by is a `422`, which names the nearest fields it is sorted
by as a filter does: `location_hid`, `location.name` and `location.kind` for `location`
(P-207).

A list is sorted by any field it is filtered by, with two exceptions. A field that
takes `within` is a place, and a list is sorted by the name of the place and not by
the place: by `location.name`, `planned_location.name`, `site` and `region` on the
lists of items and of device groups, and by `region.name` on the list of sites. The
fields that name the records a record has several of, `group.hid`,
`member.item_hid`, `member.serial_number` and `member.contact_hid`, and on the list of
circuits `carriers.vendor_hid`, `billed_by` and `groups.hid`, have no order.

A field that a record may have several of is sorted by the least of them, in the order
of that value, and a record with none comes last in either direction, as a blank does.
`tags` is sorted by the first label without regard to case, on every list that has
tags; `pid_aliases` and `sys_object_ids` by the first of them as text; `group.name` by
the first name and `group.type` by the first type among the groups of an item;
`network.label` by the first label; and `address` by the lowest address, as an address
and not as text: 192.0.2.9 comes before 192.0.2.10, and every IPv4 address before any
IPv6 one. Filtering by such a field is as it was: by any one of them.

A grid that the server pages is sorted by the server, over the whole list, so every
column of such a grid has a field that it is sorted by (D-132). Where a column shows
what is worked out, the field is sorted by and not filtered by:

| List | Column | `sort` | Sorted by |
|---|---|---|---|
| Items | Groups | `group.name` | the first of its groups, by name |
| Items | Group types | `group.type` | the first type among them |
| Items, device groups | Management address | `mgmt_address` | the primary management address, the IPv4 one before the IPv6 one |
| Items, device groups | Addresses | `address` | the lowest address |
| Items, device groups | Networks | `network.label` | the first label among the networks of its addresses |
| Items | Minor items | `minor_items` | how many are directly in it; an item with none comes last |
| Device groups | Serial number | `serial_number` | the serial number the group reports: of the master that is seen, or else of the one intended |
| Device groups | Health | `health` | the worst first, as an item's is: failed, degraded, unknown, good, and a group that has no health last |
| Device groups | Intended master | `master.name` | the name that item is shown by: its name, or else its hostname, serial number or asset tag |
| Device groups | Master seen | `observed_master.name` | likewise |
| Device groups | Members | `member_count` | the number of current members |
| Contacts | Assigned | `uses` | how many records name it, as the record counts them and `GET /contacts/{hid}/uses` lists them: places, owners, operators, agreements, contracts, vendors and circuits |
| Operators | Given to | `uses` | how many items, groups and places are given it |
| Catalog | Items | `items` | how many items are of that model, as the item list counts them (P-180) |
| Vendors | Also known as | `aliases` | the first alias without regard to case |
| Owners | Primary contact | `primary.name` | the name of that contact |
| Every list with tags | Tags | `tags` | the first label |
| Items | Contracts | `contract.number` | the first number among the contracts that cover it today |
| Items | Still counted under | `out_of_service_contract.number` | the first number among the contracts that still count it while it is out of service |
| Items, device groups | Registered with | `registration.system` | the first name among the systems it is registered with |
| Items, device groups | Registration status | `registration.status` | the first, by the alphabet, of the statuses of its registrations that are not removed |
| Items, device groups | State in the tool | `registration.own_admin_state` | the first, by the alphabet, of the states that people set in the systems it is registered with |
| Agreements | Contracts | `contracts` | how many contracts that are not retired it groups |
| Contracts | Items covered | `covered_items` | how many items it covers today |
| Purchase requests | Lines, Pending | `line_count`, `pending_quantity` | how many lines it has, and how many items are still to come on them |
| Purchase lines | Received, Pending, Of another model | `received_quantity`, `pending_quantity`, `mismatched_items` | the items that name the line, what is left of its quantity, and how many of those items are of another model than the line's |
| External systems | Registrations | `registrations` | how many records are registered with it, those removed not counted |
| External systems | Shows on | `shows_on` | the first of its kinds of record, by name |
| Capacity lines | Units | `units` | `quantity` × `units_each`, and blank on a line that multiplies |
| Circuits | Speed | `port_mbps` | the speed of the port; the rates in force are sorted by `effective.down_mbps` and `effective.up_mbps` |
| Circuits | A side, Z side | `a_location.name`, `z_location.name` | the name of that side's location, a side with none last |
| Circuits | Groups | `groups.name` | the first of its groups, by name |
| Circuit groups | Circuits, Monthly cost, Annual cost | `circuits`, `monthly_cost`, `annual_cost` | how many circuits it has, and what those in service cost today |

`mgmt_address`, `minor_items`, `serial_number` of a group, `health` of a group,
`master.name`, `observed_master.name`, `member_count`, `uses`, `aliases`,
`primary.name`, `contracts` of an agreement, `covered_items`, `line_count`,
`registrations` and `shows_on` are sorted by and not filtered by. An external system is
filtered and sorted by `short_name`, `integration`, `identifies`, `vendor_hid`,
`vendor.name` and `link_template` too. A contract is filtered and sorted
by `agreement_hid` and `agreement.name`, and by `effective.starts_on`,
`effective.ends_on` and the other fields in force that it may have from its agreement. `received_quantity`, `pending_quantity`, `mismatched_items` and `units` are filtered
by as well. A stack is still found by
`member.serial_number`, the serial number of any current member.

The tables that are paged and are no list of records take `sort` in the same form.
Each keeps the order it always had: that is the order with no `sort`, and what settles
the rows that a sort leaves tied.

| Route | `sort` takes | With no `sort` |
|---|---|---|
| `GET /users` | `username`, `display_name`, the name of its contact, `role`, `groups`, `operators`, `notes`, `kind`, `disabled`, `record_status`, `last_sign_in_at` | by username |
| `GET /audit-events` | `at`, `actor_name`, `actor_kind`, `for_name`, `via`, `action`, `record_type`, `record_hid` | newest first |
| `GET /imports` | `created_at`, `file_name`, `entity`, `mode`, `status`, `row_count`, `created`, `updated`, `unchanged`, `unmatched`, `rejected`, `created_by_name`, `rows_done`, `applied`, `stale`, `applied_at` | newest first |
| `GET /imports/{hid}/rows` | `row`, `key`, `outcome`, `applied_outcome` | the order of the file |
| `GET /reports/duplicates` | `address`, `network`, `count`, `holders` | by address and network |
| `GET /device-groups/{hid}/members` | `position`, `item.name`, `item.pid`, `item.serial_number`, `role`, `observed_master`, `joined_on`, `left_on` | the current ones first, by position |
| `GET /items/{hid}/children` | any field the item list is sorted by: `position`, `name`, `catalog.pid`, `serial_number`, `effective.lifecycle_state`, `owner.label`, `location.name` and `minor_items` are the columns of its table | by position and name; since 0.9.27 the name each is shown by, so one known by its serial number alone is no longer after the named ones (P-383 (2)) |
| `GET /items/{hid}/history` | `at`, `actor_name`, `action` | newest first |
| `GET /capacity-records` | `week_of`, `recorded_at`, `active.demand`, `active.supply`, `active.balance`, `active.coverage_pct`, the same four of `with_drafts`, `adjusted`, `note` | the oldest week first |

`role` of a user is the role in force, from the lowest to the highest, and a user with
none comes last; `groups` is the first of the user's groups by name. `key` of a row is
how the row names its record, or else the HID of the record it matched. `holders` of a
duplicate is the first of its holders by name, `network` its label, and `address` is
sorted as an address. `observed_master` puts the member that is seen as master first,
whichever way round. The history of an item is sorted by its events, and the changes
of one event stay together. The balance and the coverage of a record of the capacity
balance are sorted as the record shows them, worked out from its demand and its supply,
and a coverage that is blank, with no demand, comes last. The columns that a page
composes from a list of changes are not sorted by the server: What changed in the
audit trail, and Changes and Reasons of the rows of a preview (D-136).

## Import and export

### Formats

**JSON** has an envelope:

```json
{
  "schema": "hirdir/1",
  "entity": "items",
  "mode": "upsert",
  "records": [
    {
      "vendor": "Cisco",
      "pid": "C9300-48P",
      "serial_number": "FCW0000X001",
      "asset_tag": "AT-000123",
      "name": "site2-sw-access-01",
      "lifecycle_state": "Prod",
      "disposition": "Production",
      "expected_online": true,
      "owner": "Network Engineering",
      "location": "Americas > Central > Site-2 > Building 1 > Room 102",
      "mgmt_address": "192.0.2.10",
      "mgmt_network": "Red",
      "tags": ["refresh-2030"]
    }
  ]
}
```

**CSV** holds the same columns, one header row, UTF-8. Lists are joined with `;`.
The entity and mode are given beside the file, not in it.

```csv
hid,vendor,pid,serial_number,asset_tag,name,lifecycle_state,disposition,expected_online,owner,location,mgmt_address,mgmt_network,tags
,Cisco,C9300-48P,FCW0000X001,AT-000123,site2-sw-access-01,Prod,Production,true,Network Engineering,Americas > Central > Site-2 > Building 1 > Room 102,192.0.2.10,Red,refresh-2030
```

### Columns

A file names its columns as the fields are named on the [data model](data-model.md)
page, with a reference written as people write it: `vendor` and `pid` for a catalog
entry, `owner` for an owner's label. Release 0.3.0 carries the records that exist so
far, 0.4.0 adds networks, addresses, device groups and their members, 0.5.0
regions, sites, locations, contacts, their assignments and the members of owners,
0.6.0 contracts and their coverage, purchase requests and their lines, external
systems and registrations, capacity lines and replacements, 0.7.0 the contacts of
agreements and contracts, the flag not to renew on catalog entries and items, the links
of regions, sites, locations and catalog entries, and the lines that multiply, and 0.8.0
the circuits with their carriers, cost lines, contacts and devices, circuit groups, the
contacts of vendors, and the support weight of a place; 0.9.18 adds the lists of
countries and states (P-321), and 0.9.20 the IDs of records in external systems (P-341).

| Entity · Columns that can be set · Further columns an export can write |
|---|
| **`countries`**<br>**Columns that can be set:** `code`, `name` |
| **`states`**<br>**Columns that can be set:** `country`, `code`, `name` |
| **`tags`**<br>**Columns that can be set:** `label`, `colour`, `description` |
| **`vendors`**<br>**Columns that can be set:** `name`, `aliases`, `enterprise_number`, `notes`, `review_status` |
| **`vendor_contacts`**<br>**Columns that can be set:** `vendor`, `role`, `contact`, `priority` |
| **`catalog_entries`**<br>**Columns that can be set:** `vendor`, `pid`, `pid_aliases`, `sys_object_ids`, `model_name`, `kind`, `type`, `function`, `platform`, `description`, `end_of_sale`, `end_of_sw_support`, `end_of_hw_support`, `ldos`, `est_value`, `support_weight`, `annual_support_cost`, `stack_discount_pct`, `successor_vendor`, `successor_pid`, `do_not_renew`, `links`, `review_status`, `record_status`, `tags`<br>**Further columns an export can write:** `stack_discount_pct_source` |
| **`contacts`**<br>**Columns that can be set:** `name`, `organization`, `email`, `phone`, `phone2`, `notes`, `record_status`, `tags`<br>**Further columns an export can write:** `user`, the username of the user the contact is |
| **`operators`**<br>**Columns that can be set:** `label`, `description`, `colour`, `contact`, `record_status`<br>**Further columns an export can write:** `is_open`, `scope`, and `contact_email`, `contact_phone` and `contact_phone2`, those of its contact |
| **`regions`**<br>**Columns that can be set:** `name`, `parent`, `code`, the shipping set, `operator`, `support_weight`, `links`, `notes`, `record_status`, `tags`<br>**Further columns an export can write:** `path` |
| **`sites`**<br>**Columns that can be set:** `name`, `region`, `code`, the address fields, the shipping set, `operator`, `latitude`, `longitude`, `time_zone`, `support_weight`, `links`, `notes`, `record_status`, `tags`<br>**Further columns an export can write:** `path`, `time_zone_source`, `support_weight_source` |
| **`locations`**<br>**Columns that can be set:** `name`, `site`, `parent`, `code`, `kind`, the address fields, the shipping set, `operator`, `latitude`, `longitude`, `support_weight`, `links`, `notes`, `record_status`, `tags`<br>**Further columns an export can write:** `path` |
| **`contact_assignments`**<br>**Columns that can be set:** `region`, `site`, `location`, `role`, `contact`, `priority`, `stop_inheritance` |
| **`owners`**<br>**Columns that can be set:** `label`, `organization`, `is_external`, `exception_reason`, `record_status`, `tags` |
| **`owner_members`**<br>**Columns that can be set:** `owner`, `contact`, `role`, `priority` |
| **`networks`**<br>**Columns that can be set:** `label`, `kind` |
| **`items`**<br>**Columns that can be set:** `vendor`, `pid`, `serial_number`, `asset_tag`, `name`, `hostname`, `fqdn`, `mac_address`, `parent`, `position`, `host`, `host_group`, `observed_host`, `host_observed_at`, `description`, `comments`, `quantity`, `lifecycle_state`, `disposition`, `expected_online`, `watch`, `state_reason`, `condition`, `observed_status`, `observed_at`, `observed_vendor`, `observed_pid`, `observed_serial_number`, `hardware_observed_at`, `owner`, `operator`, `location`, `planned_location`, `mgmt_address`, `mgmt_ipv4`, `mgmt_ipv6`, `mgmt_network`, `procured_on`, `delivered_on`, `in_service_on`, `warranty_start`, `warranty_end`, `purchase_line`, `est_value`, `support_weight`, `annual_support_cost`, `end_of_sale`, `end_of_sw_support`, `end_of_hw_support`, `ldos`, `do_not_renew`, `platform`, `record_status`, `tags`, and `external_id` and `own_admin_state` with `system` (see [What a tool reports](#what-a-tool-reports))<br>**Further columns an export can write:** `model_name`, `kind`, `type`, `function`, `state_changed_at`, `is_major`, `depth`, `health`, `site` and `region` by their names, `owner_exception` and `owner_exception_reason`, `covered`, `covered_until`, `contract_count` and `contracts`, the numbers of the contracts that cover it today, `out_of_service_contracts`, the numbers of those that still count it while it is out of service, `purchase_line_mismatch`, `review`, the reasons it is to be looked at, `hosted_count`, `hardware_differs`, and a `_source` for each of the fifteen fields that inherit, `do_not_renew_source` and `platform_source` among them |
| **`addresses`**<br>**Columns that can be set:** `item`, `group`, `address`, `network`, `role`, `is_primary`<br>**Further columns an export can write:** `family` |
| **`device_groups`**<br>**Columns that can be set:** `name`, `type`, `hostname`, `fqdn`, `parent`, `owner`, `operator`, `location`, `planned_location`, `managed_as`, `expected_members`, `observed_status`, `observed_at`, `observed_members`, `members_observed_at`, `mgmt_address`, `mgmt_ipv4`, `mgmt_ipv6`, `mgmt_network`, `record_status`, `tags`, and `external_id` and `own_admin_state` with `system`, `observed_master` and `master_observed_at`, which an export writes only when they are asked for by name (see [What a tool reports](#what-a-tool-reports))<br>**Further columns an export can write:** `serial_number`, `members`, `health`, `review` |
| **`device_group_members`**<br>**Columns that can be set:** `group`, `item`, `role`, `position`, `joined_on`, `left_on`, `observed_master`, `master_observed_at`, `made_of`, and `drop_identity`, `disposition` and `expected_online`, which an export writes only when they are asked for by name, and then blank (P-217) |
| **`item_replacements`**<br>**Columns that can be set:** `old_item`, `new_item`, `reason`, `reference`, `replaced_on`, `back_in_service`<br>**Further columns an export can write:** `back_in_service` is of a replacement made before: whether the item that left is in service again (P-352). Leave it blank for a new one, `false` too: a replacement that is made now is rejected with it |
| **`external_systems`**<br>**Columns that can be set:** `name`, `short_name`, `kind`, `integration`, `identifies`, `shows_on`, `vendor`, `link_template`, `url`, `notes`, `record_status` |
| **`registrations`**<br>**Columns that can be set:** `system`, `item`, `group`, `external_id`, `status`, `confirmed_at`<br>**Further columns an export can write:** `own_admin_state`, which only a report of the system sets |
| **`external_ids`**<br>**Columns that can be set:** `system`, `record_type`, `record`, `external_id` |
| **`agreements`**<br>**Columns that can be set:** `name`, `number`, `vendor`, `reseller`, `starts_on`, `ends_on`, `status`, `support_level`, `purchase_reference`, `account_manager`, `support_contact`, `support_url`, `annual_cost`, `notes`, and the term that is still to begin, `next_number`, `next_starts_on`, `next_ends_on`, `next_annual_cost` and `next_purchase_reference`, `record_status`, `tags`<br>**Further columns an export can write:** `contracts` |
| **`contracts`**<br>**Columns that can be set:** `number`, `vendor`, `agreement`, `reseller`, `starts_on`, `ends_on`, `status`, `support_level`, `purchase_reference`, `account_manager`, `support_contact`, `support_url`, `annual_cost`, `notes`, the five `next_` columns of an agreement, `record_status`, `tags`<br>**Further columns an export can write:** `covered_items`, and a `_source` for each of the seven fields a contract may have from its agreement |
| **`contract_contacts`**<br>**Columns that can be set:** `agreement`, `contract`, `vendor`, `role`, `contact`, `priority` |
| **`contract_coverage`**<br>**Columns that can be set:** `contract`, `vendor`, `item`, `starts_on`, `ends_on`, `left_service`<br>**Further columns an export can write:** `in_force`, and `effective_starts_on` and `effective_ends_on`, the dates in force |
| **`purchase_requests`**<br>**Columns that can be set:** `reference`, `requested_on`, `status`, `notes` |
| **`purchase_lines`**<br>**Columns that can be set:** `request`, `line`, `vendor`, `pid`, `part_number`, `description`, `quantity`, `destination_site`, `expected_on`, `notes`<br>**Further columns an export can write:** `tracked`, `received_quantity`, `pending_quantity`, `mismatched_items` |
| **`capacity_lines`**<br>**Columns that can be set:** `side`, `category`, `name`, `effect`, `quantity`, `units_each`, `factor`, `share`, `applies_to`, `annual_cost`, `vendor`, `region`, `site`, `starts_on`, `ends_on`, `notes`, `record_status`<br>**Further columns an export can write:** `units` |
| **`circuit_groups`**<br>**Columns that can be set:** `name`, `kind`, `carrier`, `description`, `owner`, `notes`, `record_status`, `tags`<br>**Further columns an export can write:** `circuits`, `monthly_cost`, `annual_cost` |
| **`circuits`**<br>**Columns that can be set:** `name`, `enterprise_circuit_id`, `description`, `circuit_type`, `port_mbps`, `down_mbps`, `up_mbps`, `a_location`, `a_note`, `z_location`, `z_group`, `z_note`, `cost_side`, `carrier`, `carrier_circuit_id`, `billing_account`, `billing_contract`, `a_installed_on`, `a_activated_on`, `a_disconnected_on`, `z_installed_on`, `z_activated_on`, `z_disconnected_on`, `production`, `support_weight`, `owner`, `groups`, `notes`, `record_status`, `tags`<br>**Further columns an export can write:** `speed`, `monthly_cost`, `annual_cost`, `a_site`, `z_site`, `cost_site`, `owner_exception`, `owner_exception_reason`, `in_service`, `support_weight_source`, `z_installed_on_source`, `z_activated_on_source`, `z_disconnected_on_source` |
| **`circuit_carriers`**<br>**Columns that can be set:** `circuit`, `vendor`, `role`, `side`, `carrier_circuit_id`, `priority`, `notes` |
| **`circuit_costs`**<br>**Columns that can be set:** `circuit`, `description`, `monthly_cost`, `vendor`, `starts_on`, `ends_on`, `notes` |
| **`circuit_contacts`**<br>**Columns that can be set:** `circuit`, `side`, `role`, `contact`, `priority` |
| **`circuit_devices`**<br>**Columns that can be set:** `circuit`, `side`, `item`, `group`, `interface`, `notes` |

The address fields are `address1`, `address2`, `city`, `state`, `postal_code` and
`country`, and the shipping set is the same six with `ship_` before them, and
`ship_instructions`. For a site and a location the shipping set has
`ship_same_as_address` as well, true or false. Since 0.9.18 a row gives `country` and
`state`, and `ship_country` and `ship_state`, as the API takes them: a country by its
code or its name, without regard to case, or as `USA`, `U.S.`, `U.S.A.` or `United
States of America`; a state by its code or its name within the country in force, a
blank country being the United States; and an export writes the codes the place holds,
which load back as nothing to change. A value that no list holds is rejected at its
column, and one held from before is kept until the row changes the state or the country in force
of that set (P-321): see [Countries and states](#countries-and-states).

A row of `countries` gives `code`, the ISO 3166-1 alpha-2 code in any case, and `name`;
a row of `states` gives `country`, its country by its code or its name, `code`, the part
of its ISO 3166-2 code after the hyphen, and `name`. Both are written in the order the
lists are shown, the United States first.

Every entity has `hid` as its first column, and an export can also write `row_version`,
`created_at` and `updated_at`. In CSV, `true` and `false` are written so, `yes`, `no`,
`1` and `0` are read as well, and a list is joined with `;`, but for `observed_members`
of a stack, a list of objects, which is JSON text. In JSON a list is a list, a
truth value is `true` or `false`, and a decimal is text; the words a CSV file may use
are read there too. A number is written with no mark between its thousands: `1_000` is
refused, as `1,000` is, here, in a request and on the command line (P-407).
A time is written as the API gives it, in UTC with `Z`,
`2026-11-14T15:04:05Z` or with its fraction of a second, in both formats and in every
column of a time, `created_at`, `updated_at`, `observed_at` and the rest (since 0.9.17,
P-311: until then with `+00:00`); a time read with another zone is taken in UTC, and one
that names no zone is in the application's time zone, as before.

### Rules

| Subject · Rule |
|---|
| **Entities** Every record type on the data model page, including memberships, coverage, assignments and registrations. Tags are among them. Choices, settings, lifecycle rules and the access records are not carried by files; the lists of countries and states are, since 0.9.18, though they are kept under Choices (P-321) |
| **Sending a file** The file is the body of `POST /imports/preview`, as `text/csv` or `application/json`, with `entity`, `mode` and `file_name` beside it in the URL. A JSON file names its entity and mode in its envelope, and the URL may leave them out; the two must not disagree |
| **Modes** `create` refuses a row that matches an existing record, and names that record as a stale row does: `Example Networks SW-48 SN-1 is the item site2-sw-09 now, and the mode is create`, or for a model `this vendor already has the PID SW-9, and the mode is create` (P-377). `upsert` creates or updates. `update` changes only the records that are there, for every kind of file (P-334). There is no mode that deletes. A file read from a system changes no retired item or device group in any mode (P-363): see [What a tool reports](#what-a-tool-reports) |
| **What is not there, in `update`** A row is `unmatched` where its `hid` names no record, or one that was deleted; where nothing is found by its key; where its key names a record that is not there, as a coverage of an unknown item; and where its `external_id` is that of a record of the other kind, a stack in a file of items, which a note on the row names. It is neither applied nor rejected, and is no error: it holds back neither the apply nor what `complete` marks, and what is registered under its `external_id` is not marked (P-357). Where a row of a file read from a system gives a `hid` that names no record, and another record is registered with the system under its `external_id`, a note on the row names that record, an item or a device group, with its HID, which is the one to give the system (P-358). The note names each where several have the identifier, says which file a record of the other kind goes in, and says that a retired one is brought back first. A registration that is `removed` names none. The job counts such rows in `unmatched`, and names the first ten in `unmatched_first`, each `{row, key, note}`, before the apply and after it. `key` is what the row named: what it is known by, or else its `external_id`, or its `hid`. `GET /imports/{hid}/rows?outcome=unmatched` lists them all, and with `noted=true` those of them that have a note, which may be a few among thousands (P-364). A row that finds several records, or that a rule refuses, is rejected as in any mode. A row that finds a retired item or device group is rejected, whatever it names it by: `the item site2-sw-01 is retired: bring it back first`, and nothing of the record changes (P-363). The reason is on `hid` or on `external_id` where one of them found the record, and on the row where a serial number, an asset tag or a group's name found it. So it is in a plain file and in a file read from a system alike, and also where the row would bring the record back: a record is brought back on its page, by the API, or by a plain file in `upsert`. A bulk edit holds the same word as its mode and is not changed: a record that has gone is rejected there, and a retired one is changed as by the API |
| **Matching** By `hid` when given, otherwise by the entity's key: a country's code, a state's code within its country, a tag's label, a vendor's name or alias, a catalog entry's vendor and PID or an alias of the PID, which does not rename the entry, an owner's label, an operator's label, a network's label, a device group's name, or else, in a file read from an external system alone, the host name of a stack or a cluster that is not retired, where no group has the name and one alone has the host name (P-333). A region is found by its path, which is `parent` and `name`; a site by `region` and `name`; a location by `site`, `parent` and `name`. A contact is found by its email address, and a row with none by a name that one contact alone has, retired or not; of several of one name, such a row is the one that has no email address. An assignment is found by its place, its role and its contact, or as the one that stops inheritance for its place and role; a member of an owner by the owner and the contact. An agreement is found by its name. A contract is found by its number, with `vendor` where two vendors use one number; a contact of an agreement or of a contract by that record, its role and its contact; a coverage by its contract, its item and `starts_on`, or with no `starts_on` the one that is not ended; a purchase request by its reference and a line by its request and `line`; an external system by its name; a registration by its system and its item or group; an ID in an external system by the system and the record; a capacity line by its side and its name; a replacement by the item that left. A contact of a vendor is found by its vendor, its role and its contact; a circuit group by its name; a circuit, and a segment of a circuit, by the rules under "Circuits" below; a cost line by its circuit and its description, a device of a circuit by its circuit and its item or group, and a contact of a circuit by its circuit, its side, its role and its contact. For items, the order on the data model page. An address is found by its item or group, its address and its network; a membership by its group, its item and `joined_on`, or with no `joined_on` the current one. Two rows of one file that name the same record: the second is rejected |
| **An HID no record has** Since 0.9.17 (P-311), a row whose `hid` no record of its table has makes the record with that HID, in `create` and in `upsert`, so that the file of every table, the zip of Export everything among them, loads into an empty inventory with each record as it was and each reference by HID found, an HID that a row of an earlier file made among them. It is rejected, and nothing is made, where a record of any table has that HID, or had it and was deleted or removed, which the audit trail says, with when and by whom: an HID is one record's for good, and a file brings nothing back (the row is loaded without its `hid` to make it anew); where the row's own key finds another record, or the identifier of the file's system does, which it names by its label with its HID, `Core A has the HID ...: give that, or leave the HID out`, so that a file of another inventory does not make a second of what this one has (until 0.9.25 it named the row's own key, also where the identifier had found another record, P-373); and where the text is no HID as the server makes one, a UUID of version 7. A bulk edit changes records that exist, as before. Until 0.9.17 such a row was rejected as naming no record |
| **References** By HID, or by the natural key: vendor name, `vendor` + `pid`, the PID or, where no model of the vendor has that, an alias of it (P-337), owner label, network label, contract number, geographic path, group name. A contact is named by its HID, its email address or a name that one contact alone has, and an export writes the email address when there is one. An item is named by its HID, or by a serial number, an asset tag or a name that one item alone has; an export writes the asset tag when there is one, then the serial number, then the name, and the HID when another item answers to the same text. A name that has the form of an HID is read as one, so an export writes the HID of a record so named |
| **Minor items** `parent` names the item a minor item is in, and `!clear` takes it out. An item that a file creates stands before the minor items the same file puts in it: an export sorted by `depth` writes them so. Rows that change items that exist are worked an item before its minor items, wherever they stand, so that a row with the owner or the state its item would inherit anyway leaves it inheriting, also when the same file changes the item above. A bulk edit is worked in the same order |
| **Management address** An item and a device group have a primary management address of each family. `mgmt_ipv4` and `mgmt_ipv6` set them, and `mgmt_address` takes an address of either family and files it under its own. A value changes the one there is or adds one; `!clear` removes it, and in `mgmt_address` removes both. `mgmt_network` is the label of the network the addresses of the row are under. It is optional: with no such column the network stays as it is, and a new address is in the unlabelled address space. An export writes it where both addresses are under one network, and leaves it blank where they are under two, so that a file loaded back moves neither. A row that names `mgmt_network` and no address is rejected. Every address of a record, these among them, is in the `addresses` entity, so an export writes these columns only when they are asked for by name |
| **A first file** A file of host names, with or without addresses, loads as it is: `hostname` alone makes an item, and loading it again finds each item by its host name and changes nothing. The spellings such a file is likely to use are read as the columns they mean: `ip_address`, `ip` and `mgmt_ip` as `mgmt_address`, `ipv4_address` and `ipv4` as `mgmt_ipv4`, `ipv6_address` and `ipv6` as `mgmt_ipv6` |
| **Places** `location` on an item and on a device group is the path of a location, or its HID, and so is `planned_location` on an item and on a device group, which takes a location that is not in use yet. `parent` of a region is the path of the region it is in, `region` of a site the path of its region, and `site` of a location the path of its site. `parent` of a location is the path of the location it is in, whole or from the site down: `Building 1 > Floor 2`. A row of a location that names its parent whole need not name the site. The regions of one file are worked a region before the regions within it, and the locations likewise, wherever they stand. A row that would move a location to another site is rejected. A step of any of these paths may be the code of its place, and a path may begin at the code of a region or of a site, as the [data model](data-model.md#regions-sites-locations) page says: `S2 > R102` (P-235); the name a row gives a place of its own, in `name`, finds a place by its name alone. A row of an item says where the item is and is going in force, with `location_source` and `planned_location_source`; loaded back, a value that the item has anyway from the item above it or from its group gives the item nothing of its own. |
| **Countries and states** A row of `countries` or of `states` that makes or changes one is an Admin's to apply: for any other role it is rejected in the preview, saying that it needs the admin role, and the apply of a preview that makes or changes one is refused, `403`, to anybody but an Admin, whoever made it. A row that changes nothing is nobody's to refuse, so that a file of every table loads back into the inventory it came from, and an empty inventory, which has the lists from its install, takes the rows of the lists as unchanged. `hirdir admin reset` keeps the lists, as it keeps the choices, and `hirdir admin load-examples` leaves their files out. A row that would change a code an address holds, give the United States another code, or give a state another country is rejected as the API refuses it; a file does not remove. A row is found by its HID, or else by its code, within its country for a state: a row whose HID no record has is the country or the state of its code where the list has one, since every inventory starts with the lists, each with HIDs of its own, so that a file of another inventory finds what this one has, and makes its record with that HID only where none has the code (P-321) |
| **Contacts of a place** A row of `contact_assignments` names one place, in `region`, `site` or `location`, with a `role` and a `contact`. A row with `stop_inheritance` true and no contact is the one that stops inheritance for that place and role. An import does not remove an assignment. In a file of `owner_members` the rows that name a primary are worked first, wherever they stand, so that the first member of an owner is its primary and a change of primary comes out right |
| **Contacts of contracts** A row of `contract_contacts` names one record: an `agreement` by its name, or a `contract` by its number, with `vendor` beside it where two vendors use one number. It names a `role`, `account_manager` or `support_contact`, and a `contact` as any column names one. A row with no `priority` is listed after the others of its record and role. An import does not remove one, and a row does not move one to another record |
| **Not to be renewed** `do_not_renew` of a catalog entry is `true` or `false`, and `!clear` is refused in it (P-381). Until 0.9.26 `!clear` made it `false`. `do_not_renew` of an item is its own word, and `!clear` gives it its model's again; a row that holds the very flag the item has from its model leaves it inheriting, as for every value of the catalog. An export of items in force writes the flag in force with `do_not_renew_source`, and one with `own_values` the item's own. A bulk edit sets it as a file does |
| **Platform** `platform` of a catalog entry is a value of the list `platform`, and `!clear` makes it blank. `platform` of an item is its own, and `!clear` gives it its model's again; a row that holds the very platform the item has from its model leaves it inheriting, as for every value of the catalog. A value that the list does not offer is refused at the column. An export of items in force writes the platform in force with `platform_source`, and one with `own_values` the item's own. A bulk edit sets it as a file does (P-393) |
| **The operator** `operator` on an item, a device group, a region, a site and a location names an operator by its label, and `!clear` returns the record to the operator it has from above. A row that names the operator an item has anyway, from the item above it, its group or its place, leaves it inheriting. The person behind a label is in the file of `operators`, in `contact`: an email address, or a name that one contact alone has, and `!clear` leaves the label open. An import does not retire an operator |
| **An external owner** An item or a group that a row gives to an owner outside the team is marked as an exception by that alone. The reason is the owner's, in `exception_reason` of the file of owners; `owner_exception` and `owner_exception_reason` of an item are written by an export and passed over by an import |
| **Groups** A group is loaded before its members. The groups of one file are worked a group before the groups within it, wherever they stand. A row of members with the role `master` marks the master that is intended, and takes the mark from the member that had it. `observed_master`, true on the row of one member, records on the stack that this member is seen to be master, with `master_observed_at` or else the moment of the change. One file names one intended master and one observed master of a stack at most: a second row that names one is rejected. `made_of`, true on the row of a member, current or not, records on the stack that it was made of this item (P-349), so that an export loaded into an empty inventory keeps it; false clears it where it was this item, and a row that names a second item is rejected. A row that adds a member to a stack may give `drop_identity` true, and a row that adds a member `disposition` and `expected_online`, which mean what they mean on `POST /device-groups/{hid}/members`; the preview notes on each such row what is cleared and what is removed. A row of a membership that is there already is not given them again, and its notes say so (P-217). A row that adds a member to a stack with no `position` takes the lowest free one, and the rows of a file that give a stack's members their positions are worked before those that give none (P-219) |
| **Observation** `observed_status` is `online`, `degraded`, `unreachable` or `present`, and `observed_at` the moment it was seen: left out, the moment of the change, and with no zone named, in the application's time zone. A row that states a status as it is, with no moment, changes nothing, where a person who does so on a page or by a bulk edit has looked again and sets the moment to now. `!clear` in `observed_status` clears both, and a moment is not cleared by itself. In a file read from a system a later moment alone moves with no event (P-350): see [What a tool reports](#what-a-tool-reports). What a preview tells of a row leaves out a moment that the clock will set, since the apply is made later. A site that reads the status of its devices from another tool, or walks its store room, loads the result as a file of `hostname`, `observed_status` and `observed_at`. The hardware that was seen, `hardware_observed_at` and `members_observed_at` follow the same rules (see [The hardware a tool sees](#the-hardware-a-tool-sees)) |
| **Missing references** A vendor or catalog entry that does not exist is created and marked `unreviewed`. Any other missing reference rejects the row. A catalog entry that a file's own later row describes, by its PID or an alias, is created by that row, whatever name of the vendor each row uses: the row is worked first (P-365). A row that names its model by its HID, with no vendor and PID, counts so by the vendor and the PID of that model, read once for the file (P-377). It is then as reviewed as the row says. A row that names as the successor its own model, by its PID or an alias as the row leaves them, is refused, `a model does not replace itself`, and makes no model for the reference (P-365). In the mode `update` a file adds nothing to the catalog: a vendor or a model that is not known rejects the row (P-334) |
| **Blank cells** Leave the stored value alone. In JSON, so does a field that is left out, or one that is empty text |
| **Clearing** The literal `!clear` in a cell, or `null` in JSON, clears the value so that it inherits again. In JSON an empty list clears a list. `'!clear` is the text `!clear`, which is how an export writes a value that is that text (see Export). A field that always has a value has nothing to be cleared to. There `!clear` is refused at that field, in the words of the API's `null` (P-381, P-385 (1)): `true or false` in a yes or no field that does not inherit, and `required` in any other. Such fields are a record's name, label, code or number, and its `record_status`. So are a `priority`, a `role`, a `kind`, a `type`, a `side`, and the `status` of an agreement, a contract, a purchase request and a registration. So are a member's `joined_on`, an item's `quantity` and `watch`, and the columns that say what a record belongs to, such as a site's `region` or the `contract` of a coverage. Until 0.9.26 `!clear` set a default in some of them, such as `false`. Until 0.9.27 a record that is there passed it over in others without a word, such as what a record belongs to. Until round 3 of 0.9.27 some said what a value takes, such as `one of a, z` in a circuit's `cost_side`, where the API's `null` said `must not be blank`. Some columns are refused in the words of a rule of their own, as the API's `null` is. A moment of what was seen says what to clear with it: `give observed_master false, and the moment goes with it`. A site's `latitude` and `longitude` say `give both, or neither`. So it is with a circuit's sides, the place and the contact of a contact assignment, an item's model, lifecycle state, reason and disposition, an owner's `exception_reason`, and a member's `left_on`. What a member, an address, or a contact of a vendor or a circuit belongs to says to remove it and add the other. A clear of a column that the record has no value in is nothing to refuse. Three columns pass a clear over, as a blank. A purchase line's `vendor` and `pid` match its part number to the catalog, and a file leaves a line its model. A replacement's `back_in_service` is read only by a row that makes a replacement. A blank cell leaves the field as it is. A row that makes a record leaves a cleared field out, and the record takes its default. A site has no default region, so a new site's cleared `region` is refused |
| **Characters that cannot be seen** Since 0.9.27 a cell whose text holds one rejects the row at that column, `holds a character that cannot be seen`, where the text is new to the record (P-390). See [Conventions](data-model.md#conventions). So a file of an inventory that holds one from before loads over it unchanged. Loaded into another inventory, each row that would make a record with one is rejected: correct the cell, or leave the row out with `skip_rejected` |
| **Inherited values** An import does not turn an inherited value into an override. Where a field inherits and the record has no value of its own, a cell that holds the very value it inherits leaves it inheriting. That is so for an item and its model, for a catalog entry and the global stack discount, for a row that gives an item another model while still holding the values of the old one, and for a minor item and the owner, the location and the standing of the item above it. It is so too for a major item and `default_item_weight` and for a site and `default_site_weight`, and a row that holds the weight a major item or a site is raised to, by `minimum_item_weight` or `minimum_site_weight`, changes nothing of it, so that an export of weights in force comes back unchanged (P-155). It is so for a site and the setting `time_zone` (P-339). It is so as well for the dates of a circuit's Z side and those of its A side (P-320) |
| **Lifecycle** A row with a different `lifecycle_state` moves the item by a transition, under the rules of moves and never by force, with the row's `state_reason` as the why and its `disposition` and `expected_online` as named. A `state_reason` is taken with a move only. `!clear` in `lifecycle_state` returns a minor item to the standing of the item above it, and is refused for a major item |
| **Retiring** An import does not retire a record that is there. A row that would change `record_status` of a record that is there to `retired`, from `active` or `draft`, is rejected. Since 0.9.17, a row that makes a record may make it retired, where the row gives the record's HID, as every export writes one. This holds in `create` and in `upsert`, for every table whose records have a status (P-311). A file read from a system is the exception: a tool's report makes no retired item or device group. Such a row is rejected at `record_status`, with or without its `external_id` (P-377). A row with no HID that says `retired` is rejected, as before: the keys of a file pass over the retired, so such a row would make a retired twin at each load. A record made retired by a file has one `create` event, which holds `record_status` `retired`. It has no `retire` event and no day of its retirement. The preview shows the row as a `create` of a retired record. Its notes say `makes the record retired`, and the page writes its change `made retired, as the file says: record_status: (blank) → retired`. It keeps every link of its own that a retired record keeps in the app, to records that are retired too: a label its contact, a place the place it is in and its operator, an item its location, its parent, its model, its owner, its operator and the item or the group it runs on, retired with it or gone from the team's hands, a group its parent, its owner, its location and its operator, a circuit its places and its owner, and a capacity line the lines it applies to. What stands on a retired record, which the order of loading puts after it, is taken as the app keeps it on one, where a file made that record retired and it is so still: its addresses, which no other door gives a retired item or group, and memberships of the item that have ended, entered with `left_on`, whatever day it gives; a record retired in the app is given neither by a file (after the review of 0.9.17). The creation of such an address holds `holder_retired`, true, so that a sync reads it as nothing to add. A retired group takes a membership that has ended by any door, as before. A row that makes a membership with a `joined_on` or a `left_on` to come, as an inventory may hold from before 0.9.21, is taken, and asks in its notes for the date to be corrected; a row that gives one to a membership that is there is refused (P-354). A row that makes a circuit retired is taken where its cost side is disconnected on a day to come, as an inventory may hold one from before 0.9.26. Its notes ask for the date to be corrected: `the circuit is retired and disconnected on 2027-03-31, a day to come: correct the date`. A row that changes a retired circuit is held to the API's rule: see [Circuits](#circuits) (P-380). A row of a file that makes a record that is not retired may link it to a retired record, where the app keeps such a link once the other is retired (the owner's answer at the review of 0.9.17). A row that changes a record that is there, and a bulk edit, are held to the API's rules: they make no new link to a retired record. A value the record has already is no new link. A row that makes a record takes these links: an item or a purchase line to its retired model; an item, a group, a circuit or a circuit group to its retired owner; an item, a group or a place to its retired operator; a minor item to a retired major one; a group to a retired group it is within; a person of an owner to the retired owner or contact; an assignment to a retired place or contact; a contact of an agreement, a contract, a vendor or a circuit to a retired contact or record; a part of a circuit, a device of a circuit or a member of a circuit group to a retired circuit, item, group or circuit group; a registration to a retired system or holder; a coverage to a retired contract and, where it has ended, to a retired item; a replacement to a retired item; and a capacity line to a retired place or line. The row says each in its notes, `links to the retired owner Ex Old Team`, which the preview shows. The record is named by its label, as `GET /imports/{hid}/created` names one: a model by its vendor and PID, `links to the retired catalog entry Example Networks SW-48`, and a site or a location by its path (P-373). Until 0.9.25 the note named a model by its PID alone, a place by its name, and an item with no name by its HID. What the app does not keep stays refused: a living item, group, circuit or place in a retired place, a living label on a retired contact, a living item on a retired host, an open membership of a retired item or in a retired group, a living contract in a retired agreement. The API refuses a new link to a retired record, as before. What the app gives no retired record is refused in a file the same way: a label that is not retired on a retired contact, a place or an item that is not retired in a retired place, a membership with no end of a retired item or in a retired group, and an assignment of a retired contact to a place. So the zip of Export everything, its retired records among them, loads whole into an empty inventory, but for one thing: since 0.9.18 the row of a region, a site or a location whose address holds a country or a state that no list holds, which the upgrade to 0.9.18 kept as it was typed, is rejected at that field, as the API refuses the value (the owner's answer of 2026-11-22). A person chooses those values first, from the unlisted addresses, `GET /places/unlisted-addresses`, before an inventory is moved: see [Countries and states](#countries-and-states). A row may bring a retired record back with `active` or `draft`. A row that brings a retired contact or operator back is rejected for anybody but an Admin, and one that brings an operator back onto a contact that is retired is rejected for an Admin too, unless the row takes the contact off, in the preview and in the apply (P-298) |
| **Unknown columns** Reject the file, naming the column. A column that an export writes and nobody can set is not unknown: it is passed over, so any export can be imported back |
| **Preview** `POST /imports/preview` stores the parsed file and returns, per row: `create`, `update` with the changed fields, `unchanged`, `unmatched` in the mode `update`, or `rejected` with reasons. Each change has `field`, `old` and `new`, which is the value as it will be saved, and `as_in_file`, the value in the file where an [input format](#input-formats) writes it in another form, `1 555 010 0124` beside `+1 (555) 010-0124`, and `null` otherwise, so that what an import would tidy is seen before it is applied; a space at either end is no other form. A row whose only difference from the record it matches is what a format writes the same is `unchanged` (P-322). A file that cannot be read at all is refused with a `422`, and nothing is stored. The answer holds the counts and the first hundred rows; `GET /imports/{hid}/rows` pages through all of them, `outcome=rejected` keeps to one kind, and `sort` puts them in another order than that of the file. A file of a hundred rows or fewer is previewed in the request, and answered `201` with the preview. A larger one is read and checked as any file is, then stored as a job that is `previewing`, with its rows, and answered `202` at once with the job and no rows (P-325). The process of the background work takes it up beside the applies, one job at a time in the order they were asked for, works it out on a copy of the database as the request would have, and says how far it has got in `rows_previewed` of `row_count`; the job is then `previewed`, with its counts and its rows, as a preview in the request leaves it, and is applied as any preview is. It is worked as the person who sent the file, whose role is looked at again as it is taken up: a role that is lost ends it `failed`. Nothing of a preview is kept until it ends, so one that the stop of that process cut short is worked again from its first row when the process starts again, and one that an error nobody foresaw ended is `failed`, with the reason and the request ID in `failure`, and is not applied: the file is sent again. While a job is `previewing`, `GET /imports/{hid}` and the list say how far it has got, and `GET /imports/{hid}/rows` and its apply answer `409`. 0.9.24: a job also says how many jobs the background work takes up before it, `ahead`, in the order it takes them: the job being applied, then the previews and the applies that wait, each by when it was asked for. It is counted only while the job waits, `queued`, or `previewing` with no row counted yet. It is 0 where nothing is ahead: the background work has taken the job up, or takes it up next (P-366). 0.9.25: a job also says whether the background work is being done as it is read, `worker`, as `GET /about/load` says it: `running`, `not_running` or `in_process`. A job that waits does so for as long as it is `not_running` (P-374) |
| **Apply** `POST /imports/{hid}/apply` answers at once with `202` and the job, which is `queued`: the request stores it so and applies nothing. The process of the background work takes it up, within a second where nothing is ahead of it, and from then it is `applying`: one job is worked at a time, the previews of more than a hundred rows among them, in the order they were asked for, a preview by when its file was sent and an apply by when it was asked for, and a job waits as `queued` behind another, or for that process to be running. The rows are worked in the order the file needs, which is worked out once for the whole file, from every row of it, as the preview worked it out: so the rows are applied in the order they were previewed in, also where the apply leaves out a row that was rejected or `unmatched` (P-365). They are applied 50 at a time, each batch a transaction of its own with its audit events. Between two batches the one writer's place is let go, so a sign-in or another change waits a fraction of a second at most. A batch never splits the rows that are checked together: the members of one group are one batch, however many they are. `GET /imports/{hid}` answers how far it has got while it works: `rows_done` of `row_count`, `applied` and `stale`, beside the counts of the preview. The job is `applied` once every row has been worked. Each row says what the apply did with it, in `applied_outcome`: `create`, `update` or `unchanged` as previewed, `unmatched` where the preview found no record for it, which is not looked for again, or `stale` or `rejected` with the reasons in `applied_reasons`; it is blank until the row is worked. `GET /imports/{hid}/rows` takes `applied_outcome` to keep to one kind. Of `rows_done`, what is neither `applied`, `stale` nor `unmatched` is `rejected`. A job that stops partway, because of an error nobody foresaw or because the process of the background work stopped, keeps the batches it applied, undoes the one it had not finished, and is `stopped`, with the reason in `failure`; a job that that process finds `applying` as it starts was cut short by its stop, and is `stopped`, and one found `queued`, which nobody had taken up, is applied in its turn. `POST /imports/{hid}/apply` on a stopped job resumes it from the first row it had not applied, and nothing is applied twice. A job that is `queued`, `applying` or `applied` is not applied again: `409`. Nor is a job that is still `previewing`, which is applied once it is `previewed`, nor one that is `failed`: `409`. A job is `failed` where its preview in the background did not end (P-325), or where it is of a release before 0.7.0, which was applied as one transaction and undone |
| **What "changed since" means** Each row is worked again as it was previewed, when its batch comes. A row whose record is not at the version it was previewed at, also when the row was `unchanged`, or that would no longer do what was previewed, with the same changes and the same notes, is not applied: it is `stale`, with the reason, and the rest go on. So is a row that would make a record where what is there now stands in the way, such as a record made since the preview or a spelling given to a model: its reason says what stands in the way, `SW-1-A is an alias of Example Networks SW-1: preview it again` (P-365), at the field of the conflict, `pid_aliases` for an alias the row gives, as a rejected row's reason is (P-377). Where the row's own key finds a record now, the reason names that record: a model in the words that refuse a new model of that PID, as above or `this vendor already has the PID SW-9`, and a record of another kind by its kind and its label, as `GET /imports/{hid}/created` names it, a place by its path: `Example Networks SW-48 SN-1 is the item site2-sw-09 now` (P-373). A row that rests on a stale one, such as a minor item in an item that was not made, is refused in its turn by the rules and is `rejected` with its reason. A stale row is applied by previewing it again |
| **Whose preview** A preview is applied once, by anybody who holds the Inventory role, whoever made it: one person may prepare a file and another look it over and apply it. The job says who made it, and in `applied_by` and `applied_at` who asked for it to be applied, or resumed it, last, and when. The rows are applied as that person, who must still hold the Inventory role when the server comes to them: a job whose person no longer does is `stopped`, and anybody who does may resume it. Anybody who may read the inventory may read it |
| **Rejected rows** By default any rejected row blocks the apply, with a `422`, and the preview stays good. `skip_rejected=true` applies the rest, and each row the preview rejected is then `rejected` at the apply, with the reasons of the preview. A stopped job is resumed as it was begun, and is not asked for `skip_rejected` again |
| **Limits** 20 MB and 100,000 rows per file. A larger file is a `413`. A site may raise the 20 MB in its configuration file and in nginx; see [install.md](install.md#uploads). Behind the packaged nginx a body of more than 20 MB is refused by nginx itself, with a `413` that is nginx's own page and not a problem document |
| **Agreements** `agreement` on a contract is the name of the support agreement it is grouped into, and `!clear` takes it out of one. A row of a contract that holds the very value the contract has from its agreement leaves it inheriting; an export with `own_values` writes only what the contract says of its own |
| **Contracts and coverage** `contract` in a file of coverage is the number of a contract, and `vendor` beside it says which where two vendors use one number. A row covers one item, named as any column names an item. A row with no dates takes the contract's. An import does not remove a coverage: it is ended by a row that gives it `ends_on`. Under one contract an item has one coverage at most with no start of its own, so a row with no `starts_on` is that one; a row that finds one which has ended, and gives it nothing new, says so in its notes, since covering the item again takes a row with the day the new coverage starts. A file of contracts or of agreements holds the record as it is stored: the present term in `number`, `starts_on` and the rest, and a term that is still to begin in the `next_` columns |
| **Purchases** `request` of a line is the reference of its request, and `line` its number there: left out, a new line takes the next. `part_number` and `description` are kept as procurement gave them. A row is matched to a model by its part number, `pid` where the row gives one and `part_number` where it does not, against the PIDs of the catalog, then against their aliases, and then against both without the `=` that ends the part number of a spare, on either side: `PWR-C1-715WAC-P=` finds `PWR-C1-715WAC-P`. Case and surrounding space never count. It is matched among the models of `vendor` where the row names one, and among all models where it does not. One model that answers is the line's. None, a vendor there is not, or two models or more, such as one PID of two vendors, leave a new line not tracked, and its notes in the preview say why, naming the models where there are several. A file of lines makes no vendor and no catalog entry. A row whose part number answers to no one model leaves a line the model it has, and a row that names `pid` and no part number gives a line that it cannot match that PID as its part number. A row that would give a line on which items have arrived another model is rejected: that is corrected by hand, where what becomes of the items is said. A line has a model or a part number, and a row that leaves it neither is rejected. `purchase_line` on an item names the line it arrived on, as `RITM0012345/2`, or by the HID of the line. A file of items with that column is how the serial numbers of a delivery are loaded: each new item is in whatever state its row says, and counts as received on its line. A row that would put more items on a line than its quantity is rejected, and so is one for a line of a request that is a draft or cancelled. A row with no `vendor` and `pid` that names a line takes the line's model, and one that names another model than its line's is rejected. What was received as a count is named for its line, `RITM0012345/2-003`, and a file that names it so gives it its serial number |
| **External systems** A column that names a system, as `system` of a registration does, takes its HID, its name or its short name. A text that is one system's name and another's short name is refused, here and wherever a system is named so, saying to give the HID; an export then writes that system by its HID. `shows_on` holds the kinds of record joined with `;`. `vendor` is a vendor there is. A row that gives a new system no `short_name` has one worked out from its name; the rows that give one are worked first, so that none of theirs is taken. A row that gives `identifies` another value than the system has, or than its kind gives a new one, is an Admin's to apply |
| **Registrations** A row names a `system` and one of `item` and `group`. The system is `registered`: a row with another is rejected on `system`, unless it gives the status `removed` (P-349). A row is not held to where the box shows. A registration is not removed by an import: a row gives it the status `removed` |
| **IDs in external systems** `record_type` of a row is `item`, `device_group`, `region`, `site`, `location`, `circuit`, `circuit_group` or `vendor`, and `record` names the record as a file names one of that kind: a place by its path, an item by its asset tag, serial number or name, a circuit by its enterprise circuit ID or name. An ID is not removed by an import. A row that makes an ID in a system that does not show on the kind is taken, and says in its notes that the ID is kept and not shown, so that the file of an inventory loads into another as it is; the API refuses it |
| **Links** `links` of a region, a site, a location and a catalog entry holds the links of the record in their order, each written `text <url>`, or `<url>` where it has no text, and joined with `;`: `Data sheet <https://www.example.com/c9300.pdf>; <https://www.example.com/c9300-install.html>`. The text of a link runs to its `<`, so it may hold a `;`, and each link ends with its `>`. A JSON file holds the same text. The cell is the whole list: a row that names it changes the links whole, and `!clear` leaves the record none. An export writes them so, and a file carries them out and back unchanged. A link that is not written so, or whose address is not a web address, rejects the row, naming the link |
| **Capacity lines** `effect` is `add`, as it is when left blank, or `multiply`. `applies_to` of a line that multiplies names the staff lines it works on, each by its name, joined with `;`: a line whose name holds a `;` cannot be named there, and is named on its own page or through the API instead. A line that multiplies leaves `quantity` and `units_each` blank, and is worked after the lines of the same file it may apply to, wherever it stands |
| **Replacements** A row of `item_replacements` names the item that left, `old_item`, and the item that took its place, `new_item`, both of which exist. It is matched by its `hid`, or else by its two items and its `replaced_on` (P-241). A row that gives no `replaced_on` is the one replacement of those two items where there is one, and a new one, of today, where there is none; where there are several it is rejected, and asks for the day. A row that matches one changes its `reason` and `reference` alone, and one that would give it another item or another day is rejected. A row that makes one does what a request that says nothing more does: it hands over the old item's memberships, its circuits, what runs on it and its registrations that follow the node. A row that gives `back_in_service`, `true` or `false`, tells of a replacement that was made before, as every row of an export does: what it handed over is in the other files, so it hands over nothing, and the row's notes name what stays with the old item: its groups, its circuits, what runs on it and its registrations. For a replacement that is made now, a row with no HID whose `replaced_on` is blank, today or later, either value is rejected: leave it blank. Its event keeps the value, which a bundle reads (P-352). To a replacement that is there already it changes nothing. An export writes `replaced_on` on every row, so that a file exported loads back and changes nothing, an item replaced twice and two items that swapped places and back among them. Loaded into an inventory that has neither, it is loaded after the items and after the members of groups, and before the registrations: what the file of members shows as handed over is then not handed over a second time, and no registration is handed on that the file of registrations holds |
| **Circuits** A row of `circuits` finds its circuit by `hid`; then by `enterprise_circuit_id`; then by `carrier` with `carrier_circuit_id`, the primary carrier and the ID it gives the circuit, which are the primary carrier's columns, so that an ID a carrier gives a segment of a circuit finds nothing here, and the row is refused for the ID another circuit has; then by a `name` that one circuit alone has among those that are not retired; and is otherwise a new circuit. The first of these that the row gives decides, as for items: a row with an enterprise circuit ID that no circuit has is a new circuit. More than one answer is an error on the row, never a guess. So two circuits of one name with neither an enterprise circuit ID nor a primary carrier's ID cannot be told apart by a file loaded without their HIDs, as two items of one name with neither a serial number nor an asset tag cannot: loaded into an empty inventory, the second row is rejected as naming the record of the first, and such circuits are given an enterprise circuit ID to travel. `down_mbps` and `up_mbps` are the circuit's own, blank being the full rate of the port, and a row that gives the port's rate to a circuit that has none of its own leaves it so. `circuit` in the other files of circuits names one by its HID, its enterprise circuit ID or a name that one circuit alone has, and an export writes the enterprise circuit ID where there is one, then the name, and the HID where another circuit answers to the same name. `a_location` and `z_location` are the path of a location or its HID, and `!clear` leaves a side with no location, which then needs its note. `z_group` is the carrier network the Z side reaches, a circuit group of the kind `network`, by its name or its HID, and `!clear` takes it away; a row that gives the Z side a location and a network is rejected. The A side's dates are `a_installed_on`, `a_activated_on` and `a_disconnected_on`, and the Z side's `z_installed_on`, `z_activated_on` and `z_disconnected_on`, the names of before 0.9.18 being columns no more (P-320). An export writes the Z side's dates in force, with `_source` `own` or `a_side` where sources are asked for, and with `own_values` its own; a row that gives the Z side the very date it has from the A side, on a circuit with none of its own, leaves it reading the A side's, whether that is the A side's date before the row or after it, so that an export of dates in force whose A side's dates are changed, and loaded back, copies no date down to the Z side, as a row that gives an item another model while still holding the old one's values leaves it inheriting (D-65). `groups` names the groups the circuit was added to, joined with `;`, and is the whole list, as `tags` is: the network its Z side names is not among them, so that an export loaded back makes no membership of a Z side. A carrier that is no vendor yet is made one, `unreviewed`. A new circuit with no `cost_side` takes the setting `circuit_cost_side`. A row of `circuit_groups` gives `kind`, `network` or `collection`, `collection` where a new group's row gives none, and `carrier`, a network's carrier, named as a circuit's carrier is, a carrier that is no vendor yet made one; circuit groups load before circuits, so that a circuit's `z_group` finds its network in a file of every table. `side` of a contact of a circuit is blank for one of the carrier's, with the role `account_manager` or `support_contact`, and `a` or `z` for a site contact, with a role of the `contact_role` list. A row of `circuit_carriers` is a segment (P-347), and finds its segment by `hid`; then by `vendor` with `carrier_circuit_id`, the ID that carrier gives it; then by `circuit`, `vendor`, `role` and `side`, where one segment alone has them and either it or the row has no ID, so that a row may bring the ID that was not known. A blank `side` is there neither side, and a blank `vendor` the circuit's primary carrier. A row that finds none makes a segment; one that has the ID of another circuit's, or no ID to tell it from a segment like it, is rejected at `carrier_circuit_id`. With its `hid`, a row may give a segment another carrier. A row of `circuit_devices` whose `interface` spells the same port another way, `GigabitEthernet0/0/1` for `Gi0/0/1`, leaves it as it was typed (P-351). An import removes no segment, cost line, device or contact of a circuit |
| **Load order** countries, states, tags, vendors, catalog entries, contacts, vendor contacts, operators, regions, sites, locations, contact assignments, owners, owner members, networks, external systems, agreements, contracts, contract contacts, purchase requests, purchase lines, device groups, items (parents before children), members, replacements, addresses, coverage, registrations, capacity lines, circuit groups, circuits, circuit carriers, circuit costs, circuit contacts, circuit devices, IDs in external systems. Addresses come after the groups, because a group has addresses too, and the devices of circuits after the items and the groups they name. The groups come before the items since 0.9.17, so that an item that runs on a stack or a cluster finds its host group in a file of every table (P-311): a group names no item. The lists of countries and states come first, before the places whose addresses take them (P-321) |
| **Audit** Each record an import creates or changes has its own audit event, with `via` of `import`, and all of them share the request ID of the apply, in whichever batch they were made; after a resume, the request ID of the resume. The preview is an event on the job, made by the request that sent the file, and so are `apply_started`, `apply_resumed` and `apply_stopped`, the last made by the server, and `apply` at the end, with the counts of what the apply did. A preview in the background ends with one more event on the job, under the request ID of the preview: `previewed`, as the person who sent it, with the counts of what it found, or `preview_failed`, made by the server, with why in `failure` (P-325) |

### Export

`POST /exports` takes an entity, a filter, a sort, a list of columns, a format (`csv` or
`json`) and optionally a list of at most 10,000 HIDs. The response is streamed. `hid`
is always the first column. Inheritable fields export their effective value;
`include_sources=true` adds the `_source` columns, and `own_values=true` exports stored
values instead, which is the form to use for a file that will be imported back.

A place is written as the path of its names. With `place_codes=true` each place is
written the short way, by codes (P-235): a region by its code, a site by its code, and a
location by the code of its site and its own, `S2 > R102`. Where a place has no code,
its names stand in for it, `S2 > Building 1 > Room 102` and `Americas > Central > Site-2
> R102`, and a place whose short way would find another, where a name wins over the
code, is written by its names. That holds for every column that names a place, `path`
among them, and such a file loads back to the same places.

Left out, the columns are the ones that can be set. A column may also be named as a
filter names it: `catalog.pid` is `pid`, `owner.label` is `owner` and `effective.ldos`
is `ldos`. Left out, the sort is the list's own. `include_archived` and
`include_drafts` mean what they mean on a list. Records named by their HIDs are
exported whatever their status, as a bulk edit changes them: what a person selected is
what the file holds. A filter sent beside the HIDs still narrows them; the grid sends
the HIDs alone. A JSON export is the envelope above, so
it can be imported as it is.

A CSV cell that begins with `=`, `+`, `-` or `@` is written with a leading apostrophe so
a spreadsheet does not run it as a formula. Import removes that apostrophe again. A
value that itself begins with an apostrophe before such a character is written with one
more, so that it comes back as it was.

A stored text that is the very mark that clears, `!clear`, is a value and not the mark:
an export writes it `'!clear`, in CSV and in JSON alike, and an import reads `'!clear`
as the text `!clear`, so that it loads back and clears nothing. A value that is the mark
behind apostrophes of its own is written with one more, as above: `'!clear` is written
`''!clear` and comes back as `'!clear`. A JSON file guards nothing else, since it runs no
formula. A cell or a value that is `!clear` alone clears, as before.

Device groups export `serial_number`, which for a stack is that of the master seen or
else of the one intended, `members`, the number of current ones, and `health`. None
of them can be set.

Every template in `examples/` is produced by exporting the seeded example database, so
the templates can never drift from the importer. `make examples` writes them, and a
test fails when they are out of date.

Since 0.9.13 every table that a file is taken for is exported from one place (P-286).
`GET /exports/tables`, for every role, lists them in the order in which their files
are loaded, each with `entity`, the name an import and an export know it by; `label`;
`file`, the name its file has in `examples/` without the extension; `count`, how many
records the table holds, the retired and the drafts among them, each table counted
once; and `columns`, the columns of its file, those an import reads, in their order,
which are the header row an export writes when it is not asked for other columns.
`POST /exports` of a table that holds nothing gives the header row and no more as CSV,
which is the template of its import, and the envelope with no rows as JSON.

`POST /exports/all`, for every role, takes `format`, `csv` or `json`, and answers one
zip, `Example-Inventory-all-csv-20261120T101500-0500.zip`, named as any download is: a
file to each table, named as `examples/` names it, `countries.csv` to `circuit-devices.csv`,
in the order of loading, each the export of the whole table in the form that loads
back, the stored values and the retired and the drafts included, the items by depth so
that an item stands before the minor items in it, and the replacements in the order they
were made. Each file is written as it is read,
a piece at a time, and the zip goes out as it is written; the tables are read one
after another, each in statements of its own, so an export of everything taken while
somebody is changing records holds each table as it was when it was read. The users
are not in it. It changes nothing, and it is audited, as the export of one table is
not: an event `export` of the record type `inventory`, with no record, that holds the
name of the file, the `format` and how many `tables`, so that the trail says who took
the whole inventory out and when. The event is stored before the first piece of the
file is sent. An export is no change of the inventory, and no kept answer is worked
out again for one.

`POST /exports` with `whole` gives one table as the zip holds it: the whole table in the
form that loads back, its stored values, the retired and the drafts among them, the
items with each before the minor items in it. A whole table is the same for whoever
asks: a filter, a sort, columns, HIDs, `include_sources` and `place_codes` beside it are
refused with a `422` on `whole`. The Import page and Geography ask for a table so, and
hold no copy of what whole means.

What is exported loads back. The file of any table, as `POST /exports` gives it with
`whole`, previewed as an import into the
inventory it came from, changes nothing: every row is `unchanged` and none is
rejected, in both formats, for every table. A test holds it over all of them.

`POST /users/export`, for an Admin, answers the users as CSV (P-288),
`Example-Inventory-users-20261120T101500-0500.csv`: a row to each user, by username,
with `username`, `name`, `email`, `phone`, `phone2`, the contact's, blank for a user
with no contact, `role`, the role in force, what the account can do, granted to the
user or to a group it is in, blank where it has none, and of an agent the lower of its
own and its person's, as `role_in_force` of `GET /users` answers it, blank where its
person cannot answer for it (P-316), `groups`, by name, `operators`, the labels of those behind
which its contact stands and that are not retired, `kind`, `person`, `service` or
`agent`, `answerable`, the username of the person answerable for an agent and blank for
the others (P-316), `state`, `enabled` or `disabled`, `record_status`, `active` or `retired` (P-296), the
retired accounts being left out unless `retired=yes` or `retired=only` is in the
address, as on `GET /users`, `last_sign_in_at`, in UTC in the form the API gives
it, `2026-11-20T15:04:05.123456Z`, and `notes`; several
groups or operators stand in one cell, separated by `;` as the other files separate
several values, and a cell that begins with `=`, `+`, `-` or `@` is guarded as theirs
are. So that a cell of groups is read as it was written, the name of a user group holds
no semicolon, as a tag's label and an operator's do not: `POST /user-groups` and a
rename by `PATCH /user-groups/{hid}` refuse one with a `422` on `name`, and a group
that holds one from before 0.9.13 keeps its name until it is renamed. It holds no access code, no token and no hash of either, and no column beyond
these fourteen. It is audited: an event `export` of the record type `user`, with no
record of its own, whose `changes` hold `file_name` and `users`, how many rows the
file holds; like a sign-in, it leaves every kept answer good. No file makes or changes
a user.

### The bundle for other tools

Since 0.9.20 hirdir writes what it shares with other tools as one JSON file, a **bundle**
(P-346, P-352). Its format is not hirdir's own. It is the one the projects share, the
exchange contract of
[netops-contract](https://github.com/robert-patrick-texas/netops-contract), so a tool
that reads it depends on the version of the format and not on the version of hirdir. See
[Integrations](integrations.md#how-data-moves).

| Route | What it answers |
|---|---|
| `GET /exports/netops` | The bundle, streamed, as an attachment: `Example-Inventory-netops-20261212T101500-0500.json` |
| `GET /exports/netops?audience=vakr` | The bundle written for one external system, `Example-Inventory-netops-vakr-20261212T101500-0500.json`. The system is named by its HID, its name or its short name |
| `GET /exports/netops/left-out`, with the same `audience` | `{"items": [{"entity", "hid", "label", "reason"}]}`: what the bundle leaves out that a person might look for in it, and why |

Every role may ask for them, so the service account of a tool needs View-only. An
`audience` that names no system, a retired one, one whose `integration` is not
`registered`, or one with no short name, is refused with a `422` on `audience`. Neither
route is audited: a bundle holds nothing that a View-only account may not read, a tool
asks for it every few minutes, and `last_used_at` of the account's token says when it
last did.

A server writes four bundles at once. A tool needs one at a time. A fifth is answered
`503`, with the title `Busy` and `Retry-After`, as a busy server answers, and the tool
asks again a few seconds later. A bundle holds a connection to the database until its
reader has all of it, so without this limit readers that stall could hold every one. What
the answer held is given back as a reader goes away, as it is for `POST /exports` and
`POST /exports/all`.

A bundle is always a full one, `mode` `full`. It is read as of one moment, so that each
reference in it resolves whatever is changed meanwhile, and it goes out as it is
written. One that was cut off is no JSON, so a reader refuses it. It holds no
credential, person, contact, contract or cost, and no description, comment or note of a
record.

**The keys.** The `id` of each record is its HID, given again as `hid`, and every
reference is by `id`. `registrations` gives the status, the tool's own ID and the moment
it last confirmed the record, for each registered system; `external_ids` gives the IDs
alone, those that a person entered for a place or a circuit among them. A system is
called by its short name.

**What it holds with no audience.** Every region, site and location that is active, and
every active operator, device group, circuit and carrier network. Its devices are what
hirdir counts as [managed nodes](data-model.md#counting-and-weight), by the settings
`count_kinds` and `count_states`, and whatever is registered with a system, its box not
cleared. So an Admin who changes one of those two settings changes what the other tools
get. An item that was replaced, and has not been moved yet, is counted and is not a
device: what took its place is (see `replaced` below). A draft is not
in it, but for a draft place that an active record is at, which is sent as a `draft`,
and a draft model that a device of it names, which the catalog holds (below).

**What it holds for one system.** The items and device groups registered with that
system, whatever the settings say, those whose box was cleared included, each with its
status. With them come the circuits that land on them and the places, operators and
carrier networks that all of those name. The device at the far side of a circuit is left
out where the system is not told of it, and its place stays. No other system's
registrations or IDs are in it.

**The catalog.** Every bundle, whole or for one system, holds `vendors` and
`catalog_entries`: the whole catalog, by which a tool recognizes a model. Which vendors and
models go in, and their fields, are in
[One catalog for the three](integrations.md#one-catalog-for-the-three) (P-391).

| In hirdir | In the bundle |
|---|---|
| An item that stands alone | a device, `form` `single` |
| A stack, or a cluster managed as `one` | one device, `form` `stack` or `cluster`, and a device group with the same `id`, whose `members` are its units |
| A cluster managed as `members` | a device group; each member is a device, `form` `cluster_member`, with the cluster in `group_id` |
| A cluster managed as `members_and_cluster` | the same, and the cluster is a device as well |
| A stack in such a cluster | one device, with the cluster in `group_id` |
| A stack whose members are all in a cluster managed as `one` | a device group with no `members`: the cluster is the device, and its units are theirs |
| A stack with some of its members in such a cluster | two devices, as hirdir counts them. A member that is in both is a unit of the cluster alone |
| A controller domain, a custom group | a device group. Its members are devices by themselves, and the format has no place to say that they are its members, nor for groups within groups |
| A minor item, a draft, an item Released or Archived, a retired record | no device |

**A device** has its name in force, and the location and the operator in force for it,
with the site of that location. A group that has no location is where all its members
are, or at the one site they share, and is looked after by the operator of that place.
A stack has the serial number and the model of the master that is seen, else of the one
that is meant, and a cluster those of its active member. `admin_state` is worked out as
[Integrations](integrations.md#what-is-seen-and-what-is-not-known) says; a group's is
that of its most watched member, `enabled` before `maintenance` before `ping` before
`disabled`. It is left out where hirdir has no lifecycle state to say it from.

**One address is marked `primary`.** hirdir has a primary management address of each
family, and the format has one for a device: where there are two, the IPv4 one is
marked, and the IPv6 one is sent second and not marked. A cluster with no management
address of its own is sent with the `virtual` address its members share.

**A circuit** has its own rates, and a blank one is the speed of the port. It names its
primary carrier alone: the carriers of its segments stay in hirdir (P-347). Each side has
the place it reaches, the carrier network, its note, and the devices it lands on, each
with the interface as it was typed. An optic, a module or a member of a stack is sent as
the device it belongs to, and two that come to one device are sent once. A group that is
no device, such as a pair of routers, is sent as its members, with no interface, since
which of them has the port is not known.

**What has ended** is in `tombstones`, each with the `entity`, the `id`, `retired_at` and
a `reason`. A record that is missing from a bundle is not reported, and is never read as
deleted or down. A key is a record or a tombstone, never both, and a tombstone is sent
for good.

| `reason` | What ended |
|---|---|
| `retired` | a record that is retired, and an item that is Released or Archived |
| `replaced` | an item that another took the place of, and the switch a stack was made of. `replaced_by` is what came, which lists in `replaces` the HID of the item that left and of those it had replaced, the newest first |
| `merged` | an item that is a member of a stack now, or of a cluster managed as one, and a stack that such a cluster took in, each with the group in `replaced_by`. With no audience it is said of every such member, also of one that never stood alone: a reader passes over an `id` it never had |
| `deleted` | an item or a group that an Admin deleted as a mistake |
| `not_shared` | for one system: a record whose registration was removed as a mistake, or that is no device any more, and a circuit that no longer lands on one of its devices, also where the device left the group that the circuit lands on. With no audience: a site that lost its code, with the locations at it, and what was a device and is none now: an item installed in another, one that is a draft again or no longer counts, a cluster changed to `members`, and a stack or a cluster with no member that counts |

**When an item is `replaced`.** An item is ended by its replacement once what took its
place is a device, or is a unit of one, such as a member of a stack. Until then the old
one stays the device, and `replaces` waits with it: while the new one is Purchased or
Delivered, while it is a draft, and while the day of the replacement is to come. Once
ended, the old one stays ended whatever becomes of the new one: it joins a stack, is
retired, is Released or is installed in another item. `replaced_by` names the new one all
the same, also where it is no device now. One thing undoes the end: the new one has left,
nothing else came, and the old one is still expected online. Then the old one is a device
again, or a unit again of the group it is in.

For one system the new one is the device as soon as it has the registration, which the
replacement handed on to it. A replacement within a stack ends no device: the stack is
the device before it and after.

**When an item is back.** An item that was replaced is a device again in two cases:
- it takes a place itself in a later replacement;
- it is put into service, moved and expected online, on a later day than the day it was
  replaced, or on that day once the replacement had been entered. It stays a device
  through what follows, such as a maintenance. The moment an item was entered is no such
  move, whatever the state it was entered in.

For one system, an item is back while it is registered with that system. A file of
replacements says the second case in `back_in_service`, since no file holds the history
of an item. So an inventory that is exported and loaded shares what it shared before.

**One ID, one device.** Where two records have one ID in a system, one of them `removed`,
the one that goes on is sent with it and the other's registration is not.

**What goes missing with no word.** A few things end in hirdir in ways that neither the
record nor the audit trail tells of cheaply. They are not in the next bundle and have no
tombstone: what is no device any more because an Admin changed `count_kinds` or
`count_states`, because its model was given another kind, or because the system that it
was registered with was retired; a draft place that nothing is at any more; and, for one
system, a cluster, a place or an operator that came along with a device and is named by
none now. A reader keeps what it had.

**What is left out, and named.** A site with no code is not shared, since its code is
what a site is matched by at first. What is at it is sent with no site. Every such site
that is not retired is named, a draft among them, and so is one from before 0.9.20 whose
code holds a line break. For one system, the sites are those that its records are at, and
each record that is registered with it, its box not cleared, and is no device is named as
well, with why: a part of another item, a member of a stack, a draft, a stack that a
cluster took in, a cluster managed as its members, a controller domain, a custom group.

`updated_at` is when the record itself was last changed. A change of its addresses, its
place in force or its registrations does not move it, so a reader does not pass a record
over by it. `cursor` is left out until hirdir writes bundles of changes (P-223).

### The records an import made

`GET /imports/{hid}/created`, which every role reads that reads imports, lists the
records an import made, one row of the file each, in the order of the file, and is
paged with `limit` and `offset` as the rows of an import are (P-234):

```json
{ "total": 40, "limit": 100, "offset": 0,
  "items": [ { "row": 1, "record_type": "item", "record_hid": "0193a1f4-...",
               "label": "site2-sw-access-01", "state": "retired" } ],
  "also": [ { "record_type": "catalog_entry", "record_hid": "0193a1f9-...",
              "label": "Cisco C9300-48P", "state": "active" } ] }
```

`record_type` is the kind of record, as the audit trail names it, `label` what it is
known by now, as `POST /items/retire` gives it, and for one that was deleted what it was
known by then. An item is known by the first it has of its name, its host name, its
serial number and its asset tag; a place by its path; a model by its vendor and PID; a
circuit by its enterprise circuit ID or else its name; and any other by its name, label,
number, reference, title or address. A stale row of an import names a record by the same
label (P-373). So does every message that names a circuit: since 0.9.25 a refusal of a
circuit group and a replacement that would hand a circuit on name it so too, where they
gave its name alone. `state` is what it is now: `active`, `draft`, `retired` or `deleted`; a
record with no status of its own, a tag, a network, an address or a membership, is
`active` while it stands. `also` lists, after them and whole, the vendors and the
catalog entries that the import made only because a row named them and that no row of
it described. Nothing new is stored: a row that made a record keeps its HID, and the
audit trail the request that made the others. A preview that was not applied made
nothing, and lists none. A bulk edit makes no item, so its `items` are none, and its
`also` lists the models it made where it gave items one that the catalog had not.

### Bulk edit

`POST /items/bulk-update` takes the rows, as a filter or as a list of at most 10,000
HIDs, and the change: `set`, which names columns of an import and their new values,
with `null` to clear one, and `add_tags` and `remove_tags`, and `register_with` and
`unregister_from`, the external systems whose box is selected and cleared. The fields that tell one
item from another cannot be set on more than one item at once: `serial_number`,
`asset_tag`, `mac_address`, `name`, `hostname`, `fqdn` and `mgmt_address`. `location`
and `owner` are set on many at once like any other column. A change that names a single
item by its HID may set them. A filter leaves out what a list leaves out, unless
`include_archived` or `include_drafts` says otherwise; items named by their HIDs are
changed whatever their status. One bulk edit changes at most 100,000 items, and more is
a `413`.

The answer is a preview of the same kind as an import's, with before and after for each
row, and it is stored in the same way. A bulk edit of a hundred items or fewer is
previewed in the request and answered `201`; one of more is previewed in the background
as a file of as many rows is (P-325): it is answered `202` at once with the job,
`previewing` and with no rows, which `GET /imports/{hid}` follows, `rows_previewed` of
`row_count`, until it is `previewed`. What is sent is checked first, and a change that
cannot be made is refused at once, with nothing stored. The tags it adds and takes off
are put to each item's tags as they stand when it is previewed, in the request or in
the background, so that a tag somebody put on or took off while it waited is left as
they left it, and the preview shows the item's tags as they are then.

`register_with` and `unregister_from` each name at most 100 external systems by their HIDs
(P-349). A system that is not there, one to register with that is retired or is not
`registered`, and one named in both are refused at once, a `422` on the field. An item
that has no registration with the system, or one that has ended, becomes `pending`; one
that is registered already is left as it is, whatever its status. A row where a system
shows no box is rejected, on `register_with`, with why: a minor item, a member of a stack.
Clearing is never rejected. A row says what it changes as `registrations`, the names of
the systems the item is registered with, before and after.
`POST /items/bulk-update/{hid}/apply` applies it under the same rules: in the
background, 50 items at a time, once, by anybody who holds the Inventory role, with
`202` at once and the job, which `GET /imports/{hid}` follows. An item that has been changed since the preview is left as it is, and its row
is `stale`. A second person who bulk-edits rows that the first has just changed is told
which, and nothing of their change overwrites the first; the items nobody changed are
changed.

### Registering several device groups

`POST /device-groups/registrations` selects and clears the boxes of external systems on
several device groups in one request, with no preview (P-349):

```json
{ "groups": [ { "hid": "0193a1f4-..." }, { "hid": "0193a1f5-..." } ],
  "register_with": [ "0193a200-..." ], "unregister_from": [] }
```

It takes up to 1,000 groups, and needs the Inventory role. Each group goes by itself, as
`POST /device-groups/retire` retires each: one that is refused leaves the others as they
went. The answer, a `200`, names every group:

```json
{ "changed": [ { "hid": "0193a1f4-...", "label": "site2-sw-core", "systems": [ "0193a200-..." ] } ],
  "already": [ { "hid": "0193a1f5-...", "label": "site3-sw-core" } ],
  "refused": [ { "hid": "0193a1f6-...", "label": "site2-gateways",
                 "detail": "a custom group is no device of its own: register its members" } ],
  "missing": [] }
```

`changed` are the groups it registered with a system or took from one, each with those of
the systems that it did not stand so with before, by HID; `already` those
that stood so before it, `refused` those that a system shows no box on, or that are
retired, each with why and with nothing of it changed, and `missing` each HID that names
no group. The systems are checked as a bulk edit checks them. Each registration
that is made or changed has an audit event of its own.

### Fixing a wrong import

A file that was wrong is put right in the way that fits what was wrong (P-234). Each
way is the Inventory role's, but deleting, which is an Admin's.

**Before it is applied.** A preview changes nothing, and is applied only when asked.
Its counts say what the file would do: a file meant to change records that are there,
whose rows come out `create`, names them otherwise than the inventory knows them, by
another serial number, another PID, or no HID; a file meant to add records, whose rows
come out `update` or `unchanged`, names records that are there. Each row says how it
names its record, in `key`, what it would change, and in `notes` what else it brings
about, such as a catalog entry made for a model nobody has entered. A preview that is
wrong is left unapplied, and the file corrected and previewed again.

**Wrong values on the right records.** Export the records with their HIDs and
`own_values`, for an import the HIDs that `GET /imports/{hid}/created` lists, or the rows
selected in a list; correct the values in the file and import it back. Each row finds its
record by its HID and changes what was corrected, and nothing else. Or change them by a
bulk edit, `POST /items/bulk-update` or `hirdir items set`, which sets one value on many
items at once after a preview: a place, an owner, a state, and a model too, by `vendor`
and `pid`, which gives every item of the rows another model, made `unreviewed` where
the catalog has none. What tells one item from another, a serial number, an asset tag,
a name or a host name, is not set on several at once, and is corrected by the file
with HIDs.

**The kind of a model.** Whether a model is a switch or a router is its catalog
entry's, in `type`, beside `kind` and the rest of what is true of every item of it, and
each item reads it from there. One change of the catalog entry, on its page, by `PATCH
/catalog-entries/{hid}` or by a file of `catalog_entries`, changes it for every item of
the model at once, and no item is written to.

**Records that should never have been.** `GET /imports/{hid}/created`, and `hirdir
imports created`, list what an import made, each with what it is now. The Inventory
role retires those that should never have been, by `POST /items/retire` and `POST
/device-groups/retire` or `hirdir items retire`: they leave the lists and the counts,
stay found by their HIDs, and are brought back with `PATCH`. An Admin deletes them, by
`POST /items/delete` and `POST /device-groups/delete` with a reason or `hirdir items
delete --reason`, after a dry run that says which would go and what stands in the way
of the others. The vendors and catalog entries that it lists in `also` are `unreviewed`
and stay: a catalog entry that nobody needs is retired on its page, and nothing deletes
a vendor.

**A second, corrected file.** While the first file's records are only retired, a
corrected file meets them by the rules of "Identity and matching" on the
[data model](data-model.md#identity-and-matching) page. A row with the vendor, the PID
and the serial number of a retired item, or with its asset tag alone, is that item, and
changes it, which stays retired unless the row gives `record_status` `active`. A row with
another PID and the same serial number is a new item, and so is a row with a name or a
host name alone, since neither finds a retired item. A row that would make a new item
with the asset tag of a retired one is rejected, as the tag is that item's. So either
the second file names the first set by their HIDs, corrects them and brings them back,
or an Admin deletes the first set before the second file is applied, which then makes
every record anew: a record that was deleted is found by no file, and its serial number
and asset tag are free.

### What a tool reports

A file of items, or of device groups (P-333), may be what an external system reports: a
monitoring system, a hypervisor's manager, a discovery tool (P-248). "What a tool
reports" under
`external_systems` on the [data model](data-model.md#external_systems-and-registrations)
page says the rules, and this says how a file carries them.

- **`system`**, on `POST /imports/preview` beside `entity` and `mode`, names the external
  system the file was read from, by its HID or its name; one that is not there, or is
  retired, is refused, a `422` on `system`, and so is one that is not `registered` where
  the file registers what it names, by an `external_id` in a row or by `complete` (P-349).
  Only a file of `items` and one of
  `device_groups` take it, and what is said here of an item is so of a group. The job
  answers `system_hid`, `system`, as a registration names it, `complete` and
  `not_reported`.
- **`external_id`** is a column of the items file and of the device groups file: that
  system's identifier of the row's item. A row that gives one is matched first by it,
  before the vendor, PID and serial
  number, the asset tag and the name: the item registered with the system under that
  identifier, whatever its name or its host is now. Where that item is retired the row
  is rejected, on `external_id`, naming it: `the item site2-vm-app01 is retired: bring it
  back first, or remove its registration so that the row makes a new record`. In the mode
  `update`, which makes nothing, the words end at `first` (P-363). A row of such a file
  that finds a retired item by its `hid`, a serial number, an asset tag or a name is
  rejected too, in every mode, since a tool's report changes no retired record: in
  `update` and `upsert` with the same words, ending at `first`, on `hid` or on the row as
  a whole; in `create` as a record that exists already (P-363). Nothing of the retired
  item changes, its registration and
  `confirmed_at` included, and a `complete` file marks nothing while such a row stands,
  as with any rejected row. Where none is, the row is
  matched as any row, and the item it finds or makes is registered with the system under
  the identifier in the same change, or its registration given the identifier where it
  had none. Two errors reject the row, each on `external_id`, however the row found its
  item, by its `hid`, by the identifier or by any other rule: an identifier that another
  item is registered with the system under, and an item that the system knows under
  another identifier. The first names that item, in the words of the note for a group
  below: `the item site2-sw-01 is registered with the system under this`. Where a mistake
  gave two items the identifier, it names both: `the item site2-sw-01 and the item
  site2-sw-02 are registered ...`. Until 0.9.25 it said `another item, site2-sw-01, is
  registered ...`, of the first alone (P-373). An identifier
  that is live on a device group rejects the row too,
  naming the group; in the mode `update` the row is `unmatched` in place of that, with a
  note that names the group and the file it goes in, and nothing of it is applied. A
  retired group is named so, and is brought back first: `the retired device group
  site2-core is registered with the system under this: bring it back first. What the
  system reports of it goes in a file of device groups` (P-364). A file
  of device groups is held to the same where the identifier is an item's. A row matched or registered so
  makes its registration `registered`, with `confirmed_at` the moment it is applied. A
  row that makes the registration, or brings it back from `not_reported` or
  `pending`, is an `update` (or a `create` with its item), and its `changes` say so as
  `registration`, the status it had, or `null` where it had none, to `registered`; one
  that gives the item an identifier it had not has `external_id` among them too. A row
  whose registration is `registered` already, under the same identifier, changes nothing
  but `confirmed_at`: a file loaded a second time is `unchanged` in each such row, and
  still confirms each registration. Such a confirmation moves `confirmed_at` alone: it
  writes no event of the registration and leaves its `row_version` and `updated_at` as
  they are, so that a page that read it is not refused as stale for it; the `apply`
  event of the job names the system in `system` and counts such rows in `confirmed`. A
  registration that is made, or whose status or identifier changes, has its own
  `update` or `create`, which holds `confirmed_at` too. A
  registration that is `removed` refuses no row and stays `removed` (P-349): the row
  keeps what was seen of its item, has a note that says so, and is not counted in
  `confirmed`. Its identifier finds the item only where no registration that is not
  `removed` has it, the latest changed first, and never finds a retired item. A
  row with no `external_id` is matched as any row and registers nothing. A file that
  gives `external_id` in a row and names no `system` is refused before the preview, a
  `422` on `external_id`. An export writes the column only where it is asked for by name,
  and then blank: it has no system to read it from.
- **`own_admin_state`** (P-389) is a column of both files too: the state that people set in
  the system for the row's item, `enabled`, `maintenance`, `ping`, `disabled` or `retired`.
  It is kept on the registration that the row confirms, and `own_admin_state` of that
  registration shows it, wherever the API lists one. Another word rejects the row, on
  `own_admin_state`, and no other row. So does a state in a row with no `external_id`, which
  confirms no registration: `give external_id with it`. A row that leaves it out, or blank,
  keeps what is there, and `!clear` clears it. A row that changes it is an `update`, its
  `changes` say so, and the registration has an `update` of its own, so the row is not
  counted in `confirmed`. A row whose registration stays `removed` sets none. It is
  cleared, in the same event, where the registration becomes `not_reported`, `removed` or
  `pending`. A file that gives it in a row and names no `system` is refused before the
  preview, a `422` on `own_admin_state`, and a bulk edit does not take it. An export writes
  the column only where it is asked for by name, and then blank. The file of
  `registrations` shows it, and an import of that file passes it over.
- **`complete`**, true, says the file is everything the system reports. It is refused
  without `system`, a `422` on `complete`. Once the apply has worked the last batch, with
  no row rejected, left out or stale, each item that is registered with the system with
  the status `registered`, is not retired, and that no row of the file named, is given
  the status `not_reported`. A row names the item it finds. One that is `unmatched` names
  the item registered under its `external_id`, as where its `hid` is that of a record
  deleted since (P-357), and a note on the row says which item that is (P-358). Each mark
  is an `update` of the registration that is the import's, `via` `import` as the events of
  its rows are, with the request ID of the apply, or of its resumption, and an entry
  `import` whose `new` is the job's HID; the job's `not_reported` is then how many were
  marked, and the `apply` event of the job holds it. A file with a row that was not applied marks nothing, and its
  `not_reported` is 0, and the job says why in `not_reported_held`: `rejected`, a row the
  preview rejected or the apply refused; `skipped`, rejected rows left out by
  `skip_rejected`; `stale`, a row left out because its record changed since the preview;
  `none_found`, no row finds a record that is there, so that a report sent under the
  wrong system's name marks nothing (P-350); `null` where nothing holds it. Rows that are
  `unmatched` hold nothing back while one row at least finds its record. The command line says the same after a preview and after
  an apply, one with stale rows among them. An apply that stops and is resumed marks once, at its end. The
  preview counts in `not_reported` how many the apply would mark, none where a row is
  rejected, and names the first ten in `not_reported_first`, each `{hid, label}`, on the
  job (`GET /imports/{hid}` and the list of jobs, worked out when the job is read) as on
  the preview's answer, the
  item's; once applied, `not_reported_first` is empty. What was marked is then found in
  the list of its kind, by a filter on the system, `registration.system`, and on
  `registration.status`, `not_reported`, with `include_archived` and `include_drafts`.
  That list is everything the system does not report now, from earlier imports too
  (P-359). The list of items also holds the current members of a stack or a cluster that
  the system does not report, though it may report the members themselves, as items.
  `pending` and `removed` registrations are left as they are. Each file marks its own kind
  alone: the groups a system reports no more are marked by its file of device groups.
  A `complete` file of no rows is refused before the preview, a `422` on `complete`:
  a file that is everything a system reports names at least one thing. What stays
  possible is a file cut short, that names some and not the rest: it marks what it does
  not name, and the next whole file of the system makes each `registered` again, each
  change by an event of its own. The preview's `not_reported` and
  `not_reported_first` are there to be read before the file is applied.
- **Only the time** (P-350). Where a row finds everything as it was and gives a later
  moment, `observed_at`, `host_observed_at`, `hardware_observed_at`,
  `master_observed_at` or `members_observed_at`, the moment moves and nothing else does:
  no event, no new `row_version`, no new `updated_at`, and the row is `unchanged`. A
  page that is open on the record is then not refused as stale, and a report of each
  hour writes one event, the import's, whose `confirmed` counts such rows too. What is
  seen otherwise, another status, host, serial number, master or member, is an `update`
  with its event, as any change. What was seen before the moment on record is passed
  over, the moment and what was seen alike, and the rest of the row stands; where it
  says something else than the record does, the row has a note. A moment later than now
  is taken as the moment the file came in, since the tool's clock is fast, and a moment
  on record that is still to come holds back no reading (P-355). A file that names no
  `system`, a bulk edit and a person's own change set a moment as before.
- **A stack's master.** A row of the device groups file may give `observed_master`, the
  member that is seen to be master, named by its HID, its serial number, its asset tag or
  its name, with `master_observed_at`; `!clear` clears both. An item that is no current
  member of the stack, or that `hirdir` does not have, is left out with its moment: the
  row has a note that says so, the master on record stays, and the rest of the row
  stands (P-350). Only a stack has a master: a row of another group that names one is
  rejected. An export writes the master on the row of the member, as before, since the
  groups are loaded before their members.
- **The status `not_reported`** is a status of a registration as any other: a person
  sets it back to `registered`, or to `removed`, by `PATCH /registrations/{hid}`, and the
  next file of the system that names the item makes it `registered` again.
- **The CLI.** `hirdir import items.csv --entity items --system "Example vCenter"
  --complete` sends both, and prints how many the file marks, with the first of them.
  After an apply that marked any, it prints the command for the list above, with what
  the list holds (P-359): `hirdir items list`, or `hirdir groups list`, with that filter,
  `--include-archived` and `--include-drafts`. `hirdir imports apply` and
  `hirdir imports show HID --wait` print it too. With `--format json` none of them does.

## Reports

Two reports count a view of the items. Each takes `filter`, `include_drafts` and
`include_archived` as the item list does, and `by`. The answer holds `totals` and, when
`by` is given, `rows`, one for each value, the blank among them.

**The summary**, `GET /reports/summary`, is for the people who run the network. It
holds no money.

| Measure | |
|---|---|
| `items` | every item of the view, major and minor |
| `component_count`, `managed_node_count`, `support_weight` | as defined under "Counting and weight" on the [data model](data-model.md#counting-and-weight) page |
| `by_health` | the components that are `good`, `degraded`, `failed` and `unknown`; see "Condition, observation and health" |
| `by_condition` | on `totals` only: the components of each condition, and those with none |
| `by_kind` | on `totals` only: items and components of each kind, so that software and services stand beside the headline count |

`by` is one of `vendor`, `kind`, `type`, `function`, `owner`, `operator`, `site`,
`region`, `contract`, `group`, `model`, `lifecycle_state`, `disposition`, `condition`, `health` and `tag`. By
`operator` it is by the operator in force, each row with the label, and the blank row
is what nobody is assigned to. With `operators=true` each row also lists, in
`operators`, the operators in force among its items: the label with who is behind
it, and the items, components and support weight it has in that row, the one with
the most first and what nobody is assigned to last. So a summary by `site` says who
is involved at each site, and with how much.

**The management report**, `GET /reports/management`, is for the people who pay for
the network. It holds `items`, `component_count`, `est_value` and
`annual_support_cost`, and neither condition nor health. `by` is one of `vendor`,
`kind`, `type`, `function`, `owner`, `operator`, `site`, `region`, `contract`, `group`, `model` and `tag`. With no `by` it is by
`site`, and the answer says so: the whole inventory, and each site beneath it.

In both, a row of `site` or `region` has the HID of the place as its key and its path
as its label, and the items that are nowhere are in the blank row. A row of a region
holds everything at or beneath it: an item is in the row of each region above it, as an
item with several tags is in the row of each, and the totals count it once. By
`contract` an item is in the row of each contract that covers it today, labelled with
the number of the contract and the name of its vendor, and the blank row is what no
contract covers. By `group` a row is a device group that is not retired, keyed by its HID
and labelled with its name, beside its `type`, its `member_count` and how many groups are
nested in it, `nested_groups`; it holds its current members, the current members of
every group nested in it at any depth, and the minor items of all of them, and the blank
row holds the items in no group. An item in several groups is in the row of each, and
the totals count it once (P-178). By `model` a row is a catalog entry, keyed by its HID
and labelled with its vendor and PID, `Cisco C9300-48P`, beside `vendor`, `pid`,
`model_name`, `kind` and `type`, and the blank row holds the items with no catalog entry
(P-180). By `operator` a row also answers `own`, `from_item`, `from_group` and
`from_place`, how its items have the operator, which add up to its items, and
`groups_given` and `places_given` (P-178, P-181). A row of `type` or
`function` is labelled as its list of choices labels the value. A minor item is in the
row of the owner, state and disposition in force for it. An item with several tags is
in the row of each, and the totals count it once. A stack whose members fall in two
rows is a managed node in both, and one in the totals.

**What a count lists** (P-206). In both, `totals`, each row and each entry of
`by_kind` and `by_condition` has `filter`: the filter of the item list that keeps
exactly the items its `items` counts, within the view asked for. It holds the request's
own filter and the condition of the row, and is sent to `GET /items` with the same
`include_archived` and `include_drafts`, the minor items asked for. It is written in
the short form where the short form says it, `catalog.type:eq:switch site_hid:eq:…`, and
otherwise as the filter tree in JSON, as `filter=` takes either: the row of the kind
`hardware`, which holds the items with no kind as well, has an OR. It is blank on the
totals of a view with no filter, and null where it, with a condition below joined to it,
would hold more conditions or nest deeper than a filter may. The answer has
`conditions` once, each a filter written as a `filter` is, which joined by AND to a
`filter` of the answer keeps what one of its counts counts: `component_count`, the
components; `component_count_by_kind`, for an entry of `by_kind`, the major items in
hand of whatever kind; and, in the summary, `by_health`, the components of each health.
So each count of items, of components and of health opens as the list of what it
counts, and the rule of what is counted stays here. `managed_node_count` counts devices
on the network, not items, and `support_weight`, `est_value` and `annual_support_cost`
are sums: none of them is a list. A row is kept by:

| `by` | A row | The blank row |
|---|---|---|
| `vendor`, `model`, `type`, `function` | `catalog.vendor_hid`, `catalog_entry_hid`, `catalog.type`, `catalog.function` `eq` its key | the same field `empty` |
| `kind` | `catalog.kind` `eq` its key, and for `hardware` or `catalog.kind` `empty` | none |
| `owner`, `operator` | `effective.owner_hid`, `effective.operator_hid` `eq` its key | the same field `empty` |
| `site` | `site_hid` `eq` its key | `site_hid` `empty` |
| `region` | `location` `within` its key | `region_hid` `empty` |
| `contract` | `contract.hid` `eq` its key | `covered` `eq` false |
| `group` | `group` `within` its key | `group` `empty` |
| `lifecycle_state`, `disposition` | `effective.lifecycle_state`, `effective.disposition` `eq` its key | the same field `empty` |
| `condition`, `health` | `condition`, `health` `eq` its key | the same field `empty` |
| `tag` | `tags` `has` its label | `tags` `empty` |

Every grouping can be opened. A test holds, for every row and total of the examples,
that the item list asked with its filter counts what the report says.

`GET /reports/duplicates` lists each address that is held more than once under one
network, with the unlabelled address space as one network of its own: the address, the
network, and the items and groups that hold it. A holder that a list leaves out by
default is not counted, unless `include_drafts` or `include_archived` asks for it. It
pages with `limit` and `offset`, and takes `sort`: `address`, `network`, `count` and
`holders`, which is the first of the holders by name.

**The coverage report**, `GET /reports/coverage`, is of today, and takes `filter`
and `include_drafts` as the item list does:

```json
{ "as_of": "2026-11-14", "within_days": 90,
  "service_states": ["Assigned", "Test", "Prod", "Down"],
  "totals": { "in_service": 412, "covered": 388, "uncovered": 18, "out_of_service": 3,
              "expiring": 17, "overlapping": 5, "renewal_pending": 40, "not_renewed": 6 },
  "sections": {
    "uncovered":       { "count": 18, "include_archived": false, "filter": { "and": [ "..." ] } },
    "out_of_service":  { "count": 3,  "include_archived": true,  "filter": { "...": "..." } },
    "expiring":        { "count": 17, "include_archived": false, "filter": { "and": [ "..." ] } },
    "overlapping":     { "count": 5,  "include_archived": false, "filter": { "...": "..." } },
    "renewal_pending": { "count": 40, "include_archived": false, "filter": { "...": "..." } },
    "not_renewed":     { "count": 6,  "include_archived": false, "filter": { "and": [ "..." ] },
                         "by_model": [ { "catalog_entry_hid": "0193a1f4-...", "vendor_hid": "0193a1f4-...",
                                         "vendor": "Cisco", "pid": "CP-8851-K9",
                                         "model_name": "IP Phone 8851", "count": 6,
                                         "filter": { "and": [ "..." ] } } ] } },
  "lapsed_contracts": { "count": 2, "filter": { "field": "lapsed", "op": "eq", "value": true } },
  "section": "uncovered", "items": [ "..." ], "total": 18, "limit": 100, "offset": 0 }
```

`in_service` is the major items of the view whose state in force is one of
`service_states`, and `covered`, `uncovered` and `not_renewed` split them: those a
contract covers today, and of the others those that are a gap and those that are not
to be renewed. An item whose flag not to renew is in force, its own or its model's, is
no gap: it is left off `uncovered`, and off `expiring` when its cover runs out.
`out_of_service` is every item, major or minor and whatever its status, that is out
of service and that a contract still counts: one that is retired
or in Pending-Removal, Released or Archived and whose cover goes on, and one whose
coverage was ended because it left while the term of its contract still runs. It is
the list to send the vendor: cover that is paid for and no longer needed. `expiring`
is the items in service whose cover runs out within `within_days`, the setting
`renewal_warning_days`, 90 unless changed, where it is not asked, and whose flag not
to renew is not in force. `overlapping` is the items that more than one contract
covers today: a list to look at before a renewal, and not a fault, since two contracts for one device
are usually one too many and now and then are meant. `renewal_pending` is the items
covered by a contract whose renewal is pending. `not_renewed` is the items in service
that no contract covers today and whose flag not to renew is in force: what is left
out of support on purpose. It alone has `by_model`, its items counted for each model,
by vendor and PID, each with the HID of the catalog entry, the vendor, the PID, the
model's name and the `filter` that lists those items, and the items with no model
last in a row of their own; on the other sections `by_model` is blank. `section`
names one of the six, and
the answer then holds a page of its items, as the item list returns them, by `limit`,
`offset` and `sort`: those that run out the soonest first for `expiring`. Each
section says the `filter` that lists the same items on `GET /items`, with
`include_archived` as it must be sent, so a count leads to its rows, to the grid and
to an export of them. A section's `filter` is blank only where the filter the report
was asked with is already as large as a filter may be; its items are then read with
`section`. `lapsed_contracts` is how many contracts have a period that has ended
while their status still says active, with the filter that lists them on
`GET /contracts`: with no filter all of them, and with one those that have a coverage
of an item of the view that follows the contract, as a lapsed contract covers nothing
today (D-168). Its filter is blank where they are more than a filter can name.

The coverage report, the renewal worklist and the summary of the renewal alert are
kept once they are worked out, and given again while nothing could have changed them:
each is kept with the newest audit event of a change of the inventory or its settings,
the day in the application's time zone and the request whole, so that a change, which
always writes an audit event, or the turn of the day leaves it unused. A sign-in,
seeing the alert, a preview and a change of an account leave it good. The report counts each of its sections with a count of its own
over the items. See "Answers that are kept" in
[architecture.md](architecture.md#answers-that-are-kept).

**The renewal worklist**, `GET /reports/renewals`, is what a person must act on to
keep the cover going, as of today (D-178). It takes `filter`, `include_drafts` and
`include_archived` as `GET /contracts` does, and `within_days`, how far ahead a
contract counts as ending: the `renewal_warning_days` setting, 90, unless asked
otherwise.

```json
{ "as_of": "2026-11-15", "within_days": 90, "overdue_after": 60,
  "totals": { "ending": 4, "lapsed": 1, "renewal_pending": 3, "overdue": 1,
              "ends_with_term": 1, "to_review": 2, "overlapping": 5 },
  "sections": {
    "ending":          { "count": 4, "include_archived": false, "filter": { "and": [ "..." ] } },
    "overlapping":     { "count": 5, "include_archived": false, "filter": { "...": "..." } } },
  "agreements": { "ending": { "count": 1, "filter": { "...": "..." } },
                  "lapsed": { "...": "..." }, "renewal_pending": { "...": "..." } },
  "groups": [ { "vendor_hid": "0193a1f4-...", "vendor": "Cisco",
                "agreement_hid": "0193a2c0-...", "agreement": "Cisco Enterprise Agreement",
                "counts": { "ending": 3, "lapsed": 0, "renewal_pending": 2, "overdue": 1,
                            "ends_with_term": 1, "to_review": 2, "overlapping": 4 },
                "filters": { "ending": { "...": "..." }, "overlapping": { "...": "..." } } } ],
  "section": "renewal_pending", "contracts": [ "..." ], "items": [],
  "total": 3, "limit": 100, "offset": 0 }
```

The lists are of contracts but the last. `ending`: those that cover today and whose
period in force ends from today to `within_days` ahead, that have no renewal entered
that is still to begin, their own or, for one whose end is its agreement's, the
agreement's, and that the team has not marked not to renew. `lapsed`: those whose period has ended while they still
say they are active. `renewal_pending`: those whose status in force is
`renewal_pending`; each says `renewal_pending_days`, the days since the end of the
term the renewal is for, and `overdue` is the part of them pending for longer than the
`renewal_pending_overdue_days` setting, 60 unless changed. `ends_with_term`: those the
team marked not to renew, as when a site closes, that end within `within_days` or have
ended, until a person says they have expired or retires them: shown so that a person
sees what is let go, and never in the alert. The mark changes no date, status or
coverage by itself, and is not lapsed. `to_review`: the members of an agreement that is
active and runs on that still say their renewal is pending or that they have expired,
which no renewal of an agreement changes, and that the team has not marked not to
renew, so that a person makes each active, takes it
out of the agreement or retires it. `overlapping`: the items
that more than one contract covers today, as the coverage report has them. Each list
says the `filter` that lists the same rows on `GET /contracts`, or on `GET /items` for
`overlapping`. `groups` has one entry for each vendor and agreement that has something
on a list, the contracts that stand by themselves under their vendor with no
agreement; the vendors by name, and within a vendor the agreements by name and those
standing alone last. Each counts its lists and says the filter of each. `agreements`
counts the agreements that end, have lapsed or have a renewal pending in the same way:
renewing one renews every contract that shares its period. `section` asks for a page
of one list, the soonest end first, as `GET /contracts` returns the rows, or
`GET /items` for `overlapping`; `renewal_pending_days`, `renewal_overdue`,
`renewal_waiting` and `to_review` are fields of the contract list to filter and sort
by. A filter of a section that would have to name more records than a filter takes is
blank, never wider: its rows are then read with `section`.

**The renewal alert**, `GET /renewals/alert`, answers for the person signed in
(D-179):

```json
{ "as_of": "2026-11-15", "within_days": 90, "overdue_after": 60, "show": true,
  "version": "5f1c0e9a2b7d4c31a8e6f0b2d9c4e7a1",
  "lapsed": { "count": 1, "new": 1, "section": "lapsed" },
  "renewal_pending": { "count": 3, "new": 0, "section": "renewal_pending" },
  "overdue": 1,
  "ending": { "count": 4, "new": 2, "section": "ending" },
  "agreements": { "ending": 1, "lapsed": 0, "renewal_pending": 0 } }
```

Each count leads to its list of the worklist, `section`, and `agreements` counts the
agreements on the same lists. `show` is true for a person with the Inventory or the
Admin role when a count is more than none and they have not dismissed the alert yet
that day, in the application's time zone, and for everybody else always false: it is
shown once a day to each person (the owner's answer of 2026-11-15). `new` is how many
of the contracts on a list were not on it when the person last dismissed it.
`POST /renewals/alert/seen` keeps, for the person who sends it, that they have seen it
that day, with the contracts on each list then; `version` may be sent and is not
required. It is an audit event on their own user, `alert_seen`; any role may send it,
and it changes no contract. The answer is worked out ahead as the long reports are,
by the second process of the service, just after midnight in the application's time
zone, when that process starts and once nothing has changed for a while (P-275,
P-276), and kept as they are, so that the first sign-in of the day is not kept waiting.

**An agreement renewed with its members.** `POST /agreements/{hid}/renew` takes,
beside what a contract's renewal takes, `members`: for each contract that shares the
agreement's period, a contract in it whose end is the agreement's whatever its start,
`contract_hid` and `renewal`, `same`, `new_number` or `ends`, and for `new_number` its
`number`, with `annual_cost` and `purchase_reference` where they are known; two members
are not given one number. Each may be given `status`, which it has from this change:
the operator's confirmation that it moves forward. Nothing else in the renewal changes
a member's status, a new number among them, and a number that waits keeps the member's
status when it begins. A member left out is `same`; a contract named that does not
share the period is a `422` that names it. The answer is the agreement with
`members`, what was done with each, `to_review`, the members to look at, and
`left_behind`, how many coverages of items that are not to be renewed the renewal
ended with the present term; a contract's own renewal answers `left_behind` too. No
member's status is changed by the renewal: a member that still says `renewal_pending`
or `expired`, or that the team marked not to renew, is among `to_review`, and the
agreement's record lists those that still say pending or expired in
`members_to_review` for as long as they do. A number that waits
on the agreement's next term is the member's `next_term` with `with_agreement` true,
and the agreement's dates. See "An agreement renewed with its members" on the
[data model](data-model.md#contracts-and-contract_coverage) page.

**A contract's history.** `GET /contracts/{hid}/terms` lists the parts of a
contract's history before the present one, the latest first: each with `began_on`,
`ended_on` and `began_by`, `created`, `renewal`, `joined` or `left`, beside the
number, the dates in force with their sources, the agreement it was in and when the
change that ended it was made. `GET /contracts/{hid}` answers `part_began_on` and
`part_began_by` of the present part; a list leaves them blank. `GET
/agreements/{hid}/terms` gives an agreement's earlier terms with the same days.

**The end-of-life report**, `GET /reports/end-of-life`, takes `filter`,
`include_drafts` and `include_archived`, and `date`: `end_of_sale`,
`end_of_sw_support`, `end_of_hw_support` or `ldos`: where it is not asked, the setting
`end_of_life_date`, `ldos` unless changed. A date is the one in force for the item,
its own or its model's.

```json
{ "as_of": "2026-11-14", "within_days": 730, "date": "ldos",
  "dates": { "ldos":        { "past": { "items": 6, "component_count": 6 },
                              "approaching": { "items": 40, "component_count": 38 } },
             "end_of_sale": { "...": "..." } },
  "by_fiscal_year": [ { "fiscal_year": 2027, "starts_on": "2027-01-01", "ends_on": "2027-12-31",
                        "items": 22, "component_count": 20 } ],
  "sections": { "past": { "count": 6, "filter": { "...": "..." } },
                "approaching": { "count": 40, "filter": { "...": "..." } } },
  "section": "approaching", "items": [ "..." ], "total": 40, "limit": 100, "offset": 0 }
```

`past` is before today and `approaching` from today to `within_days` ahead: where it
is not asked, the setting `end_of_life_within_days`, 730 unless changed. `dates` counts both for each of the four dates.
`by_fiscal_year` has one row for each fiscal year that the chosen date of an item of
the view falls in, past years among them: a fiscal year starts on the first day of the
`fiscal_year_start_month` setting and is named for the calendar year it ends in.
`section` asks for a page of the items, the soonest date first. The report holds no
money: the management report takes the same filter.

**Replacements**, `GET /reports/replacements`, is the list of replacements: it takes
`filter`, `sort`, `limit` and `offset` as a list does, by `reason`, `reference`,
`replaced_on`, `old.name`, `old.serial_number`, `new.name` and `new.serial_number`,
the newest first unless asked otherwise, and beside the page it answers `by_reason`,
the count of each reason among what the filter matches.

**The capacity report**, `GET /reports/capacity`, answers the balance of the whole
installation as of today, twice:

```json
{ "as_of": "2026-11-14", "weight_per_resource_unit": "300",
  "active": { "support_weight": "2400", "items_weight": "2385", "places_weight": "9",
              "circuits_weight": "6",
              "defaulted": { "items": 12, "sites": 2, "circuits": 0 },
              "raised": { "items": 3, "sites": 0, "circuits": 1 },
              "infrastructure_demand": "8", "other_demand": "2",
              "demand": "10", "supply": "9.6", "balance": "-0.4", "coverage_pct": "96",
              "own_units": "6", "own_share_pct": "62.5", "outside_units": "3.6",
              "annual_cost": "0.00",
              "by_category": [ { "category": "staff", "label": "Staff", "lines": 3,
                                 "units": "6", "annual_cost": "0.00" },
                               { "category": "services", "label": "Services", "lines": 1,
                                 "units": "0.6", "annual_cost": "0.00" } ],
              "multiplying_lines": [
                { "hid": "0193a1f4-...", "name": "AI assistant", "category": "services",
                  "factor": "1.25", "share": "0.5",
                  "applies_to": [ { "hid": "...", "name": "Network engineer",
                                    "counted": true, "units": "3" },
                                  { "hid": "...", "name": "Senior network engineer",
                                    "counted": true, "units": "1.8" } ],
                  "base_units": "4.8", "units": "0.6" } ],
              "demand_by_region": [
                { "region_hid": "0193a1f4-...", "parent_region_hid": null, "path": "Americas",
                  "support_weight": "1800", "infrastructure_demand": "6", "share_pct": "75" },
                { "region_hid": "...", "parent_region_hid": "0193a1f4-...",
                  "path": "Americas > Central", "support_weight": "600",
                  "infrastructure_demand": "2", "share_pct": "25" },
                { "region_hid": "...", "parent_region_hid": null, "path": "Europe",
                  "support_weight": "480", "infrastructure_demand": "1.6", "share_pct": "20" },
                { "region_hid": null, "parent_region_hid": null, "path": null,
                  "support_weight": "120", "infrastructure_demand": "0.4", "share_pct": "5" } ] },
  "with_drafts": { "...": "..." } }
```

`active` counts the active lines that are in date and the active items;
`with_drafts` counts the draft lines and the draft items as if they were active.
`by_category` has a row for every category of the list that supplies, also one with
no line. `coverage_pct` is blank when there is no demand. The definitions are under
"Capacity balance" on the [data model](data-model.md#capacity-balance) page.

`multiplying_lines` lists the lines that multiply and count in the view, by name: each
with its `factor` and its `share`, the staff lines it applies to, each with whether it
is `counted` in the view and its units there, `base_units`, the units of those that are
counted, and `units`, what the line adds: `factor` less 1, times `share`, times
`base_units`. A line it applies to that is retired, out of date, a draft in `active`,
or no longer a staff line that adds, is listed as not counted and gives it nothing.
Its units are in its own category, so `own_units` stays that of the team's positions.

`demand_by_region` says where the work is. A row of a region holds the support weight
of the items at or beneath it, by their location in force, as the summary by `region`
counts it, with the infrastructure demand that is and its share of the whole support
weight as a percentage, blank when there is none. Each region that holds an item of
the view has a row, by path, with the region it is in, and the last row, with no
region, is the items that are nowhere: the regions at the top and that row add up to
the whole. The report stays one balance for the whole operations team: no supply is
divided among regions, and a line's region or site narrows nothing.

**Places and circuits in the demand.** `support_weight` of each view is the weight of
the items, of the places and of the circuits together, and beside it are its parts,
`items_weight`, `places_weight` and `circuits_weight`, and `defaulted` and `raised`,
each with `items`, `sites` and `circuits`: how many counted at a default setting and how
many were raised to a minimum. A place counts its own weight in force, a site its own
or `default_site_weight`, raised to `minimum_site_weight`, and a region and a location
their own; a circuit counts its own or `default_circuit_weight`, raised to
`minimum_circuit_weight`, while it is active, or a draft in `with_drafts`, and is not
disconnected before today. A row of `demand_by_region` holds, beside the items at or
beneath the region, the weights of the places at or beneath it and of the circuits that
count at a site beneath it, at their `cost_side` (P-150, P-155), so that the regions at
the top and the row of what is nowhere still add up to the whole. A region in which a
place or a circuit has a weight in force has a row as a region that holds an item does,
and one where nothing weighs has none. A place counts by its own status: an active
location in a draft site counts in `active`.

**Try**, `POST /reports/capacity/try`, is a what-if of the balance, and saves nothing:

```json
{ "default_item_weight": "1", "minimum_item_weight": null, "default_site_weight": "5",
  "weight_per_resource_unit": "250", "stack_discount_pct": "40",
  "staff": { "add": [ { "name": "Network engineer, new", "quantity": "2", "units_each": "1" } ],
             "change": [ { "hid": "0193a1f4-...", "quantity": "4" } ],
             "leave_out": [ "0193a1f4-..." ] } }
```

It takes any of the six weights of the settings, `weight_per_resource_unit`,
`stack_discount_pct` and `staff`: a key left out is as it is in force, and `null` tries a
setting at its default, as `PUT /settings/{key}` returns it to it, which for a weight is
blank. A staff line in `add` has a `name`, a `quantity` and `units_each`, one in
`change` names a staff line that adds by its HID with another `quantity` or
`units_each`, and `leave_out` names staff lines by their HIDs, counted as if they were
not there. A staff line tried is active and in date in both views. A line that
multiplies works on a changed line as it is tried, on none that is left out, and on no
added line, since it names the lines it works on. The answer is `in_force`, the report
as `GET /reports/capacity` answers it, `tried`, the same report as the values tried
give it, and `parameters`, what was tried:

```json
{ "in_force": { "as_of": "2026-11-14", "...": "..." },
  "tried": { "as_of": "2026-11-14", "weight_per_resource_unit": "250", "...": "..." },
  "parameters": {
    "default_item_weight": "1", "minimum_item_weight": null, "default_site_weight": "5",
    "minimum_site_weight": null, "default_circuit_weight": null, "minimum_circuit_weight": null,
    "weight_per_resource_unit": "250", "stack_discount_pct": "40",
    "staff": { "add": [ { "hid": null, "name": "Network engineer, new", "quantity": "2",
                          "units_each": "1", "units": "2" } ],
               "change": [ { "hid": "0193a1f4-...", "name": "Network engineer",
                             "quantity": "4", "units_each": "1", "units": "4" } ],
               "leave_out": [ { "hid": "0193a1f4-...", "name": "Junior network engineer" } ] },
    "changed": [ "default_item_weight", "default_site_weight", "weight_per_resource_unit",
                 "stack_discount_pct" ] } }
```

`parameters` holds each of the eight figures as the balance tried was worked out with
it, those left out at their value in force, the staff lines tried by name, and
`changed`, the settings whose value tried is not the one in force: an Admin who agrees
the estimate saves each of them by `PUT /settings/{key}`, one audited change each, with
the `row_version` that `GET /settings` gives, and a staff line is saved by entering it.
A model's own stack discount still overrides the global one tried. Nothing is saved,
nothing is written to the audit trail, and the answer is never kept; any role may Try.
A value a setting would refuse, or a line that is no staff line that adds, is retired,
or is named twice, is a `422` that names it. Text that is no number is refused as a number
out of range is: the answer names the setting, or the number of the staff line, and says
what is allowed (P-396). Where several values are wrong, one answer names them all, each at
its own field, and its detail is `the values to try are not valid` (P-397).

**The records of the balance**, `GET /capacity-records`, keep the balance week by week,
to show the trend. Each record is of one week, `week_of`, the Monday that begins it in
the application's time zone, with `recorded_at`, `weight_per_resource_unit`, and for
`active` and `with_drafts` the figures as the report answered them: `support_weight`,
`items_weight`, `places_weight`, `circuits_weight`, `defaulted`, `raised`,
`infrastructure_demand`, `other_demand`, `demand`, `supply`, `balance`,
`coverage_pct`, `own_units`, `outside_units` and `by_category`. A week recorded before
0.8.0 kept no parts of the support weight, and answers them blank. In a view that a
person corrected, and in an older record that kept neither, `balance` and `coverage_pct`
are worked out from the record's own demand and supply when it is read. The list is paged with `limit` and
`offset`, the oldest week first, and takes `sort` (see [Sorting](#sorting)); any role
reads it.

The server records the balance by itself each Monday just after midnight in the
application's time zone, and when it starts in a week that has no record, with `via`
of `system` in the audit trail; a week that somebody has recorded already keeps what
they recorded. `POST /capacity-records`, with an optional `note`, records the balance
as it is now, on any day, by hand, and replaces the record of this week: a contractor
added on a Wednesday is in that week's point once somebody records again, and the audit
event of the change holds what the record was. `PATCH /capacity-records/{hid}` corrects
the `demand` and the `supply` of `active` and of `with_drafts` of a saved week, either
or both, with a `note` that says why, which is required; the record is then
`adjusted`, and the change is audited. A correction changes the two totals and
nothing else: the parts, `infrastructure_demand` and `other_demand` of the demand and
`by_category` of the supply, stay as they were recorded, so a corrected week shows its
corrected totals beside its parts as recorded. A record that is recorded again is
worked out anew and is no longer adjusted. `DELETE /capacity-records/{hid}` removes a
record that was a mistake, with an audit event that holds what it was. Recording,
correcting and removing take the Inventory role.

**The portfolio of a vendor**, `GET /vendors/{hid}/portfolio`, is everything from one
vendor in one place, for the view that `include_drafts` and `include_archived`
choose:

```json
{ "vendor": { "hid": "0193a1f4-...", "name": "Cisco" }, "as_of": "2026-11-14",
  "totals": { "items": 61, "component_count": 40, "support_weight": "38.5",
              "est_value": "412000.00", "annual_support_cost": "38400.00",
              "covered": 36, "uncovered": 12 },
  "kinds": [ { "kind": "hardware", "items": 58, "...": "..." },
             { "kind": "virtual_machine", "...": "..." },
             { "kind": "software", "...": "..." }, { "kind": "service", "...": "..." } ],
  "models": [ { "catalog_entry_hid": "...", "pid": "C9300-48P", "model_name": "...",
                "kind": "hardware", "type": "switch", "ldos": "2031-10-31",
                "end_of_sale": null, "end_of_sw_support": null, "end_of_hw_support": null,
                "items": 12, "component_count": 12, "support_weight": "9",
                "est_value": "216000.00", "annual_support_cost": "14400.00",
                "covered": 12, "uncovered": 0, "covered_until": "2027-06-30" } ],
  "agreements": [ "..." ], "contracts": [ "..." ], "capacity_lines": [ "..." ],
  "filter": { "field": "catalog.vendor_hid", "op": "eq", "value": "0193a1f4-..." } }
```

All six kinds are there, also one the vendor has nothing of. `covered` and
`uncovered` are of the major items, since a power supply is covered with its switch,
so the two do not add up to `items` where minor items are among them. A row of `models` is
one catalog entry of the vendor that has items in the view, with the dates of the
model; `covered_until` is the soonest day the cover of one of its covered items runs
out. `agreements` is the support agreements with the vendor, and `contracts` the
contracts the vendor provides or that were bought through it, as `GET /contracts`
returns them, and `capacity_lines` the lines that name it. The items are the item list with
`filter`, and an export of them is the working list for a renewal.

**What circuits cost**, `GET /reports/circuit-costs`, is of one fiscal year,
`fiscal_year`, the one today is in unless asked, which begins on the first day of the
`fiscal_year_start_month` setting and is named for the calendar year it ends in. It takes
`filter` and `include_drafts` as the list of circuits does, and `by`: `carrier`, which
it is unless asked, `site`, `region`, `group`, `circuit_type`, `owner` or `tag`.

```json
{ "fiscal_year": 2027, "starts_on": "2027-01-01", "ends_on": "2027-12-31",
  "as_of": "2027-12-31", "by": "carrier", "currency": "USD",
  "include_archived": true, "include_drafts": false,
  "totals": { "circuits": 12, "cost": "141300.00", "monthly_cost": "12450.00",
              "annual_cost": "149400.00" },
  "rows": [ { "key": "0193a1f4-...", "label": "Example Telecom", "circuits": 9,
              "cost": "108700.00", "monthly_cost": "9550.00", "annual_cost": "114600.00",
              "filter": { "...": "..." } } ] }
```

`include_archived` is always true and `include_drafts` is the report's own: the view the
rows' filters are of, since a retired circuit that was disconnected in the year ran for
part of it. `circuits` is how many were in service on any day of the year, and with
`include_drafts` the drafts whose dates hold a day of it, each costed as planned (P-362); `cost` what the year
costs, `monthly_cost` what is billed for a month on `as_of`, today for the present
year, the last day of a past one and the first day of one to come, and `annual_cost`
twelve times that. A line counts its `monthly_cost` for each month of the year in which
it is billed: a whole month in full, and a month that the line's dates and the circuit's
service share only in part for the days they share, the monthly cost times those days
over the days of the month, as the carrier bills it. A circuit of 1,000 a month activated
on 10 April 2027 costs 8,700 in 2027. Every sum is exact, and rounded to two places once,
half up. By `carrier` a line counts under the vendor that bills it, its own or the
circuit's primary carrier, and a circuit is in the row of each carrier that bills any of
it in the year: a line billed on no day of the year's service puts no carrier in a row,
and a circuit with no such line is in the row of its primary carrier; by `site` it is in the row of the site it counts at; by `region` in that of each
region at or above that site; by `group` in the row of each group it is in, those it
was added to and the network its Z side names, once, a retired
group among them, since retiring a group ends no membership, and by `tag`
of each tag; by `circuit_type` and `owner` in one row. The blank row is what has none,
and the totals count each circuit once. A row's `filter` lists its circuits on `GET
/circuits`, with the report's filter, the year's window of service (activated by its last
day, not disconnected before its first, and, retired, with a disconnection, each by the
dates of the side `cost_side` names: `a_activated_on` and `a_disconnected_on` for the
A side, `effective.z_activated_on` and `effective.z_disconnected_on` for the Z side) and the
row's own condition: by `billed_by`, the circuits that carrier provides or bills a line
of, whatever the dates of the line, so that it may list a circuit more than the row
counts where the carrier's only line on it was billed before or after the year, and by
`carrier_hid` empty for the blank row, the circuits with no primary carrier; by
`cost_site_hid`, by `cost_location` `within` the region, by `groups.hid`, by
`circuit_type`, by `owner_hid` or by `tags`; the totals' filter is the report's with the
window. A row whose filter, or the totals whose filter, would be more than the grammar
takes has none (P-151).

## Kept answers

The coverage report, the renewal worklist, the summary of the renewal alert and the
capacity report are kept as D-184 has it, and each is worked out ahead for the view its
page opens with, by the second process of the service and not by the server (P-275):
when that process starts, just after midnight in the application's time zone, and by
day once nothing has changed for `reports_ahead_after_seconds`, 30 unless set (P-276).
What it works out it keeps in the database, where the server finds it; every other
view, and one of these that is asked for before the second process has come to it, the
server works out itself and keeps in its own memory. No answer differs for it: what a
route answers is the same whoever worked it out, and no route waits for the second
process.

`GET /kept-answers`, for an Admin, lists what is kept and would be given now: `report`,
`request`, the request whole, `kept_at`, when it was worked out, `uses`, how many times
the server has given it since it was worked out, and `ahead`, whether the database
holds an answer to that request, worked out ahead. Those the server has given come first, the most recently given last,
and then what the database holds that nobody has asked for yet, with `uses` of 0:

```json
[
  { "report": "coverage", "request": "[\"\", false, 90, null, null, 100, 0]",
    "kept_at": "2027-03-02T05:05:02Z", "uses": 12, "ahead": true },
  { "report": "coverage", "request": "[\"\", false, 30, null, null, 100, 0]",
    "kept_at": "2027-03-02T14:01:44Z", "uses": 1, "ahead": false },
  { "report": "capacity", "request": "[]",
    "kept_at": "2027-03-02T05:05:04Z", "uses": 0, "ahead": true }
]
```

`POST /kept-answers/check`, for an Admin, works out each of them anew, those the
database holds among them, compares it with what was kept, in the server's memory and
in its row, keeps the new one, and writes again a row that was not the same, once all
are compared, in the one transaction that stores the check's own event. `checked` is
how many were compared: a change that is stored while the check works leaves every
kept answer stale, and from then on nothing more is compared, named or counted
(P-277). The answer then says `overtaken`, true, and the check is asked again when the
inventory is quiet:

```json
{ "checked_at": "2027-03-02T14:05:09Z", "checked": 7, "differed": [], "overtaken": false }
```

`differed` lists, for each answer that was not the same, its `report` and its
`request`. None should differ: one that did is a defect to report. The check is an audit
event, `kept_answers_checked`, with what it found, and it leaves the kept answers good,
as a sign-in does (P-157).

## Geography

A region, a site and a location take a `code`, unique among regions, among sites, and
within its site for a location. A code that a site has is refused for a region, and a
region's for a site, a `409` on `code` that names the record that has it as `existing`,
by `POST` and `PATCH`, by the page and by a file alike (P-237), so that a path that
begins with a code leads to one place. A region and a site that hold one code from
before stay so: a change of anything else of either goes through, and a path that
begins with that code finds neither, as the [data model](data-model.md#regions-sites-locations)
page says.

`GET /geography/tree` answers the regions, their sites and the locations within them
as one tree, each node with what is at or beneath it:

```json
{
  "totals":   { "items": 61, "component_count": 40 },
  "unplaced": { "items": 4, "component_count": 3 },
  "hidden":   { "items": 0, "component_count": 0 },
  "roots": [
    { "level": "region", "hid": "0193a1f4-...", "name": "Americas", "code": "AMER",
      "kind": null, "path": "Americas", "record_status": "active",
      "items": 57, "component_count": 37,
      "children": [
        { "level": "region", "name": "Central", "path": "Americas > Central", "...": "...",
          "children": [
            { "level": "site", "name": "Site-2", "path": "Americas > Central > Site-2", "...": "...",
              "children": [ { "level": "location", "name": "Building 1", "kind": "building", "...": "..." } ] } ] } ] }
  ]
}
```

`planned` on a node is how many items of the view are planned for it or for a place
beneath it, and are not there yet, by the plan in force: the members of a group that
is planned for it are among them. `planned_groups` is how many device groups are, and
is of every group whatever the filter, which is a filter of items; the two are not
added together. `items` is every item whose location in force is at or beneath the node, major and
minor, and `component_count` the components among them, as defined under "Counting
and weight" on the [data model](data-model.md#counting-and-weight) page. The view is
the one the item list shows: `filter`, `include_drafts` and `include_archived` mean
what they mean there, and a place that is a draft or retired is in the tree only when
it is asked for in the same way. `unplaced` counts the items with no location in
force, and `hidden` those in a place the view leaves out, so that the roots, `unplaced`
and `hidden` add up to `totals`. Within a node the regions come first, then the
sites, each by name; locations are by name.

`root` is the HID or the path of one region, site or location: the tree is then that
node alone with what is beneath it, and the counts beside it are still those of the
whole view, so they no longer add up to it. A place that is asked for so is shown
with what is in it, also when the view would leave it out. `locations=false` stops at the sites, whose counts hold their locations
all the same, so a page can show the regions and sites at once and fetch the inside of
a site when it is opened.

`GET /sites/{hid}/opening`, and the same for a region and a location, says what
making the place active would bring about, and changes nothing:

```json
{ "level": "site", "hid": "0193a1f4-...", "path": "Americas > Central > Site-3",
  "record_status": "draft", "moves_now": true, "waits_for": null, "waits_for_level": null,
  "items": 4, "device_groups": 1, "records_changed": 3 }
```

`items` and `device_groups` are what would be there: by a plan of their own, or with
the item or the group they are in. `records_changed` is how many of them are written
to, each with an entry of its own in the audit trail: what has no location of its own
is where its group is and is not written to. While a place above is not active,
`moves_now` is false and `waits_for` names the nearest such place: the numbers are
then what moves once that place is active too. The preview of a file that makes a
place active says the same in the `notes` of its row. The web UI asks this before a
place is made active, and makes one active in no other way.

`GET /locations/{hid}/effective` answers what a location has in force, and
`GET /sites/{hid}/effective` and `GET /regions/{hid}/effective` the same for a site and
a region:

```json
{
  "level": "location", "hid": "0193a1f4-...", "path": "Americas > Central > Site-2 > Building 1 > Room 102",
  "contacts": [
    { "role": "technical", "label": "Technical", "source": "region", "source_hid": "0193a1f4-...",
      "source_path": "Americas", "stopped": false, "overrides_hid": null, "overrides_path": null,
      "contacts": [ { "assignment_hid": "...", "contact_hid": "...", "name": "Dana Whitfield",
                      "organization": null, "email": "dana.whitfield@example.net",
                      "phone": "+1 555 0100", "priority": 1, "record_status": "active" } ] },
    { "role": "shipping", "label": "Shipping", "source": "site", "source_hid": "...",
      "source_path": "Americas > Central > Site-2", "stopped": false, "contacts": [ "..." ] },
    { "role": "federal", "label": "Federal", "source": "none", "source_hid": null,
      "source_path": null, "stopped": false, "contacts": [] }
  ],
  "ship_address": { "value": { "address1": "100 Example Way", "address2": null, "city": "Springfield",
                               "state": "IL", "postal_code": "00000", "country": "US",
                               "country_name": "United States", "state_name": "Illinois" },
                    "same_as_address": true,
                    "source": "site", "source_hid": "...", "source_path": "Americas > Central > Site-2",
                    "overrides_hid": "...", "overrides_path": "Americas > Central" },
  "ship_instructions": { "value": "Dock B, weekdays 08:00 to 15:00", "source": "region",
                         "source_hid": "...", "source_path": "Americas",
                         "overrides_hid": null, "overrides_path": null }
}
```

There is one entry for each role of the `contact_role` list. `source` is `own` for
what the place itself has, `location` for a location above it, `site`, `region`, or
`none`. `stopped` is true where a level said "none here, and do not look further up",
and `source` then names that level. `same_as_address` says that the shipping address
is the street address of the level it came from. `overrides_hid` and
`overrides_path`, on the shipping address, the instructions and each role, name the
nearest level above the source that has one too: what the value in force overrides,
and what would be in force without it. `operator` is the operator of what is at the
place and has none from elsewhere, with its level and what it overrides in the same
way: `value` is the label with who is behind it. A page shows what is inherited in a lighter
style with the level it came from, and marks a value that overrides one from above.

**The support weight of a place** is `support_weight` on the record of a region, a site
and a location, its own, set by `POST` and `PATCH` and audited as any field. The record
of a site also answers the weight it counts at, which a place beneath does not take:

```json
{ "support_weight": "0.5",
  "effective": { "support_weight": { "value": "1", "source": "own", "source_hid": "0193a1f4-...",
                                     "raised_from": "0.5" } } }
```

`source` is `own`, `setting` where the site gives none and `default_site_weight` is
set, or `none`; `raised_from` is the weight before `minimum_site_weight` raised it, and
blank where it was not raised. A region and a location count their own alone. An item
answers `effective.support_weight` in the same form, with `catalog` for its model's
weight and `setting` for `default_item_weight`, and so does a circuit (P-155).

**The time zone of a place** is `time_zone` on the record of a site, set by `POST` and
`PATCH`, and blank where the site has the application's. The record of a site and of a
location answers the zone in force, with where it is from:

```json
{ "time_zone": null,
  "effective": { "time_zone": { "value": "America/New_York", "source": "setting" } } }
```

`source` is `own` on a site that has one, `site` on a location of such a site, and
`setting` where it is the setting `time_zone`. A name that is not in the server's list of
time zones is a `422` on `time_zone`. A region answers none (P-339).

**The map of a place** is `map_url` on the answer of a site and of a location, in a list
as on its own: the setting `map_link` with `{latitude}` and `{longitude}` each replaced
by the place's coordinates, as the answer writes them, six places of decimal degrees
(P-229, P-236):

```json
{ "latitude": "41.878100", "longitude": "-87.629800",
  "map_url": "https://www.google.com/maps/search/?api=1&query=41.878100,-87.629800" }
```

It is null where the place has no coordinates of its own, which are not inherited, and
where the setting is blank, as an installation with no access to the internet sets it,
or holds a value stored before its rule was what it is, which the rule now refuses.
Nothing else of the place is in it. A region has no coordinates and no `map_url`.

### Countries and states

Since 0.9.18 the country and the state of every address, the street address of a site
and of a location and the shipping set of a region, a site and a location, are chosen
from two lists that an Admin keeps under Choices (P-318, P-321). A new inventory, by
install or by the upgrade to 0.9.18, starts with every country of the Americas, 55, and
their 633 subdivisions; Puerto Rico, Guam, the US Virgin Islands, American Samoa and the
Northern Mariana Islands are states of the United States, beside its fifty and DC.

`GET /countries` answers every country, `{hid, code, name, row_version, created_at,
updated_at}`, the United States first however it is named, then the rest by name.
`GET /states?country=MX` answers the states of one country by name, the country given
by its code or its name, a `422` on `country` where no country is so named, and with no
`country` the states of every country, each country's together in the order of the
countries: `{hid, country, code, name, row_version, created_at, updated_at}`. Both are
read by every role.

`POST /countries` takes `code`, two letters kept in capitals, and `name`, up to 100
characters, each unique without regard to case; `POST /states` takes `country`, by its
code or its name, `code`, one to three letters and digits kept in capitals, the part of
its ISO 3166-2 code after the hyphen, `TX` and not `US-TX`, and `name`, the code and the
name unique within the country. `PATCH /countries/{hid}` and `PATCH /states/{hid}` take
`name`, `code` and the `row_version`. Each is an Admin's, `403` for any other role, and
audited. A code that an address holds is not changed, a `409` on `code` that names the
first place that holds it and how many more do; a country's code that no address holds
is changed, and its states go with it, each change audited. A state's country is not
changed. The United States, `US`, is renamed and keeps its code, a `422` on `code`;
`USA`, `U.S.`, `U.S.A.` and `United States of America` name it and no other country.
`DELETE /countries/{hid}` removes a country that no address holds, with its states,
none of which an address may hold, in one change: each state's removal is audited, and
the country's event holds its `code`, its `name` and `states`, each as `TX Texas`. The
United States is not removed, a `409`. `DELETE /states/{hid}` removes a state that no
address holds. A state is held by an address whose `state` is its code and whose
country in force is its country, a blank country being the United States.

**An address.** `country` and `ship_country` hold the code of a listed country, or are
blank. `POST` and `PATCH` of a region, a site and a location, a file and the CLI give a
country by its code or its name, without regard to case or to the spaces around it, or
as `USA`, `U.S.`, `U.S.A.` or `United States of America` for the United States, and it
is kept as its code. A blank country is read as the United States wherever any other
field of that set is filled, and is not written so. `state` and `ship_state` hold,
where the country in force has states listed, the code of one of them, given by its code
or its name and kept as its code, or are blank; where the country has none listed, text
as typed, as before. A value that no list holds is a `422` at its field, which names
the list: `GET /countries`, or `GET /states?country=MX` for the country in force. A
country or a state held from before that no list holds, which the upgrade kept as it
was typed, is kept until the state or the country in force of that set is changed,
when both are checked; a change of anything else of the place goes through, and so does
the value sent back as it is held. A country given is the code it resolves to, stored as
given, and changes the country only where the country in force is another: `Mexico` or
`mx` given for `MX`, or `US` for a blank country of a set that has another field, which
is the United States in force, changes none, and a state held that no list holds stays
(after the review of 0.9.18).

Beside its fields, the answer of a site and of a location holds `country_name`,
`state_name`, `ship_country_name` and `ship_state_name`, and that of a region the two of
the shipping set, read from the lists when it is read: the name of the code, the United
States' for a blank country of a set that has any other field, and null where the value
is blank or in no list. The shipping address in force of `GET .../{hid}/effective`
answers `country_name` and `state_name` in its `value`, with its source as before.

```json
{ "city": "Monterrey", "state": "NLE", "country": "MX",
  "country_name": "Mexico", "state_name": "Nuevo León",
  "ship_state": null, "ship_country": null, "ship_country_name": null, "ship_state_name": null }
```

`GET /places/unlisted-addresses`, for every role, pages with `limit` and `offset` each
country and state that the street address or the shipping set of a region, a site or a
location holds and no list holds: what the upgrade left for a person to choose. A row
is `{level, hid, name, path, record_status, set, field, value}`: `level` is `region`,
`site` or `location`, `set` is `street` or `shipping`, `field` the field of the place
that holds it, `country`, `state`, `ship_country` or `ship_state`, and `value` what it
holds, as it was typed. The rows are by the path of the place, the street address first,
the retired and the drafts among them. A country no list holds is listed; a state is
listed where the country in force has states listed and the state is none of them, and
the state of a country no list holds is judged once the country is chosen. A removal of
a country or a state that an address holds is refused, so no removal adds a row to it.
The first state an Admin adds to a country does: a state typed as text for that country,
as one is for a country with no states listed, is then one that no list holds. It is
kept as it was typed, a change of anything else of the place goes through, and it is
listed until a person chooses it (after the review of 0.9.18).

Before an inventory is moved by Export everything, the values listed here are chosen:
loaded into an empty inventory, the row of a region, a site or a location whose address
holds a country or a state that no list holds is rejected at that field, as the API
refuses the value (the owner's answer of 2026-11-22: refuse, and fix first).

## Contacts of agreements and contracts

`GET /agreements/{hid}/contacts` lists the contact records an agreement names, by role
and then by priority, and `GET /contracts/{hid}/contacts` those a contract names of its
own. Each is a naming: its HID, the record it is of in `agreement_hid` or
`contract_hid`, its `role`, `account_manager` or `support_contact`, its `priority`, and
the contact as its record is now, with its name, organization, email address,
telephone number and record status.

`POST` names a contact with a `contact_hid`, a `role` and, if it is wanted, a
`priority`: left out, one more than the highest there is for that record and role. A
contact is named once for one record and one role, and a second time is a `409` that
names `contact_hid`. A retired agreement or contract takes no new contact, and a
retired contact is not newly named: both are a `422`. A contact that is retired later
stays where it is named, marked so. `PATCH` changes the role, the priority or the
contact of a naming, which stays with its record, and a `priority` of `null` is a `422`,
since a contact has a place in the list; `DELETE` removes one that was a
mistake: the audit event of the removal holds what it was. Each is a change of the
Inventory role, audited as `contract_contact`.

The record of an agreement and of a contract answers its own namings in `contacts`,
and in `effective` the lists in force, `account_managers` and `support_contacts`, each
as `{ "value": [ ... ], "source": ..., "source_hid": ... }` with the namings in the
order they are listed. For each role by itself a contract has its own where it names
any, with the source `own`, else those of the agreement it is grouped into, with the
source `agreement`, else none, with the source `none`. An agreement has its own or
none. Nothing is copied: a change of a contact record shows on every record that names
it and on every contract that has it from its agreement, and no agreement or contract
is written to. The free text of `account_manager` and `support_contact` stays beside
them, and is inherited by itself as before.

## Circuits

`GET /circuits/{hid}` answers the circuit's own fields, as the [data
model](data-model.md#circuits) page names them, and what is worked out when it is read:

```json
{ "hid": "0193a1f4-...", "name": "Site-2 internet", "enterprise_circuit_id": "EC-0042",
  "circuit_type": "internet", "port_mbps": "1000.00", "down_mbps": "200.00", "up_mbps": "20.00",
  "speed": "1G / 200M / 20M",
  "a_location_hid": null, "a_note": "carrier network",
  "z_location_hid": "0193a1f4-...", "z_group_hid": null, "z_group": null, "z_note": null,
  "cost_side": "a",
  "cost_site_hid": "0193a1f4-...", "cost_site_path": "Americas > Central > Site-2",
  "carrier_hid": "0193a1f4-...", "carrier_circuit_id": "EXT/12345/000/EXTL",
  "a_installed_on": "2027-03-29", "a_activated_on": "2027-04-10", "a_disconnected_on": null,
  "z_installed_on": "2027-04-02", "z_activated_on": null, "z_disconnected_on": null,
  "monthly_cost": "1000.00", "annual_cost": "12000.00", "in_service": true,
  "at_other_side": { "in_service": true, "monthly_cost": "1000.00" },
  "a_side": null,
  "z_side": { "location_hid": "0193a1f4-...", "name": "Building 1",
              "path": "Americas > Central > Site-2 > Building 1",
              "site_hid": "0193a1f4-...", "site_path": "Americas > Central > Site-2",
              "region_hid": "0193a1f4-...", "record_status": "active" },
  "carriers": [ { "hid": "...", "vendor_hid": "...", "vendor": "Example Local Exchange",
                  "role": "last_mile", "side": "z", "carrier_circuit_id": "LEC-778-0001",
                  "priority": 1, "notes": null } ],
  "costs": [ { "hid": "...", "description": "Port", "monthly_cost": "850.00", "vendor_hid": null,
               "vendor": null, "starts_on": null, "ends_on": null, "in_date": true } ],
  "devices": [ { "hid": "...", "side": "z", "interface": "GigabitEthernet0/0/1",
                 "item_hid": "...", "group_hid": null,
                 "name": "site2-rtr-01", "record_status": "active" } ],
  "groups": [ { "hid": "...", "name": "Internet access", "kind": "collection",
                "z_side": false, "record_status": "active" } ],
  "effective": {
    "support_weight": { "value": "2.00", "source": "setting", "source_hid": null },
    "down_mbps": { "value": "200.00", "source": "own", "source_hid": null },
    "up_mbps": { "value": "20.00", "source": "own", "source_hid": null },
    "z_installed_on": { "value": "2027-04-02", "source": "own", "source_hid": null },
    "z_activated_on": { "value": "2027-04-10", "source": "a_side", "source_hid": null },
    "z_disconnected_on": { "value": null, "source": "none", "source_hid": null },
    "account_managers": { "value": [ "..." ], "source": "vendor", "source_hid": "0193a1f4-..." },
    "support_contacts": { "value": [ "..." ], "source": "vendor", "source_hid": "0193a1f4-..." },
    "site_contacts": { "a": [], "z": [ { "role": "technical", "value": [ "..." ],
                                         "source": "site", "source_hid": "0193a1f4-..." } ] } } }
```

A side with no location is `null` in `a_side` or `z_side`. `z_group_hid` is the carrier
network the Z side reaches, a circuit group of the kind `network`, and `z_group` that
group, its `hid`, `name`, `kind` and `record_status`, or `null`. `groups` is every
group the circuit is in, by name, each once: those it was added to, with `z_side`
false, and the network its Z side names, with `z_side` true, also where it was added
to that one by hand. `effective.z_installed_on`, `effective.z_activated_on` and
`effective.z_disconnected_on` are the Z side's dates in force, its own with the source
`own`, or the A side's with `a_side`, or blank with `none` (P-320); `in_service`,
`monthly_cost` and `annual_cost` follow the dates of the side `cost_side` names.
`at_other_side` says what `in_service` and `monthly_cost` would be today if the
circuit were counted at its other side, whose dates would then decide: a draft's
`monthly_cost` there is what it would cost as planned (P-374 (5)).
`down_mbps` is the rate a device at either end receives at, and `up_mbps` the rate it
sends at (P-330, P-388). `carriers` is the segments of the circuit's path, each with its
carrier, by priority (P-347). A
list leaves `carriers`,
`costs`, `devices`, `groups` and the contacts out of each row, as `null`, which its own
routes and the record answer; `fields` may ask for them. The record also answers
`owner_exception` and `owner_exception_reason`, as an item does. A new circuit with no `cost_side` takes
the setting `circuit_cost_side`. A request that leaves both sides with no location,
gives a side with no location no note, or a Z side with no location and no network no
note, gives a rate with no port speed or above it, puts an activation before the
installation or a disconnection before the activation, on either side, the Z side's
dates read as they are in force, so that a change of an A side's date may be refused
at the Z side's field it puts out of order, gives the Z side a location and a network
both, names on the Z side a group of the kind `collection`, a retired network or one
there is not, brings a circuit back while its network is retired, or gives a carrier's
ID with no carrier, is a `422` that names the field; an
enterprise circuit ID or a carrier's ID that another circuit has is a `409` that
names it.

**Retiring.** `POST /circuits/{hid}/retire` refuses a circuit whose cost side is
disconnected on a day still to come. The day is the disconnection in force of the side
`cost_side` names, as `in_service` reads it. Today is the server's day, in the
application's time zone. The refusal is a `422` at `record_status`: `the circuit is
disconnected on 2027-03-31: retire it on that day or after`. A later disconnection of
the other side does not hold the circuit back. A circuit with no such disconnection,
one disconnected today or before, and a draft are retired as before. A change of a
retired circuit that moves its cost side's disconnection in force to a day to come is a
`422` at that date's field, and so is a change of `cost_side` to a side disconnected
on a day to come: `the circuit is retired: bring it back first`. Any other change of a
retired circuit is taken. A circuit retired before 0.9.26 with such a day stays as it
is, and costs until that day. The circuit list finds such circuits, with
`include_archived` and today's date in the filter: `record_status:eq:retired
cost_side:eq:a a_disconnected_on:gt:2026-12-17` finds those counted at the A side, and
`record_status:eq:retired cost_side:eq:z effective.z_disconnected_on:gt:2026-12-17`
those counted at the Z side (P-380). A change and Retire look at `row_version` before
these rules. So a page that read a circuit before another person retired it, or gave it
a disconnection to come, is told that the circuit has changed: a `409`, and the page
offers to load it again. A request at the circuit's own version is refused as above
(P-384).

**Its parts.** `GET /circuits/{hid}/carriers`, `/costs`, `/devices` and `/contacts`
list the segments of its path, its cost lines, the devices it connects and
the contacts it names of its own. `POST` adds one, `PATCH` changes one, and `DELETE`
removes one that was a mistake, the audit event of the removal holding what it was;
each takes the Inventory role. A part has a `row_version` of its own, which a `PATCH`
names, and the circuit's is not asked for, as a contact of a contract does not ask for
its contract's. A segment, under `/carriers`, has a `vendor_hid`, its carrier, and a
`role`, with `side`, `a`, `z` or `null` for neither, `carrier_circuit_id`, `priority` and
`notes`. A `PATCH` that gives a `priority` of `null` is a `422`: a segment has a place in the
list. A `POST` that leaves `vendor_hid` out takes the circuit's primary carrier, and is a
`422` where it has none. A carrier may have several segments. Two with the same carrier,
role and side each need an ID, and an ID is one segment's: either is a `409` that names
`carrier_circuit_id`. A device is an `item_hid` or a `group_hid` on a `side`, once, with
`interface`, the port the circuit lands on, as it is typed; a contact
is a `contact_hid` with a `side`, blank for one of the carrier's, and a `role`, once for
one side and role. A retired circuit takes no new part, and a retired item, group,
vendor or contact is not newly named: each is a `422`. `POST /circuits/{hid}/devices`
takes several devices at once, as `members` of a group does: `devices`, each an
`item_hid` or a `group_hid` with its `side`. A cost line's `vendor_hid` is the circuit's
primary carrier or the carrier of one of its segments, blank being the primary, and any
other vendor is a `422` that names it. A carrier that a line names stays one of the
circuit's: the segment that alone has it is not removed, a `409`, nor given another carrier,
a `422`; and the primary carrier is not replaced while no segment has it, a `422`.

**Its contacts.** `GET /circuits/{hid}/contacts` lists the carrier's first, then those of
the A side and of the Z side, each by role and then by priority. A contact named once
more for the same side and role is a `409` that names `contact_hid`. Left out, the
`priority` is one more than the highest there is for the circuit, the side and the
role. With no side the role is `account_manager` or `support_contact`, and with a side
a value of the `contact_role` list. A `PATCH` may change the side, the role, the
priority or the contact of a naming, which stays with its circuit, and its role is then
one that its side takes. One that gives a `priority` of `null` is a `422`: a contact has a
place in the list. The contacts are audited as `circuit_contact`.

**Its contacts in force.** `effective.account_managers` and `effective.support_contacts`
are each the list in force for the role: with the source `own` and the circuit in
`source_hid` where the circuit names any of its own in the role, with `vendor` and its
primary carrier where it has the carrier's, and otherwise `none`. `effective.site_contacts`
has, for `a` and for `z`, one entry for each role that has contacts on that side, in the
order of the `contact_role` list: its `role`, its `value`, and `source` with
`source_hid`, which are `own` and the circuit for those the circuit names for that side,
or else the level they came from as the location of the side resolves them, `location`
for that location or one above it, `site` or `region`, with that place. Each entry of a
`value` is the naming it comes by, a contact of the circuit, of its carrier or, among
the site contacts, an assignment of the place: its `hid`, its `role`, its `priority`
and `contact_hid`, with the contact as its record is when it is read, its name,
organization, email address, telephone number and record status.

**The contacts of a vendor.** `GET /vendors/{hid}/contacts` lists the contacts a vendor
names, `account_manager` or `support_contact`, by role and then by priority, and `POST`,
`PATCH` and `DELETE` work as they do for a contract (see "Contacts of agreements and
contracts"), audited as `vendor_contact`. The record of a vendor, in the list of
vendors as well, answers them in `contacts`.

**Where a circuit is.** The record of an item and of a device group answers `circuits`,
each with its HID, name, enterprise circuit ID, side and interface, the HID of the
connection, `link_hid`, and the circuit's `record_status`, to be read only. The list of
circuits finds those with a side at a location, or at or beneath a site or a region, by
`location:within:`, which a location's page asks for.

**Circuit groups.** `GET /circuit-groups/{hid}` answers the group's fields, its `kind`,
`network` or `collection`, `collection` where a new group gives none, and a network's
`carrier_hid` with `carrier`, the vendor's `hid` and `name`; `circuits`,
how many it has, `in_service`, how many of them are in service today, and their
`monthly_cost` and `annual_cost`, each circuit once. A network's circuits are those
added to it and those whose Z side names it (P-320). `GET /circuit-groups/{hid}/members`
lists its circuits by name, paged, each once, with its `circuit` and `z_side`, true
where the circuit names the group on its Z side, and `hid` and `created_at`, the
membership's, which are `null` for a circuit that is there by its Z side alone. Each
`circuit` has `in_service` and `monthly_cost` as the list of circuits with drafts has
them: a draft is not in service, and shows what it will cost (P-362).
`POST` adds circuits,
`circuit_hids`, several at a time, each once, a circuit already added to the group being a
`409`, and one that names the group on its Z side being added and kept, so that it
stays when its Z side is changed; and
`DELETE /circuit-groups/{hid}/members/{member_hid}` takes one out, the audit event
holding what it was, a circuit whose Z side names the group staying listed by it. A
retired group takes no circuit, and a retired circuit is added
to none. A `carrier_hid` on a collection, a retired vendor newly named, or a change of
`kind` to `collection` while a circuit, retired or not, names the group on its Z side,
is a `422` that names the field, the last saying how many circuits name it. The
retirement of a network that a circuit that is not retired names on its Z side is a
`409` that says how many, and names them.

## Reference files

A reference is a file that `hirdir` keeps, or a link to one kept elsewhere, with a
title and a kind, on one record or more: a region, a site, a location, a catalog entry,
a circuit or an item ([data model](data-model.md#reference_files-and-reference_attachments),
P-158 to P-162).

**Uploading.** `POST /reference-files` takes the file itself as the body of the
request, as an import does (D-80), and in the address `title`, `kind`, `file_name`,
which gives its extension, and `attach_to`, the HID of a record it goes on,
given once for each record, at least once and at most 100: the address of a request
holds no more, and more records are given the reference afterwards with `POST
/reference-files/{hid}/attachments`. Notes, which may be long, are given afterwards
with `PATCH`, since nginx holds the address of a request to a few kilobytes. A body over
`max_reference_megabytes`
is a `413`; an extension that `reference_file_types` does not take, or content that is
not what the extension says, a `422` with the reason; a record that is not one of the
six kinds, a `422` naming it; and content that a record has already, under any
reference, a `409` that names that reference. The answer is `201` with the reference.
`POST /reference-files/links` makes a link from a JSON body of `title`, `kind`, `url`,
`notes` and `attach_to`, a list of HIDs.

```json
{ "hid": "0193a1f4-...", "title": "Building 1, second floor", "kind": "floor_plan",
  "form": "file", "file_name": "b1-floor-2.pdf", "media_type": "application/pdf",
  "size_bytes": 4718592, "sha256": "9f86d081...", "url": null, "notes": null,
  "shown_in_page": false, "content_missing": false,
  "attachments": [ { "hid": "...", "record_type": "location", "record_hid": "...",
                     "label": "Americas > Central > Site-2 > Building 1 > Floor 2" } ],
  "attachment_count": 1, "row_version": 1,
  "created_at": "2026-11-16T15:04:05Z", "created_by": "...", "updated_at": "...", "updated_by": "..." }
```

The `label` of an attachment is what the record is known by: a place by its path, a model by its vendor and PID, a circuit by its label, and an item by the first it has of its name, host name, serial number and asset tag. Until 0.9.27 it named an item by its host name first (P-383 (2)).

`shown_in_page` is true for a JPEG, PNG, GIF or WebP picture, which the web UI shows;
every other file is downloaded. `content_missing` is true only after a restore that was
told to go on without some content (P-161).

**Reading and downloading.** `GET /reference-files/{hid}` answers one, with the
records it is on. `GET /reference-files/{hid}/content` answers the content, byte for
byte, as `Content-Type` its `media_type`, with `Content-Disposition: attachment` and
its file name, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox;
default-src 'none'` and `Cache-Control: no-store`, and is an audit event, `download`.
It is not compressed again, but for a text file, which is compressed on the way as any
answer of more than a kilobyte is, and arrives as it was. A link has no content, and asking for it is a `422`; content missing
after a restore is a `404` that says so. `GET /reference-files` lists every reference,
paged with `limit` and `offset`, sorted by `sort` over `title`, `kind`, `form`,
`file_name`, `size_bytes`, `attachment_count`, `created_at` and `updated_at`, title
first unless asked, and narrowed by `kind`, by `form`, `file` or `link`, and by
`title`, which the title contains without regard to case.

**What a record has.** `GET /locations/{hid}/references`, and the same under
`/regions`, `/sites`, `/catalog-entries`, `/circuits` and `/items`, lists what the
record has, paged with `limit` and `offset`: its own first, then each level it stands
under, nearest first, as the data model tables, and within a level by title. Each entry
is the reference, as above, with `attachment_hid`, the attachment it is listed by,
`source`, `own`, `catalog`, `location`, `site` or `region`, `source_hid` and
`source_label`, the record it is attached to, by the `label` of its attachment. A reference attached
at two levels is listed at the nearer.

**Changing.** `PATCH /reference-files/{hid}` changes `title`, `kind`, `notes`, and the
`url` of a link, with `row_version`. `PUT /reference-files/{hid}/content` takes a new
edition as its body, with `file_name` and `row_version` in the address, and is checked
as an upload is; the reference keeps its HID, title, kind and attachments, and the
content it had is deleted unless another reference holds it too. `POST
/reference-files/{hid}/attachments` takes `records`, a list of up to 1,000 HIDs, and
puts the reference on each; a record that has it already is passed over, and the
answer is the reference. `DELETE /reference-files/{hid}/attachments/{attachment_hid}`
removes it from one record and answers `{ "erased": false }`, or `true` when that
was the last record and the reference was deleted with it. `DELETE /reference-files/{hid}`
deletes it from every record at once. Each of these is an audit event of the reference,
`create`, `update`, `replace_content`, `attach`, `detach` or `erase`, and a deletion's
event holds the title, kind, file name, size, checksum and the records it was on.

The body of any other request stays at the limit of an import, `max_megabytes`: one that
says a larger length is refused by the application itself, whatever nginx lets through,
and the rest of it is read and thrown away first. An upload and an import also hold a
body that does not say its length to their limits as they read it; nginx, which reads a
body whole before it passes it on, always says it.

## CLI

`hirdir` is one command with two halves.

**Client commands** talk to the API and work from any machine:

```bash
hirdir sign-in                                   # asks for username and access code
hirdir whoami                                    # who is signed in, their role, contact and operators
hirdir profile show                              # your own profile
hirdir profile set --phone '+1 555 0100' --organization 'Example Networks'
hirdir profile set --label KL --colour '#1f6feb' # of your operator; --operator LABEL where you have several
hirdir profile access-code                       # asks for the code you have and the new one
hirdir profile access-code --generate            # asks for the code you have; the server makes the new one, printed once
hirdir items list --filter 'lifecycle_state:eq:Prod location:within:Americas > Central'
hirdir items show FCW0000X001                    # by HID, serial number, asset tag or name
hirdir items set <hid> disposition=Spare expected_online=false
hirdir items set <hid> watch=ping                # a tool pings it, and polls no SNMP
hirdir items set --filter 'tags:has:refresh-2030' owner='Voice Services'          # preview
hirdir items set --filter 'tags:has:refresh-2030' owner='Voice Services' --apply
hirdir items transition <hid> Down --reason maintenance
hirdir items transition PS-A inherit             # a minor item: the standing of the item it is in
hirdir items set PS-A parent=FCW0000X002 position=PS-B
hirdir groups list --filter 'type:eq:stack'
hirdir groups show site2-sw-stack1               # by HID or name; --include-past for who has left
hirdir addresses list --filter 'network.label:eq:Red'
hirdir geography tree                            # regions, sites and locations, with what is in each
hirdir geography tree --root 'Americas > Central' --no-locations
hirdir locations show 'Americas > Central > Site-2 > Building 1 > Room 102'
hirdir sites move 'Americas > Central > Site-2' 'Americas > East'
hirdir items set <hid> location='Americas > Central > Site-2 > Building 1 > Room 102'
hirdir items set --filter 'tags:has:for-site-3' planned_location='Americas > Central > Site-3 > Suite 300' --apply
hirdir contacts list --filter 'organization:contains:Operations'
hirdir operators list                            # the labels, who is behind each, internal or external, which are open
hirdir operators assign LM robin.achterberg@example.net   # hand over what LM looks after
hirdir operators assign LM --open                # nobody behind it for now
hirdir operators release LM                      # the label stands for nothing: the next level up decides
hirdir operators retire LM --user keep --contact keep --operator KL=keep   # the same, with who is behind it kept
hirdir contacts retire kim.lee@example.com --dry-run   # what is linked to the contact, and nothing sent
hirdir contacts retire kim.lee@example.com --user retire \
    --operator 'KL=hand_over:sam.okafor@example.com' --operator LM=retire   # the person, in one change
hirdir users list --retired                      # the retired accounts as well; --retired-only for them alone
hirdir users list --kind agent                   # one kind: person, service or agent, each agent with its person (P-316)
hirdir users retire klee --contact keep --operator KL=keep --operator LM=open   # an Admin: the account alone
hirdir users bring-back klee --contact --role viewer   # an Admin: with its retired contact, a role and a new access code
hirdir users retire sam --contact retire --agent agent-reconcile=hand_over:klee   # an agent of sam's to another person (P-316)
hirdir users bring-back agent-reconcile --for klee --role inventory   # an agent whose person is retired, to another
hirdir items set --filter 'group.name:eq:site2-sw-core' operator=LM --apply
hirdir items list --filter 'effective.operator_hid:empty:true'    # what nobody is assigned to
hirdir report summary --by operator              # who looks after how much
hirdir report summary --by site --operators      # and who is involved at each site
hirdir vendors portfolio Cisco --format csv --output cisco-renewal.csv
hirdir import items.csv --entity items                 # preview only; of more than 100 rows, waited for
hirdir import big.csv --entity items --no-wait        # a preview of more than 100 rows left to the server
hirdir import items.csv --entity items --apply         # waits for the end, saying how far it has got
hirdir import items.csv --entity items --apply --skip-rejected
hirdir import items.csv --entity items --apply --no-wait   # leaves it to the server
hirdir import vms.csv --entity items --system "Example vCenter" --complete   # what the tool reports, and no more
hirdir import seen.csv --entity items --mode update    # changes only what is there, and names what it did not find
hirdir imports show <hid> --wait                       # how far a preview or an apply has got, until it ends
hirdir imports apply <hid>                             # a stored preview, or one that stopped, resumed
hirdir imports created <hid>                           # the records it made, and what each is now
hirdir items retire <hid> <hid> <hid>                  # several at once, for the Inventory role
hirdir items delete <hid> <hid> --reason 'a wrong file'    # an Admin: says what it would do, and asks
hirdir groups retire site2-sw-stack9
hirdir groups delete <hid> --reason 'a wrong file' --yes
hirdir items make-stack site2-sw-access-07 --name site2-sw-stack12 --member FCW0000X008
hirdir replacements remove <hid> --reason 'recorded on the wrong switch'   # an Admin: asks first
hirdir export items --filter 'tags:has:refresh-2030' --format json --output refresh.json
hirdir export items --own-values --place-codes --output items.csv   # places as S2 > R102
hirdir export --all --output everything.zip      # every table, whole, a file to each in one zip
hirdir export --format netops --audience vakr --output vakr.json   # the bundle that vakr reads
hirdir report summary --by health --format json
hirdir report management                         # by site
hirdir report management --by owner
hirdir report duplicates
hirdir report coverage --section uncovered       # in service, and under no contract
hirdir report end-of-life --date ldos --section approaching
hirdir report replacements --filter 'reason:eq:rma'
hirdir report capacity                           # the balance, with and without the drafts
hirdir agreements list                           # the support agreements, and how many contracts each groups
hirdir contracts list --filter 'status:eq:active'
hirdir contracts list --filter 'agreement.name:eq:Cisco Enterprise Agreement'
hirdir contracts set CON-2026-0107 agreement='Cisco Enterprise Agreement'   # roll it in
hirdir contracts show CON-2026-0001              # the contract, and what it covers
hirdir contracts cover CON-2026-0001 --filter 'tags:has:refresh-2030' --apply
hirdir contracts renew CON-2026-0001 --number CON-2027-0001 --from 2027-01-01 --to 2027-12-31
hirdir contracts renew CON-2026-0001 --withdraw   # the term that was still to begin
hirdir agreements renew 'Cisco Enterprise Agreement' --from 2028-01-01 --to 2030-12-31 \
hirdir agreements add-contact 'Cisco Enterprise Agreement' jordan.reyes@example.com --role account_manager
hirdir contracts add-contact CON-2025-0002 casey.lund@example.com --role account_manager
hirdir contracts remove-contact CON-2025-0002 casey.lund@example.com --role account_manager
    --member CON-2026-0002=new:CON-2028-0002 --member CON-2026-0005=ends
hirdir renewals                                   # the worklist, by vendor and agreement
hirdir renewals --section renewal_pending --format csv --output pending.csv
hirdir report coverage --section overlapping     # under more than one contract
hirdir purchases list
hirdir purchases show RITM0012345                # the request and its lines, with what is still to come
hirdir purchases receive RITM0012345/1 --serial FCW0000X101 --serial FCW0000X102
hirdir purchases receive RITM0012345/1 --count 4 # arrived, with nothing to know them by yet
hirdir systems list                              # the external systems
hirdir registrations list --filter 'system.name:eq:NetWatch'
hirdir items set site2-sw-01 --register NetWatch   # ask NetWatch to take it
hirdir items set --filter 'catalog.type:eq:switch' --register NetWatch --unregister 'Config Vault' --apply
hirdir external-ids list --filter 'record_type:eq:site'   # the IDs entered for records
hirdir capacity list                             # the lines of supply and of other work
hirdir capacity record --note 'a contractor started'   # this week's balance, recorded again now
hirdir capacity records                          # the balance week by week, the oldest first
hirdir report capacity --try default_item_weight=1 --try weight_per_resource_unit=250 \
    --try-staff-add 'Network engineer, new=2x1' --try-staff-leave-out 'Junior network engineer'
hirdir circuits list --filter 'circuit_type:eq:internet effective.down_mbps:lt:100'
hirdir circuits show EC-0042                     # by HID, enterprise circuit ID or name
hirdir circuits set EC-0042 cost_side=z          # count it at the far end
hirdir circuits set EC-0051 z_group='Example MPLS East' z_activated_on=2027-04-17
hirdir circuits add-contact EC-0042 noc@example.net --role support_contact
hirdir circuit-groups show 'Internet access'     # its circuits, and what they cost
hirdir circuit-groups show 'Example MPLS East'   # a network: its carrier, and each circuit's Z side
hirdir circuit-groups add 'Internet access' EC-0042 EC-0043
hirdir vendors add-contact 'Example Telecom' jordan.reyes@example.com --role account_manager
hirdir report circuit-costs --year 2027 --by site
hirdir references add b1-floor-2.pdf --to 'location:Americas > Central > Site-2 > Building 1 > Floor 2' \
    --kind floor_plan --title 'Building 1, second floor'
hirdir references add rack-*.jpg --to 'location:Americas > Central > Site-2 > Building 1 > Room 102' \
    --kind photograph                            # several at once, each titled by its file name
hirdir references add c9300-admin.pdf --to 'model:Cisco C9300-24P' --to 'model:Cisco C9300-48P' \
    --kind administration_guide
hirdir references link https://docs.example.com/c9300 --to 'model:Cisco C9300-48P' \
    --kind data_sheet --title 'Data sheet'
hirdir references list --of 'location:Americas > Central > Site-2 > Building 1 > Room 102'
hirdir references list --of item:FCW0000X001    # its own, its model's, and those of where it is
hirdir references get <hid> --output b1-floor-2.pdf
hirdir references replace <hid> c9300-admin-2027.pdf  # a new edition, on every model at once
hirdir references attach <hid> --to 'model:Cisco C9300-24UX'
hirdir references detach <hid> --from 'model:Cisco C9300-24P'
hirdir references remove <hid>                   # deletes it from every record, after asking
```

A record is named for `--to`, `--from` and `--of` as its kind and the text the other
commands take for it, `location:`, `site:` and `region:` with a path, `model:` with the
vendor and the PID or an alias of it, `item:` with a serial number, an asset tag or a name, and
`circuit:` with an enterprise circuit ID or a name; or by its HID alone. `add` of
several files uploads them one after another and says what became of each; one that is
refused leaves the others as they went.

| Subject · Rule |
|---|
| **Server and token** `--url` and `--token`, or `HIRDIR_URL` and `HIRDIR_TOKEN`, or `~/.config/hirdir/config.toml`, in that order |
| **Commands to run next** A command that the CLI prints for a person to run next, such as `hirdir imports apply HID`, names the server with `--url` where the command was given `--url`. Pasted without it, the command would ask the server of `HIRDIR_URL` or of `hirdir sign-in`, or none. Each word is quoted for a shell where it needs it. The token is never printed: whoever gave it by `--token` gives it again (P-364) |
| **Output** A table on a terminal. `--format json` or `csv` for scripts. Data on stdout, messages on stderr |
| **Lists** `hirdir items list`, and `vendors`, `catalog`, `owners`, `tags`, `networks`, `addresses`, `groups`, `regions`, `sites`, `locations`, `contacts`, `operators`, `agreements`, `contracts`, `purchases`, `systems`, `registrations`, `external-ids`, `circuits`, `circuit-groups` and `capacity` in its place, take `--filter`, `--sort` and `--columns`. A table shows the first 50 rows, or as many as `--limit` says. As `csv` or `json` a list is every row, and is the very file that `hirdir export` writes for the same filter, sort and columns |
| **Times** In a message or a table, the application's time with the name of the zone, as the web UI shows it. `--format json` and `csv` carry what the API sends, in UTC |
| **Exit codes** `0` done, `2` usage, `3` not signed in or not allowed, `4` validation or rejected rows, `5` conflict, a row left out as stale among them, `6` server or network, an apply that stopped, or a preview in the background that failed |
| **A refusal** The server's words on stderr, `hirdir: the dates are not valid`, then a line for each field it names, indented: `a_disconnected_on: must not be before the day it was activated, or installed`. A field's line in the very words of the refusal is left out, since the refusal says it already, as the web leaves it out (P-380). `hirdir admin` says the refusals of its rules the same way, `hirdir: the access code is not valid` and then `access_code: required, with no space at either end` (P-382) |
| **What is printed** A line for a person holds no control character: a line break or a tab in a name or a note is printed as a space, and every other one as `�`, since an escape sequence in what a device said of itself would be acted on by the terminal. JSON, and a file written to the terminal, hold each as it is |
| **`--output`** The file is written beside the one that is there and takes its place once it is whole, with its owner, its group and its permissions: an export or a report that fails, or is ended, leaves the old file as it was. A link is kept, and what it names is replaced. `/dev/stdout`, a pipe and a device are written to as they are. A file that none can take the place of, in a folder that may not be written or with an owner or a group that only root gives, is written in its place, and one that fails is then left half written |
| **Changes** Anything that changes more than one record previews first and needs `--apply` |
| **A preview** `hirdir import` and `hirdir items set` print each row that does something, with each field it changes, `phone: blank → +1 (555) 010-0124`, and, where an [input format](#input-formats) writes the value in another form than the file's, the file's after it, `(in the file: 1 555 010 0124)` (P-322). A preview of more than a hundred rows, which the server works in the background (P-325), is waited for, the command saying how far it has got, `previewing: 3200 of 10000 rows`, and is then printed as any preview is; one that failed exits `6` with why. In the mode `update` the counts say how many rows are `unmatched`, and a line names the first ten; they are no error, and the command exits `0` with them (P-334). After that line come the first ten unmatched rows that have a note and are not among the rows printed already, wherever they are in the file, each with its note. Where more have one, a line says how many are shown, `the first 10 of 37 unmatched rows with a note are shown`. They are read by `GET /imports/{hid}/rows?outcome=unmatched&noted=true`, and are printed after an apply too, by `hirdir imports apply` and `hirdir imports show HID` as well, with `--wait` or without it (P-358, P-364, P-377). `--no-wait` without `--apply` prints the job, `previewing`, and leaves the preview to the server, and `hirdir imports show HID --wait` waits for it later: `previewing: the server previews its 120 rows; ...`, in the same words as a command that waited and found it still previewed. While a job waits behind others, a command that waits says how many in words, `previewing: waiting, 2 jobs ahead` or `queued: waiting to be applied, 1 job ahead`, from the job's `ahead` (P-377). Where nothing of a job it waits for has moved for ten seconds, and the job's own `worker` is `not_running` (P-374), a command says once that the background work is not running and the preview waits for it, or the apply, and waits on; stopping it leaves the job to the server, which works it once that process runs. With `--apply`, the preview is waited for all the same, since only a preview is applied, and `--no-wait` leaves the apply to the server |
| **An apply** `hirdir import --apply` and `hirdir items set` wait for the server to apply the change in the background, and say how far it has got, unless `--no-wait` is given. Stopping the command does not stop the apply. The rows the apply left out as stale are listed with why, and the command exits `5`; rows the rules refused at the apply exit `4`; a job that stopped exits `6` and says how to resume it. `hirdir imports show HID` prints a stored preview of an import or a bulk edit and how far its preview in the background or its apply has got, `ahead: 2` where jobs are ahead of it, and with `--wait` waits for the end of either as an apply does. `hirdir imports apply HID` applies a stored preview, or resumes one that stopped, and waits likewise |
| **An item, by what it is known** Where a command takes an item, it takes the HID, or a serial number, an asset tag or a name that one item alone has. More than one is listed, and nothing is done. `hirdir items show` prints the item with the links of its model, and each of its replacements, the latest first, with the other item, which of the two it was, the reason, the reference and the day (P-241) |
| **A stack of one switch** `hirdir items make-stack ITEM [--name NAME] [--member ITEM]...` makes a stack of an item that is in none, by `POST /items/{hid}/make-stack`, and prints the stack; each `--member` is one more member, added as a member that joins with its name and place given up, `drop_identity` (P-243). The item's registrations that follow the node go to the stack (P-349) |
| **A replacement that was a mistake** `hirdir replacements remove HID --reason TEXT`, for an Admin, prints the replacement, its two items and its day, asks `Remove this replacement?`, and goes on only when it is answered yes, or `--yes` is given by a script; it then removes it by `POST /item-replacements/{hid}/remove` (P-238) |
| **Retiring and deleting several** `hirdir items retire ITEM...` and `hirdir groups retire GROUP...` retire the records named, each named as the commands name one, by one request of `POST /items/retire` or `POST /device-groups/retire`, and print what was retired, what went with it because it ran on it (P-247), what was retired already, what was refused with why, and what runs on it where that is why, and what was not found; `--dry-run` sends `dry_run` and prints the same of what it would do, changing nothing; anything refused or not found exits `4`, after the rest is done. `hirdir items delete ITEM... --reason TEXT` and `hirdir groups delete GROUP... --reason TEXT`, for an Admin, first ask the server what the deletion would do, with `dry_run`, and print it: what would be deleted, and each that would be refused with what depends on it. They then ask `Delete N items?`, and go on only when it is answered yes, or `--yes` is given by a script; `--dry-run` prints what would be done and stops there. A record named twice counts once. One command takes 1,000 records at most, which one request judges together, a switch with its power supplies: more is refused with how many were given, exit `2`, and nothing is done (P-227, P-228) |
| **Retiring a person** `hirdir users retire USER`, `hirdir contacts retire CONTACT` and `hirdir operators retire LABEL`, of which `hirdir operators release` is another name, retire one of the three as `POST /users/{hid}/retire`, `POST /contacts/{hid}/retire` and `POST /operators/{hid}/retire` do (P-297). Each reads `GET .../linked` and prints the chain, operator, contact, user, each with what becomes of it: `retire`, `keep`, `leave open`, `hand over to`, `retired already`, or `not said`. What becomes of each linked record is an option: `--user retire\|keep`, `--contact retire\|keep`, and `--operator LABEL=ACTION` once for each operator, the action `retire`, `keep`, `open` or `hand_over:CONTACT`, the contact by its email address, its name or its HID. An option the record has no use for is not offered: `users retire` has no `--user`. A user is named by its username or its HID, a retired one too, the whole username being looked for first, since a username may have the form of an HID, a contact by its email address, its name or its HID, and an operator by its label or its HID: the record of the command and those its options name. `--dry-run` prints the chain and the plan and sends nothing. The command holds no rule: a linked record that no option says is refused by the server, exit code `5`, with each named, and a retirement of a user by anybody but an Admin exits with `3`. `hirdir users bring-back USER [--contact] [--operator LABEL]... [--role ROLE]`, for an Admin, brings a retired account back as `POST /users/{hid}/bring-back` does, with its retired contact and the retired operators named and the role given, which the server asks of a person (P-299), and prints the role and the new access code once (P-298); `--dry-run` of a person with no `--role` is refused as the run is, exit `4`, and prints no plan as if it would be done. `hirdir users list` leaves the retired accounts out; `--retired` lists them with the rest, their state `retired`, and `--retired-only` alone (P-296). Its `KIND` is `person`, `service` or `agent`, `--kind` keeps one, and an agent is followed by `for` and its person (P-316). A retirement that retires a user takes `--agent USERNAME=retire` or `--agent USERNAME=hand_over:USER`, once for each agent answerable to it, the person handed to by username or HID, and prints each agent under the user with what becomes of it; `--agent` where no user is retired is refused by the server as the rest is. `hirdir users bring-back AGENT --for USER` brings an agent back answerable to another person, which it needs where its own is retired |
| **The records an import made** `hirdir imports created HID` lists, for a past import, each record it made with its row, its kind, its name, what it is now and its HID, and then the vendors and catalog entries it made for a row that named them; `--format json` writes the answer of `GET /imports/{hid}/created` whole, every page of it (P-234) |
| **Places by code** `hirdir export ENTITY --place-codes` writes each place the short way, as `place_codes` of `POST /exports` does (P-235). A path that a command takes, `--root` and `--filter` among them, may hold codes as a file's may |
| **Every table** `hirdir export --all` writes the zip of every table, `POST /exports/all`, CSV unless `--format json` says otherwise, to `--output`, or where none is given to the name the server gives it, in the folder the command is run in; a zip is never written to the terminal. It takes no table, `--filter`, `--sort`, `--columns`, `--own-values`, `--include-sources`, `--place-codes`, `--include-archived` or `--include-drafts`, and refuses each with exit `2`, writing nothing: each table is whole, in the form that loads back, with its stored values and its retired and drafts (P-286). The users are not in it, and are exported by an Admin from the web UI or `POST /users/export` |
| **The bundle for other tools** `hirdir export --format netops` writes the [bundle](#the-bundle-for-other-tools) of `GET /exports/netops` to `--output` or to the terminal, whole, or with `--audience NAME` for one external system, by its name, its short name or its HID. What it leaves out is said on stderr, a line to each, `left out: site Site-9: it has no code`. It takes no table, `--all`, `--filter`, `--sort`, `--columns`, `--own-values`, `--include-sources`, `--place-codes`, `--include-archived` or `--include-drafts`, and refuses each with exit `2` (P-352) |
| **A group** `hirdir groups show` takes the HID or the name, and prints the group with its health, its current members and their roles, and for a stack the master that is intended, the one that is seen, the serial number that follows, the position a member added with none takes (P-219), and why it is to be looked at, `to_review`, as `hirdir items show` does (P-350). No command adds a member by itself: a file of `device_group_members` does, by `hirdir import`, with `drop_identity`, `disposition` and `expected_online` among its columns (P-217) |
| **A place** Where a command takes a region, a site or a location, it takes the HID or the path. `hirdir regions show`, `hirdir sites show` and `hirdir locations show` print the place with what it has in force: the contacts of each role and the shipping address and instructions, each with the level it came from, its links, each as its text and its address, the time zone of a site and of a location, marked where it is the site's or the setting's, and its support weight: a region's and a location's own, and a site's in force, marked where it is the default of the setting or was raised to the minimum. An address and the shipping address are written with the names of their state and their country, as the answer gives them from the lists, a blank country beside another field being the United States, and with the value as it is held where no list holds it (P-321). The CLI has no command of the choices, and so none of the lists of countries and states: they are read with `GET /countries` and `GET /states`, and a file of either is imported and exported as any other, `hirdir import countries.csv --entity countries`. `hirdir sites move SITE REGION` gives a site another region, and `hirdir regions move REGION PARENT` a region another parent, `top` for none: one change, after which the paths and the totals follow |
| **The geography** `hirdir geography tree` prints the regions, their sites and the locations within them, indented, each with its items and components, and the items that are nowhere beneath. `--root` starts from one place, `--no-locations` stops at the sites, and `--filter`, `--include-drafts` and `--include-archived` choose the view as they do for a list |
| **Reports** `hirdir report summary` and `hirdir report management` take `--filter`, `--by`, `--include-drafts` and `--include-archived`, and print the totals and one row for each value. The management report is by site unless `--by` says otherwise. The table leaves out the filter of each row; `--format json` holds it, with the conditions of the counts, to give to `hirdir items list --filter` (P-206). `hirdir report duplicates` lists the addresses held more than once. `hirdir report coverage` and `hirdir report end-of-life` print the counts, and with `--section` the items of one of them; `hirdir report replacements` lists the replacements; `hirdir renewals` prints the renewal worklist, the counts of each list by vendor and agreement, and with `--section` the rows of one list; `hirdir report capacity` prints demand beside supply by category, the balance and the coverage, with and without the drafts, then what each line that multiplies adds and the lines it works on, and the demand and the share of each region and of what is nowhere; the support weight is printed with its parts, the items, the places and the circuits, and how many of each counted at a default and were raised to a minimum |
| **The balance over time** `hirdir capacity record` records the balance as it is now, in place of this week's record, with `--note` to say why. `hirdir capacity records` lists the records, one week to a row, the oldest first, each with the demand, the supply, the balance and the coverage of both views, whether it was corrected, and its note; `--format csv` and `json` write all of them |
| **A contract** `hirdir contracts show` takes the HID or the number, and prints the contract with the items it covers. `hirdir contracts cover CONTRACT` covers the items of a `--filter`, or the items named after it, from `--from` to `--to` or for the contract's own dates: a preview unless `--apply` is given. It sends them as many at a time as the setting `max_items_per_request` says. `hirdir contracts renew CONTRACT` gives it a new `--number` and a new period, `--from` and `--to`, in one change, and says how many items follow; a period that begins after today is kept as the next term, which `--withdraw` withdraws. `hirdir agreements renew AGREEMENT` does the same for a support agreement, with `--member CONTRACT=same`, `CONTRACT=new:NUMBER` or `CONTRACT=ends` for each contract that shares its period and is to do other than keep its number, and `hirdir agreements show AGREEMENT` prints it with the terms it had before. An earlier term of a contract marks a date that was its agreement's |
| **Contacts of a contract** `hirdir contracts show` and `hirdir agreements show` print the account managers and the support contacts in force, each with how to reach them, a retired one marked so, and on a contract those it has from its agreement marked `(agreement)`. `hirdir contracts add-contact CONTRACT CONTACT --role ROLE` names a contact, with `--priority` for its place in the list, and `hirdir contracts remove-contact CONTRACT CONTACT --role ROLE` removes one; `hirdir agreements add-contact` and `remove-contact` do the same for an agreement. A contact is named by its email address, a name that one contact alone has, or its HID |
| **A purchase** `hirdir purchases show` takes the HID or the reference of a request, and prints each line with its model, or as not tracked, and the part number procurement gave it. `hirdir purchases receive LINE` takes a line as `RITM0012345/2` and one `--serial`, `--asset-tag` or `--name` for each item that arrived, and `--count` for those that nothing is known of yet, with `--location` and `--on` for where and when |
| **A vendor** `hirdir vendors portfolio VENDOR` prints the totals, the kinds and the models. With `--format csv` or `json` and `--output` it writes the items of the vendor, one row each, with their coverage |
| **A value** `field=value` sets, `field=` clears. A field is named as a column of an import |
| **The box of a system** `hirdir items set ITEM --register SYSTEM` asks an external system to take the item, and `--unregister SYSTEM` takes the item from it, each by the system's name or HID and as often as needed; with `--filter` or `--all` and `--apply` they do so for many (P-349) |
| **The external systems of a record** `show` of an item, a group, a place and a circuit prints a line `system` for each external system that has the record, with the status of its registration and its ID there, and a line `link` for each link into one (P-341). A system that has nothing of the record, and no link to it, is left out. `show` of an item and of a group prints beside `observed_status` a line `own_admin_state` for each system whose report gave the state that people set there, `vakr: Maintenance` (P-389). With `--format json` the answer of `GET /{kind}/{hid}/systems` is in `systems`. `hirdir external-ids list` lists the IDs entered for records; they are entered on a record's page, through the API or by a file |
| **A circuit** `hirdir circuits show` takes the HID, the enterprise circuit ID or a name that one circuit alone has, and prints the circuit with its sides and their site contacts, each with the level it came from, its primary carrier and its segments, each with its role, its side and the ID its carrier gives it, the account team and the support desk in force, marked `(vendor)` where they are the carrier's, its devices with the interface it lands on at each, its cost lines with the monthly and annual totals, and its groups, the network its Z side names marked `(Z side)`; the dates of each side, the Z side's in force marked `(A side)` where they are the A side's. Of a draft it prints `in_service: false (a draft is not yet in service)`, and its monthly and annual cost marked `(what it will cost)`, as its page says (P-377 (2)). A draft that its dates do not count today costs 0.00, with no mark. `hirdir circuits set CIRCUIT field=value` changes the fields of one circuit, each named as a column of its file names it (`carrier`, `owner`, `a_location`, `z_group`, `z_activated_on`), as a change on its page does: a value given is the circuit's own, also one that is the default it has or a Z side's date the same as the A side's, and its groups are changed with `hirdir circuit-groups`. `hirdir circuits retire` retires it, and prints the server's refusal of a circuit whose cost side is disconnected on a day to come, exit `4` (P-380). `hirdir circuits add-contact CIRCUIT CONTACT --role ROLE`, with `--side a` or `--side z` for a site contact, names a contact, and `remove-contact` removes one; `hirdir vendors add-contact` and `remove-contact` do the same for a carrier. Segments, cost lines and devices are given by a file or on the circuit's page |
| **Circuit groups** `hirdir circuit-groups list` and `show GROUP`, by HID or name, the group with its kind, a network's carrier, and its circuits and their cost, each circuit whose Z side names it marked `z_side`; `hirdir circuit-groups add GROUP CIRCUIT...` and `remove GROUP CIRCUIT...`, which change the group's memberships at once, with no preview, as members are added to a device group by one request: what changes is named on the command line. A circuit that is in a network by its Z side alone is not taken out by `remove`, which says so and changes nothing: its Z side is changed with `hirdir circuits set` |
| **Circuit costs** `hirdir report circuit-costs` prints the totals and one row for each value of `--by`, for `--year`, the present fiscal year unless given |
| **Try** `hirdir report capacity --try KEY=VALUE`, as often as needed, for the six weights, `weight_per_resource_unit` and `stack_discount_pct`, `KEY=` to try a weight blank, and `--try-staff-add NAME=QUANTITYxUNITS`, `--try-staff-change LINE=QUANTITYxUNITS` and `--try-staff-leave-out LINE`, a line by its name or HID, prints the balance in force beside the one tried, a column for each view in force and tried. A part of `QUANTITYxUNITS` left blank in a change is as it is, `LINE=4x` changing the quantity alone, and a line added with no quantity has 1. Nothing is saved |
| **Your own profile** `hirdir whoami` prints who is signed in, their role and groups, and under them the contact they are, field by field, and each operator they are behind with its colour, or that the account has no contact. `hirdir profile show` prints the same as a profile, and with `--format json` the answer of `GET /auth/me`. `hirdir profile set` changes what is the person's own by `PATCH /auth/me/contact` and `PATCH /auth/me/operators/{hid}`: `--name`, `--email`, `--phone`, `--phone2` and `--organization`, each cleared by `''` but the name, and `--label` and `--colour` of their operator. A person behind several says which with `--operator`, by its label or its HID; which one is meant is settled before anything is sent. The contact and an operator are two changes, the contact first: where the change of the operator is refused, as for a label that another has, the change of the contact is kept, and the command says so on a line before the refusal, `your contact is changed (phone); your operator klee is not:`, and exits with the code of the refusal. `hirdir profile access-code` asks for the code the person has and twice for the new one, none of them shown as it is typed, or, where its input is not a terminal, reads each from one line of its input, as `hirdir admin` reads a code (P-382), changes it by `POST /auth/me/access-code`, and keeps the new session as `hirdir sign-in` does: every other session of the person has ended, a token given by `--token` or `HIRDIR_TOKEN` with them, which it says. Every role does this for itself; an account with no role is not signed in (P-299). `hirdir profile access-code --generate` asks for the code the person has alone, has the server make the new one by `GET /auth/new-access-code`, sets it as a typed one is set, and prints it once (P-300). Since 0.9.17, where a name saved by `hirdir profile set --name` is one that another contact has, which is saved as any other, the command says so on a line after the change, with how many and how to list them: `another contact is named Kim Lee: a file tells you apart by your email or your HID; hirdir contacts list --filter 'name:eq:Kim Lee' --include-archived --include-drafts lists them` (P-315), the filter written as the web writes it, as a tree in JSON where the name holds what the short form would read as a condition. `hirdir contacts` has no command that makes or changes a contact: a contact is made and changed on the web or by a file. `hirdir sign-in` of an account that holds no role prints the server's words and whom to ask, each that is set, keeps no session and exits `3`; the server refuses a service token (P-294, P-295) |
| **Secrets** Never echoed, never in logs |

**`hirdir admin`** runs on the server as root or the service user and works on the
database directly, because it must work before any account exists:

```bash
hirdir admin create-user --role admin NAME       # prints a new access code once, as long as access_code_min_length asks
hirdir admin create-user NAME --access-code      # a code of your choosing, asked for twice or read from the input
hirdir admin create-user --role admin --name 'Ada Example' --email ada@example.org NAME   # and its contact
hirdir admin create-user --group NOC --group 'Field team' NAME   # in each group by its name; a group's role is the user's (P-304)
hirdir admin create-user --no-role NAME          # a person who holds no role, with the warning that it cannot sign in (P-313)
hirdir admin create-user --kind service --role viewer NAME   # a service account, which holds tokens
hirdir admin create-user --kind agent --for sam --role inventory NAME   # an agent, answerable to sam (P-316)
hirdir admin reset-access-code NAME              # prints a new access code once, and ends every session
hirdir admin reset-access-code NAME --access-code   # a code of your choosing, as create-user takes it
hirdir admin migrate
hirdir admin backup
hirdir admin restore FILE
hirdir admin reset                               # clear the inventory; --everything for all
hirdir admin load-examples                       # the examples, into an empty inventory
hirdir admin check                               # schema version, integrity, settings
hirdir admin config                              # a complete configuration file, every key at its default
hirdir admin config --current --output config.toml.new   # with what the present file sets, set
hirdir admin serve                               # the server: what hirdir.service runs
hirdir admin work                                # the background work: what hirdir-worker.service runs
hirdir admin serve --work                        # both in one process, for development
```

`hirdir admin create-user` makes a person with a role (P-313), as New user does on
the web page (P-299): a person with no `--role` and no `--group` that grants one is
refused, exit `4`, before anything is made, with `hirdir: an account with no role does not
sign in: give --role, a --group that grants one, or --no-role`. With `--no-role` the account is made and the warning
is printed, on standard error, `NAME holds no role, and cannot sign in until an Admin
gives it one`; a group that grants a role still gives it one, and then there is no
warning. `--role` with `--no-role` is a mistake of usage, exit `2`, `hirdir: --role and
--no-role are not given together`. `--kind` is `person`, where it is left out, `service`
or `agent`, and takes the place of `--service-account` (P-316); any other is exit `2`. A
service account and an agent are made with no access code, contact or role where none is
given, each with its warning, `NAME holds no role, and its tokens are refused until an
Admin gives it one`. An agent names the person answerable for it with `--for USERNAME`:
without it, `hirdir: an agent is answerable to a person: name them with --for USERNAME`,
and `--for` with another kind, `hirdir: --for names the person answerable for an agent:
give it with --kind agent`, are each exit `2`; a username there is not, an account that
is no person or is retired, `--role admin` and a `--group` that grants Admin are each
refused by the rules, exit `4`, with nothing made. The agent made prints `created NAME,
an agent answerable to sam, with the inventory role`, and, where sam holds no role or is
disabled, `NAME's tokens are refused while sam holds no role`.

`--access-code` of `hirdir admin create-user` and `hirdir admin reset-access-code` takes
no value (P-382): the command asks for the code, `Access code` and then `Access code
again`, neither shown as it is typed, and asks again where the two differ. Where its
input is not a terminal, as in a pipe or a script, it reads the code from the first line
of its input, the line's end left off, and asks nothing. So the code is never on a
command line, where `ps` and the shell's history show it. The code is held to the rules
of a typed code, and is not printed back. Without `--access-code`, the server makes the
code and the command prints it once.

`hirdir admin serve` answers requests and applies nothing. `hirdir admin work` is the
second process of the service (P-267): it applies the imports and bulk edits that
wait, looking in the database for them every second, and records the capacity balance
of the week by the clock. It takes no option, listens on nothing and prints two lines,
one when it is under way and one when it is stopped; on `SIGTERM` or `SIGINT` it stops
after the batch it is applying, and leaves that job `stopped`, to be resumed. One runs
on a state directory: it holds a lock on `worker.lock` there, and a second one stops,
with status 1, saying `another process of the background work is running on
/var/lib/hirdir: stop it first`. `hirdir admin serve --work` does the work of both in
one process and holds both locks, as the server did before 0.9.10; `make dev` runs it.

`hirdir admin restore`, `hirdir admin reset` and `hirdir admin load-examples` need the
service stopped, the server and the second process both. Each looks for the two locks
and refuses, with status 1, while either is held, saying which of the two runs and
that `sudo systemctl stop hirdir` stops both; `reset` and `load-examples` refuse as
well while anything answers where the server listens.

`hirdir admin config` writes a complete configuration file from the application
itself: every key of every table, each with its default and the comment that says what
it is for, commented out at its default. It is the file the package ships for
`hirdir-setup --settings`. With `--current` each key that the file in force sets
(`/etc/hirdir/config.toml`, or `HIRDIR_CONFIG`) is set as it sets it, and what it sets
that this version does not read is kept at the end of its table under a comment that
says so. It writes to standard output, or to `--output PATH`, which it does not write
over without `--force`; with `--current` that file has the mode and the group of the
file in force, since it may hold the password of a proxy. It reads no database and
changes nothing else.

Run as root, an admin command first steps down to the user that owns the state
directory, so it never leaves behind a file the service cannot write.

`hirdir admin reset` is for a site that has loaded test data and wants to start over.
It is on the server and nowhere else: no page and no route of the API clears anything.
It refuses while the service is running, says what it will remove and how many, takes a
backup, and goes on only when the word `reset` is typed, or `--yes` is given by a
script. It removes the items with their replacements, addresses and memberships, the
device groups, networks, catalog entries, vendors, owners with their people, regions,
sites, locations, operators, contacts with their assignments, agreements and contracts with
their coverage and their contacts, purchase requests with their lines, external systems with their
registrations, capacity lines and the records of the balance, tags and stored imports,
and the audit events of those records, and writes one audit event that says so and
names the backup. Accounts, groups, roles, service tokens, settings, choices, the
lists of countries and states (P-321) and lifecycle rules stay, and so does the
contact each user is, with its history (P-174). `--everything` removes those too and leaves the database as a
fresh installation has it, with no account and an empty audit trail.

`hirdir admin load-examples` loads the fictional inventory of `examples/`, which the
application carries inside itself, so that a site can try `hirdir` and clear it again
with `hirdir admin reset` (P-166). It is on the server and nowhere else, and refuses
while the service is running, where the inventory holds any record that a reset clears,
and where an import is queued or being applied: what a reset clears afterwards is then
the examples, with whatever was added beside them, and nothing of the site's own. A
stored preview, a renewal alert that was seen and the weekly record of the capacity
balance do not count, nor does the contact a user is, which a reset keeps; the examples
may change such a contact where its email is one of theirs (P-174). Each CSV file is
imported in the load order, a preview and an
apply as any import is, kept as a stored import named for its file and audited as
`system`, under a request ID of its own, which the records it made share. A file with a rejected row stops it there and names the rows; what the files
before it made stays, for a reset to clear. It prints how many records each file made.
Accounts and settings are not touched.

## Web UI

### Pages

| Page · Content |
|---|
| **Sign in** Username, access code, a Sign in button, under the product name: `Sign in to Example Inventory` where `product_name` is `Example Inventory`. Where `help_on_sign_in` is true and one of whom to ask is set, it says under the form that someone who cannot sign in should ask them, and lists them as About does. Beside Sign in is the theme button, as on every page (P-395) |
| **Home** The headline of the summary: component count beside managed-node count, support weight, and the components by health. No money. The number of components that nobody is assigned to as operator, and of those under a label with nobody behind it, each as a link to the components it counts (P-206). The items in service that no contract covers, those whose cover runs out within ninety days, and those past and approaching their last day of support, each as a link to its list 0.9.8: how many items are to be looked at, those whose `review` is not empty, as the item list counts them with `review:empty:false`, a link to that list; nothing is said where there is none; and why, a link for each reason that counts any, `no_host`, `host_gone` and `not_reported`, to the item list filtered by it, `review:eq:<reason>`, whose filter then says the reason (P-249). |
| **Items** The main grid, with a health mark on each row, and minor items left out until "Show minor items" is turned on. The columns shown from the start are Name, Stack, PID, Serial number, State, Health, Location, Site, Operator, Owner, Vendor, Disposition, Tags and LDoS, the first seven in view at 1280 pixels; Region, Planned location, Runs on, To be looked at, Expected online, Watch and State in the tool are in the column chooser (P-193, P-253, P-389): Location shows the name of the location in force, with its path on hover and in an export. An item whose owner in force is outside the team is marked, with the reason that owner has. It shows no money until a column of it is asked for: Estimated value, Annual support cost and Support weight are in the column chooser. Still counted under, the contracts that still count an item out of service, and Of another model than its line, an item on a purchase line of another model, are in the column chooser too, each filtered, sorted and exported by the server. Detail page: identity, catalog and effective values with sources, and under Values in force the walk of each, a row of boxes joined by arrows, the one that decides marked and those passed over struck through, with the same as a table (P-176), parent and minor items, groups, addresses, coverage, with the contracts that still count it while it is out of service, registrations, the purchase line it arrived on, history, and the circuits it is connected to, each with its side and the interface it lands on. Naming its purchase line shows its model beside the line, and a line of another model is refused under that model; a change of its model while it is on a line is refused under the model in its form. An item on a line of another model, which 0.6.0 let in, is marked there, with how to put it right. An item's page shows the links of its model, and Files and links: its own references, its model's and those of where it is. Retire, for the Inventory role, retires the rows selected at once by `POST /items/retire` (P-228): it is for particular rows, and is not pressed while all that match are chosen, nor while more than 1,000 are selected, the most one request takes: the list then says so, with how many are selected, before anything is sent, and the web never splits a request (so for Delete, and for the list of what an import made); it asks first, `Retire 3 items?`, and then says what the answer did, how many were retired, how many were retired already, and each refused, as a link with why, which stays selected when the list is read again. What is retired is hidden as before, and shown again with Show archived. Delete, for an Admin, deletes the rows selected that were a mistake (P-227): it too is for particular rows only. It asks first with what the server answers to the same request with `dry_run`: how many will be deleted, and each that is refused, as a link, with what depends on it, each a link to its page where its kind has one. A reason is typed, and only then is the request sent again without `dry_run`; the page then says what was deleted and what was refused, which stays selected. An item's page has Delete too, for an Admin, which asks the same way; once the item is deleted the list of items is shown, saying `Item <name> was deleted.`, and one that is refused stays, the page saying what is in its way. A page opened for an item that was deleted says what the server's `404` says, that it was deleted, when and by whom, and the reason given. 0.9.8, a thing that runs on another (P-250, P-249): among the first facts of an item of a kind that runs on a host, where a member of a stack says it is one, Runs on names the host as a link, an item or a stack or a cluster, said to be which, with the PID of an item; and where one was seen, Seen on, as a link, with when, and `not the host named` where `host_differs` is true, in a plain word that is no fault. An item that names none says `It names no host.` marked To be looked at, with Name its host, which goes to Host in its form; one whose host is gone (`host_gone`) says that its host is retired or out of the team's hands, with the host still a link, and how to put it right. A mark of what is to be looked at is a word, never the colour of a fault. The location, the planned location, the owner and the operator it has from an item it runs on, source `host`, say `Inherited from the host <name>`, a link to that item's page; one it has from a stack or a cluster it runs on, source `device_group`, says `Inherited from the group <name>`, a link to the group's page, as for a member; and the walk of Why it has each value has the step of the host. A virtual context with no serial number of its own shows its host's, inherited from the host. The form of an item, New item and Details, has Host while the model chosen is of a kind that runs on a host: one field that searches by name, offering the items of a kind that may host, or of no model, and the stacks and the clusters, each said to be which, sent as `host_item_hid` or `host_group_hid`, the other cleared; a refusal of either is shown at Host, and nothing typed is lost. A switch that is a current member of a stack is offered as part of it, `in the stack <name>, position N: names the stack <name> as the host`, with the stack beside it, and choosing it sends the member, which the server makes the stack, with the member as what was seen (P-252); a member of a cluster is a host itself. Seen on, an item searched for, fills Seen at with now as it is chosen, which may be changed; Create and add another like it keeps the host. The serial number of a virtual context (P-251) is not typed where the form names a host: it is shown, its host's; with no host it may be typed, and says beneath it that it is its switch's and names its host, and a refusal of it is shown at the field. A context that names no host and holds a serial number that one item has says `<serial> is the serial number of <item>`, the item a link, with Make it its host, one `PATCH` of `host_item_hid`, after which it holds none and shows its host's. A model chosen of a kind that runs on none says beneath it, where the item names a host or was seen on one, that saving clears both, and the save sends `host_item_hid`, `host_group_hid` and `observed_host_hid` as null; the page of an item says what it runs on only where its model is of a kind that runs on a host. An item of such a kind entered as installed in another, as a virtual machine was in its server before 0.9.8, says beside `It names no host.` that it is entered as installed in <parent>, a link, with Make <parent> its host, one `PATCH` of `host_item_hid` the parent and `parent_item_hid` null, whose refusal is shown there. An item or a stack or a cluster that something runs on has What runs on it, with the count in its heading: each as a link, with its kind, its state and its primary address, and what runs on those indented beneath them, read from `GET /items/{hid}/hosted` and `GET /device-groups/{hid}/hosted`, and beneath its heading, there before the list has come, a link to them in the item list (`host_item_hid:eq:<hid>` or `host_group_hid:eq:<hid>`), to select and change together; one that nothing runs on shows nothing of it. The item list has Runs on as a column to turn on, a link to the host, filtered and sorted by `host.name`, and To be looked at, the reasons in words, filtered by `review`. Bulk edit has Host, searched for as in the form, which gives the rows selected another host, an item by its HID as `host` or a stack or a cluster by its name as `host_group`, or clears it. Retire on the page of an item that something runs on names, before it asks, what is retired with it, and what runs on that, each as a link, from `GET /items/{hid}/hosted`, and how many; and says afterwards how many the server retired with it: it is retired by `POST /items/retire` with its one HID where something runs on it. Retire of the rows selected asks with what `POST /items/retire` answers to `dry_run`: how many of those selected are retired, those retired already and those refused with why, and `hosted`, what goes with them, as links, each with the item it runs on; the message afterwards says both numbers. A deletion's refusal says of an item in the way that it runs on the item, where it names it as its host, and otherwise that it is installed in it. Replace, where something runs on the item that leaves, has a box selected from the start, The 3 things that run on it go to the new one, with their names beneath where they are ten or fewer, and otherwise a link to them in the item list, `host_item_hid:eq:<hid>`; it sends `hand_over_hosted`, is cleared when an item of a kind that hosts nothing is chosen, which the person may select again, and a refusal on it is said beside it. A registration whose system reports the item no more, where the item's `review` says `not_reported`, is marked To be looked at, with a line beneath it: set back to Registered, or retire the item, a link to the page's Retire; View-only reads the line without the button (P-247, P-249). 0.9.30: the page of an item shows Platform, the platform in force, with where it comes from, as every inherited value is shown, and its form sets the item's own from the list `platform`, or clears it to have its model's again. The item list has Platform as a column to turn on, the platform in force, filtered by `effective.platform`. Bulk edit has Platform, which sets the platform of the rows selected as a file does, or clears it: a row whose model has that platform goes on inheriting it (P-393). |
| **Catalog** Entries by vendor, each with how many items are of it, sorted by it as by any column, a link to them (P-180); the items of each entry; an entry's links, each opening in a new tab, edited as a list; its flag not to renew; its platform, a column and a filter of the list, and a field of its form and its page (P-393); the other spellings of its PID and its SNMP identifiers (P-337); and Files and links, the documents of the model |
| **Vendors** The list of vendors. A vendor has a page of its own, the portfolio: the totals, the kinds, the models with their dates and their cover, in a table that is whole at 1265 pixels (P-402), its items as a grid that is exported like any other, with the filter box of the item list, and the agreements, the contracts and the capacity lines of the vendor (0.9.6, P-211). A carrier's page also lists its account team and its support desk, named and removed there, and its circuits |
| **Groups** Stacks, clusters and controller domains, with members and roles, and the circuits a group is connected to. A group's page shows, under Values in force, the walk of its location, planned location, operator and owner as a row of boxes (P-176). The rows selected are retired at once, and deleted by an Admin, and a group's page has Delete for an Admin, as the list and the page of an item have them (P-227, P-228). 0.9.8: A stack's or a cluster's page has What runs on it where something does, as an item's page has it (P-250). Retire on the page of a stack or a cluster that something runs on names what does, each as a link, from `GET /device-groups/{hid}/hosted`, says it is not retired until each is given another host or retired, and cannot be answered; where the server refuses it all the same, the refusal lists the items of its `depends_on` as links. The rows selected ask with the dry run, which names such a group among those refused with the same links (P-247). 0.9.27: beside what is seen of a group, its page shows the state that people set for it in each system that gives one, and State in the tool is in the column chooser of the list (P-389). |
| **Circuits** The grid of circuits, with Name, Enterprise ID, Type, Speed, Carrier, Carrier circuit ID, A side, Z side, Monthly cost, Annual cost, Owner and Tags shown at first and the rest in the column chooser, filtered, sorted and exported by the server. A circuit has a page of its own, which says first whom to call and has one line for each other part (P-402): see [The page of a circuit](#the-page-of-a-circuit). It has its fields, each side with its location's path, or its note where it has none, and its site contacts with the level each came from; its primary carrier with the ID it gives it; the segments of its path, each with its carrier, role, side and ID (P-347); the carrier's account team and support desk with where they came from, and those it names of its own; the devices on each side, each with the interface the circuit lands on (P-330); its cost lines, with the monthly and annual totals, and, where it is not in service, why: a draft says `A draft is not yet in service. Its monthly and annual cost show what it will cost.`, and in the grid its cost says so on hover (P-362); its groups; Files and links, its own references; and the forms to change it, to switch the side it counts at, and to retire it. 0.9.26: Retire refused for a cost side disconnected on a day to come says why in the part Retire, whole and once, and the keyboard stays on its button (P-380). A retired circuit's disconnection, or its cost side, moved to a day to come is refused at the date's field, or in the part Where it counts; such a refusal comes only where somebody else retired the circuit after the page read it. Count it at the A side or at the Z side, pressed by the keyboard, leaves the keyboard at the foot of its part while the change is sent, as Save does; where it asks first, the keyboard comes back to the button once the change is answered. A speed is entered as the port, and the rates down and up left blank for the full rate, and shown short, `1G / 200M / 20M`. Circuit groups have a list, with how many circuits each has and what they cost, and a page each, with its circuits to add and take out |
| **Addresses** Every address, with the item or group that has it; the networks, every one of them: past the first 1,000 the rest were left out without a word (0.9.33, P-397) |
| **Geography** The tree of regions, sites and locations with the items and components at or beneath each, and what is planned for each, for a filter of the item list; the inside of a site is fetched when it is opened. A place has a page of its own: its path, fields and tags, what it has in force with the level each thing came from, the contacts assigned to it, and the forms to change, move and retire it. Move offers every place it may go into, a draft one marked `(draft)`. A draft place lists what is planned for it, and making it active says first how many items that moves in. Where all of it is planned for a draft place within it, it says how much that is, and that it stays where it is. It says that nothing is planned only where nothing is planned for the place or within it (P-396). 0.9.34: the notes of a place and the kind of a location are changed where they stand, among its facts, as well as in its form (P-401). The number of what is planned for a place, and that of the items with no location, open a list of as many: it shows the drafts, and the retired, where the number counts them (P-397). A region, a site and a location show their own links, each opening in a new tab, edited as a list; a place shows none of the places above it. Files and links lists a place's own references and then those of the places above it, each under the place it is on. A place shows its own support weight, a site the default where it has none and the minimum where it was raised, and a location's page lists the circuits that have a side there. The coordinates of a site and of a location, among its facts, are a link to `map_url` where the place's answer has one, opening in a new tab with `rel="noopener noreferrer"`, so that the map's site is sent the coordinates and nothing else; where `map_url` is null, as where the setting `map_link` is blank, they are plain numbers, and a place with none shows none (P-229) |
| **Contacts, Owners** Contacts: the list of people, each marked where it is a user by its username, which every role reads and which is a link to the user's page for an Admin alone (P-239), and a contact with the user it is and, under Where it is named, every record that names it, by kind under a heading of each, each record a link with the role the contact has there: the places, owners, operators it stands behind, agreements, contracts, vendors and circuits (P-205). A new name saved for one's own contact shows in the header and on Home at once, as it does from Profile, and so do a new name and another contact saved on the page of one's own account (P-397). Owners: the list, and an owner with its people, the primary first, its alternates put in order there (P-400), and a link to the items whose owner in force it is, their own or that of their group or of the item they are in (P-397) |
| **Operators** The labels, each with its colour, the person behind it, internal where that person is a user and external where not, the person's email and two numbers, and how much it is on. An operator's page draws what it is on as a tree of boxes: the operator, then its places, its groups and its own items, each box with its counts and the exceptions within it, joined by lines, every count a link (P-177). Hand a label over to another person, a contact that is a user, another contact or a new person, leave it open, release it and bring it back. The email and the numbers are changed there, on the person's contact. Wherever an operator is shown, in a grid, on a page or in a report, it is the label in its colour, as a link to this page, with the person's name beside it or on hover and a mark when it is open |
| **Contracts** The support agreements, each with the contracts grouped into it, and the contracts that stand by themselves. An agreement has a page of its own: its fields, its contracts with what each has from it and what each overrides, shown as an inherited value is shown everywhere, and the terms it had before, its purchase history, as a contract has its own. An override says what the agreement gives in its place, as the server answers it, and where the two are the same it says so: it stays as it is when the agreement's changes. A contract is put into an agreement, and taken out of one, on its own page. The list of contracts with how many items each covers. A contract has a page of its own: first how it stands, when it ends, what it covers and whom to call, each telephone number a link that dials it (P-402); then its other fields and tags, and the items it covers, each with its dates, to add to several at a time and to end. **Renew** asks for the new number and the new period, says how many items follow, and changes the one record; a renewal that is still to begin is shown as the next term, and can be withdrawn; the terms it had before are listed beneath, each with the dates it had in force, a date it had from its agreement shown as inherited. Renewing an agreement is the same, and lists every contract that shares its period, each with a choice: keep its number, the default, take a new number that begins with the new term, whose boxes, the new number, the annual cost and the purchase reference, each have a label in view (P-396), or end with this term, and with the status it is to have, which the operator confirms there for the members that move forward: one, some or all of them are selected and given a choice and a status at once, and nothing else in the renewal changes a member's status. The answer says what was done with each, which members are to review, and how many items not to be renewed were left behind. An agreement's page lists its contracts, to select one, some or all and change them at once: their status, taken out of the agreement, or retired; and its members to review. A number that waits on the agreement's next term is shown as the contract's next term, with the agreement's dates. A contract may be marked not to be renewed, the team's note, which changes nothing by itself and is shown as such. The earlier terms of a contract are the parts of its history, each with its days and what began it: a renewal, joining an agreement or leaving one. **Renewals**, under Contracts, is the worklist: the counts of each list first, by vendor and agreement, each count leading to its rows when it is opened, and the rows of a list with their end, how long a renewal has been pending, marked when overdue, and how many items each covers. A count of its agreements leads to the drafts and the retired ones among them where the worklist shows those (P-397). It says how many days ahead it looks, and whether those are the setting's or were asked for. Here and on the coverage and end-of-life reports, a link whose days are no number says so at the box, over the counts of the setting (P-397). An export of contracts holds neither Pending for nor Overdue, as it holds neither Lapsed nor Covers today: it was refused where one of the two was on show, and so on the worklist always (P-397). A change of a contract or an agreement that is refused as stale says, where it has a next term, that the term may have begun since the page was read. A contract that has lapsed is marked, and so is one whose renewal is pending, with the account manager to go through. A coverage that was a mistake is removed, and one that was ended because its item left is marked until the vendor has been told. The gaps and the expiries are the coverage report. 0.9.26: in the renewal of an agreement, the table of the contracts that share its period scrolls sideways within its own box, and the page does not, at 360 pixels too. Where there is room, the part is as wide as its table, or as the row of choices above the table where that is wider. Its words keep to about 80 characters a line: at 1280 pixels they took the whole width of the form, about 170. It held the page wider than its window before, by the rule of a fieldset that the Capacity page's Try has too (P-381 (4)) |
| **Purchases** The requests, each with its lines and what is still to come. A request has a page of its own: its lines, and for each the items that arrived on it, and where some of them are of another model than the line's, which 0.6.0 let in, how many, leading to them in the item grid. The list of lines has Of another model in its column chooser. A line that is not tracked shows a dash there for Received and for Still to come, as on the page of its request (P-396). The quantity of a line is lowered to what has arrived on it, and to 0 where nothing has: the form says so, and the form of a new line names the line it will be, by the number after the highest (P-397). Receiving a line asks for the serial numbers, the asset tags or the names of what arrived, or how many arrived that nothing is known of yet, the day and the location |
| **External systems** The systems, each with how far hirdir works with it, whose it is and how many records are registered with it, and for a registered one the registrations of each. An item and a device group show what they are registered with, and are registered by a box on their own page (P-349); a member of a stack or a cluster also shows, to be read only, what that group is registered with. A registration that was a mistake is removed. The form that changes a registration names the record and the system, as "The registration of sw1 with NetWatch" (P-396). 0.9.8: the status `not_reported` reads Not reported wherever a status is shown (P-248). 0.9.27: State in the tool is in the column chooser of the registrations of a system (P-389). What 0.9.20 changes, below, says the rest |
| **Import** Upload, preview, apply, past jobs. The part of a job is headed Preview of its file until it is asked to be applied, and Import of its file from then on. It names who made the job and who asked for its apply. Where no account did, as for the files of `hirdir admin load-examples`, it says the command line, and so does By among the past imports (P-396). An apply goes on in the background: the page shows how far it has got, from `rows_done` of `row_count`, and may be left and come back to. 0.9.19: a file of more than a hundred rows is previewed in the background too, as an apply is (P-325): the page says Being previewed and how far it has got, Previewing 3,200 of 10,000 rows, from `rows_previewed` of `row_count`, follows it, and may be left and come back to. Until it is previewed nothing offers to apply it and its rows are not listed; it is then shown as a preview answered at once is, its counts and its first rows read again. A preview that failed in the background says so, and why, from `failure`, after a colon, offers to send the file again where it was chosen on the page, and has no Apply. Among the past imports such a job is Being previewed, with how far it has got in rows, or in items for a bulk edit, or Preview failed. In the review of 0.9.19: a preview whose `rows_previewed` is still 0 says Waiting to be previewed, in its turn, as an apply that waits says Waiting to be applied, in its turn; and where `GET /about/load` says the background work is `not_running`, either says once that the background work is not running and it waits for it to be started. 0.9.24: a preview whose `rows_previewed` is still 0 says Waiting to be previewed, in its turn, only where a job is ahead of it, `ahead`, or the background work is not running. Otherwise it says Being previewed, Previewing 0 of 10,000 rows, at once: nothing holds it back (P-366). 0.9.25: the status of the job, and its row among the past imports, say Waiting to be previewed where a job is ahead of it; the row then shows no bar and no rows as previewed (P-371). The page reads whether the background work runs from the job itself, `worker`, and asks `GET /about/load` nothing. So a preview that waits for that work says Waiting to be previewed from its first reading, and never Being previewed first; its row among the past imports says it too (P-374). Where a file in the mode Update only has more unmatched rows than the ten it names, the page lists, after those ten, the next ten that have a note, each with its note, from `GET /imports/{hid}/rows?outcome=unmatched&noted=true` (P-364). 0.9.25: Show under Rows offers With a note, the rows that have a note, of any outcome, from `GET /imports/{hid}/rows?noted=true`, and the line under the unmatched rows names it where more of them have a note, so those rows are found at once (P-377). The answer of a file sent from the page, at once or in the background, puts the keyboard, and so the view, on the heading of its job, once, and not at each reading after. What is read aloud is apart from what is shown: a polite region, empty as the page comes and given its words a moment later, says what is under way as the page opens, each change of state, and between, how far by the quarter, "Half of the 10,000 rows previewed", and not each reading; a region that interrupts says a stop or a failure once, and nothing more of it once the file is sent again; the buttons are in neither. Every count of the page is written with the separator of thousands (P-195), and the past imports stay on show while they are read again. Once applied, the rows left out as stale and those refused are listed, each with why, and a job that stopped says why and is resumed from there. A past import of a file that was applied, or stopped, lists under What it made the records it made, from `GET /imports/{hid}/created`, a hundred to a page: the row of the file, the kind, the name as a link to the record's page, in plain words where the record was deleted, and what it is now, Active, Draft, Retired or Deleted (P-234). The vendors and the catalog entries it made because a row named them follow, each a link. For an import of items or of device groups, a person who may retire them selects the rows, one by one or every row of the page by the box in the heading, and the rows selected are retired by Retire, for the Inventory role, and deleted by Delete, for an Admin, which ask and answer as they do on the lists of items and of groups; the list is then read again, and those refused stay selected. A View-only person reads the list, with no box and no button 0.9.8: a file of items, or one that says what it holds itself, has Read from, an external system that is not retired, sent as `system`; once one is chosen, a box, This file is everything it reports, cleared from the start, sent as `complete`, with what it does said beneath it. The preview of such a file says how many items it would mark as not reported and names the first of them, as links, or why it marks nothing, from `not_reported_held`, a row rejected, the rows rejected left out or a row stale; once applied it says how many were marked, or why none were. A row that makes a registration or brings one back says so by its status, Not reported → Registered. A preview come back to says how many, without their names. An import read from a system says which, on its page and in the list of past imports (P-248). 0.9.23: once applied, an import that marked any links to the list of everything its system does not report now, from earlier imports too: the items, or the device groups, filtered by the system and by the status Not reported, with the minor items, the drafts and what is archived among them (P-359). The list of items holds the members of a stack or a cluster that the system does not report too, and the words beside that link say so. A record leaves the list once it is reported again. Where a job that is under way cannot be read, its part says so, and why, and that the page goes on trying; the job stays on show as it was last read. It is read aloud once, however many reads fail, and once more where a busy server is then out of reach, and it goes at the next answer. The past imports then say nothing of it. They say it of themselves where no job is followed above them, or where that job can be read and they cannot. 0.9.25: while a job is followed above them, the past imports say nothing of their own failure, whether the job can be read or not, keep what they last read on show, and go on trying; they say it only where no job is followed (P-374). A busy server keeps its own words, its wait and Try again, and the keyboard that was on that button is on the heading of the part once it goes. A job that the server has no more is shown no more and not read again, and the page gives the server's words. The panel of a bulk edit does the same (P-360). 0.9.24: a job that could not be read at all, as one opened while the server is away, is read again in the same way until it is read, and its part says so, with nothing of the job to show; the past imports wait beside it and say nothing (P-366). |
| **Capacity** Demand beside supply by category, the balance and the coverage, with and without drafts, and the share of the supply that is the team's own positions; the lines, editable. The lines that multiply, each with its gain and the staff lines it works on; the demand of each region beside the balance, with no supply divided; and the trend, a graph of one point a week, demand and supply as two lines with the balance between them shaded and a switch that stacks the supply by category and splits the demand into the infrastructure and other work, a corrected week marked; a week recorded now, corrected with a note, and removed. The support weight is shown in its parts, the items, the places and the circuits, with how many counted at a default and were raised to a minimum. **Try** sets other defaults and minimums, another weight per engineer and another stack discount, adds, changes and leaves out staff lines, and shows the balance tried beside the one in force, saving nothing; an Admin is offered to save the settings tried, each with the version the page held when the Try was sent, so that a setting someone else changed since is refused as stale, not written over: "Not saved: settings changed after this Try. Try again." The page then reads the settings again. 0.9.27: the settings refused as stale are said in a warning, in orange, each in those words. Any setting refused for another reason is said in an error of its own, in red, under "Not saved:". Before, a save that met both said both in one red notice, with "Not saved:" twice. 0.9.25: a save takes the version that its answer gives, so Save pressed again before the page has read the settings again saves again. 0.9.26: the tables of the staff lines of the Try scroll sideways within their own box, and the page does not, at 360 pixels too; their table held the page wider than its window before. Where there is room, as at 1280 pixels, each is as wide as its table, which is then whole (P-381 (4)). A number that a Try refuses is said at its box, with what the box takes, and the keyboard goes to the first such box (P-396). Where several are wrong, each is said at its own box at once (P-397). A staff line's quantity or units of one made blank is refused in the same way: it was taken as it is in force. A draft staff line out of date is shown as out of date. The correction of a week that was corrected before gives each figure as in the record, and not as recorded (P-397) |
| **Reports** Every table of a report has a rank by the column it is sorted by, and a bar beside each count (P-178, P-180). Scoreboard: the operators, each with its rank, the items, components, managed nodes and support weight it looks after and their health in one column, a bar in four parts with its numbers, the most first, each count with a bar beside it; beneath them, how each operator's items have it and how many groups and places are given it, a table of its own (P-181); with what nobody is assigned to and what is under an open label; the device groups, ranked in the same way, each with its type, members, nested groups and the items, components, managed nodes, support weight and health of what is under it (P-178); and the sites likewise, each with the operators involved there. A count of items leads to those items, with Show archived and Show drafts as the scoreboard has them (P-397). Summary: components, managed nodes, support weight and health, whole and by owner, state, vendor and the rest. Management: estimated value and annual support cost, whole and by site unless another grouping is chosen. In both, the name of a row of a record opens its page: a vendor, a model, an owner, an operator, a group, a site, a region and a contract (P-240); a row of a tag, which has no page, of a value or of what has none is its name alone. Duplicates. Coverage: the items in service with no cover, the items out of service that a contract still counts, each with those contracts, Still counted under, as a column of the item list, what runs out soon, what more than one contract covers, what is covered while a renewal is pending, and the contracts that have lapsed. End of life: past and approaching, for each of the four dates, and by fiscal year. Replacements. Circuit costs: the year and the grouping to choose, by carrier unless another is chosen, each row with its circuits, the year's cost, and the monthly and annual figures, leading to its circuits; with Show drafts it says that it counts the drafts of the year at their planned cost, and that a draft is not in service (P-362) |
| **The renewal alert** After signing in, a person with the Inventory or the Admin role is shown a banner under the header of every page, once a day while `GET /renewals/alert` says to show it: how many contracts have lapsed, have a renewal pending, of which overdue, and end within the warning period, and the agreements on the same lists, each leading to its list on the Renewals page. It is one line: "3 contracts, 1 agreement lapsed", and so for each list, with what is new on it, the day, and the button Dismiss for today. A screen reader hears each count in a whole sentence, as "3 contracts have lapsed", and "as of" before the day (P-398). A Dismiss that the server refuses says so: "Not dismissed: the server could not be reached." Dismissing it sends `POST /renewals/alert/seen`, and it is not shown again until the next day |
| **Files and links** A section of the page of a catalog entry, an item, a region, a site, a location and a circuit (P-162). The record's links of 0.7.0 come first, where it has them; then its references, grouped by where each comes from, its own first, each with its title, kind, size or address, and who added it and when. A picture is opened in a viewer within the page, and every other file is downloaded with its name; a link opens in a new tab, as the links of 0.7.0 do. With the Inventory role: Add files, one or several at once, chosen or dropped on the section, each given a title, which starts as its file name, and a kind, with a bar for how far each upload has got; Add a link; and on each reference Edit, New edition, Put on other records, Remove from this record, and Delete. Removing from the last record, and Delete, say first that the content is deleted at once and that the backups on the server keep a copy until they rotate out, 14 days unless the server is set otherwise. A file that is refused says why, and the others go on. A file chosen before the page has read the kinds of file is given its first kind when they are read, a picture a photograph, unless the person has chosen one |
| **Admin** Users, each with its contact, whose email and numbers it shows and changes, and a username that an Admin changes; groups, role grants, service tokens, settings, choices, lifecycle rules, tags, and Files: every reference, with its kind, its size and how many records it is on, sorted and narrowed by the server, each leading to the records it is on. On the Settings page an Admin's Change opens the form of that setting directly beneath its row, and the table fits a window 1280 pixels wide (P-171). A setting that takes blank as a value, `map_link`, is set to it with nothing in the box, and shows as Blank (P-397). Edit on Tags and Lifecycle rules and Change on Files open their forms beneath their row too. While the form of a row is open, the row's buttons stand at the foot of the row, directly above the form, so that the button that opened it is in view with it however tall the row is, as the row of a setting with a long description is; closed, they are at the head of the row again (P-278). It has, for an Admin, a button, Check kept reports, which says how many kept answers were checked and names any that differed. Every role sees this area: tags, choices and lifecycle rules are there for all to read and for Inventory to edit, and the rest shows to an Admin only. Under Choices are the lists of countries and states, for all to read and for an Admin alone to change: the countries, the United States first, each with its code and its name, and the states of the country chosen; adding, renaming, giving another code and removing are refused as the API refuses them, with its words (P-321). 0.9.26: the question before a country is removed shows its whole text at 1280 pixels: its words wrap within the dialog, as those of every dialog opened from the buttons of a row do, where they ran on one line past its edge (P-381 (5)). Every dialog also keeps a margin within a window 360 pixels wide. A word longer than a line of the dialog breaks where it must, as an IPv6 address does in the question before it is removed. Before, such a dialog ran past the window, and the end of the address and its button were cut. A word of the question that holds a hyphen, as a contract's number, stays whole on one line where it fits: the question before a coverage is removed no longer breaks `CON-2025-0001` at its hyphen. A word too long for a line breaks all the same. 0.9.27: so do the dialogs that draw their own question: the box of a group that takes the last role from an account, the box of a system that a record is taken out of, the groups taken out of a system, and the retirement, release or return of an account, a contact or a label (P-385 (2)) |
| **About** The product, by the name the site gives it, and that the software is hirdir with its version; what it runs on, Python, SQLite and the revision of the schema. Whom to ask: the organization, the email address to write to, the number to call, its link dialling the number without its extension, and the address to open, each that is set and none that is not, or that nobody has been named, with a link to Admin › Settings for an Admin. Under it, for everyone signed in, the server's own measures, from `GET /about/load` (P-266, P-270 to P-273): its health in words, of speed where nothing is refused and of a busy server with what it does not answer where something is, with the measure it is read from, and, where answers are very slow or past the ceiling and nothing is refused, why not; the measures the health is read from, the 95th percentile of the time of a request with how many requests it is of, the same of the reads alone with how many they are, by which what is refused is decided, and the processor time, each with its ceiling or that it is not looked at; over the last ten minutes the lowest, the average and the highest time of an answer with its 50th, 95th and 99th percentile, and the lowest, the average and the highest processor time; the reads and changes counted by band of time, each band named from `bounds_ms` and marked with the shape and colour of its level; how many requests were answered well, not taken as asked, failed, and answered as busy; the requests in flight and how long the oldest has waited; one graph; when the server started; the memory of the server's process, the memory of the host used and free, the space free where the inventory is kept, the processors of the host and its load; whether the background work is being done, by a process of its own or by the server itself, and where it is not, that imports and bulk edits wait; the slowest requests, and those long by nature apart; and who is active. A value the host does not say is "not known", never 0. See [The server's measures on About](#the-servers-measures-on-about) |
| **Profile** A person's own page, `/profile`, for every role, reached from their name in the menu bar (P-289): their username, role and groups as text, and three forms, each with a button of its own, named for it: the details of the contact they are, the label and the colour of each operator they are behind, and their access code. What 0.9.14 adds, below, says each |
| **The mark of health** In the menu bar of every page, before the name of who is signed in, for everyone signed in (P-270, P-272): what the newest answer of the server said in `X-Hirdir-Health`, as a mark that is green, yellow, orange or red and a circle, a triangle, a diamond or a square, with its words as its name and where it is pointed at, and a link to About. It asks the server nothing. See [The mark of health](#the-mark-of-health) |

What 0.9.5 adds to these pages, for the work of each day:

- **Home.** The totals come from the plain summary and do not wait for the summary by
  operator, which is asked for apart for the one line that needs it; each total of
  health is a link to the items with that health (P-195).
- **Items.** Site and Location are shown from the start and Expected online is in the
  column chooser. The columns shown from the start stand as Name, PID, Serial number,
  State, Health, Site and Location, which fit a window 1280 pixels wide, then Operator,
  Owner, Vendor, Disposition, Tags and LDoS. A layout kept before 0.9.5 stays as it
  was: Reset layout and filters brings the new one (P-193). New item has a second button, Create and add another like it:
  the page says the item was made, with a link to it, and the form stays open with what
  the next one shares, and with the serial number, asset tag, name, host name and MAC
  address blank (P-192). Once an item has been made so, Enter in a box of the form makes
  the next one as that button does, so that a scanner's Enter after a serial number
  does not end the run; a box that takes Enter for itself, as a picker that searches,
  keeps it.
- **An item.** Its page says first what a person comes for, and has one line for each
  other part, which opens it in its place (P-399). See
  [The page of an item](#the-page-of-an-item). Among its facts, its lifecycle state,
  disposition and intent, with Change, and Change beside its comments; beside its
  location and its site in All facts, a link, items here, to the list of items filtered to
  that place (P-189). Where its disposition and intent are changed, only what the
  lifecycle rule of its state allows is offered (P-191).
- **Geography.** A box, Find a place, searches the sites as a site is searched for
  elsewhere, each word in its name, its code or its region's name, and the locations as
  the Location field of an item searches them, each word in the name or the code of the
  location, the name of the location it is in, the name or the code of its site or the
  name of its region, so that the site named with a room narrows it; it lists up to ten
  of each by their path, each a link. Drafts are found, and a retired place is found
  when the view of the tree has Retired places on; both are marked (P-188). On the page
  of a place, what is in force there, its contacts first, stands above its files and
  links, and the email and the number of a contact are links that write to it and call
  it (P-194).
- **Reports.** The Scoreboard begins with links to its tables; a table of more than
  twenty rows shows twenty and a button, Show all; the operators involved with a group
  or a site are a number with the list behind it (P-196). A link to a table writes the
  address as every link of the app does, under the path the site is served at, and
  brings the window to the table with the keyboard on its heading; the page opened at an
  address that names a table stands at it once the tables have come. The totals of health on the
  summary are links to the items, within the view asked for (P-195).
- **Contacts.** A contact that the server counts uses of, with no place, owner or
  operator to list, is said to be named in agreements, contracts, vendors or circuits,
  with the number, and not to be assigned nowhere (P-197).

What 0.9.6 changes:

- **An item, a device group.** Under Values in force, the walks of why the record has
  each value stand behind a line, Why it has each value, closed when the page opens;
  a press opens them, and they are read from the server then (P-198). The table of
  the values in force and the source of each stays open.
- **Every form.** A field that offered every record of a kind as one list, where
  there can be many, is searched as it is typed in, as the Location field is: the
  catalog entry of New item and of an item's details, and the successor of a catalog
  entry, among them: each word typed is looked for in the PID, the model name and the
  vendor's name, those with the most items first, each offered with its vendor beside its
  PID. Beneath the box, what the field holds and how to search are two sentences (P-396). A list that stays a list is read to its end, past the first 1,000 (P-200). Where someone makes or removes a record while it is read, it is read again from its start, three times in all at the most: a record was in it twice, or left out (0.9.33, P-397). New item offers to add a model that the search does not
  find, within the page, and keeps what was typed (P-201). What is typed into a form
  after its Save, while the page reads the record again, stays; where the record read
  again has a new value in a field kept so, from someone else, the field says so beneath
  it, "Changed, now “…”. Save replaces it.", and a field not typed in takes the
  new value without a word (P-202). 0.9.33: a network or an address saved under a new name
  is said to be saved by the new one, and so are a tag, a country, a state and the contact
  of an account (P-397). A page that has
  made a record says so, with a link to it (P-204). 0.9.35: so does the page that a create
  opens, for every kind of record that has a page: "Circuit ISP-1 created.", by the name the
  page has for the record. Back and Forward bring the words again with that page. The next
  change takes them away (P-405). 0.9.36: the page has one live region for these words, from
  before the record is read. It comes empty and is given the words a moment later, so that a
  screen reader says them once (P-411). A page that a record is made from, as an agreement for
  its contract, says so only where the person stays for text typed in another form.
- **Every grid.** Coming back to a list from a record shows the page it was on, where
  it was scrolled to, with the row that was opened marked; a new filter or sort begins
  at the top (P-203). The preview of a bulk edit speaks of the bulk edit, and the export
  of the item list as it first stands holds the host name (P-204). 0.9.33: that preview
  counts and offers no rows to create, as a bulk edit creates none. A preview of a file or
  a bulk edit with one row rejected says "Correct it". Where every row is rejected, it
  offers no Apply. A row that the preview rejected and the apply went without has each of
  its reasons once (P-397).
- **Contacts.** A contact's page lists, under Where it is named, every record that names
  the contact, by kind under a heading of each, each a link, with the role the contact
  has there, from `GET /contacts/{hid}/uses`, in place of the sentence of P-197 (P-205).
  Where a kind names it more than 100 times, the page says how many of how many it lists.
- **Reports.** Every count of items, of components and of health of the summary and
  of the management report, in the totals and in each row, is a link to the items it
  counts, by the filter the server gives with it and the condition it gives for the
  count; Home's totals use the same, and the page builds no such filter of its own
  (P-206). A count of none is no link, and neither is a count of managed nodes, a support
  weight or a sum of money.
- **A refusal.** Where a record is refused because another has its serial number, asset
  tag, PID or name, the page names that record as a link; a filter refused for a field
  its list does not have names the nearest one it has (P-207).
- **Purchases.** Add a line has a second button, Add and add another like it, which
  keeps the destination site and the expected date; a line's destination site offers
  the draft sites, marked; the table of a request's lines fits the window, with the
  part number and description as procurement gave them beneath the model where a line
  has them, and one link, Every item it brought, beside what was received, opens the
  items that arrived on its lines, retired and draft ones among them, as the links to
  what arrived on one line do (P-397), by
  `purchase_line_hid:in:` the lines received on; a
  request received on in more than 100 lines is given in links of 100 lines each, so
  that no address is too long to send (P-208).
  Receive opens its form in the window with the keyboard in the box of what arrived,
  and its location is searched within the line's destination site from the start, the
  site's first locations offered before anything is typed and its one location chosen
  where it has only one; Only at the site, cleared, searches every site (P-209). The
  plain words of the list of lines look in the name of the destination site (`site`;
  the list of lines has no field of the site's code), and Destination site and Expected
  are in view, with Part number and Tracked in the column chooser; a layout a person
  kept stays until Reset layout and filters. Still to come is whole in the list of
  requests (P-210).
- **A vendor.** The table of models shows twenty, as it is sorted, and a button, Show
  all, with the number; sorted by a date, the models with none come last, whichever
  way. The vendor's items stand above its agreements and contracts, with the filter box
  of the item list and its plain words, which narrow within the vendor's items; what is
  typed there is not remembered, so that it is never in force on another vendor's page,
  and the same holds of the items a contract covers (P-211).
- **Contracts.** The grid of every contract comes first, with the contracts that have
  lapsed counted above it, and the tables by agreement after it, folded closed behind a
  line that says how many agreements there are and read when it is opened; on Renewals
  the rows of a count that is opened come into the window, with the keyboard on their
  heading; the list of agreements shows the account manager, beside the vendor (P-212). The items a
  contract covers have the filter box, its plain words looking in the item's name,
  serial number and asset tag; ending a coverage on the contract's last day is said to
  change nothing before it is sent, with how to leave an item out of a renewal, and
  after an End the page says what the server kept, never that a coverage it kept open
  was ended (P-213). 0.9.35: each form that gives a coverage an end, Cover with a
  contract, Add items and End coverage, refuses a day before the contract's first day in
  force. It says so at the box, and sends nothing. An end left as it is, is sent.
  A contract with no first day refuses nothing, and the API and the files still take such
  an end (P-404). Renew begins with the dates that follow the present term, from the day after it ends for a year whatever its
  length, with a button, Keep the present period, for a new number alone; a record whose
  end is its agreement's, or that has a term to come, begins with its dates as they are.
  The purchase reference begins blank. Under the button of a contract's renewal, each
  counted by the server: the coverages that have the contract's period and follow, the
  items it covers today that are marked not to be renewed, as a link to them, with the
  rule the renewal keeps (it leaves behind those whose coverage runs to the last day of
  the present term), the coverages that begin after the present term, with the new one,
  and those that end on a day of their own by then; for a term that names no end, the
  items in scope and those marked. The counts are read again when a coverage is changed
  on the page (P-214). On the grid of the items a contract covers, Leave out of the
  renewal sets the item's own mark Not to be renewed on the items of the rows selected,
  after a line that says the mark holds for every contract that covers the item, and
  says how many were marked; Renew after all takes the item's own mark off, so that each
  has what its model says. Both take particular rows, not all that match, and the counts
  under the renewal form are read again after them (P-224). An agreement's page has the
  annual cost of each of its contracts, which is always the contract's own, and a row
  of their total, beside the agreement's own figure and not in place of it: a contract
  with no cost counts as none, and the row says how many have none; a draft is not
  counted, nor is a contract cancelled or expired, and the row says how many were left
  out for that (P-215).
- **A minor item.** Under its heading, one line: its type and model, its position in
  the item it is in, that item as a link, and the site it has in force; and a link,
  Spares of this model here, to the item list filtered to its catalog entry, that site
  and the disposition Spare in force, minor items included (P-216).
- **Stacks.** Add members on a stack's page has a box, selected from the start: the
  switch takes the stack's name and place, which sends `drop_identity` with the member,
  and Production for a spare (P-217). The box stands under the members chosen, one for
  each with its name, and under it one line of exactly what it removes from that switch,
  read from the switch as it was chosen: its host name, its FQDN, each address and its own
  location; not selected, the line says that nothing of it is changed, and nothing of the
  item is sent. A switch whose disposition is Spare is offered Production and expected
  online, as Disposition and Expected online, each with As it is, among what the rule of
  its state allows. New group has the same box under each member chosen for a stack,
  selected from the start, with Production for a spare, sent on each of its `members`
  (P-244); a member chosen while the type was another keeps what the box needs, so the
  box is there when the type is made a stack, and the other types have none. Join a
  stack on a switch's page has the same box, and the position the stack offers. After the
  add, the answer at the top of the page says for each member its position, what was
  removed and what it is now.
  Ending a membership of a stack asks What becomes
  of it: to the spare pool with a new name and place, to be returned to the
  manufacturer, excess, or nothing now, saved with the end (P-218). Nothing now is
  chosen when the form opens, and sends nothing of the item. The item is read when the
  form opens, for its state and disposition; each other choice fills Hostname, FQDN,
  Location, Lifecycle state (As it is, or a state its rule lets it move to), Reason (the
  published reasons, for a move), Disposition and Expected online (as the rule of the
  state allows), which the person may change, and a field left blank or As it is is not
  sent; another choice made afterwards fills only the fields the person has not typed
  into or set by hand since the form opened, in End and in Replace alike, so that
  nothing typed is lost: to the spare pool fills Spare and not expected online, the state as it is, and
  leaves the name and the place to be typed; to be returned fills Pending-Removal for the
  reason RMA, not expected online, and the Condition Failed, a field of the
  `item_condition` list beside them that the others leave as it is, sent as
  `item.condition` with the end and said in the answer as marked Failed (P-245); excess fills Pending-Removal for the reason Retired,
  Excess, not expected online. The ended row stays among the members, marked Ended,
  until the page is left, and the answer says what was sent and names the item as a link. The position offered
  is the lowest that is free, and one that a current member holds is refused (P-219):
  the first member added is offered the stack's `next_position`, and each further one of
  the same request the next that neither a current member nor another row holds; a
  position refused is said beside its row, with the member that holds it as a link, from
  the refusal's `existing`.
  Find an item and the item list find the members of a stack by the stack's name, and
  say above the rows that the words name a device group, with a link to it; the list of
  groups finds a stack by a member's serial number; a member's row names its stack and
  position (P-220). The plain words of the item list look in `group.name`, the names of
  the groups an item is a current member of (the item list has no field of a group's host
  name); a word that is the name or the host name of a device group, ignoring case, is
  named beside the heading Items, at most three groups, each with its number of members,
  from one request to the list of groups sent beside the list's own. The line stands
  beside the heading, so that it moves no row when it comes. The column Stack, beside
  Name from the start, shows a member's stack and position, as `cw07-idf03-acc1 #2`,
  from the groups every row of the list carries; it is filtered and sorted by the names
  of the item's groups, as Groups is. The plain words of the list of groups look in
  `name`, `hostname` and `member.serial_number`. The picker of members shows each switch's state, disposition and
  place and the stack it is in, offers the spares first, and does not let one that is in
  a stack be chosen for another (P-221): it is shown, with why, as is one in a cluster
  for another cluster and one in Released or Archived. The spares are a second search
  sent beside the first, since the server sorts by no field that puts them first; the
  search is not narrowed to switches, since a member may be any major item, one with no
  model yet among them. A member's page says among its first facts that
  it is a member, with its position and its stack as a link, and shows the stack's host
  name, FQDN and addresses as the stack's; an item in no stack has Join a stack (P-222).
  They stand under Name: Stack, "Member 2 of" the stack as a link, then the stack's
  hostname, FQDN and addresses, read from `GET /device-groups/{hid}` when the page is
  read, their lines there from the start. Join a stack is offered to a person who may
  change the item, on a major item that is not retired, not in Released or Archived and
  in no stack: the stack is searched for by its name among the stacks, the next position
  is offered, and the answer is said at the top of the page, which reads the item again.
  The row of a current member of any group has Replace beside End, for the Inventory
  role (P-242), and each of the three forms of a member's row, Change, End and Replace,
  opens under its row, across the table, as the forms of rows do since 0.9.3 (P-171).
  Replace reads the item that leaves when it opens, for its version and its groups, and
  asks: what takes its place, an item in the inventory, searched for by the picker of
  members of P-221 (the spares first, each with where it stands; in a stack, major items,
  one in another stack shown and not to be chosen), or a new item created there; in a
  stack, under it, the box of the stack's name and place with the line of what it
  removes, selected from the start, and Disposition and Expected online for a spare, as
  Add members has them, sending `drop_identity`, `disposition` and `expected_online`;
  Reason, of the `replacement_reason` list, Reference and Replaced on; and What becomes
  of it for the item that leaves, the four choices of End with the same fields and a
  Condition, of the `item_condition` list, which To be returned to the manufacturer starts
  at Failed (P-245), sent as `old_item`. What becomes of it is asked of every
  replacement, in a group or not, since the item that leaves is the one a person moves
  next; Nothing now is chosen when it opens and sends nothing. It is one request, `POST
  /items/{hid}/replace`; a refusal is said beside the field it names, as
  `old_item.condition`, and what was typed stays. The answer at the top of the page names
  the item that left and the one that came, each as a link, the position and the stack,
  what the box removed, what the one that came is now and what became of the one that
  left; the members are read again, and the new member's row stands at the position
  that was the old one's. Replace this item on an item's page is the same form, offered
  whether or not the item was replaced before (P-241). Above it, the section Replacement
  lists the item's `replacements`, the latest first, one line each: Replaced by, where
  this item left, or Took the place of, where it came, the other item as a link, the day,
  the reason and the reference. For an Admin each line has Remove (P-238), which opens
  under the line a question that says the removal is for a replacement that never
  happened and that what it handed over stays, with a Reason that must be typed before
  Remove replacement may be pressed; it calls `POST /item-replacements/{hid}/remove`, and
  the page says the replacement was removed and reads the item again. Beside Join a
  stack, an item that may join one has Make it a stack (P-243), for the same people:
  its form, in the same place, has Name of the stack, the item's own name, or its host
  name, from the start, which the person may change; one sentence of what goes to the
  stack, each only where the item has it of its own, its host name, its FQDN, its
  address or how many addresses, its location, planned location, owner and operator,
  and of what stays its own; and More members, the picker of members with the item as
  member 1 and the next offered 2, each chosen with the box of P-217 and Production for
  a spare. Make the stack sends `POST /items/{hid}/make-stack`, the name left out when
  blank; a refusal of the name, of the item or of a member is said beside it, by its row
  for a member. Afterwards the stack's page is shown, which says at the top that the
  stack was made of the item, member 1, and how many more members it has, once: not
  again when the page is loaded again or come back to. 0.9.36: where text typed in
  another form holds the page, and the person stays, the item's page says the same, with
  the stack as a link. The form is closed, the item and its addresses are read again, and
  what was typed stays (P-409). An item known
  by its host name alone, with no name, no asset tag and no serial number with a model,
  would be left with nothing to know it by once a stack takes that host name, which the
  server refuses: Make it a stack is not offered for it, and in its place the fact says
  so, with Give it a name, which goes to Name in its Details; the box of a member that
  joins says the same under it while it is selected, and Join the stack waits until it is
  cleared or the item is named, while New group, Add members and More members say it
  beside the member's row and send nothing. An item of a kind that runs on a host, a
  virtual machine, a virtual context or a container, is offered neither Join a stack nor
  Make it a stack. What runs on a switch goes to the stack it joins or is made of
  (P-252): under the box of each member chosen for a stack, in Add members, New group,
  Join a stack, Replace and More members, a line says it, `The 2 things that run on it
  will run on the stack.`, from the item's `hosted_count`, whether or not the box is
  selected, and a cluster's member says nothing; Make it a stack's sentence of what goes
  to the stack counts it, as `the 1 thing that runs on it`. No other page
  reads `replaces` or `replaced_by` of an item: the report of replacements has a row for
  each replacement.

What 0.9.13 adds, for the daily work of an Admin and of an operator (P-280 to P-288):

- **Users.** Each row shows the contact the user is and the operators it works as, each
  a link to that record's page, the operator as its label with its colour, and the
  cell blank where there is none, of a person and of a service account alike, whose
  Kind says what it is (since 0.9.15, P-302: until then plain words, `no contact` and
  `no operator`); and the notes of the account. Where the user's contact is
  retired, its operators' marks say `open`, nobody being behind them, as the Operators
  list says it, and a released operator is marked released. Above the list, Show has
  a link to every user, one to the users with no contact and one to those with no
  operator, each an address of its own, `contact=none` and `operator=none` beside the
  search, so that a link to a gap can be sent; the one on show is marked. The Operators
  and Notes columns sort as the others do. So that every column, Notes among them, is
  in view on a screen 1280 pixels wide, the email stands beneath the name in the Name
  cell, the two numbers stand in one cell, Numbers, one above the other, and a long
  note is cut short to its column, the whole of it shown on hover and on the user's
  page. Export CSV saves the file of
  `POST /users/export` under the name the server gives it.
- **New user.** One form makes the user, the contact and the operator (P-283). It has
  Also a contact, selected from the start, with the name, the email and the numbers, or a
  contact there is already; Also an operator, selected from the start, with the label,
  which follows the username while it is blank or still what the form filled in, and
  the colour, the next unused, in the picker; the role; the groups, a box each with
  the roles the group grants (P-282); and the notes. A service account has neither box.
  Clearing the contact clears the operator, which needs one, and selecting the operator
  selects the contact. A label left blank is the username, which the server gives. The
  colour on show is the colour sent: the next unused, as it was read when the form
  opened, until another is chosen; where the colours have not yet been read when Create
  is pressed, none is shown and the server gives the next; a colour chosen blank is
  none; and a value that is no colour, read as the picker reads it (`readColour`), is
  said at the picker as typed and nothing is sent. One
  Create sends one `POST /users`; a refusal is shown at its field, `operator.label` at
  the label, `operator` at its box, `group_hids` at the groups, the contact's at the
  person's, with nothing typed lost; a group deleted since the form was read is named
  at the groups by its name, read again, and its box taken away and cleared, so that
  Create can be pressed again; and the access code is shown with links to the
  three records, the pages of the contact and of the operator saying, as a page reached
  by a create does, that each was just made (P-204).
- **A user's page.** Its groups, each with the roles the group grants, as a box to each
  group there is: selecting and clearing add and remove the user at once, each by its
  own request, and a refusal is said beside the box, which goes back. A box pressed
  again while its request is out sends nothing more. A group deleted since the page was
  read, refused as not there, is said gone by its name, and the groups are read again
  without its box. Its notes are changed in its form.
  Its operators are listed as links, released ones marked so. Where its contact is
  retired, no operator is offered, the page says that the contact is retired, the
  contact a link, as such a user is one of both gaps; where it is behind none that is
  not retired and has a contact that is not, Make an operator makes one in one press, with
  the username as its label and the next unused colour, read when it is pressed, and
  leads to it (P-284). 0.9.36: where text typed in another form holds the page, and the
  person stays, the page says that the operator was created, with a link to it, reads the
  person again, and offers no second one (P-409). So does the page of a contact. Where
  the label would be no label, a contact's name over 40
  characters or with a semicolon, there is no press that must fail: the label and the
  colour are open at once, the fault said at the label in plain words and nothing sent
  until it is put right. A label another operator has, refused by the server, opens
  them too, with the refusal at the field. The colour on show there is the one sent,
  and a value that is no colour is said at the picker, nothing sent.
- **Contacts.** Each row shows the user the contact is, as before, and the operators it
  stands behind, as links, in the column Operators, which filters and sorts by
  `is_operator`, a released one written `label (released)`; and each cell blank where
  there is none, as the other two lists leave theirs (since 0.9.15, P-302: until then
  plain words, `no user` and `no operator`). Show has a
  link to every contact and one to each gap, the contacts
  that are no user and those behind no operator, each starting the grid with its
  filter (`is_user:eq:false`, `is_operator:eq:false`). A press of a gap starts the grid
  on it again even where the address is already its own, after the grid's filter was
  changed in its box; and a gap is marked as on show only while the filter the grid asks
  the server for is that gap's, a plain visit with no filter being every contact's
  while the grid's filter is blank. The page of a contact lists the
  operators it stands behind, released ones marked so, and where it stands behind none
  that is not retired, and is not retired itself, has Make an operator for an
  Inventory role or above, as a user's has, with the username as the label where the
  contact is a user and the contact's name where it is not.
- **Operators.** The list has a column User: the user behind each operator by its
  username, a link to the user's page for an Admin and plain words for the other roles,
  and blank where there is none (since 0.9.15, P-302: until then `no user`); the server
  neither filters nor sorts by it. Above
  the list, Show leads, as the lists of users and of contacts do, by a link one press
  away whose address holds the grid's own filter, to every operator, to those with no
  user behind them, `scope:ne:internal` (another contact, or nobody), and to those with
  nobody behind them at all, `is_open:eq:true`; the one on show is marked as the
  current page, and a press and the mark follow the grid's own filter as on Contacts.
  In the New operator form the colour starts at `next_for_operators`
  of a read of `GET /colours` begun as the form opened, until one is chosen; choosing a
  person who is a user fills the label with the username while the label is blank or is
  still what the form filled in, and a label typed by hand is kept. A Create pressed
  before the username or the colour has come waits for them, says so, and then makes
  the operator with them. On the page of an operator, Details stands above The person's
  email and numbers, and the colour is shown on its chip. Reached by Make an operator,
  or from the operator's link after a New user, it says that the operator was created.
- **A colour.** Wherever a colour is entered, an operator's and a tag's, the form has
  one picker (P-285), a group named as the field is: the text box, which takes any
  `#rrggbb`; under it a slider of the 32, whose steps move the choice in the grid; and
  the grid of `GET /colours`, 64 swatches, each a button named by its hue, its shade
  and its value (`orange, shade 3 of 8, #fb9d59`), the one chosen pressed, ringed and
  marked. The grid is one stop of Tab, at the swatch chosen or the first; the arrow
  keys move within it, Home and End to the ends of a row and with Control to the
  first and the last, and Enter or Space chooses. The three are one value: pressing a
  swatch moves the slider and fills the box, and a value typed that is of the grid
  marks its swatch, in either case, while one that is not marks none and is kept as
  typed. The slider is a range input of 32 steps over a track that shows them, its
  step said in words (`Step 5 of 32: orange, shade 3 of 8, #fb9d59`). A range input
  always stands at a step: where the value is none of the 32, the slider rests at the
  step nearest to it (of the same hue for a swatch of the grid, else nearest in red,
  green and blue, the first for no colour), its thumb is drawn hollow and dashed, it
  says `No step: #eeaa00 is not one of the 32`, and the first move, by a key or a press,
  takes the value to the step it comes to, a press at the step it rests at among them.
  The box sets no length: a paste is taken whole, without the blanks around it, in place
  of what is selected, and judged as it is. A value that is no colour is said at the box
  once it is left or seven characters long, and is not sent: a form built of fields
  refuses it at the box before anything is sent, and a form written by hand, as New
  user and Make an operator are, reads the value with `readColour` of
  `web/src/lib/colour.ts`, which gives the colour in lower case, null for none, or the
  error to show at the box as the picker's `error`. The value is
  shown on a chip filled with the colour, its text black or white, whichever has the
  greater WCAG contrast with it, and beside it the label being typed as the lists will
  show it, with an operator's dot or a tag's square. A blank value is no colour, as
  before. The colours are read once for every picker on the page; until they come, the
  text box takes a colour by itself. Admin › Tags shows each tag's colour on its chip.
- **Import.** Beside the upload, on its right, What can be loaded and exported lists
  every table of `GET /exports/tables` in the order of loading, each with how many
  records it holds and its export as CSV and as JSON, one press each, the whole table in
  the form that loads back: `POST /exports` with `whole`, which gives the table as the
  zip of every table holds it, so that the page holds no copy of what that is. The list
  is no taller than the upload and scrolls in its own box, so that the
  upload and a preview stand where they stood; where the page is too narrow for both,
  the list comes under the upload. A table that holds nothing says None, and the words
  above the list say that its CSV is the header row alone, the template of its import;
  its buttons read CSV and JSON as every table's do, here and on Geography, which reads
  no counts and so asks the server nothing more (review X4). Export
  everything, as CSV or as JSON, saves the zip of `POST /exports/all`. The counts are
  read when the page opens and again when an apply ends; until they come every button
  works, the tables being those the page knows. What became of the last press is said
  beside its buttons: the name of the file saved, or the refusal, as of a busy server,
  after which the button is pressed again. A View-only person has the list and its
  buttons and no upload. Records is guessed again from the name of each file chosen,
  as the sites and then the tags of one visit, unless it was set by hand since the file
  before; and a file chosen puts away what the page said of the one before, its refusal
  and its job, which stays among the past imports.
- **Geography.** Under the words at the top, Export offers regions, sites and locations,
  each as CSV and as JSON, one press each, the same files, under the same names, as on
  the Import page whatever the view counts; the words beneath say that a table that
  holds nothing gives its CSV template, its header row alone (P-287).

What 0.9.14 adds, a person's own profile (P-289, P-294, P-295):

- **The name in the menu bar.** The name of who is signed in, their username, between
  the mark of health and the role, is a link to `/profile`. Tab reaches it as it reaches
  every link, Enter opens it, and it is marked as the page on show while the profile
  is open. Pointed at, it says whose profile it leads to, by the name of the person's
  contact and the username: `Kim Lee (kim.lee): your profile`, or `kim.lee: your profile`
  for an account with no contact. So a username that the menu bar cuts can be read whole
  (P-398).
  The words on show stay the username, which is what the person signs in with and what
  no form of the profile changes.
- **Profile**, `/profile`, for every role. At its
  top, as text, what the page does not change: Username, Role and Groups, and that an
  Admin changes them. Under them three parts, each a form of its own with a button of
  its own, which sends that part and nothing of the others. Each button is named for
  its part, Save details, Save KL by the label of that operator, and Change access
  code, so that no two on the page have one name:
  - **Details**: Name, Email, Phone, Second phone and Organization, which are those of
    the contact the person is. Save details sends what was changed, with the version the
    contact was read at and its HID, to `PATCH /auth/me/contact`; Undo changes puts back
    what the contact has. 0.9.27: where an Admin has given the account another contact
    meanwhile, or taken it away, the save is refused as stale and offers Reload, which
    shows the contact the account has now, or none (P-386). Given another contact, the form
    stays and takes it: Reload pressed by the keyboard leaves the keyboard at Name. A
    refusal is shown at its field, with nothing typed lost, and the
    keyboard is put in that field: a name left blank, and an email that another
    contact has, with that contact as a link above the form, "The contact that has
    it:". Saved, the page says "Your details saved.", and the
    frame takes the answer, so that the name shows at once wherever a page says it:
    in what the link of the menu bar says, and in the welcome of the first page.
  - **Operator**, or **Operators** for somebody behind several: each operator of
    `operators` of `GET /auth/me`, in the order of their labels, one after another,
    under its label as a link to the operator's page, with a form of its own: Label,
    and Colour by the picker that every colour is entered with (P-285), the label
    being typed shown beside the chip as the lists will show it. Its button, Save and the
    label, sends what was changed to `PATCH /auth/me/operators/{hid}`; a label that another operator has is
    refused at the field, with that operator as a link, and the colour chosen with it
    is kept. Saved, the page says "Operator KL saved." 0.9.27: where an Admin
    has given the account another contact meanwhile, or taken it away, the save is
    refused as stale and offers Reload (P-386). Reload shows the labels the person is
    behind now, and that label is gone. Where it had the keyboard, the heading of the labels
    takes it, or the page's where none is left. Somebody behind no
    operator has no such part, and the line "You are behind no operator."
  - **Access code**: Access code you have, New access code, and New access code again.
    All three are masked, and each is named for a password manager, the first
    `current-password` and the other two `new-password`, with the username in a field
    that is not shown. Above them the page says the least length, read from the setting
    `access_code_min_length`, and what a change ends: "At least 12 characters. Your
    other sessions end when it is changed; this one stays signed in." A box left empty,
    and two new codes that differ, are said before anything is sent, the two that
    differ at the second: an empty code in hand is not sent to be counted as a wrong
    one. A wrong code in hand and a new one that is too short are the server's to say,
    each at its box, with the three boxes as typed; after too many wrong codes the
    page says how long to wait, as the sign-in page does, and holds the button until
    then,
    when it takes those words away.
    Changed, the page keeps the token and the expiry that `POST /auth/me/access-code`
    answered in place of the ones it had, as signing in keeps them, says "Access code
    changed. Your other sessions have ended.", and empties the three boxes.
    The boxes and the button are held while a change is sent, so the keyboard is put
    where the answer is: on the words that say the code is changed, in the first box a
    refusal is about, and on the words of a refusal that is about no box, as a wait.
    The page is not drawn anew: what is typed in its other forms stays. A request
    that was on its way with the session that the change ended, and is refused for it,
    does not sign the page out: only a refusal of the session the page holds does.
- **An account with no contact** has neither Details nor an operator. The page says
  "You have no contact. Ask an Admin to give you one.", and under it whom to ask, as
  About lists them from `help` of `GET /about` (P-169), where any is set; and it offers
  the access code alone. An account whose contact is retired is told that, by the
  contact's name, and to ask an Admin to bring it back or to give it another, and is
  offered the access code alone as well: `PATCH /auth/me/contact` would refuse it.
- **An account that holds no role** had its profile in 0.9.14 and has none from
  0.9.15: it is not signed in (P-299), and the sign-in page tells it why, below.
- The page reads `GET /auth/me` again as it opens, so that it shows the records as
  they are and sends their versions; a save refused because the record has changed
  offers Reload, which reads it again. It fits a window 1280 pixels wide with nothing
  to scroll sideways, and is used at 360, where a label as long as a label may be, 40
  characters, is broken in its heading, beside its colour and on its button.

What 0.9.14 adds for a retired account, and for a person retired together (P-291,
P-292, P-296 to P-298):

- **Users.** The list shows the active and the disabled accounts, each said to be
  which in the column State, and leaves the retired out, as the words above it say.
  Show has a fourth link, Retired users, which lists the retired accounts by
  themselves, `retired=only` in the address beside the search, each marked Retired at
  its username and in State. Export CSV saves what the view shows: the file without
  the retired accounts, or, on Retired users, the file of those alone,
  `POST /users/export?retired=only`. The pickers of users, of a role granted and of a
  member of a group, read `GET /users` as before and so leave the retired out.
- **A user's page.** State says Active, Disabled or Retired, and a retired account is
  marked at its name. 0.9.33: an Admin who resets their own access code keeps the page
  until Done is pressed, though their session has ended: whatever the page asks meanwhile,
  as on coming back to its tab, does not take the code away. Disabled, as it is selected for
  one's own account, says what Retire says of it (P-397). Retire, at the foot of the page of an account that is not
  retired, opens the confirmation below; an Admin who retires their own account, here
  or as the account of a contact or of a label, is told so there, and is signed out
  by it. The page of a retired account says that it
  cannot sign in, and has no group and no role, and offers only what the
  server changes of it: its username, with the words that no other account takes the
  name until it is given another, its notes, and Remove its contact, which asks
  first and says that the account gets no contact again until it is brought back. The box
  Disabled, the groups, the form of the contact, another contact, the access code, the
  sessions and a new token are not offered, the form of a new token not drawn at all
  and the tokens read again at the retirement, so that each reads Revoked at once, and the page says that they are given once
  the account is brought back; nor is Make an operator. Bring back is there in the
  place of Retire.
- **The chain.** The pages of a user, of a contact and of an operator show, under the
  heading, One person: the operators, the contact and the user of the person the
  record belongs to, in that order, each a link to its page, read from
  `GET .../linked` and read again when the record changes. The record the page is of
  is in bold. A released operator is marked released, a retired contact and a retired
  account Retired, and a disabled account Disabled; where there is none, the chain
  says `no operator`, `no contact` or `no user`. Somebody who is no Admin reads the
  username as text, the user's page being an Admin's. Among the facts of a contact and
  of an operator, User still names a retired account, marked Retired, with the words
  that the person signs in no longer; the lists leave the cell of its user blank, as
  the server counts it no user (P-302).
- **The confirmation of a retirement.** Retire account, Retire contact and Release open
  one dialog, which reads `GET .../linked` afresh at each press. Closed, by Cancel or
  by Escape, it gives the focus back to the button that opened it, and so does the
  dialog of Bring back. Where nothing that is
  not retired is linked, it is the plain confirmation of before, and sends
  `row_version` alone. Otherwise it lists each linked record that is not retired, a
  row to each, with Retire selected from the start: the account, with its role and its
  state; the contact, with how many records name it; and each label, with how much it
  is given to and a choice of four, Release, Hand over to, with a contact searched for
  and chosen, Leave open and Keep. It holds the one rule before anything is sent, and
  says it under the rows: a contact is not retired while its account or a label stands
  on it. With the contact selected, or on the contact's own page, the account's box is
  selected and cannot be cleared, Keep is not offered for a label, and a label that was
  kept is released; with the contact cleared, the account and each label are kept or
  not as chosen. To somebody who is no Admin the account is shown cleared and cannot
  be selected, with the words that an Admin retires an account, and so the contact
  stays, its box cleared too; on the page of a contact that has an account, the
  dialog says to ask an Admin and has no Retire. A label handed over to nobody, or to
  the person it has, is said at its row and nothing is sent. The button that goes
  ahead says what it will do as the boxes stand, the record and how many more are
  retired with it: `Release KL and retire 3 more` as the dialog opens on a label,
  `Release KL only` with all else cleared, `Retire klee and 1 more`; a label handed
  over, left open or kept is not retired and is not counted. One press sends the one
  request, which says every linked record, the kept among them. A refusal, `409`,
  `422` or `403`, is shown in the dialog with nothing chosen lost: what the server
  says of `linked.user` and of `linked.contact` at the row of each, and what it says
  of the labels, `linked.operators`, above the rows as a sentence. Where the server
  names in `depends_on` a record that was not listed, the list is read again, the new
  record selected and what was chosen kept, and the dialog says that it is listed now,
  each record a link, in place of the server's words of each field. Any refusal of
  what was said, a `409` or a `422`, has the list read again: where a linked record
  was parted, retired or taken off by somebody else while the dialog was open, the
  dialog says in plain words that the linked records have changed, in place of the
  refusal, which was of a list that is no longer so, and the next press is of the
  list as it is. A label handed over to somebody who was retired before the press is
  refused at the field of that hand-over. Where the record itself was changed by
  somebody else, the refusal offers Reload as every form does, and here it reads the
  record and the list again inside the dialog, which stays open with what was chosen,
  and says to check it and press again; the dialog of Bring back does the same. Done,
  the page
  says what became of each: `Kim Lee retired, with the account klee. KL handed over and
  Op2 released.`
- **Bring back.** On the page of a retired account, Bring back opens a dialog that
  reads `GET /users/{hid}/linked`: the contact, where it is retired, selected and not to
  be cleared, with the words that the two are brought back together unless the
  contact is taken away first; and each retired label of that contact, cleared.
  Brought back, the new access code is shown once, as New user shows one, with the
  words that the account has the role chosen and no group; a service account has no
  code and is told the same. From 0.9.15 the dialog asks the role, below. A refusal has the list read again, and where what it offers has
  changed, the dialog says so in place of the refusal: that the contact is back
  already, where somebody else brought it back while the dialog was open, and to
  press again. The code is on show on the page of that account alone: the page
  of a user holds nothing of another, whichever way its address came to change. On the pages of a contact and of an operator, Bring back is
  offered to an Admin alone; anybody else reads `An Admin brings a person back`,
  View-only too. Every other kind of record is brought back as before. A label is not
  brought back onto a retired contact: where the person behind a released label is
  retired, the label's page says so under Released before any press, the contact a
  link to its page, where it is brought back first, and has a second button, Bring
  back with nobody behind it, which sends `contact_hid` `null` with the status, the
  label coming back as an open assignment. Bring back pressed all the same, or a
  contact retired since the page was read, is refused by the server, and the refusal
  is shown there with the contact as a link and the same way on.
- **A username a retired account has.** Refused by the server on New user and on the
  Details of a user, the form says, in the server's words above the username, that the
  retired account has it and is renamed or brought back to free it, with a link to
  that account, as a form links to any record that has a value already (P-207); the
  field is marked.
- **Audit.** 0.9.33: Action and Record type suggest every action and every kind of record
  that the trail is given, and the boxes follow the address of the page, on Back too, as
  the search of Admin → Users and the boxes of Admin → Files do (P-397). For an Admin, the filters have Who beside
  Action and Record type: every
  account of `GET /users?retired=yes`, by username, a retired one written
  `klee (retired)`, since what it did is still in the trail; the choice is sent as
  `actor_hid` and kept in the address. The other roles, who do not read the list of
  users, have no Who. Action suggests the three actions that 0.9.14 writes as well,
  `access_code_delayed`, `access_code_refused` and `bring_back`.
- **An access code typed for somebody else.** The New user form and Access code on a
  user's page say under the field the least length of a code that is typed, the setting
  `access_code_min_length` as `GET /settings` gives it (P-295), and that one left empty
  is made by the server, as long as the setting asks (P-300). A shorter one is refused
  by the server and said at the field, with nothing typed lost.

What 0.9.15 adds and changes, an account with no role and an access code made by the
server (P-299, P-300):

- **Sign in.** An account that holds no role and gives the right code is answered with
  the `403` of [Signing in with no role](#signing-in-with-no-role). The sign-in page
  says the server's words above the form, in plain text and not as a wrong code, and
  under them whom to ask, each of `help` that is set, as About lists them, whatever
  `help_on_sign_in` says; where none is set, the server's words, which name an Admin,
  are all it says. It is announced as it comes, an alert, as a wrong code is, and while
  it shows, the list of whom to ask under the form, where `help_on_sign_in` shows one,
  steps aside, so that whom to ask is said once. Nothing is kept, and the page stays the
  sign-in page with the username as typed and the code box emptied. A wrong code is said
  as before.
- **A role lost while signed in.** The next request of the page is refused as an ended
  session, and the page is signed out as for any ended session; signing in again is
  then told the above, until a role is given back.
- **New user.** A person is made with a role: the role, or a group selected that grants
  one. The form says so under the role, and a person with neither is refused by the
  server at the role, `role`, with nothing typed lost. A service account may have none.
- **Bring back.** The dialog asks the role, View-only, Inventory or Admin, none chosen
  at first, and Bring back is not pressed for a person until one is chosen; a service
  account may be brought back with none. The role is sent as `role` with the rest, and
  the account is brought back holding it.
- **Generate.** Beside New access code on the Profile, beside the access code on New
  user, and under Access code on a user's page, Generate reads
  `GET /auth/new-access-code` and puts the code in the box, both boxes on the Profile,
  shown as it is, not masked, so that it can be read and kept; nothing is saved until
  the form's own button is pressed, and the code is sent and checked as a typed one is.
  On the Profile the code in hand is still asked for, of an Admin too, and a made code
  that is changed to is shown once more, with Copy, as an Admin's forms show one; the
  boxes are then emptied and masked again. A code typed over the made one is sent as
  typed and not shown again.
- **The same code again.** On the Profile, a new code that is the one in hand is
  refused by the server at New access code, in its words, "this is the access code you
  have now", with the three boxes as typed and no session ended. An Admin who sets the
  code of somebody else may give the one they had.

What 0.9.17 changes on the pages of accounts, of groups and of a retirement (P-307,
P-314, P-316):

- **The confirmation of a retirement.** The button that goes ahead names each record it
  changes, by what it is and what it is known by, as the boxes stand, in place of how
  many more: the record the page is of first, then the labels released, those handed
  over, each with the person it goes to, those left open, and the account and the
  contact retired, `Release KL and retire contact Kim Lee`, `Release KL, hand KM to Sam
  Roe, and retire account klee and contact Kim Lee`, `Retire account klee and contact
  Kim Lee, release KL, and leave KM open`. A record kept is not named, nothing being
  done to it, so that with all else kept it is `Release KL` or `Retire account klee`. A
  label to be handed over while nobody is chosen is `hand KM over`; labels going to
  one person are named in one clause, `hand KL and KM to Sam Roe`. On a narrow window,
  360 pixels, the button wraps onto more lines and is never shortened. The words once
  it is done name the person each label went to.
- **Users.** Show's first link is Active users, where it said Every user: every account
  that is not retired, a disabled one among them, as the words above the list say,
  beside Users with no contact, Users with no operator and Retired users.
- **A token shown once.** Where the account holds no role, the new token, shown once,
  says that it is refused until the account holds one, and how one is given; the words
  go once a role is given on the same page, the token still on show.
- **Where a role comes from.** A user's page says, under Role, beside the highest, each
  role the account holds and from where: `of its own`, or `through` a group, the group a
  link to its page (P-307). A grant of its own is revoked there, by an Admin.
- **Who is left with no role.** Before an Admin revokes a grant of an account's own,
  takes an account out of a group, on the account's page by its box or on the group's
  page by Remove, revokes a grant of a group, on the group's page or under Roles, or
  deletes a group, the confirmation says whom the change leaves with no role, from the
  roles each holds and where they come from: `klee will hold no role and be signed
  out.`; for a group, each member so left, named; of a person who has agents, that
  their tokens will be refused too, `sroe will hold no role and be signed out, and the
  tokens of agent-reconcile and agent-sync will be refused.`; of a service account or
  an agent, that its tokens will be refused. Remove looks the same for every member, whether it asks first or not (P-396). A change that leaves everybody a role says nothing
  of it, and a box that leaves the account a role changes it at once, as before.
- **Users, by kind.** The column Kind writes `Person`, `Service` or `Agent`, from
  `kind`, and Kind beside the search narrows the list to one, `kind=` in the address,
  kept by Show's links. Role says, under the highest, where each role comes from, of
  its own or through a group, a link, and of an agent held lower, why: `held to
  View-only by sam's role`.
- **New user.** Kind offers Person, Service account and Agent, in place of the box
  Service account. An agent, like a service account, has no contact, no operator and
  no access code, and asks for the person answerable, searched for by username or name
  among the people who are not retired, `answerable_hid`; Create with nobody chosen
  says so at the field and sends nothing. Role offers an agent View-only and Inventory,
  never Admin; a group selected that grants Admin is refused by the server, in its words,
  at the groups.
- **An agent's page.** Kind is Agent; Answerable to names its person, a link, marked
  where retired; Role says the role it holds, where it comes from, and the role it is
  held to and why, `held to View-only by sam's role`, or that its tokens are refused
  while sam holds no role, is disabled or is retired, or, of an agent that holds Admin
  all the same, `held to Inventory: an agent is never Admin`. Answerable to, a section of its
  own, hands it to another person, by `PATCH /users/{hid}` with `answerable_hid`, the
  button naming them, `Hand agent-reconcile to Sam Roe`. Its tokens are made and
  revoked under Tokens as a service account's are, and a new one says, where it is
  shown once, that it is refused while the agent or its person holds no role. Bring
  back of an agent asks whom it is answerable to, its person as before unless another
  is chosen, and another where its person is retired; where the person was retired
  while the dialog was open, the refusal names them as the person it was answerable to,
  the agent is read again, and Bring back waits for another person. The page of an agent
  and of a service account speaks of an account that holds tokens: it has no chain of
  one person and no Sessions, and its username, Disabled, Retire and Bring back are said
  of tokens, revoked when it is retired and none given back.
- **A person's page.** Agents lists every agent answerable to them, each a link, a
  retired one marked.
- **The confirmation of a retirement**, where it retires the account, has a row for
  each agent of the account that is not retired, Retire selected from the start, or Hand
  to another person, searched for as above; each is named on the button, `retire agent
  agent-reconcile`, `hand agent-reconcile to Sam Roe`, and sent as `linked.agents`. An
  agent to be handed to nobody, or to the person retired, is said at its row and
  nothing is sent; what the server refuses of a hand-over is said at that agent's row.
  Where the account is kept, its agents are not asked of.
- **Groups.** The page of a group lists the roles it grants, each revoked there, and
  the Kind of each member. Putting an agent in a group that grants Admin, or granting
  Admin to an agent or to a group that holds one, is refused by the server, and its
  words are shown where the change was asked, beside the box, at the member chosen or
  at the role, with no name of a field before them, and the agents of a group refused
  Admin are named as the agents in the group, each a link. Words of the server that
  begin with a username, as `agent-sync is an agent`, begin as it is written.
- **Audit.** Kind, beside Who, narrows the trail to the changes of people, of service
  accounts or of agents, `actor_kind`, for every role that reads the trail; Who
  writes an agent `agent-reconcile (agent, for sam)`, a retired one `agent-old (retired
  agent, for sam)` and one whose person is retired `agent-tidy (agent, for rex, who is
  retired)`. Who, on the Audit page and in an
  item's history, writes an agent's change `agent-reconcile for sam`, both links for an
  Admin.

What 0.9.17 adds of contacts, a name that another contact has (P-315):

- **A contact's page.** Where `same_name` of the contact is more than none, the page
  says, under its heading, that another contact is named so, or how many are, and that
  a file then tells them apart by the email or the HID: "Another contact is named Kim
  Lee: a file tells them apart by the email or the HID.", or "2 other contacts are
  named Kim Lee: …", with a link, "The contacts named Kim Lee", to the list of contacts
  with that name, a filter `name:eq:` on it, Show retired and Show drafts on. So it is said after New contact, which
  opens the contact's page, after each save on it, and whenever the page is opened.
  Nothing is held back: the name is saved as typed.
- **The Profile.** After Save details that sent the name, where the name is one that
  another contact has, the page says beside "Your details saved." that another
  contact is named so and that a file tells the person apart by their email or their
  HID, with the same link.

And of the colour picker (P-311): beside the chip, a label as long as a label may be,
40 characters, breaks within the sample on a window 360 pixels wide, rather than run
past the picker and the page, wherever the picker is: New operator, the Details of an
operator, the Profile and New user. 0.9.24: a label of one long word breaks too, so that
the page of its operator and the page of the contact behind it keep to a window 360
pixels wide: in a heading, a paragraph, the facts of a page and the chain of a person
(P-366).

What 0.9.18 adds of the lists of countries and states (P-318, P-321):

- **Admin › Choices.** List offers, after the lists of choices and under the heading
  Kept by an Admin, Countries and States, `?list=countries` and `?list=states`, for
  every role to read. Countries is a table of the countries in the order of the list,
  the United States first, each with its code, its name and how many states it has,
  which is a link to them; States is a Country to choose, the United States at first,
  `&country=MX`, and a table of its states by name, each with its code. An Admin has New
  country and New state, of the country chosen, and on each row Edit, which opens the
  form of its code and its name beneath the row, and Remove, which asks first and says,
  of a country, how many states go with it; once a country or a state is added, the
  keyboard is on its row's Edit. The code of the United States is shown in its form and
  not offered to change, and its row has no Remove but the words Not removed, which wrap
  within the width of the button, so that a window 360 pixels wide shows every row's
  Remove without scrolling the table: it is always first and is not removed. Any other
  refusal is the server's, in its words, as a code that an address holds, which names
  the first place that holds it, by its kind and its name, and what to give it first;
  the refusal gives no HID of the place, so the place is no link. A record that has the
  value already, which has no page and which the words name, is not named again beneath
  them: "The code CA is taken by Canada.", with "another country has it" at the code.
  Beneath each table, the
  export of both lists, as CSV and as JSON, as Geography exports its three tables, and
  for an Admin a link to the Import page, where a file of either is loaded. Then, on
  both, Addresses not in the lists: each country and state of an address that no list
  holds, as it was typed before the lists were kept, or a state typed for a country with
  no states listed once an Admin adds the first state of that country, from
  `GET /places/unlisted-addresses`, a hundred to a page, with the place by
  its path, a link to its page, its kind, which address, the field and the value as it
  was typed; none says so. The Import page says beneath its list of tables that such a
  value is exported as it is held, changes nothing loaded back as it is, and is refused
  at its field where a file of it is loaded into another inventory until it is chosen on
  its place, with a link, Addresses not in the lists, to
  `/admin/choices?list=countries#unlisted-addresses`, which brings the window to them with
  the keyboard on their heading once the page has come.
- **Every address form.** In New region, New site and New location and in the Details
  of each, Country, and Shipping country, is a list of the countries by their names,
  the United States first, which sends the code. A blank country is shown as the
  United States, chosen, and is sent as `US` only beside another field of the same
  address, and in a change only where that address held nothing before: so the
  default gives no place an address, nor a shipping address that would stop what it
  inherits, and changes no address a place holds. The United States chosen where no
  other field of its address is filled is sent as blank. The country stands before State
  or province, after the city, whose list it gives (review of the web, finding 9); an
  address as it is shown keeps its order, the country last. State or province is a list
  of the states of the country chosen in the same form, by their names, with None, and
  sends the code, where that country has states listed; a box of text where it has
  none. It follows the country: a state of the country before is kept where the new
  one has it, found by its code or its name, and is cleared where not; and a country
  changed back to the one the place holds, as it is in force, a blank being the United
  States, brings back the state the place holds with it, listed or not, so that nothing
  of it is lost and nothing of it is sent (finding 2). A country or a
  state held that no list holds is shown as it was typed, marked not in the list, with
  a word beneath it to choose one, until another is chosen; left as it is, it is not
  sent.
- **What is shown.** The street address of a site and of a location among its facts,
  the shipping address in force and the one the form says is inherited are written
  with the names of their state and their country, `country_name` and `state_name`, a
  blank country beside another field being the United States, and with the value as it
  is held where no name comes.

What 0.9.18 adds of what is typed or pasted, the input formats (P-293, P-322 (7)):

- **The formats a page follows.** The page reads `phone_formats`, `email_lower_case`
  and `title_case_names` with `time_zone` when a person signs in, and again whenever the
  settings are read on Admin → Settings, so that a change there is followed at once.
- **Where they apply.** A contact's Phone and Second phone take the first pattern of
  `phone_formats` that fits their digits, its Email lower case where `email_lower_case`
  is true, and its Name Title Case where `title_case_names` is true: on New contact and
  a contact's Details, the Profile's Details, the new person of New user, of a user's
  page and of New operator and Hand over, and the name, email and numbers changed on
  the page of a user or an operator. The number and the address of whom to ask,
  `help_phone` and `help_email`, take the number and email formats as they are typed on
  Admin → Settings. Title Case is for a person's name alone: never for a search box, a
  label, a host name, a username, or the name of a vendor, a group, a model or a place.
- **When.** A box is tidied when the person leaves it having typed in it, or presses
  Enter in it, which sends the form without leaving the box, and as something is pasted
  into it; never at each key. Once a format has changed what was typed, it leaves the
  box alone, so that a person's own correction stands, until something is pasted into it
  again, it is emptied, or the form has saved: 0.9.33: what is typed after a save is
  tidied as the first was (P-397). A value of a record that the person does not type in is left as it is held:
  only an export loaded back tidies what is held (P-322 (6)).
- **A paste is taken whole.** What is pasted into a line of text is taken as it is,
  its line breaks within it as spaces, even past the most the field takes: the box then
  says `At most 200 characters: this has 215.`, and the form sends nothing until it is
  shortened. Typing stops at the most, as before.
- **Admin → Settings.** `phone_formats` is changed as a list, in the order the patterns
  are tried: each pattern with a number of its own count of digits written in it, kept
  whole on a narrow window (`###-###-####` writes `555-010-0123`, a pattern of another
  count digits counted up from 1, `##.##.##.##` writes `12.34.56.78`), moved up or
  removed, the focus going to the next pattern's Remove, or the box of a pattern of one's
  own where none is left, and to a pattern's Remove where Move up brought it to the top; `Add ###-###-####` and `Add +1 (###) ###-####`
  add the two patterns of P-293 with one press each, disabled while the list has them,
  the focus going on to the next of them or the box; and Add a pattern of your own, its
  Add beside the box, takes one typed, said wrong before it is sent where it is
  not 4 to 40 characters of `#`, four at least, the digits of a country's code before
  the first `#` and spaces and `+ - ( ) . /` between them, or is in the list already. An
  empty list says `No pattern: every number is kept as typed.`, and the default of
  `phone_formats` is said as `no pattern: no number is formatted`. `email_lower_case` and
  `title_case_names` are Yes or No, as every setting that is true or false.
- **The Import page's preview.** A change whose value a format wrote again, a change
  with `as_in_file`, is shown with the file's value beside the one that will be saved:
  `phone: (blank) → +1 (555) 010-0124 (in the file: 1 555 010 0124)`.

What 0.9.18 adds of a circuit's two sides and the carrier network a Z side reaches (P-320):

- **A circuit's page.** Dates of both sides has a part for each side: where it ends, and
  beneath it its three dates, Installed on, Activated on and Disconnected on, a blank one
  `—` as every blank fact. The A side's are its own; the Z side's are its own or, where
  one is blank, the A side's in force, in the lighter style of a value from elsewhere and
  said so, `2026-01-05 · the A side's, read where the Z side has none`, as
  `effective.z_*_on` answers it with the source `a_side`. A Z side ends at its location,
  or at the carrier network it reaches, `The carrier network Example MPLS`, a link to the
  network's page, or at neither, with its note in each case. The side `cost_side` names
  and the site its cost counts at are said apart: beneath the side named, that its dates
  say whether it is in service and the months its cost counts, and, where that side has
  no location, that its cost and its weight count at the site of the other side, which
  is marked `Its cost and weight count at this site`; where the side named has a
  location it is marked `Its cost counts here`. The dates are no longer among the facts
  of the circuit. The words of a circuit that is not in service follow the dates of the
  side `cost_side` names, the Z side's in force where it is `z`: `It is not in service
  until its Z side is activated on 2026-04-01.`, `Its Z side was disconnected on
  2026-03-31.`; so do those of a retired circuit, `with no day its Z side was
  disconnected. The Z side's dates decide`. A refusal to bring a circuit back, of a place
  or a carrier network that is retired, is shown as a refusal of the record as a whole.
- **Where it counts.** It says beside the site that the dates of the side named say
  whether it is in service. Count it at the Z side, and Count it at the A side, say what
  the switch does: where its cost and its weight would count, and, where the two sides'
  activation or disconnection differ, that the other side's dates then decide whether it
  is in service and the months its cost counts, and whether it is in service today
  either way or would stop or start being; where it would, the button asks first, in a
  dialog that says so. Of a draft, they say in short sentences that it is not in service
  at the other side either, and what its planned cost would be: `At the Z side it is not
  in service today either. Its planned cost would be 0.00 a month, not 100.00.`, or `Its
  planned cost stays 100.00 a month.` (P-377 (5)). The server answers both, in
  `at_other_side` (P-374 (5)).
- **The form of a circuit.** The A side's dates, `A side: installed on` and the others,
  are under the A side, and the Z side's under the Z side; beneath a blank Z date the
  form says what it is read as, from what the form holds now: `Blank: the A side's,
  2026-01-05, is read in its place.` Beneath an activation and a disconnection the form
  says whether that side's dates decide, by the side its cost counts at as the form holds
  it: only the side that decides says that the carrier bills it from its activation. The
  Z side has `Z side: carrier network` beside its location, which offers the circuit
  groups of the kind Network alone that are not retired, each by its name under its
  carrier, a draft marked `(draft)`, and the one the circuit names. Choosing a carrier
  network lets go of the location, and a location the carrier network; what was let go
  of comes back when that choice is undone, as when the list is gone through with the
  keyboard, so that nothing of a field the person did not in the end change is sent.
  `Z side: note` is needed where the Z side names neither a location nor a carrier
  network. A refusal of a date that the server finds out of order is shown at the field
  it names, a Z side's date among them where a change of the A side's would put it out
  of order.
- **The grid of circuits.** The column chooser has the six dates, A installed, A
  activated, A disconnected, Z installed, Z activated and Z disconnected, and Z carrier
  network, a link to the network; each is filtered, sorted and exported by the server. A
  Z date is the one in force, `effective.z_*_on`, a blank one showing the A side's
  lighter with `Inherited from the A side` on hover, and is filtered and sorted so; an
  export writes it as a file of circuits does, in force, with `z_*_on_source` beside it,
  `own` or `a_side`, so that a reader tells the Z side's own from the A side's. A Z side
  that names a carrier network shows it in the column Z side, a link to it, with `The
  carrier network <name>` and its note on hover.
- **Circuit groups.** The list has the columns Kind, Network or Collection, and Carrier,
  a carrier network's, a link to the vendor; a group's page says its Kind, and a carrier
  network's Carrier. New circuit group and Details ask the Kind, Collection unless chosen,
  its help saying that Network is a carrier network and not the address ranges under
  Networks, and the Carrier while the Kind is Network; a network made a collection lets
  go of its carrier. A circuit's page lists among its groups the carrier network its Z
  side names, with In it `By its Z side`, the others `Put in it`. A carrier network's page
  lists its circuits, those put into it and those whose Z side names it, each once, with
  a column In it, `By its Z side` or `Put in it`. Remove from the group takes out those
  put in that are not there by their Z side, counts only those that leave, names those
  that stay, and changes nothing of them: `1 circuit removed from Example MPLS. Ordered
  link stays in it by its Z side. To move a circuit out of a carrier network, change its Z
  side.`; where all those selected are there by their Z side, the button is not to
  be pressed, and says why. Retire of a carrier network says beforehand that it is not
  retired while a circuit that is not retired names it, and shows the server's refusal,
  with the circuits that reach it as links.
- **A vendor's page.** Carrier networks, under its circuits: the circuit groups of the
  kind Network whose carrier it is, as the list of circuit groups shows them, each a
  link.

What 0.9.20 changes of circuits, the catalog and the time zone of a site (P-330, P-337,
P-339, P-347, P-351):

- **The segments of a circuit.** The section Carriers is Segments: one row for each
  segment of the circuit's path, with its Carrier, a link, its Role, its Side, its Carrier
  circuit ID, its Priority and its Notes. The primary carrier and the ID it gives the
  circuit are among the circuit's facts, and no row of the table. With no segment the
  section says so, and that the primary carrier carries the circuit from end to end.
- **Adding and changing a segment.** Add a segment opens a form whose carrier is the
  primary one, marked `(primary)`, until another is chosen. Every vendor is offered, one
  that has a segment already too. Change opens its form beneath the row, as P-171 has it.
  A twin, with the same carrier, role and side as another and no ID to tell the two apart,
  is refused by the server. Its words stand under Carrier circuit ID, which takes the
  focus. A segment is named whole wherever its carrier alone would not tell it, in the
  name of a button, the heading of a form and a message: `Example Local Exchange, Last
  mile, Z side, LEC-778-0001`.
- **The interface of a device.** The devices of a circuit have the column Interface, and
  each device to connect a box for it, which may be left blank. Change opens a form
  beneath the row with the interface and the notes of the connection. The interface is
  shown as it was typed. An item and a device group list their circuits with the interface
  beside the side. Where the device is moved to the other side while that form is open, what
  was typed stays in it.
- **Finding a circuit by a segment.** The filter box of the list of circuits finds a
  circuit by the ID any of its carriers gives it, a segment's too. The column of them all is
  IDs of all its carriers, beside Carrier circuit ID, the primary carrier's. Import and the
  exports call the table `circuit_carriers` Segments of circuits.
- **Which way is down.** The speed of a circuit says that down is what each end receives
  and up what it sends (P-388), and the form says it beneath Rate down and Rate up.
- **The focus.** A form of a segment or of a device that closes gives the focus back to the
  button that opened it. A button that moves a device to the other side keeps it. Once a
  row is removed, or devices are connected, the heading of the section takes it. 0.9.23: a
  device chosen to connect leaves it in the box it was found by, for the next (P-360).
  Where one alone is chosen, as the item that takes the place of another, Choose another
  takes it.
- **A value that cannot be sent.** In every form that changes a record, Save and Undo
  changes can be pressed as soon as anything was typed, also where it is no value the field
  takes, as `abc` in a Priority. Save then sends nothing and says what is wrong under the
  field, which takes the focus.
- **How a model is recognized.** A vendor has its Enterprise number, and a catalog entry
  Also known as, the other spellings of its PID, and SNMP identifiers, each a list with one
  to a line. Each stands among the facts and in the form, and is a column of the column
  chooser, filtered and sorted by the server. A refusal stands at the field, with a link to
  the record that has the value.
- **Searching for a model.** Wherever a catalog entry is searched for, each word is looked
  for in the other spellings of the PID too. So New item finds the model by the name a
  device gives it, and the person is not led to add it a second time. Where it is added all
  the same, the refusal names the model, and Use it chooses it. A purchase line is found so
  too, in the list of lines and in Name the line it arrived on, since the name on the box
  that arrived may be such a spelling.
- **The time zone of a site.** The form of a site has Time zone, the name of a zone, and
  says what a blank one is read as. A site and a location show the one in force among their
  facts. The site's own is shown plainly. A location shows its site's, with a link to the
  site. The application's is marked so. Both of these are in the lighter style of a value
  from elsewhere. A region shows none. The pages show every time in the application's zone,
  as before.

What 0.9.20 changes of external systems (P-332, P-341, P-349):

- **The form of a system.** It asks the Integration, General, Linked or Registered, and
  says beneath it what each does. For one that is more than general it asks what it Shows
  on, a box for each kind of record; its Vendor; and the Link to a record, the address with
  its placeholders, of which it names those that the kinds selected have. Where Items or
  Device groups is selected it shows how each device links to its own page,
  `https://{fqdn}/`. As a linked system is made Registered it says how many items and
  device groups have an ID there, and that each passes to its registration when its box is
  selected. For a registered
  one it asks what it knows an item by, its name and address or its hardware, which any
  role but Admin sees as text. Items and Device groups are selected as Registered is chosen.
  The Short name may be left blank on a new one. A refusal stands at its field. What the
  integration no longer asks for is not shown, and is kept.
- **The list and the page of a system.** The list has Integration and Vendor, and Short
  name and Shows on in the column chooser. The page shows what the form holds, and of a
  system with no URL and no Link to a record that it gives no link. Registered with it, and
  the registrations, are on the page of a registered system alone.
- **External systems of an item and of a device group.** The section has a box for each
  system that the server says takes the record, `box` of `GET /{kind}/{hid}/systems`. The
  page works out no rule of its own. Selected, the registration is Pending, and its row says
  what it waits for, `Pending: waits for NetWatch to take it`. Cleared, it is Removed and
  its row stays. Clearing asks first where the system has the record, and says that the
  system is asked to let go of it and keeps its history. Where a system has no box, the
  section says why in the server's words, once for all the systems with that reason:
  `Config Vault and NetWatch do not take it: it is a member of the stack site2-stack1`,
  with the stack as a link. Where a registration stands with such a system, as that of a
  switch that has joined a stack, its box is there, selected, and can only be cleared. The
  section says `NetWatch no longer takes it`, why, and that the registration stays until a
  person clears the box; and its row reads Pending alone. A box that somebody else has
  selected since the page was read is refused, and the section is read again.
- **The rows beneath.** Each registration has its Link into the system, Its ID there, its
  status and when it was confirmed. Change opens its ID and its status beneath the row,
  with Remove as a mistake. Confirmed now makes a pending one Registered as well. There is
  no Register with a system, and no Remove or Register again in a row: the box is all three.
- **Links into other systems.** An item, a group, a place, a circuit, a circuit group and a
  vendor list each linked system that shows on them: its link, which opens in a new tab, or
  one for each ID a carrier gives a circuit, `Last mile, Z side`; and Its ID there, which a
  person adds, changes and removes beneath the row, where `takes_external_id` says that it
  is of use. Where there is no link the row says what it needs, in the server's words, `No
  link: it needs the carrier circuit ID`. A View-only person sees a system only where there
  is a link or an ID.
- **Where no system shows,** the page has no such section.
- **The keyboard.** A box pressed keeps the focus, also after the question. A form that
  closes gives it back to the button of its row. Where a registration was removed with its
  row, or an ID that the links take no more, the heading of the section takes it. What was
  typed under Change stays where the registration is changed beside it, as by Confirmed now. What another part of the page changes, as a
  replacement or a new segment of a circuit, is read again here by itself. After a refusal
  the field that was refused has the focus. Where none was, as of a version that has
  changed, Reload has it. A button that asked first has it again.
- **Bulk edit.** Beneath the tags are Register with and Leave, each with a box for every
  registered system, and neither where there is none. A row that a system does not take is
  rejected in the preview, with the system and why.
- **The list of device groups.** External systems, for the rows selected, opens a panel with
  a box for each registered system and two buttons, Register with and Leave. It acts on the
  rows that are selected as a button is pressed, 1,000 at most, and names them, the first ten
  and how many more. With none selected neither button is to be pressed. Leave asks first
  where a system has one of the groups, or had it, as the box on a page does, and names
  those. For each system the answer names the groups it is asked to take, or that left it,
  and those that stood so already. Each that was refused is a link, with why. There is no
  preview. A system that is retired or a draft is offered to be left, and is not asked to
  take a group.
- **Replace.** Its registration goes to the new one, or Its 2 registrations, is a box that
  is selected from the start, with the systems beneath it, where the item has one to hand on.
  Not selected, each stays. A line says which stay with the hardware. A refusal about them, of
  an item that the same system knows already or of a day to come, is said by the box and
  not by the field of the request. The answer says where they went. Where the two items
  have one name, the answer adds the serial number of each, or the model.
- **Make it a stack.** The form names the registrations that go to the stack among what
  goes, and those with systems that know the hardware among what stays.
- **Joining a stack.** Every form by which a switch joins one says, beneath its name, that
  its registrations with the systems that take the stack stay on it until a person clears
  them.
- **Files.** IDs in external systems is the last kind of file that Import and Export offer.

What 0.9.20 changes of what a tool reports, and of what it sees (P-333, P-334, P-336,
P-350):

- **Import: the mode Update only.** Mode offers it beside Create and update and Create
  only, and says beneath that it adds nothing. A row whose record is not here is `Not
  found here`: a count of its own among those of the preview and of the apply, a choice
  of Show over the rows, and in words, `2 to update, 0 unchanged, 1 not found here, 0
  rejected`. An import in another mode, and a bulk edit, say no such count. The first
  ten are listed before the apply and after it, by what the file called each, the number of
  its row and the note it has, as text, since there is no record to lead to; where there are
  more, the list says how to see every one. The words name what was sought, `2 rows find no
  device group here`, since a device may be here as an item. They are never counted as refused, nor in the
  colour of a fault. Apply counts the rows it works, those that found their record;
  where none did there is no button, and the page says that there is nothing to apply.
  What it made is left out, since the mode makes nothing.
- **Import: a file of device groups that a tool reports.** Read from, and This file is
  everything it reports, are offered for a file of device groups as for one of items, and
  what is said of the marks names what the file holds, `1 device group registered with
  Example NMS is not named by the file`, each a link to its page. Where no row finds a
  record, the page says that nothing is marked as not reported, and to check that the file
  is from the system chosen.
- **A group to be looked at.** A group's page marks a registration that its system reports
  no more, with the two ways on, as an item's page does. The list of groups has the
  column To be looked at, hidden until it is asked for, filtered and sorted by `review`.
  The first page says how many groups are to be looked at on a line of its own, beneath
  that of the items, a link to the list and a link for each reason; nothing is said where
  there is none.
- **Registration status.** The lists of items and of groups have this column, hidden until
  it is asked for: the status of each registration with its system, by the alphabet, a
  removed one among them, `Not reported: Example NMS; Pending: NetWatch`. Filtered together with Registered with, it is
  about one registration.
- **An item's page: Hardware seen.** A section of its own, after Condition and health, with
  the model and the serial number on record beside those that were seen, and when. What was
  seen stands as it was seen, the model a link where the catalog has it. A View-only
  person sees the section only where something was seen. Where `hardware_differs` is true
  it has the mark To be looked at, and the two ways on. One press takes the serial number
  into the record, or the model where the catalog has it, or both, and the button says
  which. The other is Replace this item, which opens the form under Replacement. Where the
  catalog does not have the model, the page names it as text and says what to do: add it
  under Also known as of the model on record, where it is another spelling, or add it to the
  catalog. Nothing is offered to take then, the serial number neither, which would stand on
  the record with the model of another device. Nothing is added to the catalog by what is
  seen. Where what was seen is the item that took its place, the page says so, with a link.
- **By hand.** Record the hardware seen opens a form of three boxes, the vendor, the PID
  and the serial number, recorded together. Hardware seen now states them again, and Clear
  the hardware seen clears them. What is pressed beside the open form leaves what is typed in
  it as it is.
- **Replace starts with what was seen.** Where other hardware was seen, A new item, created
  now, starts with the serial number seen, and with the model where the catalog has it. So
  does Replace on the row of a member, with what was seen at its number.
- **A stack's page: Members seen.** Within Members, where a tool has said what it saw: a
  row for each member number, with the member on record, what was seen and the difference:
  `Other hardware seen`, `Not seen` or `No member of this stack`. Where the serial number
  seen is another member's, the members changed numbers, and the difference is `Member 2
  on record`, or `Seen at 4` for a member seen at a free number. An item by itself that
  has the serial number seen is named, as a link, with the other stack that it is in: the
  page then says to press End on its row there first. A number where nothing differs says
  `The same`, and a member with no number stands last. The page says what is done about
  each kind of difference there is: two members that changed numbers are put right by
  clearing the position of one, then setting both. The members are put right on their own
  rows. What was seen is entered by a file or the API, and cleared here. 0.9.27: the member
  on record is named by what it is known by, then its model and serial number; one known by
  its serial number alone says it once, as `EXN0000X001 · SW-48` (P-383 (2)).
- **The reasons.** The words for `hardware_differs` and `members_differ` are `Other
  hardware seen` and `Other members seen` in the column To be looked at, and the first
  page has a link for each.
- **The columns.** The list of items has Other hardware seen, Vendor seen, PID seen, Serial
  number seen and Hardware seen at, after Observed at. The list of groups has Other members
  seen. All are hidden until they are asked for.
- **The preview of a file** writes `observed_members` in words, `1: Example Networks SW-48,
  EXN0000X001 (master)`.

### The page of an item

What a person comes for stands first, and each other part is one line that opens it in its
place (P-399). From the top:

1. **Where it is:** Items, the region, the site, the location within the site, and the item,
   each a link. At the right, a button for each link into an external system, `Open in` its
   name, or `Measurements in` its name for a system of the kind `monitoring`; then Edit and
   More.
2. **Its name,** with its health, its state and disposition, and when it was last seen.
3. **Which thing it is,** in one line: vendor and model, serial number, asset tag, in service
   since; the stack it is a member of; what it runs on; and what is to be looked at. A serial
   number that a virtual context has from its host is said to be its host's.
4. **Facts,** in three columns, which stand one above the other in a narrow window.

| How it is doing | Where, and whom to call | Reached, watched, covered |
|---|---|---|
| Lifecycle, with Change | Location, changed where it stands | Management: the primary addresses |
| Health, with its reasons where it is not Good | Region and site | Watched by |
| Condition, changed where it stands | Owner, changed where it stands | Covered until |
| Observed, and when | Site contact | Contract |
| FQDN | On call | Vendor's desk |

5. **Addresses,** beside Circuits and Groups.
6. **One line for each other part,** with its count or its value.

| Line | What it says while it is closed |
|---|---|
| Condition and health | the health, the condition, whether it is expected online |
| Coverage | until when, or not covered today, and from when where cover is to come; Renewal pending; Still counted by its contract |
| Files and links | how many, with those of its model and its places |
| Minor items | how many |
| Where it is | major item, or minor item with its position and the item it is in |
| What runs on it | how many; the line is there only where something runs on it |
| Hardware seen | matches the record, differs from the record, seen, or nobody has looked |
| External systems | how many it is registered with, itself and through its group, and how many are linked |
| Purchase | the line it arrived on, or not recorded |
| Values in force | how many, and how many of them are the model's |
| Lifecycle | the state, and since when |
| Replacement | the latest one, and how many more |
| Retire, or Retired | Retired is open from the start: it brings the item back |
| Delete | for an Admin |
| All facts | how many: the whole list, the blank ones with it, each with its source |
| History | how many events |

The line of a part that could not be read says `not read` in orange, and the line of Coverage
`contracts not read`; the error is in the part. Where the external systems could not be read,
`Links not read` stands in place of their buttons. A part that a person opened or closed stays
so while the item is read again, also where the part goes for a moment and comes back.

*Site contact* is the first contact in force at the item's location in the role `technical`.
*On call* is the first in the role `operational`, or else in `escalation`, and then names that
role. Both are read from `GET /locations/{hid}/effective`, which gives a location that names
nobody the contacts of the building it is in, of its site or of its region. The page names the
place that the contact comes from: `from the site Site-2`. A retired contact is passed over.
*Vendor's desk* is of the first contract that covers the item today, from
`GET /contracts/{hid}`: its support contact in force, or else its free text. A telephone
number is a link that dials it. Where there is nobody the page says None on record, and where
the answer could not be read it says not read.

*Watched by* names each monitoring system that the item is registered with, itself or through
its stack or cluster. Beside the name stands the state that people set for it in the system,
where that is not Active, and when the system last confirmed the registration, or that it was
asked and has not taken the item, or that it reports the item no more. It gives no time that
the item was seen: Observed has that, and the record does not hold which system saw the item,
or whether a person did. With no such system it says `Registered with no monitoring system`,
and names the other systems that the item is registered with, and each monitoring system that
the item only has a link into.

*Covered until* gives a day only where a contract covers the item today. `covered_until` of the
item counts cover that is still to come, so for an item that is not covered today the page reads
`GET /contract-coverage` and says `Not covered today; covered from` the first day to come, or
`No contract covers it today`.

*Management* and *FQDN* of a member of a stack that has none of its own are those of the stack,
from `GET /device-groups/{hid}`, each marked `the stack's`; the line under the name says which.

**Edit** opens the form of details under the facts, with the keyboard in its first field. The
form stays open through a save, until Close, which stands beside Save and Undo changes at the
foot of the window and gives the keyboard back to Edit. Escape in the form does as Close does,
once a search box in it is empty. Where something is typed or chosen and not saved, Close asks
`Close the form without saving?`, and drops it only on that answer. A form opened again begins
with what the record has, and with no refusal. The four small forms have Close too.

**More** is a menu: Move to another state, Replace, Retire and Delete, each only for a role
that may do it, and Bring back for a retired item. Each opens its part and puts the keyboard at
its form or its button. Record the condition and Record what is seen open from buttons in
Condition and health; Move to another state, and Change the disposition, Expected online or
Watch, from buttons in Lifecycle. Change beside a fact opens the form that holds its field.

An address that ends in `#` and the id of a part opens that part, and one with the id of a
form opens the form for a person who may use it: `#coverage`, `#history`, `#identity` for All
facts, `#details`, `#move`. The window moves to the part, and again as what is in it is read,
for ten seconds or until the person scrolls, presses or types. A print has every part open, and
they are closed again after it.

### The page of a circuit

It has the form of the page of an item, and says first whom to call (P-402). From the top:

1. **Its name,** with Draft or Retired, In service or Not in service, its speed and its type. At
   the right Edit and More.
2. **One band of three boxes,** which stand one above the other in a narrow window.

| A side, and Z side | Carrier, with its name, a link to the vendor |
|---|---|
| Site, a link | Its circuit ID: `carrier_circuit_id` |
| Room: the location within its site, a link, with Draft or Retired | Our circuit ID: `enterprise_circuit_id` |
| or Network: the carrier network it reaches, a link | Support desk: name, telephone, mail |
| Note, or Ends at where the side has neither | |
| Devices: the first two with their interfaces, and how many more | |
| Contact: name, telephone, role, and the place it comes from | |

3. **Figures** in one line: the speed down and up, in service and since when, production, the
   monthly cost, the owner, and the contract.
4. **Contacts,** one table: For (Carrier, A side, Z side), Role, Contact, Organization, Telephone,
   Email, Priority, Source, and, where the circuit names one of its own, Change. Where the circuit
   names two or more in one role of a side, or of the carrier's, the first column is Order, which
   arranges them (P-400). An inherited one is arranged where it is named. Under the table, Where
   these come from says how each role is found, and who is not named.
5. **One line for each other part,** with its count or its value.

| Line | What it says while it is closed |
|---|---|
| Devices | how many, at which side |
| Segments | how many and whose, or that the primary carrier has it from end to end |
| Cost | the monthly cost, and how many lines |
| Groups | how many |
| Files and links | how many |
| External systems | how many; the line is there only where a system shows |
| Dates of both sides | when it was disconnected, activated or installed; for a day still to come, `to be disconnected` |
| Where it counts | the side and the site |
| Retire, or Retired | Retired is open from the start: it brings the circuit back |
| All facts | how many: the whole list, the blank ones with it |
| History | how many events |

*The support desk* is the first support contact in force that has a telephone number, or else the
first. *The contact of a side* is of the nearest place that has one with a number: the circuit
itself, then the location of the side, and so on up to its regions. Of that place it is the one in
the role `technical`, `operational` or `escalation`, or else in the first other role. With no
number at all, it is of the nearest place that has a contact. A retired contact is passed over;
where every one on record is retired, the box says `The one on record is retired` and names the
first, with no number. All of them are in `effective` of `GET /circuits/{hid}`. Beside the role stands the place that the
contact comes from, `from the site Site-2`, as on the page of an item, or `named here` for one that
the circuit names itself. The name of a place further up is read from
`GET /locations/{hid}/effective`. Where there is nobody the page says None on record.

*The contract* is the text of `billing_contract`. Where the primary carrier has a contract of just
that number, read from `GET /contracts`, it is a link, with the day that contract ends.

*History* is `GET /audit-events` with `record_type=circuit` and the HID of the circuit. The events
of its segments, cost lines, devices and contacts are of those records.

**Edit** opens the form of details under the figures. **More** has Add a cost line, Connect
devices, Name a contact and Retire, each for a role that may do it, and Bring back for a retired
circuit. The first three open their form, as the button in their part does. A form stays open
through a save, until Close. Close and Escape do as on the page of an item: they ask first where
something is typed or chosen and not saved. So do the forms that a table opens, of a segment, a
cost line, the end of one and the connection of a device, which close by themselves once saved.

An address that ends in `#` and an id opens that part or form: `#devices`, `#costs`, `#circuit`
for All facts, `#details`, `#cost-form`, `#connect-devices`, `#name-circuit-contact`. The window
moves to a part, and the line of a part that could not be read says so, as on the page of an item.

At 1351 by 640 pixels, with the renewal alert, the carrier's circuit ID and the telephone number
of the desk start at 320 pixels at the most.

### A telephone number as a link

A telephone number is a link that dials it on the pages of a place, an item, a circuit, a
contract, an agreement and a vendor, and under Whom to ask, also within the free text of an
account manager or a support contact. The link holds the `+` or the `00` before the country and
the digits. It dials only what is surely one number (P-402):

- The number ends at the first letter or `#`, where an extension begins; at a comma or a
  semicolon; at a bracket that is no part of it; and at a full stop or a dash with a space after
  it. `+1 555 0161 (24x7)` dials `+15550161`.
- A `(0)` after the country is not dialled.
- Text that may be two numbers, or that has more figures than a number has, stays text:
  `+1 555 0100 / 0101`, `+1 555 0100 24 hours`, `+1 555 0100 100 seats`.
- An area code of North America begins with 2 to 9: `PO 123-456-7890` stays text.

### The menu under More

The menu bar, the page of an item and the page of a circuit have one menu behind their button
More (P-402). A page in it is a link, and an act is a button. The button opens and closes it. By
the keyboard an arrow opens it, on the page on show or on the first entry; Up, Down, Home and End
move in it, and Left and Right go to the group beside. Escape closes it, wherever the keyboard
is, and puts it back on the button. Tab moves on, and closes it when it leaves it, as a press
outside does. It ends where its button ends, and always stands in the window. On the page of a record a
screen reader hears whose the button is: "More for Site-1 MPLS".

### The grid

One grid component is used on every list page.

- Sort by one or more columns, filter per column, resize, reorder, show and hide
  columns. Sorting, filtering and paging are done by the server.
- Like columns stand in one sequence on every list that has them, in the column chooser
  and among the columns shown from the start (P-253): the places from the smallest
  outward, Location, Site, Region, Planned location; then the people, Operator and Owner;
  and Tags before Record status. What a list is about keeps its place at the front: the
  catalog and the purchase lines begin with the vendor, a circuit has its carrier before
  its owner, and a vendor's items and the end of life keep their own first columns. A
  layout a person has saved is theirs and keeps its order: Reset layout and filters
  brings the list's own order back.
- Every column of every grid is sorted by its header, by the server and over the
  whole list: [Sorting](#sorting) names the field of each column that is worked out.
  A table that the server pages and that is no grid, the users, the audit trail, the
  past imports and the rows of a preview, the duplicates, the members of a group, the
  minor items and the history of an item, is sorted by the server too, by the `sort`
  of its route. Every other table a page shows, the scoreboard, the people of an
  owner, the contacts of a place, is sorted by its headers in the browser, since it
  holds all of its rows: text without regard to case, numbers as numbers, dates as
  dates, and blanks last.
- 0.9.33: a table shown a page at a time shows its last page where the page asked for is past
  the end (P-397). The list may have become shorter: a row was removed, or a link to a later
  page was kept. It said that there was no row.
- Select whole rows: one, a range with Shift, several one by one, or "all that match the
  filter", which is shown as a count and sent to the server as the filter, not as a list
  of rows. Pressing a row selects it or clears it, and clears nothing else, so that a
  stray press costs one row and not forty. Shift with a press, on a row or on its box,
  or with Space, selects the rows from the one last pressed without Shift to this one, and
  clears nothing, whether the row last pressed was selected or cleared by that press;
  the web takes the gesture itself, since the grid's own would clear the rest. Rows of
  the range that the grid has not read yet, as when the list was scrolled to its end at
  once, cannot be selected unread: the rows read and the row pressed are selected, and the
  status beside the count says how many rows between were not read and so not selected,
  until the next press.
  A press on a link in a row follows the link and changes no selection; Ctrl or the middle
  button on a link opens it in a new tab, as a browser does.
- Rows are selected by their boxes (P-233). Every list whose rows are selected has a column of boxes at
  its left, one to a row, as narrow as a box, 24 px, so that the columns the owner asked
  to see at 1280 px stay in view: selecting one adds its row to those selected, and clearing it
  takes the row out, whatever else is selected. The box in the heading selects the rows the
  grid has read from the server so far, a hundred at a time as the list is scrolled,
  and clears every row selected when every one of those is selected; its name says which,
  with their number, `Select the 100 rows read so far`, or `Clear the 150 rows selected`,
  which after a sort may be more than the rows read again. It shows itself selected only when every row
  of the list is read and selected, and the half mark while some are selected, as when the
  first 100 of 260 are; it waits, not to be pressed, until the first rows have come. All that match the filter stays the
  button Select all that match, since it is a count and not a list of rows. Pressing a
  row selects its box or clears it, as the box itself does. Each button that acts on the rows
  chosen says how many, as `Copy (3)`, or `Bulk edit (all 1,204)` for all that match:
  Copy, Export CSV, Export JSON, Bulk edit, and each action a page adds, as Cover with
  a contract. A button that takes particular rows only, offered while all that match
  are chosen, is not pressed then and says no count. Export with nothing chosen takes
  every row that matches, as before, and says no count.
- **Copy** puts the selected rows on the clipboard as tab-separated text with a header
  row. **Export** sends the current filter, sort and columns to `POST /exports`. With
  particular rows selected, copy, export and bulk edit all act on exactly those rows,
  named by their HIDs, also when one of them no longer matches the filter. Beside them,
  on a list whose records name a place, items, groups, regions, sites, locations, the
  contacts of places, capacity lines and circuits, a box **Places by code**, off when
  the list is opened, sends `place_codes` with Copy and with Export while it is selected,
  so that each place is written the short way, `S2 > R102` (P-235). It is not
  remembered.
- **Edit** opens the record's form. **Bulk edit** opens a form for the selected rows,
  shows a before-and-after preview, and applies on confirmation, in the background as
  an import is: it shows how far the apply has got, and the rows left out as stale.
  0.9.19: a bulk edit of more than a hundred items is previewed in the background as
  well, and the panel follows it as the Import page follows a file, Previewing 3,200 of
  8,000 items, offering no apply until the preview is shown, as one answered at once is;
  the panel may be closed meanwhile, and the preview found on its page among the
  imports, which the panel names with a link: the panel is not there again once the
  list is left. One that failed says that the change could not be previewed, and why,
  and offers to preview it again (P-325). While it is previewed, a line under Change the
  edit says that the preview is still worked out to its end and kept among the imports,
  not applied, and that the changed edit is previewed after it. When the preview takes
  the place of the form, the keyboard is put on the sentence that opens it, and when
  Change the edit brings the form back, on the form's first field. 0.9.23: so it is after
  Apply; and as the panel closes, it goes back to the button Bulk edit, or, where no row is
  selected any more, to the first button beside it (P-360).
- An inherited value is shown in a lighter style with its source on hover. Editing it
  creates an override; clearing an override returns it to inheriting.
- Archived and retired records are hidden until "Show archived" is on, then greyed.
- Column layout and the last filter are remembered per user in `localStorage`.
- Where a list was left, how far it was scrolled and the row opened from it, is kept
  for the tab in `sessionStorage`, by the grid. Coming back to the list by Back or by a
  link, under the same filter, sort and switches, shows the same rows with that row
  marked; a new filter or sort begins at the top, and a link that brings a filter of
  its own shows it from the top. A browser that refuses the storage shows the list from
  its top (P-203). Only Back and Forward put the window back where it was too: a list
  opened from the menu bar or by a link shows its page from the top, with the menu bar
  in view, its rows scrolled to where they were inside the grid (P-301). 0.9.27: the rows
  are scrolled there once they are laid out, however late, or to the last row where the
  list is shorter now. Where the person scrolls or presses in the grid first, it stays
  where they are. A row opened just after a scroll no longer makes the list begin at its
  top.

- Every value of a list that names another record is a link to that record's page
  (P-232): in the item list the stack, the groups, the location, the planned location,
  the site, the region, the owner, the operator, the vendor, the PID and the model, the
  item a minor item is in, the contracts, the systems it is registered with and the
  purchase request of its line; in the list of groups the masters, the owner, the
  operator, the group it is in, the places and the systems; in the list of circuits the
  carrier, the places of the two sides, the owner, the site its cost is of and its
  groups; and likewise in the other lists. Such a link is in the colour of the text
  around it, a lighter inherited value lighter, with no underline but while the pointer is
  on it and while its cell has the keyboard's focus. The name that opens the row's own
  record stays the link it is. A cell that names several records, as the groups of an
  item, has a link for each, parted by commas. A press on a link opens its page and does
  not select the row; a press with Ctrl, Shift or the middle button is the browser's, as a
  new tab, and selects nothing either. Enter on such a cell opens the page of the first
  record it names, as Enter on any other cell opens the row's own. A value that names a
  record with no page, a tag or a network, stays text. What is copied and exported is
  unchanged: the same text as the cell's. The tables of pages follow the same rule: the
  name in the heading of a row, which opens the row's own record, is the link it is, and a
  value in another cell that names a record is a link in the style of its text, as the
  vendor of a contract, the agreement of a term or a contract, the system of a
  registration, the model of a minor item and of a member of a group, the vendor of a
  contract that covers an item, the carrier or the place a contact is inherited from, the
  contact of a place and the user groups of a user, for an Admin. In the grid of the items
  a contract covers, the PID is a link to the model.

Cell-range selection and editing in the grid are LATER.

### The frame of every page

The menu bar is at the top of every page, on one line (P-398). It holds, from the left, the
product name, eight pages, More, the box Find an item, the mark of health, the name and the
role of who is signed in, Sign out, and the theme button. The pages are Home, Items, Circuits,
Geography, Contacts, Contracts, Capacity and Reports.

More opens a menu of the other pages, in four groups:

| Group | Pages |
|---|---|
| Records | Groups, Addresses, Catalog, Vendors, Operators, Owners |
| Buying | Purchases |
| Tools | External systems, Import, Audit |
| System | Admin, About |

A person sees the pages that their role may read. On a page of the menu, the button has the
name of that page and is marked as the page on show; a screen reader hears "More: Vendors".
Networks counts as Addresses, and Circuit groups as Circuits. By the keyboard, an arrow
opens the menu on the page on show, or on the first page. Up, Down, Home and End move in it,
and Left and Right go to the group beside. Enter opens a page, and its content takes the
keyboard. Escape closes the menu, wherever the keyboard is, and puts it back on the button.
Tab moves on, and closes the menu when it leaves it, as a press outside does. The menu stands
at its button and in the window, also where the line wraps. A screen reader hears each list by
the name of its group.

At 1351 by 640 pixels, which is a laptop of 1366 by 768, the title of each of these pages
begins at 130 pixels at the most, with the renewal alert on show. At 1351 and at 1265 pixels
nothing scrolls sideways. Both hold in every theme. On the page of one record under a second
row of links, as one contract or one circuit, the link back stands before the title, on its
line. The notice of a new version is a line as the alert is: with both on show, a page with
no second row of links keeps to the 130 pixels. A count of many figures on every list of the
alert makes it two lines, and the title then begins lower.

The product name, the box Find an item and the username share the room that the pages leave:

- **The product name** is cut with an ellipsis where it has too little room. It is shown
  whole, over what is beside it, where a person points at it, where it has the keyboard, and
  once a finger has pressed it. In a window narrower than 1248 pixels it is never cut.
- **The box** is 20rem wide while it has the keyboard, over what is beside it.
- **The username** stands on one line, and is cut with an ellipsis after about 20 characters,
  or fewer where there is less room. Pointing at it shows it whole, and so does Profile.

Where the window has no room for the line, as at a zoom of 200%, it wraps. Nothing in it is
left out but the end of a username that is longer than the window is wide.

The product name is `product_name`: `hirdir` unless an Admin gives another (P-168). The title of the
browser's tab is the page and that name, `Items · Example Inventory`, and what the pages
say of the product, as "ask an administrator of Example Inventory", say it by that name
too. A downloaded file
is named with it: an export as the server names it, and a file the page makes itself,
such as the scoreboard's `Example-Inventory-scoreboard-sites.csv`. An import guesses the kind of
record of a file so named as it does of one named `hirdir-`.

Beside Sign out is the theme button, a palette, named for what is chosen: "Theme: Match
system" (P-395). It opens a menu of Match system, Light, Dark, America, Energy, Federal,
Military and Texas, with a mark at the one chosen. A choice applies at once, on every open
tab of the browser, and closes the menu. The browser keeps it, under `hirdir.theme` in
`localStorage`: no cookie is set, nothing is sent to the server, and it stays at sign-out
for whoever signs in next. Where the browser refuses the storage, no choice could be kept,
so the button is not shown and the page is as in Match system. Match system, the choice of a person who has made none, is Light
or Dark as the device is set, and follows the device when it changes. The sign-in page has
the same button beside Sign in. By the keyboard, an arrow opens the menu on what is chosen,
the arrows, Home and End move in it, Enter chooses, and Escape closes it; the keyboard then
goes back to the button. A page prints in the Light theme, whatever is chosen.

Under the menu bar, the pages of contracts, purchases, circuits, addresses, reports and Admin
have a second row of links. The link of the open page is marked there, on the page of one
contract, one purchase request or one circuit too (P-396).

A page opened from the menu bar, or from a link on another page, begins at its top with
the menu bar in view, and focus moves to its content without scrolling it, so that a
keyboard or a screen reader starts there (P-167). Whatever the page holds, a list
that keeps its place among it, it opens so: from 0.9.15, a browser scenario presses
every entry of the menu bar in turn, again after each list was left from far down its
page, and holds each at its top (P-301). Back and Forward leave the window where the
browser puts it, and a change that keeps the page's address, such as a filter, does
not move it.

What a page answers to a change, that it was done or why it was refused, stays in view
(P-182): it is shown at its place near the top of the page, and while the window is
scrolled past that place it stays at the top of the window, over the page. It is part
of the page and does not go away by itself; a message that something was done is taken
away when the next change on that page is sent, stays away if that change is refused,
and once it is done the page says what it says of it, the same words again after a
second save of the same record. Room is kept for it at the top of the window, so
that a field the keyboard moves to, or a row a form opens under, does not come to rest
beneath it. A change refused because another record has the value says, under the
server's sentence, which record that is, "The item that has it:", with the record as a
link to its page by what it is known by (P-207); a record whose kind has no page, a tag,
a choice, a network or a reference file, is named without a link, and so is a user or a user group to anyone but an
Admin.

A request that a busy server did not take, a `503` whose problem holds `busy`, is said
as that wherever the page says why a request failed (P-262, P-265): "Server busy. Try
again in 5 seconds.", the seconds being those of
`Retry-After`, and "Try again shortly." where the answer names none. 0.9.26: a wait of more
than 90 seconds is said in minutes, "Try again in 2 minutes.", where a proxy's long
`Retry-After` gave "3,600 seconds" (P-381 (3)). The words are
those of every such answer, to a list, a report, a search or a preview, since they are
the words of the failure itself and no page has its own. They are other words than those
of a change that waited for another to be stored, which has no `busy` and is said in the
server's sentence, "Another change is being stored and this one was not made; try again
in a moment." Nothing is asked again by itself: the person asks again, with a button Try
again. A list has it beneath the words, as for any failure of its rows; every other read
of a page that a busy server refused has it within the words. Either one asks again for
every read on the page that was so refused, the rows of a list among them, since one busy
moment refuses several and one press should clear them all. A refused preview or export
is sent again by its own button, as any refused change is. The one thing a page reads
again by the clock, a job that is being applied and the list of past imports while one of them is, is read again after a
busy answer no sooner than the answer says. A busy answer is a failed read like any
other to the page, so what was on show stays, and it is never a page that could not be
drawn.

0.9.24: the same holds for any answer that names a wait in `Retry-After`, as a proxy's
`429` can: a job and the list of past imports are not read again before that wait ends
(P-366). 0.9.25: a proxy's `429` on a job is said as "The import could not be read. This
page tries again in 6 seconds.", with the seconds of `Retry-After`, or "shortly" where it
names none, and no Try again, since the page tries again by itself (P-377). It said "Too
many attempts. Try again in 6 seconds." before. 0.9.26: the Import page says a busy answer
and a proxy's `429` as About does, by one rule (P-381 (3)): "The import could not be read.
Server busy. This page tries again in 5 seconds." The wait is the one the page
keeps: as long as `Retry-After` says, and never less than a second for a job, or two
seconds for the past imports. A `429` that names no wait says the page's own wait, where it
said "shortly". A busy answer said "The server is busy and did not answer this. Try again in 5
seconds." before, which asked the reader to do what the page does by itself. Its Try again
stays, to read it at once. The past imports say Loading… only while
their first reading is out, and not for as long as the server is away beside a job that
says so. 0.9.25: what a page reads again by the clock, a job that is followed, the list of
past imports while it holds one under way, and About's measures, is read by one rule
(P-374). Each is read again a while after its last answer, a second for a job, two for the
list and five for About, and no sooner than a failure's `Retry-After` says. Nothing is
read while the tab is hidden, and each is read at once when the tab comes back. A job and
the list went on being read in a hidden tab before. A request waits 30 seconds at most for
the server to begin its answer. A server that has not begun it by then is said to be out
of reach, in the words of a server that is away: "The server could not be reached. Check
the connection and try again." A request that sends a file has no such limit while the
file is sent, as the time to send it is not the server's. 0.9.25: a reference file, which
the page sends saying how far it has got, then waits 30 seconds at most for its answer,
counted from when its last byte has gone (P-374). A file sent for a preview has no limit
at all, since the page cannot tell when its last byte has gone. An answer that has begun
is not cut short. nginx gives up on a request after a minute, so the page says it first.

A field that finds a record by what is typed searches again when Enter is pressed, when
the same text is typed again, and when the person comes back to the tab with a search
on show; a list of choices that a page read whole when it opened is read again when the
person comes back to the tab, though not twice within five seconds (P-183). So a record made a moment before in another tab
is found without loading the page again.

Where a location is searched for and none matches, the field also looks for sites by
the same words and names up to three of those found, saying of each that it has no
location that matches, with a link to its page, where a location is made, and says how
many more match (P-184). An item is put at a location, never at a site, and the page of
a site with no location says so. Where a planned location is searched for, no site is
named: only a place not yet in use is offered there, so a site in use with every
location it has would be named wrongly.

On the page of an item, the catalog entry, the platform, the host and the lifecycle state
among its facts each have Change beside them, for a person who may change the item: a
button that reads as a link, it opens the form that has that field, moves to it
and puts the keyboard there, and leaves the page's address as it is (P-185, P-399). The owner,
the operator, the location, the condition, the comments and Watch are changed where they
stand (P-401, P-408). Where the parts
of the page above the field come after, on a busy server, the window follows the field,
so that it stays where Change put it.

A table wider than the page scrolls sideways within its own box and the page does not;
a form opened under a row of a table is brought wholly into the window when it fits there
with the row it changes, and otherwise moves no further than keeps that row in view; and
the audit trail links each change to the page of its record, where it has one (P-186).
Each event of the trail is one line where its words are short (P-402). What changed gives, for
as many fields as a line has room for, what each was and what it is, `asset tag: AT-1 → (none)`,
those that name the record first, and how many more there are. A list says what was put into it
and what was taken out, `tags: + lab, − core`; a record that was made gives its values alone,
`name Old line, z note demarc`; a long text or a record is said to be set, cleared or changed. A
field that was blank and stays blank is not counted. The line opens to every field.
A record that an event on show deleted is named as text, by each of its events, and said
to be deleted; one deleted in an event not on show is a link, to a page that says it was
deleted, when, by whom and why. The user who made the change is a link to the user's
page for an Admin, and text for everyone else (P-240); so is Who in the History of an
item or a circuit, where the event was made by a user.

The menu bar has a box, Find an item, on every page: what is typed there opens the list
of items with those words, minor items among them (P-187). Text the list cannot read is
not sent there: what is wrong with it is said under the box, which keeps it. The same
words asked again make the list anew, its own filter box with them. In the filter box above any
list, text that holds no condition of the short form is taken as words: a record matches
when each word is held by one of the fields its list is known by, as an item's name,
host name, serial number, asset tag and address. The words are sent as a tree of the
filter grammar; a condition of the short form is sent as it always was. Text that is
neither, as words with a condition after them, is answered with how that list's own short
form reads. A condition that is not complete, as `site:like` or `site:`, is no word: the
box says that it is not complete, and nothing is counted for it. So it does for one after
a whole condition, as `site:eq:Dallas model:like`, and for a condition with no value, as
`site:eq:` (P-397). A word with a colon is
looked for in double quotes, as `"rack:b"` (P-396). A word of hex digits and the colons, dots or hyphens that part them, as a MAC
address or an IPv6 address, is a word whatever its first group is, and the double quotes
round a word are dropped. An item is found by its MAC address too, `mac_address`, for a
word that can be one or a part of one: pairs of hex digits parted by colons or hyphens,
groups of four parted by dots, or the twelve digits alone; the server refuses any other
text there. A list opened with text in its box that it cannot read, from a link or as it
was remembered, says why under the box at once, and while that text is in force asks for
no row: the count, Select all that match, Copy, Export, Bulk edit and Cover with a
contract have nothing to act on. Up to eight words are taken at once. What a list is known by: an item by its
`name`, `hostname`, `serial_number`, `asset_tag` and `address`; a contact by `name` and
`email`; a catalog entry by `pid`, `pid_aliases` and `model_name`; a vendor, a capacity line, an external
system and a circuit group by `name`; an operator by `label`; an owner by `label` and
`organization`; an agreement by `name` and `number`; a contract, on Contracts and on
Renewals, by `number` and `agreement.name`; a device group by `name` and `hostname`; a
circuit by `name`, `enterprise_circuit_id` and `carriers.carrier_circuit_id`, the ID any of
its carriers gives it, for the circuit or for a segment; an address by
`address`, `item.name` and `group.name`; a purchase request by `reference`, a purchase
line by `request.reference`, `catalog.pid`, `catalog.pid_aliases`, `catalog.model_name` and
`site`; and a replacement
by `old.name`, `old.serial_number`, `new.name` and `new.serial_number`. The words stay
as typed in the box and in what the grid remembers, and each thing the grid does with
its rows, the count, Select all that match, Copy, Export, Bulk edit and Cover with a
contract, sends the same tree. The filter of a view of the items, on the summary, the
management report, the scoreboard, Geography, coverage and end of life, takes words as
the item list does: they stay as typed in the page's address and are sent as their tree,
and a link from such a view to the item list carries them. The filter boxes of the
renewals report and of circuit costs take the short form only, as before.

The server may refuse such a filter, as one that names a field that no item has. The filter
box then says why, once, and the keyboard goes to it. The figures and the lists of the
view before stay, and their links lead by that view. So it is with the days of a report and
with the year of circuit costs (P-396). The filter box above a list does the same (P-397). It
keeps the text to be mended, and says why the server refused it. The list goes back to the
filter before it, which is what Copy, Export, Bulk edit and the next visit then take. A list
opened by a link with such a filter asks for no row until its box holds another. What the
server says of the filter of a column is said above the rows, with Try again. Where a column's
filter is changed before the last one is answered, the count and the refusal are those of the
filters in force, whichever answer comes last (P-397).

0.9.23: the keyboard's focus is not lost to the page where Save, Apply or Resume takes
its own button away (P-360). After Save in the form of a record it stays in the field
that Enter was pressed in, or at the foot of the form where Save is. What has it stays
where it stands in the window while the lists above are read again, and whoever scrolls
meanwhile is not brought back. After Apply or Resume on the Import page it is on the
heading of the job, and the window stays where it was. Where the apply or the file is
refused it is on the button that was pressed, or in the field that was refused. Whoever
has put it elsewhere meanwhile keeps it there, and a pointer gets no ring where none
was. 0.9.25: Record what is seen and Seen now, of an item or of a stack or a cluster, are
disabled while their change is under way. Pressed by the keyboard, each leaves it at the
foot of their buttons, as Save does. 0.9.27: so do Record under Record the hardware seen,
and Make the stack under Make it a stack. Make <item> its host and Make it its host, among
the first facts of an item, leave it on Runs on, which then names the host (P-384). So do
Record master seen, Seen now and Clear master seen on a stack's page (P-386). Their form
stays while the members are read again, where it went for a moment and the keyboard with it.

0.9.27: Reload goes with the stale refusal it stands in, in every form (P-384). Pressed by
the keyboard, it leaves the keyboard in the form: on the first field or button after where
the refusal stood, or else on the first of the form, where the next key makes the change
again. A button that sorts a table is passed over. A form beneath a row stays through
Reload, and takes the keyboard the same way. A dialog keeps it. A pointer gets no ring.
While the page reads the record again, a press of the form sends nothing, as the version it
holds was refused already. The form says so instead: "Not sent: record still loading. Check it, then try again." The words stay once
the record has come, until the next press. They offer Reload too, for a record read again
that does not come.

0.9.23: the form of a record's details stays on the page through a save, and its fields
stay open while one is under way (P-360). What is typed then is kept, is not saved yet,
and goes with the next save, also where the save is refused. Save, or Enter, pressed
again meanwhile saves what the form holds then, once the first save is answered, and
sends nothing where the first was refused. A save that takes longer than a moment says
Saving… beside the buttons. A refusal is shown at the top of the form and under its field;
it takes the keyboard only from somebody who has not gone on. 0.9.26: a refusal whose field
has no input in the form, and whose message is in the very words of the refusal, is said
once, and not again beneath it with the field's name (P-380). Reload, after a save that
was stale, drops what was typed and reads the record again. A form that closes once it
has saved, as one beneath a row does, has its fields disabled meanwhile.

0.9.24 (P-366): a screen reader says Saving…: its live region comes onto the page empty,
and is given the words a moment later. A stale refusal goes from a form once the page
reads the record again, also by the Reload of another form. What was typed in the form
stays. A save whose answer is lost on the way may have been stored. The next save is
then stale against it, and says so; it does not say that someone else changed the
record. Reload on the page of a place reads what is in force there too, so the notes of
its form say what the place has now. A user's Details is a form of details as every
record's is, with Undo changes. It keeps what is typed while the user is read again, and
so does the form of its contact. So does a group's Name and description, now a form of
details with Undo changes too. Saving… of the settings tried on the Capacity page is said
as a form's is, and so is what became of that save: the settings saved and those refused.
Reading the file… on the Import page is said the same way. On a user's page, a stale
refusal goes from the forms of its contact and from Answerable to once the user is read
again. Once the form has read the record again, a stale refusal after a lost answer
says that someone else changed the record. A required field left blank is refused at the
field before anything is sent, "Required.", in a change as in a new record.

0.9.25: the forms written by hand on a record's page take in the record read again, as a
form of details does (P-374 (1)). They are, on an item's page, its condition, now a form
of details with Undo changes, what is seen of it, its standing, its move to another state,
its place in another item, its purchase line and its retirement; a place's move; an
operator's hand-over; the master that is seen of a stack; where a circuit's cost counts;
and on a user's page its retirement, Answerable to and the forms of its contact. Each
stays on the page while the record is read again, after its own save or another form's.
What the person chose in it stays, and a field they did not change takes what the record
now has. A stale refusal, or "The server could not be reached.", goes once the page has a
newer record. Reload drops a value that the form holds of the record, as a form of details
does. What is chosen to be done, a state to move to or a person to hand a label to, stays
through Reload, as on a user's page since 0.9.24. A save refused as stale after a save of
the same record whose answer was lost says so in every form of that record, not only in
the form whose answer was lost (P-377 (5)). The same holds for every other form of a
record's page: on an item's page the hardware seen, a host made from what it is installed in
or from its serial number, Make it a stack and the replacement; what is seen of a stack or a
cluster; what is in force on a place, and Make active; and the retirement of every kind of
record. Reload takes away the refusal it is pressed under, in every form that offers it. So
a stale refusal that came after the page had read the newer record goes too, though Reload
reads the same version again. 0.9.26: on an item's page, the button that makes another
item its host, where the item is entered as installed in it or holds its serial number,
and Make it a stack offer Reload after a stale refusal, as the other forms of the page do
(P-381 (2)). Join a stack sends no version of the item, so it is never refused as
stale. Make it a stack keeps to a window 360 pixels wide, its stale refusal and Reload
too: each of its fields is as wide as the column of the facts it is in, where that is
narrower than a field's usual width. It held the item's page 103 pixels wider than such a
window before. A form of details counts a field as changed only where it would send
another value: text with spaces around it, or a set in another order, is no change
(P-374 (2)). No in a yes or no field is a value, and a new record sends it (P-373 (7)).

0.9.27: a form written by hand follows the rule of a form of details (P-384). An item's
disposition and Expected online within its state are now a form of details, with Undo
changes. It still offers only what the rule of the state allows, beside what the item has
now. A disposition that allows one intent alone sets it, and only what differs is sent. A
value that another form written by hand holds of its record, kept over a value that
someone else saved meanwhile, says so beneath its field: "Changed, now “…”. Save replaces
it." It names the value as the field shows it, never by its HID. A screen reader hears the
words in the field's description, and once as they come, after the field's label. They go
once the field holds what the record has. This holds for an item's position in the item
it is in, its purchase line, the status of what is seen of it and the hardware
seen typed under Record the hardware seen; a place's move; and the master that is seen of a
stack and what is seen of a stack or a cluster. The hardware typed by hand was kept as typed
before: each of its fields now follows the item read again until it is typed in, and its
own Reload drops what was typed, as every value held.
A change of the form's own is no change made meanwhile. Once one is taken, what is seen
and the master that is seen hold the value sent, Seen now and Clear too, and show it while
the page reads the record again; it then follows the record. A position saved is opened
again as the item has it. Clear the members seen, on a
stack's page, is sent with the stack's version, as every form of a record's page is: its
stale refusal goes once the page reads a newer stack, also by the Reload of another form.

0.9.27: **Watch** says how a monitor watches an item while it is expected online: Full, or
Ping only (P-389). It is in the form of the item's disposition and Expected online, with one
line beneath it: "Ping only: the monitor pings it and reads nothing else." It is among the
facts of the item after its lifecycle state, and under Lifecycle after the intent. An item
that is not expected online keeps its value, and the page says nothing more. 0.9.36: among the
facts it is changed where it stands, also on an item with no state of its own, which has no
such form (P-408). New item has Watch too, Full unless another is chosen, and Create and add
another like it keeps what was chosen. The form of a new minor item does not. Bulk edit sets it, and does not
clear it. The list of items has it as a column, hidden until it is asked for, which is
filtered, sorted and exported.

0.9.27: **State in the tool** is the state that people set in an external system for what is
registered with it (P-389). It stands beneath what is observed of an item, a stack or a
cluster, named with the system: "Example Monitor: Maintenance". The words are Active,
Maintenance, Ping, Disabled and Retired. The page of a member also shows that of its stack or
cluster, with a link to the group. On the rows of External systems it is a column, where any
of them has a state. The lists of items, of groups and of a system's registrations have it as
a column, hidden until it is asked for. A cell of the first two names the systems, in the
order the list sorts by. It is a fact and no warning: it has the colour of any other text, and
the health does not read it. Where no system gives a state, nothing is shown.

0.9.27: the menu of Columns opens to the right where the list has no filter box, as the
registrations of a system have none, and at the left edge of the page in a window 600 pixels
wide or narrower. It ran out of the window on the left.

0.9.27: the forms written by hand on the pages of the other records follow the same rule
(P-384). They are, on a contract's page, its period and whom to ask, the agreement it is
put into and its renewal; on an agreement's page, its renewal, with what it does with each
member; the links of a place and of a model; the person to add to an owner; and the
contact to name for a vendor. Each stays on the page while the record is read again, with
what was chosen or typed in it. An agreement or a person chosen that the record has
meanwhile is chosen no more, as it is no longer offered. The links close once the record
is read retired. A form that has done its work begins again: a renewal closes, and the
agreement or the person chosen is cleared. Reload under the links drops what was typed,
and they take what the record now has. The members of an agreement to review and the
people of an owner each send the version of their own row: a stale refusal of one offers
Reload, which reads the record and its rows again. End of a membership is sent with the
membership's version, and says so where its own save before got no answer. A page that
read a circuit before somebody else retired it is told that the circuit has changed, in
Details, Retire and Where it counts, and offers Reload: the page then shows the circuit
retired, with Bring back.

0.9.27: the forms that open under a row on the pages of lists follow the same rule (P-386).
They change an address, a network, a tag, a lifecycle rule, a country or a state. They also
change a value of a list of choices, a setting, a line of a purchase request, a reference
file and a registration with an external system. Receive on a line and the correction of a
week of the capacity balance follow the rule too. Each form stays on the page, with what was
typed or chosen in it, while the list is read again for another reason, such as the save of
another row or of Details. A value kept over another person's change says "Changed, now
“…”. Save replaces it.". Each form sends the version of its record. A stale
refusal says "Record changed.", with Reload. It says so too where the form's own
save before got no answer. Reload reads the list again and drops what was typed of the
record. A form that closes once it has saved stays too, as every other form does. A save
pressed before the list read again has come is not sent, and the form says so. Pressed by
the keyboard, Reload leaves the keyboard in the form. What is chosen to be done stays
through Reload: what arrived on a line, and a file chosen as a new edition. Why a week is
corrected goes with the figures typed. The roles a group grants stay on show while the
group is read again. A form that sends no version is never stale, and is left as it was:
one that makes a record, grants a role or makes a token.

0.9.27: the forms of the parts of a record follow the same rule (P-386). The priority of a
contact, on its row among the contacts of a place, a vendor, a contract, an agreement and
a circuit, is sent with the version of its naming. Refused because somebody else changed
the naming, it says so in the words of every form, "Record changed.", with Reload,
where it gave the server's own words. The refusal stands in the row's cell and wraps there.
Reload reads the naming again, drops the priority typed for what the naming now has, and
leaves the keyboard in the box. A priority typed stays while the page reads the record
again for another form's save, and where somebody else has changed it meanwhile the box
says so: "Changed, now “4”. Save replaces it." The box stays enabled while its change is
out, and a press meanwhile does nothing, so that a priority set by Enter keeps the keyboard
in the box. Set priority is disabled meanwhile, and the box takes the keyboard back once
the change is made. Refused, the keyboard goes to Reload, or to the box where the value
is refused. Before, the box was disabled while its change was out, and a save pressed by
Enter lost the keyboard to the page.

The other forms of the parts of a record are keyed by their row alone, and send its
version. So what is typed stays while the page reads the record again, a value that
somebody else changed meanwhile is said beneath its field, and Reload drops what was
typed. This holds on a circuit's page for Change and End of a cost line, which offered no
Reload before, and for Change of a segment. It holds for the ID of a record in another
system, on the page of a place, a circuit, a carrier network or a vendor. It holds for
Change of a registration, which said a change meanwhile in words of its own. It holds for
Change of a device's connection on a circuit's page, and for Change of a membership on a
group's page. There Reload reads the members again with the rows on show, where the rows
went until the answer came, and the form with them. Change and End of a cost line give the
keyboard back to the button that opened them as they close, as a form beneath a row does:
saved by Enter, or cancelled, they left it to the page. On an item's page the end of a
coverage stays while the item is saved: the coverage is read again with its rows on show,
where they went and the form with them. Refused there, the end of a
coverage gives the keyboard to Reload, and after Reload it stays open with the day chosen,
for the coverage as it now is. From a contract's list of items, Reload closes it, as
before. A button of a row that changes the row is sent with that row's version: To the
other side of a device, Make primary of a person, Mark as intended master of a member,
Confirmed now and Set back to Registered of a registration, Vendor told and Reopen of
a coverage, and Make active, Remove and Retire of an agreement's member to review. Its
stale refusal is said in its row, with Reload. It goes once the page reads the row newer,
also by another form's save, where one refusal for the whole table stayed until Reload.
Pressed by the keyboard, the button keeps it while its change is sent and when it is
refused, and Reload reads the rows again with them on show, so that the keyboard stays in
the row. Change those selected on an agreement's page says of a contract that somebody else
changed meanwhile "someone else changed it first", where it gave the server's words; the
page then reads the contracts again. A contract that has left the agreement since is no
longer among those selected, and the form of a renewal that is open asks about it no more:
it was refused for as long as it named one. A form of a renewal that was cancelled opens
again with nothing chosen for the members (P-397).

0.9.34: a list that people put in order is arranged by one control (P-400), in place of the
number box and Set priority of a contact, and of Up and Down on Choices. It stands in the
first column, Order, for a person who may change the list. Each row has a handle, Up, Down
and Move to place. The handle is dragged by a pointer or a finger, and a line shows where the
row goes. The row lands where it is let go. Held near an edge of the window, the drag scrolls
the page, and a drop past either end of the list is that end. Escape stops it. By the
keyboard, Space on the handle lifts the row and the arrows move it. Space or
Enter puts it down, and Escape puts it back. Leaving the handle puts it down too. Move to
place opens a box for the number of the place, which Enter sends. A row moves inside its role
and side alone, and a row that is alone there has no control. Contacts that share a number are
passed in one step, however the row is moved: it never stands between them, so they go on
sharing it. A screen reader hears the place
of the row, as "Ada Example, place 2 of 4.", at each step.

A move is saved at once, in one request. The page says "Ada Example, place 2 of 4. Saved." with
Undo, which puts back the order and the numbers that were there. Undo stays until the next
change on the page. It is refused where someone else changed the list after the move, also
where the page shows their change already. A move made while another is out shows at once and
goes after it: several of one list go as one order, and Undo puts back what stood before them
all. Refused, the rows stand as they stood, and the refusal is said above the
table: "Record changed.", with Reload, where someone else changed the list, added to it or
removed a row of it. While a header sorts the table the control is off, and Back to its own
order turns it on again. A contact's number stays on show in Priority, and is typed only
where a contact is named. On Choices, a value's label and Offered
read as text until Edit is pressed on the row. Save or Cancel closes it.

0.9.34: a short list of plain facts is changed where it stands (P-401): the notes of a place
and the kind of a location. The value reads as its text, with a button after it. A part of the
text is selected and copied as any text. The button, or a press on the text, opens a box with
what is there, as tall as the text, up to 16 lines. Enter saves, and so does leaving the box;
in notes, Shift and Enter begin a line. Left by a pointer, the box closes once the press is
over, so that the press is not lost. The page then says "Saved." beside the value, with Undo,
until the next change on the page. Undo is refused where someone else changed the record after
the save. Escape puts back what was there, and a box left as it was closes. A value from
a list has a box that shows the values that match what is typed, first those that begin with
it. The arrows go through them, Enter takes the one marked, and a press takes the one pressed.
The value that clears the field is never marked by itself: it is typed in full, marked by the
arrows or pressed. Leaving takes nothing but the
whole name of one value. Anything else stays in the box, which says "Not saved: choose a value
from the list, or press Escape." A refusal stands at the box, with what was typed. A stale
one says "Record changed." with Reload, which drops it. An inherited value says where it comes from, and
its box opens empty: only a value typed or chosen becomes the record's own.

0.9.34: on the page of an item eight facts are changed so (P-401), for a person who may change
the item: the condition, the location and the owner among the facts at the top, and the name, the
asset tag, the owner, the operator, the location, the description and the comments in All facts.
0.9.36: Watch in All facts is the ninth, and it is never blank (P-408). On the page of a
circuit they are the description and the notes, in All facts. The form of details has
all of them still, and the form of the condition stays in its part. Where the value is a link, as
the owner's, it stays a link, and only the button after it opens the box.

- **Owner, Operator, Location.** The values are looked for on the server as they are typed: an
  owner by its label, an operator by its label or its person, a location by its name, its code or
  a place above it. The box lists those that match, up to eight of an operator or a location, and
  says how many more match. Every owner is listed as its box opens. A draft is marked, and so is
  an owner outside the operations team. Enter while the search is out searches at once and takes
  nothing. None of its own clears the field, and the item then has what the record above it has.
  Where nothing stands above the item, it reads No owner, and No location.
- **An inherited owner, operator or location** says which item, group or place it comes from,
  beside the value and in the box.
- **Name.** The box says "Imports find an item by its name where a file has no serial number or
  asset tag. Change it there too."

0.9.34: the way to another page waits for such a box (P-401). A link, Back, Forward and Sign
out first save what the box holds, and it says "Saving…". Saved, the next page opens. Where it
is refused, or half a word is typed, the page stays, with the text and the words of the refusal
at the box, and the keyboard in it. The box then offers Leave without saving, which goes where
the person was going. Where the server has not answered in 4 seconds, the box says so and offers
Leave now. A move within the page, as a filter in its address, does not wait. Before the page is
closed or loaded again, the browser asks in its own words.

A form that a press opened on the page of an item or of a circuit is behind the same gate. It does
not save by itself, so the page asks where something in it is typed or chosen and not saved: "Leave
the page without saving?" Leave without saving goes where the person was going. Cancel and Escape
stay, with the form as it was and the keyboard in the field that had it last. Where several are
not saved there is one question, which names them all. Where a field only
looks for something, and the person follows a link that it found, nothing is asked. While the save
of the form is out, the page waits for its answer, as it does for a box: stored, the next page
opens, and refused, the page asks. A value that was not sent, as another change was under way, is
sent as its box is left again, and the way to another page waits for both. Where the session ends,
the sign-in page comes at once, and what was not saved is lost.

0.9.35: the forms that stand on their page, and those that make a record, are behind the gate too
(P-406): New item, the details of a vendor, Assign a contact, the renewal of a contract. They ask
the same question. They have no Close: Cancel, where a form has it, drops what was typed at once.
A form with nothing typed, or with what was typed put back, asks nothing. Nor does one that stays
open after its save, as Move of a place, until something else is chosen in it. The form of a
record that was just made is not asked about as the page of that record opens, and no form of a
record that was just deleted is. 0.9.36: the purchase line chosen on the page of an item is
behind the gate too, and its form takes the keyboard as it opens and gives it back to its button
(P-409). Not behind the gate are what only looks for something or shows it
another way, as a filter, a search, a report's settings and Try; the sign-in page and the boxes of
an access code; a file chosen for an import or as a new edition; and the choices that a press
sends at once.

0.9.27: the buttons that one action serves for every row of a table take the version of
the row pressed too (P-386 (2)). They are Make primary of an address, Return to its default
of a setting, Up and Down of a value of a list of choices, and the boxes of the external
systems a record is registered with. A stale refusal of such a button stands in its row,
next to the button, with Reload. The boxes say it above the boxes. It goes once the page
reads that row newer, also by another form's save, where it stayed at the top of the table
until Reload. It says so where the press before got no answer. A press after Reload, before
the row read again has come, is not sent. Up and Down read the list again once the value
has moved. Refused, they leave the refusal to be read, where the list read again at once
took a stale refusal away. A move sends the value moved first, then each other value whose
place number changes. A value moved to a place whose number it has already is not sent. A
stale refusal is kept for the value the server refused. After Reload, Up or Down of the same
value is not sent until the list read again has the value refused newer. Then it is sent.
Pressed by the keyboard and refused, the button keeps the
keyboard: it stays enabled while its change is out. Make primary, Return to its default, Up
and Down were disabled then, and the keyboard was lost to the page.

0.9.27: a table sends one change at a time where one action serves its rows (P-386): Make
primary of an address and of a person of an owner, Mark as intended master, Return to its
default, Up and Down. A button pressed in another row meanwhile sends nothing, and its row
says so in orange: "Not sent: another change is under way. Try again." No Reload is offered.
The words stay until the next press, as the change was not made. Before, such a press was
lost without a word. Make primary of a person and Mark as intended master sent both changes,
and the first pressed could be stored last. The buttons of a coverage, a registration and a
member to review change that record alone, and two rows may be changed at once. They follow
the same rule within the row: pressed again while its change is under way, the row says so
until the change is answered, and then says what became of it. The boxes of the external
systems may be pressed several at once, as before. 0.9.33: a box pressed again before the page
has read what the press before did is not sent, and says so above the boxes: that its change
is under way, or that the record is still loading. So does Enter, or Set priority, in the box
of a priority. So do Register with and Leave for several groups, pressed again while either is
out, and the box of a group on a user's page. Before, none of them did anything, and none said
so (P-397).

0.9.27: a person's own second change is never called someone else's (P-386). A change taken
answers the new version of its record, and a page reads the record again a moment later. A
second change pressed before that is sent at the version answered where the form holds it: a
form of details and the priority box of a contact do. What is typed in the priority box while
a change is out stays. Anywhere else the second change is not sent: "Not sent: record still
loading. Check it, then try again." The words stand where the refusal of that form or row
stands, in orange, with Reload, until the next press. So Down pressed twice moves a value of a
list of choices once, until the list is read again. The same holds where another form of the
page made the first change of the record, and where the record was changed as a part of
another change: the item that Replace takes away, and the account that Bring back brings
back. 0.9.33: so are the address that was the primary one before Make primary, and the member
that was the intended master before another is marked (P-397). A form open on either stays,
with what was typed. Pressed while the first change is still out, the change of another form or row is not
sent either, and says "Not sent: another change is under way. Try again.", with no Reload.
Before, the second change was sent at the version before the first, and refused as "Record
changed. Not saved: someone else changed it first."

0.9.27: a row whose record someone else removed meanwhile is said above its table, in
orange, when it is changed: "Not saved: someone else removed it." (P-386). The page reads
the rows again, so that the row goes. No Reload is offered, as the rows are read already.
The words go when the next change is sent from the page. This holds for each button of a
row named above, the buttons that one action serves for the rows of a table and those a row
has of its own. It holds for Save of a value's label on the list of choices. It holds too for
the priority of a contact, and for every form beneath a row of a list: the form goes with the
row. They are the forms of an address, a network, a tag, a lifecycle rule, a country, a
state, a line of a purchase request, a reference file, a week of the capacity balance, a
registration, an ID in another system, a membership, and the end of a coverage. On a circuit's
page they are those of a cost line, its end, a segment and a device's connection. Before, the
row stayed, with the server's words "Not found. There is no tag …" and nothing to do. The form
on a record's own page, as Details, keeps those words: there the page itself is of what was
removed.

0.9.27: Remove of a row that someone else removed already says "Already removed." above the
table, in green, as what was asked for is done (P-386). The row goes too. This holds for
Remove in each list above, for Disconnect of a device, for a person of an owner, and for Remove
from this record and Delete of a reference file.

0.9.33: it holds for Revoke of a role too, on Roles, on a group's page and on a user's page,
and for Remove of a member of a user group (P-397). On a user's page the box of such a group
goes empty and says so beside it. Before, each said that the record was not found, and the
row stayed.

0.9.33: on a contract's page, a change of several coverages does not stop at one that
someone else removed or changed meanwhile (P-397). This holds for End coverage, Vendor told,
Remove coverage, Leave out of the renewal and Renew after all. The rest are changed. The page
then names those it missed, in orange: "Not saved: someone else removed sw1." and "Not saved:
someone else changed sw2 first." Remove coverage says "Already removed: sw1.", in green. A
refusal of any other kind, as a busy server's, stops the rest as before, and the page says how
many were done. The same button pressed again does not send those that were done. Remove from
the group, on the page of a circuit group, goes on past a circuit that someone else took out
already, and names it after its count: "Already removed: Ordered link." Where a refusal stops it,
the page says how many it took out before: "2 circuits were removed before this one was
refused." It reads the circuits again, and keeps the rest selected for the next press.

0.9.33: a row that was refused as changed, and that someone else then removed, goes on Reload
with the same words above its table: "Not saved: someone else removed it." (P-397). It went
without a word. Nothing is said where the list is one page of many, or where a filter
narrows it, as the row may only be out of view. Nor is it said of a member of a group whose
membership someone else ended, while past memberships are not shown, or of a member to review
that someone else made active: each is still on record. One coverage of a contract is asked for
by itself, and so its table says it always. Up or Down of a value whose neighbour someone
else removed moves the value, and says which one was removed: "poor_fit moved. Someone else
removed too_small." It said that the value moved was removed.

0.9.33: Replace this item stays on the item's page while the item is read again, with what was
typed in it, as every form of a record's page does (P-397). It goes once the item is replaced.
The save of another form, or Reload under it, took it away. Where the last row of a later page
of a group's members, or of an item's minor items, has gone, the rows before it are still
reached. They were out of reach until the page was opened again.

0.9.27: where the row that goes had the keyboard, the heading of its table takes it: the
heading of the section, or the page's where the table has none (P-386 (5)). Whoever has put
the keyboard elsewhere meanwhile keeps it there, and a pointer gets no ring. An ID in another
system goes from its row, and the row of the system stays.

A form that changes a record keeps its buttons, Save and Undo, at the foot of the window
while the form is in the window and its own foot is below it, and a form opened by a
button New comes into the window with the keyboard in its first field (P-190). What a
field that searches finds is brought into the window as it comes, above those buttons. A field
that must be filled says `(required)` beside its label, in amber on its ground, and
has a mark down its left edge while it is still empty, which goes when it is filled
(P-260).

0.9.27: the notices of an edit clash are in plain words (P-387 (1)). A stale save says
"Record changed.", then "Not saved: someone else changed it first. Reload, then try
again." After a save that got no answer it says "Not saved: your last save got no answer
but may be stored. Reload, then try again." A contract or an agreement whose next term
has begun says "Not saved: someone else changed it, or its next term began 2027-01-01.
Reload, then try again." It says so from the day the term begins, today in the
application's time zone as the page has it when the refusal comes. Before that day it
says that someone else changed it first. A save of the Capacity Try says "Not saved: settings changed
after this Try. Try again." A value kept over another person's change says beneath its
field "Changed, now “Room 5”. Save replaces it.", or "Changed, now blank. Save replaces
it." A press too soon after Reload says "Not sent: record still loading. Check it, then
try again."

0.9.29: a request of the wrong shape, as a latitude past 90, says each field's own message
beside its input, and nothing above the form (P-392). Where it names a field that the form
does not show, or no field, the form says "Not saved: a value is not valid.", with each
field it names under it.

0.9.27: a warning is orange and an error is red (P-387 (2)). A warning is something to
act on where nothing typed is wrong: Record changed, "Not sent: record still loading", "Not
sent: another change is under way", the note "Changed, now …" beneath a field, a busy
server, a change refused because another was being stored, too many attempts, background
work that does not run, the notes of a renewal, and a row that someone else removed
meanwhile. An error is a
value refused, the server out of reach, or a fault of the server. A notice of either kind
has its edge and its words in its colour, on a ground tinted with that colour. A note that
warns, such as a note of a renewal, has its edge and its ground in orange, and its words in
the colour of the text, as it is long and may hold links, lists and buttons. The words of
each have a contrast of at least 4.5 to 1 with their ground, and its edge at least 3 to
1 with the page, in every theme (P-395). A colour never says it alone: the
words say it too.

0.9.27: a state to notice keeps an amber of its own, apart from the orange of a warning, so
that orange says a warning alone (P-387 (2)). The amber marks a badge (Retired, Draft,
Lapsed, Renewal pending and the like), the dot of a degraded health and its part of the
bar of health on the scoreboard, the mark of a field that must be filled, the ground of a registration
to be looked at, and a corrected week of the trend. In the themes the amber is named
`attention`, the orange `warning` and the red `error`, and the three are apart in every
theme (P-395). Its words have a contrast of at least 4.5 to 1 with its ground,
and its edge and its dot at least 3 to 1 with the page.

A count written in a sentence has the separator of thousands, as "34,778 items" (P-195).

A page that cannot be drawn says so (P-230): "This page could not be drawn", with the
text of the fault in a box that is read and selected as any text, a button Copy the text,
and two ways on, Load again, which loads the page at its present address, and The first
page, at the prefix the page is served under. A fault in what is beneath the menu bar
leaves the menu bar where it is, and any move clears it, to another page or to the same
one again, as Items in the menu bar on the list of items, or Find an item; a fault in the
frame itself, the menu bar or what stands with it, stands over the whole page, and Back or
Forward clears it. A part of the web page that cannot be fetched, the file of one of its
pages, says the same, and that a new version may have been installed since the page was
loaded; it is fetched again the next time the page is opened after a move, once for each
opening, so that a file put back is drawn without loading the page again. The fault is written to the browser's console and sent nowhere. The text of the
fault holds what was thrown, the address of the page, the version of the web page, the
time, and where in the page it happened. Before its script runs the page holds words:
the product's name, written into it by the server as it writes the tab's title, and
Loading…; after six seconds, and at once where the stylesheet did not arrive either, "If
the page stays like this, load the page again."

A page older than the server says that a new version is installed (P-231). The page
knows the version it was built as, that of `web/package.json`. It asks `GET /about`, as
the person signed in, on coming back to its tab, at a change of page where it last asked
more than five minutes before (or was loaded then), and when a page could not be drawn.
Where the version the server answers is another, a notice stands under the menu bar of
every page until the page is loaded again: that a new version of the product has been
installed, the two versions, and a button, Load again. It is no dialog, takes no focus
and is announced politely; the page never loads again by itself, so that what is typed
into a form is not lost. A request that fails, or an answer without a version, says
nothing, and nothing is asked while nobody is signed in.

### The mark of health

The menu bar of every page holds the health of the server, for everyone signed in
(P-270, P-272). The mark shows what the newest answer the page got said in
`X-Hirdir-Health`, the health and what is refused: the page reads the header of every
answer of the API as it arrives, whatever the request was, and keeps the two words in
one place, so the mark asks the server nothing by itself, by no timer and with no
request of its own, and is as new as the last thing the page asked. A change of either
word draws the mark again and nothing else of the page; an answer that says the same
draws nothing. Before any answer has come, and when nobody is signed in, there is no
mark; an answer that carries no such header, as one from something in front of the
server, or one that is not in its form, or with a word the page does not know, leaves
no mark either, and no fault.

| `health` | The mark | Its words, where nothing is refused |
|---|---|---|
| `good` | green, a circle | Answers are quick. |
| `slow` | yellow, a triangle | Answers are slow. |
| `very_slow` | orange, a diamond | Answers are very slow. |
| `busy` | red, a square | Answers are slower than the server's ceiling. |

The words are of speed where `refusing` is `nothing`, and say busy only where something
is refused, with what: "Server busy: no reports, exports or previews for now." for
`long`, and "Server busy: no lists or other reads for now." for `reads`; the mark is then
framed in its red.
So red on a quiet server, which is one slow answer, is said as slow and never as busy.
The words are the mark's name for a reader of the page aloud, after "Server health:",
and what pointing at it shows, where they are followed, while answers are very slow or
past the ceiling and nothing is refused, by "Nothing is refused.", and always by "About
shows the server's measures." The mark is a link to About. Each shape has an outline in
the colour of the text, since a yellow is light on a light ground, and the four colours
are the theme's (P-395).

### The server's measures on About

About asks `GET /about/load` when it opens and every five seconds after, while it is on
show and its tab is in front, and not otherwise (P-266): nothing is asked while the tab is
hidden, and coming back asks once at once. One request is out at a time: the next is asked
five seconds after the answer to the last, and later where a failed answer names a longer
wait in `Retry-After`, so requests never pile up on a server that is slow. Before 0.9.25
the five seconds were counted from when the last was sent, and a wait that an answer named
was not kept (P-374). 0.9.25: one with no answer in 30 seconds is given up, as on every
page, where About gave up after fifteen seconds before. The page then says that the server
could not be reached, as every page does (P-374). It says that it goes on trying, and does
not ask the reader to try again, since it does so by itself: "The server's measures could
not be read at 04:07:18 EST. The server could not be reached. This page goes on trying.
These are the numbers of 04:06:43 EST." 0.9.26: after a proxy's `429`, or a busy answer, it
says once when it tries again, as long after the failure as the answer names and no sooner
than five seconds: "The server's measures could not be read at 04:07:18 EST. This page
tries again in 30 seconds. These are the numbers of 04:06:43 EST." A busy answer says
"Server busy." before it. A wait of more than 90 seconds is said in minutes: "This
page tries again in 60 minutes." It said "Try again in 30 seconds." and then "This page
goes on trying." before (P-381 (3)). A first reading that fails so, before any numbers are
on show, is said in the same words, with no time: "The server's measures could not be read.
This page tries again in 30 seconds." It said "Too many attempts. Try again in 30
seconds." before, the words of the sign-in, which asked the reader to try again. Any other
failure of the first reading is said so too, as the page tries each again: "The server's
measures could not be read. The server could not be reached. This page goes on trying." It
said "Check the connection and try again." before. Under the heading the page says when its numbers
were read, by the server's clock in the application's time zone, and where the last request
failed, that it did, when, and that the numbers are those of the earlier time; they stay on
show. Nothing else on the
page is read again by the clock, and what is the same in a new answer is left as it is
drawn: a part of the page whose numbers are the same, and a row of a table that is the
same, known by its request ID or by its person.

**The health** is said first, with the shape of the mark: the words of the mark, and,
where the server refuses, how quick its answers are and what it still takes, sign-ins
and every change. Then the measure it is read from, `because`. Where the health is
`very_slow` or `busy` and `refusing` is `nothing`, the page says why nothing is refused
in one sentence that is true whichever it is, slow saves or few reads: "Nothing is
refused for it: it is not the reads that are slow, or there are too few of them for it
to be load."; the table beneath has the numbers, `measures.reads_ms` and
`measures.reads` beside `ceiling.fewest_requests`. And where
`busy_response_ms` is 0, that no ceiling is set for how long requests take. With both
ceilings at 0 it says that no ceiling is set and the server refuses nothing.

**The bands** of `totals.bands` are a table of four counts, each band named from
`bounds_ms` and never from a number the page holds: "Under 1 second", "1 to 2 seconds",
"2 to 3 seconds" and "Over 3 seconds" of `[1000, 2000, 3000]`, in seconds where a bound
is a whole tenth of one and in milliseconds otherwise. Each has the shape and the colour
of its level, as the mark has them.

The graph is drawn by the page, in SVG, with no library. It is the ten minutes on one
axis of time, the newest at the right, with the minutes of the clock beneath, and two
plots one above the other, each with a scale of its own, named with its unit: the time
of an answer in milliseconds, the 95th percentile of each step of five seconds as a line,
which is what the health is read from, and the median as a lighter bar behind it; and
the processor time the server uses, in percent of one processor, as a line over its
shaded area, on a scale that reaches whatever it reads, past 100 as well. A step in
which nothing of the measure was answered is a gap in the line, not a 0, and so is one
whose processor time is not known yet. The ceiling of each, where it is looked at and
lies within its scale, is a dashed line across its plot, and a third and two thirds of
the ceiling of time, the bounds of the bands, are fainter dotted lines. A step in which
an answer of busy was given has a band down both plots and a triangle above them. Each
line has another colour, from the theme (P-395), and they are told
apart without colour by the plot each is in, by the legend under the graph, which shows
each line as it is drawn, and by the shape of the mark of busy. The graph is named for a
reader of the page aloud by what it shows and from when to when, and under it the page
says in words in how many steps an answer of busy was given, and when the last was; the
percentiles of the ten minutes, with the lowest, the average and the highest, are in the
table above it. Pointing at a step shows its time and its numbers. On a narrow window
the graph is drawn smaller, all of it in view, and the page is no wider than the window.

**The slowest requests** and **who is active** (P-273) are plain tables, last on the
page, so that a row more or less at a reading moves nothing above them, and each scrolls
sideways within its own box on a narrow window. The slowest requests, `slowest`, the
slowest first: when it came, who asked, its method and its route as a pattern, or that
no route answers it, how long it took, its status, and its request ID, which one click
selects whole, to be copied and looked for in the log. Under the heading Long by nature
the same of `slowest_long`, with the words that these take long by what they are and
are in neither the health nor the percentiles. Who is active, `people`, in the order
the server gives, whoever had it worst first: who, the number of requests, the count in
each band, named as the bands above are, the slowest, how many were answered as busy
and how many failed, and when the last came. Who asked is the username, a link to the
account for an Admin and text for anyone else, as the audit trail names who made a
change (P-240); a service account is its username with "(service token)"; the row of
kind `unnamed` reads "Nobody named: not signed in, or signing in", and that of kind
`others` "Everyone else, counted together".

### Times

Every time on a page is in the application's time zone, the `time_zone` setting, and
carries the zone's short name. It is the same for everybody, whatever zone their own
machine is in, so two people who speak of a time mean the same moment. Pointing at a
time shows it written out in full with the name of the zone. A filter on a time is in
the days of that zone, and so is a time that is typed in.

### Waiting

The page that is loaded first holds sign-in and the first page and nothing else. Each
other page is a file of its own, fetched when it is opened, and all of them are fetched
in the background a moment after signing in, so opening the grid does not wait for its
code. A message that something is loading shows only when that takes more than a
moment.

0.9.25 (P-375): each message that waited a moment before it showed, as Loading…,
Counting… or Working it out…, is a live region, as Saving… is (P-366). It comes onto the
page empty and is given its words a moment later, so a screen reader says it, and a quick
answer shows nothing. A message inside a region that says more is said by that region
alone: Searching… in a field that searches, and Counting what follows… in the form to
renew a contract. Every other message that something is under way comes the same way,
where it showed its words at once before: the Loading… of the sign-in check and of each
whole page, Reading what is linked… before a person is retired, Asking the server what
would be retired… or deleted…, Reading what runs on it…, Adding… and Removing… beside
a group's box, Reading what this does… before a place is made active, Waiting
for the username or colour… of a new operator, and Reading its states… before a country
is removed, which the dialog's own region says. In the tree of places, the Loading… of a
site's locations is a line inside its row's cell, where the cell was the region itself.
The note that someone else changed a field the person typed in, and Copied. on a page
that could not be drawn, stay on the page while it is open and change only their words,
so each is heard.
