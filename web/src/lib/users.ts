// 0.9.33: the accounts that a page of Admin offers whole (P-397).

import { api, type Schemas } from "../api";
import { EVERY, whole } from "./whole";

/** Every account by its username, read to its end (P-200); with `retired`, the retired too. */
export function everyUser(signal: AbortSignal, retired = false): Promise<Schemas["UserOut"][]> {
  return whole((offset) =>
    api.request("get", "/api/v1/users", {
      query: { ...(retired ? { retired: "yes" as const } : {}), limit: EVERY, offset },
      signal,
    }),
  );
}
