import { NextRequest } from "next/server";
import { airtableCreate } from "@/lib/airtable";
import { sendFormNotification } from "@/lib/email";
import { buildWgvEmail } from "@/lib/email-templates";
import { acceptedResponse, asArray, calcAge, checkSpamGuard, discardedResponse, fmtBirthdayMMDD, joinNonEmpty } from "@/lib/form-utils";
import { mailchimpUpsertSubscriber } from "@/lib/mailchimp";
import { phoneRejectedResponse, validatePhone } from "@/lib/phone";
import { dobRejectedResponse, validateMinimumAge } from "@/lib/age";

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
  const phoneCheck = validatePhone(p.phone);
  if (!phoneCheck.ok) return phoneRejectedResponse(phoneCheck.message);

  // Ages 6 and up. Reject an under-6, invalid, future, missing, or blank date
  // of birth before any Airtable, email, Mailchimp, or Zapier side effect.
  const ageCheck = validateMinimumAge(p.dob);
  if (!ageCheck.ok) return dobRejectedResponse(ageCheck.message);
  const studentName = joinNonEmpty(p.firstName, p.lastName);
  const instruments = asArray(p.instruments);

  const tableName = process.env.AIRTABLE_WGV_TABLE || "Walt Grace Lesson Signups";

  try {
    await airtableCreate(tableName, {
      "Student Name": studentName || "(no name)",
      Submitted: new Date().toISOString(),
      Email: p.email,
      Phone: p.phone,
      "Student DOB": p.dob,
      "Student Age": calcAge(p.dob),
      Instruments: instruments,
      "Experience Level": p.experience,
      "Additional Info": p.notes,
      "Lead Status": "New",
    });
  } catch (err) {
    console.error("[api/wgv] Airtable write failed:", err);
    return new Response(JSON.stringify({ error: "Save failed" }), {
      status: 502,
      headers: { "content-type": "application/json" },
    });
  }

  if (process.env.RESEND_API_KEY) {
    sendFormNotification(buildWgvEmail(p, calcAge(p.dob))).catch((err) =>
      console.error("[api/wgv] Resend email failed:", err)
    );
  }

  if (process.env.MAILCHIMP_API_KEY && typeof p.email === "string" && p.email) {
    const year = new Date().getFullYear();
    const tags = ["Lead — Walt Grace", `Website Lead ${year}`];
    instruments.forEach((i) => tags.push(`Instrument — ${i}`));
    mailchimpUpsertSubscriber({
      email: p.email,
      firstName: typeof p.firstName === "string" ? p.firstName : undefined,
      lastName: typeof p.lastName === "string" ? p.lastName : undefined,
      mergeFields: {
        PHONE: typeof p.phone === "string" ? p.phone : "",
        MMERGE6: "Walt Grace Vintage",
        MMERGE7: instruments.join(", "),
        MMERGE8: studentName,
        BIRTHDAY: fmtBirthdayMMDD(p.dob),
      },
      tags,
    }).catch((err) => console.error("[api/wgv] Mailchimp subscribe failed:", err));
  }

  const webhookUrl = process.env.ZAPIER_WGV_WEBHOOK_URL;
  if (webhookUrl) {
    fetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...p, _form: "wgv", _submittedAt: new Date().toISOString() }),
    }).catch((err) => console.error("[api/wgv] Zapier forward failed:", err));
  }

  return acceptedResponse();
}
