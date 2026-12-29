import { NextRequest } from "next/server";
import { airtableCreate } from "@/lib/airtable";
import { sendFormNotification } from "@/lib/email";
import { buildContactEmail, buildContactAutoReply } from "@/lib/email-templates";
import {
  acceptedResponse,
  checkSpamGuard,
  discardedResponse,
  fmtBirthdayMMDD,
} from "@/lib/form-utils";
import { mailchimpUpsertSubscriber } from "@/lib/mailchimp";
import { airtableAttributionFields } from "@/lib/lead-attribution";
import { airtableLeadSourceFields, leadTableName } from "@/lib/lead-table";
import { phoneRejectedResponse, validatePhone } from "@/lib/phone";
import { dobRejectedResponse, validateMinimumAge } from "@/lib/age";
import {
  buildLeadAirtableFields,
  normalizeLeadPayload,
  type NormalizedLeadPayload,
} from "@/lib/lead-form";
import { sendLeadAlert } from "@/lib/lead-alert";

function esc(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = Array.isArray(value) ? value.join(", ") : String(value);
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtDob(value: unknown): string {
  if (typeof value !== "string" || !value) return "";
  const d = new Date(value);
  if (isNaN(d.getTime())) return value;
  return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

function buildEmail(lead: NormalizedLeadPayload) {
  const studentName = lead.studentFullName || "(no name)";
  const parentName = lead.parentFullName || "(no name)";
  const subjectsStr = lead.subjects.length ? lead.subjectsList : "(none selected)";

  const emailSubject = `New WSM Contact: ${studentName}${lead.subjects.length ? ` — ${lead.subjects.slice(0, 3).join(", ")}${lead.subjects.length > 3 ? "…" : ""}` : ""}`;

  const row = (label: string, value: string) =>
    `<tr><td style="padding:6px 12px 6px 0;color:#666;vertical-align:top;white-space:nowrap;"><strong>${esc(label)}</strong></td><td style="padding:6px 0;color:#111;">${value || "<span style='color:#999;'>—</span>"}</td></tr>`;

  const emailBody = `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:14px;color:#111;max-width:640px;">
  <h2 style="margin:0 0 8px;font-size:18px;">New Contact Form Submission</h2>
  <p style="margin:0 0 20px;color:#666;">Wynwood School of Music — wynwoodschoolofmusic.com/contact</p>

  <h3 style="margin:20px 0 4px;font-size:14px;text-transform:uppercase;letter-spacing:0.5px;color:#888;">Student</h3>
  <table style="border-collapse:collapse;width:100%;">
    ${row("Name", esc(studentName))}
    ${row("Date of Birth", esc(fmtDob(lead.dob)))}
    ${row("Instrument(s)", esc(subjectsStr))}
  </table>

  <h3 style="margin:24px 0 4px;font-size:14px;text-transform:uppercase;letter-spacing:0.5px;color:#888;">Parent / Guardian</h3>
  <table style="border-collapse:collapse;width:100%;">
    ${row("Name", esc(parentName))}
    ${row("Phone", `<a href="tel:${esc(lead.parentPhone)}" style="color:#0066cc;text-decoration:none;">${esc(lead.parentPhone)}</a>`)}
    ${row("Email", `<a href="mailto:${esc(lead.parentEmail)}" style="color:#0066cc;text-decoration:none;">${esc(lead.parentEmail)}</a>`)}
  </table>

  <h3 style="margin:24px 0 4px;font-size:14px;text-transform:uppercase;letter-spacing:0.5px;color:#888;">Other</h3>
  <table style="border-collapse:collapse;width:100%;">
    ${row("How did you hear about us?", esc(lead.hearAboutUs))}
    ${lead.notes ? row("Anything Else?", esc(lead.notes)) : ""}
  </table>

  <p style="margin:28px 0 0;color:#999;font-size:12px;border-top:1px solid #eee;padding-top:12px;">Submitted ${esc(new Date().toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" }))} ET</p>
</div>`;

  return { emailSubject, emailBody };
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return new Response(null, { status: 400 });
  }

  // Honeypot tripped, or submitted faster than a human could fill it out.
  // Silently succeed so the bot doesn't learn anything.
  if (checkSpamGuard(body)) return discardedResponse();

  const { website: _hp, _elapsedMs: _t, _attribution, ...payload } = body;

  const normalized = normalizeLeadPayload(payload);
  if (!normalized.ok) {
    return new Response(
      JSON.stringify({ error: normalized.error }),
      { status: 400, headers: { "content-type": "application/json" } }
    );
  }

  const lead = normalized.data;

  const phoneCheck = validatePhone(lead.parentPhone);
  if (!phoneCheck.ok) return phoneRejectedResponse(phoneCheck.message);

  // Ages 6 and up. Reject an under-6, invalid, future, missing, or blank date
  // of birth before any Airtable, email, Mailchimp, or Zapier side effect.
  const ageCheck = validateMinimumAge(lead.dob);
  if (!ageCheck.ok) return dobRejectedResponse(ageCheck.message);

  const { emailSubject, emailBody } = buildEmail(lead);
  const submittedAt = new Date().toISOString();
  const leadId = crypto.randomUUID();

  const normalizedPayload: Record<string, unknown> = {
    ...payload,
    lessonFor: lead.lessonFor,
    studentFirstName: lead.studentFirstName,
    studentLastName: lead.studentLastName,
    dob: lead.dob,
    subjects: lead.subjects,
    parentFirstName: lead.parentFirstName,
    parentLastName: lead.parentLastName,
    parentEmail: lead.parentEmail,
    parentPhone: lead.parentPhone,
    hearAboutUs: lead.hearAboutUs,
    notes: lead.notes,
  };

  const enriched = {
    ...normalizedPayload,
    studentAge: lead.studentAge,
    studentFullName: lead.studentFullName,
    parentFullName: lead.parentFullName,
    subjectsList: lead.subjectsList,
    _form: "contact",
    _submittedAt: submittedAt,
    _userAgent: req.headers.get("user-agent") ?? null,
    _emailSubject: emailSubject,
    _emailBody: emailBody,
  };

  const tableName = leadTableName();
  const airtablePromise = airtableCreate(tableName, {
    ...buildLeadAirtableFields(lead, { submittedAt }),
    ...airtableLeadSourceFields("contact"),
    ...airtableAttributionFields(_attribution, leadId),
  });

  const emailPromise: Promise<unknown> = process.env.RESEND_API_KEY
    ? sendFormNotification(buildContactEmail(normalizedPayload, lead.studentAge))
    : Promise.reject(new Error("RESEND_API_KEY not set"));

  // Parent-facing auto-reply (signed by Julianne). Non-critical: a failure
  // here doesn't fail the submission — Airtable + staff notification are.
  const autoReplyPromise: Promise<unknown> =
    process.env.RESEND_API_KEY && lead.parentEmail
      ? sendFormNotification({
          ...buildContactAutoReply(normalizedPayload, lead.studentAge),
          to: lead.parentEmail,
        })
      : Promise.reject(new Error("Auto-reply skipped (no RESEND_API_KEY or parentEmail)"));

  const year = new Date().getFullYear();
  const mailchimpPromise: Promise<unknown> =
    process.env.MAILCHIMP_API_KEY && lead.parentEmail
      ? mailchimpUpsertSubscriber({
          email: lead.parentEmail,
          firstName: lead.parentFirstName || undefined,
          lastName: lead.parentLastName || undefined,
          mergeFields: {
            PHONE: lead.parentPhone,
            MMERGE6: "Private Lessons",
            MMERGE7: lead.subjectsList,
            MMERGE8: lead.studentFullName,
            MMERGE9: lead.parentFullName,
            BIRTHDAY: fmtBirthdayMMDD(lead.dob),
          },
          tags: [
            "Lead — Contact Form",
            `Website Lead ${year}`,
            ...lead.subjects.map((s) => `Instrument — ${s}`),
          ],
        })
      : Promise.reject(new Error("MAILCHIMP_API_KEY not set or no parent email"));

  const webhookUrl = process.env.ZAPIER_CONTACT_WEBHOOK_URL;
  const zapierPromise: Promise<unknown> = webhookUrl
    ? fetch(webhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(enriched),
      }).then(async (r) => {
        if (!r.ok) throw new Error(`Zapier ${r.status}: ${await r.text().catch(() => "")}`);
        return r;
      })
    : Promise.reject(new Error("ZAPIER_CONTACT_WEBHOOK_URL not set"));

  const [airtableRes, emailRes, mailchimpRes, zapierRes, autoReplyRes] = await Promise.allSettled([
    airtablePromise,
    emailPromise,
    mailchimpPromise,
    zapierPromise,
    autoReplyPromise,
  ]);

  if (airtableRes.status === "rejected") {
    console.error("[api/contact] Airtable write failed:", airtableRes.reason);
  }
  if (emailRes.status === "rejected") {
    console.error("[api/contact] Resend email failed:", emailRes.reason);
  }
  if (mailchimpRes.status === "rejected") {
    console.error("[api/contact] Mailchimp subscribe failed:", mailchimpRes.reason);
  }
  if (zapierRes.status === "rejected") {
    console.error("[api/contact] Zapier forward failed:", zapierRes.reason);
  }
  if (autoReplyRes.status === "rejected") {
    console.error("[api/contact] Auto-reply to lead failed:", autoReplyRes.reason);
  }

  if (airtableRes.status === "rejected" && emailRes.status === "rejected") {
    return new Response(JSON.stringify({ error: "Critical destinations failed" }), {
      status: 502,
      headers: { "content-type": "application/json" },
    });
  }

  // Staff text alert (speed to lead), only for an accepted lead. Awaited so the
  // server finishes it before responding; it never throws and is capped at ~5s.
  await sendLeadAlert("Contact", lead, { logPrefix: "[api/contact]" });

  return acceptedResponse({ leadId });
}
