// How a person is reached: a telephone number is a link that dials it, and an address one that
// writes to it (P-194, P-399, P-402).

import type { ReactNode } from "react";
import { Link } from "react-router";
import type { Schemas } from "../api";
import type { Reach } from "../lib/itemPage";
import { telHref, withNumbers } from "../lib/phone";
import { placePath } from "../lib/places";
import { mailtoHref } from "../lib/product";

/** A telephone number, whole on one line. One with nothing to dial stays text. */
export function Dial({ number }: { number: string }) {
  const dial = telHref(number);
  return dial === null ? (
    <span className="nowrap">{number}</span>
  ) : (
    <a className="nowrap" href={dial}>
      {number}
    </a>
  );
}

/** The numbers of a contact, one above the other, or a dash. */
export function Numbers({ contact }: { contact: Pick<Reached, "phone" | "phone2"> }) {
  const numbers = [contact.phone, contact.phone2].filter((one) => one !== null && one !== "");
  if (numbers.length === 0) return <span className="muted">—</span>;
  return (
    <span className="numbers">
      {numbers.map((number) => (
        <Dial key={number} number={number ?? ""} />
      ))}
    </span>
  );
}

export function Mail({ address }: { address: string }) {
  return <a href={mailtoHref(address)}>{address}</a>;
}

/** Free text of several lines, such as whom to call, each telephone number in it a link. */
export function DialledText({ text }: { text: string }) {
  let at = 0;
  return (
    <span className="lines">
      {withNumbers(text).map((piece): ReactNode => {
        const key = at;
        at += piece.text.length;
        return piece.number ? <Dial key={key} number={piece.text} /> : piece.text;
      })}
    </span>
  );
}

type Reached = Pick<Schemas["ContactRef"], "hid" | "name" | "email" | "phone" | "phone2">;

/**
 * A contact as a link, then its number, or else its address. With `mail`, its address stands
 * after its number too.
 */
export function ContactReach({ contact, mail = false }: { contact: Reached; mail?: boolean }) {
  const { hid, name, email, phone, phone2 } = contact;
  const number = phone || phone2;
  return (
    <>
      <Link to={`/contacts/${encodeURIComponent(hid)}`}>{name}</Link>
      {/* A line may break before each dot, and at no other place. */}
      {number && (
        <>
          {" "}
          <span className="nowrap">
            · <Dial number={number} />
          </span>
        </>
      )}
      {email && (mail || !number) && (
        <>
          {" "}
          <span>
            · <Mail address={email} />
          </span>
        </>
      )}
    </>
  );
}

/** After a contact, its role and the place that it comes from: each where there is one to say. */
export function RoleAndPlace({ role, from }: { role: string; from: Reach["from"] }) {
  if (!role && !from) return null;
  return (
    <>
      {" "}
      <span className="muted">
        · {role}
        {from && (
          <>
            {role && ", "}
            {from.name ? `from the ${from.level} ` : ""}
            <Link className="value-link" to={placePath(from.level, from.hid)}>
              {from.name || `from a ${from.level} above`}
            </Link>
          </>
        )}
      </span>
    </>
  );
}
