import { describe, expect, it } from "vitest";
import {
  appliedLabel,
  appliedText,
  applyBegun,
  bulkIntro,
  changeText,
  countsText,
  failureText,
  firstPage,
  hasPreview,
  isOutcome,
  isPreviewing,
  isUnderWay,
  isWorking,
  type Job,
  jobAlarm,
  jobNoun,
  jobSaid,
  jobTitle,
  kindPath,
  leftOutCount,
  leftOutQuery,
  madeBy,
  notedQuery,
  outcomeCount,
  outcomeLabel,
  outcomeOptions,
  type Preview,
  type PreviewRow,
  previewedText,
  previewFailed,
  previewingText,
  previewWaiting,
  progressText,
  quarterOf,
  ROWS_PAGE,
  reasonText,
  recordPath,
  refusedAtApply,
  rejectedNext,
  rowReasons,
  rowsQuery,
  rowsShown,
  rowsToApply,
  statusLabel,
  stoppedText,
  unmatchedMore,
  unmatchedText,
  valueText,
  waitsItsTurn,
  whatEnded,
  workerNote,
} from "./preview";

function job(more: Partial<Job> = {}): Job {
  return {
    hid: "j-1",
    source: "file",
    entity: "items",
    mode: "upsert",
    status: "previewed",
    file_name: "items.csv",
    file_sha256: null,
    row_count: 9,
    rows_previewed: 9,
    ahead: 0,
    worker: "running",
    created: 2,
    updated: 3,
    unchanged: 3,
    unmatched: 0,
    unmatched_first: [],
    rejected: 1,
    rows_done: 0,
    applied: 0,
    stale: 0,
    skip_rejected: null,
    system_hid: null,
    system: null,
    complete: null,
    not_reported: 0,
    not_reported_held: null,
    not_reported_first: [],
    failure: null,
    created_at: "2026-11-13T21:31:18Z",
    applied_by: null,
    applied_by_name: null,
    created_by: "u-1",
    created_by_name: "ada",
    applied_at: null,
    ...more,
  };
}

describe("a job on its page", () => {
  it("is called a preview until it is asked to be applied, and an import from then on", () => {
    expect(jobTitle(job())).toBe("Preview of items.csv");
    expect(jobTitle(job({ status: "previewing" }))).toBe("Preview of items.csv");
    // A preview that failed in the background was never whole, so nothing was imported.
    expect(jobTitle(job({ status: "failed", rows_previewed: 0 }))).toBe("Preview of items.csv");
    for (const status of ["queued", "applying", "applied", "stopped", "failed"] as const) {
      expect(jobTitle(job({ status })), status).toBe("Import of items.csv");
    }
    expect(jobTitle(job({ file_name: null, status: "applied" }))).toBe("Import of a file");
    expect(jobTitle(job({ source: "bulk", status: "applied" }))).toBe("Bulk edit");
  });

  it("says who made it: an account by its name, one that is gone, or the command line", () => {
    expect(madeBy("u-1", "ada")).toBe("ada");
    expect(madeBy("u-1", null)).toBe("an account that is gone");
    // `hirdir admin load-examples` loads its files as no account.
    expect(madeBy(null, null)).toBe("the command line");
  });
});

function row(number: number, more: Partial<PreviewRow> = {}): PreviewRow {
  return {
    row: number,
    outcome: "update",
    key: `site2-sw-access-${number}`,
    record_hid: `i-${number}`,
    changes: [],
    reasons: [],
    notes: [],
    applied_outcome: null,
    applied_reasons: [],
    ...more,
  };
}

function rows(count: number): PreviewRow[] {
  return Array.from({ length: count }, (_, place) => row(place + 1));
}

describe("the rejected rows of a job (P-397)", () => {
  it("have each reason once, where the apply went without them for the reason they had", () => {
    const why = { field: "quantity", message: "1 or more" };
    const one = row(1, { outcome: "rejected", reasons: [why], applied_reasons: [why] });
    expect(rowReasons(one)).toEqual(["quantity: 1 or more"]);
    const more = { field: "", message: "changed since the preview: preview it again" };
    expect(rowReasons(row(1, { reasons: [why], applied_reasons: [more] }))).toEqual([
      more.message,
      "quantity: 1 or more",
    ]);
  });

  it("are to be put right, or the rest applied, where there is a rest", () => {
    const counts = { row_count: 5, unmatched: 0 };
    expect(rejectedNext({ ...counts, rejected: 1 })).toBe(
      "Correct it and preview again, or apply the rest without it.",
    );
    expect(rejectedNext({ ...counts, rejected: 2 })).toBe(
      "Correct them and preview again, or apply the rest without them.",
    );
    expect(rejectedNext({ ...counts, rejected: 5 })).toBe("Correct them and preview again.");
    expect(rejectedNext({ row_count: 3, unmatched: 2, rejected: 1 })).toBe(
      "Correct it and preview again.",
    );
  });
});

