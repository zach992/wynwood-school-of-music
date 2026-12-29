import { ageOnMiamiToday } from "./age";
import { isAdultLearnerLead, type NormalizedLeadPayload } from "./lead-form";

/**
 * Staff text alerts for new leads (speed to lead).
 *
 * When a Contact or Trial lead is accepted, the server texts each staff
 * number in LEAD_ALERT_PHONES separately (1:1, never a group thread) from the
 * Quo number in QUO_FROM_NUMBER, using QUO_API_KEY. If any of those env vars
 * is missing, alerts are skipped. Failures are logged and never change the
 * form response.
 */

export const LEAD_ALERT_SPEED_LINE =
  "Call within 5 min: leads called in 5 min are 100x more likely to be reached.";

export const LEAD_ALERT_MAX_CHARS = 320;
const QUO_TIMEOUT_MS = 5000;
const QUO_LEGACY_MESSAGES_URL = "https://api.openphone.com/v1/messages";
const QUO_MESSAGES_URL = "https://api.quo.com/messages";
const QUO_API_VERSION = "2026-03-30";

export type LeadAlertForm = "Contact" | "Trial";

export type LeadAlertLead = Pick<
  NormalizedLeadPayload,
  | "lessonFor"
  | "studentFirstName"
  | "studentLastName"
  | "studentFullName"
  | "parentFirstName"
  | "parentLastName"
  | "parentFullName"
  | "dob"
  | "studentAge"
  | "subjects"
  | "parentPhone"
  | "parentEmail"
>;

