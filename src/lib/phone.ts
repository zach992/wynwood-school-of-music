/**
 * Shared phone-number check for every lead form. Used in the browser (before
 * a form sends anything or reports a conversion) and in the API routes (before
 * any Airtable, email, Mailchimp, Zapier, or Stripe side effect), so a direct
 * POST can't skip it.
 *
 * Rules (approved by Zach):
 * - 10 to 15 digits. Spaces, dashes, dots, parentheses, and a leading + are
 *   allowed; letters and any other character are not (so "n/a", "none" fail).
 * - US/Canada (NANP) rules apply to a 10-digit number with no country code,
 *   and to an 11-digit number starting with 1 (with or without +). The area
 *   code and the next three digits (exchange) must each start with 2-9.
 * - A +1 number must have exactly 11 digits. Numbers with any other +country
 *   code (e.g. +54...) skip the NANP rules.
 * - Numbers made of one repeated digit (1111111111) are rejected.
 * No area-code database is used.
 */

export const PHONE_TOO_SHORT_MESSAGE =
  "Please enter a phone number with at least 10 digits so we can reach you.";
export const PHONE_INVALID_MESSAGE =
  "Please enter a valid phone number so we can reach you.";

export type PhoneValidation = { ok: true } | { ok: false; message: string };

const ALLOWED_CHARS = /^\+?[\d\s().-]+$/;

// Invisible format characters that often ride along when a number is copied
// from iPhone/Mac contacts or pasted from right-to-left text: zero-width
// space/joiners, LTR/RTL marks, bidi embeddings/overrides, bidi isolates, BOM.
const INVISIBLE_FORMAT_CHARS = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
// Unicode dashes and minus sign, treated the same as a regular hyphen.
const UNICODE_DASHES = /[\u2010-\u2015\u2212]/g;

function nanpOk(tenDigits: string): boolean {
  const area = tenDigits[0];
  const exchange = tenDigits[3];
  return area >= "2" && area <= "9" && exchange >= "2" && exchange <= "9";
}

export function validatePhone(value: unknown): PhoneValidation {
  const tooShort: PhoneValidation = { ok: false, message: PHONE_TOO_SHORT_MESSAGE };
  const invalid: PhoneValidation = { ok: false, message: PHONE_INVALID_MESSAGE };

  if (typeof value !== "string") return tooShort;
  const raw = value
    .replace(INVISIBLE_FORMAT_CHARS, "")
    .replace(UNICODE_DASHES, "-")
    .trim();
  if (!raw || !ALLOWED_CHARS.test(raw)) return tooShort;

  const digits = raw.replace(/\D/g, "");
  if (digits.length < 10) return tooShort;
  if (digits.length > 15) return invalid;
  if (/^(\d)\1+$/.test(digits)) return invalid;

  const hasPlus = raw.startsWith("+");
  if (hasPlus) {
    if (digits.startsWith("1")) {
      // +1 is the US/Canada country code.
      if (digits.length !== 11) return invalid;
      return nanpOk(digits.slice(1)) ? { ok: true } : invalid;
    }
    // Another country code: only the digit-count rules apply.
    return { ok: true };
  }

  if (digits.length === 10) {
    return nanpOk(digits) ? { ok: true } : invalid;
  }
  if (digits.length === 11 && digits.startsWith("1")) {
    return nanpOk(digits.slice(1)) ? { ok: true } : invalid;
  }
  return { ok: true };
}

/**
 * Reads the phone error message out of a failed API response, so a server-side
 * rejection shows the same message as the browser check. Returns null for any
 * other failure, letting the form fall back to its generic error.
 */
export async function phoneErrorFromResponse(res: Response): Promise<string | null> {
  if (res.status !== 400) return null;
  const data = (await res
    .clone()
    .json()
    .catch(() => null)) as { field?: unknown; error?: unknown } | null;
  return data?.field === "phone" && typeof data.error === "string" ? data.error : null;
}

/** Standard 400 body for a rejected phone number. */
export function phoneRejectedResponse(message: string): Response {
  return new Response(JSON.stringify({ error: message, field: "phone" }), {
    status: 400,
    headers: { "content-type": "application/json" },
  });
}
