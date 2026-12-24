import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useParams } from "react-router";
import { api, type Schemas } from "../api";
import { useAuth } from "../auth";
import { Actor } from "../components/Actor";
import { Addresses, ManagementAddresses } from "../components/Addresses";
import { BringBackElsewhere, refusedForItsPlace } from "../components/BringBack";
import { ConnectedCircuits } from "../components/CircuitConnections";
import { CloseButton, useUnsaved } from "../components/Closing";
import { ConfirmButton } from "../components/ConfirmButton";
import { ItemCoverage } from "../components/Coverage";
import { FromAbove, InheritedFrom, OwnerNote, PlaceNote } from "../components/Descent";
import { CheckField, SelectField } from "../components/Field";
import { HealthWithReasons, Observation, ObservedText } from "../components/Health";
import { WhatRunsOnIt } from "../components/Hosted";
import { HostFacts } from "../components/HostFacts";
import { ItemFacts } from "../components/ItemFacts";
import {
  ChangeLink,
  FORM_AT,
  type FormName,
  ItemForms,
  OpenedForm,
  OpensForms,
  useForms,
} from "../components/ItemForms";
import { Memberships, MinorItems, Place, Replacement } from "../components/ItemStructure";
import { ItemTop } from "../components/ItemTop";
import { LinkList } from "../components/Links";
import { MinorLine } from "../components/MinorLine";
import type { MoreChoice } from "../components/MoreMenu";
import { OPERATOR_HINT, PLAN_HINT } from "../components/NewItem";
import { ObservedHardware } from "../components/ObservedHardware";
import { Operator, OperatorNote } from "../components/Operator";
import { Pager } from "../components/Pager";
import { Part, PartLines, unreadText } from "../components/Part";
import { Notice, Problem } from "../components/Problem";
import { ItemPurchaseLine } from "../components/PurchaseLine";
import { EditForm } from "../components/RecordForm";
import { References } from "../components/References";
import { Registrations, StatesInTools } from "../components/Registrations";
import { DeleteRecord, retireItem, useHostedQuestion } from "../components/Removal";
import { SortTh } from "../components/SortTh";
import { StackFacts } from "../components/StackMember";
import { Time } from "../components/Time";
import { UnderWay } from "../components/UnderWay";
// 0.8.0: a default and a minimum of the support weight of a major item (P-155).
import { Raised } from "../components/Weight";
import { WhyEachValue } from "../components/WhyEachValue";
import { aboveItem, descentHint, isFromAbove, knownAbove, ownerSource } from "../lib/descent";
import {
  effectiveLabel,
  effectiveText,
  inheritHint,
  isInherited,
  sourceHint,
  sourceLabel,
} from "../lib/effective";
import { formatMac, formatValue, itemName, plural } from "../lib/format";
import { CONDITION_LIST, healthLabel } from "../lib/health";
import { type Loaded, useAction, useLoad, useReloadOn, useTitle } from "../lib/hooks";
import {
  contextSerial,
  HOST_FIELD,
  hostClearedHint,
  hostPath,
  hostSpecs,
  hostValue,
  sentHost,
} from "../lib/hosting";
import { useHeldInView } from "../lib/keyboard";
import {
  DISPOSITIONS,
  dispositionsIn,
  intentChoices,
  mayBeOnline,
  mayInheritAgain,
  nextStates,
  onlineText,
  type Rule,
  standingChoices,
  standingOf,
  stateNames,
  WATCH_HINT,
  WATCHES,
  watchLabel,
} from "../lib/lifecycle";
import {
  useChoices,
  useOwnerOptions,
  useRules,
  useSystemsOf,
  useTags,
  withCurrent,
} from "../lib/lists";
import { operatorOptionLabel } from "../lib/operators";
import {
  CATALOG_KINDS,
  choiceLabel,
  choiceOptions,
  optionLabel,
  SETTABLE_STATUSES,
} from "../lib/options";
import { ownerOption } from "../lib/owners";
import { followHeading, openPart, partOfAddress } from "../lib/parts";
import type { FieldSpec, FormValues } from "../lib/patch";
import { entryLabel, entrySeen, pickLabel } from "../lib/pick";
import { itemsWithin, placePath } from "../lib/places";
import { PLATFORM_LIST, platformHint, platformText } from "../lib/platform";
import { fieldErrors } from "../lib/problems";
import { itemRetiredText } from "../lib/removal";
import { allows } from "../lib/roles";
import { dateValue, decimalValue } from "../lib/sort";
import type { SaidPart } from "../lib/stacks";
import { HISTORY_SORT } from "../lib/tableSorts";
import { useServerSort } from "../lib/useServerSort";
import { useSorting } from "../lib/useSorting";
// 0.8.0: the default of a major item names its setting (P-155).
import { raisedText, weightSource } from "../lib/weights";
import { LOADING, retireWhat, saved, TAG_HINT } from "../lib/words";

type Item = Schemas["ItemOut"];
type Choice = Schemas["ChoiceOut"];
/** The fields an item inherits from its catalog entry. */
type Inherited =
  | "est_value"
  | "support_weight"
  | "annual_support_cost"
  | "end_of_sale"
  | "end_of_sw_support"
  | "end_of_hw_support"
  | "ldos";

const HISTORY_PAGE = 50;

/** Those fields as people read them. */
const INHERITED: ReadonlyArray<[field: Inherited, label: string]> = [
  ["est_value", "Estimated value"],
  ["support_weight", "Support weight"],
  ["annual_support_cost", "Annual support cost"],
  ["end_of_sale", "End of sale"],
  ["end_of_sw_support", "End of software support"],
  ["end_of_hw_support", "End of hardware support"],
  ["ldos", "Last day of support (LDoS)"],
];

/**
 * What the page lists among the values in force: those above, the flag not to renew,
 * which is yes or no, the item's own word or its model's (D-169, D-182), and the platform,
 * a value of a list, its own or its model's (P-393).
 */
type InForceField = Inherited | "do_not_renew" | "platform";
const IN_FORCE: ReadonlyArray<[field: InForceField, label: string]> = [
  ...INHERITED,
  ["do_not_renew", "Not to be renewed"],
  ["platform", "Platform"],
];

// Those of them that are dates. The rest are decimals, as the server writes them.
const INHERITED_DATES: ReadonlySet<Inherited> = new Set([
  "end_of_sale",
  "end_of_sw_support",
  "end_of_hw_support",
  "ldos",
]);

function Dash() {
  return <span className="muted">—</span>;
}

/**
 * What to say under the flag not to renew on the form of an item: its own word, or what
 * its model says, which a blank has. A renewal of a contract leaves an item behind whose
 * flag is in force: its coverage ends with the present term.
 */
function notRenewedHint(item: Item): string {
  const inForce = item.effective.do_not_renew;
  const what =
    "Yes: a renewal of its contract leaves it out, and its coverage ends with the present term. With no cover, it is no gap.";
  if (item.do_not_renew !== null && item.do_not_renew !== undefined) {
    return `${what} Set here. "As its model says" has its model's again.`;
  }
  if (inForce.source === "catalog") {
    return `${what} Blank has its model's: ${effectiveText(inForce)}.`;
  }
  return `${what} Blank, and its model says nothing: No.`;
}

