import { type FormEvent, useCallback, useMemo, useState } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import {
  ADDRESS_ROLES,
  type Address,
  type AddressRef,
  addressRoleLabel,
  addressText,
  FAMILIES,
  familyLabel,
  mayBePrimary,
  networkText,
  newAddress,
  primaryAddress,
  primaryAddresses,
  primaryText,
  typedFamily,
} from "../lib/addresses";
import { type Removed, useAction, useLoad, useRemoved } from "../lib/hooks";
import { EVERY, useNetworkOptions, useRefreshAfterChanges } from "../lib/lists";
import type { FieldSpec } from "../lib/patch";
import { fieldErrors } from "../lib/problems";
import type { SortColumns } from "../lib/sort";
import { useSorting } from "../lib/useSorting";
import { LOADING, saved } from "../lib/words";
import { Unsaved } from "./Closing";
import { ConfirmButton } from "./ConfirmButton";
import { CheckField, SelectField, TextField } from "./Field";
import { Notice, Problem } from "./Problem";
import { EditForm } from "./RecordForm";
import { SortTh } from "./SortTh";
import { UnderWay } from "./UnderWay";

// The hints of the form that changes an address and of the one that adds it.
const ADDRESS_HINT = "IPv4 or IPv6, with no prefix length";
const PRIMARY_HINT =
  "Only a management address can be primary. Each family, IPv4 and IPv6, has one at most: the mark moves from the address of the same family that had it.";

/** The item or the device group whose addresses these are. */
export type AddressHolder = { item_hid: string } | { group_hid: string };

interface AddressesProps {
  holder: AddressHolder;
  /** What to call the holder in a sentence: "this item", "this group". */
  whose: string;
  mayEdit: boolean;
  /** An address was added, changed or removed: what the page shows of them is out of date. */
  onChanged?: () => void;
}

/**
 * The primary management addresses of a record, as its page states them among its
 * facts: one of each family, IPv4 and IPv6, either or neither.
 */
export function ManagementAddresses({ addresses }: { addresses: readonly AddressRef[] }) {
  const primaries = primaryAddresses(addresses);
  if (primaries.length === 0) return <span className="muted">—</span>;
  return (
    <ul className="plain-list" data-testid="mgmt-addresses">
      {primaries.map((primary) => (
        <li key={primary.hid} data-family={primary.family}>
          <span className="muted">{familyLabel(primary.family)} </span>
          <span className="mono">{primary.address}</span>
          {primary.network && <span className="muted"> ({primary.network})</span>}
        </li>
      ))}
    </ul>
  );
}

function holderFilter(holder: AddressHolder): string {
  const [field, value] =
    "item_hid" in holder ? ["item_hid", holder.item_hid] : ["group_hid", holder.group_hid];
  return JSON.stringify({ field, op: "eq", value });
}

// What the table of addresses is sorted by. An address under no network, and one that
// is no primary, has nothing in that column: it comes last.
const COLUMNS: SortColumns<Address> = {
  address: (address) => address.address,
  network: (address) => address.network?.label,
  role: (address) => addressRoleLabel(address.role),
  primary: primaryText,
};

/**
 * The addresses of one item or one device group: each with its network and its role,
 * the primary management addresses first. There may be a primary of each family, IPv4
 * and IPv6. Inventory may add an address, change one, remove one and mark one as the
 * primary of its family, which leaves the other family's alone. An address is removed
 * outright; the audit trail keeps what it was.
 */
