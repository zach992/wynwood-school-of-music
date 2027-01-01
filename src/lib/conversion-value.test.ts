import test, { afterEach, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { getConversionValue } from "./conversion-value.ts";

process.env.NEXT_PUBLIC_ENABLE_GOOGLE_ADS = "true";
const { reportConversion } = await import("./google-ads.ts");
const { syncOfflineConversions } = await import("@/lib/google-offline-conversions");
import type { AirtableRecord } from "@/lib/airtable";

const NOON = new Date("2026-12-27T17:00:00Z");
const invalidDobs = [undefined, null, "", "not-a-date", "2010-02-31", "2030-01-01", "+061028-05-01", 2010];

test("17 is a kid and 18 is an adult on the birthday", () => {
  assert.deepEqual(getConversionValue("lead", { dob: "2009-01-10" }, NOON), { value: 100, currency: "USD" });
  assert.deepEqual(getConversionValue("lead", { dob: "2008-12-28" }, NOON), { value: 100, currency: "USD" });
  assert.deepEqual(getConversionValue("lead", { dob: "2008-12-27" }, NOON), { value: 25, currency: "USD" });
  assert.deepEqual(getConversionValue("enrolled", { dob: "2008-12-28" }, NOON), { value: 1200, currency: "USD" });
  assert.deepEqual(getConversionValue("enrolled", { dob: "2008-12-27" }, NOON), { value: 700, currency: "USD" });
});

test("the 18th birthday starts at midnight in Miami in winter and summer", () => {
  const cases = [
    { dob: "2009-01-01", before: "2027-01-01T04:59:59Z", midnight: "2027-01-01T05:00:00Z" },
    { dob: "2008-07-01", before: "2026-07-01T03:59:59Z", midnight: "2026-07-01T04:00:00Z" },
  ];
  for (const c of cases) {
    assert.equal(getConversionValue("lead", { dob: c.dob }, new Date(c.before))?.value, 100);
    assert.equal(getConversionValue("lead", { dob: c.dob }, new Date(c.midnight))?.value, 25);
    assert.equal(getConversionValue("enrolled", { dob: c.dob }, new Date(c.before))?.value, 1200);
    assert.equal(getConversionValue("enrolled", { dob: c.dob }, new Date(c.midnight))?.value, 700);
  }
});

test("a usable date of birth takes precedence over who the lessons are for", () => {
  assert.equal(getConversionValue("lead", { dob: "2016-01-01", lessonFor: "me" }, NOON)?.value, 100);
  assert.equal(getConversionValue("lead", { dob: "1990-01-01", lessonFor: "child" }, NOON)?.value, 25);
  // Historical under-6 records count as kids.
  assert.equal(getConversionValue("lead", { dob: "2022-01-01" }, NOON)?.value, 100);
  assert.equal(getConversionValue("enrolled", { dob: "2022-01-01" }, NOON)?.value, 1200);
});

test("unusable dates of birth fall back to lessonFor or no value", () => {
  for (const dob of invalidDobs) {
    assert.deepEqual(getConversionValue("lead", { dob, lessonFor: "me" }, NOON), { value: 25, currency: "USD" });
    assert.deepEqual(getConversionValue("lead", { dob, lessonFor: "child" }, NOON), { value: 100, currency: "USD" });
    assert.equal(getConversionValue("lead", { dob }, NOON), undefined);
    assert.equal(getConversionValue("enrolled", { dob }, NOON), undefined);
  }
  assert.equal(getConversionValue("enrolled", { dob: "2016-01-01" }, new Date("invalid")), undefined);
});

const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const originalFetch = globalThis.fetch;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const env = { ...process.env };

type Ingest = {
  destinations: { productDestinationId: string }[];
  validateOnly: boolean;
  events: Record<string, unknown>[];
};
let records: AirtableRecord[];
let ingested: Ingest[];
let airtableRequests: URL[];
let updates: unknown[];

function lead(id: string, fields: Record<string, unknown> = {}): AirtableRecord {
  return {
    id: "rec-" + id,
    createdTime: "2026-12-27T17:00:00Z",
    fields: {
      "Lead ID": id,
      "Final Outcome": "Enrolled",
      "Parent Email": "parent@example.com",
      "Student DOB": "2009-01-01",
      "Submitted": "2026-12-31T23:00:00Z",
      "Finalized At": "2026-12-31T23:30:00Z",
      ...fields,
    },
  };
}

beforeEach(() => {
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({
    type: "service_account",
    project_id: "test-project",
    client_email: "test@example.com",
    private_key: privateKey,
  });
  delete process.env.GOOGLE_DATA_MANAGER_PROJECT_ID;
  delete process.env.AIRTABLE_LEADS_TABLE;
  delete process.env.GOOGLE_ADS_QUALIFIED_LEAD_ACTION_ID;
  process.env.GOOGLE_ADS_CUSTOMER_ID = "2525579805";
  process.env.GOOGLE_ADS_ENROLLED_STUDENT_ACTION_ID = "7768102457";
  process.env.AIRTABLE_TOKEN = "test-token";
  process.env.AIRTABLE_BASE_ID = "appTest";
  records = [];
  ingested = [];
  airtableRequests = [];
  updates = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.href === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "test-token", expires_in: 3600 });
    }
    if (url.href === "https://datamanager.googleapis.com/v1/events:ingest") {
      ingested.push(JSON.parse(String(init.body)));
      return Response.json({ requestId: "test-request" });
    }
    if (url.hostname === "api.airtable.com") {
      if (init.method === "PATCH") {
        updates.push(JSON.parse(String(init.body)));
        return Response.json({ id: "rec", fields: {} });
      }
      airtableRequests.push(url);
      return Response.json({ records });
    }
    throw new Error("Unexpected request: " + url.href);
  };
});

