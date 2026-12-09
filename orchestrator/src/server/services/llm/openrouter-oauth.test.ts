import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetOpenRouterOAuthForTests,
  completeOpenRouterOAuth,
  startOpenRouterOAuth,
} from "./openrouter-oauth";

const okExchange = () =>
  new Response(JSON.stringify({ key: "sk-or-v1-user-key" }), { status: 200 });

describe("OpenRouter OAuth (PKCE)", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    __resetOpenRouterOAuthForTests();
    fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(okExchange());
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it("builds an S256 auth URL whose challenge matches the verifier sent on exchange", async () => {
    const { authUrl } = await startOpenRouterOAuth({
      userId: "u1",
      origin: "https://jobs.example.com/some/page",
      returnTo: "/onboarding",
    });
    const url = new URL(authUrl);
    expect(url.origin + url.pathname).toBe("https://openrouter.ai/auth");
    expect(url.searchParams.get("callback_url")).toBe(
      "https://jobs.example.com/oauth/openrouter/callback",
    );
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    const state = url.searchParams.get("state") ?? "";

    const result = await completeOpenRouterOAuth({
      userId: "u1",
      code: "auth-code",
      state,
    });
    expect(result).toEqual({
      key: "sk-or-v1-user-key",
      returnTo: "/onboarding",
    });

    const [exchangeUrl, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(exchangeUrl).toBe("https://openrouter.ai/api/v1/auth/keys");
    const body = JSON.parse(String(init.body));
    expect(body.code).toBe("auth-code");
    const expectedChallenge = createHash("sha256")
      .update(body.code_verifier)
      .digest("base64url");
    expect(url.searchParams.get("code_challenge")).toBe(expectedChallenge);
  });

  it("rejects another user's flow and a reused state", async () => {
    const { authUrl } = await startOpenRouterOAuth({
      userId: "u1",
      origin: "https://jobs.example.com",
    });
    const state = new URL(authUrl).searchParams.get("state") ?? "";

    await expect(
      completeOpenRouterOAuth({ userId: "u2", code: "c", state }),
    ).rejects.toMatchObject({ status: 403 });
    await completeOpenRouterOAuth({ userId: "u1", code: "c", state });
    await expect(
      completeOpenRouterOAuth({ userId: "u1", code: "c", state }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("keeps returnTo inside the app and rejects non-http origins", async () => {
    const { authUrl } = await startOpenRouterOAuth({
      userId: "u1",
      origin: "https://jobs.example.com",
      returnTo: "//evil.example",
    });
    const state = new URL(authUrl).searchParams.get("state") ?? "";
    await expect(
      completeOpenRouterOAuth({ userId: "u1", code: "c", state }),
    ).resolves.toMatchObject({ returnTo: "/settings" });

    await expect(
      startOpenRouterOAuth({ userId: "u1", origin: "javascript:alert(1)" }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("reports a failed key exchange", async () => {
    fetchSpy.mockResolvedValue(
      new Response(JSON.stringify({ error: "Invalid code" }), { status: 403 }),
    );
    const { authUrl } = await startOpenRouterOAuth({
      userId: "u1",
      origin: "https://jobs.example.com",
    });
    const state = new URL(authUrl).searchParams.get("state") ?? "";
    await expect(
      completeOpenRouterOAuth({ userId: "u1", code: "c", state }),
    ).rejects.toMatchObject({ status: 502 });
  });
});
