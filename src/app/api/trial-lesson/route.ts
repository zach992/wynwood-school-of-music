import { NextRequest } from "next/server";
import { airtableCreate } from "@/lib/airtable";
import { sendFormNotification } from "@/lib/email";
import { buildTrialEmail } from "@/lib/email-templates";
import { acceptedResponse, checkSpamGuard, discardedResponse, fmtBirthdayMMDD } from "@/lib/form-utils";
import { mailchimpUpsertSubscriber } from "@/lib/mailchimp";
import { phoneRejectedResponse, validatePhone } from "@/lib/phone";
import { dobRejectedResponse, validateMinimumAge } from "@/lib/age";
import { airtableAttributionFields } from "@/lib/lead-attribution";
import { airtableLeadSourceFields, leadTableName } from "@/lib/lead-table";
import { buildLeadAirtableFields, normalizeLeadPayload } from "@/lib/lead-form";
import { sendLeadAlert } from "@/lib/lead-alert";

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return new Response(null, { status: 400 });
  }

  if (checkSpamGuard(body)) return discardedResponse();

  const { website: _hp, _elapsedMs: _t, _attribution, ...p } = body;

  const normalized = normalizeLeadPayload(p);
  if (!normalized.ok) {
    return new Response(
      JSON.stringify({ error: normalized.error }),
      { status: 400, headers: { "content-type": "application/json" } }
    );
  }

  const lead = normalized.data;

  // Reject a missing or invalid phone before any Airtable, email, Mailchimp,
  // or Zapier side effect. Runs after the spam guard so bots still get the
  // silent discard.
  const phoneCheck = validatePhone(lead.parentPhone);
  if (!phoneCheck.ok) return phoneRejectedResponse(phoneCheck.message);

  // Ages 6 and up. Reject an under-6, invalid, future, missing, or blank date
  // of birth before any Airtable, email, Mailchimp, or Zapier side effect.
  const ageCheck = validateMinimumAge(lead.dob);
  if (!ageCheck.ok) return dobRejectedResponse(ageCheck.message);

  const submittedAt = new Date().toISOString();
  const leadId = crypto.randomUUID();
  const tableName = leadTableName();

  try {
    await airtableCreate(tableName, {
      ...buildLeadAirtableFields(lead, {
        submittedAt,
        lessonType: "Private Lessons",
      }),
      ...airtableLeadSourceFields("trial"),
      ...airtableAttributionFields(_attribution, leadId),
    });
  } catch (err) {
    console.error("[api/trial-lesson] Airtable write failed:", err);
    return new Response(JSON.stringify({ error: "Save failed" }), {
      status: 502,
      headers: { "content-type": "application/json" },
    });
  }

  const normalizedPayload: Record<string, unknown> = {
    ...p,
    lessonFor: lead.lessonFor,
    studentFirstName: lead.studentFirstName,
    studentLastName: lead.studentLastName,
    studentFullName: lead.studentFullName,
    studentAge: lead.studentAge,
    dob: lead.dob,
    subjects: lead.subjects,
    subjectsList: lead.subjectsList,
    // Keep `instrument` populated as a comma-separated string for existing
    // Zapier / Basecamp mappings that read the original single-instrument key.
    instrument: lead.subjectsList,
    parentFirstName: lead.parentFirstName,
    parentLastName: lead.parentLastName,
    parentFullName: lead.parentFullName,
    parentEmail: lead.parentEmail,
    parentPhone: lead.parentPhone,
    hearAboutUs: lead.hearAboutUs,
    notes: lead.notes,
  };

  if (process.env.RESEND_API_KEY) {
    sendFormNotification(buildTrialEmail(normalizedPayload, lead.studentAge)).catch((err) =>
      console.error("[api/trial-lesson] Resend email failed:", err)
    );
  }

  if (process.env.MAILCHIMP_API_KEY && lead.parentEmail) {
    const year = new Date().getFullYear();
    const tags = [
      "Lead — Trial Lesson",
      `Website Lead ${year}`,
      ...lead.subjects.map((s) => `Instrument — ${s}`),
    ];
    mailchimpUpsertSubscriber({
      email: lead.parentEmail,
      firstName: lead.parentFirstName || undefined,
      lastName: lead.parentLastName || undefined,
      mergeFields: {
        PHONE: lead.parentPhone,
        MMERGE6: "Trial Lesson",
        MMERGE7: lead.subjectsList,
        MMERGE8: lead.studentFullName,
        MMERGE9: lead.parentFullName,
        BIRTHDAY: fmtBirthdayMMDD(lead.dob),
      },
      tags,
    }).catch((err) => console.error("[api/trial-lesson] Mailchimp subscribe failed:", err));
  }

  const webhookUrl = process.env.ZAPIER_TRIAL_WEBHOOK_URL;
  if (webhookUrl) {
    fetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...normalizedPayload,
        _form: "trial",
        _submittedAt: submittedAt,
      }),
    }).catch((err) => console.error("[api/trial-lesson] Zapier forward failed:", err));
  }

  // Staff text alert (speed to lead). Awaited so the server finishes it before
  // responding; it never throws and is capped at ~5s.
  await sendLeadAlert("Trial", lead, { logPrefix: "[api/trial-lesson]" });

  return acceptedResponse({ leadId });
}
