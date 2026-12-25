// The contacts of an agreement and of a contract: the account managers and the support
// contacts, each a contact record named in a role with a priority (D-170, D-183). For
// each role by itself, a contract that names nobody of its own has those its agreement
// names, with that source; one that names anybody has its own, all of them, in place of
// the agreement's. The server resolves that when the record is read: nothing is copied,
// and a change of a contact record shows wherever it is named or had from there. The
// free text of the account manager and the support contact stays beside these.

import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import { byPriority } from "../lib/arrange";
import { agreementPath } from "../lib/contracts";
import { useAction, useRemoved } from "../lib/hooks";
import { optionLabel, RECORD_STATUSES } from "../lib/options";
import { fieldErrors } from "../lib/problems";
import { useSorting } from "../lib/useSorting";
import { NO_CONTACT_CHOSEN, WHOLE_NUMBER } from "../lib/words";
import { useArrange } from "./Arrange";
import { Unsaved } from "./Closing";
import { ConfirmButton } from "./ConfirmButton";
import { ContactField } from "./ContactField";
import { Dash } from "./ContractParts";
import { SelectField, TextField } from "./Field";
import { Problem } from "./Problem";
import { Mail, Numbers } from "./Reach";
import { SortTh } from "./SortTh";

type Naming = Schemas["ContractContactOut"];
type InForce = Schemas["EffectiveContacts"];
type Role = Naming["role"];

/** The two roles, in the order they are shown. */
export const CONTACT_ROLES: ReadonlyArray<{ value: Role; label: string; one: string }> = [
  { value: "account_manager", label: "Account managers", one: "account manager" },
  { value: "support_contact", label: "Support contacts", one: "support contact" },
];

function roleOne(role: Role): string {
  return CONTACT_ROLES.find((one) => one.value === role)?.one ?? role;
}

interface ContractContactsProps {
  of: "agreement" | "contract";
  record: {
    hid: string;
    record_status: string;
    effective: { account_managers: InForce; support_contacts: InForce };
  };
  /** What the record is called: the name of an agreement, the number of a contract. */
  name: string;
  /** For a contract: the agreement it is in, which it has the contacts of a role from. */
  agreement?: { hid: string; name: string } | null;
  mayEdit: boolean;
  onChanged: (text: string) => void;
  /** Read the record again, as when someone else has changed one of its namings. */
  onReload: () => void;
}

/** One contact in force, with its role and where it came from. */
interface Row {
  role: Role;
  naming: Naming;
  source: InForce["source"];
}

