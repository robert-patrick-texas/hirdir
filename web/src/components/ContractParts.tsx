// What the pages of agreements and of contracts share: their second row of navigation,
// the fields of their forms, and how a value that a contract has from its agreement is
// shown. What is inherited is lighter and marked "Inherited", with the agreement it came
// from; what is the contract's own where the agreement has one too is marked "Overrides",
// with what it overrides.

import type { ReactNode } from "react";
import { Link, NavLink, useMatch } from "react-router";
import {
  type Agreement,
  agreementHint,
  agreementPath,
  CONTRACT_STATUSES,
  type Contract,
  type InForce,
  LAPSED_NOTE,
  nextTermText,
  RENEWAL_PENDING,
  RENEWAL_PENDING_NOTE,
} from "../lib/contracts";
import { optionLabel, RECORD_STATUSES, SETTABLE_STATUSES } from "../lib/options";
import type { FieldSpec, Option } from "../lib/patch";

/** The second row of navigation on the pages of contracts and of agreements. */
export function ContractsNav() {
  // The page of one contract is a page of Contracts; the renewals have a link of their own.
  const renewals = useMatch("/contracts/renewals") !== null;
  return (
    <nav className="sub" aria-label="Contracts">
      <ul>
        <li>
          <NavLink to="/contracts" end={renewals}>
            Contracts
          </NavLink>
        </li>
        <li>
          <NavLink to="/agreements">Support agreements</NavLink>
        </li>
        <li>
          <NavLink to="/contracts/renewals">Renewals</NavLink>
        </li>
        <li>
          <NavLink to="/reports/coverage">Gaps and expiries: the coverage report</NavLink>
        </li>
      </ul>
    </nav>
  );
}

export function Dash() {
  return <span className="muted">—</span>;
}

interface StatusMarksProps {
  record: Pick<Contract, "status" | "lapsed" | "next_term" | "record_status"> &
    Partial<Pick<Contract, "ends_with_term">>;
  /** Say the status also where it is Active: beside the name of a page. */
  always?: boolean;
}

/**
 * How a contract or an agreement stands, as marks beside its name: its status where
 * that is not Active, that it has lapsed, that its renewal is pending, that a term is
 * still to begin, and its record status where that is not active.
 */
export function StatusMarks({ record, always = false }: StatusMarksProps) {
  const pending = record.status === RENEWAL_PENDING;
  return (
    <>
      {!pending && (always || record.status !== "active") && (
        <span className="badge t-badge" data-mark="status">
          {optionLabel(CONTRACT_STATUSES, record.status)}
        </span>
      )}
      {record.ends_with_term === true && <EndsWithTermMark contract={record} />}
      {pending && (
        <span
          className="badge t-badge t-attention"
          data-mark="renewal-pending"
          title={RENEWAL_PENDING_NOTE}
        >
          Renewal pending
        </span>
      )}
      {record.lapsed && (
        <span className="badge t-badge t-attention" data-mark="lapsed" title={LAPSED_NOTE}>
          Lapsed
        </span>
      )}
      {record.next_term && (
        <span
          className="badge t-badge"
          data-mark="next-term"
          title={nextTermText(record.next_term)}
        >
          Renewed from {record.next_term.starts_on}
        </span>
      )}
      {record.record_status !== "active" && (
        <span className="badge t-badge t-attention" data-mark="record-status">
          {optionLabel(RECORD_STATUSES, record.record_status)}
        </span>
      )}
    </>
  );
}

/** What the team's note not to renew does (D-180), as its mark and its form say it. */
const NOTE_DOES =
  "The team's own note, as when a site closes. Procurement or the vendor may not know of it. It changes no date, status or coverage, and the contract is not lapsed. The worklist lists the contract with what is let go, also after its period, until someone sets it to expired or retires it. It stays through a renewal.";

/** What is said of a contract the team marked not to renew (D-180). */
export const ENDS_WITH_TERM_NOTE = `Marked not to renew. ${NOTE_DOES} It goes when someone removes the mark or the contract leaves its agreement.`;

/** The mark of a contract that the team marked not to renew. Nothing for any other. */
export function EndsWithTermMark({
  contract,
}: {
  contract: Partial<Pick<Contract, "ends_with_term">>;
}) {
  if (contract.ends_with_term !== true) return null;
  return (
    <span className="badge t-badge" data-mark="ends-with-term" title={ENDS_WITH_TERM_NOTE}>
      Not to be renewed
    </span>
  );
}