describe("outcomes", () => {
  it("are counted from the job, and all rows with no outcome", () => {
    const counted = job();
    expect(outcomeCount(counted, "")).toBe(9);
    expect(outcomeCount(counted, "create")).toBe(2);
    expect(outcomeCount(counted, "update")).toBe(3);
    expect(outcomeCount(counted, "unchanged")).toBe(3);
    expect(outcomeCount(counted, "rejected")).toBe(1);
  });

  it("are offered as a filter, each with its count", () => {
    expect(outcomeOptions(job())).toEqual([
      { value: "", label: "All rows (9)" },
      { value: "create", label: "Create (2)" },
      { value: "update", label: "Update (3)" },
      { value: "unchanged", label: "Unchanged (3)" },
      { value: "rejected", label: "Rejected (1)" },
      { value: "noted", label: "With a note" },
    ]);
  });

  it("of a bulk edit leave out what it would create, as it creates nothing (P-204, P-397)", () => {
    const bulk = job({ source: "bulk", created: 0, updated: 5 });
    expect(outcomeOptions(bulk).map((option) => option.label)).toEqual([
      "All rows (9)",
      "Update (5)",
      "Unchanged (3)",
      "Rejected (1)",
      "With a note",
    ]);
    expect(countsText(bulk)).toBe("5 to update, 3 unchanged, 1 rejected");
  });

  it("are told from anything else", () => {
    expect(isOutcome("rejected")).toBe(true);
    expect(isOutcome("deleted")).toBe(false);
    expect(outcomeLabel("unchanged")).toBe("Unchanged");
    expect(outcomeLabel("deleted")).toBe("deleted");
  });
});

describe("a file that changes only what is there (P-334)", () => {
  // Nine rows: three change their record, three find it so, two find none, one is rejected.
  const only = (more: Partial<Job> = {}) =>
    job({
      mode: "update",
      created: 0,
      unmatched: 2,
      unmatched_first: [
        { row: 4, key: "site2-sw-7", note: null },
        { row: 8, key: "", note: null },
      ],
      ...more,
    });

  it("counts the rows that found no record apart, and offers them as a filter", () => {
    expect(isOutcome("unmatched")).toBe(true);
    expect(outcomeLabel("unmatched")).toBe("Not found here");
    expect(appliedLabel("unmatched")).toBe("Not found here");
    expect(outcomeCount(only(), "unmatched")).toBe(2);
    expect(outcomeOptions(only()).map((option) => option.label)).toEqual([
      "All rows (9)",
      "Create (0)",
      "Update (3)",
      "Unchanged (3)",
      "Not found here (2)",
      "Rejected (1)",
      "With a note",
    ]);
    expect(countsText(only())).toBe(
      "0 to create, 3 to update, 3 unchanged, 2 not found here, 1 rejected",
    );
    expect(previewedText(only())).toBe(
      "Previewed: 0 to create, 3 to update, 3 unchanged, 2 not found here, 1 rejected",
    );
  });

  it("says that it found every row, in that mode alone and not of a bulk edit", () => {
    expect(countsText(only({ unmatched: 0 }))).toContain("0 not found here");
    expect(countsText(job())).not.toContain("not found here");
    // A bulk edit holds the same mode within, and has no such row.
    const bulk = only({ unmatched: 0, source: "bulk" });
    expect(previewedText(bulk)).toBe("Previewed: 3 to update, 3 unchanged, 1 rejected");
    expect(outcomeOptions(bulk).map((option) => option.value)).not.toContain("unmatched");
  });

  it("is a whole preview with them, and they are not counted as refused by the apply", () => {
    expect(hasPreview(only({ status: "failed" }))).toBe(true);
    const applied = only({
      status: "applied",
      rejected: 0,
      unchanged: 4,
      rows_done: 9,
      applied: 7,
    });
    expect(refusedAtApply(applied)).toBe(0);
    expect(leftOutCount(applied, "rejected")).toBe(0);
    expect(appliedText(applied)).toBe(
      "7 rows applied, 2 not found here, none left out as changed since the preview, none refused",
    );
    expect(statusLabel(applied)).toBe("Applied");
  });

  it("applies the rows that found their record", () => {
    expect(rowsToApply(job({ rejected: 0, created: 3 }))).toBe(9);
    expect(rowsToApply(only())).toBe(6);
    expect(rowsToApply(only({ row_count: 2, updated: 0, unchanged: 0, rejected: 0 }))).toBe(0);
  });

  it("says how many found nothing, before the apply and after it, and nothing where all did", () => {
    expect(unmatchedText(only())).toBe(
      "2 rows find no item here. They are left out, and nothing is added:",
    );
    expect(unmatchedText(only({ unmatched: 1 }))).toBe(
      "1 row finds no item here. It is left out, and nothing is added:",
    );
    expect(unmatchedText(only({ status: "applied" }))).toBe(
      "2 rows found no item here. They were left out, and nothing was added:",
    );
    // A switch may be here as an item, and be no device group: the words say which was sought.
    expect(unmatchedText(only({ entity: "device_groups" }))).toBe(
      "2 rows find no device group here. They are left out, and nothing is added:",
    );
    expect(unmatchedText(only({ entity: "contract_coverage" }))).toContain("find no record here");
    expect(unmatchedText(job())).toBe("");
    expect(unmatchedText(only({ status: "previewing", unmatched: 0 }))).toBe("");
  });
});

