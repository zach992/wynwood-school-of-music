import "server-only";

import { createHash, sign } from "node:crypto";
import {
  normalizeEmail,
  normalizePhone,
} from "@/lib/google-data-normalization";

export { normalizeEmail, normalizePhone } from "@/lib/google-data-normalization";

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const INGEST_ENDPOINT = "https://datamanager.googleapis.com/v1/events:ingest";

type LeadIdentifiers = {
  email?: string;
  phone?: string;
  gclid?: string;
  gbraid?: string;
  wbraid?: string;
};

export type OfflineConversionEvent = LeadIdentifiers & {
  conversionActionId: string;
  eventTimestamp: string;
  transactionId: string;
};

type DataManagerResponse = {
  requestId?: string;
  fieldWarnings?: unknown[];
};

let cachedAccessToken: { value: string; expiresAt: number } | undefined;

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function buildUserIdentifiers(email?: string, phone?: string) {
  const identifiers: Array<{ emailAddress?: string; phoneNumber?: string }> = [];
  const normalizedEmail = normalizeEmail(email);
  const normalizedPhone = normalizePhone(phone);
  if (normalizedEmail) identifiers.push({ emailAddress: sha256Hex(normalizedEmail) });
  if (normalizedPhone) identifiers.push({ phoneNumber: sha256Hex(normalizedPhone) });
  return identifiers;
}

type ServiceAccount = {
  clientEmail: string;
  privateKey: string;
  projectId?: string;
};

let cachedServiceAccountToken:
  | { value: string; expiresAt: number; credentials: string }
  | undefined;

function serviceAccountEnv(): string | undefined {
  return process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim() || undefined;
}

function parseServiceAccount(raw: string): ServiceAccount {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // The JSON parser's own error can quote part of the input, so drop it.
    throw new Error(
      "GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON; expected the contents of a Google service account key file"
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(
      "GOOGLE_SERVICE_ACCOUNT_JSON must be a JSON object containing client_email and private_key"
    );
  }
  const key = parsed as Record<string, unknown>;
  if (
    typeof key.client_email !== "string" ||
    !key.client_email.trim() ||
    typeof key.private_key !== "string" ||
    !key.private_key.trim()
  ) {
    throw new Error(
      "GOOGLE_SERVICE_ACCOUNT_JSON must contain client_email and private_key"
    );
  }
  return {
    clientEmail: key.client_email.trim(),
    privateKey: key.private_key,
    projectId:
      typeof key.project_id === "string" && key.project_id.trim()
        ? key.project_id.trim()
        : undefined,
  };
}

function encodeJwtPart(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

async function getServiceAccountAccessToken(raw: string): Promise<string> {
  const account = parseServiceAccount(raw);
  if (
    cachedServiceAccountToken &&
    cachedServiceAccountToken.credentials === raw &&
    cachedServiceAccountToken.expiresAt > Date.now() + 5 * 60 * 1_000
  ) {
    return cachedServiceAccountToken.value;
  }

  const iat = Math.floor(Date.now() / 1_000);
  const unsigned = [
    encodeJwtPart({ alg: "RS256", typ: "JWT" }),
    encodeJwtPart({
      iss: account.clientEmail,
      scope: "https://www.googleapis.com/auth/datamanager",
      aud: TOKEN_ENDPOINT,
      iat,
      exp: iat + 3_600,
    }),
  ].join(".");

  let signature: string;
  try {
    signature = sign("RSA-SHA256", Buffer.from(unsigned), account.privateKey).toString(
      "base64url"
    );
  } catch {
    throw new Error(
      "GOOGLE_SERVICE_ACCOUNT_JSON contains an invalid RSA private_key"
    );
  }

  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion: `${unsigned}.${signature}`,
  });
  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store",
  });
  const payload = (await response.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
  } | null;
  if (
    !response.ok ||
    typeof payload?.access_token !== "string" ||
    !payload.access_token
  ) {
    const knownErrors = [
      "invalid_grant",
      "invalid_client",
      "invalid_request",
      "invalid_scope",
      "unauthorized_client",
      "unsupported_grant_type",
      "access_denied",
    ];
    const code =
      typeof payload?.error === "string" && knownErrors.includes(payload.error)
        ? payload.error
        : "unknown error";
    throw new Error(
      `Google service account token request failed (${response.status}): ${code}`
    );
  }
  const expiresIn =
    typeof payload.expires_in === "number" &&
    Number.isFinite(payload.expires_in) &&
    payload.expires_in > 0
      ? payload.expires_in
      : 3_600;
  cachedServiceAccountToken = {
    value: payload.access_token,
    expiresAt: Date.now() + expiresIn * 1_000,
    credentials: raw,
  };
  return cachedServiceAccountToken.value;
}

