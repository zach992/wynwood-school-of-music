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
import {
  buildLeadRequestPayload,
  HOW_HEARD_OPTIONS,
  LEAD_INSTRUMENTS,
  type LessonFor,
} from "@/lib/lead-form";

export type LeadFormVariant = "contact" | "trial";

const VARIANT_CONFIG = {
  contact: {
    idPrefix: "contact",
    endpoint: "/api/contact",
    redirectTo: "/thank-you",
    submitLabel: "Sign Up",
    submitAlignClass: "pt-4 text-center",
    posthogForm: "contact",
    googleAdsConversion: "contact" as const,
    metaLeadName: "contact" as const,
    notesHint:
      "Let us know any additional information that can help us ensure the best experience for you!",
    errorMessage:
      "Something went wrong sending your message. Please try again or email info@wynwoodschoolofmusic.com.",
  },
  trial: {
    idPrefix: "trial",
    endpoint: "/api/trial-lesson",
    redirectTo: "/your-trial",
    submitLabel: "Claim your free trial lesson",
    submitAlignClass: "pt-4",
    posthogForm: "trial-lesson",
    googleAdsConversion: "free-trial" as const,
    metaLeadName: "trial-lesson" as const,
    notesHint:
      "Let us know any additional information that can help us ensure the best trial experience for you!",
    errorMessage:
      "Something went wrong sending your request. Please try again or email info@wynwoodschoolofmusic.com.",
  },
};