/** Items → one item: what a person comes for first, and one line for each other part (P-399). */
export function ItemDetail() {
  const { hid = "" } = useParams();
  const item = useLoad(`item ${hid}`, (signal) =>
    api.request("get", "/api/v1/items/{hid}", { path: { hid }, signal }),
  );
  const choices = useChoices();
  const rules = useRules();
  // 0.9.8: what was done, and the same in parts with records as links (P-242).
  const [done, setDone] = useState<{ text: string; parts?: SaidPart[] }>({ text: "" });
  useTitle(item.data ? itemName(item.data) : "Item");

  function changed(text: string, parts?: SaidPart[]) {
    setDone(parts ? { text, parts } : { text });
    item.reload();
  }

  const record = item.data;
  const said = (
    <>
      <Problem error={item.error} />
      <Problem error={choices.error ?? rules.error} />
      <Notice {...done} />
    </>
  );
  if (!record) {
    return (
      <>
        <p className="crumbs">
          <Link to="/items">Items</Link>
        </p>
        <h1>Item</h1>
        {said}
        {item.loading && <UnderWay words={LOADING} />}
      </>
    );
  }
  return (
    // Another item begins with its own parts closed, and its own forms.
    <ItemForms key={record.hid}>
      <ItemPage
        item={record}
        read={item}
        choices={choices.data}
        rules={rules.data ?? []}
        said={said}
        onChanged={changed}
      />
    </ItemForms>
  );
}

interface ItemPageProps {
  item: Item;
  /** The item as the page reads it. */
  read: Loaded<Item>;
  choices: readonly Choice[] | undefined;
  rules: readonly Rule[];
  /** What was refused and what was done, under the head of the page. */
  said: ReactNode;
  onChanged: (text: string, parts?: SaidPart[]) => void;
}

// How long an address waits for the part it names to be on the page, in milliseconds: a part
// may wait for what it reads, which a busy server sends late.
const PART_WAIT = 10_000;

/** Go to the button within a part that begins its act, as More does. */
function goToButton(part: string) {
  const button = openPart(part)
    ?.closest("section")
    ?.querySelector<HTMLElement>(".part-body button");
  button?.scrollIntoView({ block: "center" });
  button?.focus({ preventScroll: true });
}

function ItemPage({ item, read, choices, rules, said, onChanged }: ItemPageProps) {
  const { user } = useAuth();
  const { asked, open } = useForms();
  const inventory = allows(user.role, "inventory");
  const admin = allows(user.role, "admin");
  const retired = item.record_status === "retired";
  const mayEdit = inventory && !retired;
  const states = useMemo(() => stateNames(rules), [rules]);
  const onReload = read.reload;
  // The external systems that show on it: their links at the top, and what may watch it.
  const systems = useSystemsOf("items", item.hid);
  // 0.9.20: the form that replaces the item is opened from its own section, and from what
  // was seen of its hardware (P-336). 0.9.33: it stays while the item is read again, as every
  // form of the page does, and goes once the item is replaced (P-397).
  const [replacing, setReplacing] = useState(false);

  function replace() {
    openPart("replacement")?.scrollIntoView({ block: "start" });
    setReplacing(true);
  }

  const more: MoreChoice[] = [
    ...(mayEdit
      ? [
          { label: "Move to another state", act: () => open("move") },
          { label: "Replace", act: replace },
          { label: "Retire", act: () => goToButton("retire") },
        ]
      : []),
    ...(inventory && retired ? [{ label: "Bring back", act: () => goToButton("retire") }] : []),
    ...(admin ? [{ label: "Delete", act: () => goToButton("delete-record") }] : []),
  ];

  useAddressedPart((id) => {
    const form = FORM_AT[id];
    if (form && mayEdit) {
      open(form);
      return () => {};
    }
    const heading = openPart(id);
    return heading && followHeading(heading, PART_WAIT);
  });

  return (
    <>
      <ItemTop item={item} systems={systems} mayEdit={mayEdit} more={more} />
      {/* 0.9.6: what a minor item is and where, under its heading (P-216). */}
      <MinorLine item={item} choices={choices} />
      {said}
      <ItemFacts item={item} systems={systems.data} choices={choices} mayChange={mayEdit} />
      {mayEdit && asked.details && (
        <Details
          item={item}
          choices={choices}
          onSaved={() => onChanged(saved("Item"))}
          onReload={onReload}
        />
      )}
      <div className="item-beside">
        <Addresses
          holder={{ item_hid: item.hid }}
          whose={itemName(item)}
          mayEdit={mayEdit}
          onChanged={onReload}
        />
        <div>
          {/* 0.8.0: the circuits it is connected to, each with its side (P-147). */}
          <ConnectedCircuits circuits={item.circuits} whose={itemName(item)} />
          <Memberships item={item} />
        </div>
      </div>
      <PartLines>
        <Doing
          item={item}
          choices={choices}
          mayEdit={mayEdit}
          onChanged={onChanged}
          onReload={onReload}
        />
        <ItemCoverage item={item} mayEdit={mayEdit} onChanged={onChanged} />
        {/*
          0.9.0: its own references, its model's and those of where it is (P-158). A
          retired item keeps its references and takes more.
        */}
        <References holder={{ kind: "item", hid: item.hid }} mayEdit={inventory} />
        <MinorItems item={item} states={states} mayEdit={mayEdit} onChanged={onChanged} />
        <Place item={item} mayEdit={mayEdit} onChanged={onChanged} onReload={onReload} />
        {/* 0.9.8: what runs on it, and on those (P-250). */}
        <WhatRunsOnIt
          of="item"
          hid={item.hid}
          count={item.hosted_count}
          version={String(item.row_version)}
        />
        {/* 0.9.20: the hardware a tool saw, and where it is not the record's (P-336). */}
        <ObservedHardware
          item={item}
          read={read}
          mayEdit={mayEdit}
          onReplace={replace}
          onChanged={onChanged}
        />
        <Registrations
          holder={{ item_hid: item.hid }}
          whose={itemName(item)}
          note="The item's own registrations. A system that knows a stack or a cluster as one device registers the group. The group's registrations are listed below, to read."
          throughGroups={item.group_registrations}
          review={item.review}
          retireAt="retire"
          mayEdit={mayEdit}
          onChanged={onChanged}
        />
        <ItemPurchaseLine item={item} mayEdit={mayEdit} onChanged={onChanged} onReload={onReload} />
        <ValuesInForce item={item} choices={choices} />
        <Lifecycle
          item={item}
          rules={rules}
          choices={choices}
          mayEdit={mayEdit}
          mayForce={admin}
          onChanged={onChanged}
          onReload={onReload}
        />
        <Replacement
          item={item}
          open={replacing}
          onOpen={setReplacing}
          choices={choices}
          mayEdit={mayEdit}
          // 0.9.8: an Admin removes a replacement that was a mistake (P-238).
          mayRemove={admin}
          onChanged={onChanged}
          onReload={onReload}
        />
        {inventory && <RecordStatus item={item} onChanged={onChanged} onReload={onReload} />}
        {/* 0.9.7: an Admin deletes an item that was a mistake (P-227). */}
        {admin && <DeleteRecord kind="item" hid={item.hid} name={itemName(item)} />}
        <Facts
          item={item}
          choices={choices}
          mayChange={mayEdit}
          onChanged={onChanged}
          onReload={onReload}
        />
        {/* Last, as it grows with each change, and would push what stands beneath it. */}
        <History item={item} />
      </PartLines>
    </>
  );
}

/**
 * Open the part, or the form, that the address names after its #: as the page is opened, as
 * the address changes, and as a link to it is pressed again. `go` answers how to let the window
 * go, or null where the part is not on the page yet.
 */
function useAddressedPart(go: (id: string) => (() => void) | null): void {
  const reach = useEffectEvent(go);
  useEffect(() => {
    let waiting = 0;
    let letGo: (() => void) | null = null;
    function seek(id: string, until: number) {
      window.clearTimeout(waiting);
      letGo?.();
      letGo = id === "" ? null : reach(id);
      if (id === "" || letGo || performance.now() > until) return;
      waiting = window.setTimeout(() => seek(id, until), 100);
    }
    const named = () => seek(partOfAddress(window.location.hash), performance.now() + PART_WAIT);
    const pressed = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (link?.hash && link.pathname === window.location.pathname) {
        seek(partOfAddress(link.hash), performance.now() + PART_WAIT);
      }
    };
    named();
    window.addEventListener("hashchange", named);
    document.addEventListener("click", pressed);
    return () => {
      window.clearTimeout(waiting);
      letGo?.();
      window.removeEventListener("hashchange", named);
      document.removeEventListener("click", pressed);
    };
  }, []);
}

