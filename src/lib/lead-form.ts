function joinNonEmpty(...parts: unknown[]): string {
  return parts
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter(Boolean)
    .join(" ");
}

function calcAge(value: unknown): number | null {
  if (typeof value !== "string" || !value) return null;
  const d = new Date(value);
  if (isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - d.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - d.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < d.getUTCDate())) {
    age--;
  }
  return age >= 0 && age <= 120 ? age : null;
}

export const LEAD_INSTRUMENTS = [
  "Acoustic Guitar",
  "Cello",
  "Drums",
  "Electric Bass",
  "Electric Guitar",
  "Keyboard",
  "Music Production",
  "Music Theory",
  "Musical Theater (Voice)",
  "Saxophone",
  "Songwriting",
  "Spoken Word / Poetry",
  "Trumpet",
  "Ukulele",
  "Viola",
  "Violin",
  "Voice",
] as const;

export const HOW_HEARD_OPTIONS = [
  "Referred by a friend",
  "Facebook",
  "Instagram",
  "Google",
  "Print Advertising",
  "Other",
] as const;

export type LessonFor = "me" | "child";

export interface LeadFormValues {
  lessonFor: LessonFor;
  studentFirstName: string;
  studentLastName: string;
  dob: string;
  subjects: string[];
  parentFirstName: string;
  parentLastName: string;
  parentEmail: string;
  parentPhone: string;
  hearAboutUs: string;
  notes: string;
}