describe("rowsQuery", () => {
  it("asks for one page of all rows, or of one outcome", () => {
    expect(rowsQuery("", 0)).toEqual({ limit: ROWS_PAGE, offset: 0 });
    expect(rowsQuery("rejected", 200)).toEqual({ outcome: "rejected", limit: 100, offset: 200 });
  });

  it("0.9.25: asks for the rows with a note, of any outcome (P-377)", () => {
    expect(rowsQuery("noted", 100)).toEqual({ noted: true, limit: 100, offset: 100 });
    expect(rowsShown("noted")).toBe("noted");
    expect(rowsShown("unmatched")).toBe("unmatched");
    expect(rowsShown("deleted")).toBe("");
  });

  it("never asks for a place before the first row", () => {
    expect(rowsQuery("", -100).offset).toBe(0);
    expect(rowsQuery("", 150.5).offset).toBe(150);
  });
});

describe("firstPage", () => {
  const small: Preview = {
    job: job({ row_count: 9 }),
    rows: rows(9),
    not_reported_first: [],
    unmatched_first: [],
  };
  const large: Preview = {
    job: job({ row_count: 2500 }),
    rows: rows(ROWS_PAGE),
    not_reported_first: [],
    unmatched_first: [],
  };

  it("is the rows the preview's own answer holds, with the number of all rows", () => {
    expect(firstPage(small, "", 0)).toEqual({ items: small.rows, total: 9 });
    expect(firstPage(large, "", 0)?.total).toBe(2500);
    expect(firstPage(large, "", 0)?.items).toHaveLength(100);
  });

  it("is not the page of one outcome, nor any page after the first", () => {
    expect(firstPage(small, "rejected", 0)).toBeNull();
    expect(firstPage(large, "", 100)).toBeNull();
  });

  it("is asked for when the answer holds fewer rows than a page", () => {
    const short: Preview = {
      job: job({ row_count: 2500 }),
      rows: rows(50),
      not_reported_first: [],
      unmatched_first: [],
    };
    expect(firstPage(short, "", 0)).toBeNull();
    expect(firstPage(null, "", 0)).toBeNull();
    expect(firstPage(undefined, "", 0)).toBeNull();
  });
});

describe("valueText and changeText", () => {
  it("write a value as a file would, and say a blank in words", () => {
    expect(valueText(null)).toBe("(blank)");
    expect(valueText("")).toBe("(blank)");
    expect(valueText([])).toBe("(blank)");
    expect(valueText(["lab", "refresh-2030"])).toBe("lab; refresh-2030");
    expect(valueText(true)).toBe("true");
    expect(valueText(false)).toBe("false");
    expect(valueText(250)).toBe("250");
    expect(valueText("18000.00")).toBe("18000.00");
    expect(valueText({ a: 1 })).toBe('{"a":1}');
  });

  it("write what was seen of a stack's members in words (P-336)", () => {
    const seen = [
      { position: 1, serial_number: "EXN0000X001", vendor: "Cisco", pid: "SW-48", role: "master" },
      { position: 2, serial_number: "EXN0000X900", vendor: null, pid: null, role: null },
    ];
    expect(valueText(seen)).toBe("1: Cisco SW-48, EXN0000X001 (master); 2: EXN0000X900");
    expect(changeText({ field: "observed_members", old: [], new: seen.slice(1) })).toBe(
      "observed_members: (blank) → 2: EXN0000X900",
    );
    // A list of anything else that is no text is written as the file has it.
    expect(valueText([{ a: 1 }])).toBe('{"a":1}');
  });

  it("show before and after", () => {
    expect(changeText({ field: "owner", old: null, new: "Network Engineering" })).toBe(
      "owner: (blank) → Network Engineering",
    );
    expect(changeText({ field: "expected_online", old: true, new: false })).toBe(
      "expected_online: true → false",
    );
    expect(changeText({ field: "tags", old: ["lab"], new: [] })).toBe("tags: lab → (blank)");
  });

  it("say the file's value beside the one a format writes (P-322)", () => {
    const change = (as_in_file: string | null) => ({
      field: "phone",
      old: null,
      new: "+1 (555) 010-0124",
      as_in_file,
    });
    expect(changeText(change("1 555 010 0124"))).toBe(
      "phone: (blank) → +1 (555) 010-0124 (in the file: 1 555 010 0124)",
    );
    expect(changeText(change(null))).toBe("phone: (blank) → +1 (555) 010-0124");
  });

  it("say plainly that a row makes its record retired (P-311)", () => {
    expect(changeText({ field: "record_status", old: null, new: "retired" })).toBe(
      "made retired, as the file says: record_status: (blank) → retired",
    );
    expect(changeText({ field: "record_status", old: "draft", new: "active" })).toBe(
      "record_status: draft → active",
    );
  });

  it("say a registration a row makes or brings back by its status (P-248)", () => {
    expect(changeText({ field: "registration", old: "not_reported", new: "registered" })).toBe(
      "registration with the system: Not reported → Registered",
    );
    expect(changeText({ field: "registration", old: null, new: "registered" })).toBe(
      "registration with the system: not registered → Registered",
    );
  });

  it("name the field of a reason, when it has one", () => {
    expect(reasonText({ field: "owner", message: "no owner Voice" })).toBe("owner: no owner Voice");
    expect(reasonText({ field: "", message: "row 2 of the file names the same record" })).toBe(
      "row 2 of the file names the same record",
    );
    // 0.9.20: the boxes of a bulk edit are no column of a file, and the system is named.
    expect(
      reasonText({ field: "register_with", message: "Config Vault: this is a minor item" }),
    ).toBe("Config Vault: this is a minor item");
  });
});