afterEach(() => {
  mock.restoreAll();
  globalThis.fetch = originalFetch;
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
  for (const key of Object.keys(process.env)) {
    if (!(key in env)) delete process.env[key];
  }
  Object.assign(process.env, env);
});

function captureBrowser() {
  const events: unknown[][] = [];
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: { gtag: (...args: unknown[]) => events.push(args) },
  });
  return events;
}

test("browser sends only the value, currency, and lead ID for both forms", () => {
  const events = captureBrowser();
  const kid = getConversionValue("lead", { dob: "2016-01-01", lessonFor: "child" }, NOON)!;
  const adult = getConversionValue("lead", { dob: "1990-01-01", lessonFor: "me" }, NOON)!;
  reportConversion("free-trial", { ...kid, transactionId: "lead-kid" });
  reportConversion("contact", { ...adult, transactionId: "lead-adult" });
  assert.deepEqual(events, [
    ["event", "conversion", {
      send_to: "AW-700940936/pWs0COa-ufIcEIiFns4C",
      value: 100,
      currency: "USD",
      transaction_id: "lead-kid",
    }],
    ["event", "conversion", {
      send_to: "AW-700940936/temPCOm-ufIcEIiFns4C",
      value: 25,
      currency: "USD",
      transaction_id: "lead-adult",
    }],
  ]);
});

test("browser omits transaction_id when there is no lead ID", () => {
  const events = captureBrowser();
  for (const transactionId of [undefined, null, "", 123]) {
    reportConversion("contact", { value: 25, currency: "USD", transactionId });
  }
  assert.equal(events.length, 4);
  for (const event of events) {
    assert.deepEqual(event[2], {
      send_to: "AW-700940936/temPCOm-ufIcEIiFns4C",
      value: 25,
      currency: "USD",
    });
  }
});

