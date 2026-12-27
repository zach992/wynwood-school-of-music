import { NextRequest } from "next/server";
import { airtableCreate } from "@/lib/airtable";
import { sendFormNotification } from "@/lib/email";
import { buildTrialEmail } from "@/lib/email-templates";
import { acceptedResponse, calcAge, checkSpamGuard, discardedResponse, fmtBirthdayMMDD, joinNonEmpty } from "@/lib/form-utils";
import { mailchimpUpsertSubscriber } from "@/lib/mailchimp";
import { phoneRejectedResponse, validatePhone } from "@/lib/phone";
import { dobRejectedResponse, validateMinimumAge } from "@/lib/age";
import { airtableAttributionFields } from "@/lib/lead-attribution";
import { airtableLeadSourceFields, leadTableName } from "@/lib/lead-table";

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return new Response(null, { status: 400 });
  }

  if (checkSpamGuard(body)) return discardedResponse();

  const { website: _hp, _elapsedMs: _t, _attribution, ...p } = body;

  // Reject a missing or invalid phone before any Airtable, email, Mailchimp,
  // or Zapier side effect. Runs after the spam guard so bots still get the
  // silent discard.
  const phoneCheck = validatePhone(p.parentPhone);
  if (!phoneCheck.ok) return phoneRejectedResponse(phoneCheck.message);

  // Ages 6 and up. Reject an under-6, invalid, future, missing, or blank date
  // of birth before any Airtable, email, Mailchimp, or Zapier side effect.
  const ageCheck = validateMinimumAge(p.dob);
  if (!ageCheck.ok) return dobRejectedResponse(ageCheck.message);
  const studentName = joinNonEmpty(p.studentFirstName, p.studentLastName);
  const parentName = joinNonEmpty(p.parentFirstName, p.parentLastName);
  const leadId = crypto.randomUUID();

  const tableName = leadTableName();

  try {
    await airtableCreate(tableName, {
      Name: studentName || "(no name)",
      Submitted: new Date().toISOString(),
      "Student DOB": p.dob,
      "Student Age": calcAge(p.dob),
      "Lesson Type": "Private Lessons",
      Instruments: typeof p.instrument === "string" && p.instrument ? [p.instrument] : undefined,
      "Years Experience": p.experience,
      "Parent Name": parentName,
      "Parent Email": p.parentEmail,
      "Parent Phone": p.parentPhone,
      "How Heard": p.hearAboutUs,
      "Other Info": p.notes,
      "Lead Status": "New",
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

  if (process.env.RESEND_API_KEY) {
    sendFormNotification(buildTrialEmail(p, calcAge(p.dob))).catch((err) =>
      console.error("[api/trial-lesson] Resend email failed:", err)
    );
  }

  if (process.env.MAILCHIMP_API_KEY && typeof p.parentEmail === "string" && p.parentEmail) {
    const year = new Date().getFullYear();
    const tags = ["Lead — Trial Lesson", `Website Lead ${year}`];
    if (typeof p.instrument === "string" && p.instrument) tags.push(`Instrument — ${p.instrument}`);
    mailchimpUpsertSubscriber({
      email: p.parentEmail,
      firstName: typeof p.parentFirstName === "string" ? p.parentFirstName : undefined,
      lastName: typeof p.parentLastName === "string" ? p.parentLastName : undefined,
      mergeFields: {
        PHONE: typeof p.parentPhone === "string" ? p.parentPhone : "",
        MMERGE6: "Trial Lesson",
        MMERGE7: typeof p.instrument === "string" ? p.instrument : "",
        MMERGE8: studentName,
        MMERGE9: parentName,
        BIRTHDAY: fmtBirthdayMMDD(p.dob),
      },
      tags,
    }).catch((err) => console.error("[api/trial-lesson] Mailchimp subscribe failed:", err));
  }

  const webhookUrl = process.env.ZAPIER_TRIAL_WEBHOOK_URL;
  if (webhookUrl) {
    fetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...p, _form: "trial", _submittedAt: new Date().toISOString() }),
    }).catch((err) => console.error("[api/trial-lesson] Zapier forward failed:", err));
  }

  return acceptedResponse({ leadId });
}