/** Free text of several lines, such as whom to call for support, with its lines kept. */
export function Lines({ text }: { text: string | null | undefined }) {
  return text ? <span className="lines">{text}</span> : <Dash />;
}

/**
 * Where support is reached online, as a link when it is an address of the web: it opens
 * in a tab of its own, and tells the other site nothing of this one.
 */
export function SupportLink({ url }: { url: string | null | undefined }) {
  if (!url) return <Dash />;
  if (!/^https?:\/\//i.test(url)) return <>{url}</>;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" data-testid="support-url">
      {url}
    </a>
  );
}

interface InForceValueProps {
  value: InForce;
  /** The agreement the contract is in: where an inherited value came from. */
  agreement: { hid: string; name: string } | null;
  /** The value as the page shows it, when it is more than its text: a link, several lines. */
  children?: ReactNode;
  /** The same of the agreement's value that this one stands in place of. */
  overridden?: ReactNode;
}

/**
 * One value of a contract as it is in force, with how it stands: its own, inherited from
 * its agreement, or its own in place of what the agreement has.
 */
export function InForceValue({ value, agreement, children, overridden }: InForceValueProps) {
  const shown = children ?? value.text;
  if (value.standing === "none") {
    return (
      <span className="muted" data-standing="none">
        —
      </span>
    );
  }
  if (value.standing === "inherited") {
    return (
      <span className="inherited" data-standing="inherited">
        {shown} · <span className="badge t-badge mark">Inherited</span> from{" "}
        {agreement ? <Link to={agreementPath(agreement.hid)}>{agreement.name}</Link> : "above"}
      </span>
    );
  }
  if (value.standing === "override") {
    return (
      <span data-standing="override" data-same={value.same ? "true" : "false"}>
        {shown}
        <span className="muted"> · Set here </span>
        <span className="badge t-badge t-attention mark">Overrides</span>{" "}
        <span className="inherited">{overridden ?? value.overridden}</span>
        {agreement && (
          <span className="muted">
            {" "}
            of <Link to={agreementPath(agreement.hid)}>{agreement.name}</Link>
          </span>
        )}
        {value.same && (
          <span className="muted" data-testid="override-same">
            , which is the same: set here, it stays as it is when the agreement&apos;s changes
          </span>
        )}
      </span>
    );
  }
  return (
    <span data-standing="own">
      {shown}
      {agreement && <span className="muted"> · Set here</span>}
    </span>
  );
}

/** What the forms of an agreement and of a contract choose from. */
export interface ContractLists {
  vendors: readonly Option[];
  tags: readonly string[];
}

function shared(lists: ContractLists, tags: readonly string[]): FieldSpec[] {
  return [
    {
      name: "tags",
      label: "Tags",
      kind: "set",
      options: [...new Set([...lists.tags, ...tags])].map((label) => ({
        value: label,
        label,
      })),
    },
  ];
}

/** The fields of an agreement that a form sets. */
export function agreementSpecs(
  lists: ContractLists,
  current: Agreement | null = null,
): FieldSpec[] {
  return [
    {
      name: "name",
      label: "Name",
      kind: "text",
      required: true,
      maxLength: 200,
      hint: "What the agreement is called, as in Cisco Enterprise Agreement.",
    },
    {
      name: "number",
      label: "Number",
      kind: "text",
      maxLength: 200,
      hint: "The agreement's own number, where it has one.",
    },
    {
      name: "vendor_hid",
      label: "Vendor",
      kind: "choice",
      required: true,
      options: lists.vendors,
      ...(current ? {} : { blank: "Choose a vendor" }),
      hint: "The vendor the agreement is with. Its contracts are with the same vendor.",
    },
    {
      name: "status",
      label: "Status",
      kind: "choice",
      options: CONTRACT_STATUSES,
      hint: "You set it. It controls nothing: each contract covers by its own status.",
    },
    {
      name: "reseller_hid",
      label: "Reseller",
      kind: "choice",
      options: lists.vendors,
      blank: "None",
      heading: "What its contracts have from it, where they say nothing of their own",
      hint: "The vendor it was bought through.",
    },
    { name: "starts_on", label: "Starts on", kind: "date" },
    {
      name: "ends_on",
      label: "Ends on",
      kind: "date",
      hint: "A contract with no dates of its own ends when the agreement does.",
    },
    { name: "support_level", label: "Support level", kind: "text", maxLength: 200 },
    {
      name: "account_manager",
      label: "Account manager",
      kind: "longtext",
      maxLength: 10000,
      hint: "Whom to ask about it: a name with a telephone number or an address.",
    },
    {
      name: "support_contact",
      label: "Support contact",
      kind: "longtext",
      maxLength: 10000,
      hint: "Whom to call for support.",
    },
    {
      name: "support_url",
      label: "Support URL",
      kind: "text",
      maxLength: 2000,
      hint: "Where support is reached online: begins with https:// or http://",
    },
    {
      name: "purchase_reference",
      label: "Purchase reference",
      kind: "text",
      maxLength: 200,
      heading: "Its own",
    },
    {
      name: "annual_cost",
      label: "Annual cost",
      kind: "decimal",
      places: 2,
      hint: "The agreement's own total. It is added to nothing.",
    },
    { name: "notes", label: "Notes", kind: "longtext", maxLength: 10000 },
    { name: "record_status", label: "Record status", kind: "choice", options: SETTABLE_STATUSES },
    ...shared(lists, current?.tags ?? []),
  ];
}

