// The contacts of a circuit and of a carrier (P-149, P-402). A vendor names its account team
// and its support desk once. A circuit has those of its primary carrier, for each role
// by itself, unless it names its own of that role, which then stand in place of the
// carrier's, all of them. The site contacts of a side are those of its location, each
// role resolved for the location as the contacts of a place resolve, with the level each
// came from, unless the circuit names its own for that side and role. The server works
// that out when the circuit is read: nothing is copied, and a change of a contact record
// shows wherever it is named or had from there.

import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import { byPriority } from "../lib/arrange";
import { type ContactRow, contactFor, contactRole, contactRows } from "../lib/circuitPage";
import {
  CARRIER_CONTACT_ROLES,
  type CarrierContacts,
  type CarrierRole,
  type Circuit,
  CONTACT_ROLE_LIST,
  carrierRoleOne,
  carrierSourceText,
  SIDES,
  type Side,
  sideLabel,
  sideOf,
} from "../lib/circuits";
import { useAction, useRemoved } from "../lib/hooks";
import { choiceOptions, optionLabel, RECORD_STATUSES } from "../lib/options";
import { fieldErrors } from "../lib/problems";
import { useSorting } from "../lib/useSorting";
import { NO_CONTACT_CHOSEN, removeFrom, WHOLE_NUMBER } from "../lib/words";
import { type OrderedList, useArrange } from "./Arrange";
import { Dash } from "./CircuitParts";
import { CloseButton, Unsaved } from "./Closing";
import { ConfirmButton } from "./ConfirmButton";
import { ContactField } from "./ContactField";
import { SelectField, TextField } from "./Field";
import { OpenedForm, OpensForms } from "./ItemForms";
import { Problem } from "./Problem";
import { Mail, Numbers } from "./Reach";
import { SortTh } from "./SortTh";

type Choice = Schemas["ChoiceOut"];
type Naming = Schemas["CircuitContactOut"];
type VendorNaming = Schemas["VendorContactOut"];

/** The cells of one contact: the contact record as it is now, its numbers and its address. */
function ContactCells({
  contact,
  inherited,
}: {
  contact: Schemas["ContactRef"];
  inherited: boolean;
}) {
  const { hid, name, organization, email, record_status: status } = contact;
  return (
    <>
      <th scope="row">
        <Link
          to={`/contacts/${encodeURIComponent(hid)}`}
          {...(inherited ? { className: "link-inherited" } : {})}
        >
          {name}
        </Link>
        {status !== "active" && (
          <span className="badge t-badge t-attention" data-mark="contact-status">
            {optionLabel(RECORD_STATUSES, status)}
          </span>
        )}
      </th>
      <td>{organization || <Dash />}</td>
      <td data-testid="contact-phone">
        <Numbers contact={contact} />
      </td>
      <td data-testid="contact-email">{email ? <Mail address={email} /> : <Dash />}</td>
    </>
  );
}

/** Whole numbers only, for a priority: null for none, or for what is no number. */
function priorityOf(typed: string): number | null {
  const text = typed.trim();
  return /^\d{1,4}$/.test(text) ? Number.parseInt(text, 10) : null;
}

/** The namings by role, and by side, each list in the order the server has it. */
function byRole<T>(namings: readonly T[], keyOf: (naming: T) => string): OrderedList<T>[] {
  const lists = new Map<string, T[]>();
  for (const naming of namings) {
    const key = keyOf(naming);
    lists.set(key, [...(lists.get(key) ?? []), naming]);
  }
  return [...lists].map(([key, rows]) => ({ key, rows }));
}

interface CircuitContactsProps {
  circuit: Circuit;
  choices: readonly Choice[] | undefined;
  mayEdit: boolean;
  onChanged: (text: string) => void;
  /** Read the circuit again, as when someone else has changed one of its namings. */
  onReload: () => void;
}

/**
 * The contacts of a circuit in force, in one table (P-402): the carrier's support desk and
 * account team, and the site contacts of each side by role, each with where it came from. Those
 * that the circuit names of its own are put in order and removed in their rows.
 */