function getUserProject(): string {
  const raw = serviceAccountEnv();
  if (!raw) return requiredEnv("GOOGLE_DATA_MANAGER_PROJECT_ID");
  const configured = process.env.GOOGLE_DATA_MANAGER_PROJECT_ID?.trim();
  if (configured) return configured;
  const { projectId } = parseServiceAccount(raw);
  if (!projectId) {
    throw new Error(
      "GOOGLE_DATA_MANAGER_PROJECT_ID is not set and GOOGLE_SERVICE_ACCOUNT_JSON has no project_id"
    );
  }
  return projectId;
}

async function getAccessToken(): Promise<string> {
  const serviceAccount = serviceAccountEnv();
  if (serviceAccount) return getServiceAccountAccessToken(serviceAccount);
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 5 * 60 * 1_000) {
    return cachedAccessToken.value;
  }

  const body = new URLSearchParams({
    client_id: requiredEnv("GOOGLE_DATA_MANAGER_CLIENT_ID"),
    client_secret: requiredEnv("GOOGLE_DATA_MANAGER_CLIENT_SECRET"),
    refresh_token: requiredEnv("GOOGLE_DATA_MANAGER_REFRESH_TOKEN"),
    grant_type: "refresh_token",
  });

  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store",
  });
  const payload = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!response.ok || !payload.access_token) {
    throw new Error(
      `Google OAuth token refresh failed (${response.status}): ${
        payload.error_description || payload.error || "unknown error"
      }`
    );
  }
  cachedAccessToken = {
    value: payload.access_token,
    expiresAt: Date.now() + (payload.expires_in ?? 3_600) * 1_000,
  };
  return cachedAccessToken.value;
}

export async function ingestOfflineConversion(
  event: OfflineConversionEvent,
  options: { validateOnly?: boolean } = {}
): Promise<DataManagerResponse> {
  const accountId = requiredEnv("GOOGLE_ADS_CUSTOMER_ID").replace(/\D/g, "");
  const userIdentifiers = buildUserIdentifiers(event.email, event.phone);
  const adIdentifiers = Object.fromEntries(
    Object.entries({
      gclid: event.gclid?.trim(),
      gbraid: event.gbraid?.trim(),
      wbraid: event.wbraid?.trim(),
    }).filter(([, value]) => value)
  );

  if (Object.keys(adIdentifiers).length === 0 && userIdentifiers.length === 0) {
    throw new Error("Lead has no usable Google click ID, email, or phone identifier");
  }

  const accessToken = await getAccessToken();
  const body = {
    destinations: [
      {
        operatingAccount: { accountType: "GOOGLE_ADS", accountId },
        loginAccount: { accountType: "GOOGLE_ADS", accountId },
        productDestinationId: event.conversionActionId,
      },
    ],
    encoding: "HEX",
    validateOnly: options.validateOnly ?? false,
    events: [
      {
        eventTimestamp: new Date(event.eventTimestamp).toISOString(),
        transactionId: event.transactionId,
        eventSource: "WEB",
        ...(Object.keys(adIdentifiers).length ? { adIdentifiers } : {}),
        ...(userIdentifiers.length
          ? { userData: { userIdentifiers } }
          : {}),
      },
    ],
    // Consent is deliberately not asserted here. The site does not yet record
    // a per-lead ad_user_data/ad_personalization choice. Omitting this field is
    // more accurate than claiming consent we cannot prove.
  };

  const response = await fetch(INGEST_ENDPOINT, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      "x-goog-user-project": getUserProject(),
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const payload = (await response.json().catch(() => ({}))) as DataManagerResponse & {
    error?: { message?: string; status?: string };
  };
  if (!response.ok) {
    throw new Error(
      `Google Data Manager rejected the conversion (${response.status} ${
        payload.error?.status || "error"
      }): ${payload.error?.message || "unknown error"}`
    );
  }
  return payload;
}