/**
 * The fields of a contract that a form sets. The agreement it is in is not among them:
 * a contract is put into one, and taken out, by an action of its own. For a contract in
 * an agreement, each field it may have from the agreement says what a blank brings.
 */
export function contractSpecs(lists: ContractLists, current: Contract | null = null): FieldSpec[] {
  const from = (field: Parameters<typeof agreementHint>[1], otherwise?: string) => {
    const hint = agreementHint(current, field) ?? otherwise;
    return hint === undefined ? {} : { hint };
  };
  return [
    {
      name: "number",
      label: "Number",
      kind: "text",
      required: true,
      maxLength: 200,
      hint: "Unique with its vendor. A renewal gives it its new number: see Renew.",
    },
    {
      name: "vendor_hid",
      label: "Vendor",
      kind: "choice",
      options: lists.vendors,
      ...(current ? {} : { blank: "The vendor of the agreement it is put into" }),
      hint: "The manufacturer or the provider.",
    },
    {
      name: "status",
      label: "Status",
      kind: "choice",
      options: CONTRACT_STATUSES,
      hint: "You set it; the clock never changes it. An active contract covers within its period. Renewal pending: the term ended and procurement has the renewal. The contract still covers, and support goes through the account manager.",
    },
    {
      name: "reseller_hid",
      label: "Reseller",
      kind: "choice",
      options: lists.vendors,
      blank: current?.agreement ? "None of its own" : "None",
      heading: current?.agreement
        ? `What it may have from ${current.agreement.name}`
        : "Period, and whom to ask",
      ...from("reseller_hid", "The vendor it was bought through."),
    },
    { name: "starts_on", label: "Starts on", kind: "date", ...from("starts_on") },
    {
      name: "ends_on",
      label: "Ends on",
      kind: "date",
      ...from("ends_on", "Blank is until further notice."),
    },
    {
      name: "support_level",
      label: "Support level",
      kind: "text",
      maxLength: 200,
      ...from("support_level"),
    },
    {
      name: "account_manager",
      label: "Account manager",
      kind: "longtext",
      maxLength: 10000,
      ...from("account_manager", "Whom to ask about the contract."),
    },
    {
      name: "support_contact",
      label: "Support contact",
      kind: "longtext",
      maxLength: 10000,
      ...from("support_contact", "Whom to call for support."),
    },
    {
      name: "support_url",
      label: "Support URL",
      kind: "text",
      maxLength: 2000,
      ...from("support_url", "Where support is reached online: begins with https:// or http://"),
    },
    {
      name: "ends_with_term",
      label: "Not to be renewed: the team's note",
      kind: "boolean",
      hint: current?.agreement
        ? `${NOTE_DOES} It goes when the contract leaves ${current.agreement.name}. At the agreement's renewal, End with this term gives it the agreement's present end, with this mark.`
        : NOTE_DOES,
    },
    {
      name: "purchase_reference",
      label: "Purchase reference",
      kind: "text",
      maxLength: 200,
      heading: "Its own",
      hint: "The request or the tracking number the present term was bought under.",
    },
    {
      name: "annual_cost",
      label: "Annual cost",
      kind: "decimal",
      places: 2,
      hint: "The contract's own total. It is added to nothing.",
    },
    { name: "notes", label: "Notes", kind: "longtext", maxLength: 10000 },
    { name: "record_status", label: "Record status", kind: "choice", options: SETTABLE_STATUSES },
    ...shared(lists, current?.tags ?? []),
  ];
}
