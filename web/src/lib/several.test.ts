import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { missedText, nothingYet, sendEach } from "./several";

const refusal = (status: number, title = "Refused") => new ApiError({ status, title });
const STALE = refusal(409, "Stale version");
const three = [{ hid: "1" }, { hid: "2" }, { hid: "3" }];
const nameOf = (hid: string) => `sw${hid}`;

describe("one change sent to each of several records (P-397)", () => {
  it("goes on past one that is gone or changed, and names it", async () => {
    const each = nothingYet<string>();
    const sent: string[] = [];
    await sendEach(three, each, async ({ hid }) => {
      sent.push(hid);
      if (hid === "1") throw refusal(404, "Not found");
      if (hid === "2") throw STALE;
      return `done ${hid}`;
    });
    expect(sent).toEqual(["1", "2", "3"]);
    expect([...each.answers]).toEqual([["3", "done 3"]]);
    expect(missedText(each, nameOf)).toBe(
      "Not saved: someone else removed sw1. Not saved: someone else changed sw2 first.",
    );
    // What was to be removed and is gone is as it was asked to be.
    expect(missedText(each, nameOf, true)).toMatch(/^Already removed: sw1\. /);
    expect(missedText(nothingYet(), nameOf)).toBe("");
  });

  it("stops at any other refusal, and does not send again what was done or missed", async () => {
    const each = nothingYet<string>();
    const sent: string[] = [];
    let down = true;
    const send = async ({ hid }: { hid: string }) => {
      sent.push(hid);
      if (hid === "0") throw refusal(404, "Not found");
      if (hid === "2" && down) throw refusal(503, "Busy");
      return hid;
    };
    const four = [{ hid: "0" }, ...three];
    await expect(sendEach(four, each, send)).rejects.toMatchObject({ status: 503 });
    expect(sent).toEqual(["0", "1", "2"]);
    down = false;
    await sendEach(four, each, send);
    expect(sent).toEqual(["0", "1", "2", "2", "3"]);
    expect([...each.answers.keys()]).toEqual(["1", "2", "3"]);
    expect([...each.missed.keys()]).toEqual(["0"]);
  });

  it("sends again, with what was answered, where something else is asked now", async () => {
    const each = nothingYet<{ day: string; version: number }>();
    const versions: number[] = [];
    const end = (day: string) =>
      sendEach(
        three.slice(0, 1),
        each,
        async (_record, was) => {
          versions.push(was?.version ?? 1);
          return { day, version: (was?.version ?? 1) + 1 };
        },
        (was) => was.day !== day,
      );
    await end("2026-12-31");
    await end("2026-12-31");
    await end("2027-01-31");
    expect(versions).toEqual([1, 2]);
    expect(each.answers.get("1")).toEqual({ day: "2027-01-31", version: 3 });
  });

  it("does not call a save of the person's own, whose answer was lost, someone else's", async () => {
    const each = nothingYet<string>();
    const lost = async () => {
      throw refusal(0, "Could not be reached");
    };
    await expect(sendEach(three, each, lost)).rejects.toMatchObject({ status: 0 });
    await sendEach(three, each, async ({ hid }) => {
      if (hid === "1") throw STALE;
      return hid;
    });
    expect(missedText(each, nameOf)).toBe(
      "Not saved: your last save of sw1 got no answer but may be stored.",
    );
  });
});
