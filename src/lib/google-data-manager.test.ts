import test, { afterEach, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import {
  ingestOfflineConversion,
  type OfflineConversionEvent,
} from "@/lib/google-data-manager";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const publicKey = createPublicKey(privateKey);
const clientEmail = "test@example-project.iam.gserviceaccount.com";

const event: OfflineConversionEvent = {
  conversionActionId: "7768102454",
  eventTimestamp: "2026-12-31T12:00:00Z",
  transactionId: "test-lead:qualified",
  gclid: "test-gclid",
};

const ENV_NAMES = [
  "GOOGLE_SERVICE_ACCOUNT_JSON",
  "GOOGLE_DATA_MANAGER_PROJECT_ID",
  "GOOGLE_DATA_MANAGER_CLIENT_ID",
  "GOOGLE_DATA_MANAGER_CLIENT_SECRET",
  "GOOGLE_DATA_MANAGER_REFRESH_TOKEN",
  "GOOGLE_ADS_CUSTOMER_ID",
];
const originalEnv = Object.fromEntries(ENV_NAMES.map((name) => [name, process.env[name]]));
const originalFetch = globalThis.fetch;

type Call = { url: string; init: RequestInit };
let calls: Call[];
let tokenCount = 0;
let scenario = 0;
let tokenFailure = false;
let now = Date.now();

function serviceAccount(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: "service_account",
    project_id: "key-project",
    client_email: clientEmail,
    private_key: privatePem,
    scenario,
    ...overrides,
  });
}

function setLegacyCredentials() {
  process.env.GOOGLE_DATA_MANAGER_CLIENT_ID = "legacy-client";
  process.env.GOOGLE_DATA_MANAGER_CLIENT_SECRET = "legacy-secret";
  process.env.GOOGLE_DATA_MANAGER_REFRESH_TOKEN = "legacy-refresh";
  process.env.GOOGLE_DATA_MANAGER_PROJECT_ID = "legacy-project";
}

const tokenCalls = () => calls.filter((call) => call.url === "https://oauth2.googleapis.com/token");
const ingestCalls = () =>
  calls.filter((call) => call.url === "https://datamanager.googleapis.com/v1/events:ingest");
const form = (call: Call) => new URLSearchParams(String(call.init.body));
const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

function assertSafeError(error: unknown): boolean {
  assert.ok(error instanceof Error);
  const text = `${error.message} ${error.stack ?? ""} ${String(error.cause ?? "")}`;
  assert.match(error.message, /GOOGLE_SERVICE_ACCOUNT_JSON|Google service account/);
  assert.ok(!text.includes("SENSITIVE_TEST_MARKER"));
  assert.ok(!text.includes(privatePem));
  return true;
}

beforeEach(() => {
  for (const name of ENV_NAMES) delete process.env[name];
  process.env.GOOGLE_ADS_CUSTOMER_ID = "2525579805";
  scenario += 1;
  now += 2 * 60 * 60 * 1_000;
  mock.method(Date, "now", () => now);
  calls = [];
  tokenFailure = false;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (url === "https://oauth2.googleapis.com/token") {
      if (tokenFailure) {
        return Response.json(
          { error: "invalid_grant", error_description: "SENSITIVE_TEST_MARKER" },
          { status: 400 }
        );
      }
      tokenCount += 1;
      return Response.json({ access_token: `token-${tokenCount}`, expires_in: 3600 });
    }
    if (url === "https://datamanager.googleapis.com/v1/events:ingest") {
      return Response.json({ requestId: "test-request" });
    }
    throw new Error(`Unexpected request: ${url}`);
  };
});

