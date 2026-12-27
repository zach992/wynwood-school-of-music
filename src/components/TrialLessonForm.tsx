"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import posthog from "posthog-js";
import { reportConversion } from "@/lib/google-ads";
import { reportLead } from "@/lib/meta-pixel";
import {
  getLeadAttribution,
  posthogAttributionProperties,
} from "@/lib/lead-attribution";
import { HoneypotField, useFormGuard } from "./FormGuard";
import { phoneErrorFromResponse, validatePhone } from "@/lib/phone";
import { dobErrorFromResponse, validateMinimumAge } from "@/lib/age";

const instruments = [
  "Guitar",
  "Bass",
  "Drums",
  "Keyboard",
  "Voice",
  "Horns (Saxophone, Trumpet)",
  "Strings (Violin, Viola, Cello)",
  "Music Production",
];

const experienceLevels = [
  "Never Played",
  "Some Experience",
  "Currently Taking Lessons",
];

export default function TrialLessonForm() {
  const router = useRouter();
  const guard = useFormGuard();
  const [formData, setFormData] = useState({
    studentFirstName: "",
    studentLastName: "",
    dob: "",
    instrument: "",
    experience: "",
    parentFirstName: "",
    parentLastName: "",
    parentEmail: "",
    parentPhone: "",
    hearAboutUs: "",
    notes: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [dobError, setDobError] = useState<string | null>(null);

  function handleChange(
    e: React.ChangeEvent<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >
  ) {
    const { name, value } = e.target;
    if (name === "parentPhone") setPhoneError(null);
    if (name === "dob") setDobError(null);
    setFormData((prev) => ({ ...prev, [name]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const botReason = guard.botReason();
    if (botReason === "honeypot") return; // stay silent so bots learn nothing
    if (botReason === "too-fast") {
      setSubmitError("Please try again in a moment.");
      return;
    }
    // Phone is labeled (required), but the browser's required check only
    // blocks an empty box. Apply the shared phone rules before sending
    // anything or reporting a conversion.
    const phoneCheck = validatePhone(formData.parentPhone);
    if (!phoneCheck.ok) {
      setPhoneError(phoneCheck.message);
      document.getElementById("trial-parent-phone")?.focus();
      return;
    }
    setPhoneError(null);
    // Lessons are for students ages 6 and up. Check the date of birth before
    // sending anything or reporting a conversion.
    const ageCheck = validateMinimumAge(formData.dob);
    if (!ageCheck.ok) {
      setDobError(ageCheck.message);
      document.getElementById("trial-dob")?.focus();
      return;
    }
    setDobError(null);
    if (submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const attribution = getLeadAttribution(posthog.get_distinct_id());
      const res = await fetch("/api/trial-lesson", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...formData, ...guard.payload(), _attribution: attribution }),
      });
      if (!res.ok) {
        const serverPhoneError = await phoneErrorFromResponse(res);
        if (serverPhoneError) {
          setPhoneError(serverPhoneError);
          setSubmitting(false);
          return;
        }
        const serverDobError = await dobErrorFromResponse(res);
        if (serverDobError) {
          setDobError(serverDobError);
          document.getElementById("trial-dob")?.focus();
          setSubmitting(false);
          return;
        }
        throw new Error(`Submission failed (${res.status})`);
      }
      // A 200 alone does not mean the lead was stored: the API returns a bare
      // 200 when the spam guard discards a submission, deliberately telling a
      // bot nothing. Only the explicit accepted flag means a real lead landed,
      // so only that reports a conversion. See src/lib/form-utils.ts.
      const result = await res
        .json()
        .then((d: { accepted?: boolean; leadId?: string } | null) => d)
        .catch(() => null);
      if (result?.accepted === true) {
        posthog.capture("form_submitted", {
          form: "trial-lesson",
          lead_id: result.leadId,
          ...posthogAttributionProperties(attribution),
        });
        // Reported on confirmed acceptance rather than on button click:
        // a click-triggered conversion also counts visitors who failed
        // validation or errored out, who are not leads.
        reportConversion("free-trial");
        reportLead("trial-lesson");
      }
      router.push("/your-trial");
    } catch (err) {
      console.error("Trial lesson form submit error:", err);
      setSubmitError(
        "Something went wrong sending your request. Please try again or email info@wynwoodschoolofmusic.com."
      );
      setSubmitting(false);
    }
  }

  const inputClass =
    "w-full bg-white border border-gray-300 text-wsm-dark font-body text-sm py-2 px-3 focus:outline-none focus:border-wsm-accent transition-colors";
  const labelClass = "block font-body text-white text-sm font-semibold mb-1";
  const requiredBadge = (
    <span className="text-wsm-gray-dark text-xs font-normal ml-1">
      (required)
    </span>
  );

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Student Name */}
      <fieldset className="min-w-0 border-0 p-0 m-0">
        <legend className={labelClass}>Student Name</legend>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
          <div>
            <label
              htmlFor="trial-student-first-name"
              className="block font-body text-wsm-gray text-xs mb-1"
            >
              First Name {requiredBadge}
            </label>
            <input
              id="trial-student-first-name"
              type="text"
              name="studentFirstName"
              autoComplete="section-student given-name"
              required
              value={formData.studentFirstName}
              onChange={handleChange}
              className={inputClass}
            />
          </div>
          <div>
            <label
              htmlFor="trial-student-last-name"
              className="block font-body text-wsm-gray text-xs mb-1"
            >
              Last Name {requiredBadge}
            </label>
            <input
              id="trial-student-last-name"
              type="text"
              name="studentLastName"
              autoComplete="section-student family-name"
              required
              value={formData.studentLastName}
              onChange={handleChange}
              className={inputClass}
            />
          </div>
        </div>
      </fieldset>

      {/* Date of Birth */}
      <div>
        <label htmlFor="trial-dob" className={labelClass}>
          Student Date of Birth {requiredBadge}
        </label>
        <input
          id="trial-dob"
          type="date"
          name="dob"
          autoComplete="bday"
          required
          value={formData.dob}
          onChange={handleChange}
          className={`${inputClass} max-w-[200px] mt-2`}
          aria-invalid={dobError ? true : undefined}
          aria-describedby={dobError ? "trial-dob-error" : undefined}
        />
        {dobError && (
          <p
            id="trial-dob-error"
            className="font-body text-red-300 text-sm mt-2"
            role="alert"
          >
            {dobError}
          </p>
        )}
      </div>

      {/* Instrument */}
      <div>
        <label htmlFor="trial-instrument" className={labelClass}>
          Instrument {requiredBadge}
        </label>
        <select
          id="trial-instrument"
          name="instrument"
          required
          value={formData.instrument}
          onChange={handleChange}
          className={`${inputClass} mt-2`}
        >
          <option value="">Select an Instrument from the Dropdown</option>
          {instruments.map((inst) => (
            <option key={inst} value={inst}>
              {inst}
            </option>
          ))}
        </select>
      </div>

      {/* Experience */}
      <div>
        <label htmlFor="trial-experience" className={labelClass}>
          Experience Level {requiredBadge}
        </label>
        <select
          id="trial-experience"
          name="experience"
          required
          value={formData.experience}
          onChange={handleChange}
          className={`${inputClass} mt-2`}
        >
          <option value="">Select an option</option>
          {experienceLevels.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
      </div>

      {/* Parent Name */}
      <fieldset className="min-w-0 border-0 p-0 m-0">
        <legend className={labelClass}>
          Parent / Guardian Name
          <span className="block text-wsm-gray-dark text-xs font-normal mt-1">
            If Student is Under 18 Years of Age
          </span>
        </legend>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
          <div>
            <label
              htmlFor="trial-parent-first-name"
              className="block font-body text-wsm-gray text-xs mb-1"
            >
              First Name {requiredBadge}
            </label>
            <input
              id="trial-parent-first-name"
              type="text"
              name="parentFirstName"
              autoComplete="section-parent given-name"
              required
              value={formData.parentFirstName}
              onChange={handleChange}
              className={inputClass}
            />
          </div>
          <div>
            <label
              htmlFor="trial-parent-last-name"
              className="block font-body text-wsm-gray text-xs mb-1"
            >
              Last Name {requiredBadge}
            </label>
            <input
              id="trial-parent-last-name"
              type="text"
              name="parentLastName"
              autoComplete="section-parent family-name"
              required
              value={formData.parentLastName}
              onChange={handleChange}
              className={inputClass}
            />
          </div>
        </div>
      </fieldset>

      {/* Parent Email */}
      <div>
        <label htmlFor="trial-parent-email" className={labelClass}>
          Parent/Guardian Email {requiredBadge}
        </label>
        <input
          id="trial-parent-email"
          type="email"
          name="parentEmail"
          autoComplete="email"
          required
          value={formData.parentEmail}
          onChange={handleChange}
          className={`${inputClass} mt-2`}
        />
      </div>

      {/* Parent Phone */}
      <div>
        <label htmlFor="trial-parent-phone" className={labelClass}>
          Parent/Guardian Phone {requiredBadge}
        </label>
        <input
          id="trial-parent-phone"
          type="tel"
          name="parentPhone"
          autoComplete="tel"
          required
          value={formData.parentPhone}
          onChange={handleChange}
          aria-invalid={phoneError ? true : undefined}
          aria-describedby={phoneError ? "trial-parent-phone-error" : undefined}
          className={`${inputClass} mt-2`}
        />
        {phoneError && (
          <p
            id="trial-parent-phone-error"
            className="font-body text-red-300 text-sm mt-2"
            role="alert"
          >
            {phoneError}
          </p>
        )}
      </div>

      {/* How did you hear about us */}
      <div>
        <label htmlFor="trial-hear-about-us" className={labelClass}>
          How Did You Hear About Us? {requiredBadge}
        </label>
        <input
          id="trial-hear-about-us"
          type="text"
          name="hearAboutUs"
          required
          value={formData.hearAboutUs}
          onChange={handleChange}
          className={`${inputClass} mt-2`}
        />
      </div>

      {/* Anything else */}
      <div>
        <label htmlFor="trial-notes" className={labelClass}>
          Anything Else?
        </label>
        <p className="font-body text-wsm-gray-dark text-xs mb-2">
          Let us know any additional information that can help us ensure the
          best trial experience for you!
        </p>
        <textarea
          id="trial-notes"
          name="notes"
          rows={3}
          value={formData.notes}
          onChange={handleChange}
          className={`${inputClass} resize-y`}
        />
      </div>

      <HoneypotField value={guard.honeypot} onChange={guard.setHoneypot} />

      {/* Submit */}
      <div className="pt-4">
        {submitError && (
          <p className="font-body text-red-300 text-sm mb-4" role="alert">
            {submitError}
          </p>
        )}
        <button
          type="submit"
          disabled={submitting}
          className="inline-block rounded-full bg-wsm-accent text-white px-10 py-3 text-sm font-semibold uppercase tracking-wider hover:bg-wsm-accent-hover transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {submitting ? "Sending…" : "Claim Your Free Trial Lesson"}
        </button>
      </div>
    </form>
  );
}