function Fact({
  label,
  children,
  change,
  form,
  more,
}: {
  label: string;
  children: ReactNode;
  /** The name of the field that changes it, for a link to it. */
  change?: string | false;
  /** The form that field is in, where it is not the form of details. */
  form?: FormName;
  /** What stands after the value, as a link to the items there. */
  more?: ReactNode;
}) {
  return (
    <>
      <dt>{label}</dt>
      <dd>
        {children || <Dash />}
        {more}
        {change && <ChangeLink field={change} label={label} {...(form ? { form } : {})} />}
      </dd>
    </>
  );
}

/**
 * Beside a place among the first facts, a link to the list of items at it and within it
 * (P-189). Its name says which place.
 */
function ItemsHere({ hid, name, testId }: { hid: string; name: string; testId: string }) {
  return (
    <Link className="here-link" to={itemsWithin(hid)} data-testid={testId}>
      items here<span className="visually-hidden"> at {name}</span>
    </Link>
  );
}

interface FactsProps {
  item: Item;
  choices: readonly Choice[] | undefined;
  /** Whether the person may change the item, and the form of details is on the page. */
  mayChange: boolean;
  /** Said at the top of the page when a change among the facts was made: the item is read again. */
  onChanged: (text: string) => void;
  /** Read the item again, as Reload under a stale refusal of a form among the facts does. */
  onReload: () => void;
}

function Facts({ item, choices, mayChange, onChanged, onReload }: FactsProps) {
  const { catalog } = item;
  // The owner in force: an item with none of its own has the owner of the item it is
  // in, or of its group.
  const owner = item.effective.owner_hid;
  const ownerInherited = isFromAbove(owner);
  // The location in force, likewise: an item with none of its own is where the item
  // it is in is, or its group. The planned location in the same way.
  const location = item.effective.location_hid;
  const locationInherited = isFromAbove(location);
  const planned = item.effective.planned_location_hid;
  const standing = standingOf(item);
  const serial = item.effective.serial_number;
  const serialFromHost =
    serial.source === "host" && typeof serial.value === "string" ? serial.value : "";
  const platform = platformText(choices, item.effective.platform);
  const platformInherited = isInherited(item.effective.platform);
  // How many facts the list has, the blank ones with them, as its line says.
  const list = useRef<HTMLDListElement>(null);
  const [count, setCount] = useState(0);
  useEffect(() => {
    setCount(list.current?.querySelectorAll(":scope > dt").length ?? 0);
  });
  return (
    <Part id="identity" title="All facts" value={`${count}, with the blank ones`}>
      <dl className="facts" ref={list}>
        <Fact label="Name">{item.name}</Fact>
        {/* 0.9.6: the stack it is a member of, with the stack's names, or Join a stack (P-222). */}
        <StackFacts
          item={item}
          mayChange={mayChange}
          onChanged={onChanged}
          onReload={onReload}
          // 0.9.8: an item known by its host name alone is given a name first (P-243).
          nameFix={mayChange && <ChangeLink field="name" label="Name" text="Give it a name" />}
        />
        {/* 0.9.8: what it runs on and what it was seen on, where it is of such a kind (P-250). */}
        <HostFacts
          item={item}
          mayChange={mayChange}
          onChanged={onChanged}
          onReload={onReload}
          change={
            mayChange && (
              <ChangeLink
                field={HOST_FIELD}
                label="Host"
                {...(item.host ? {} : { text: "Name its host" })}
              />
            )
          }
        />
        <Fact label="Hostname">{item.hostname}</Fact>
        <Fact label="FQDN">{item.fqdn}</Fact>
        <Fact label="Serial number">
          {item.serial_number ? (
            <span className="mono">{item.serial_number}</span>
          ) : (
            // 0.9.8: a virtual context shows the serial number of its host (P-246).
            serialFromHost && (
              <span data-testid="serial-from-host" data-source="host">
                <span className="mono">{serialFromHost}</span>
                <InheritedFrom
                  from={
                    item.host
                      ? { text: `the host ${item.host.name}`, path: hostPath(item.host) }
                      : null
                  }
                />
              </span>
            )
          )}
        </Fact>
        <Fact label="Asset tag">{item.asset_tag}</Fact>
        <Fact label="MAC address">
          {item.mac_address && <span className="mono">{formatMac(item.mac_address)}</span>}
        </Fact>
        <Fact label="Catalog entry" change={mayChange && "catalog_entry_hid"}>
          {catalog && (
            <>
              <Link to={`/catalog/${encodeURIComponent(catalog.hid)}`}>
                {catalog.vendor} {catalog.pid}
              </Link>
              {catalog.model_name && <span className="muted"> · {catalog.model_name}</span>}
            </>
          )}
        </Fact>
        {catalog && catalog.links.length > 0 && (
          // The links of its model: an item has none of its own (D-189).
          <Fact label="Links of its model">
            <div className="inherited" data-testid="model-links" data-source="catalog">
              <LinkList links={catalog.links} testId="model-links-list" />
              <InheritedFrom
                from={{
                  path: `/catalog/${encodeURIComponent(catalog.hid)}`,
                  text: `the catalog entry ${catalog.vendor} ${catalog.pid}`,
                }}
              />
            </div>
          </Fact>
        )}
        <Fact label="Kind, type, function">
          {catalog &&
            [
              optionLabel(CATALOG_KINDS, catalog.kind),
              choiceLabel(choices, "catalog_type", catalog.type),
              choiceLabel(choices, "catalog_function", catalog.function),
            ]
              .filter(Boolean)
              .join(" · ")}
        </Fact>
        {/* 0.9.30: the platform in force, its own or its model's (P-393). */}
        <Fact label="Platform" change={mayChange && "platform"}>
          {platform && (
            <span data-testid="platform-fact" data-source={item.effective.platform.source}>
              <span className={platformInherited ? "inherited" : undefined}>{platform}</span>
              {/* Its own says so, as the location and the operator do. */}
              {item.effective.platform.source === "own" && (
                <span className="muted"> · Set here</span>
              )}
              {platformInherited && (
                <InheritedFrom
                  from={
                    catalog && {
                      path: `/catalog/${encodeURIComponent(catalog.hid)}`,
                      text: `the catalog entry ${catalog.vendor} ${catalog.pid}`,
                    }
                  }
                />
              )}
            </span>
          )}
        </Fact>
        <Fact label="Owner" change={mayChange && "owner_hid"}>
          {typeof owner.value === "string" && (
            <span data-testid="owner" data-source={owner.source}>
              <Link
                to={`/owners/${encodeURIComponent(owner.value)}`}
                {...(ownerInherited ? { className: "link-inherited" } : {})}
              >
                {effectiveLabel(owner)}
              </Link>
              {ownerInherited && <InheritedFrom from={ownerSource(owner, knownAbove(item))} />}
              {item.owner_exception && (
                <span className="badge t-badge t-attention" data-testid="owner-exception">
                  Outside the operations team
                </span>
              )}
            </span>
          )}
        </Fact>
        {item.owner_exception && typeof owner.value === "string" && (
          <Fact label="Reason for the exception">
            <span data-testid="owner-exception-reason">{item.owner_exception_reason}</span>
            <span className="muted">
              {" "}
              · the owner&apos;s own reason, changed on{" "}
              <Link to={`/owners/${encodeURIComponent(owner.value)}`}>the page of the owner</Link>
            </span>
          </Fact>
        )}
        <Fact label="Operator" change={mayChange && "operator_hid"}>
          <Operator effective={item.effective.operator_hid} testId="operator" />
        </Fact>
        <Fact
          label="Location"
          change={mayChange && "location_hid"}
          more={
            typeof location.value === "string" && (
              <ItemsHere
                hid={location.value}
                name={effectiveLabel(location)}
                testId="items-at-location"
              />
            )
          }
        >
          {typeof location.value === "string" && (
            <span data-testid="location" data-source={location.source}>
              <Link
                to={placePath("location", location.value)}
                {...(locationInherited ? { className: "link-inherited" } : {})}
              >
                {effectiveLabel(location)}
              </Link>
              <FromAbove effective={location} />
            </span>
          )}
        </Fact>
        <Fact
          label="Site"
          more={
            location.site &&
            location.site_hid && (
              <ItemsHere hid={location.site_hid} name={location.site} testId="items-at-site" />
            )
          }
        >
          {location.site && location.site_hid && (
            <Link to={placePath("site", location.site_hid)} data-testid="site">
              {location.site}
            </Link>
          )}
        </Fact>
        <Fact label="Region">
          {location.region && location.region_hid && (
            <Link to={placePath("region", location.region_hid)} data-testid="region">
              {location.region}
            </Link>
          )}
        </Fact>
        {typeof planned.value === "string" && (
          <Fact label="Planned location">
            <span data-testid="planned-location" data-source={planned.source}>
              Planned for{" "}
              <Link
                to={placePath("location", planned.value)}
                {...(isFromAbove(planned) ? { className: "link-inherited" } : {})}
              >
                {effectiveLabel(planned)}
              </Link>
              , when that place is made active
            </span>
            <FromAbove effective={planned} />
          </Fact>
        )}
        {/* 0.9.5: the standing among the first facts, with Change to a move (P-189). */}
        <Fact label="Lifecycle state" change={mayChange && "to"} form="move">
          {standing.state && (
            <span
              data-testid="standing-fact"
              className={standing.inherited ? "inherited" : undefined}
            >
              {[standing.state, standing.disposition, onlineText(standing.online)]
                .filter(Boolean)
                .join(" · ")}
            </span>
          )}
        </Fact>
        {/* 0.9.27: how a monitor watches it, changed where its intent is (P-389). */}
        <Fact
          label="Watch"
          change={mayChange && item.lifecycle_state !== null && "watch"}
          form="standing"
        >
          <span data-testid="watch-fact">{watchLabel(item.watch)}</span>
        </Fact>
        <Fact label="Management address">
          <ManagementAddresses addresses={item.addresses} />
        </Fact>
        <Fact label="Quantity">{String(item.quantity)}</Fact>
        <Fact label="Tags">{item.tags.join(", ")}</Fact>
        <Fact label="Description">{item.description}</Fact>
        <Fact label="Comments" change={mayChange && "comments"}>
          {item.comments}
        </Fact>
        <Fact label="Procured">{item.procured_on}</Fact>
        <Fact label="Delivered">{item.delivered_on}</Fact>
        <Fact label="In service">{item.in_service_on}</Fact>
        <Fact label="Warranty">
          {(item.warranty_start || item.warranty_end) &&
            `${item.warranty_start ?? "…"} to ${item.warranty_end ?? "…"}`}
        </Fact>
        <Fact label="Created">
          <Time at={item.created_at} />
        </Fact>
        <Fact label="Changed">
          <Time at={item.updated_at} />
        </Fact>
        <Fact label="HID">
          <span className="mono">{item.hid}</span>
        </Fact>
      </dl>
    </Part>
  );
}

