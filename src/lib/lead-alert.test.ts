import test from "node:test";
import assert from "node:assert/strict";
import {
  buildLeadAlertMessage,
  formatLeadPhone,
  LEAD_ALERT_MAX_CHARS,
  LEAD_ALERT_SPEED_LINE,
  readLeadAlertConfig,
  sendLeadAlert,
  type LeadAlertLead,
} from "./lead-alert.ts";

const NOW = new Date("2026-12-29T17:00:00Z");

const child: LeadAlertLead = {
  lessonFor: "child",
  studentFirstName: "Inaaya",
  studentLastName: "Garg",
  studentFullName: "Inaaya Garg",
  parentFirstName: "Neha",
  parentLastName: "Saraiya",
  parentFullName: "Neha Saraiya",
  dob: "2020-06-15",
  studentAge: 6,
  subjects: ["Keyboard"],
  parentPhone: "3473481121",
  parentEmail: "neha22sa@gmail.com",
};

const adult: LeadAlertLead = {
  ...child,
  lessonFor: "me",
  studentFirstName: "Jordan",
  studentLastName: "Lee",
  studentFullName: "Jordan Lee",
  parentFirstName: "Jordan",
  parentLastName: "Lee",
  parentFullName: "Jordan Lee",
  dob: "1994-03-02",
  studentAge: 32,
  parentPhone: "(305) 555-0142",
  parentEmail: "jordan@example.com",
};

test("speed-to-lead line is the exact approved sentence", () => {
  assert.equal(
    LEAD_ALERT_SPEED_LINE,
    "Call within 5 min: leads called in 5 min are 100x more likely to be reached."
  );
});

test("child lead message names the parent and the student", () => {
  assert.equal(
    buildLeadAlertMessage(child, NOW),
    "New WSM lead: Neha Saraiya for Inaaya Garg, age 6, Keyboard. Call (347) 348-1121\n\n" +
      LEAD_ALERT_SPEED_LINE
  );
});

test("adult Me lead uses only the person's own name", () => {
  const msg = buildLeadAlertMessage(adult, NOW);
  assert.equal(
    msg,
    "New WSM lead: Jordan Lee, age 32, Keyboard. Call (305) 555-0142\n\n" +
      LEAD_ALERT_SPEED_LINE
  );
  assert.ok(!msg.includes(" for "));
});

test("multiple instruments are comma-joined", () => {
  const msg = buildLeadAlertMessage({ ...child, subjects: ["Keyboard", "Voice", "Drums"] }, NOW);
  assert.ok(msg.startsWith("New WSM lead: Neha Saraiya for Inaaya Garg, age 6, Keyboard, Voice, Drums. Call (347) 348-1121"));
  assert.ok(msg.endsWith("\n\n" + LEAD_ALERT_SPEED_LINE));
});

test("age comes from the date of birth", () => {
  const msg = buildLeadAlertMessage({ ...child, dob: "2016-12-30", studentAge: null }, NOW);
  assert.ok(msg.includes(", age 9, "), msg);
});

test("long instrument lists stay within the length limit and keep the speed line", () => {
  const subjects = Array.from({ length: 17 }, (_, i) => `Very Long Instrument Name ${i + 1}`);
  const msg = buildLeadAlertMessage({ ...child, subjects }, NOW);
  assert.ok(msg.length <= LEAD_ALERT_MAX_CHARS, String(msg.length));
  assert.ok(msg.endsWith("\n\n" + LEAD_ALERT_SPEED_LINE));
  assert.ok(msg.includes("more"));
});

test("matches the exact format Zach approved from the sample text", () => {
  const sample: LeadAlertLead = {
    ...child,
    studentFirstName: "Example",
    studentLastName: "Student",
    studentFullName: "Example Student",
    parentFirstName: "Sample",
    parentLastName: "Parent",
    parentFullName: "Sample Parent",
    dob: "2018-05-10",
    studentAge: 8,
    parentPhone: "3055550100",
    parentEmail: "sample.parent@example.com",
  };
  assert.equal(
    buildLeadAlertMessage(sample, NOW),
    "New WSM lead: Sample Parent for Example Student, age 8, Keyboard. Call (305) 555-0100\n\nCall within 5 min: leads called in 5 min are 100x more likely to be reached."
  );
});

test("formatLeadPhone formats US numbers and leaves others alone", () => {
  assert.equal(formatLeadPhone("+1 347-348-1121"), "(347) 348-1121");
  assert.equal(formatLeadPhone("13473481121"), "(347) 348-1121");
  assert.equal(formatLeadPhone("+57 300 123 4567"), "+57 300 123 4567");
});

const fullEnv = {
  QUO_API_KEY: "test-key",
  QUO_FROM_NUMBER: "PNtest",
  LEAD_ALERT_PHONES: "+15555550100, +15555550101,+15555550100",
};

test("missing env means not configured", () => {
  assert.equal(readLeadAlertConfig({}).config, null);
  assert.equal(readLeadAlertConfig({ ...fullEnv, QUO_API_KEY: "" }).config, null);
  assert.equal(readLeadAlertConfig({ ...fullEnv, QUO_FROM_NUMBER: undefined }).config, null);
  assert.equal(readLeadAlertConfig({ ...fullEnv, LEAD_ALERT_PHONES: "not a number" }).config, null);
  const { config } = readLeadAlertConfig(fullEnv);
  assert.deepEqual(config?.recipients, ["+15555550100", "+15555550101"]);
});

test("missing env sends nothing", async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls++;
    return new Response("{}", { status: 202 });
  }) as typeof fetch;
  for (const env of [{}, { ...fullEnv, QUO_FROM_NUMBER: "" }, { ...fullEnv, LEAD_ALERT_PHONES: "" }]) {
    const result = await sendLeadAlert("Trial", child, { env, fetchImpl });
    assert.equal(result.skipped, true);
  }
  assert.equal(calls, 0);
});

test("sends one separate 1:1 text per staff recipient", async () => {
  const bodies: Record<string, unknown>[] = [];
  const urls: string[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    urls.push(String(url));
    bodies.push(JSON.parse(String(init?.body)));
    assert.equal((init?.headers as Record<string, string>).Authorization, "test-key");
    return new Response(JSON.stringify({ data: { id: "AC1" } }), { status: 202 });
  }) as typeof fetch;
  const result = await sendLeadAlert("Trial", child, { env: fullEnv, fetchImpl });
  assert.deepEqual(result, { skipped: false, sent: 2, failed: 0 });
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies.map((b) => b.to), [["+15555550100"], ["+15555550101"]]);
  assert.ok(urls.every((u) => u === "https://api.quo.com/messages"));
  assert.equal(bodies[0].from, "PNtest");
  assert.equal(bodies[0].content, buildLeadAlertMessage(child));
});

test("Quo errors and timeouts are swallowed", async () => {
  const failing = (async () => new Response("{}", { status: 500 })) as typeof fetch;
  assert.deepEqual(await sendLeadAlert("Contact", child, { env: fullEnv, fetchImpl: failing }), {
    skipped: false,
    sent: 0,
    failed: 2,
  });

  const hanging = ((_url: unknown, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    })) as typeof fetch;
  const started = Date.now();
  const result = await sendLeadAlert("Contact", child, { env: fullEnv, fetchImpl: hanging, timeoutMs: 50 });
  assert.equal(result.failed, 2);
  assert.ok(Date.now() - started < 2000);
});
