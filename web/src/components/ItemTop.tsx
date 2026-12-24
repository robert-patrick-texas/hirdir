// The head of an item's page (P-399): where it is, as links; its name, with its state, its
// health and when it was last seen; the links into the external systems, Edit and More; and
// one line that says which thing it is.

import type { ReactNode } from "react";
import { Link } from "react-router";
import type { Schemas } from "../api";
import { itemName } from "../lib/format";
import { observedLabel, observedWhen } from "../lib/health";
import type { Loaded } from "../lib/hooks";
import { hostPath, hostWhat, reviewsText } from "../lib/hosting";
import { MONITORING, withinSite } from "../lib/itemPage";
import { standingOf } from "../lib/lifecycle";
import { isWebAddress } from "../lib/links";
import { optionLabel, RECORD_STATUSES } from "../lib/options";
import { placePath } from "../lib/places";
import { stackOf } from "../lib/stacks";
import type { RecordSystem } from "../lib/systems";
import { HealthMark } from "./Health";
import { ReviewMark, showsHost } from "./HostFacts";
import { useForms } from "./ItemForms";
import { type MoreChoice, MoreMenu } from "./MoreMenu";
import { Time } from "./Time";

type Item = Schemas["ItemOut"];

function itemPath(hid: string): string {
  return `/items/${encodeURIComponent(hid)}`;
}

/** Items, then the region, the site and the location in force, then the item, each a link. */
function PathOfItem({ item }: { item: Item }) {
  const place = item.effective.location_hid;
  const steps: Array<readonly [text: string, to: string]> = [
    ["Items", "/items"],
    ...(place.region && place.region_hid
      ? [[place.region, placePath("region", place.region_hid)] as const]
      : []),
    ...(place.site && place.site_hid
      ? [[place.site, placePath("site", place.site_hid)] as const]
      : []),
    ...(typeof place.value === "string"
      ? [
          [
            withinSite(place.label, place.site, place.region),
            placePath("location", place.value),
          ] as const,
        ]
      : []),
  ];
  return (
    <nav aria-label="Path to the item" className="item-path" data-testid="item-path">
      <ol>
        {steps.map(([text, to]) => (
          <li key={to}>
            <Link className="path-step" to={to}>
              {text}
            </Link>
          </li>
        ))}
        <li>
          <Link className="path-step" to={itemPath(item.hid)} aria-current="page">
            {itemName(item)}
          </Link>
        </li>
      </ol>
    </nav>
  );
}

/**
 * The links of the item into the external systems, each opening in a new tab. Where the systems
 * could not be read it says so: no button is not the same as no link.
 */
function IntoSystems({ item, systems }: { item: Item; systems: Loaded<RecordSystem[]> }) {
  const name = itemName(item);
  if (systems.error && !systems.data) {
    return (
      <span className="warn-words" data-testid="systems-not-read">
        Links not read
      </span>
    );
  }
  return (systems.data ?? []).flatMap(({ system, links }) =>
    links
      .filter(({ url }) => isWebAddress(url))
      .map(({ url, label }) => (
        <a
          key={url}
          className="t-button"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          data-system={system.name}
        >
          {label ??
            (system.kind === MONITORING
              ? `Measurements in ${system.name}`
              : `Open in ${system.name}`)}
          <span className="visually-hidden">
            {label ? ` in ${system.name} for ${name}` : ` for ${name}`}
          </span>{" "}
          <span aria-hidden="true">↗</span>
        </a>
      )),
  );
}

/** What one part of the line says: its label, then its value or a dash. */
function Said({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span>
      <span className="said-label">{label}</span> {children || <span className="muted">—</span>}
    </span>
  );
}

interface ItemTopProps {
  item: Item;
  /** The external systems that show on it. */
  systems: Loaded<RecordSystem[]>;
  /** Whether Edit is offered: the person may change the item, and it is not retired. */
  mayEdit: boolean;
  more: readonly MoreChoice[];
}

export function ItemTop({ item, systems, mayEdit, more }: ItemTopProps) {
  const { open } = useForms();
  const { catalog, host } = item;
  const standing = standingOf(item);
  const stack = stackOf(item.groups);
  const { value: serial, source } = item.effective.serial_number;
  return (
    <div className="item-top">
      <div className="item-way">
        <PathOfItem item={item} />
        <div className="actions item-actions">
          <IntoSystems item={item} systems={systems} />
          {mayEdit && (
            <button
              type="button"
              className="t-primary"
              data-opens="details"
              onClick={() => open("details")}
            >
              Edit
            </button>
          )}
          <MoreMenu choices={more} of={itemName(item)} />
        </div>
      </div>
      <div className="item-head">
        <h1>
          {itemName(item)}
          {item.record_status !== "active" && (
            <span className="badge t-badge t-attention">
              {optionLabel(RECORD_STATUSES, item.record_status)}
            </span>
          )}
        </h1>
        <p className="item-now" data-testid="item-now">
          <HealthMark value={item.health.value} />
          <span className={standing.inherited ? "inherited" : undefined}>
            {[standing.state, standing.disposition].filter(Boolean).join(" · ") || "No state"}
          </span>
          <span className="muted">
            {item.observed_status ? (
              <>
                {observedLabel(item.observed_status)}, {observedWhen(item.observed_status)}{" "}
                <Time at={item.observed_at} />
              </>
            ) : (
              "Nobody has looked"
            )}
          </span>
        </p>
      </div>
      <p className="item-line" data-testid="item-line">
        {catalog ? (
          <Link to={`/catalog/${encodeURIComponent(catalog.hid)}`}>
            {catalog.vendor} {catalog.pid}
          </Link>
        ) : (
          <span className="muted">No model</span>
        )}
        <Said label="Serial number">
          {typeof serial === "string" && serial && (
            <>
              <span className="mono">{serial}</span>
              {source === "host" && <span className="muted">, its host&apos;s</span>}
            </>
          )}
        </Said>
        <Said label="Asset tag">{item.asset_tag}</Said>
        <Said label="In service since">{item.in_service_on}</Said>
        {stack && (
          <span>
            {stack.position === null ? "Member" : `Member ${stack.position}`} of the stack{" "}
            <Link to={`/groups/${encodeURIComponent(stack.group_hid)}`}>{stack.name}</Link>
          </span>
        )}
        {showsHost(item) &&
          (host ? (
            <span>
              Runs on <Link to={hostPath(host)}>{host.name}</Link>, {hostWhat(host)}
            </span>
          ) : (
            <span>Runs on no host that is named</span>
          ))}
        {item.review.length > 0 && (
          <span data-testid="item-review">
            <ReviewMark /> {reviewsText(item.review)}
          </span>
        )}
      </p>
    </div>
  );
}