afterEach(() => {
  mock.restoreAll();
  globalThis.fetch = originalFetch;
  for (const name of ENV_NAMES) {
    const value = originalEnv[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

test("service account signs a JWT and takes precedence over the refresh token", async () => {
  setLegacyCredentials();
  delete process.env.GOOGLE_DATA_MANAGER_PROJECT_ID;
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = serviceAccount();

  await ingestOfflineConversion(event, { validateOnly: true });

  assert.equal(tokenCalls().length, 1);
  const body = form(tokenCalls()[0]);
  assert.equal(body.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
  const parts = (body.get("assertion") ?? "").split(".");
  assert.equal(parts.length, 3);
  assert.deepEqual(decode(parts[0]), { alg: "RS256", typ: "JWT" });
  const iat = Math.floor(now / 1000);
  assert.deepEqual(decode(parts[1]), {
    iss: clientEmail,
    scope: "https://www.googleapis.com/auth/datamanager",
    aud: "https://oauth2.googleapis.com/token",
    iat,
    exp: iat + 3600,
  });
  assert.ok(
    verify(
      "RSA-SHA256",
      Buffer.from(`${parts[0]}.${parts[1]}`),
      publicKey,
      Buffer.from(parts[2], "base64url")
    )
  );

  assert.equal(ingestCalls().length, 1);
  const headers = new Headers(ingestCalls()[0].init.headers);
  assert.equal(headers.get("authorization"), `Bearer token-${tokenCount}`);
  assert.equal(headers.get("x-goog-user-project"), "key-project");
  assert.equal(JSON.parse(String(ingestCalls()[0].init.body)).validateOnly, true);
});

test("service account uses the configured project and caches its token until near expiry", async () => {
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = serviceAccount();
  process.env.GOOGLE_DATA_MANAGER_PROJECT_ID = "configured-project";

  await ingestOfflineConversion(event, { validateOnly: true });
  now += 54 * 60 * 1_000;
  await ingestOfflineConversion(event, { validateOnly: true });
  assert.equal(tokenCalls().length, 1);
  for (const call of ingestCalls()) {
    assert.equal(new Headers(call.init.headers).get("x-goog-user-project"), "configured-project");
  }

  now += 2 * 60 * 1_000;
  await ingestOfflineConversion(event, { validateOnly: true });
  assert.equal(tokenCalls().length, 2);

  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = serviceAccount({
    client_email: "other@example-project.iam.gserviceaccount.com",
  });
  await ingestOfflineConversion(event, { validateOnly: true });
  assert.equal(tokenCalls().length, 3);
});

test("invalid service account configuration fails without leaking key material", async () => {
  setLegacyCredentials();
  const invalid = [
    "SENSITIVE_TEST_MARKER",
    '{"private_key":"SENSITIVE_TEST_MARKER"',
    "null",
    "[]",
    JSON.stringify({ client_email: clientEmail, private_key: { value: "SENSITIVE_TEST_MARKER" } }),
    serviceAccount({ private_key: "SENSITIVE_TEST_MARKER" }),
  ];
  for (const value of invalid) {
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = value;
    await assert.rejects(ingestOfflineConversion(event, { validateOnly: true }), assertSafeError);
  }

  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = serviceAccount({ project_id: undefined });
  delete process.env.GOOGLE_DATA_MANAGER_PROJECT_ID;
  await assert.rejects(
    ingestOfflineConversion(event, { validateOnly: true }),
    /GOOGLE_DATA_MANAGER_PROJECT_ID is not set/
  );
  assert.equal(ingestCalls().length, 0);
});

test("service account token errors are sanitized and retried on the next upload", async () => {
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = serviceAccount();
  tokenFailure = true;
  await assert.rejects(
    ingestOfflineConversion(event, { validateOnly: true }),
    (error: unknown) => {
      assertSafeError(error);
      assert.match((error as Error).message, /400.*invalid_grant/);
      return true;
    }
  );
  assert.equal(ingestCalls().length, 0);

  tokenFailure = false;
  await ingestOfflineConversion(event, { validateOnly: true });
  assert.equal(tokenCalls().length, 2);
  assert.equal(ingestCalls().length, 1);
});

test("unset or empty service account uses the existing refresh-token flow", async () => {
  setLegacyCredentials();
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = serviceAccount();
  await ingestOfflineConversion(event, { validateOnly: true });

  delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  await ingestOfflineConversion(event, { validateOnly: true });
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = "";
  await ingestOfflineConversion(event, { validateOnly: true });

  assert.equal(tokenCalls().length, 2);
  assert.deepEqual(Object.fromEntries(form(tokenCalls()[1])), {
    client_id: "legacy-client",
    client_secret: "legacy-secret",
    refresh_token: "legacy-refresh",
    grant_type: "refresh_token",
  });
  const legacyHeaders = new Headers(ingestCalls()[1].init.headers);
  assert.equal(legacyHeaders.get("authorization"), `Bearer token-${tokenCount}`);
  assert.equal(legacyHeaders.get("x-goog-user-project"), "legacy-project");
});