/** The account managers and support contacts in force, own or from the agreement. */
export function ContractContacts(props: ContractContactsProps) {
  const { of, record, name, agreement = null, mayEdit, onChanged, onReload } = props;
  // 0.9.27: a contact that someone else removed from it meanwhile is said above the table, and
  // the record is read again, so that the row goes (P-386).
  const removed = useRemoved(onReload);
  const removing = useAction(undefined, undefined, removed.heard);
  const lists: Record<Role, InForce> = {
    account_manager: record.effective.account_managers,
    support_contact: record.effective.support_contacts,
  };
  // 0.9.34: those of its own are put in order here, those of its agreement there (P-400).
  const arrange = useArrange<Naming>({
    lists: CONTACT_ROLES.map(({ value }) => ({
      key: value,
      rows: lists[value].source === "own" ? lists[value].value : [],
    })),
    name: (naming) => `${naming.contact.name} as ${roleOne(naming.role)}`,
    number: (naming) => naming.priority,
    shares: true,
    send: (key, order) => {
      const path = { hid: record.hid };
      const role = key === "account_manager" ? "account_manager" : "support_contact";
      const body = { role, rows: order.map(byPriority) } as const;
      return of === "agreement"
        ? api.request("post", "/api/v1/agreements/{hid}/contacts/order", { path, body })
        : api.request("post", "/api/v1/contracts/{hid}/contacts/order", { path, body });
    },
    // What the page said of a change before goes, as the move is said above the table.
    reload: () => onChanged(""),
  });
  const rows: Row[] = CONTACT_ROLES.flatMap(({ value }) => {
    const { source } = lists[value];
    const namings =
      source === "own" ? arrange.rows.filter((one) => one.role === value) : lists[value].value;
    return namings.map((naming) => ({ role: value, naming, source }));
  });
  // By role and priority at first, as the server lists them, until a header is pressed.
  const sorting = useSorting(rows, {
    role: (row) => roleOne(row.role),
    contact: (row) => row.naming.contact.name,
    organization: (row) => row.naming.contact.organization,
    email: (row) => row.naming.contact.email,
    phone: (row) => row.naming.contact.phone,
    priority: (row) => row.naming.priority,
    source: (row) => row.source,
  });
  const open = mayEdit && record.record_status !== "retired";
  const sorted = sorting.state !== null;

  async function remove(naming: Naming) {
    const who = naming.contact.name;
    const result = await removing.run(() =>
      of === "agreement"
        ? api.request("delete", "/api/v1/agreements/{hid}/contacts/{link_hid}", {
            path: { hid: record.hid, link_hid: naming.hid },
          })
        : api.request("delete", "/api/v1/contracts/{hid}/contacts/{link_hid}", {
            path: { hid: record.hid, link_hid: naming.hid },
          }),
    );
    if (result.ok) onChanged(`${who} is no longer ${roleOne(naming.role)} of ${name}.`);
  }

  return (
    <section aria-labelledby="contract-contacts" data-testid="contract-contacts">
      <h2 id="contract-contacts">Account managers and support contacts</h2>
      <p className="hint">
        {of === "contract"
          ? agreement
            ? `Each role is taken by itself. Where ${name} names nobody of its own in a role, it has those ${agreement.name} names, shown lighter. Where it names anybody, it has all its own, in place of the agreement's. Each is a contact record as it is now. The free text of the account manager and the support contact above stays beside these.`
            : `The contact records ${name} names in each role, as they are now. Put into an agreement, it has the agreement's in a role where it names nobody of its own. The free text above stays beside these.`
          : `The contact records ${name} names in each role, as they are now. A contract in it that names nobody of its own in a role has these. The free text above stays beside these.`}
      </p>
      <ul className="plain-list" data-testid="contact-sources">
        {CONTACT_ROLES.map(({ value, label }) => (
          <li key={value} data-role={value} data-source={lists[value].source}>
            <strong>{label}:</strong> <SourceText list={lists[value]} agreement={agreement} />
          </li>
        ))}
      </ul>
      <Problem error={removing.error} />
      <Problem error={removed.error} />
      {open && arrange.notice(sorting)}
      {rows.length > 0 && (
        <div className="scroll">
          <table data-testid="contacts-in-force">
            <caption className="visually-hidden">
              The account managers and support contacts in force for {name}, each with where it came
              from
            </caption>
            <thead>
              <tr>
                {open && (
                  <th scope="col" className="arrange-head">
                    Order
                  </th>
                )}
                <SortTh sort={sorting} column="role">
                  Role
                </SortTh>
                <SortTh sort={sorting} column="contact">
                  Contact
                </SortTh>
                <SortTh sort={sorting} column="organization">
                  Organization
                </SortTh>
                <SortTh sort={sorting} column="email">
                  Email
                </SortTh>
                <SortTh sort={sorting} column="phone">
                  Telephone
                </SortTh>
                <SortTh sort={sorting} column="priority" className="number">
                  Priority
                </SortTh>
                <SortTh sort={sorting} column="source">
                  Source
                </SortTh>
                {open && <th scope="col">Change</th>}
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map(({ role, naming, source }) => {
                const inherited = source === "agreement";
                const contact = naming.contact;
                return (
                  <tr
                    key={naming.hid}
                    data-role={role}
                    data-contact={contact.name}
                    data-source={source}
                    className={inherited ? "inherited" : arrange.className(naming)}
                  >
                    {open && <td>{!inherited && arrange.control(naming, sorted)}</td>}
                    <td>{roleOne(role)}</td>
                    <th scope="row">
                      <Link
                        to={`/contacts/${encodeURIComponent(contact.hid)}`}
                        {...(inherited ? { className: "link-inherited" } : {})}
                      >
                        {contact.name}
                      </Link>
                      {contact.record_status !== "active" && (
                        <span className="badge t-badge t-attention" data-mark="contact-status">
                          {optionLabel(RECORD_STATUSES, contact.record_status)}
                        </span>
                      )}
                    </th>
                    <td>{contact.organization || <Dash />}</td>
                    <td data-testid="contact-email">
                      {contact.email ? <Mail address={contact.email} /> : <Dash />}
                    </td>
                    <td data-testid="contact-phone">
                      <Numbers contact={contact} />
                    </td>
                    <td className="number" data-testid="priority">
                      {naming.priority}
                    </td>
                    <td data-testid="contact-source">
                      {inherited ? (
                        <>
                          Inherited from{" "}
                          {agreement ? (
                            <Link className="value-link" to={agreementPath(agreement.hid)}>
                              {agreement.name}
                            </Link>
                          ) : (
                            "its agreement"
                          )}
                        </>
                      ) : (
                        "Named here"
                      )}
                    </td>
                    {open && (
                      <td className="row-actions">
                        {inherited ? (
                          <span className="muted">Changed on the agreement</span>
                        ) : (
                          <ConfirmButton
                            label="Remove"
                            title={`Remove ${contact.name} as ${roleOne(role)} of ${name}?`}
                            confirmLabel="Remove the naming"
                            onConfirm={() => remove(naming)}
                            disabled={removing.busy}
                          >
                            <p>
                              The contact record itself stays.
                              {of === "contract" && agreement
                                ? ` If ${name} names nobody else in this role, it takes those of ${agreement.name} again.`
                                : ""}
                            </p>
                          </ConfirmButton>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {open && <NameContact of={of} recordHid={record.hid} name={name} onChanged={onChanged} />}
    </section>
  );
}

/** Where the contacts of a role came from, as a few words. */
function SourceText({
  list,
  agreement,
}: {
  list: InForce;
  agreement: { hid: string; name: string } | null;
}) {
  const count = list.value.length;
  if (list.source === "none" || count === 0) return <span className="muted">nobody named</span>;
  if (list.source === "agreement") {
    return (
      <span className="inherited">
        {count} from{" "}
        {agreement ? (
          <Link to={agreementPath(agreement.hid)}>{agreement.name}</Link>
        ) : (
          "its agreement"
        )}
        , which it names nobody in place of
      </span>
    );
  }
  return <span>{count} named here</span>;
}

/** Name a contact record for the agreement or the contract, in a role, with a priority. */
function NameContact(props: {
  of: "agreement" | "contract";
  recordHid: string;
  name: string;
  onChanged: (text: string) => void;
}) {
  const { of, recordHid, name, onChanged } = props;
  const [contact, setContact] = useState("");
  const [role, setRole] = useState<Role | "">("");
  const [priority, setPriority] = useState("");
  const action = useAction();
  const known = ["contact_hid", "role", "priority"];
  const refused = fieldErrors(action.error, known).shown;
  const typed = priority.trim();
  const order = /^\d{1,4}$/.test(typed) ? Number.parseInt(typed, 10) : null;
  const ready = contact !== "" && role !== "" && (typed === "" || order !== null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    const body: Schemas["ContractContactAdd"] = {
      contact_hid: contact,
      role,
      ...(order === null ? {} : { priority: order }),
    };
    const path = { hid: recordHid };
    const result = await action.run(() =>
      of === "agreement"
        ? api.request("post", "/api/v1/agreements/{hid}/contacts", { path, body })
        : api.request("post", "/api/v1/contracts/{hid}/contacts", { path, body }),
    );
    if (!result.ok) return;
    onChanged(`${result.value.contact.name} is now named as ${roleOne(role)} of ${name}.`);
    setContact("");
    setPriority("");
  }

  return (
    <section aria-labelledby="name-contact" className="panel t-panel">
      <h3 id="name-contact">Name a contact</h3>
      <form onSubmit={submit} className="stack" noValidate>
        <Problem error={action.error} shown={known} />
        <div className="fields">
          <ContactField
            label="Contact"
            name="contact_hid"
            value={contact}
            onChange={setContact}
            blank={NO_CONTACT_CHOSEN}
            disabled={action.busy}
            error={refused.contact_hid}
            hint="A contact record from Contacts. A retired one is not offered."
          />
          <SelectField
            label="Role"
            name="role"
            value={role}
            onChange={(next) =>
              setRole(CONTACT_ROLES.find((one) => one.value === next)?.value ?? "")
            }
            required
            disabled={action.busy}
            error={refused.role}
          >
            <option value="">Choose a role</option>
            {CONTACT_ROLES.map((one) => (
              <option key={one.value} value={one.value}>
                {one.one.charAt(0).toUpperCase() + one.one.slice(1)}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Priority"
            name="priority"
            value={priority}
            onChange={setPriority}
            inputMode="numeric"
            maxLength={4}
            autoComplete="off"
            disabled={action.busy}
            error={refused.priority ?? (typed !== "" && order === null ? WHOLE_NUMBER : undefined)}
            hint="1 is listed first. Left blank, after the last one of the role."
          />
        </div>
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy || !ready}>
            Name the contact
          </button>
          <Unsaved holds={contact !== "" || typed !== ""} saving={action.busy} />
        </p>
      </form>
    </section>
  );
}