describe("countsText and statusLabel", () => {
  it("say what the preview found each row would do, before the apply and after it", () => {
    expect(countsText(job())).toBe("2 to create, 3 to update, 3 unchanged, 1 rejected");
    expect(countsText(job({ status: "applied" }))).toBe(
      "2 to create, 3 to update, 3 unchanged, 1 rejected",
    );
  });

  it("say what became of a job", () => {
    expect(statusLabel(job())).toBe("Previewed, not applied");
    expect(statusLabel(job({ status: "queued" }))).toBe("Waiting to be applied");
    expect(statusLabel(job({ status: "applying" }))).toBe("Being applied");
    expect(statusLabel(job({ status: "stopped" }))).toBe("Stopped partway, to be resumed");
    expect(statusLabel(job({ status: "failed" }))).toBe("Failed: nothing was applied");
    expect(statusLabel(job({ status: "applied", rejected: 0, skip_rejected: false }))).toBe(
      "Applied",
    );
    expect(statusLabel(job({ status: "applied", skip_rejected: true }))).toBe(
      "Applied, without the rejected rows",
    );
    expect(statusLabel(job({ status: "applied", rejected: 0, stale: 1 }))).toBe(
      "Applied, without the rows changed since the preview",
    );
    expect(statusLabel(job({ status: "applied", skip_rejected: true, stale: 2 }))).toBe(
      "Applied, without the rejected rows and the rows changed since the preview",
    );
  });
});

describe("a preview in the background (P-325)", () => {
  // As the server answers a file of more than a hundred rows with 202: the job, being
  // previewed, none of its rows worked yet, no counts and no rows.
  const sent = (more: Partial<Job> = {}) =>
    job({
      status: "previewing",
      row_count: 10_000,
      rows_previewed: 0,
      created: 0,
      updated: 0,
      unchanged: 0,
      rejected: 0,
      ...more,
    });

  it("is under way while the job is previewing, and is read again as an apply is", () => {
    expect(isPreviewing(sent())).toBe(true);
    expect(isUnderWay(sent())).toBe(true);
    expect(isWorking(sent()), "it is no apply").toBe(false);
    for (const status of ["queued", "applying"] as const) {
      expect(isUnderWay(job({ status }))).toBe(true);
    }
    for (const status of ["previewed", "applied", "stopped", "failed"] as const) {
      expect(isPreviewing(job({ status }))).toBe(false);
      expect(isUnderWay(job({ status }))).toBe(false);
    }
  });

  it("says how far it has got, with the separator of thousands", () => {
    expect(previewingText(sent({ rows_previewed: 3200 }))).toBe("Previewing 3,200 of 10,000 rows");
    expect(previewingText(sent({ row_count: 8000 }), ["item", "items"])).toBe(
      "Previewing 0 of 8,000 items",
    );
    expect(statusLabel(sent())).toBe("Being previewed");
  });

  it("holds no counts and no rows to show until it is previewed", () => {
    expect(hasPreview(sent({ rows_previewed: 9_999 }))).toBe(false);
    // Previewed, it is a preview as one answered at once is: its counts add up to its rows.
    const done = sent({
      status: "previewed",
      rows_previewed: 10_000,
      created: 9_990,
      rejected: 10,
    });
    expect(hasPreview(done)).toBe(true);
    expect(statusLabel(done)).toBe("Previewed, not applied");
    expect(applyBegun(sent())).toBe(false);
    expect(applyBegun(done)).toBe(false);
  });

  it("failed, it was never whole, says so, and is not taken for a failed apply", () => {
    // Cut short partway, or ended by a role that was lost as it was taken up.
    for (const rows_previewed of [0, 4_000]) {
      const failed = sent({ status: "failed", rows_previewed, failure: "An error." });
      expect(previewFailed(failed)).toBe(true);
      expect(hasPreview(failed)).toBe(false);
      expect(statusLabel(failed)).toBe("Preview failed");
      expect(applyBegun(failed)).toBe(false);
    }
    // Every row worked, and the preview not stored: nothing of it is counted.
    expect(previewFailed(sent({ status: "failed", rows_previewed: 10_000 }))).toBe(true);
    // A job of a release before 0.7.0 that failed to apply was previewed whole: its
    // counts and rows are still shown, and it says nothing was applied.
    const old = job({ status: "failed" });
    expect(previewFailed(old)).toBe(false);
    expect(hasPreview(old)).toBe(true);
    expect(statusLabel(old)).toBe("Failed: nothing was applied");
  });

  it("says what it found once it has come, a bulk edit nothing to create", () => {
    const done = sent({ status: "previewed", created: 9_990, rejected: 10 });
    expect(previewedText(done)).toBe(
      "Previewed: 9,990 to create, 0 to update, 0 unchanged, 10 rejected",
    );
    expect(
      previewedText({ ...done, source: "bulk", created: 0, updated: 7_995, unchanged: 5 }),
    ).toBe("Previewed: 7,995 to update, 5 unchanged, 10 rejected");
  });

  it("is seen to end once, when the job is read previewed or failed after previewing", () => {
    expect(whatEnded(undefined, "previewing")).toBeNull();
    expect(whatEnded(undefined, "previewed"), "a job come back to ended nothing here").toBeNull();
    expect(whatEnded("previewing", "previewing")).toBeNull();
    expect(whatEnded("previewing", "previewed")).toBe("preview");
    expect(whatEnded("previewing", "failed")).toBe("preview");
    expect(whatEnded("previewed", "previewed")).toBeNull();
    expect(whatEnded("previewed", "queued"), "an apply asked for ends nothing").toBeNull();
    expect(whatEnded("queued", "applying")).toBeNull();
    expect(whatEnded("applying", "applied")).toBe("apply");
    expect(whatEnded("queued", "stopped")).toBe("apply");
    expect(whatEnded("stopped", "queued"), "a resume ends nothing").toBeNull();
  });
});

