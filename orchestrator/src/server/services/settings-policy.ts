import { getTenantId, getUserId, isSystemAdmin } from "@infra/request-context";
import { getJobOpsAppConfig } from "@server/config/app-mode";
import { db, schema } from "@server/db";
import { getSetting } from "@server/repositories/settings";
import { getCurrentAccountEntitlements } from "@server/services/account-entitlements";
import {
  type SettingEditPolicy,
  settingsRegistry,
} from "@shared/settings-registry";
import type { UpdateSettingsInput } from "@shared/settings-schema";
import { and, eq } from "drizzle-orm";

type SettingKey = keyof typeof settingsRegistry;

export const LLM_SETTING_KEYS: Array<keyof UpdateSettingsInput> = [
  "model",
  "modelScorer",
  "modelTailoring",
  "modelProjectSelection",
  "llmProvider",
  "llmOpenRouterAuth",
  "llmBaseUrl",
  "llmApiKey",
  "llmOpenRouterOAuthKey",
  "llmPurposeOverrides",
  "llmPurposeApiKeys",
];
const llmSettingKeys = new Set<string>(LLM_SETTING_KEYS);

async function isTenantOwner(): Promise<boolean> {
  const tenantId = getTenantId();
  const userId = getUserId();
  if (!tenantId || !userId) return false;
  const [membership] = await db
    .select({ role: schema.tenantMemberships.role })
    .from(schema.tenantMemberships)
    .where(
      and(
        eq(schema.tenantMemberships.tenantId, tenantId),
        eq(schema.tenantMemberships.userId, userId),
      ),
    );
  return membership?.role === "owner";
}

export async function getEditableSettingKeys(): Promise<SettingKey[]> {
  const systemAdmin = isSystemAdmin();
  const signedIn = Boolean(getUserId());
  const tenantOwner = signedIn && (await isTenantOwner());
  const canEditLlm =
    getJobOpsAppConfig().appMode !== "hosted" ||
    (await getCurrentAccountEntitlements()).userEditableLlmSettings;
  return (
    Object.entries(settingsRegistry) as Array<
      [SettingKey, (typeof settingsRegistry)[SettingKey]]
    >
  )
    .filter(([key, definition]) => {
      if (!canEditLlm && llmSettingKeys.has(key)) return false;
      const policy = definition.editableBy as SettingEditPolicy;
      if (policy === "systemAdmin") return systemAdmin;
      if (policy === "tenantOwner") return tenantOwner;
      return signedIn;
    })
    .map(([key]) => key);
}

/**
 * Splits a settings update into what the current user may apply and the keys
 * they tried to change without permission. Forms send every field, so a key
 * the user cannot edit is dropped when its value is unchanged instead of
 * failing the whole save. Non-editable keys are never applied either way.
 */
export async function authorizeSettingsUpdate(
  input: UpdateSettingsInput,
): Promise<{ input: UpdateSettingsInput; refused: SettingKey[] }> {
  const editable = new Set(await getEditableSettingKeys());
  const allowed: Record<string, unknown> = {};
  const refused: SettingKey[] = [];
  for (const [key, value] of Object.entries(input)) {
    if (editable.has(key as SettingKey)) {
      allowed[key] = value;
      continue;
    }
    const definition = settingsRegistry[key as SettingKey] as
      | { serialize?: (value: unknown) => string | null }
      | undefined;
    // Blank secrets are unchanged only when no override is stored.
    const unchanged =
      definition?.serialize !== undefined
        ? definition.serialize(value) === (await getSetting(key as SettingKey))
        : settingsRegistry[key as SettingKey]?.kind === "secret" &&
          (value === null ||
            (typeof value === "string" && value.trim() === "")) &&
          (await getSetting(key as SettingKey)) === null;
    if (!unchanged) refused.push(key as SettingKey);
  }
  return { input: allowed as UpdateSettingsInput, refused };
}
