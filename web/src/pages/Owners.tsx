import { type FormEvent, type ReactNode, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { api, type Schemas } from "../api";
import { useAuth } from "../auth";
import { useArrange } from "../components/Arrange";
import { Unsaved } from "../components/Closing";
import { ConfirmButton } from "../components/ConfirmButton";
import { Created, useGoToMade } from "../components/Created";
import { SelectField } from "../components/Field";
import type { GridColumn } from "../components/grid/columns";
import { DataGrid } from "../components/grid/DataGrid";
import { Notice, Problem } from "../components/Problem";
import { CreateForm, EditForm } from "../components/RecordForm";
import { SortTh } from "../components/SortTh";
import { Time } from "../components/Time";
import { UnderWay } from "../components/UnderWay";
import { byPriority } from "../lib/arrange";
import { itemsPath } from "../lib/filter";
import { formatTime } from "../lib/format";
import { queryParams } from "../lib/gridQuery";
import { type Action, useAction, useLoad, useRemoved, useTitle } from "../lib/hooks";
import { useContactOptions, useTags } from "../lib/lists";
import { optionLabel, RECORD_STATUSES, SETTABLE_STATUSES } from "../lib/options";
import { mayRemove, memberRoleLabel, membersInOrder, type OwnerMember } from "../lib/owners";
import type { FieldSpec } from "../lib/patch";
import { contactLine } from "../lib/places";
import { fieldErrors } from "../lib/problems";
import { allows } from "../lib/roles";
import { useSorting } from "../lib/useSorting";
import { oneLink, page } from "../lib/valueLinks";
import {
  LOADING,
  removeFrom,
  retireWhat,
  SHOW_DRAFTS,
  SHOW_RETIRED,
  saved,
  TAG_HINT,
} from "../lib/words";

type Owner = Schemas["OwnerOut"];

const COLUMNS: GridColumn<Owner>[] = [
  {
    id: "label",
    header: "Label",
    kind: "text",
    value: (owner) => owner.label,
    link: true,
    width: 260,
  },
  {
    id: "organization",
    header: "Organization",
    kind: "text",
    value: (owner) => owner.organization,
    width: 220,
  },
  {
    id: "is_external",
    header: "External",
    kind: "boolean",
    value: (owner) => (owner.is_external ? "Yes" : "No"),
    width: 120,
  },
  {
    id: "exception_reason",
    header: "Reason for the exception",
    kind: "text",
    value: (owner) => owner.exception_reason,
    width: 320,
  },
  {
    // The primary of its people. The list is neither filtered nor sorted by it.
    id: "primary",
    header: "Primary contact",
    kind: "text",
    field: null,
    sortField: "primary.name",
    column: null,
    value: (owner) => owner.members.find((member) => member.role === "primary")?.contact.name,
    links: (owner) => {
      const primary = owner.members.find((member) => member.role === "primary");
      return oneLink(primary?.contact.name, page("contact", primary?.contact_hid));
    },
    width: 200,
  },
  { id: "tags", header: "Tags", kind: "tags", value: (owner) => owner.tags.join(", "), width: 160 },
  {
    id: "record_status",
    header: "Record status",
    kind: "choice",
    value: (owner) => optionLabel(RECORD_STATUSES, owner.record_status),
    choices: RECORD_STATUSES,
    width: 140,
  },
  {
    id: "updated_at",
    header: "Changed",
    kind: "timestamp",
    value: (owner) => formatTime(owner.updated_at),
    hide: true,
  },
  {
    id: "hid",
    header: "HID",
    kind: "reference",
    value: (owner) => owner.hid,
    mono: true,
    hide: true,
  },
];

/** The fields of an owner that a form sets. Its people are added on its own page. */
function ownerSpecs(tags: readonly string[], current: Owner | null = null): FieldSpec[] {
  return [
    { name: "label", label: "Label", kind: "text", required: true, maxLength: 200 },
    { name: "organization", label: "Organization", kind: "text", maxLength: 200 },
    {
      name: "is_external",
      label: "Outside the operations team",
      kind: "boolean",
      hint: "An owner outside the team is an exception: give the reason below",
    },
    {
      name: "exception_reason",
      label: "Reason for the exception",
      kind: "longtext",
      maxLength: 10000,
      hint: "Required for an owner outside the operations team. Give it here once: every item and group of this owner shows as an exception, with this reason.",
    },
    { name: "record_status", label: "Record status", kind: "choice", options: SETTABLE_STATUSES },
    {
      name: "tags",
      label: "Tags",
      kind: "set",
      options: [...new Set([...tags, ...(current?.tags ?? [])])].map((label) => ({
        value: label,
        label,
      })),
      hint: TAG_HINT,
    },
  ];
}

/** Owners: who answers for an item. */
export function Owners() {
  useTitle("Owners");
  const { user } = useAuth();
  const goToMade = useGoToMade();
  const [params] = useSearchParams();
  const startFilter = params.get("filter");
  const [adding, setAdding] = useState(false);
  const tags = useTags();
  const specs = useMemo(() => ownerSpecs((tags.data ?? []).map((tag) => tag.label)), [tags.data]);

  return (
    <>
      <h1>Owners</h1>
      {adding && (
        <CreateForm<Schemas["OwnerCreate"], Owner>
          title="New owner"
          specs={specs}
          start={{ record_status: "active" }}
          create={(body) => api.request("post", "/api/v1/owners", { body })}
          onCreated={(owner) =>
            goToMade("Owner", owner.label, `/owners/${encodeURIComponent(owner.hid)}`)
          }
          onCancel={() => setAdding(false)}
          submitLabel="Create owner"
        />
      )}
      {/* 0.9.5: the filter box the other lists have, words among what it takes (P-187). */}
      <DataGrid<Owner>
        key={startFilter ?? ""}
        id="owners"
        noun={["owner", "owners"]}
        entity="owners"
        columns={COLUMNS}
        load={(request, signal) =>
          api.request("get", "/api/v1/owners", { query: queryParams(request), signal })
        }
        rowId={(owner) => owner.hid}
        rowLink={(owner) => `/owners/${encodeURIComponent(owner.hid)}`}
        dimmed={(owner) => owner.record_status !== "active"}
        shortFilter="is_external:eq:true label:prefix:Ops"
        quickFields={["label", "organization"]}
        startFilter={startFilter}
        switches={{ archived: SHOW_RETIRED, drafts: SHOW_DRAFTS }}
      >
        {allows(user.role, "inventory") && !adding && (
          <button type="button" className="t-primary" onClick={() => setAdding(true)}>
            New owner
          </button>
        )}
      </DataGrid>
    </>
  );
}

/** Owners → one owner. */
export function OwnerDetail() {
  const { hid = "" } = useParams();
  const { user } = useAuth();
  const mayEdit = allows(user.role, "inventory");
  const owner = useLoad(`owner ${hid}`, (signal) =>
    api.request("get", "/api/v1/owners/{hid}", { path: { hid }, signal }),
  );
  const [done, setDone] = useState("");
  const record = owner.data;
  useTitle(record ? record.label : "Owner");
  const tags = useTags();
  const specs = useMemo(
    () =>
      ownerSpecs(
        (tags.data ?? []).map((tag) => tag.label),
        record ?? null,
      ),
    [tags.data, record],
  );

  function changed(text: string) {
    setDone(text);
    owner.reload();
  }

  return (
    <>
      <p className="crumbs">
        <Link to="/owners">Owners</Link>
      </p>
      <h1>
        {record ? record.label : "Owner"}
        {record?.is_external && (
          <span className="badge t-badge t-attention" data-testid="owner-external">
            Outside the operations team
          </span>
        )}
        {record && record.record_status !== "active" && (
          <span className="badge t-badge t-attention">
            {optionLabel(RECORD_STATUSES, record.record_status)}
          </span>
        )}
      </h1>
      <Problem error={owner.error} />
      <Problem error={tags.error} />
      <Notice text={done} />
      <Created />
      {owner.loading && !record && <UnderWay words={LOADING} />}
      {record && (
        <>
          <p>
            {/* 0.9.33: of the owner in force, as the lists show it: an item has it from its group,
                or from the item it is in, too (P-397). */}
            <Link to={itemsPath(`effective.owner_hid:eq:${record.hid}`)}>Items of this owner</Link>
          </p>
          <dl className="facts">
            <dt>Label</dt>
            <dd>{record.label}</dd>
            <dt>Organization</dt>
            <dd>{record.organization || <span className="muted">—</span>}</dd>
            <dt>Outside the operations team</dt>
            <dd>{record.is_external ? "Yes" : "No"}</dd>
            <dt>Reason for the exception</dt>
            <dd>
              <span data-testid="owner-reason">
                {record.exception_reason || <span className="muted">—</span>}
              </span>
              {record.is_external && (
                <span className="muted" data-testid="owner-reason-shown">
                  {" "}
                  · every item and group of this owner shows as an exception, with this reason.
                  Change it here only.
                </span>
              )}
            </dd>
            <dt>Tags</dt>
            <dd data-testid="owner-tags">
              {record.tags.join(", ") || <span className="muted">—</span>}
            </dd>
            <dt>Changed</dt>
            <dd>
              <Time at={record.updated_at} />
            </dd>
            <dt>HID</dt>
            <dd className="mono">{record.hid}</dd>
          </dl>
          <People
            owner={record}
            mayEdit={mayEdit && record.record_status !== "retired"}
            onChanged={changed}
            onReload={owner.reload}
          />
          {mayEdit && record.record_status !== "retired" && !tags.loading && (
            <section aria-labelledby="details">
              <h2 id="details">Details</h2>
              <EditForm<Owner, Schemas["OwnerPatch"]>
                key={record.hid}
                specs={specs}
                record={record}
                save={(body) =>
                  api.request("patch", "/api/v1/owners/{hid}", { path: { hid: record.hid }, body })
                }
                onSaved={() => changed(saved("Owner"))}
                onReload={owner.reload}
              />
            </section>
          )}
          {mayEdit && (
            <OwnerStatus
              key={`status ${record.hid}`}
              owner={record}
              onChanged={changed}
              onReload={owner.reload}
            />
          )}
        </>
      )}
    </>
  );
}

interface OwnerStatusProps {
  owner: Owner;
  onChanged: (text: string) => void;
  onReload: () => void;
}

function OwnerStatus({ owner, onChanged, onReload }: OwnerStatusProps) {
  const action = useAction(owner.row_version, owner.hid);

  async function retire() {
    const result = await action.run(() =>
      api.request("post", "/api/v1/owners/{hid}/retire", {
        path: { hid: owner.hid },
        body: { row_version: owner.row_version },
      }),
    );
    if (result.ok) onChanged("Owner retired.");
  }

  async function bringBack() {
    const result = await action.run(() =>
      api.request("patch", "/api/v1/owners/{hid}", {
        path: { hid: owner.hid },
        body: { row_version: owner.row_version, record_status: "active" },
      }),
    );
    if (result.ok) onChanged("Owner brought back.");
  }

  return (
    <section aria-labelledby="retire">
      <h2 id="retire">{owner.record_status === "retired" ? "Retired" : "Retire"}</h2>
      <Problem error={action.error} onReload={onReload} />
      {owner.record_status === "retired" ? (
        <>
          <p>This owner is retired. Items keep it.</p>
          <p className="actions">
            <button type="button" onClick={bringBack} disabled={action.busy}>
              Bring back as active
            </button>
          </p>
        </>
      ) : (
        <>
          <p>A retired owner is no longer offered for items. Items that have it keep it.</p>
          <p className="actions">
            <ConfirmButton
              label="Retire owner"
              title={retireWhat(owner.label)}
              confirmLabel="Retire owner"
              onConfirm={retire}
              disabled={action.busy}
            >
              <p>Items of this owner keep it. The owner can be brought back.</p>
            </ConfirmButton>
          </p>
        </>
      )}
    </section>
  );
}

interface PeopleProps {
  owner: Owner;
  mayEdit: boolean;
  onChanged: (text: string) => void;
  /** Read the owner again, as when someone else has changed one of its people. */
  onReload: () => void;
}

/**
 * The people of an owner, the primary first. An owner may have none; one that has any
 * has exactly one primary. Making another member the primary makes the one that had it
 * an alternate, in the same change, and the primary is not removed while others remain.
 */
function People({ owner, mayEdit, onChanged, onReload }: PeopleProps) {
  // 0.9.27: a person that someone else removed meanwhile is said above the table, and the
  // owner is read again, so that the row goes (P-386).
  const removed = useRemoved(onReload);
  // One action for the rows, as Make primary of one takes it from another: it takes the version
  // of the person pressed, and the refusal stands in the row (P-386 (2)).
  const action = useAction(
    (hid) => owner.members.find((one) => one.hid === hid)?.row_version,
    undefined,
    removed.heard,
  );
  // 0.9.34: the primary stands first, and the alternates are put in order (P-400).
  const people = membersInOrder(owner.members);
  const arrange = useArrange<OwnerMember>({
    lists: [
      { key: "primary", rows: people.filter((member) => member.role === "primary") },
      { key: "alternate", rows: people.filter((member) => member.role !== "primary") },
    ],
    name: (member) => member.contact.name,
    number: (member) => member.priority,
    shares: true,
    send: (_, rows) =>
      api.request("post", "/api/v1/owners/{hid}/members/order", {
        path: { hid: owner.hid },
        body: { rows: rows.map(byPriority) },
      }),
    // What the page said of a change before goes, as the move is said above the table.
    reload: () => onChanged(""),
  });
  const members = arrange.rows;
  // The people come whole with the owner. At first they are in that order, the primary first.
  const sorting = useSorting(members, {
    name: (member) => member.contact.name,
    as: (member) => memberRoleLabel(member.role),
    reached: (member) => contactLine({ ...member.contact, name: "" }),
  });

  async function remove(member: OwnerMember) {
    const result = await action.run(() =>
      api.request("delete", "/api/v1/owners/{hid}/members/{member_hid}", {
        path: { hid: owner.hid, member_hid: member.hid },
      }),
    );
    if (result.ok) {
      onChanged(`${member.contact.name} is no longer one of the people of ${owner.label}.`);
    }
  }

  return (
    <section aria-labelledby="people">
      <h2 id="people">People</h2>
      {/* A removal's refusal: it sends no version. */}
      <Problem error={action.refusal(null)} />
      <Problem error={removed.error} />
      {mayEdit && arrange.notice(sorting)}
      {members.length === 0 ? (
        <p className="muted">No people yet. The first one added is the primary.</p>
      ) : (
        <div className="scroll">
          <table data-testid="owner-people">
            <caption className="visually-hidden">
              The people of {owner.label}, the primary first
            </caption>
            <thead>
              <tr>
                {mayEdit && (
                  <th scope="col" className="arrange-head">
                    Order
                  </th>
                )}
                <SortTh sort={sorting} column="name">
                  Name
                </SortTh>
                <SortTh sort={sorting} column="as">
                  As
                </SortTh>
                <SortTh sort={sorting} column="reached">
                  Reached at
                </SortTh>
                {mayEdit && <th scope="col">Change</th>}
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((member) => (
                <tr
                  key={member.hid}
                  data-role={member.role}
                  data-member={member.hid}
                  className={arrange.className(member)}
                >
                  {mayEdit && <td>{arrange.control(member, sorting.state !== null)}</td>}
                  <th scope="row">
                    <Link to={`/contacts/${encodeURIComponent(member.contact.hid)}`}>
                      {member.contact.name}
                    </Link>
                    {member.contact.record_status !== "active" && (
                      <span className="badge t-badge t-attention">
                        {optionLabel(RECORD_STATUSES, member.contact.record_status)}
                      </span>
                    )}
                  </th>
                  <td data-testid="member-role">{memberRoleLabel(member.role)}</td>
                  <td>
                    {contactLine({ ...member.contact, name: "" }) || (
                      <span className="muted">—</span>
                    )}
                  </td>
                  {mayEdit && (
                    <td className="row-actions">
                      <MakePrimary
                        owner={owner}
                        member={member}
                        action={action}
                        onChanged={onChanged}
                        onReload={onReload}
                      >
                        {mayRemove(member, members) ? (
                          <ConfirmButton
                            label="Remove"
                            title={removeFrom(member.contact.name, owner.label)}
                            confirmLabel="Remove"
                            onConfirm={() => remove(member)}
                            disabled={action.busy}
                          >
                            <p>The contact itself stays, and can be added again.</p>
                          </ConfirmButton>
                        ) : (
                          <span className="muted">
                            The primary stays while there are others: make another the primary
                            first.
                          </span>
                        )}
                      </MakePrimary>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {mayEdit && <AddPerson key={`add ${owner.hid}`} owner={owner} onChanged={onChanged} />}
    </section>
  );
}

/**
 * Make primary, on the row of a member that is not, then what comes after it in the row.
 * 0.9.27: sent with the member's version, so that its stale refusal says so in the row,
 * with Reload, and goes once the owner is read with a newer member (P-386). The button is not
 * disabled while a change of the table is under way, which would take the keyboard off it: a
 * press then is not sent, and says so.
 */
function MakePrimary(props: {
  owner: Owner;
  member: OwnerMember;
  /** The action of the table, which sends one change at a time. */
  action: Action;
  onChanged: (text: string) => void;
  onReload: () => void;
  children: ReactNode;
}) {
  const { owner, member, action, onChanged, onReload, children } = props;

  async function make() {
    const result = await action.run(
      () =>
        api.request("patch", "/api/v1/owners/{hid}/members/{member_hid}", {
          path: { hid: owner.hid, member_hid: member.hid },
          body: { row_version: member.row_version, role: "primary" },
        }),
      { version: member.row_version, hid: member.hid },
    );
    if (result.ok) onChanged(`${member.contact.name} is now the primary of ${owner.label}.`);
  }

  return (
    <>
      {member.role !== "primary" && (
        <button type="button" onClick={make} aria-label={`Make primary: ${member.contact.name}`}>
          Make primary
        </button>
      )}
      {children}
      <Problem error={action.refusal(member.hid)} onReload={onReload} />
    </>
  );
}

/** The form that makes a contact one of the people of an owner. */
function AddPerson({ owner, onChanged }: { owner: Owner; onChanged: (text: string) => void }) {
  const contacts = useContactOptions();
  const [choice, setContact] = useState("");
  const [role, setRole] = useState("");
  const action = useAction();
  const known = ["contact_hid", "role"];
  const refused = fieldErrors(action.error, known).shown;
  const taken = new Set(owner.members.map((member) => member.contact_hid));
  const offered = (contacts.data ?? []).filter((option) => !taken.has(option.value));
  // 0.9.27: a contact chosen that has meanwhile become one of its people is chosen no more,
  // as it is no longer offered (P-384).
  const contact = taken.has(choice) ? "" : choice;
  const first = owner.members.length === 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (contact === "") return;
    const body: Schemas["OwnerMemberAdd"] = {
      contact_hid: contact,
      ...(role === "primary" || role === "alternate" ? { role } : {}),
    };
    const result = await action.run(() =>
      api.request("post", "/api/v1/owners/{hid}/members", { path: { hid: owner.hid }, body }),
    );
    if (!result.ok) return;
    // 0.9.27: the form stays while the owner is read again; once it has done its work it
    // begins again (P-384).
    setContact("");
    setRole("");
    onChanged(
      `${result.value.contact.name} is now ${
        result.value.role === "primary" ? "the primary" : "an alternate"
      } of ${owner.label}.`,
    );
  }

  return (
    <section aria-labelledby="add-person" className="panel t-panel">
      <h3 id="add-person">Add a person</h3>
      <form onSubmit={submit} className="stack" noValidate>
        <Problem error={contacts.error} />
        <Problem error={action.error} shown={known} />
        <div className="fields">
          <SelectField
            label="Contact"
            name="contact_hid"
            value={contact}
            onChange={setContact}
            required
            disabled={action.busy}
            error={refused.contact_hid}
            hint="Make the contact under Contacts, then add it here"
          >
            <option value="">Choose a contact</option>
            {offered.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="As"
            name="role"
            value={first ? "" : role}
            onChange={setRole}
            disabled={action.busy || first}
            error={refused.role}
            hint={
              first
                ? "The first of its people is the primary"
                : "As the primary, it takes the place of the one who is: that one becomes an alternate"
            }
          >
            <option value="">{first ? "The primary" : "An alternate"}</option>
            {!first && <option value="primary">The primary</option>}
          </SelectField>
        </div>
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy || contact === ""}>
            Add person
          </button>
          <Unsaved holds={contact !== ""} saving={action.busy} />
        </p>
      </form>
    </section>
  );
}
