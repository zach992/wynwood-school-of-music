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

const subjects = [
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
];

export default function ContactForm() {
  const router = useRouter();
  const guard = useFormGuard();
  const [formData, setFormData] = useState({
    studentFirstName: "",
    studentLastName: "",
    dob: "",
    lessonType: "",
    subjects: [] as string[],
    experience: "",
    parentFirstName: "",
    parentLastName: "",
    parentPhone: "",
    parentEmail: "",
    hearAboutUs: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [dobError, setDobError] = useState<string | null>(null);
  const [subjectsError, setSubjectsError] = useState(false);
  function handleChange(
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const { name, value } = e.target;
    if (name === "parentPhone") setPhoneError(null);
    if (name === "dob") setDobError(null);
    setFormData((prev) => ({ ...prev, [name]: value }));
  }

  function handleSubjectToggle(subject: string) {
    setSubjectsError(false);
    setFormData((prev) => ({
      ...prev,
      subjects: prev.subjects.includes(subject)
        ? prev.subjects.filter((s) => s !== subject)
        : [...prev.subjects, subject],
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
    // "Subject(s)" is labeled (required); require at least one checkbox.
    if (formData.subjects.length === 0) {
      setSubjectsError(true);
      document.getElementById("contact-subject-0")?.focus();
      return;
    }
    // Phone is labeled (required), but the browser's required check only
    // blocks an empty box. Apply the shared phone rules before sending
    // anything or reporting a conversion.
    const phoneCheck = validatePhone(formData.parentPhone);
    if (!phoneCheck.ok) {
      setPhoneError(phoneCheck.message);
      document.getElementById("contact-parent-phone")?.focus();
      return;
    }
    setPhoneError(null);
    // Lessons are for students ages 6 and up. Check the date of birth before
    // sending anything or reporting a conversion.
    const ageCheck = validateMinimumAge(formData.dob);
    if (!ageCheck.ok) {
      setDobError(ageCheck.message);
      document.getElementById("contact-dob")?.focus();
      return;
    }
    setDobError(null);
    if (submitting) return;

    setSubmitting(true);
    setSubmitError(null);

    try {
      const attribution = getLeadAttribution(posthog.get_distinct_id());
      const res = await fetch("/api/contact", {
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
          document.getElementById("contact-dob")?.focus();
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
          form: "contact",
          lead_id: result.leadId,
          ...posthogAttributionProperties(attribution),
        });
        // Reported on confirmed acceptance rather than on button click:
        // a click-triggered conversion also counts visitors who failed
        // validation or errored out, who are not leads.
        reportConversion("contact");
        reportLead("contact");
      }
      router.push("/thank-you");
    } catch (err) {
      console.error("Contact form submit error:", err);
      setSubmitError(
        "Something went wrong sending your message. Please try again or email info@wynwoodschoolofmusic.com."
      );
      setSubmitting(false);
    }
  }

  const inputClass =
    "w-full bg-white border border-gray-300 text-wsm-dark font-body text-sm py-2 px-3 focus:outline-none focus:border-wsm-accent transition-colors";
  const labelClass = "block font-body text-white text-sm font-semibold mb-1";
  const requiredBadge = (
    <span className="text-wsm-gray-dark text-xs font-normal ml-1">(required)</span>
  );

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Student Name */}
      <fieldset className="min-w-0 border-0 p-0 m-0">
        <legend className={labelClass}>Student Name</legend>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
          <div>
            <label
              htmlFor="contact-student-first-name"
              className="block font-body text-wsm-gray text-xs mb-1"
            >
              First Name {requiredBadge}
            </label>
            <input
              id="contact-student-first-name"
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
              htmlFor="contact-student-last-name"
              className="block font-body text-wsm-gray text-xs mb-1"
            >
              Last Name {requiredBadge}
            </label>
            <input
              id="contact-student-last-name"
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
        <label htmlFor="contact-dob" className={labelClass}>
          Student&apos;s Date of Birth {requiredBadge}
        </label>
        <p className="font-body text-wsm-gray-dark text-xs mb-2">
          Students must be 6 or older.
        </p>
        <input
          id="contact-dob"
          type="date"
          name="dob"
          autoComplete="bday"
          required
          value={formData.dob}
          onChange={handleChange}
          aria-invalid={dobError ? true : undefined}
          aria-describedby={dobError ? "contact-dob-error" : undefined}
          className={`${inputClass} max-w-[200px]`}
        />
        {dobError && (
          <p
            id="contact-dob-error"
            className="font-body text-red-300 text-sm mt-2"
            role="alert"
          >
            {dobError}
          </p>
        )}
      </div>

      {/* Lesson Type */}
      <fieldset className="min-w-0 border-0 p-0 m-0">
        <legend className={labelClass}>
          Private lessons or a band program? {requiredBadge}
        </legend>
        <p className="font-body text-wsm-gray-dark text-xs mb-3">
          Band programs require enrollment in private lessons.
        </p>
        <div className="space-y-2">
          <label className="flex items-center gap-3 cursor-pointer group">
            <input
              id="contact-lesson-type-private"
              type="radio"
              name="lessonType"
              value="Private Lessons"
              required
              checked={formData.lessonType === "Private Lessons"}
              onChange={handleChange}
              className="accent-wsm-accent"
            />
            <span className="font-body text-wsm-gray text-sm group-hover:text-white transition-colors">
              Private Lessons
            </span>
          </label>
          <label className="flex items-center gap-3 cursor-pointer group">
            <input
              id="contact-lesson-type-band"
              type="radio"
              name="lessonType"
              value="Band and Private Lesson"
              checked={formData.lessonType === "Band and Private Lesson"}
              onChange={handleChange}
              className="accent-wsm-accent"
            />
            <span className="font-body text-wsm-gray text-sm group-hover:text-white transition-colors">
              Band and Private Lesson
            </span>
          </label>
        </div>
      </fieldset>

      {/* Subjects */}
      <fieldset className="min-w-0 border-0 p-0 m-0">
        <legend className={labelClass}>Subject(s) {requiredBadge}</legend>
        <div
          className="mt-2 space-y-2"
          aria-describedby={subjectsError ? "contact-subjects-error" : undefined}
        >
          {subjects.map((subject, index) => (
            <label
              key={subject}
              htmlFor={"contact-subject-" + index}
              className="flex items-center gap-3 cursor-pointer group"
            >
              <input
                id={"contact-subject-" + index}
                type="checkbox"
                checked={formData.subjects.includes(subject)}
                onChange={() => handleSubjectToggle(subject)}
                aria-invalid={subjectsError || undefined}
                className="accent-wsm-accent"
              />
              <span className="font-body text-wsm-gray text-sm group-hover:text-white transition-colors">
                {subject}
              </span>
            </label>
          ))}
        </div>
        {subjectsError && (
          <p
            id="contact-subjects-error"
            className="font-body text-red-300 text-sm mt-2"
            role="alert"
          >
            Please select at least one subject.
          </p>
        )}
      </fieldset>

      {/* Experience */}
      <div>
        <label htmlFor="contact-experience" className={labelClass}>
          How many years of experience do you or your child have? {requiredBadge}
        </label>
        <input
          id="contact-experience"
          type="text"
          name="experience"
          required
          value={formData.experience}
          onChange={handleChange}
          className={`${inputClass} mt-2`}
        />
      </div>

      {/* Parent / Guardian Name */}
      <fieldset className="min-w-0 border-0 p-0 m-0">
        <legend className={labelClass}>Parent / Guardian Name</legend>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
          <div>
            <label
              htmlFor="contact-parent-first-name"
              className="block font-body text-wsm-gray text-xs mb-1"
            >
              First Name {requiredBadge}
            </label>
            <input
              id="contact-parent-first-name"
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
              htmlFor="contact-parent-last-name"
              className="block font-body text-wsm-gray text-xs mb-1"
            >
              Last Name {requiredBadge}
            </label>
            <input
              id="contact-parent-last-name"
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

      {/* Parent Phone */}
      <div>
        <label htmlFor="contact-parent-phone" className={labelClass}>
          Parent / Guardian Phone Number {requiredBadge}
        </label>
        <input
          id="contact-parent-phone"
          type="tel"
          name="parentPhone"
          autoComplete="tel"
          required
          value={formData.parentPhone}
          onChange={handleChange}
          aria-invalid={phoneError ? true : undefined}
          aria-describedby={phoneError ? "contact-parent-phone-error" : undefined}
          className={`${inputClass} mt-2`}
        />
        {phoneError && (
          <p
            id="contact-parent-phone-error"
            className="font-body text-red-300 text-sm mt-2"
            role="alert"
          >
            {phoneError}
          </p>
        )}
      </div>

      {/* Parent Email */}
      <div>
        <label htmlFor="contact-parent-email" className={labelClass}>
          Parent / Guardian Email {requiredBadge}
        </label>
        <input
          id="contact-parent-email"
          type="email"
          name="parentEmail"
          autoComplete="email"
          required
          value={formData.parentEmail}
          onChange={handleChange}
          className={`${inputClass} mt-2`}
        />
      </div>

      {/* How did you hear about us */}
      <div>
        <label htmlFor="contact-hear-about-us" className={labelClass}>
          How did you hear about us? {requiredBadge}
        </label>
        <p className="font-body text-wsm-gray-dark text-xs mb-2">
          Referred by a friend, Facebook, Instagram, Google, Print Advertising, Other
        </p>
        <input
          id="contact-hear-about-us"
          type="text"
          name="hearAboutUs"
          required
          value={formData.hearAboutUs}
          onChange={handleChange}
          className={inputClass}
        />
      </div>

      <HoneypotField value={guard.honeypot} onChange={guard.setHoneypot} />

      {/* Submit */}
      <div className="pt-4 text-center">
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
          {submitting ? "Sending…" : "Sign Up"}
        </button>
      </div>
    </form>
  );
}
