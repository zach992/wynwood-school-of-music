import assert from "node:assert/strict";
import test from "node:test";

import {
  CAMP_DOB_INVALID_MESSAGE,
  CAMP_MIN_AGE_MESSAGE,
  DOB_INVALID_MESSAGE,
  LESSON_MIN_AGE_MESSAGE,
  ageOnMiamiToday,
  miamiToday,
  validateCampMinimumAge,
  validateMinimumAge,
} from "./age.ts";

// Noon Miami time on Dec 27, 2026.
const NOON = new Date("2026-12-27T17:00:00Z");

const dobYearsAgo = (years: number, monthDay = "12-27") =>
  `${2026 - years}-${monthDay}`;

test("miamiToday uses Miami's date, not UTC's", () => {
  // 02:30 UTC on Dec 28 is 9:30 PM EST on Dec 27 in Miami.
  assert.deepEqual(miamiToday(new Date("2026-12-28T02:30:00Z")), {
    year: 2026,
    month: 12,
    day: 27,
  });
  // Daylight saving: 03:30 UTC on Jul 1 is 11:30 PM EDT on Jun 30.
  assert.deepEqual(miamiToday(new Date("2026-07-01T03:30:00Z")), {
    year: 2026,
    month: 6,
    day: 30,
  });
});

test("a student turning 6 today is allowed", () => {
  assert.deepEqual(validateMinimumAge("2020-12-27", { now: NOON }), { ok: true, age: 6 });
});

test("a student who turns 6 tomorrow is blocked", () => {
  assert.deepEqual(validateMinimumAge("2020-12-28", { now: NOON }), {
    ok: false,
    message: LESSON_MIN_AGE_MESSAGE,
    reason: "under-minimum",
  });
});

test("evening in Miami does not count tomorrow's UTC date", () => {
  const evening = new Date("2026-12-28T02:30:00Z"); // Dec 27, 9:30 PM Miami
  // Born Dec 28, 2020: turns 6 on Dec 28, 2026, which is still tomorrow in Miami.
  assert.equal(validateMinimumAge("2020-12-28", { now: evening }).ok, false);
  assert.equal(ageOnMiamiToday("2020-12-28", evening), 5);
});

test("6- and 7-year-olds are allowed on lesson forms", () => {
  assert.equal(validateMinimumAge(dobYearsAgo(6), { now: NOON }).ok, true);
  assert.equal(validateMinimumAge(dobYearsAgo(7), { now: NOON }).ok, true);
});

test("under 6 is blocked", () => {
  for (const dob of ["2021-01-01", "2022-06-15", "2023-12-27", "2026-12-01"]) {
    const r = validateMinimumAge(dob, { now: NOON });
    assert.equal(r.ok, false, dob);
    if (!r.ok) assert.equal(r.message, LESSON_MIN_AGE_MESSAGE);
  }
});

test("adults are allowed", () => {
  assert.deepEqual(validateMinimumAge("1990-05-04", { now: NOON }), { ok: true, age: 36 });
});

test("blank or missing date of birth is rejected as invalid", () => {
  for (const v of ["", "   ", undefined, null]) {
    assert.deepEqual(
      validateMinimumAge(v, { now: NOON }),
      { ok: false, message: DOB_INVALID_MESSAGE, reason: "invalid" },
      String(v)
    );
  }
});

test("invalid and future dates are rejected", () => {
  for (const v of [
    "n/a",
    "12/27/2020",
    "2020-2-03",
    "2021-02-29", // not a leap year
    "2020-02-31",
    "2020-13-01",
    "2020-00-10",
    "2020-04-31",
    "2026-12-28", // tomorrow
    "2030-01-01",
    20150101,
  ]) {
    assert.deepEqual(
      validateMinimumAge(v, { now: NOON }),
      { ok: false, message: DOB_INVALID_MESSAGE, reason: "invalid" },
      String(v)
    );
  }
});

test("leap-day birthday", () => {
  // Born Feb 29, 2020. On Feb 28, 2026 (not a leap year) still 5; on Mar 1, 2026 turns 6.
  assert.equal(ageOnMiamiToday("2020-02-29", new Date("2026-02-28T17:00:00Z")), 5);
  assert.equal(ageOnMiamiToday("2020-02-29", new Date("2026-03-01T17:00:00Z")), 6);
  // On Feb 29, 2024 turns 4.
  assert.equal(ageOnMiamiToday("2020-02-29", new Date("2024-02-29T17:00:00Z")), 4);
});

test("camp wording", () => {
  assert.deepEqual(validateCampMinimumAge("2022-01-01", NOON), {
    ok: false,
    message: CAMP_MIN_AGE_MESSAGE,
    reason: "under-minimum",
  });
  assert.deepEqual(validateCampMinimumAge("2022-02-30", NOON), {
    ok: false,
    message: CAMP_DOB_INVALID_MESSAGE,
    reason: "invalid",
  });
  assert.equal(validateCampMinimumAge("2020-12-27", NOON).ok, true);
  assert.equal(validateCampMinimumAge("2014-01-01", NOON).ok, true);
  for (const v of ["", "   ", undefined, null]) {
    assert.deepEqual(
      validateCampMinimumAge(v, NOON),
      { ok: false, message: CAMP_DOB_INVALID_MESSAGE, reason: "invalid" },
      String(v)
    );
  }
});