describe("the jobs ahead of a preview (0.9.24, P-366)", () => {
  const begun = (more: Partial<Job> = {}) =>
    job({
      status: "previewing",
      row_count: 120,
      rows_previewed: 0,
      ahead: 0,
      created: 0,
      updated: 0,
      unchanged: 0,
      rejected: 0,
      ...more,
    });

  it("a preview with nothing ahead of it has begun, though none of its rows is counted yet", () => {
    for (const worker of ["running", "in_process"] as const) {
      expect(previewWaiting(begun({ worker }))).toBe(false);
      expect(jobSaid(begun({ worker }))).toBe("Being previewed.");
    }
    expect(jobSaid(begun({ source: "bulk" }))).toBe("Being previewed.");
  });

  it("one with a job ahead of it, or with no background work running to take it up, waits", () => {
    expect(previewWaiting(begun({ ahead: 2 }))).toBe(true);
    expect(jobSaid(begun({ ahead: 1 }))).toBe("Waiting to be previewed, in its turn.");
    expect(previewWaiting(begun({ worker: "not_running" }))).toBe(true);
    expect(jobSaid(begun({ worker: "not_running" }))).toBe("Waiting to be previewed, in its turn.");
    // 0.9.25: the status of the past imports and of the job's facts follows the same rule
    // of the jobs ahead (P-371), and of the background work that is not running, which the
    // job says itself (P-374).
    expect(statusLabel(begun({ ahead: 1 }))).toBe("Waiting to be previewed");
    expect(statusLabel(begun({ worker: "not_running" }))).toBe("Waiting to be previewed");
    expect(statusLabel(begun())).toBe("Being previewed");
    expect(statusLabel(begun({ ahead: 0, rows_previewed: 40 }))).toBe("Being previewed");
    expect(statusLabel(begun({ rows_previewed: 40, worker: "not_running" }))).toBe(
      "Being previewed",
    );
    expect(workerNote(begun({ worker: "not_running" }))).toBe(
      "Background work not running: the preview waits until it starts.",
    );
  });

  it("a job may still wait for the background work while none of it is worked", () => {
    expect(waitsItsTurn(begun())).toBe(true);
    expect(waitsItsTurn(begun({ ahead: 3 }))).toBe(true);
    expect(waitsItsTurn(begun({ rows_previewed: 50 }))).toBe(false);
    expect(waitsItsTurn(job({ status: "queued" }))).toBe(true);
  });

  it("an apply that waits keeps its words: its status says it is not taken up yet", () => {
    expect(jobSaid(job({ status: "queued", ahead: 0 }))).toBe(
      "Waiting to be applied, in its turn.",
    );
    expect(jobSaid(job({ status: "queued", ahead: 2 }))).toBe(
      "Waiting to be applied, in its turn.",
    );
  });
});

