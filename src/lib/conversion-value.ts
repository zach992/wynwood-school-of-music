import { ageOnMiamiToday } from "./age";

// Google Ads conversion values in USD. Only the resulting value is sent to
// Google; never send the student's age, date of birth, or who the lessons are
// for.
const CONVERSION_VALUES = {
  lead: { kid: 100, adult: 25 },
  enrolled: { kid: 1200, adult: 700 },
} as const;

export type ConversionStage = keyof typeof CONVERSION_VALUES;

export interface ConversionValue {
  value: number;
  currency: "USD";
}

/**
 * Under 18 in Miami time on the reference date counts as a kid (including
 * historical under-6 records); 18 and older counts as an adult.
 * If the date of birth is unusable, lessonFor decides when it is provided.
 * Returns undefined when neither can decide, so Google uses its default.
 */
export function getConversionValue(
  stage: ConversionStage,
  lead: { dob: unknown; lessonFor?: unknown },
  referenceDate: Date = new Date()
): ConversionValue | undefined {
  const age = Number.isFinite(referenceDate.getTime())
    ? ageOnMiamiToday(lead.dob, referenceDate)
    : null;

  let group: "kid" | "adult" | undefined;
  if (age !== null) {
    group = age < 18 ? "kid" : "adult";
  } else if (lead.lessonFor === "child") {
    group = "kid";
  } else if (lead.lessonFor === "me") {
    group = "adult";
  }

  if (!group) return undefined;
  return { value: CONVERSION_VALUES[stage][group], currency: "USD" };
}