export interface NormalizedLeadPayload {
  lessonFor: LessonFor | undefined;
  studentFirstName: string;
  studentLastName: string;
  studentFullName: string;
  dob: string;
  studentAge: number | null;
  subjects: string[];
  subjectsList: string;
  parentFirstName: string;
  parentLastName: string;
  parentFullName: string;
  parentEmail: string;
  parentPhone: string;
  hearAboutUs: string;
  notes: string;
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseSubjects(raw: Record<string, unknown>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  const push = (value: unknown) => {
    const trimmed = cleanString(value);
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    result.push(trimmed);
  };

  if (Array.isArray(raw.subjects)) {
    for (const item of raw.subjects) push(item);
  }
  // Backwards compatibility for legacy callers sending a single `instrument`.
  if (result.length === 0 && typeof raw.instrument === "string") {
    push(raw.instrument);
  }
  return result;
}

/**
 * Builds the JSON payload sent from the browser LeadForm to /api/contact or
 * /api/trial-lesson. When lessons are for "me", the person's own name fills
 * the parent name fields so downstream Basecamp titles, Mailchimp subscriber
 * names, and auto-replies work without changes.
 */
export function buildLeadRequestPayload(values: LeadFormValues) {
  const studentFirstName = values.studentFirstName.trim();
  const studentLastName = values.studentLastName.trim();
  const isMe = values.lessonFor === "me";
  const parentFirstName = isMe ? studentFirstName : values.parentFirstName.trim();
  const parentLastName = isMe ? studentLastName : values.parentLastName.trim();

  return {
    lessonFor: values.lessonFor,
    studentFirstName,
    studentLastName,
    dob: values.dob.trim(),
    subjects: values.subjects,
    parentFirstName,
    parentLastName,
    parentEmail: values.parentEmail.trim(),
    parentPhone: values.parentPhone.trim(),
    hearAboutUs: values.hearAboutUs.trim(),
    notes: values.notes.trim(),
  };
}

/**
 * Normalizes and validates the shared lead payload on the server.
 * Phone and minimum-age checks are run separately via validatePhone and
 * validateMinimumAge so they keep their dedicated error codes/messages.
 */
export function normalizeLeadPayload(
  raw: Record<string, unknown>
):
  | { ok: true; data: NormalizedLeadPayload }
  | { ok: false; error: string } {
  const rawLessonFor = cleanString(raw.lessonFor);
  const lessonFor: LessonFor | undefined =
    rawLessonFor === "me" || rawLessonFor === "child"
      ? rawLessonFor
      : undefined;

  const studentFirstName = cleanString(raw.studentFirstName);
  const studentLastName = cleanString(raw.studentLastName);
  const dob = cleanString(raw.dob);
  const subjects = parseSubjects(raw);
  const isMe = lessonFor === "me";
  const parentFirstName = isMe
    ? studentFirstName
    : cleanString(raw.parentFirstName);
  const parentLastName = isMe
    ? studentLastName
    : cleanString(raw.parentLastName);
  const parentEmail = cleanString(raw.parentEmail);
  const parentPhone = cleanString(raw.parentPhone);
  const hearAboutUs = cleanString(raw.hearAboutUs);
  const notes = cleanString(raw.notes);

  if (
    !studentFirstName ||
    !studentLastName ||
    !parentFirstName ||
    !parentLastName ||
    !parentEmail ||
    subjects.length === 0
  ) {
    return { ok: false, error: "Missing required fields" };
  }

  const studentFullName = joinNonEmpty(studentFirstName, studentLastName);
  const parentFullName = joinNonEmpty(parentFirstName, parentLastName);

  return {
    ok: true,
    data: {
      lessonFor,
      studentFirstName,
      studentLastName,
      studentFullName,
      dob,
      studentAge: calcAge(dob),
      subjects,
      subjectsList: subjects.join(", "),
      parentFirstName,
      parentLastName,
      parentFullName,
      parentEmail,
      parentPhone,
      hearAboutUs,
      notes,
    },
  };
}

/**
 * Shared Airtable fields for both /api/contact and /api/trial-lesson.
 * Empty optional fields are omitted so Airtable never receives blank strings
 * for removed or unselected columns.
 */
export function buildLeadAirtableFields(
  lead: NormalizedLeadPayload,
  options: { submittedAt: string; lessonType?: string }
): Record<string, unknown> {
  const fields: Record<string, unknown> = {
    Name: lead.studentFullName || "(no name)",
    Submitted: options.submittedAt,
    "Student DOB": lead.dob,
    "Student Age": lead.studentAge,
    Instruments: lead.subjects,
    "Parent Name": lead.parentFullName,
    "Parent Email": lead.parentEmail,
    "Parent Phone": lead.parentPhone,
    "Lead Status": "New",
  };

  if (lead.lessonFor === "me") {
    fields["Lesson For"] = "Me";
  } else if (lead.lessonFor === "child") {
    fields["Lesson For"] = "My child";
  }
  if (options.lessonType) {
    fields["Lesson Type"] = options.lessonType;
  }
  if (lead.hearAboutUs) {
    fields["How Heard"] = lead.hearAboutUs;
  }
  if (lead.notes) {
    fields["Other Info"] = lead.notes;
  }

  return fields;
}

/**
 * Determines whether a lead is an adult signing themselves up ("me") vs. a
 * parent/guardian signing up a child ("child"). "My child" is the form's
 * default, so "child" (like an absent `lessonFor`) falls back to the legacy
 * check: matching student and parent names, no parent name, or age 18+.
 */
export function isAdultLearnerLead(
  p: {
    lessonFor?: unknown;
    studentFirstName?: unknown;
    studentLastName?: unknown;
    parentFirstName?: unknown;
    parentLastName?: unknown;
  },
  studentAge: number | null
): boolean {
  if (p.lessonFor === "me") return true;

  const studentFirst = cleanString(p.studentFirstName);
  const studentLast = cleanString(p.studentLastName);
  const parentFirst = cleanString(p.parentFirstName);
  const parentLast = cleanString(p.parentLastName);

  const nameMatches =
    !!studentFirst &&
    !!parentFirst &&
    studentFirst.toLowerCase() === parentFirst.toLowerCase() &&
    studentLast.toLowerCase() === parentLast.toLowerCase();
  const noParentName = !parentFirst && !parentLast;

  return nameMatches || noParentName || (studentAge != null && studentAge >= 18);
}
