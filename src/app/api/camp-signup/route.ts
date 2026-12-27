import { NextRequest } from "next/server";
import { airtableCreate } from "@/lib/airtable";
import { sendFormNotification } from "@/lib/email";
import { buildCampEmail } from "@/lib/email-templates";
import { acceptedResponse, asArray, calcAge, checkSpamGuard, discardedResponse, fmtBirthdayMMDD, joinNonEmpty } from "@/lib/form-utils";
import { mailchimpUpsertSubscriber } from "@/lib/mailchimp";
import { phoneRejectedResponse, validatePhone } from "@/lib/phone";
import { dobRejectedResponse, validateCampMinimumAge } from "@/lib/age";

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return new Response(null, { status: 400 });
  }

  if (checkSpamGuard(body)) return discardedResponse();

  const { website: _hp, _elapsedMs: _t, ...p } = body;

  // Reject a missing or invalid phone before any Airtable, email, Mailchimp,
  // or Zapier side effect. Runs after the spam guard so bots still get the
  // silent discard.
  const phoneCheck = validatePhone(p.parentPhone);
  if (!phoneCheck.ok) return phoneRejectedResponse(phoneCheck.message);

  // Ages 6 and up. Reject an under-6, invalid, future, missing, or blank date
  // of birth before any Airtable, email, Mailchimp, or Zapier side effect.
  const ageCheck = validateCampMinimumAge(p.dob);
  if (!ageCheck.ok) return dobRejectedResponse(ageCheck.message);
  const studentName = joinNonEmpty(p.studentFirstName, p.studentLastName);
  const parentName = joinNonEmpty(p.parentFirstName, p.parentLastName);
  const sessions = asArray(p.sessions);
  const genres = asArray(p.genres);

  const tableName = process.env.AIRTABLE_CAMP_TABLE || "Summer Camp Signups";

  try {
    await airtableCreate(tableName, {
      Name: studentName || "(no name)",
      Submitted: new Date().toISOString(),
      "Student DOB": p.dob,
      "Student Age": calcAge(p.dob),
      "Primary Instrument": p.instrument,
      "Experience Level": p.experience,
      Sessions: sessions.length ? sessions.map((s) => `• ${s}`).join("\n") : "",
      Genres: genres,
      "Parent Name": parentName,
      "Parent Email": p.parentEmail,
      "Parent Phone": p.parentPhone,
      "How Heard": p.hearAboutUs,
      "Lead Status": "New",
      "Lead Source": "Long Form",
    });
  } catch (err) {
    console.error("[api/camp-signup] Airtable write failed:", err);
    return new Response(JSON.stringify({ error: "Save failed" }), {
      status: 502,
      headers: { "content-type": "application/json" },
    });
  }

  if (process.env.RESEND_API_KEY) {
    sendFormNotification(buildCampEmail(p, calcAge(p.dob))).catch((err) =>
      console.error("[api/camp-signup] Resend email failed:", err)
    );
  }

  if (process.env.MAILCHIMP_API_KEY && typeof p.parentEmail === "string" && p.parentEmail) {
    const year = new Date().getFullYear();
    const tags = ["Lead — Summer Camp", `Website Lead ${year}`];
    if (typeof p.instrument === "string" && p.instrument) tags.push(`Instrument — ${p.instrument}`);
    mailchimpUpsertSubscriber({
      email: p.parentEmail,
      firstName: typeof p.parentFirstName === "string" ? p.parentFirstName : undefined,
      lastName: typeof p.parentLastName === "string" ? p.parentLastName : undefined,
      mergeFields: {
        PHONE: typeof p.parentPhone === "string" ? p.parentPhone : "",
        MMERGE6: "Summer Camp",
        MMERGE7: typeof p.instrument === "string" ? p.instrument : "",
        MMERGE8: studentName,
        MMERGE9: parentName,
        BIRTHDAY: fmtBirthdayMMDD(p.dob),
      },
      tags,
    }).catch((err) => console.error("[api/camp-signup] Mailchimp subscribe failed:", err));
  }

  const webhookUrl = process.env.ZAPIER_CAMP_WEBHOOK_URL;
  if (webhookUrl) {
    fetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...p, _form: "camp", _submittedAt: new Date().toISOString() }),
    }).catch((err) => console.error("[api/camp-signup] Zapier forward failed:", err));
  }

  return acceptedResponse();
}
