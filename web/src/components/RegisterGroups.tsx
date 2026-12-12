// 0.9.20: for the device groups ticked in their list, the systems to register them with
// and the systems to take them from (P-349). Lane W1 builds it: this holds its place, so
// that the list of device groups compiles with it.

import type { DeviceGroup } from "../lib/groups";

interface RegisterGroupsProps {
  /** The groups ticked, with what the list read of each. */
  rows: readonly DeviceGroup[];
  /** The person is done with it, whatever was changed: the list is read again. */
  onDone: () => void;
}

export function RegisterGroups(_props: RegisterGroupsProps) {
  return null;
}
