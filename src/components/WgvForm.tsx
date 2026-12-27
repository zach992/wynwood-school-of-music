"use client";

import { useState } from "react";
import posthog from "posthog-js";
import { reportLead } from "@/lib/meta-pixel";
import { HoneypotField, useFormGuard } from "./FormGuard";
import { phoneErrorFromResponse, validatePhone } from "@/lib/phone";
import { dobErrorFromResponse, validateMinimumAge } from "@/lib/age";

const instruments = ["Guitar", "Bass", "Ukulele"];

const experienceLevels = [
  "Beginner (Less than 1 Year)",
  "Intermediate (1-3 years)",
  "Advanced (4+ Years)",
];

export default function WgvForm() {
  const guard = useFormGuard();
  const [formData, setFormData] = useState({
    firstName: "",
    lastName: "",
    phone: "",
    email: "",
    dob: "",
    instruments: [] as string[],
    experience: "",
    notes: "",
  });
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [dobError, setDobError] = useState<string | null>(null);

  function handleChange(
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) {
    const { name, value } = e.target;
    if (name === "phone") setPhoneError(null);
    if (name === "dob") setDobError(null);
    setFormData((prev) => ({ ...prev, [name]: value }));
  }

  function toggleInstrument(value: string) {
    setFormData((prev) => ({
      ...prev,
      instruments: prev.instruments.includes(value)
        ? prev.instruments.filter((v) => v !== value)
        : [...prev.instruments, value],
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
    // Phone is labeled (required), but the browser's required check only
    // blocks an empty box. Apply the shared phone rules before sending
    // anything or reporting a conversion.
    const phoneCheck = validatePhone(formData.phone);
    if (!phoneCheck.ok) {
      setPhoneError(phoneCheck.message);
      document.getElementById("wgv-phone")?.focus();
      return;
    }
    setPhoneError(null);
    // Lessons are for ages 6 and up. Check the date of birth before
    // sending anything or reporting a conversion.
    const ageCheck = validateMinimumAge(formData.dob);
    if (!ageCheck.ok) {
      setDobError(ageCheck.message);
      document.getElementById("wgv-dob")?.focus();
      return;
    }
    setDobError(null);
    if (submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/wgv", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...formData, ...guard.payload() }),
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
          document.getElementById("wgv-dob")?.focus();
          setSubmitting(false);
          return;
        }
        throw new Error(`Submission failed (${res.status})`);
      }
      // A 200 alone does not mean the lead was stored: the API returns a bare
      // 200 when the spam guard discards a submission, deliberately telling a
      // bot nothing. Only the explicit accepted flag means a real lead landed,
      // so only that reports a conversion. See src/lib/form-utils.ts.
      const accepted = await res
        .json()
        .then((d: { accepted?: boolean } | null) => d?.accepted === true)
        .catch(() => false);
      if (accepted) {
        posthog.capture("form_submitted", { form: "wgv" });
        // Reported on confirmed acceptance rather than on button click:
        // a click-triggered event also counts visitors who failed
        // validation or errored out, who are not leads.
        reportLead("wgv");
      }
      setSubmitted(true);
    } catch (err) {
      console.error("WGV form submit error:", err);
      setSubmitError(
        "Something went wrong sending your signup. Please try again or email info@wynwoodschoolofmusic.com."
      );
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <div className="text-center py-12">
        <h3 className="font-heading text-2xl uppercase font-black text-white mb-4">
          Thank You!
        </h3>
        <p className="font-body text-wsm-gray">
          We&apos;ll be in touch within 24 hours to schedule your free lesson.
        </p>
      </div>
    );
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
      {/* Name */}
      <div>
        <p className={labelClass}>Name</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
          <div>
            <label className="block font-body text-wsm-gray text-xs mb-1">
              First Name {requiredBadge}
            </label>
            <input
              type="text"
              name="firstName"
              required
              value={formData.firstName}
              onChange={handleChange}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block font-body text-wsm-gray text-xs mb-1">
              Last Name {requiredBadge}
            </label>
            <input
              type="text"
              name="lastName"
              required
              value={formData.lastName}
              onChange={handleChange}
              className={inputClass}
            />
          </div>
        </div>
      </div>

      {/* Phone */}
      <div>
        <label className={labelClass}>
          Phone Number {requiredBadge}
        </label>
        <input
          id="wgv-phone"
          type="tel"
          name="phone"
          required
          value={formData.phone}
          onChange={handleChange}
          aria-invalid={phoneError ? true : undefined}
          aria-describedby={phoneError ? "wgv-phone-error" : undefined}
          className={`${inputClass} mt-2`}
        />
        {phoneError && (
          <p
            id="wgv-phone-error"
            className="font-body text-red-300 text-sm mt-2"
            role="alert"
          >
            {phoneError}
          </p>
        )}
      </div>

      {/* Email */}
      <div>
        <label className={labelClass}>
          Email {requiredBadge}
        </label>
        <input
          type="email"
          name="email"
          required
          value={formData.email}
          onChange={handleChange}
          className={`${inputClass} mt-2`}
        />
      </div>

      {/* DOB */}
      <div>
        <label className={labelClass}>
          Date of Birth {requiredBadge}
        </label>
        <input
          id="wgv-dob"
          type="date"
          name="dob"
          required
          value={formData.dob}
          onChange={handleChange}
          className={`${inputClass} max-w-[200px] mt-2`}
          aria-invalid={dobError ? true : undefined}
          aria-describedby={dobError ? "wgv-dob-error" : undefined}
        />
        {dobError && (
          <p
            id="wgv-dob-error"
            className="font-body text-red-300 text-sm mt-2"
            role="alert"
          >
            {dobError}
          </p>
        )}
      </div>

      {/* Instruments */}
      <div>
        <p className={labelClass}>
          Which instrument would you like to begin lessons on? {requiredBadge}
        </p>
        <div className="space-y-2 mt-2">
          {instruments.map((inst) => (
            <label
              key={inst}
              className="flex items-center gap-3 cursor-pointer group"
            >
              <input
                type="checkbox"
                checked={formData.instruments.includes(inst)}
                onChange={() => toggleInstrument(inst)}
                className="accent-wsm-accent"
              />
              <span className="font-body text-wsm-gray text-sm group-hover:text-white transition-colors">
                {inst}
              </span>
            </label>
          ))}
        </div>
      </div>

      {/* Experience */}
      <div>
        <p className={labelClass}>
          What is your current level of experience on that instrument?{" "}
          {requiredBadge}
        </p>
        <div className="space-y-2 mt-2">
          {experienceLevels.map((level) => (
            <label
              key={level}
              className="flex items-center gap-3 cursor-pointer group"
            >
              <input
                type="radio"
                name="experience"
                value={level}
                required
                checked={formData.experience === level}
                onChange={handleChange}
                className="accent-wsm-accent"
              />
              <span className="font-body text-wsm-gray text-sm group-hover:text-white transition-colors">
                {level}
              </span>
            </label>
          ))}
        </div>
      </div>

      {/* Notes (textarea) */}
      <div>
        <label className={labelClass}>
          Any questions or additional information you would like to provide?
        </label>
        <textarea
          name="notes"
          rows={4}
          value={formData.notes}
          onChange={handleChange}
          className={`${inputClass} mt-2 resize-y`}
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
          {submitting ? "Submitting…" : "Submit"}
        </button>
      </div>
    </form>
  );
}
