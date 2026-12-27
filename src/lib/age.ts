/**
 * Shared minimum-age check for every form that collects a student's (or
 * camper's) date of birth. Used in the browser (before a form sends anything
 * or reports a conversion) and in the API routes (before any Airtable, email,
 * Mailchimp, Zapier, or Stripe side effect), so a direct POST can't skip it.
 *
 * Rules (Zach, Dec 27 2026): private lessons and summer camp are for ages 6
 * and up. A student younger than 6 on the day of submission is rejected.
 * - Age is counted in whole years on "today" in Miami (America/New_York), so
 *   a server running in UTC doesn't age a student up a day early in the
 *   evening. A student whose 6th birthday is today is allowed.
 * - The date of birth is read as calendar parts from a strict YYYY-MM-DD
 *   string (what <input type="date"> produces), never through the local
 *   timezone, so there is no off-by-one.
 * - Invalid dates (wrong format, impossible calendar dates like Feb 31) and
 *   future dates are rejected.
 * - A missing or empty date of birth is rejected as invalid, so a direct POST
 *   can't skip the check by leaving it out. Every form already requires the
 *   date of birth in the browser.
 * - The band 8+ rule is NOT enforced here. 6- and 7-year-olds can sign up for
 *   private lessons.
 */

export const MIN_STUDENT_AGE = 6;
export const LESSON_MIN_AGE_MESSAGE =
  "Students must be at least 6 years old to take lessons.";
export const CAMP_MIN_AGE_MESSAGE = "Campers must be at least 6 years old.";
export const DOB_INVALID_MESSAGE = "Please enter a valid date of birth.";
export const CAMP_DOB_INVALID_MESSAGE = "Please enter a valid birthday.";

export type AgeValidation =
  | { ok: true; age: number | null }
  | { ok: false; message: string; reason: "invalid" | "under-minimum" };

const MIAMI_TZ = "America/New_York";

/** Today's calendar date in Miami, as { year, month, day }. */
export function miamiToday(now: Date = new Date()): {
  year: number;
  month: number;
  day: number;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: MIAMI_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day") };
}

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** Parses a strict YYYY-MM-DD real calendar date into parts, or null. */
export function parseISODateParts(
  value: unknown
): { year: number; month: number; day: number } | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const daysInMonth = [
    31,
    isLeapYear(year) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  if (day > daysInMonth[month - 1]) return null;
  return { year, month, day };
}

/**
 * Whole-year age on Miami's today for a YYYY-MM-DD date of birth.
 * Returns null for an invalid or future date.
 * Feb 29 birthdays: in a non-leap year the person turns a year older on Mar 1.
 */
export function ageOnMiamiToday(
  value: unknown,
  now: Date = new Date()
): number | null {
  const dob = parseISODateParts(value);
  if (!dob) return null;
  const today = miamiToday(now);
  const dobKey = dob.year * 10000 + dob.month * 100 + dob.day;
  const todayKey = today.year * 10000 + today.month * 100 + today.day;
  if (dobKey > todayKey) return null;
  let age = today.year - dob.year;
  if (
    today.month < dob.month ||
    (today.month === dob.month && today.day < dob.day)
  ) {
    age--;
  }
  return age;
}

function isBlank(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim() === "")
  );
}

/**
 * Validates a student's date of birth against the minimum age.
 * The value must be present, a real, non-future date, and imply an age of
 * at least `minAge`. A missing or blank value fails as invalid.
 */
export function validateMinimumAge(
  value: unknown,
  options: {
    minAge?: number;
    underAgeMessage?: string;
    invalidMessage?: string;
    now?: Date;
  } = {}
): AgeValidation {
  const {
    minAge = MIN_STUDENT_AGE,
    underAgeMessage = LESSON_MIN_AGE_MESSAGE,
    invalidMessage = DOB_INVALID_MESSAGE,
    now = new Date(),
  } = options;
  if (isBlank(value)) return { ok: false, message: invalidMessage, reason: "invalid" };
  const age = ageOnMiamiToday(value, now);
  if (age === null) return { ok: false, message: invalidMessage, reason: "invalid" };
  if (age < minAge) {
    return { ok: false, message: underAgeMessage, reason: "under-minimum" };
  }
  return { ok: true, age };
}

/** Camp variant: same rules, camp wording. */
export function validateCampMinimumAge(
  value: unknown,
  now: Date = new Date()
): AgeValidation {
  return validateMinimumAge(value, {
    underAgeMessage: CAMP_MIN_AGE_MESSAGE,
    invalidMessage: CAMP_DOB_INVALID_MESSAGE,
    now,
  });
}

/**
 * Reads the date-of-birth error message out of a failed API response, so a
 * server-side rejection shows under the date field. Returns null for any
 * other failure, letting the form fall back to its other error handling.
 */
export async function dobErrorFromResponse(
  res: Response
): Promise<string | null> {
  if (res.status !== 400) return null;
  const data = (await res
    .clone()
    .json()
    .catch(() => null)) as { field?: unknown; error?: unknown } | null;
  return data?.field === "dob" && typeof data.error === "string"
    ? data.error
    : null;
}

/** Standard 400 body for a rejected date of birth. */
export function dobRejectedResponse(message: string): Response {
  return new Response(JSON.stringify({ error: message, field: "dob" }), {
    status: 400,
    headers: { "content-type": "application/json" },
  });
}
