// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ICAL from "ical.js";
import { describe, expect, it, vi } from "vitest";
import { parseCalendarInvite } from "./calendar-invite-parser";

const fixture = (name: string) => readFileSync(join(__dirname, "__fixtures__", "calendar-invites", name), "utf8");
const own = ["owner@example.org", "Owner.Alias@example.org", "owner@outlook.example", "owner@icloud.example"];
const parse = (name: string, options = {}) => parseCalendarInvite(fixture(name), { ownAddresses: own, ...options });
const crlf = (text: string) => text.replace(/\r?\n/g, "\r\n");

describe("parseCalendarInvite", () => {
  it("reads a Google Calendar request with a Meet link and the alias attendee", () => {
    expect(parse("google-request.ics")).toEqual([{
      method: "REQUEST",
      uid: "4k2v9q0d8l7s3f1h6m5n2p8r0t@google.com",
      recurrenceId: null,
      sequence: 0,
      dtstamp: "2026-12-05T09:15:12.000Z",
      status: "CONFIRMED",
      summary: "Planning check-in",
      startsAt: "2026-12-10T15:00:00.000Z",
      endsAt: "2026-12-10T15:30:00.000Z",
      allDay: false,
      tzid: null,
      rrule: null,
      location: null,
      conferenceUrl: "https://meet.google.com/abc-defg-hij",
      organizer: { email: "dana@example.com", name: "Dana Organizer" },
      attendee: { email: "owner.alias@example.org", name: "owner.alias@example.org", partstat: "NEEDS-ACTION" },
    }]);
  });

  it("reads an Outlook request with a Windows time zone name, CRLF lines and a Teams link", () => {
    const [invite] = parseCalendarInvite(crlf(fixture("outlook-request.ics")), { ownAddresses: own });
    expect(invite).toMatchObject({
      method: "REQUEST",
      uid: "040000008200E00074C5B7101A82E00800000000A0B1C2D3E4F5DA01000000000000000010000000F1E2D3C4B5A69788A1B2C3D4E5F60718",
      summary: "定例ミーティング",
      startsAt: "2026-12-11T05:00:00.000Z",
      endsAt: "2026-12-11T06:00:00.000Z",
      tzid: "Tokyo Standard Time",
      location: "Microsoft Teams 会議",
      conferenceUrl: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0",
      organizer: { email: "kenji.sato@contoso.example", name: "Kenji Sato" },
      attendee: { email: "owner@outlook.example", name: "Owner Person", partstat: "NEEDS-ACTION" },
    });
  });

  it("reads an Apple request in British Summer Time", () => {
    const [invite] = parseCalendarInvite(crlf(fixture("apple-request.ics")), { ownAddresses: own });
    expect(invite).toMatchObject({
      uid: "6B9D2E1A-4C3F-4E5A-9B8C-7D6E5F4A3B2C",
      startsAt: "2027-07-15T11:00:00.000Z",
      endsAt: "2027-07-15T12:00:00.000Z",
      tzid: "Europe/London",
      location: "The Coffee House\n1 High Street\nLondon",
      conferenceUrl: null,
      organizer: { email: "ann@icloud.example", name: "Ann Apple" },
      attendee: { email: "owner@icloud.example", name: "Owner", partstat: "NEEDS-ACTION" },
    });
  });

  it("skips an invite with an unsupported embedded rule before converting dates", () => {
    const file = fixture("apple-request.ics")
      .replace("FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "FREQ=MONTHLY;COUNT=1");
    const utc = fixture("google-request.ics").match(/BEGIN:VEVENT[\s\S]*END:VEVENT\n/)![0];
    const offset = vi.spyOn(ICAL.Timezone.prototype, "utcOffset");
    try {
      expect(parseCalendarInvite(file.replace("END:VCALENDAR", `${utc}END:VCALENDAR`), { ownAddresses: own }))
        .toEqual(parse("google-request.ics"));
      expect(offset).not.toHaveBeenCalled();
    } finally {
      offset.mockRestore();
    }
  });

  it("rejects a supported rule shape when its coverage exceeds the conversion budget", () => {
    const file = fixture("apple-request.ics").replaceAll("20270715", "99900715");
    const offset = vi.spyOn(ICAL.Timezone.prototype, "utcOffset");
    try {
      expect(parseCalendarInvite(file)).toEqual([]);
      expect(offset).not.toHaveBeenCalled();
    } finally {
      offset.mockRestore();
    }
  });

  it("shares the expansion budget across the file and resets it for the next file", () => {
    const file = fixture("apple-request.ics").replaceAll("20270715", "24000715");
    const event = file.match(/BEGIN:VEVENT[\s\S]*END:VEVENT\n/)![0];
    const many = file.replace(event, event.repeat(40));
    const offset = vi.spyOn(ICAL.Timezone.prototype, "utcOffset").mockReturnValue(0);
    try {
      const results = parseCalendarInvite(many);
      expect(results.length).toBeGreaterThan(0);
      expect(results.length).toBeLessThan(40);
      expect(parseCalendarInvite(file)).toHaveLength(1);
    } finally {
      offset.mockRestore();
    }
  });

  it("keeps a weekly rule and reads a moved occurrence as its own record across a DST change", () => {
    const [series, moved] = parse("google-recurring.ics");
    expect(series).toMatchObject({
      recurrenceId: null, rrule: "FREQ=WEEKLY;BYDAY=TU", tzid: "America/Los_Angeles",
      startsAt: "2026-12-15T17:30:00.000Z", endsAt: "2026-12-15T18:00:00.000Z", sequence: 0,
    });
    expect(moved).toMatchObject({
      uid: series.uid, recurrenceId: "2027-07-06T16:30:00.000Z", rrule: null, sequence: 1,
      summary: "Weekly standup (moved)", startsAt: "2027-07-06T17:00:00.000Z",
    });
  });

  it("reads an all-day event as dates", () => {
    expect(parse("google-all-day.ics")[0]).toMatchObject({
      allDay: true, startsAt: "2026-12-24T00:00:00.000Z", endsAt: "2026-12-26T00:00:00.000Z", tzid: null,
      attendee: { partstat: "TENTATIVE" },
    });
  });

  it("reads a cancellation with its higher sequence", () => {
    expect(parse("google-cancel.ics")[0]).toMatchObject({
      method: "CANCEL", status: "CANCELLED", sequence: 1, dtstamp: "2026-12-06T08:00:00.000Z",
      uid: "4k2v9q0d8l7s3f1h6m5n2p8r0t@google.com",
    });
  });

  it("reads a reply without times", () => {
    expect(parse("reply-accepted.ics")[0]).toMatchObject({
      method: "REPLY", startsAt: null, endsAt: null, attendee: { email: "owner.alias@example.org", partstat: "ACCEPTED" },
    });
  });

  it("resolves an IANA zone the file does not define, a DURATION and a Zoom link in LOCATION", () => {
    expect(parse("iana-without-vtimezone.ics")[0]).toMatchObject({
      tzid: "Asia/Tokyo", startsAt: "2026-12-12T01:00:00.000Z", endsAt: "2026-12-12T01:45:00.000Z",
      conferenceUrl: "https://us02web.zoom.us/j/81234567890?pwd=abc", attendee: { partstat: "NEEDS-ACTION" },
    });
  });

  it("ignores files that are not invites and malformed or oversized input", () => {
    expect(parse("publish.ics")).toEqual([]);
    expect(parse("malformed.ics")).toEqual([]);
    expect(parseCalendarInvite("not a calendar")).toEqual([]);
    expect(parseCalendarInvite("")).toEqual([]);
    expect(parseCalendarInvite(fixture("google-request.ics").replace("UID:", "X-UID:"))).toEqual([]);
    expect(parseCalendarInvite(fixture("google-request.ics").replace("END:VCALENDAR", `X-PAD:${"a".repeat(600_000)}\nEND:VCALENDAR`))).toEqual([]);
  });

  it("uses the MIME method only when the file has none", () => {
    const withoutMethod = fixture("google-request.ics").replace("METHOD:REQUEST\n", "");
    expect(parseCalendarInvite(withoutMethod)).toEqual([]);
    expect(parseCalendarInvite(withoutMethod, { mimeMethod: "request" })[0]?.method).toBe("REQUEST");
    expect(parseCalendarInvite(fixture("google-cancel.ics"), { mimeMethod: "REQUEST" })[0]?.method).toBe("CANCEL");
  });

  it("leaves the attendee empty when no address belongs to the mailbox", () => {
    expect(parseCalendarInvite(fixture("google-request.ics"), { ownAddresses: ["someone@else.example"] })[0]?.attendee).toBeNull();
    expect(parseCalendarInvite(fixture("google-request.ics"))[0]?.attendee).toBeNull();
  });

  it("accepts bytes and treats floating times as UTC regardless of the server zone", () => {
    const floating = fixture("google-request.ics").replace("DTSTART:20261210T150000Z", "DTSTART:20261210T150000");
    expect(parseCalendarInvite(Buffer.from(floating))[0]?.startsAt).toBe("2026-12-10T15:00:00.000Z");
  });

  it("never lets one file's time zone definition change how another file is read", () => {
    const hostile = fixture("google-recurring.ics")
      .replace(/TZID:America\/Los_Angeles/g, "TZID:Asia/Tokyo")
      .replace(/TZID=America\/Los_Angeles/g, "TZID=Asia/Tokyo")
      .replace(/TZOFFSET(FROM|TO):-0[78]00/g, "TZOFFSET$1:+0500");
    expect(parseCalendarInvite(hostile)[0]?.startsAt).toBe("2026-12-15T04:30:00.000Z");
    expect(parse("iana-without-vtimezone.ics")[0]?.startsAt).toBe("2026-12-12T01:00:00.000Z");
  });

  it("clips long text and caps the number of events per file", () => {
    const long = fixture("google-request.ics").replace("SUMMARY:Planning check-in", `SUMMARY:${"x".repeat(5000)}`);
    expect(parseCalendarInvite(long)[0]?.summary).toHaveLength(1000);
    const event = fixture("google-request.ics").match(/BEGIN:VEVENT[\s\S]*END:VEVENT\n/)![0];
    const many = fixture("google-request.ics").replace(event, Array.from({ length: 60 }, (_, i) => event.replace(/UID:\S+/, `UID:e${i}@example.com`)).join(""));
    expect(parseCalendarInvite(many)).toHaveLength(50);
  });
});