describe("the unmatched rows with a note, further on in the file (0.9.24, P-364)", () => {
  const first = (count: number, noted: number[] = []) =>
    Array.from({ length: count }, (_, at) => ({
      row: at + 1,
      key: `sw-${at + 1}`,
      note: noted.includes(at + 1) ? "the item sw is registered with the system" : null,
    }));

  it("reads the rows with a note that follow those the job names, where it names not all", () => {
    expect(notedQuery(job({ unmatched: 5_000, unmatched_first: first(10) }))).toEqual({
      outcome: "unmatched",
      noted: true,
      offset: 0,
      limit: 10,
    });
    // Those among the first ten are listed already: the next are read after them.
    expect(notedQuery(job({ unmatched: 5_000, unmatched_first: first(10, [2, 7]) }))).toEqual({
      outcome: "unmatched",
      noted: true,
      offset: 2,
      limit: 10,
    });
  });

  it("reads nothing where the job names every unmatched row", () => {
    expect(notedQuery(job({ unmatched: 10, unmatched_first: first(10, [3]) }))).toBeNull();
    expect(notedQuery(job({ unmatched: 0 }))).toBeNull();
  });

  it("says how many rows are not listed, and how many of them have a note", () => {
    expect(unmatchedMore(12, 5_000, 0)).toBe(
      "and 4,988 more: choose Not found here under Rows to see every one",
    );
    // 0.9.25: with the choice that shows the rows with a note at once (P-377).
    expect(unmatchedMore(20, 5_000, 17)).toBe(
      "and 4,980 more, 17 of them with a note: choose Not found here under Rows to see them all, or With a note for the noted ones",
    );
    expect(unmatchedMore(11, 12, 1)).toBe(
      "and 1 more, 1 of them with a note: choose Not found here under Rows to see them all, or With a note for the noted ones",
    );
    expect(unmatchedMore(10, 10, 0)).toBe("");
  });
});