export default function LeadForm({ variant }: { variant: LeadFormVariant }) {
  const config = VARIANT_CONFIG[variant];
  const prefix = config.idPrefix;
  const router = useRouter();
  const guard = useFormGuard();

  const [lessonFor, setLessonFor] = useState<"" | LessonFor>("");
  const [formData, setFormData] = useState({
    studentFirstName: "",
    studentLastName: "",
    dob: "",
    subjects: [] as string[],
    parentFirstName: "",
    parentLastName: "",
    parentEmail: "",
    parentPhone: "",
    hearAboutUs: "",
    notes: "",
  });

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [lessonForError, setLessonForError] = useState(false);
  const [subjectsError, setSubjectsError] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [dobError, setDobError] = useState<string | null>(null);

  const isMe = lessonFor === "me";
  const availableInstruments = LEAD_INSTRUMENTS.filter(
    (inst) => !formData.subjects.includes(inst)
  );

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

  function handleLessonForChange(value: LessonFor) {
    setLessonFor(value);
    setLessonForError(false);
    setSubmitError(null);
  }

  function handleAddSubject(e: React.ChangeEvent<HTMLSelectElement>) {
    const value = e.target.value;
    if (!value) return;
    setSubjectsError(false);
    setFormData((prev) =>
      prev.subjects.includes(value)
        ? prev
        : { ...prev, subjects: [...prev.subjects, value] }
    );
  }

  function handleRemoveSubject(subject: string) {
    setFormData((prev) => ({
      ...prev,
      subjects: prev.subjects.filter((s) => s !== subject),
    }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const botReason = guard.botReason();
    if (botReason === "honeypot") return; // stay silent so bots learn nothing
    if (botReason === "too-fast") {
      setSubmitError("Please try again in a moment.");
      return;
    }

    if (!lessonFor) {
      setLessonForError(true);
      document.getElementById(`${prefix}-for-me`)?.focus();
      return;
    }

    if (formData.subjects.length === 0) {
      setSubjectsError(true);
      document.getElementById(`${prefix}-instruments`)?.focus();
      return;
    }

    // Lessons are for students ages 6 and up. Check the date of birth before
    // sending anything or reporting a conversion.
    const ageCheck = validateMinimumAge(formData.dob);
    if (!ageCheck.ok) {
      setDobError(ageCheck.message);
      document.getElementById(`${prefix}-dob`)?.focus();
      return;
    }
    setDobError(null);

    // Phone is labeled (required), but the browser's required check only
    // blocks an empty box. Apply the shared phone rules before sending
    // anything or reporting a conversion.
    const phoneCheck = validatePhone(formData.parentPhone);
    if (!phoneCheck.ok) {
      setPhoneError(phoneCheck.message);
      document.getElementById(`${prefix}-parent-phone`)?.focus();
      return;
    }
    setPhoneError(null);

    if (submitting) return;
    setSubmitting(true);
    setSubmitError(null);

    try {
      const attribution = getLeadAttribution(posthog.get_distinct_id());
      const payload = buildLeadRequestPayload({
        lessonFor,
        ...formData,
      });

      const res = await fetch(config.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...payload,
          ...guard.payload(),
          _attribution: attribution,
        }),
      });

      if (!res.ok) {
        const serverPhoneError = await phoneErrorFromResponse(res);
        if (serverPhoneError) {
          setPhoneError(serverPhoneError);
          document.getElementById(`${prefix}-parent-phone`)?.focus();
          setSubmitting(false);
          return;
        }
        const serverDobError = await dobErrorFromResponse(res);
        if (serverDobError) {
          setDobError(serverDobError);
          document.getElementById(`${prefix}-dob`)?.focus();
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
          form: config.posthogForm,
          lead_id: result.leadId,
          ...posthogAttributionProperties(attribution),
        });
        reportConversion(config.googleAdsConversion);
        reportLead(config.metaLeadName);
      }
      router.push(config.redirectTo);
    } catch (err) {
      console.error(`${variant} form submit error:`, err);
      setSubmitError(config.errorMessage);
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
  const optionalBadge = (
    <span className="text-wsm-gray-dark text-xs font-normal ml-1">
      (optional)
    </span>
  );

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* First question: Me or My child */}
      <fieldset className="min-w-0 border-0 p-0 m-0">
        <legend className={labelClass}>
          Are the lessons for you or your child? {requiredBadge}
        </legend>
        <div className="flex flex-wrap items-center gap-6 mt-2">
          <label
            htmlFor={`${prefix}-for-me`}
            className="inline-flex items-center gap-2 font-body text-wsm-gray text-sm cursor-pointer"
          >
            <input
              id={`${prefix}-for-me`}
              type="radio"
              name="lessonFor"
              value="me"
              required
              checked={lessonFor === "me"}
              onChange={() => handleLessonForChange("me")}
              className="accent-wsm-accent w-4 h-4"
            />
            <span>Me</span>
          </label>
          <label
            htmlFor={`${prefix}-for-child`}
            className="inline-flex items-center gap-2 font-body text-wsm-gray text-sm cursor-pointer"
          >
            <input
              id={`${prefix}-for-child`}
              type="radio"
              name="lessonFor"
              value="child"
              required
              checked={lessonFor === "child"}
              onChange={() => handleLessonForChange("child")}
              className="accent-wsm-accent w-4 h-4"
            />
            <span>My child</span>
          </label>
        </div>
        {lessonForError && (
          <p className="font-body text-red-300 text-sm mt-2" role="alert">
            Please let us know whether the lessons are for you or your child.
          </p>
        )}
      </fieldset>

      {lessonFor !== "" && (
        <>
          {/* Student / Your Name */}
          <fieldset className="min-w-0 border-0 p-0 m-0">
            <legend className={labelClass}>
              {isMe ? "Your Name" : "Child\u2019s Name"}
            </legend>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
              <div>
                <label
                  htmlFor={`${prefix}-student-first-name`}
                  className="block font-body text-wsm-gray text-xs mb-1"
                >
                  First Name {requiredBadge}
                </label>
                <input
                  id={`${prefix}-student-first-name`}
                  type="text"
                  name="studentFirstName"
                  autoComplete={isMe ? "given-name" : "section-student given-name"}
                  required
                  value={formData.studentFirstName}
                  onChange={handleChange}
                  className={inputClass}
                />
              </div>
              <div>
                <label
                  htmlFor={`${prefix}-student-last-name`}
                  className="block font-body text-wsm-gray text-xs mb-1"
                >
                  Last Name {requiredBadge}
                </label>
                <input
                  id={`${prefix}-student-last-name`}
                  type="text"
                  name="studentLastName"
                  autoComplete={isMe ? "family-name" : "section-student family-name"}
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
            <label htmlFor={`${prefix}-dob`} className={labelClass}>
              {isMe ? "Your Date of Birth" : "Child\u2019s Date of Birth"}{" "}
              {requiredBadge}
            </label>
            {!isMe && (
              <p className="font-body text-wsm-gray-dark text-xs mb-2">
                Students must be 6 or older.
              </p>
            )}
            <input
              id={`${prefix}-dob`}
              type="date"
              name="dob"
              required
              aria-invalid={dobError ? true : undefined}
              aria-describedby={dobError ? `${prefix}-dob-error` : undefined}
              value={formData.dob}
              onChange={handleChange}
              className={`${inputClass} max-w-xs ${isMe ? "mt-2" : ""}`.trim()}
            />
            {dobError && (
              <p
                id={`${prefix}-dob-error`}
                className="font-body text-red-300 text-sm mt-2"
                role="alert"
              >
                {dobError}
              </p>
            )}
          </div>

          {/* Instrument(s) */}
          <div>
            <label htmlFor={`${prefix}-instruments`} className={labelClass}>
              Instrument(s) {requiredBadge}
            </label>
            <p className="font-body text-wsm-gray-dark text-xs mb-2">
              Pick one from the dropdown. Interested in more than one? Add another.
            </p>
            {formData.subjects.length > 0 && (
              <div
                className="flex flex-wrap gap-2 mb-3"
                role="list"
                aria-label="Selected instruments"
              >
                {formData.subjects.map((subject) => (
                  <span
                    key={subject}
                    role="listitem"
                    className="inline-flex items-center gap-1.5 rounded-full bg-wsm-accent text-white font-body text-xs font-semibold px-3 py-1"
                  >
                    <span>{subject}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveSubject(subject)}
                      aria-label={`Remove ${subject}`}
                      className="inline-flex items-center justify-center rounded-full w-4 h-4 text-white/90 hover:text-white hover:bg-black/20 focus:outline-none focus:ring-2 focus:ring-white transition-colors cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <select
              id={`${prefix}-instruments`}
              name="instruments"
              value=""
              onChange={handleAddSubject}
              disabled={availableInstruments.length === 0}
              aria-invalid={subjectsError ? true : undefined}
              aria-describedby={
                subjectsError ? `${prefix}-instruments-error` : undefined
              }
              className={inputClass}
            >
              <option value="" disabled>
                {availableInstruments.length === 0
                  ? "All instruments selected"
                  : formData.subjects.length === 0
                    ? "Select an instrument"
                    : "Add another instrument"}
              </option>
              {availableInstruments.map((inst) => (
                <option key={inst} value={inst}>
                  {inst}
                </option>
              ))}
            </select>
            {subjectsError && (
              <p
                id={`${prefix}-instruments-error`}
                className="font-body text-red-300 text-sm mt-2"
                role="alert"
              >
                Please select at least one instrument.
              </p>
            )}
          </div>

          {/* Parent / Guardian Name (only for My child) */}
          {!isMe && (
            <fieldset className="min-w-0 border-0 p-0 m-0">
              <legend className={labelClass}>Parent / Guardian Name</legend>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
                <div>
                  <label
                    htmlFor={`${prefix}-parent-first-name`}
                    className="block font-body text-wsm-gray text-xs mb-1"
                  >
                    First Name {requiredBadge}
                  </label>
                  <input
                    id={`${prefix}-parent-first-name`}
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
                    htmlFor={`${prefix}-parent-last-name`}
                    className="block font-body text-wsm-gray text-xs mb-1"
                  >
                    Last Name {requiredBadge}
                  </label>
                  <input
                    id={`${prefix}-parent-last-name`}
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
          )}

          {/* Email */}
          <div>
            <label htmlFor={`${prefix}-parent-email`} className={labelClass}>
              {isMe ? "Your Email" : "Parent/Guardian Email"} {requiredBadge}
            </label>
            <input
              id={`${prefix}-parent-email`}
              type="email"
              name="parentEmail"
              autoComplete={isMe ? "email" : "section-parent email"}
              required
              value={formData.parentEmail}
              onChange={handleChange}
              className={`${inputClass} mt-2`}
            />
          </div>

          {/* Phone */}
          <div>
            <label htmlFor={`${prefix}-parent-phone`} className={labelClass}>
              {isMe ? "Your Phone" : "Parent/Guardian Phone"} {requiredBadge}
            </label>
            <input
              id={`${prefix}-parent-phone`}
              type="tel"
              name="parentPhone"
              autoComplete={isMe ? "tel" : "section-parent tel"}
              required
              aria-invalid={phoneError ? true : undefined}
              aria-describedby={
                phoneError ? `${prefix}-parent-phone-error` : undefined
              }
              value={formData.parentPhone}
              onChange={handleChange}
              className={`${inputClass} mt-2`}
            />
            {phoneError && (
              <p
                id={`${prefix}-parent-phone-error`}
                className="font-body text-red-300 text-sm mt-2"
                role="alert"
              >
                {phoneError}
              </p>
            )}
          </div>

          {/* How Did You Hear About Us? (optional) */}
          <div>
            <label htmlFor={`${prefix}-hear-about-us`} className={labelClass}>
              How Did You Hear About Us? {optionalBadge}
            </label>
            <select
              id={`${prefix}-hear-about-us`}
              name="hearAboutUs"
              value={formData.hearAboutUs}
              onChange={handleChange}
              className={`${inputClass} mt-2`}
            >
              <option value="">Select an option</option>
              {HOW_HEARD_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>

          {/* Anything Else? (optional) */}
          <div>
            <label htmlFor={`${prefix}-notes`} className={labelClass}>
              Anything Else? {optionalBadge}
            </label>
            <p className="font-body text-wsm-gray-dark text-xs mb-2">
              {config.notesHint}
            </p>
            <textarea
              id={`${prefix}-notes`}
              name="notes"
              rows={3}
              value={formData.notes}
              onChange={handleChange}
              className={`${inputClass} resize-y`}
            />
          </div>

          <HoneypotField value={guard.honeypot} onChange={guard.setHoneypot} />

          {/* Submit */}
          <div className={config.submitAlignClass}>
            {submitError && (
              <p className="font-body text-red-300 text-sm mb-4" role="alert">
                {submitError}
              </p>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="inline-block rounded-full bg-wsm-accent text-white px-10 py-3 text-sm font-semibold uppercase tracking-wider hover:bg-wsm-accent-hover transition-colors disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
            >
              {submitting ? "Sending…" : config.submitLabel}
            </button>
          </div>
        </>
      )}
    </form>
  );
}