test("offline sync uploads only enrolled students with the submission-date value", async () => {
  records = [
    // Still 17 on the evening before the birthday in Miami.
    lead("kid", { "Submitted": "2027-01-01T03:00:00Z", "Finalized At": "2027-01-01T04:00:00Z" }),
    lead("adult", { "Student DOB": "2009-01-01", "Submitted": "2027-01-01T05:00:00Z" }),
    lead("qualified", { "Final Outcome": "Qualified – Not Enrolled" }),
    lead("unqualified", { "Final Outcome": "Unqualified" }),
    lead("blank", { "Final Outcome": "" }),
    lead("uploaded", { "Google Enrolled Student Uploaded At": "2026-12-31T23:45:00Z" }),
  ];
  const summary = await syncOfflineConversions({ validateOnly: true });
  assert.equal(summary.failed, 0);
  assert.equal(summary.validated, 2);
  assert.equal(updates.length, 0);

  const request = airtableRequests[0];
  assert.equal(
    request.searchParams.get("filterByFormula"),
    "AND(NOT({Lead ID}=BLANK()),{Final Outcome}='Enrolled',{Google Enrolled Student Uploaded At}=BLANK())"
  );
  const fields = request.searchParams.getAll("fields[]");
  assert.ok(fields.includes("Student DOB"));
  assert.ok(!fields.some((field) => /qualified/i.test(field)));

  assert.deepEqual(ingested.map((body) => ({
    action: body.destinations[0].productDestinationId,
    validateOnly: body.validateOnly,
    transactionId: body.events[0].transactionId,
    conversionValue: body.events[0].conversionValue,
    currency: body.events[0].currency,
  })).sort((a, b) => String(b.transactionId).localeCompare(String(a.transactionId))), [
    { action: "7768102457", validateOnly: true, transactionId: "kid:enrolled", conversionValue: 1200, currency: "USD" },
    { action: "7768102457", validateOnly: true, transactionId: "adult:enrolled", conversionValue: 700, currency: "USD" },
  ]);
  for (const body of ingested) {
    const keys = Object.keys(body.events[0]);
    for (const key of ["dob", "age", "lessonFor", "customVariables", "custom_variables"]) {
      assert.ok(!keys.includes(key));
    }
  }
});

test("offline enrollment omits value when date of birth or submission date is unusable", async () => {
  records = [
    ...invalidDobs.map((dob, i) => lead("bad-" + i, {
      "Student DOB": dob,
      "Student Age": 8,
      "Lesson For": "My child",
    })),
    lead("no-submitted", { "Submitted": undefined, "Student DOB": "2016-01-01" }),
    lead("bad-submitted", { "Submitted": "invalid", "Student DOB": "2016-01-01" }),
  ];
  const summary = await syncOfflineConversions({ validateOnly: true });
  assert.equal(summary.failed, 0);
  assert.equal(ingested.length, records.length);
  for (const body of ingested) {
    assert.equal(Object.hasOwn(body.events[0], "conversionValue"), false);
    assert.equal(Object.hasOwn(body.events[0], "currency"), false);
  }
});

test("enrollment timestamp uses Finalized At and falls back to Submitted", async () => {
  records = [
    lead("finalized"),
    lead("submitted", { "Finalized At": undefined, "Qualified At": "2026-12-31T23:15:00Z" }),
  ];
  await syncOfflineConversions();
  const byId = Object.fromEntries(ingested.map((body) => [body.events[0].transactionId, body.events[0].eventTimestamp]));
  assert.equal(byId["finalized:enrolled"], "2026-12-31T23:30:00.000Z");
  assert.equal(byId["submitted:enrolled"], "2026-12-31T23:00:00.000Z");
  assert.equal(updates.length, 2);
  for (const update of updates) {
    const fields = (update as { fields: Record<string, unknown> }).fields;
    assert.equal(typeof fields["Google Enrolled Student Uploaded At"], "string");
    assert.equal(Object.hasOwn(fields, "Google Qualified Lead Uploaded At"), false);
  }
});
