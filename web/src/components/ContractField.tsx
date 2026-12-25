import { useRef } from "react";
import { api } from "../api";
import { type Contract, contractLabel } from "../lib/contracts";
import { any } from "../lib/filter";
import { queryParams } from "../lib/gridQuery";
import { PICK_LIMIT } from "../lib/pick";
import { type Found, PickField, type PickFieldProps } from "./PickField";

/** The first few contracts that match what was typed, by number, vendor or agreement. */
async function findContracts(
  typed: string,
  signal: AbortSignal,
  read: Map<string, Contract>,
): Promise<Found | null> {
  const value = typed.trim().slice(0, 200);
  if (value === "") return null;
  const page = await api.request("get", "/api/v1/contracts", {
    query: queryParams({
      filter: any(
        { field: "number", op: "contains", value },
        { field: "vendor", op: "contains", value },
        { field: "agreement.name", op: "contains", value },
      ),
      sort: ["number"],
      limit: PICK_LIMIT,
      offset: 0,
      // A retired contract is given no further coverage, so it is not offered.
      include_archived: false,
      include_drafts: true,
    }),
    signal,
  });
  for (const contract of page.items) read.set(contract.hid, contract);
  return {
    options: page.items.map((contract) => ({
      value: contract.hid,
      label: contract.agreement
        ? `${contractLabel(contract)} · ${contract.agreement.name}`
        : contractLabel(contract),
      draft: contract.record_status === "draft",
    })),
    total: page.total,
  };
}

interface ContractFieldProps extends Omit<PickFieldProps, "onChange"> {
  /** The contract chosen, as the search read it, or null where it is cleared. */
  onChange: (contract: Contract | null) => void;
}

/**
 * A field that holds a contract, chosen by searching for it by its number, its vendor or
 * the agreement it is in. Retired contracts are not offered.
 */
export function ContractField({ onChange, ...props }: ContractFieldProps) {
  const read = useRef(new Map<string, Contract>());
  return (
    <PickField
      {...props}
      noun={["contract", "contracts"]}
      how="Type part of its number, vendor or agreement."
      find={(typed, signal) => findContracts(typed, signal, read.current)}
      onChange={(hid) => onChange(read.current.get(hid) ?? null)}
    />
  );
}
