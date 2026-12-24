"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Invisible spam protection. Two layers, zero UX friction:
 *
 *   1. Honeypot — a hidden input named "website" that real users never see.
 *      Scripted bots fill every field they encounter.
 *   2. Time-to-submit — bots fill forms in milliseconds; humans take seconds.
 *      We stamp render time and reject submissions that come back too fast.
 *
 * Both checks must also be enforced server-side once the API routes exist
 * (see FORMS.md). Client-side checks are belt-and-suspenders.
 */

const MIN_HUMAN_FILL_MS = 1_500;

export function useFormGuard() {
  // Stamp the render time after mount so it's pure during render.
  // Use a sentinel of 0 until the effect fires; isLikelyBot treats 0 as "not yet ready".
  const renderedAtRef = useRef<number>(0);
  useEffect(() => {
    if (renderedAtRef.current === 0) {
      renderedAtRef.current = Date.now();
    }
  }, []);
  const [honeypot, setHoneypot] = useState("");

  /**
   * Why a submission would be dropped, or null if it looks human.
   *   "honeypot" — hidden field filled; callers keep dropping these silently.
   *   "too-fast" — submitted within MIN_HUMAN_FILL_MS of render (or before the
   *                mount effect ran); callers show a "try again" message so a
   *                real visitor doesn't think a dropped submit went through.
   */
  function botReason(): "honeypot" | "too-fast" | null {
    if (honeypot !== "") return "honeypot";
    if (renderedAtRef.current === 0) return "too-fast"; // effect hasn't run; treat as too fast
    if (Date.now() - renderedAtRef.current < MIN_HUMAN_FILL_MS) return "too-fast";
    return null;
  }

  function isLikelyBot() {
    return botReason() !== null;
  }

  function payload() {
    return {
      website: honeypot,
      // A client-measured duration, not a timestamp. Sending an absolute
      // browser timestamp for the server to diff against its own clock
      // silently discarded visitors whose device clock ran ahead. See
      // checkSpamGuard in src/lib/form-utils.ts.
      _elapsedMs:
        renderedAtRef.current === 0 ? 0 : Date.now() - renderedAtRef.current,
    };
  }

  return {
    honeypot,
    setHoneypot,
    isLikelyBot,
    botReason,
    payload,
  };
}

interface HoneypotFieldProps {
  value: string;
  onChange: (value: string) => void;
}

export function HoneypotField({ value, onChange }: HoneypotFieldProps) {
  return (
    <div
      aria-hidden="true"
      className="absolute left-[-9999px] top-auto w-px h-px overflow-hidden"
    >
      <label htmlFor="website-url-confirm">
        Leave this field blank
        <input
          id="website-url-confirm"
          type="text"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
    </div>
  );
}