export function Addresses({ holder, whose, mayEdit, onChanged }: AddressesProps) {
  const [done, setDone] = useState("");
  const [editing, setEditing] = useState("");
  const [adding, setAdding] = useState(false);
  const filter = holderFilter(holder);
  // 0.9.27: read again with what was read on show, so that the form of an address stays
  // with what was typed in it while another address is changed (P-386).
  const addresses = useLoad(`addresses ${filter}`, (signal) =>
    api.request("get", "/api/v1/addresses", {
      query: { filter, sort: ["-is_primary", "address"], limit: EVERY },
      signal,
    }),
  );
  const rows = addresses.data?.items ?? [];
  // The address whose form is open: none once its row has gone.
  const open = rows.find((address) => address.hid === editing) ?? null;
  // 0.9.36: read again after a change elsewhere on the page too, as Make it a stack moves the
  // addresses to the stack (P-409). Not while the form of an address is open: it would go with
  // its row, and what is typed in it. They are read again when it closes.
  const { refresh } = addresses;
  const shut = open === null;
  const readAgain = useCallback(() => {
    if (shut) refresh();
  }, [shut, refresh]);
  useRefreshAfterChanges(readAgain);
  const networks = useNetworkOptions();
  // 0.9.27: an address that someone else removed meanwhile is said above the table, and the
  // addresses are read again, so that its row goes, and its form (P-386).
  const removed = useRemoved(addresses.reload);
  // 0.9.27: one action for the rows, which takes the version of the address pressed: its
  // stale refusal stands in its row (P-386 (2)).
  const action = useAction(
    (hid) => rows.find((one) => one.hid === hid)?.row_version,
    undefined,
    removed.heard,
  );
  // The primary management addresses first, as the server lists them, until a header is
  // pressed.
  const sorting = useSorting(rows, COLUMNS);

  // 0.9.27: an address changed or removed from its row leaves the form of another open,
  // with what was typed in it (P-386).
  function changed(text: string) {
    setDone(text);
    addresses.reload();
    onChanged?.();
  }

  async function makePrimary(address: Address) {
    // 0.9.27: the button stays enabled while its change is out, so that pressed by the keyboard
    // it keeps it when refused; a press meanwhile is not sent, and says so (P-386 (5)).
    setDone("");
    // 0.9.33: the server takes the mark from the primary before it, which is then newer than the
    // page has it: a form open on that one is not sent until it is read again, and not refused
    // as someone else's change (P-397).
    const others = rows
      .filter((one) => one.is_primary && one.family === address.family)
      .map((one) => ({ version: one.row_version, hid: one.hid }));
    const result = await action.run(
      () =>
        api.request("patch", "/api/v1/addresses/{hid}", {
          path: { hid: address.hid },
          body: { row_version: address.row_version, is_primary: true },
        }),
      { version: address.row_version, hid: address.hid },
      others,
    );
    if (result.ok) {
      changed(
        `${address.address} is now the primary ${familyLabel(address.family)} management address.`,
      );
    }
  }

  async function remove(address: Address) {
    setDone("");
    const result = await action.run(() =>
      api.request("delete", "/api/v1/addresses/{hid}", { path: { hid: address.hid } }),
    );
    if (result.ok) changed(`Address ${address.address} removed.`);
  }

  return (
    <section aria-labelledby="addresses">
      <h2 id="addresses">Addresses</h2>
      <Problem error={addresses.error} />
      {/* A removal's refusal: it sends no version. */}
      <Problem error={action.refusal(null)} />
      <Problem error={removed.error} />
      <Notice text={done} />
      {addresses.loading && !addresses.data && <UnderWay words={LOADING} />}
      {addresses.data && rows.length === 0 && <p className="muted">No address on {whose}.</p>}
      {rows.length > 0 && <p className="hint">{PRIMARY_HINT}</p>}
      {rows.length > 0 && (
        <div className="scroll">
          <table className="narrow" data-testid="addresses">
            <caption className="visually-hidden">
              The addresses of {whose}, the primary management addresses first
            </caption>
            <thead>
              <tr>
                <SortTh sort={sorting} column="address">
                  Address
                </SortTh>
                <SortTh sort={sorting} column="network">
                  Network
                </SortTh>
                <SortTh sort={sorting} column="role">
                  Role
                </SortTh>
                <SortTh sort={sorting} column="primary">
                  Primary
                </SortTh>
                {mayEdit && (
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((address) => {
                const named = addressText({
                  address: address.address,
                  network: address.network?.label ?? null,
                });
                return (
                  <tr key={address.hid} data-address={address.address}>
                    <th scope="row" className="mono">
                      {address.address}
                    </th>
                    <td className={address.network ? undefined : "muted"}>
                      {networkText(address.network?.label)}
                    </td>
                    <td>{addressRoleLabel(address.role)}</td>
                    <td data-primary={address.is_primary ? address.family : undefined}>
                      {primaryText(address)}
                    </td>
                    {mayEdit && (
                      <td className="row-actions">
                        {mayBePrimary(address.role) && !address.is_primary && (
                          <button
                            type="button"
                            onClick={() => makePrimary(address)}
                            aria-label={`Make ${named} the primary ${familyLabel(address.family)} management address`}
                          >
                            Make primary
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={action.busy}
                          onClick={() => {
                            setDone("");
                            setAdding(false);
                            setEditing(address.hid);
                          }}
                          aria-label={`Change the address ${named}`}
                        >
                          Change
                        </button>
                        <ConfirmButton
                          label="Remove"
                          title={`Remove the address ${named}?`}
                          confirmLabel="Remove address"
                          onConfirm={() => remove(address)}
                          disabled={action.busy}
                        >
                          <p>
                            This removes the address from {whose} for good. The audit trail keeps
                            what it was.
                          </p>
                        </ConfirmButton>
                        <Problem error={action.refusal(address.hid)} onReload={addresses.reload} />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {mayEdit && open && (
        <EditAddress
          key={open.hid}
          address={open}
          networks={networks.data ?? []}
          onSaved={(address) => {
            setEditing("");
            changed(saved(`Address ${address.address}`));
          }}
          onReload={addresses.reload}
          onRemoved={removed.heard}
          onClose={() => {
            setEditing("");
            refresh();
          }}
        />
      )}
      {/* 0.9.25: offered once the addresses are read, so that the new one is offered as the
          primary of its family only where the record has none. */}
      {mayEdit && !adding && addresses.data && (
        <p className="actions">
          <button
            type="button"
            onClick={() => {
              setDone("");
              if (open) refresh();
              setEditing("");
              setAdding(true);
            }}
          >
            Add an address
          </button>
        </p>
      )}
      {mayEdit && adding && (
        <NewAddress
          holder={holder}
          networks={networks.data ?? []}
          primaries={FAMILIES.filter((family) => primaryAddress(rows, family) !== null)}
          onCancel={() => setAdding(false)}
          onCreated={(address) => {
            setAdding(false);
            changed(`Address ${address.address} added.`);
          }}
        />
      )}
      {mayEdit && <Problem error={networks.error} />}
    </section>
  );
}

interface Named {
  value: string;
  label: string;
}

interface EditAddressProps {
  address: Address;
  networks: readonly Named[];
  onSaved: (address: Address) => void;
  onReload: () => void;
  onRemoved: Removed["heard"];
  onClose: () => void;
}

/**
 * Change an address. 0.9.27: it stays, with what was typed, while the addresses are read
 * again, and takes the address read again. Reload drops what was typed (P-386).
 */
function EditAddress(props: EditAddressProps) {
  const { address, networks, onSaved, onReload, onRemoved, onClose } = props;
  const specs = useMemo<FieldSpec[]>(
    () => [
      {
        name: "address",
        label: "Address",
        kind: "text",
        required: true,
        maxLength: 45,
        hint: ADDRESS_HINT,
      },
      {
        name: "network_hid",
        label: "Network",
        kind: "choice",
        blank: "No network",
        options: networks,
      },
      { name: "role", label: "Role", kind: "choice", options: ADDRESS_ROLES },
      {
        name: "is_primary",
        label: `The primary ${familyLabel(address.family)} management address`,
        kind: "boolean",
        hint: PRIMARY_HINT,
      },
    ],
    [networks, address.family],
  );
  return (
    <section className="panel t-panel" aria-labelledby="edit-address">
      <h3 id="edit-address">The address {address.address}</h3>
      <EditForm<Address, Schemas["AddressPatch"]>
        closes
        specs={specs}
        record={address}
        save={(body) =>
          api.request("patch", "/api/v1/addresses/{hid}", { path: { hid: address.hid }, body })
        }
        onSaved={onSaved}
        onReload={onReload}
        onRemoved={onRemoved}
        submitLabel="Save address"
      />
      <p className="actions">
        <button type="button" onClick={onClose}>
          Close
        </button>
      </p>
    </section>
  );
}

interface NewAddressProps {
  holder: AddressHolder;
  networks: readonly Named[];
  /**
   * The families the record has a primary management address of already. The first
   * management address of a family is offered as its primary.
   */
  primaries: ReadonlyArray<4 | 6>;
  onCancel: () => void;
  onCreated: (address: Address) => void;
}

function NewAddress({ holder, networks, primaries, onCancel, onCreated }: NewAddressProps) {
  const [address, setAddress] = useState("");
  const [network, setNetwork] = useState("");
  const [role, setRole] = useState("management");
  // Until the reader says, the first management address of its family is the primary one.
  const [marked, setMarked] = useState<boolean | null>(null);
  const family = typedFamily(address);
  const primary = marked ?? !primaries.includes(family);
  const action = useAction();
  const known = ["address", "network_hid", "role", "is_primary"];
  const refused = fieldErrors(action.error, known).shown;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body = newAddress(holder, {
      address,
      network_hid: network,
      role,
      is_primary: primary,
    });
    const result = await action.run(() => api.request("post", "/api/v1/addresses", { body }));
    if (result.ok) onCreated(result.value);
  }

  return (
    <section className="panel t-panel" aria-labelledby="new-address">
      <h3 id="new-address">New address</h3>
      <form onSubmit={submit} className="stack" noValidate>
        <Problem error={action.error} shown={known} />
        <div className="fields">
          <TextField
            label="Address"
            name="address"
            value={address}
            onChange={setAddress}
            required
            maxLength={45}
            autoComplete="off"
            error={refused.address}
            hint={ADDRESS_HINT}
          />
          <SelectField
            label="Network"
            name="network_hid"
            value={network}
            onChange={setNetwork}
            error={refused.network_hid}
            hint="A VRF, a tenant, a colour. The same address under two networks is two addresses."
          >
            <option value="">No network</option>
            {networks.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Role"
            name="role"
            value={role}
            onChange={setRole}
            error={refused.role}
          >
            {ADDRESS_ROLES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
        </div>
        <CheckField
          label={`The primary ${familyLabel(family)} management address`}
          name="is_primary"
          checked={primary && mayBePrimary(role)}
          disabled={!mayBePrimary(role)}
          onChange={setMarked}
          error={refused.is_primary}
          hint={PRIMARY_HINT}
        />
        <p className="actions">
          <button
            type="submit"
            className="t-primary"
            disabled={action.busy || address.trim() === ""}
          >
            Add address
          </button>
          <button type="button" onClick={onCancel} disabled={action.busy}>
            Cancel
          </button>
          <Unsaved holds={address.trim() !== "" || network !== ""} saving={action.busy} />
        </p>
        <p className="hint">
          Make the network under <Link to="/networks">Networks</Link> first.
        </p>
      </form>
    </section>
  );
}