describe("the review of the preview in the background (0.9.19)", () => {
  const big = (more: Partial<Job> = {}) =>
    job({
      status: "previewing",
      row_count: 10_000,
      rows_previewed: 0,
      created: 0,
      updated: 0,
      unchanged: 0,
      rejected: 0,
      ...more,
    });

  it("R1: a preview that waits its turn says so, and how far once it moves", () => {
    expect(previewWaiting(big({ ahead: 1 }))).toBe(true);
    expect(previewWaiting(big({ ahead: 1, rows_previewed: 50 }))).toBe(false);
    expect(previewWaiting(job({ status: "queued", ahead: 1 }))).toBe(false);
    expect(jobSaid(big({ ahead: 1 }))).toBe("Waiting to be previewed, in its turn.");
    expect(jobSaid(big({ rows_previewed: 50 }))).toBe("Being previewed.");
    expect(waitsItsTurn(big())).toBe(true);
    expect(waitsItsTurn(job({ status: "queued" }))).toBe(true);
    expect(waitsItsTurn(big({ rows_previewed: 50 }))).toBe(false);
    expect(waitsItsTurn(job({ status: "applying" }))).toBe(false);
  });

  it("R1: says once that the background work is not running, of a job that waits for it", () => {
    const stopped = "not_running" as const;
    expect(workerNote(big({ worker: stopped }))).toBe(
      "Background work not running: the preview waits until it starts.",
    );
    expect(workerNote(job({ status: "queued", worker: stopped }))).toBe(
      "Background work not running: the apply waits until it starts.",
    );
    for (const worker of ["running", "in_process"] as const) {
      expect(workerNote(big({ worker }))).toBe("");
    }
    // A job under way is being worked, whatever was last read of the work.
    expect(workerNote(big({ rows_previewed: 50, worker: stopped }))).toBe("");
    expect(workerNote(job({ status: "applying", worker: stopped }))).toBe("");
  });

  it("R2: what is said aloud moves only by the quarter, however often the job is read", () => {
    expect(quarterOf(0, 10_000)).toBe(0);
    expect(quarterOf(2_499, 10_000)).toBe(0);
    expect(quarterOf(2_500, 10_000)).toBe(1);
    expect(quarterOf(9_999, 10_000)).toBe(3);
    expect(quarterOf(10_000, 10_000)).toBe(4);
    expect(quarterOf(5, 0)).toBe(0);
    // A preview of 10,000 rows read every 300 rows, and its apply: a handful of words each.
    const readings = Array.from({ length: 35 }, (_, at) => Math.min(10_000, at * 300));
    // A job is ahead of it until it moves.
    const previewing = new Set(
      readings.map((done) => jobSaid(big({ rows_previewed: done, ahead: done === 0 ? 1 : 0 }))),
    );
    expect([...previewing]).toEqual([
      "Waiting to be previewed, in its turn.",
      "Being previewed.",
      "A quarter of the 10,000 rows previewed.",
      "Half of the 10,000 rows previewed.",
      "Three quarters of the 10,000 rows previewed.",
      "All 10,000 rows previewed.",
    ]);
    const applying = new Set(
      readings.map((done) =>
        jobSaid(job({ status: "applying", row_count: 10_000, rows_done: done })),
      ),
    );
    expect(applying.size).toBe(5);
    expect(applying).toContain("All 10,000 rows worked.");
    expect(applying).toContain("Half of the 10,000 rows worked.");
    expect(jobSaid(job({ status: "queued" }))).toBe("Waiting to be applied, in its turn.");
    expect(
      jobSaid(job({ status: "applying", source: "bulk", row_count: 8_000, rows_done: 4_000 })),
    ).toBe("Half of the 8,000 items worked.");
  });

  it("R2: the end of each is said, a stop and a failure apart, at once", () => {
    expect(jobSaid(job())).toBe("Previewed: 2 to create, 3 to update, 3 unchanged, 1 rejected.");
    expect(jobSaid(job({ status: "applied", rows_done: 9, applied: 9 }))).toBe(
      "Applied: 9 rows applied, none left out as changed since the preview, none refused.",
    );
    for (const status of ["stopped", "failed"] as const) {
      expect(jobSaid(job({ status }))).toBe("");
    }
    expect(jobAlarm(job())).toBe("");
    expect(
      jobAlarm(
        job({ status: "stopped", failure: "who asked for it no longer holds the Inventory role" }),
      ),
    ).toBe("The apply stopped partway: who asked for it no longer holds the Inventory role.");
    expect(jobAlarm(big({ status: "failed", failure: "an error nobody foresaw ended it" }))).toBe(
      "The preview failed, and nothing was applied: an error nobody foresaw ended it.",
    );
    expect(jobAlarm(job({ status: "failed" }))).toBe(
      "Nothing was applied: a record changed after this preview.",
    );
  });

  it("P3: the server's reason follows a colon, ending in one full stop", () => {
    expect(
      failureText("who asked no longer holds the role; anybody may send the file again", "x"),
    ).toBe("who asked no longer holds the role; anybody may send the file again.");
    expect(failureText("it ended (request 0000).", "x")).toBe("it ended (request 0000).");
    expect(failureText("  ", "the server did not say why.")).toBe("the server did not say why.");
    expect(failureText(null, "the server did not say why.")).toBe("the server did not say why.");
  });

  it("P3: a bulk edit's preview opens with what is true of it", () => {
    const of = (more: Partial<Job>) => {
      const { before, after } = bulkIntro(job({ source: "bulk", ...more }));
      return `${before}all 160 items${after}`;
    };
    expect(of({ status: "previewed" })).toBe(
      "What the change would do to all 160 items, row by row. Nothing changed yet.",
    );
    expect(of({ status: "previewing", rows_previewed: 0, row_count: 160 })).toBe(
      "What the change would do to all 160 items, row by row, once previewed. Nothing changed yet.",
    );
    expect(
      of({
        status: "failed",
        row_count: 160,
        rows_previewed: 0,
        created: 0,
        updated: 0,
        unchanged: 0,
        rejected: 0,
      }),
    ).toBe("The change to all 160 items could not be previewed. Nothing changed.");
    expect(of({ status: "applied" })).toBe(
      "What the change would do to all 160 items, row by row.",
    );
  });

  it("P1, P2: the rows of a bulk edit are items, and every count has its thousands marked", () => {
    expect(jobNoun(job({ source: "bulk" }))).toEqual(["item", "items"]);
    expect(jobNoun(job())).toEqual(["row", "rows"]);
    expect(
      previewingText(big({ source: "bulk", row_count: 101 }), jobNoun(job({ source: "bulk" }))),
    ).toBe("Previewing 0 of 101 items");
    const many = job({ row_count: 10_000, created: 10_000, updated: 0, unchanged: 0, rejected: 0 });
    expect(countsText(many)).toBe("10,000 to create, 0 to update, 0 unchanged, 0 rejected");
    expect(outcomeOptions(many)[0]?.label).toBe("All rows (10,000)");
    expect(outcomeOptions(many)[1]?.label).toBe("Create (10,000)");
    expect(progressText(job({ row_count: 10_000, rows_done: 200 }))).toBe(
      "200 of 10,000 rows worked",
    );
    expect(appliedText(job({ rows_done: 10_000, applied: 9_000, stale: 1_000 }))).toBe(
      "9,000 rows applied, 1,000 left out as changed since the preview, none refused",
    );
    expect(stoppedText(job({ row_count: 10_000, rows_done: 1_500 }))).toBe(
      "1,500 of 10,000 rows had been worked",
    );
  });
});

