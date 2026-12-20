import { describe, expect, it } from "vitest";
import {
  completeHint,
  fewNames,
  handedOverText,
  handOverLabel,
  hostsNothingHint,
  notReportedList,
  notReportedText,
  registrationStatusText,
  reviewReasonParts,
  TO_REVIEW,
  toReviewPath,
  toReviewText,
} from "./hostFollows";
import { notReportedPath } from "./systems";

describe("the box of Replace for what runs on the item that leaves (P-247)", () => {
  it("says how many go to the new one", () => {
    expect(handOverLabel(3)).toBe("The 3 things that run on it go to the new one");
    expect(handOverLabel(1)).toBe("The 1 thing that runs on it goes to the new one");
  });

  it("is ticked for an item that may host, and unticked for one of a kind that hosts nothing", () => {
    expect(hostsNothingHint("site2-lic-01", "software")).toBe(
      "Not selected: site2-lic-01 is of the kind software, which hosts nothing. Select it to hand them over anyway. The server says if it may.",
    );
  });

  it("names them beneath where they are few, and none where there are more", () => {
    const ten = Array.from({ length: 10 }, (_, n) => `site2-vm-${n}`);
    expect(fewNames(ten)).toHaveLength(10);
    expect(fewNames([...ten, "site2-vm-10"])).toEqual([]);
  });

  it("says afterwards where they went, or that they stayed", () => {
    expect(handedOverText(3, true, "site2-esx-02")).toBe(
      " The 3 things that ran on it run on site2-esx-02 now.",
    );
    expect(handedOverText(1, false, "site2-esx-02")).toBe(
      " The 1 thing that runs on it stays on it.",
    );
    expect(handedOverText(0, true, "site2-esx-02")).toBe("");
  });
});

describe("what a tool's report marks as not reported (P-248)", () => {
  const job = {
    entity: "items",
    complete: true,
    status: "previewed",
    not_reported: 1,
    rejected: 0,
    system: { name: "Example vCenter" },
  };

  it("says how many the preview would mark, ending in a colon only where names follow", () => {
    expect(notReportedText(job, true)).toBe(
      "1 item registered with Example vCenter is not named by the file, and will be marked as not reported once it is applied whole:",
    );
    expect(notReportedText(job)).toBe(
      "1 item registered with Example vCenter is not named by the file, and will be marked as not reported once it is applied whole.",
    );
    expect(notReportedText({ ...job, not_reported: 0 })).toBe(
      "Every item registered with Example vCenter is named by the file: none will be marked as not reported.",
    );
  });

  it("says a file with a row rejected marks nothing", () => {
    expect(notReportedText({ ...job, rejected: 2, not_reported: 0 })).toMatch(
      /^Nothing will be marked as not reported: a row is rejected/,
    );
  });

  it("says why an applied file marked nothing, as the job holds it", () => {
    const applied = { ...job, status: "applied", not_reported: 0 };
    expect(notReportedText({ ...applied, not_reported_held: "stale" })).toBe(
      "Nothing was marked as not reported: a row was left out, as its record changed since the preview, and only a file applied whole is everything Example vCenter reports.",
    );
    expect(notReportedText({ ...applied, not_reported_held: "skipped" })).toMatch(
      /^Nothing was marked as not reported: the rows that were rejected were left out,/,
    );
    expect(notReportedText({ ...job, not_reported_held: "rejected", not_reported: 0 })).toMatch(
      /^Nothing will be marked as not reported: a row is rejected/,
    );
  });

  it("says how many were marked once applied", () => {
    expect(notReportedText({ ...job, status: "applied", not_reported: 4 })).toBe(
      "4 items were marked as not reported by Example vCenter, each to be looked at.",
    );
  });

  it("says that no row found a record, and asks after the system, where that holds it (P-350)", () => {
    const none = { ...job, not_reported: 0, not_reported_held: "none_found" as const };
    expect(notReportedText(none)).toBe(
      "Nothing will be marked as not reported: no row finds an item that is here. Check that the file is from Example vCenter.",
    );
    expect(notReportedText({ ...none, status: "applied" })).toBe(
      "Nothing was marked as not reported: no row found an item that was here. Check that the file is from Example vCenter.",
    );
  });

  it("says it of device groups, where the file is of them (P-333)", () => {
    const groups = { ...job, entity: "device_groups" };
    expect(notReportedText(groups, true)).toBe(
      "1 device group registered with Example vCenter is not named by the file, and will be marked as not reported once it is applied whole:",
    );
    expect(notReportedText({ ...groups, not_reported: 0 })).toBe(
      "Every device group registered with Example vCenter is named by the file: none will be marked as not reported.",
    );
    expect(notReportedText({ ...groups, status: "applied", not_reported: 2 })).toBe(
      "2 device groups were marked as not reported by Example vCenter, each to be looked at.",
    );
    expect(notReportedText({ ...groups, status: "applied", not_reported: 0 })).toBe(
      "No device group was marked as not reported by Example vCenter.",
    );
    expect(
      notReportedText({ ...groups, not_reported: 0, not_reported_held: "none_found" }),
    ).toContain("no row finds a device group that is here");
  });

  it("says beneath the box which records it marks, by what the file holds (P-333)", () => {
    expect(completeHint("items")).toMatch(/^Each item registered with the system/);
    expect(completeHint("device_groups")).toMatch(/^Each device group registered with the system/);
    expect(completeHint("")).toMatch(/^Each item, or device group, registered with the system/);
  });

  it("says nothing of a file that is not everything a system reports", () => {
    expect(notReportedText({ ...job, complete: false })).toBe("");
    expect(notReportedText({ ...job, complete: null, system: null })).toBe("");
  });
});

