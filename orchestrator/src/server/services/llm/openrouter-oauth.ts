import { createHash, randomBytes } from "node:crypto";
import {
  badRequest,
  forbidden,
  serviceUnavailable,
  upstreamError,
} from "@infra/errors";

const AUTH_URL = "https://openrouter.ai/auth";
const KEY_EXCHANGE_URL = "https://openrouter.ai/api/v1/auth/keys";
// OpenRouter codes expire after 10 minutes; the pending flow needs no longer.
const FLOW_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_FLOWS = 1000;
const MAX_PENDING_FLOWS_PER_USER = 5;
export const OPENROUTER_OAUTH_CALLBACK_PATH = "/oauth/openrouter/callback";

type PendingFlow = {
  codeVerifier: string;
  userId: string;
  returnTo: string;
  expiresAt: number;
};

// shortcut: flows live in this process's memory, so a restart mid-flow means
// "Connect" again; move to the database if the app ever runs more than one process.
const pendingFlows = new Map<string, PendingFlow>();

function dropExpired(now: number): void {
  for (const [state, flow] of pendingFlows) {
    if (flow.expiresAt <= now) pendingFlows.delete(state);
  }
}

function parseOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw badRequest("Invalid app origin");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw badRequest("Invalid app origin");
  }
  return url.origin;
}

/** Only paths inside this app, so the callback can never send the user elsewhere. */
function safeReturnTo(value: string | null | undefined): string {
  if (!value?.startsWith("/") || value.startsWith("//")) return "/settings";
  const origin = "https://jobops.invalid";
  try {
    const target = new URL(value, origin);
    if (target.origin === origin && !target.pathname.startsWith("//")) {
      return `${target.pathname}${target.search}${target.hash}`;
    }
  } catch {
    // Fall back to Settings when the destination cannot be parsed.
  }
  return "/settings";
}

export async function startOpenRouterOAuth(input: {
  userId: string;
  origin: string;
  returnTo?: string | null;
}): Promise<{ authUrl: string }> {
  const callbackOrigin = parseOrigin(input.origin);
  const now = Date.now();
  dropExpired(now);
  let userFlows = 0;
  for (const flow of pendingFlows.values()) {
    if (flow.userId === input.userId) userFlows += 1;
  }
  // Turn the newcomer away rather than evicting flows already in progress.
  if (
    pendingFlows.size >= MAX_PENDING_FLOWS ||
    userFlows >= MAX_PENDING_FLOWS_PER_USER
  ) {
    throw serviceUnavailable(
      "Too many OpenRouter connections in progress, try again shortly",
    );
  }
  const state = randomBytes(24).toString("base64url");
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  pendingFlows.set(state, {
    codeVerifier,
    userId: input.userId,
    returnTo: safeReturnTo(input.returnTo),
    expiresAt: now + FLOW_TTL_MS,
  });

  const authUrl = new URL(AUTH_URL);
  authUrl.searchParams.set(
    "callback_url",
    `${callbackOrigin}${OPENROUTER_OAUTH_CALLBACK_PATH}`,
  );
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("key_label", "JobOps");
  return { authUrl: authUrl.toString() };
}

export async function completeOpenRouterOAuth(input: {
  userId: string;
  code: string;
  state: string;
}): Promise<{ key: string; returnTo: string }> {
  dropExpired(Date.now());
  const flow = pendingFlows.get(input.state);
  // A flow is single-use and belongs to the user who started it.
  if (!flow || flow.userId !== input.userId) {
    throw forbidden(
      "This OpenRouter connection link is no longer valid. Start again.",
    );
  }
  pendingFlows.delete(input.state);

  const response = await fetch(KEY_EXCHANGE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code: input.code,
      code_verifier: flow.codeVerifier,
      code_challenge_method: "S256",
    }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  const body = (await response?.json().catch(() => null)) as {
    key?: unknown;
  } | null;
  if (!response?.ok || typeof body?.key !== "string" || !body.key) {
    throw upstreamError(
      `OpenRouter did not issue an API key (${response?.status ?? "no response"}). Start again.`,
    );
  }
  return { key: body.key, returnTo: flow.returnTo };
}

export function __resetOpenRouterOAuthForTests(): void {
  pendingFlows.clear();
}
