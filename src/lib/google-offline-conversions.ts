import "server-only";

import { airtableList, airtableUpdate, type AirtableRecord } from "@/lib/airtable";
import { ingestOfflineConversion } from "@/lib/google-data-manager";
import { leadTableName } from "@/lib/lead-table";
import { getConversionValue, type ConversionValue } from "@/lib/conversion-value";

function leadTables(): string[] {
  return [leadTableName()];
}
const FIELDS = [
  "Lead ID",
  "Parent Email",
  "Parent Phone",
  "GCLID",
  "GBRAID",
  "WBRAID",
  "Final Outcome",
  "Finalized At",
  "Submitted",
  "Student DOB",
  "Google Enrolled Student Uploaded At",
  "Google Ads Upload Error",
] as const;

type Stage = "enrolled";

type UploadSummary = {
  scanned: number;
  uploaded: number;
  validated: number;
  skipped: number;
  failed: number;
};

function stringField(record: AirtableRecord, name: string): string | undefined {
  const value = record.fields[name];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function eventTimestamp(record: AirtableRecord): string {
  for (const field of ["Finalized At", "Submitted"]) {
    const value = stringField(record, field);
    if (value && Number.isFinite(Date.parse(value))) return value;
  }
  throw new Error(`Lead ${record.id} has no valid conversion timestamp`);
}

// Enrollment value is based on age at the original submission, not at upload
// time. With no usable date of birth or submission date, Google's default
// applies.
function enrollmentValue(record: AirtableRecord): ConversionValue | undefined {
  const submitted = stringField(record, "Submitted");
  if (!submitted) return undefined;
  return getConversionValue(
    "enrolled",
    { dob: record.fields["Student DOB"] },
    new Date(submitted)
  );
}

function errorMessage(stage: Stage, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `${stage}: ${message}`;
}

function retryTimestamp(record: AirtableRecord): number {
  const diagnostic = stringField(record, "Google Ads Upload Error");
  if (!diagnostic) return 0;
  const timestamp = diagnostic.split(" — ", 1)[0];
  const parsed = Date.parse(timestamp);
  return Number.isFinite(parsed) ? parsed : 0;
}

function submittedTimestamp(record: AirtableRecord): number {
  const submitted = stringField(record, "Submitted") ?? record.createdTime;
  const parsed = submitted ? Date.parse(submitted) : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

function prioritizePendingRecords(records: AirtableRecord[]): AirtableRecord[] {
  return records.sort((left, right) => {
    const leftHasError = Boolean(stringField(left, "Google Ads Upload Error"));
    const rightHasError = Boolean(stringField(right, "Google Ads Upload Error"));

    // Never let retries block a lead that has not had its first attempt yet.
    if (leftHasError !== rightHasError) return leftHasError ? 1 : -1;
    // Retried failures receive a fresh ISO timestamp, so oldest-first ordering
    // rotates every failed record through a bounded daily workload.
    if (leftHasError) return retryTimestamp(left) - retryTimestamp(right);
    // A status-write outage leaves no diagnostic behind. Newest-first ordering
    // prevents old uncheckpointed rows from permanently blocking newer leads;
    // after recovery, successful checkpoints drain the remaining backlog.
    return submittedTimestamp(right) - submittedTimestamp(left);
  });
}

async function uploadStage(
  table: string,
  record: AirtableRecord,
  stage: Stage,
  validateOnly: boolean
) {
  const leadId = stringField(record, "Lead ID");
  if (!leadId) throw new Error(`Lead ${record.id} has no Lead ID`);

  const conversionActionId = process.env.GOOGLE_ADS_ENROLLED_STUDENT_ACTION_ID;
  if (!conversionActionId) {
    throw new Error("GOOGLE_ADS_ENROLLED_STUDENT_ACTION_ID is not set");
  }

  const conversionValue = enrollmentValue(record);
  const response = await ingestOfflineConversion(
    {
      conversionActionId,
      eventTimestamp: eventTimestamp(record),
      transactionId: `${leadId}:enrolled`,
      email: stringField(record, "Parent Email"),
      phone: stringField(record, "Parent Phone"),
      gclid: stringField(record, "GCLID"),
      gbraid: stringField(record, "GBRAID"),
      wbraid: stringField(record, "WBRAID"),
      ...(conversionValue
        ? { conversionValue: conversionValue.value, currency: conversionValue.currency }
        : {}),
    },
    { validateOnly }
  );

  if (response.fieldWarnings?.length) {
    console.warn("Google Data Manager accepted a conversion with field warnings", {
      table,
      recordId: record.id,
      stage,
      requestId: response.requestId,
      warningCount: response.fieldWarnings.length,
    });
  }
}

export async function syncOfflineConversions(options: {
  validateOnly?: boolean;
  maxRecordsPerTable?: number;
} = {}): Promise<UploadSummary> {
  const validateOnly = options.validateOnly ?? false;
  const summary: UploadSummary = {
    scanned: 0,
    uploaded: 0,
    validated: 0,
    skipped: 0,
    failed: 0,
  };

  for (const table of new Set(leadTables())) {
    // Only post-deployment leads have a Lead ID. Requiring it prevents an
    // accidental historical backfill and gives every event a stable key.
    let pendingRecords: AirtableRecord[];
    try {
      pendingRecords = await airtableList(table, {
        fields: [...FIELDS],
        filterByFormula:
          "AND(NOT({Lead ID}=BLANK()),{Final Outcome}='Enrolled',{Google Enrolled Student Uploaded At}=BLANK())",
      });
    } catch (error) {
      summary.failed += 1;
      console.error("Could not list pending Google Ads conversions from Airtable", {
        table,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    const maxRecords = Math.max(0, options.maxRecordsPerTable ?? 100);
    const records = prioritizePendingRecords(pendingRecords);
    let attemptedRecords = 0;

    for (const record of records) {
      if (attemptedRecords >= maxRecords) break;
      attemptedRecords += 1;
      summary.scanned += 1;
      const outcome = stringField(record, "Final Outcome");
      if (outcome !== "Enrolled" || record.fields["Google Enrolled Student Uploaded At"]) {
        summary.skipped += 1;
        continue;
      }
      const stages: Stage[] = ["enrolled"];

      const errors: string[] = [];
      const uploadedStages: Stage[] = [];
      for (const stage of stages) {
        try {
          await uploadStage(table, record, stage, validateOnly);
          if (validateOnly) summary.validated += 1;
          else {
            summary.uploaded += 1;
            uploadedStages.push(stage);
          }
        } catch (error) {
          summary.failed += 1;
          errors.push(errorMessage(stage, error));
          console.error("Offline conversion upload failed", {
            table,
            recordId: record.id,
            stage,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      if (!validateOnly) {
        try {
          const uploadedAt = new Date().toISOString();
          const statusFields: Record<string, string | null> = {
            "Google Ads Upload Error": errors.length
              ? `${uploadedAt} — ${errors.join(" | ")}`.slice(0, 10_000)
              : null,
          };
          if (uploadedStages.length > 0) {
            statusFields["Google Enrolled Student Uploaded At"] = uploadedAt;
          }

          // Persist all successful stage timestamps and the combined diagnostic
          // atomically. If this PATCH fails, no timestamp advances, so the
          // stable transaction IDs make the whole record safe to retry.
          await airtableUpdate(
            table,
            record.id,
            statusFields,
            { preserveNullFields: true }
          );
        } catch (airtableError) {
          summary.failed += 1;
          // Keep processing other leads even when the diagnostic write is the
          // part that failed. Reporting it in the summary makes the endpoint
          // and Railway worker fail while stable transaction IDs keep retries
          // safe.
          console.error("Could not update Google Ads status in Airtable", {
            table,
            recordId: record.id,
            error:
              airtableError instanceof Error
                ? airtableError.message
              : String(airtableError),
          });
        }
      }
    }
  }

  return summary;
}