describe("the list of what a system does not report now, after an import (P-359)", () => {
  const job = {
    entity: "items",
    status: "applied",
    not_reported: 2,
    system: { name: "Example NMS" },
  };

  it("is linked once the import is applied and marked any, of the items or of the groups", () => {
    expect(notReportedList(job)).toEqual({
      path: notReportedPath("items", "Example NMS"),
      link: "Every item Example NMS does not report now",
      after: ", or whose stack or cluster it does not report, from earlier imports too.",
    });
    expect(notReportedList({ ...job, entity: "device_groups" })).toEqual({
      path: notReportedPath("groups", "Example NMS"),
      link: "Everything Example NMS does not report now",
      after: ", from earlier imports too.",
    });
  });

  it("is not linked before the apply, where none was marked, and where the system is gone", () => {
    for (const status of ["previewed", "applying", "stopped", "failed"]) {
      expect(notReportedList({ ...job, status })).toBeNull();
    }
    expect(notReportedList({ ...job, not_reported: 0 })).toBeNull();
    expect(notReportedList({ ...job, system: null })).toBeNull();
  });
});

describe("the first page's count of what is to be looked at (P-249)", () => {
  it("is a link to the item list with that filter", () => {
    const path = new URL(toReviewPath(), "http://localhost");
    expect(path.pathname).toBe("/items");
    expect(path.searchParams.get("filter")).toBe(TO_REVIEW);
    expect(TO_REVIEW).toBe("review:empty:false");
  });

  it("says why, a link for each reason to the list filtered by it, and none for a reason with none", () => {
    const parts = reviewReasonParts({ no_host: 2, host_gone: 0, not_reported: 1 });
    expect(parts.map((part) => part.text)).toEqual([
      "2 name no host",
      "1 is reported no more by a tool",
    ]);
    const path = new URL(parts[1]?.path ?? "", "http://localhost");
    expect(path.searchParams.get("filter")).toBe("review:eq:not_reported");
    expect(reviewReasonParts({})).toEqual([]);
  });

  it("says which are not the hardware on record (P-336)", () => {
    expect(reviewReasonParts({ hardware_differs: 1 })[0]?.text).toBe(
      "1 is not the hardware on record",
    );
    expect(reviewReasonParts({ hardware_differs: 3 })[0]?.text).toBe(
      "3 are not the hardware on record",
    );
  });

  it("says how many", () => {
    expect(toReviewText(1).link).toBe("1 item is");
    expect(toReviewText(1200).link).toBe("1,200 items are");
  });

  it("says the groups on a line of their own, each link to the list of groups (P-350)", () => {
    expect(toReviewText(2, "groups").link).toBe("2 groups are");
    const all = new URL(toReviewPath("groups"), "http://localhost");
    expect(all.pathname).toBe("/groups");
    expect(all.searchParams.get("filter")).toBe(TO_REVIEW);
    const parts = reviewReasonParts({ not_reported: 2, members_differ: 1 }, "groups");
    expect(parts.map((part) => part.text)).toEqual([
      "2 are reported no more by a tool",
      "1 has other members than on record",
    ]);
    const one = new URL(parts[0]?.path ?? "", "http://localhost");
    expect(one.pathname).toBe("/groups");
    expect(one.searchParams.get("filter")).toBe("review:eq:not_reported");
  });
});

describe("the status of a registration in a grid (P-341, P-350)", () => {
  const one = (name: string, status: "registered" | "pending" | "removed" | "not_reported") => ({
    status,
    system: { name },
  });

  it("names each status once with its systems, by the alphabet as the list sorts them", () => {
    const rows = [one("Example vCenter", "registered"), one("Example NMS", "pending")];
    expect(registrationStatusText(rows)).toBe("Pending: Example NMS; Registered: Example vCenter");
    expect(registrationStatusText([...rows, one("Example CMDB", "not_reported")])).toBe(
      "Not reported: Example CMDB; Pending: Example NMS; Registered: Example vCenter",
    );
    expect(registrationStatusText([...rows, one("Example CMDB", "pending")])).toBe(
      "Pending: Example NMS, Example CMDB; Registered: Example vCenter",
    );
  });

  it("says a removed one too, since the filter finds it, and nothing of a record with none", () => {
    expect(registrationStatusText([one("Example NMS", "removed")])).toBe("Removed: Example NMS");
    expect(registrationStatusText([])).toBe("");
  });
});