interface DoingProps {
  item: Item;
  choices: readonly Choice[] | undefined;
  mayEdit: boolean;
  onChanged: (text: string) => void;
  onReload: () => void;
}

/**
 * How the item is doing. Three facts are kept apart: the condition, which a person
 * records; what is observed, with the moment it was seen; and the intent, which is under
 * Lifecycle. The health is what the server makes of the three, with its reasons.
 */
function Doing({ item, choices, mayEdit, onChanged, onReload }: DoingProps) {
  const intent = item.effective.expected_online.value;
  // 0.9.25: the condition is a form of details, as every record's (P-374 (1)).
  const conditionSpecs: FieldSpec[] = [
    {
      name: "condition",
      label: "Condition",
      kind: "choice",
      blank: "Nobody has said",
      options: choiceOptions(choices, CONDITION_LIST, item.condition),
      hint: "Untested is new and not yet tried, and so of unknown health",
    },
  ];

  return (
    <Part
      id="doing"
      title="Condition and health"
      value={[
        healthLabel(item.health.value),
        `condition ${choiceLabel(choices, CONDITION_LIST, item.condition).toLowerCase() || "not said"}`,
        ...(typeof intent === "boolean"
          ? [intent ? "expected online" : "not expected online"]
          : []),
      ].join(", ")}
    >
      <dl className="facts">
        <dt>Health</dt>
        <dd>
          <HealthWithReasons health={item.health} testId="health" />
        </dd>
        <dt>Condition</dt>
        <dd data-testid="condition" data-condition={item.condition ?? ""}>
          {choiceLabel(choices, CONDITION_LIST, item.condition) || (
            <span className="muted">Nobody has said</span>
          )}
        </dd>
        <dt>Observed</dt>
        <dd data-testid="observed" data-observed={item.observed_status ?? ""}>
          <ObservedText status={item.observed_status} at={item.observed_at} />
        </dd>
        <StatesInTools
          registrations={item.registrations}
          throughGroups={item.group_registrations}
        />
        <dt>Expected online</dt>
        <dd>{typeof intent === "boolean" ? intent ? "Yes" : "No" : <Dash />}</dd>
      </dl>
      <p className="hint">
        The condition is the state of the hardware as a person knows it. It holds while the item is
        on a shelf. Observed is what the network shows of the item, or Present: what a person saw of
        something never on the network. Health comes from the two, and from whether the item is
        expected online, each time the item is read. None of them moves the item in the lifecycle:
        make a move under Lifecycle, with its own reason.
        {!item.is_major &&
          " A minor item inherits neither: each is a fact about one piece of hardware."}
      </p>
      {mayEdit && (
        <>
          <OpensForms
            of={[
              ["condition", "Record the condition"],
              ["observed", "Record what is seen"],
            ]}
          />
          <OpenedForm name="condition" id="set-condition" title="Record the condition">
            <EditForm<Item, Schemas["ItemPatch"]>
              specs={conditionSpecs}
              record={item}
              save={(body) =>
                api.request("patch", "/api/v1/items/{hid}", { path: { hid: item.hid }, body })
              }
              onSaved={() => onChanged(saved("Condition"))}
              onReload={onReload}
              submitLabel="Save condition"
            />
          </OpenedForm>
          <OpenedForm name="observed" id="set-observed" title="Record what is seen">
            <WhatIsSeen item={item} onChanged={onChanged} onReload={onReload} />
          </OpenedForm>
        </>
      )}
    </Part>
  );
}

/** The form of what is seen, with its own refusal, which goes with it when it is closed. */
function WhatIsSeen({
  item,
  onChanged,
  onReload,
}: Pick<DoingProps, "item" | "onChanged" | "onReload">) {
  const seeing = useAction(item.row_version, item.hid);
  return (
    <Observation
      whose={itemName(item)}
      status={item.observed_status}
      busy={seeing.busy}
      error={seeing.error}
      onReload={onReload}
      onChange={async (patch, done) => {
        const result = await seeing.run(() =>
          api.request("patch", "/api/v1/items/{hid}", {
            path: { hid: item.hid },
            body: { row_version: item.row_version, ...patch },
          }),
        );
        if (result.ok) onChanged(done);
        return result.ok;
      }}
    />
  );
}