describe("an apply in the background", () => {
  it("has begun once it is asked for, and not while previewed or failed", () => {
    for (const status of ["queued", "applying", "applied", "stopped"] as const) {
      expect(applyBegun(job({ status }))).toBe(true);
    }
    for (const status of ["previewing", "previewed", "failed"] as const) {
      expect(applyBegun(job({ status }))).toBe(false);
    }
  });

  it("is under way while the job is queued or applying, and not before or after", () => {
    expect(isWorking(job({ status: "queued" }))).toBe(true);
    expect(isWorking(job({ status: "applying" }))).toBe(true);
    for (const status of ["previewed", "applied", "stopped", "failed"] as const) {
      expect(isWorking(job({ status }))).toBe(false);
    }
  });

  it("says how far it has got", () => {
    expect(progressText(job({ rows_done: 4 }))).toBe("4 of 9 rows worked");
    expect(progressText(job({ row_count: 1 }), ["item", "items"])).toBe("0 of 1 item worked");
    expect(stoppedText(job({ rows_done: 4 }))).toBe("4 of 9 rows had been worked");
  });

  it("counts as refused what it worked and neither applied nor left out as stale", () => {
    expect(refusedAtApply(job({ rows_done: 9, applied: 6, stale: 2 }))).toBe(1);
    expect(refusedAtApply(job({ rows_done: 3, applied: 3, stale: 0 }))).toBe(0);
    // Never fewer than none, whatever a job of an older release says.
    expect(refusedAtApply(job({ rows_done: 0, applied: 2, stale: 0 }))).toBe(0);
  });

  it("says what it did in a sentence", () => {
    expect(appliedText(job({ rows_done: 9, applied: 6, stale: 2 }))).toBe(
      "6 rows applied, 2 left out as changed since the preview, 1 refused",
    );
    expect(appliedText(job({ rows_done: 1, applied: 1 }), ["item", "items"])).toBe(
      "1 item applied, none left out as changed since the preview, none refused",
    );
  });

  it("names what it did with a row, and nothing for a row it has not worked", () => {
    expect(appliedLabel("create")).toBe("Created");
    expect(appliedLabel("stale")).toBe("Changed since the preview");
    expect(appliedLabel("rejected")).toBe("Refused");
    expect(appliedLabel(null)).toBe("");
  });

  it("asks for the rows it left out, a page at a time, and counts them from the job", () => {
    expect(leftOutQuery("stale", 0)).toEqual({
      applied_outcome: "stale",
      limit: ROWS_PAGE,
      offset: 0,
    });
    expect(leftOutQuery("rejected", -5).offset).toBe(0);
    const done = job({ status: "applied", rows_done: 9, applied: 6, stale: 2 });
    expect(leftOutCount(done, "stale")).toBe(2);
    expect(leftOutCount(done, "rejected")).toBe(1);
  });
});

describe("recordPath", () => {
  it("is the page of the record, by HID, for the kinds that have a page", () => {
    expect(recordPath("items", "i-1")).toBe("/items/i-1");
    expect(recordPath("catalog_entries", "c-1")).toBe("/catalog/c-1");
    expect(recordPath("vendors", "v 1")).toBe("/vendors/v%201");
    expect(recordPath("owners", "o-1")).toBe("/owners/o-1");
    expect(recordPath("device_groups", "g-1")).toBe("/groups/g-1");
  });

  it("is nothing for a tag, and for a row that has no record yet", () => {
    expect(recordPath("tags", "t-1")).toBeNull();
    expect(recordPath("addresses", "a-1")).toBeNull();
    expect(recordPath("device_group_members", "m-1")).toBeNull();
    expect(recordPath("items", null)).toBeNull();
  });
});

describe("kindPath", () => {
  it("is the page of the record the audit trail names, by its kind and HID", () => {
    expect(kindPath("item", "i-1")).toBe("/items/i-1");
    expect(kindPath("catalog_entry", "c-1")).toBe("/catalog/c-1");
    expect(kindPath("circuit_group", "cg 1")).toBe("/circuit-groups/cg%201");
    expect(kindPath("purchase_request", "p-1")).toBe("/purchases/p-1");
    expect(kindPath("external_system", "x-1")).toBe("/systems/x-1");
    expect(kindPath("site", "s-1")).toBe("/geography/site/s-1");
    expect(kindPath("location", "l-1")).toBe("/geography/location/l-1");
    expect(kindPath("import_job", "j-1")).toBe("/import/j-1");
  });

  it("is nothing for a kind with no page, and for a change that names no record", () => {
    expect(kindPath("tag", "t-1")).toBeNull();
    expect(kindPath("address", "a-1")).toBeNull();
    expect(kindPath("device_group_member", "m-1")).toBeNull();
    expect(kindPath("setting", "s-1")).toBeNull();
    expect(kindPath("item", null)).toBeNull();
    expect(kindPath("item", "")).toBeNull();
  });

  it("names the page of an account or a group of accounts only for an Admin", () => {
    expect(kindPath("user", "u-1")).toBeNull();
    expect(kindPath("user_group", "g-1", false)).toBeNull();
    expect(kindPath("user", "u-1", true)).toBe("/admin/users/u-1");
    expect(kindPath("user_group", "g-1", true)).toBe("/admin/groups/g-1");
  });
});
