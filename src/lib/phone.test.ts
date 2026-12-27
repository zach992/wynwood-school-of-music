import assert from "node:assert/strict";
import test from "node:test";

import {
  PHONE_INVALID_MESSAGE,
  PHONE_TOO_SHORT_MESSAGE,
  validatePhone,
} from "./phone.ts";

const ok = (v: unknown) => assert.deepEqual(validatePhone(v), { ok: true }, String(v));
const tooShort = (v: unknown) =>
  assert.deepEqual(validatePhone(v), { ok: false, message: PHONE_TOO_SHORT_MESSAGE }, String(v));
const invalid = (v: unknown) =>
  assert.deepEqual(validatePhone(v), { ok: false, message: PHONE_INVALID_MESSAGE }, String(v));

test("accepts common US formats", () => {
  for (const v of [
    "3053595515",
    "305-359-5515",
    "(305) 359-5515",
    "305.359.5515",
    "305 359 5515",
    "1 305 359 5515",
    "1-305-359-5515",
    "+1 (305) 359-5515",
    "+13053595515",
    "  3053595515  ",
  ]) ok(v);
});

test("accepts international numbers with another +country code", () => {
  ok("+5491162841274");
  ok("+54 9 11 6284-1274");
  ok("+44 20 7946 0958");
  // A +country code other than +1 is not held to NANP area-code rules.
  ok("+57 1 234 5678");
});

test("accepts 12-15 digit numbers written without a +", () => {
  ok("5491162841274");
  ok("123456789012345");
});

test("rejects missing, short, and non-phone input with the 10-digit message", () => {
  for (const v of ["", "   ", "n/a", "N/A", "none", "0", "123456789", "305-359", undefined, null, 3053595515]) {
    tooShort(v);
  }
});

test("rejects letters mixed with digits and other characters", () => {
  for (const v of ["305-359-5515 ext 2", "305/359/5515", "305_359_5515", "3053595515#", "305+3595515"]) {
    tooShort(v);
  }
});

test("rejects more than 15 digits", () => {
  invalid("1234567890123456");
  invalid("+44 1234 5678 9012 3456");
});

test("rejects invalid US area codes and exchanges", () => {
  invalid("1234567890"); // area code starts with 1
  invalid("0234567890"); // area code starts with 0
  invalid("3051234567"); // exchange starts with 1
  invalid("3050234567"); // exchange starts with 0
  invalid("1 305 123 4567");
  invalid("+1 123 456 7890");
  invalid("+1 (305) 123-4567");
});

test("rejects a +1 number that is not 11 digits", () => {
  invalid("+1 305 359 551");
  // 10 digits fails the minimum first only if under 10; +1 plus 8 digits = 9 digits.
  tooShort("+1 305 359 55");
  invalid("+1 305 359 5515 9");
});

test("rejects numbers made of one repeated digit", () => {
  invalid("1111111111");
  invalid("2222222222");
  invalid("(555) 555-5555");
  invalid("+1 111 111 1111");
});

test("uses the approved messages", () => {
  assert.equal(PHONE_TOO_SHORT_MESSAGE, "Please enter a phone number with at least 10 digits so we can reach you.");
  assert.equal(PHONE_INVALID_MESSAGE, "Please enter a valid phone number so we can reach you.");
});

test("ignores invisible format characters copied with a phone number", () => {
  ok("\u202A305-359-5515\u202C"); // LTR embedding ... pop directional formatting
  ok("\u200E(305) 359-5515\u200F");
  ok("\u2066+1 305 359 5515\u2069");
  ok("305\u200B-359\u200C-5515\u200D");
  ok("\uFEFF3053595515");
  ok("\u202B\u202D\u202E3053595515\u2067\u2068");
  // Invisible characters don't make a bad number good.
  tooShort("\u202An/a\u202C");
  tooShort("\u200B\u200E\uFEFF");
  invalid("\u202A1234567890\u202C");
  invalid("\u200E1111111111");
});

test("treats Unicode dashes and the minus sign as dashes", () => {
  for (const d of ["\u2010", "\u2011", "\u2012", "\u2013", "\u2014", "\u2015", "\u2212"]) {
    ok(`305${d}359${d}5515`);
    ok(`\u202A305${d}359${d}5515\u202C`);
  }
  invalid("305\u2013123\u20134567"); // exchange starts with 1
});

test("still rejects other invisible or look-alike characters", () => {
  tooShort("305\u2016359\u20165515"); // U+2016 is not a dash in the allowed range
  tooShort("305\u2060 359 5515"); // word joiner is not in scope
});