/** What the line of Values in force says: how many there are, and how many are the model's. */
function inForceText(item: Item): string {
  const held = IN_FORCE.filter(([field]) => item.effective[field].source !== "none");
  const model = held.filter(([field]) => item.effective[field].source === "catalog").length;
  if (held.length === 0) return "none";
  return model === 0 ? `${held.length}` : `${held.length}, ${model} from the catalog`;
}

/** Every field the item inherits: the value in force, and where it came from. */
function ValuesInForce({ item, choices }: { item: Item; choices: readonly Choice[] | undefined }) {
  // The text of a value in force: a platform by the label of its list.
  const text = (field: InForceField) =>
    field === "platform"
      ? platformText(choices, item.effective.platform)
      : effectiveText(item.effective[field]);
  const sorting = useSorting(IN_FORCE, {
    field: ([, label]) => label,
    // A date is sorted as a date, a decimal as a number, yes or no and a platform as its
    // word, and none is last.
    value: ([field]) => {
      const shown = text(field);
      if (field === "do_not_renew" || field === "platform") return shown || null;
      return INHERITED_DATES.has(field) ? dateValue(shown) : decimalValue(shown);
    },
    // 0.8.0: the weight's source as its cell says it (P-155).
    source: ([field]) =>
      field === "support_weight"
        ? weightSource(item.effective.support_weight, "item")
        : sourceLabel(item.effective[field]),
  });
  return (
    <Part id="values" title="Values in force" value={inForceText(item)}>
      <p className="hint">
        A blank on the item inherits from its catalog entry. A value set on the item overrides it.
      </p>
      <div className="scroll">
        <table className="narrow">
          <caption className="visually-hidden">Values in force, each with its source</caption>
          <thead>
            <tr>
              <SortTh sort={sorting} column="field">
                Field
              </SortTh>
              <SortTh sort={sorting} column="value">
                Value in force
              </SortTh>
              <SortTh sort={sorting} column="source">
                Source
              </SortTh>
            </tr>
          </thead>
          <tbody>
            {sorting.rows.map(([field, label]) => {
              const effective = item.effective[field];
              const inherited = isInherited(effective);
              return (
                <tr key={field} data-field={field} data-source={effective.source}>
                  <th scope="row">{label}</th>
                  <td
                    className={inherited ? "inherited" : undefined}
                    title={sourceHint(effective) || undefined}
                  >
                    {text(field) || <Dash />}
                    {/* 0.8.0: a weight raised to the minimum of a major item (P-155). */}
                    {field === "support_weight" && (
                      <Raised weight={item.effective.support_weight} kind="item" />
                    )}
                  </td>
                  <td className={inherited ? "inherited" : undefined}>
                    {/* 0.8.0: the default of a major item names its setting (P-155). */}
                    {field === "support_weight"
                      ? weightSource(item.effective.support_weight, "item")
                      : sourceLabel(effective)}
                    <span className="visually-hidden"> ({effective.source})</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {/* 0.9.4: why it has each value, the walk of each as a row of boxes (P-176); folded
          until it is asked for since 0.9.6 (P-198). */}
      <WhyEachValue
        of="item"
        hid={item.hid}
        version={`${item.row_version} ${JSON.stringify(item.effective)}`}
      >
        <p className="hint" id="walks-intro">
          It looks at these records in order: its own, then its groups, then the item it is in or
          its host, and that one's groups. For the operator, it then looks at its location. The
          first that holds a value decides, and the rest are passed over.
        </p>
      </WhyEachValue>
    </Part>
  );
}

interface LifecycleProps {
  item: Item;
  rules: readonly Rule[];
  choices: readonly Choice[] | undefined;
  mayEdit: boolean;
  mayForce: boolean;
  onChanged: (text: string) => void;
  onReload: () => void;
}

/** The item's standing, and the two ways to change it: a move, and an edit within a state. */
function Lifecycle(props: LifecycleProps) {
  const { item, rules, choices, mayEdit } = props;
  const standing = standingOf(item);
  const lighter = standing.inherited ? "inherited" : undefined;
  const allowed = dispositionsIn(rules, item.lifecycle_state, item.disposition);
  const hint =
    allowed.length > 0
      ? `An item in ${item.lifecycle_state} is ${allowed.join(" or ")}.`
      : `An item in ${item.lifecycle_state} carries no disposition.`;

  return (
    <Part
      id="lifecycle"
      title="Lifecycle"
      value={
        standing.state ? (
          <>
            {standing.state}
            {!standing.inherited && item.state_changed_at && (
              <>
                {" since "}
                <Time at={item.state_changed_at} />
              </>
            )}
          </>
        ) : (
          "no state"
        )
      }
    >
      {/* The standing in force. For a minor item with no state of its own it is that of
          the item above it, shown lighter, and the page says whose it is. */}
      <dl
        className="facts"
        data-testid="standing"
        data-source={item.effective.lifecycle_state.source}
      >
        <dt>State</dt>
        <dd data-testid="state" className={lighter}>
          {standing.state ?? <Dash />}
        </dd>
        <dt>Disposition</dt>
        <dd data-testid="disposition" className={lighter}>
          {standing.disposition ?? <Dash />}
        </dd>
        <dt>Intent</dt>
        <dd data-testid="intent" className={lighter}>
          {onlineText(standing.online) || <Dash />}
        </dd>
        <dt>Watch</dt>
        <dd data-testid="watch">{watchLabel(item.watch)}</dd>
        <dt>Reason</dt>
        <dd>{choiceLabel(choices, "state_reason", item.state_reason) || <Dash />}</dd>
        <dt>Since</dt>
        <dd>
          <Time at={item.state_changed_at} />
        </dd>
      </dl>
      {!item.is_major && !item.lifecycle_state && (
        <p data-testid="standing-inherited">
          {standing.inherited && standing.sourceHid ? (
            <>
              This minor item has no state of its own. Its state, disposition and intent are those
              of{" "}
              <Link to={`/items/${encodeURIComponent(standing.sourceHid)}`}>
                {standing.sourceHid === item.parent?.hid
                  ? item.parent.name
                  : "the nearest item above it that has a state"}
              </Link>
              , taken together, and follow it. Moving it to a state gives it a standing of its own.
            </>
          ) : (
            "This minor item has no state of its own, and no item above it has one either."
          )}
        </p>
      )}
      {mayEdit && mayInheritAgain(item) && (
        <InheritAgain item={item} onChanged={props.onChanged} onReload={props.onReload} />
      )}
      {mayEdit && (
        <OpensForms
          of={[
            ["move", "Move to another state"],
            ...(item.lifecycle_state
              ? [["standing", "Change the disposition, Expected online or Watch"] as const]
              : []),
          ]}
        />
      )}
      {mayEdit && (
        <OpenedForm name="move" id="move" title="Move to another state">
          <Transition {...props} />
        </OpenedForm>
      )}
      {mayEdit && item.lifecycle_state && (
        <OpenedForm
          name="standing"
          id="standing-form"
          title="Change the disposition, Expected online or Watch"
        >
          <p className="hint">
            Within a state this is an ordinary change. {hint} The state itself is changed by a move.
          </p>
          <WithinState
            item={item}
            rules={rules}
            onChanged={props.onChanged}
            onReload={props.onReload}
          />
        </OpenedForm>
      )}
    </Part>
  );
}

/** The value of a yes-or-no select for an intent: blank for none. */
function intentValue(online: boolean | null | undefined): string {
  return online === true ? "true" : online === false ? "false" : "";
}

/**
 * Change an item's disposition and intent within its state (P-191). Only what the rule of
 * the state allows is offered, as the server's check has it: the dispositions of the rule,
 * None only where it asks for none, and for Expected online only Yes where the disposition
 * chosen must be online and only No where it may not be. What the item has now is offered
 * all the same, allowed or not, and a disposition that allows one intent alone sets it. The
 * server judges the change; only what differs is sent. 0.9.27: a form of details, as every
 * record's (P-384), and how a monitor watches the item while it is expected online (P-389).
 */
function WithinState({
  item,
  rules,
  onChanged,
  onReload,
}: Pick<LifecycleProps, "item" | "rules" | "onChanged" | "onReload">) {
  const state = item.lifecycle_state;
  const offered = standingChoices(rules, state, item.disposition);
  const intents = (values: FormValues) =>
    [true, false]
      .filter(
        (value) =>
          intentChoices(rules, state, String(values.disposition ?? "") || null).includes(value) ||
          value === item.expected_online,
      )
      .map((value) => ({ value: intentValue(value), label: value ? "Yes" : "No" }));
  const specs: FieldSpec[] = [
    {
      name: "disposition",
      label: "Disposition",
      kind: "choice",
      ...(offered.none || !item.disposition ? { blank: "None" } : {}),
      options: DISPOSITIONS.filter(
        (name) => offered.dispositions.includes(name) || name === item.disposition,
      ).map((name) => ({ value: name, label: name })),
      // An intent the disposition chosen does not allow gives way to the one it does.
      fills: (value): FormValues => {
        const now = intentChoices(rules, state, String(value) || null);
        return now.length === 1 ? { expected_online: intentValue(now[0]) } : {};
      },
    },
    {
      name: "expected_online",
      label: "Expected online",
      kind: "tristate",
      // An item with a state is expected online or it is not: no blank to choose.
      ...(item.expected_online == null ? { blank: "—" } : {}),
      optionsFrom: intents,
    },
    { name: "watch", label: "Watch", kind: "choice", options: WATCHES, hint: WATCH_HINT },
  ];

  return (
    <EditForm<Item, Schemas["ItemPatch"]>
      specs={specs}
      record={item}
      save={(body) =>
        api.request("patch", "/api/v1/items/{hid}", { path: { hid: item.hid }, body })
      }
      onSaved={() => onChanged(saved("Standing"))}
      onReload={onReload}
      submitLabel="Save standing"
    />
  );
}

/**
 * Return a minor item that has a state of its own to the standing of the item it is in.
 * It is a move to no state, recorded like any other.
 */
function InheritAgain({
  item,
  onChanged,
  onReload,
}: Pick<LifecycleProps, "item" | "onChanged" | "onReload">) {
  const action = useAction(item.row_version, item.hid);
  const above = item.parent ? item.parent.name : "the item it is in";

  async function inherit() {
    const result = await action.run(() =>
      api.request("post", "/api/v1/items/{hid}/transition", {
        path: { hid: item.hid },
        body: { row_version: item.row_version, to: null },
      }),
    );
    if (result.ok) onChanged(`The item has the standing of ${above} again.`);
  }

  return (
    <section aria-labelledby="inherit-again" className="panel t-panel">
      <h3 id="inherit-again">A state of its own</h3>
      <Problem error={action.error} onReload={onReload} />
      <p>
        This minor item has a state of its own, so it does not follow {above}. Return it to drop its
        own state, disposition and intent together. The history records the move like any other.
      </p>
      <p className="actions">
        <button type="button" onClick={inherit} disabled={action.busy}>
          Return to the standing of {above}
        </button>
      </p>
    </section>
  );
}

/** Move an item to another state, recording who, when, from, to and why. */
function Transition({ item, rules, choices, mayForce, onChanged, onReload }: LifecycleProps) {
  const [force, setForce] = useState(false);
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [disposition, setDisposition] = useState("");
  const [online, setOnline] = useState("");
  const form = useRef<HTMLFormElement>(null);
  useHeldInView(form);
  const action = useAction(item.row_version, item.hid);
  const targets = nextStates(rules, item.lifecycle_state, force);
  const target = targets.includes(to) ? to : "";
  const reasons = choiceOptions(choices, "state_reason");
  const dispositions = dispositionsIn(rules, target, item.disposition);
  const known = ["to", "reason", "disposition", "expected_online", "force"];
  const refused = fieldErrors(action.error, known).shown;
  useUnsaved(action.busy || force || [to, reason, disposition, online].some((one) => one !== ""));

  async function submit(event: FormEvent) {
    event.preventDefault();
    // What is left as the rules have it is not sent, so that the rules decide it.
    const body: Schemas["Transition"] = { row_version: item.row_version, to: target };
    if (reason) body.reason = reason;
    if (disposition && dispositions.includes(disposition)) body.disposition = disposition;
    if (online) body.expected_online = online === "true";
    if (force) body.force = true;
    const result = await action.run(() =>
      api.request("post", "/api/v1/items/{hid}/transition", { path: { hid: item.hid }, body }),
    );
    if (!result.ok) return;
    // 0.9.25: the form stays as the item is read again, and begins again for the next move
    // (P-374 (1)).
    begin();
    onChanged(`Item moved to ${target}.`);
  }

  /** Nothing chosen, for the next move. What is chosen stays through Reload. */
  function begin() {
    setTo("");
    setReason("");
    setDisposition("");
    setOnline("");
    setForce(false);
  }

  return (
    <>
      {targets.length === 0 ? (
        <p>
          An item in {item.lifecycle_state} does not move on.
          {mayForce ? " An Admin may force a move." : ""}
        </p>
      ) : (
        !item.lifecycle_state && (
          <p className="hint">
            {item.is_major
              ? "An item with no state may be given any."
              : "A minor item with no state of its own may be given any."}
          </p>
        )
      )}
      <form onSubmit={submit} className="stack" noValidate ref={form}>
        <Problem error={action.error} shown={known} onReload={onReload} />
        <div className="fields">
          <SelectField
            label="Move to"
            name="to"
            value={target}
            onChange={setTo}
            required
            error={refused.to}
            disabled={targets.length === 0}
          >
            <option value="">Choose a state</option>
            {targets.map((state) => (
              <option key={state} value={state}>
                {state}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Reason"
            name="reason"
            value={reason}
            onChange={setReason}
            required={force}
            error={refused.reason}
            hint={force ? "A forced move needs a reason" : "Optional"}
          >
            <option value="">No reason given</option>
            {reasons.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Disposition"
            name="disposition"
            value={dispositions.includes(disposition) ? disposition : ""}
            onChange={setDisposition}
            error={refused.disposition}
            disabled={target === "" || dispositions.length === 0}
            hint={
              target !== "" && dispositions.length === 0
                ? `An item in ${target} carries none`
                : "Optional"
            }
          >
            <option value="">As the rules set it</option>
            {dispositions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Expected online"
            name="expected_online"
            value={online}
            onChange={setOnline}
            error={refused.expected_online}
            hint={
              target !== "" && !mayBeOnline(rules, target)
                ? `An item in ${target} is not expected online`
                : "Optional"
            }
          >
            <option value="">As the rules set it</option>
            <option value="true">Yes</option>
            <option value="false">No</option>
          </SelectField>
        </div>
        {mayForce && item.lifecycle_state && (
          <CheckField
            label="Force a move the rules do not list"
            name="force"
            checked={force}
            onChange={setForce}
            hint="For an Admin, with a reason. The move is marked as forced in the history."
            error={refused.force}
          />
        )}
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy || target === ""}>
            Move
          </button>
          <CloseButton />
        </p>
      </form>
    </>
  );
}

interface DetailsProps {
  item: Item;
  choices: readonly Choice[] | undefined;
  onSaved: () => void;
  onReload: () => void;
}

/** The form for everything about an item but its state. Only what was changed is sent. */
function Details({ item, choices, onSaved, onReload }: DetailsProps) {
  const owners = useOwnerOptions();
  const tags = useTags();
  // 0.9.23: quietly, as the record has changed: an owner made meanwhile is offered.
  useReloadOn(item.row_version, () => {
    owners.refresh();
    tags.refresh();
  });
  const specs = useMemo<FieldSpec[]>(() => {
    const { catalog, owner } = item;
    // 0.9.8: what the fields of what it runs on need of the form (P-250).
    const hosting = {
      kindOf: (hid: string) =>
        hid === catalog?.hid ? catalog.kind : (entrySeen(hid)?.kind ?? undefined),
      host: item.host,
      observed: item.observed_host
        ? { hid: item.observed_host.hid, label: pickLabel(item.observed_host) }
        : null,
      self: item.hid,
    };
    // The owners to choose from, the item's own among them as the item names it, also
    // when the list no longer brings it. One outside the team says so, with its reason.
    const offered = withCurrent(
      owners.data,
      owner && ownerOption({ ...owner, exception_reason: item.owner_exception_reason }),
    );
    return [
      {
        name: "catalog_entry_hid",
        label: "Catalog entry",
        // 0.9.6: searched for, not a list of every model (P-200).
        kind: "entry",
        blank: "No catalog entry",
        options: catalog ? [{ value: catalog.hid, label: entryLabel(catalog) }] : [],
        heading: "Identity",
        // 0.9.8: a model of a kind that runs on no host clears what it runs on (P-250).
        hintFrom: (values) => hostClearedHint(hosting, values),
      },
      {
        name: "serial_number",
        label: "Serial number",
        kind: "text",
        maxLength: 100,
        // 0.9.8: a virtual context's is its host's, or names its host (P-251).
        ...(item.is_major
          ? contextSerial({
              kindOf: hosting.kindOf,
              hostThen: hostValue(item),
              hostSerial:
                item.effective.serial_number.source === "host" &&
                typeof item.effective.serial_number.value === "string"
                  ? item.effective.serial_number.value
                  : null,
            })
          : {}),
      },
      { name: "asset_tag", label: "Asset tag", kind: "text", maxLength: 100 },
      {
        name: "name",
        label: "Name",
        kind: "text",
        maxLength: 200,
        hint: "Left blank, the hostname is shown",
      },
      { name: "hostname", label: "Hostname", kind: "text", maxLength: 255 },
      { name: "fqdn", label: "FQDN", kind: "text", maxLength: 255 },
      {
        name: "mac_address",
        label: "MAC address",
        kind: "text",
        maxLength: 40,
        hint: "In any common notation",
      },
      {
        name: "quantity",
        label: "Quantity",
        kind: "integer",
        required: true,
        hint: "Seats or licences",
      },
      // 0.9.8: what it runs on, where its model is of a kind that does (P-250).
      ...(item.is_major ? hostSpecs(hosting) : []),
      {
        name: "owner_hid",
        label: "Owner",
        kind: "choice",
        blank: aboveItem(item) ? "None of its own" : "No owner",
        options: offered,
      },
      {
        name: "operator_hid",
        label: "Operator",
        kind: "operator",
        blank: "None of its own",
        options: item.operator
          ? [{ value: item.operator.hid, label: operatorOptionLabel(item.operator) }]
          : [],
      },
      {
        name: "location_hid",
        label: "Location",
        kind: "location",
        blank: aboveItem(item) ? "None of its own" : "No location",
        options: item.location ? [{ value: item.location.hid, label: item.location.path }] : [],
      },
      {
        name: "planned_location_hid",
        label: "Planned location",
        kind: "planned_location",
        blank: aboveItem(item) ? "None of its own" : "No plan",
        options: item.planned_location
          ? [{ value: item.planned_location.hid, label: item.planned_location.path }]
          : [],
        hint: PLAN_HINT,
      },
      {
        name: "record_status",
        label: "Record status",
        kind: "choice",
        options: SETTABLE_STATUSES,
        hint: "Counts and default views leave out drafts",
      },
      { name: "description", label: "Description", kind: "longtext", maxLength: 10000 },
      { name: "comments", label: "Comments", kind: "longtext", maxLength: 10000 },
      {
        name: "tags",
        label: "Tags",
        kind: "set",
        // Every tag there is, and any the item carries that the list did not bring.
        options: [...new Set([...(tags.data ?? []).map((tag) => tag.label), ...item.tags])].map(
          (label) => ({ value: label, label }),
        ),
        hint: TAG_HINT,
      },
      { name: "procured_on", label: "Procured on", kind: "date", heading: "Dates" },
      { name: "delivered_on", label: "Delivered on", kind: "date" },
      { name: "in_service_on", label: "In service on", kind: "date" },
      { name: "warranty_start", label: "Warranty start", kind: "date" },
      { name: "warranty_end", label: "Warranty end", kind: "date" },
      {
        name: "est_value",
        label: "Estimated value",
        kind: "decimal",
        places: 2,
        heading: "Overrides of what the catalog entry says",
      },
      { name: "support_weight", label: "Support weight", kind: "decimal", places: 2 },
      { name: "annual_support_cost", label: "Annual support cost", kind: "decimal", places: 2 },
      { name: "end_of_sale", label: "End of sale", kind: "date" },
      { name: "end_of_sw_support", label: "End of software support", kind: "date" },
      { name: "end_of_hw_support", label: "End of hardware support", kind: "date" },
      { name: "ldos", label: "Last day of support (LDoS)", kind: "date" },
      {
        // Its own word on renewing its support: blank has its model's (D-182).
        name: "do_not_renew",
        label: "Not to be renewed",
        kind: "tristate",
        blank: "As its model says",
      },
      {
        // 0.9.30: its own platform, where it runs another than its model's (P-393).
        name: "platform",
        label: "Platform",
        kind: "choice",
        blank: "As its model says",
        options: choiceOptions(choices, PLATFORM_LIST, item.platform),
      },
    ];
  }, [item, owners.data, tags.data, choices]);

  // Under each field that inherits: what a blank shows, or that it is set here.
  const hints: Record<string, string> = {};
  for (const [field] of INHERITED) {
    hints[field] = inheritHint(
      item[field],
      item.effective[field].source === "own" ? null : item.effective[field],
    );
  }
  // 0.8.0: a weight in force raised to the minimum of a major item says so (P-155).
  const raised = raisedText(item.effective.support_weight, "item");
  if (raised) hints.support_weight = `${hints.support_weight} ${raised}.`;
  hints.do_not_renew = notRenewedHint(item);
  hints.platform = platformHint(
    item.platform,
    item.effective.platform,
    choices,
    item.catalog !== null,
  );
  // The location and the planned location of an item that has something above it:
  // with one of its own the form says that it is an override and how to give it up;
  // with none it shows the one in force from above, before one is chosen.
  const above = aboveItem(item);
  const ownerHint = descentHint("owner", "item", item.owner_hid, item.effective.owner_hid, above);
  if (ownerHint) hints.owner_hid = ownerHint;
  const whereHint = descentHint(
    "location",
    "item",
    item.location_hid,
    item.effective.location_hid,
    above,
  );
  if (whereHint) hints.location_hid = whereHint;
  const planHint = descentHint(
    "planned",
    "item",
    item.planned_location_hid,
    item.effective.planned_location_hid,
    above,
  );
  hints.planned_location_hid = [PLAN_HINT, planHint].filter(Boolean).join(" ");
  // The operator: with one of its own the form says how to give it up; with none it
  // shows the one in force from above, read-only, before anybody is chosen.
  hints.operator_hid = item.operator_hid
    ? `${OPERATOR_HINT} Set here: clear it to take the operator from above again, if there is one.`
    : OPERATOR_HINT;
  const notes = {
    ...(item.operator_hid
      ? {}
      : {
          operator_hid: <OperatorNote effective={item.effective.operator_hid} what="item" />,
        }),
    ...(isFromAbove(item.effective.owner_hid)
      ? {
          owner_hid: (
            <OwnerNote
              effective={item.effective.owner_hid}
              from={ownerSource(item.effective.owner_hid, knownAbove(item))}
              what="item"
            />
          ),
        }
      : {}),
    ...(isFromAbove(item.effective.location_hid)
      ? {
          location_hid: (
            <PlaceNote kind="location" effective={item.effective.location_hid} what="item" />
          ),
        }
      : {}),
    ...(isFromAbove(item.effective.planned_location_hid)
      ? {
          planned_location_hid: (
            <PlaceNote kind="planned" effective={item.effective.planned_location_hid} what="item" />
          ),
        }
      : {}),
  };
  const ready = !owners.loading && !tags.loading;

  return (
    <OpenedForm name="details" id="details" title="Details" level={2} ready={ready}>
      <Problem error={owners.error ?? tags.error} />
      {!ready && <UnderWay words={LOADING} />}
      {ready && (
        <EditForm<Item & { [HOST_FIELD]: string }, Schemas["ItemPatch"]>
          specs={specs}
          // 0.9.8: what it runs on as one field, an item or a group (P-250).
          record={{ ...item, [HOST_FIELD]: hostValue(item) }}
          hints={hints}
          notes={notes}
          save={(body) =>
            api.request("patch", "/api/v1/items/{hid}", {
              path: { hid: item.hid },
              body: sentHost(body),
            })
          }
          onSaved={onSaved}
          onReload={onReload}
        />
      )}
    </OpenedForm>
  );
}

interface RecordStatusProps {
  item: Item;
  onChanged: (text: string) => void;
  onReload: () => void;
}

/** Retire an item, or bring a retired one back. Nothing is ever deleted. */
function RecordStatus({ item, onChanged, onReload }: RecordStatusProps) {
  const action = useAction(item.row_version, item.hid);
  const name = itemName(item);
  // 0.9.8: what runs on it is named before the question is answered, and goes with it (P-247).
  const hosted = useHostedQuestion("item", item.hid, item.hosted_count);

  async function retire() {
    // What went with it is what the server says retired with it, not what was listed.
    const result = await action.run(() => retireItem(item, item.hosted_count));
    if (result.ok) onChanged(itemRetiredText(result.value));
  }

  /** Bring the item back: as it was, or with another location, or none, in the same change. */
  async function bringBack(location?: string | null) {
    const result = await action.run(() =>
      api.request("patch", "/api/v1/items/{hid}", {
        path: { hid: item.hid },
        body: {
          row_version: item.row_version,
          record_status: "active",
          ...(location === undefined ? {} : { location_hid: location }),
        },
      }),
    );
    if (result.ok) onChanged("Item brought back.");
  }

  return (
    <Part
      id="retire"
      title={item.record_status === "retired" ? "Retired" : "Retire"}
      value={item.record_status === "retired" ? undefined : "can be brought back"}
      shown={item.record_status === "retired"}
    >
      <Problem error={action.error} onReload={onReload} labels={{ record_status: "" }} />
      {item.record_status === "retired" ? (
        <>
          <p>
            This item is retired. Counts and default views leave it out. Its record and history
            stay.
          </p>
          <p className="actions">
            <button type="button" onClick={() => bringBack()} disabled={action.busy}>
              Bring back as active
            </button>
          </p>
          {refusedForItsPlace(action.error) && (
            <BringBackElsewhere
              what="item"
              blank={item.is_major ? "No location" : "Where the item it is in is"}
              busy={action.busy}
              onBringBack={bringBack}
            />
          )}
        </>
      ) : (
        <>
          <p>
            Counts and default views leave out a retired item. Its record and history stay. It can
            be brought back.
          </p>
          <p className="actions">
            <ConfirmButton
              label="Retire item"
              title={retireWhat(name)}
              confirmLabel="Retire item"
              onConfirm={retire}
              disabled={action.busy}
              onOpen={hosted.onOpen}
              confirmDisabled={!hosted.ready}
            >
              {hosted.shown}
              <p>The item stays in the inventory and can be brought back.</p>
              {item.groups.length > 0 && (
                <p>
                  Its {item.groups.length === 1 ? "membership" : "memberships"} of{" "}
                  {item.groups.map((group) => group.name).join(", ")} end
                  {item.groups.length === 1 ? "s" : ""} today, and stay
                  {item.groups.length === 1 ? "s" : ""} on record with that day.
                </p>
              )}
            </ConfirmButton>
          </p>
        </>
      )}
    </Part>
  );
}

/**
 * Every change made to the item, newest first until a header is clicked: who, when, what
 * was and what is.
 */
function History({ item }: { item: Item }) {
  const { user } = useAuth();
  // 0.9.8: the user who made a change opens the user's page, for an Admin (P-240).
  const admin = allows(user.role, "admin");
  const [offset, setOffset] = useState(0);
  // The server sorts the events, over the whole history, each with its rows kept
  // together: another order starts at its first page.
  const sort = useServerSort<Schemas["AuditEventOut"]>({
    fields: HISTORY_SORT,
    onChange: () => setOffset(0),
  });
  // The version is part of the key, so the history is read again after every change.
  const history = sort.held(
    useLoad(`history ${item.hid} ${item.row_version} ${offset} ${sort.param ?? ""}`, (signal) =>
      api.request("get", "/api/v1/items/{hid}/history", {
        path: { hid: item.hid },
        query: {
          limit: HISTORY_PAGE,
          offset,
          // The contract has the sort as a list: this is a list of the one.
          ...sort.query,
        },
        signal,
      }),
    ),
  );
  const events = history.data?.items ?? [];
  const holdsAll = history.data !== undefined && history.data.total <= events.length;

  return (
    <Part
      id="history"
      title="History"
      unread={unreadText(history)}
      value={history.data && plural(history.data.total, "event")}
    >
      <Problem error={history.error} />
      {history.loading && !history.data && <UnderWay words={LOADING} />}
      {history.data && (
        <>
          <div className="scroll">
            <table className="history">
              <caption className="visually-hidden">
                Changes to this item, newest first until a header is pressed
              </caption>
              <thead>
                <tr>
                  <SortTh sort={sort.header("at", holdsAll)} column="at">
                    When
                  </SortTh>
                  <SortTh sort={sort.header("actor_name", holdsAll)} column="actor_name">
                    Who
                  </SortTh>
                  <SortTh sort={sort.header("action", holdsAll)} column="action">
                    Action
                  </SortTh>
                  <th scope="col">Field</th>
                  <th scope="col">Was</th>
                  <th scope="col">Is</th>
                </tr>
              </thead>
              {sort.arrange(events, holdsAll).map((event) => {
                const changes = event.changes.length > 0 ? event.changes : [{}];
                return (
                  <tbody key={event.hid} data-action={event.action}>
                    {changes.map((change, place) => {
                      const field = typeof change.field === "string" ? change.field : "";
                      return (
                        <tr key={`${event.hid} ${field || place}`}>
                          {place === 0 && (
                            <>
                              <td className="nowrap" rowSpan={changes.length}>
                                <Time at={event.at} />
                              </td>
                              <td rowSpan={changes.length}>
                                {/* 0.9.17: an agent's change, for its person (P-316). */}
                                {event.actor_name ? (
                                  <Actor event={event} admin={admin} />
                                ) : (
                                  <Dash />
                                )}
                              </td>
                              <td rowSpan={changes.length}>{event.action}</td>
                            </>
                          )}
                          <td>{field}</td>
                          <td>{field && formatValue(change.old)}</td>
                          <td>{field && formatValue(change.new)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                );
              })}
              {events.length === 0 && (
                <tbody>
                  <tr>
                    <td colSpan={6} className="muted">
                      No changes on record.
                    </td>
                  </tr>
                </tbody>
              )}
            </table>
          </div>
          <Pager
            total={history.data.total}
            limit={HISTORY_PAGE}
            offset={offset}
            noun="events"
            onChange={setOffset}
          />
        </>
      )}
    </Part>
  );
}