export function CircuitContacts(props: CircuitContactsProps) {
  const { circuit, choices, mayEdit, onChanged, onReload } = props;
  // 0.9.27: a contact that someone else removed from it meanwhile is said above the table, and
  // the circuit is read again, so that the row goes (P-386).
  const removed = useRemoved(onReload);
  const removing = useAction(undefined, undefined, removed.heard);
  // 0.9.34: those that the circuit names of its own are put in order here, inside each role and
  // side. An inherited one is put in order where it is named (P-400).
  const lists = byRole(circuit.contacts ?? [], (naming) => `${naming.side ?? ""} ${naming.role}`);
  const arrange = useArrange<Naming>({
    lists,
    name: (naming) => {
      const role = contactRole(naming.side, naming.role, choices).toLowerCase();
      const as = `${naming.contact.name} as ${role}`;
      return naming.side === null ? as : `${as}, ${sideLabel(naming.side)}`;
    },
    number: (naming) => naming.priority,
    shares: true,
    send: (key, order) => {
      const space = key.indexOf(" ");
      const side = key.slice(0, space);
      return api.request("post", "/api/v1/circuits/{hid}/contacts/order", {
        path: { hid: circuit.hid },
        body: {
          side: side === "a" || side === "z" ? side : null,
          role: key.slice(space + 1),
          rows: order.map(byPriority),
        },
      });
    },
    // What the page said of a change before goes, as the move is said above the table.
    reload: () => onChanged(""),
  });
  const rows = contactRows({ ...circuit, contacts: arrange.rows }, choices);
  const sorting = useSorting(rows, {
    for: (row) => contactFor(row.side),
    role: (row) => row.roleText,
    contact: (row) => row.naming.contact.name,
    organization: (row) => row.naming.contact.organization,
    phone: (row) => row.naming.contact.phone ?? row.naming.contact.phone2,
    email: (row) => row.naming.contact.email,
    priority: (row) => row.naming.priority,
    source: (row) => row.from,
  });
  const changes = mayEdit && rows.some((row) => row.own !== null);
  // The control has a column only where the circuit names two in one role.
  const orders = mayEdit && lists.some((list) => list.rows.length > 1);

  async function remove(row: ContactRow, naming: Naming) {
    const result = await removing.run(() =>
      api.request("delete", "/api/v1/circuits/{hid}/contacts/{link_hid}", {
        path: { hid: circuit.hid, link_hid: naming.hid },
      }),
    );
    if (result.ok) {
      onChanged(
        `${naming.contact.name} is no longer ${row.roleText.toLowerCase()} of ${circuit.name}.`,
      );
    }
  }

  return (
    <section aria-labelledby="circuit-contacts" data-testid="circuit-contacts">
      <h2 id="circuit-contacts">Contacts</h2>
      <Problem error={removing.error} />
      <Problem error={removed.error} />
      {orders && arrange.notice(sorting)}
      {rows.length === 0 ? (
        <p className="muted">No contact on record, here, at the carrier or at a side.</p>
      ) : (
        <div className="scroll">
          <table className="contacts-in-force" data-testid="contacts-in-force">
            <caption className="visually-hidden">
              The contacts in force for {circuit.name}, of the carrier and of each side, each with
              where it came from
            </caption>
            <thead>
              <tr>
                {orders && (
                  <th scope="col" className="arrange-head">
                    Order
                  </th>
                )}
                <SortTh sort={sorting} column="for">
                  For
                </SortTh>
                <SortTh sort={sorting} column="role">
                  Role
                </SortTh>
                <SortTh sort={sorting} column="contact">
                  Contact
                </SortTh>
                <SortTh sort={sorting} column="organization">
                  Organization
                </SortTh>
                <SortTh sort={sorting} column="phone">
                  Telephone
                </SortTh>
                <SortTh sort={sorting} column="email">
                  Email
                </SortTh>
                <SortTh sort={sorting} column="priority" className="number">
                  Priority
                </SortTh>
                <SortTh sort={sorting} column="source">
                  Source
                </SortTh>
                {changes && <th scope="col">Change</th>}
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((row) => {
                const { naming, own } = row;
                const inherited = row.source !== "own";
                return (
                  <tr
                    key={`${row.side} ${row.role} ${naming.hid}`}
                    data-for={row.side ?? "carrier"}
                    data-role={row.role}
                    data-contact={naming.contact.name}
                    data-source={row.source}
                    className={own ? arrange.className(own) : inherited ? "inherited" : undefined}
                  >
                    {orders && <td>{own && arrange.control(own, sorting.state !== null)}</td>}
                    <td className="nowrap">{contactFor(row.side)}</td>
                    <td>{row.roleText}</td>
                    <ContactCells contact={naming.contact} inherited={inherited} />
                    <td className="number">{naming.priority}</td>
                    <td data-testid="contact-source">
                      {row.fromPath ? (
                        <Link className="value-link" to={row.fromPath}>
                          {row.from}
                        </Link>
                      ) : (
                        row.from
                      )}
                    </td>
                    {changes && (
                      <td className="row-actions">
                        {own && (
                          <ConfirmButton
                            label="Remove"
                            title={removeFrom(naming.contact.name, circuit.name)}
                            confirmLabel="Remove the naming"
                            onConfirm={() => remove(row, own)}
                            disabled={removing.busy}
                          >
                            <p>
                              The contact record itself stays. Should the circuit name nobody left
                              in this role, it has the carrier&apos;s, or the location&apos;s,
                              again.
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
      <WhereTheyComeFrom circuit={circuit} />
      {mayEdit && (
        <>
          <OpensForms of={[["contact", "Name a contact"]]} />
          <OpenedForm name="contact" id="name-circuit-contact" title="Name a contact">
            <NameCircuitContact circuit={circuit} choices={choices} onChanged={onChanged} />
          </OpenedForm>
        </>
      )}
    </section>
  );
}

/** How the contacts of a circuit are found, for who asks why one is there or is not. */
function WhereTheyComeFrom({ circuit }: { circuit: Circuit }) {
  const lists: Record<CarrierRole, CarrierContacts | null | undefined> = {
    account_manager: circuit.effective.account_managers,
    support_contact: circuit.effective.support_contacts,
  };
  const carrier = circuit.carrier?.name ?? null;
  return (
    <details className="where-from" data-testid="contact-sources">
      <summary>Where these come from</summary>
      <p className="hint">
        Each role is taken by itself, and what is inherited is shown lighter. The carrier&apos;s
        contacts are those that the circuit&apos;s primary carrier names. Those of a side are its
        location&apos;s, with the level they came from. Where the circuit names a contact of its own
        for a role, its own stand in place of all the others in that role. The number and the
        address of a support desk are those of its contact record.
      </p>
      <ul className="plain-list">
        {CARRIER_CONTACT_ROLES.map(({ value, label }) => {
          const list = lists[value] ?? { value: [], source: "none" as const, source_hid: null };
          return (
            <li key={value} data-role={value} data-source={list.source}>
              <strong>{label}:</strong> {carrierSourceText(list, carrier)}
            </li>
          );
        })}
        {SIDES.map(({ value, label }) => {
          const { at } = sideOf(circuit, value);
          const roles = circuit.effective.site_contacts?.[value] ?? [];
          return (
            <li key={value} data-side={value}>
              <strong>{label}:</strong>{" "}
              {at
                ? roles.length > 0
                  ? `as its location, ${at.path}, has them`
                  : `no site contact, here or at its location, ${at.path}`
                : "no location, so it has only the contacts the circuit names for it"}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/**
 * Name a contact for the circuit: with no side, one of the carrier's two roles, in place
 * of the carrier's; with a side, a role of the contact_role list, in place of what the
 * location gives that side.
 */
function NameCircuitContact(props: {
  circuit: Circuit;
  choices: readonly Choice[] | undefined;
  onChanged: (text: string) => void;
}) {
  const { circuit, choices, onChanged } = props;
  const [contact, setContact] = useState("");
  const [side, setSide] = useState<"" | Side>("");
  const [role, setRole] = useState("");
  // The side and the role of the one named last stay for the next: they are nothing to save.
  const [kept, setKept] = useState({ side: "", role: "" });
  const [priority, setPriority] = useState("");
  const action = useAction();
  const known = ["contact_hid", "side", "role", "priority"];
  const refused = fieldErrors(action.error, known).shown;
  const order = priorityOf(priority);
  const badPriority = priority.trim() !== "" && order === null;
  const ready = contact !== "" && role !== "" && !badPriority;
  const roles =
    side === ""
      ? CARRIER_CONTACT_ROLES.map((one) => ({
          value: one.value,
          label: one.one.charAt(0).toUpperCase() + one.one.slice(1),
        }))
      : choiceOptions(choices, CONTACT_ROLE_LIST);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    const body: Schemas["CircuitContactAdd"] = {
      contact_hid: contact,
      role,
      side: side === "" ? null : side,
      ...(order === null ? {} : { priority: order }),
    };
    const result = await action.run(() =>
      api.request("post", "/api/v1/circuits/{hid}/contacts", { path: { hid: circuit.hid }, body }),
    );
    if (!result.ok) return;
    onChanged(
      `${result.value.contact.name} is now named as ${contactRole(result.value.side, result.value.role, choices).toLowerCase()} of ${circuit.name}.`,
    );
    setKept({ side, role });
    setContact("");
    setPriority("");
  }

  return (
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
          hint="A contact record, made under Contacts. A retired one is not offered."
        />
        <SelectField
          label="For"
          name="side"
          value={side}
          onChange={(next) => {
            setSide(next === "a" || next === "z" ? next : "");
            setRole("");
          }}
          disabled={action.busy}
          error={refused.side}
        >
          <option value="">The carrier: its account team or support desk</option>
          {SIDES.map((one) => (
            <option key={one.value} value={one.value}>
              A site contact of the {one.label}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Role"
          name="role"
          value={role}
          onChange={setRole}
          required
          disabled={action.busy}
          error={refused.role}
        >
          <option value="">Choose a role</option>
          {roles.map((one) => (
            <option key={one.value} value={one.value}>
              {one.label}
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
          error={refused.priority ?? (badPriority ? WHOLE_NUMBER : undefined)}
          hint="1 is listed first. Left blank, after the last one of the side and role."
        />
      </div>
      <p className="actions">
        <button type="submit" className="t-primary" disabled={action.busy || !ready}>
          Name the contact
        </button>
        <CloseButton />
        <Unsaved
          holds={
            contact !== "" || priority.trim() !== "" || side !== kept.side || role !== kept.role
          }
          saving={action.busy}
        />
      </p>
    </form>
  );
}

// --- the contacts of a vendor ----------------------------------------------------------

interface VendorContactsProps {
  vendor: { hid: string; name: string; contacts: readonly VendorNaming[] };
  mayEdit: boolean;
  onChanged: (text: string) => void;
  /** Read the vendor again, as when someone else has changed one of its namings. */
  onReload: () => void;
}

/**
 * The account team and the support desk of a vendor, named once, on the vendor: each
 * circuit of the carrier that names nobody of its own in a role has these (P-149).
 */
export function VendorContacts({ vendor, mayEdit, onChanged, onReload }: VendorContactsProps) {
  // 0.9.27: a contact that someone else removed from it meanwhile is said above the table, and
  // the vendor is read again, so that the row goes (P-386).
  const removed = useRemoved(onReload);
  const removing = useAction(undefined, undefined, removed.heard);
  const arrange = useArrange<VendorNaming>({
    lists: byRole(vendor.contacts, (naming) => naming.role),
    name: (naming) => `${naming.contact.name} as ${carrierRoleOne(naming.role)}`,
    number: (naming) => naming.priority,
    shares: true,
    send: (key, rows) =>
      api.request("post", "/api/v1/vendors/{hid}/contacts/order", {
        path: { hid: vendor.hid },
        body: {
          role: key === "account_manager" ? "account_manager" : "support_contact",
          rows: rows.map(byPriority),
        },
      }),
    // What the page said of a change before goes, as the move is said above the table.
    reload: () => onChanged(""),
  });
  const sorting = useSorting(arrange.rows, {
    role: (naming) => carrierRoleOne(naming.role),
    contact: (naming) => naming.contact.name,
    organization: (naming) => naming.contact.organization,
    email: (naming) => naming.contact.email,
    phone: (naming) => naming.contact.phone,
    priority: (naming) => naming.priority,
  });

  async function remove(naming: VendorNaming) {
    const result = await removing.run(() =>
      api.request("delete", "/api/v1/vendors/{hid}/contacts/{link_hid}", {
        path: { hid: vendor.hid, link_hid: naming.hid },
      }),
    );
    if (result.ok) {
      onChanged(
        `${naming.contact.name} is no longer ${carrierRoleOne(naming.role)} of ${vendor.name}.`,
      );
    }
  }

  return (
    <section aria-labelledby="vendor-contacts" data-testid="vendor-contacts">
      <h2 id="vendor-contacts">Account team and support desk</h2>
      <p className="hint">
        Named once, here: each circuit of this carrier has them, for each role by itself, unless it
        names its own. Nothing is copied, so a new telephone number of a contact shows on every
        circuit at once.
      </p>
      <Problem error={removing.error} />
      <Problem error={removed.error} />
      {mayEdit && arrange.notice(sorting)}
      {vendor.contacts.length === 0 ? (
        <p className="muted">Nobody named.</p>
      ) : (
        <div className="scroll">
          <table>
            <caption className="visually-hidden">The contacts {vendor.name} names</caption>
            <thead>
              <tr>
                {mayEdit && (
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
                <SortTh sort={sorting} column="phone">
                  Telephone
                </SortTh>
                <SortTh sort={sorting} column="email">
                  Email
                </SortTh>
                <SortTh sort={sorting} column="priority" className="number">
                  Priority
                </SortTh>
                {mayEdit && <th scope="col">Change</th>}
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((naming) => (
                <tr
                  key={naming.hid}
                  data-role={naming.role}
                  data-contact={naming.contact.name}
                  className={arrange.className(naming)}
                >
                  {mayEdit && <td>{arrange.control(naming, sorting.state !== null)}</td>}
                  <td>{carrierRoleOne(naming.role)}</td>
                  <ContactCells contact={naming.contact} inherited={false} />
                  <td className="number">{naming.priority}</td>
                  {mayEdit && (
                    <td className="row-actions">
                      <ConfirmButton
                        label="Remove"
                        title={`Remove ${naming.contact.name} as ${carrierRoleOne(naming.role)} of ${vendor.name}?`}
                        confirmLabel="Remove the naming"
                        onConfirm={() => remove(naming)}
                        disabled={removing.busy}
                      >
                        <p>
                          The contact record itself stays. A circuit of this carrier that names
                          nobody of its own in this role no longer has this contact.
                        </p>
                      </ConfirmButton>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {mayEdit && <NameVendorContact vendor={vendor} onChanged={onChanged} />}
    </section>
  );
}

/** Name a contact record for a vendor: its account team or its support desk. */
function NameVendorContact(props: {
  vendor: { hid: string; name: string };
  onChanged: (text: string) => void;
}) {
  const { vendor, onChanged } = props;
  const [contact, setContact] = useState("");
  const [role, setRole] = useState<CarrierRole | "">("");
  const [priority, setPriority] = useState("");
  const action = useAction();
  const known = ["contact_hid", "role", "priority"];
  const refused = fieldErrors(action.error, known).shown;
  const order = priorityOf(priority);
  const badPriority = priority.trim() !== "" && order === null;
  const ready = contact !== "" && role !== "" && !badPriority;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    const body: Schemas["VendorContactAdd"] = {
      contact_hid: contact,
      role,
      ...(order === null ? {} : { priority: order }),
    };
    const result = await action.run(() =>
      api.request("post", "/api/v1/vendors/{hid}/contacts", { path: { hid: vendor.hid }, body }),
    );
    if (!result.ok) return;
    onChanged(
      `${result.value.contact.name} is now named as ${carrierRoleOne(role)} of ${vendor.name}.`,
    );
    setContact("");
    setPriority("");
  }

  return (
    <section aria-labelledby="name-vendor-contact" className="panel t-panel">
      <h3 id="name-vendor-contact">Name a contact</h3>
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
            hint="A contact record, made under Contacts. A retired one is not offered."
          />
          <SelectField
            label="Role"
            name="role"
            value={role}
            onChange={(next) =>
              setRole(CARRIER_CONTACT_ROLES.find((one) => one.value === next)?.value ?? "")
            }
            required
            disabled={action.busy}
            error={refused.role}
          >
            <option value="">Choose a role</option>
            {CARRIER_CONTACT_ROLES.map((one) => (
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
            error={refused.priority ?? (badPriority ? WHOLE_NUMBER : undefined)}
            hint="1 is listed first. Left blank, after the last one of the role."
          />
        </div>
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy || !ready}>
            Name the contact
          </button>
          <Unsaved holds={contact !== "" || priority.trim() !== ""} saving={action.busy} />
        </p>
      </form>
    </section>
  );
}