/** Formats a US/Canada number as (xxx) xxx-xxxx; other numbers are returned trimmed. */
export function formatLeadPhone(value: string): string {
  const raw = (value ?? "").trim();
  const digits = raw.replace(/\D/g, "");
  let ten: string | null = null;
  if (digits.length === 10 && !raw.startsWith("+")) ten = digits;
  else if (digits.length === 11 && digits.startsWith("1") && (!raw.startsWith("+") || raw.startsWith("+1"))) ten = digits.slice(1);
  if (!ten) return raw;
  return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/**
 * Builds the plain-text staff alert:
 *   New WSM lead (Trial): Neha Saraiya for Inaaya Garg, age 6, Keyboard. Call (347) 348-1121 · neha@example.com
 *   Call within 5 min: leads called in 5 min are 100x more likely to be reached.
 * Adult ("Me") leads show only the person's own name, without "for <student>".
 */
export function buildLeadAlertMessage(
  form: LeadAlertForm,
  lead: LeadAlertLead,
  now: Date = new Date()
): string {
  const adult = isAdultLearnerLead(lead, lead.studentAge);
  const student = clean(lead.studentFullName);
  const parent = clean(lead.parentFullName);
  const age = ageOnMiamiToday(lead.dob, now) ?? lead.studentAge;

  let who: string;
  if (adult) {
    who = student || parent || "(no name)";
  } else if (parent && student && parent.toLowerCase() !== student.toLowerCase()) {
    who = `${parent} for ${student}`;
  } else {
    who = student || parent || "(no name)";
  }

  const instruments = (lead.subjects ?? []).map(clean).filter(Boolean);
  const phone = formatLeadPhone(clean(lead.parentPhone));
  const email = clean(lead.parentEmail);

  const build = (list: string[]) => {
    const details = [who];
    if (age != null) details.push(`age ${age}`);
    if (list.length) details.push(list.join(", "));
    let line = `New WSM lead (${form}): ${details.join(", ")}.`;
    const contact = [phone ? `Call ${phone}` : "", email].filter(Boolean).join(" · ");
    if (contact) line += ` ${contact}`;
    return line;
  };

  let shown = instruments;
  let first = build(shown);
  // Keep the whole text within the limit by shortening the instrument list.
  while (first.length + 1 + LEAD_ALERT_SPEED_LINE.length > LEAD_ALERT_MAX_CHARS && shown.length > 1) {
    shown = shown.slice(0, -1);
    first = build([...shown, `+${instruments.length - shown.length} more`]);
  }
  if (first.length + 1 + LEAD_ALERT_SPEED_LINE.length > LEAD_ALERT_MAX_CHARS) {
    const room = LEAD_ALERT_MAX_CHARS - LEAD_ALERT_SPEED_LINE.length - 2;
    first = first.slice(0, Math.max(0, room)).trimEnd() + "…";
  }
  return `${first}\n${LEAD_ALERT_SPEED_LINE}`;
}

export interface LeadAlertConfig {
  apiKey: string;
  from: string;
  recipients: string[];
}

const E164 = /^\+[1-9]\d{1,14}$/;

/** Reads alert settings from env. Returns null (with the missing names) when not configured. */
export function readLeadAlertConfig(
  env: Record<string, string | undefined> = process.env
): { config: LeadAlertConfig | null; missing: string[] } {
  const apiKey = (env.QUO_API_KEY ?? "").trim();
  const from = (env.QUO_FROM_NUMBER ?? "").trim();
  const recipients = [
    ...new Set(
      (env.LEAD_ALERT_PHONES ?? "")
        .split(",")
        .map((s) => s.replace(/[\s().-]/g, ""))
        .filter((s) => E164.test(s))
    ),
  ];
  const missing: string[] = [];
  if (!apiKey) missing.push("QUO_API_KEY");
  if (!from) missing.push("QUO_FROM_NUMBER");
  if (recipients.length === 0) missing.push("LEAD_ALERT_PHONES");
  if (missing.length) return { config: null, missing };
  return { config: { apiKey, from, recipients }, missing };
}

export interface LeadAlertResult {
  skipped: boolean;
  sent: number;
  failed: number;
}

type FetchLike = typeof fetch;

async function sendOne(
  config: LeadAlertConfig,
  to: string,
  content: string,
  fetchImpl: FetchLike,
  signal: AbortSignal
): Promise<{ ok: boolean; status: number | null; id: string | null; error?: string }> {
  // The current Quo API (2026-03-30) requires the sender's phone number ID
  // (PN...). The legacy v1 endpoint also accepts an E.164 sender number.
  const useCurrent = /^PN/.test(config.from);
  const res = await fetchImpl(useCurrent ? QUO_MESSAGES_URL : QUO_LEGACY_MESSAGES_URL, {
    method: "POST",
    headers: {
      Authorization: config.apiKey,
      "Content-Type": "application/json",
      ...(useCurrent ? { "Quo-Api-Version": QUO_API_VERSION } : {}),
    },
    body: JSON.stringify({ from: config.from, to: [to], content }),
    signal,
  });
  let id: string | null = null;
  try {
    const data = (await res.json()) as { data?: { id?: unknown } };
    if (typeof data?.data?.id === "string") id = data.data.id;
  } catch {
    // Non-JSON body; status is enough.
  }
  return { ok: res.ok, status: res.status, id };
}

/**
 * Sends the staff alert for an accepted lead. Never throws. Resolves within
 * about QUO_TIMEOUT_MS even if Quo is slow, so callers can await it safely.
 */
export async function sendLeadAlert(
  form: LeadAlertForm,
  lead: LeadAlertLead,
  options: {
    env?: Record<string, string | undefined>;
    fetchImpl?: FetchLike;
    timeoutMs?: number;
    logPrefix?: string;
  } = {}
): Promise<LeadAlertResult> {
  const prefix = options.logPrefix ?? "[lead-alert]";
  try {
    const { config, missing } = readLeadAlertConfig(options.env ?? process.env);
    if (!config) {
      console.info(`${prefix} Staff lead text alerts skipped (not configured: ${missing.join(", ")})`);
      return { skipped: true, sent: 0, failed: 0 };
    }
    const content = buildLeadAlertMessage(form, lead);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? QUO_TIMEOUT_MS);
    try {
      const results = await Promise.allSettled(
        config.recipients.map((to) =>
          sendOne(config, to, content, options.fetchImpl ?? fetch, controller.signal)
        )
      );
      let sent = 0;
      let failed = 0;
      results.forEach((r, i) => {
        if (r.status === "fulfilled" && r.value.ok) {
          sent++;
          return;
        }
        failed++;
        // Recipient index only; no phone numbers or lead details in logs.
        if (r.status === "fulfilled") {
          console.error(`${prefix} Quo text to staff recipient #${i + 1} failed: HTTP ${r.value.status}`);
        } else {
          const reason = r.reason as { name?: string } | undefined;
          const why = reason?.name === "AbortError" ? "timed out" : `${reason?.name ?? "error"}`;
          console.error(`${prefix} Quo text to staff recipient #${i + 1} failed: ${why}`);
        }
      });
      if (sent) console.info(`${prefix} Staff lead text alerts sent: ${sent}/${config.recipients.length}`);
      return { skipped: false, sent, failed };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const name = (err as { name?: string } | undefined)?.name ?? "error";
    console.error(`${prefix} Staff lead text alerts failed: ${name}`);
    return { skipped: false, sent: 0, failed: 1 };
  }
}
