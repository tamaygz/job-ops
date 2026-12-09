import type * as api from "@client/api";
import { LlmModelConfiguration } from "@client/components/llmmodelconfiguration/LlmModelConfiguration";
import {
  getLlmProviderConfig,
  type LlmProviderId,
} from "@client/pages/settings/utils";
import type { OpenRouterAuth } from "@shared/types";
import type React from "react";
import { useState } from "react";
import type { ValidationState } from "../types";
import { InlineValidation } from "./InlineValidation";

export const LlmConnectionStep: React.FC<{
  apiKey: string;
  baseUrl: string;
  defaultModel: string | null | undefined;
  effectiveModel: string | null | undefined;
  isBusy: boolean;
  llmKeyHint: string | null;
  model: string;
  savedBaseUrl: string | null | undefined;
  savedProvider: string | null | undefined;
  selectedProvider: LlmProviderId;
  validation: ValidationState;
  oauthKeyHint?: string | null;
  savedOpenRouterAuth?: OpenRouterAuth | null;
  onApiKeyChange: (value: string) => void;
  onBaseUrlChange: (value: string) => void;
  onCodexAuthStatusChange?: (
    status: Awaited<ReturnType<typeof api.getCodexAuthStatus>>,
  ) => void;
  onModelChange: (value: string) => void;
  onProviderChange: (value: string) => void;
}> = ({
  apiKey,
  baseUrl,
  defaultModel,
  effectiveModel,
  isBusy,
  llmKeyHint,
  oauthKeyHint,
  savedOpenRouterAuth,
  model,
  savedBaseUrl,
  savedProvider,
  selectedProvider,
  validation,
  onApiKeyChange,
  onBaseUrlChange,
  onCodexAuthStatusChange,
  onModelChange,
  onProviderChange,
}) => {
  const providerConfig = getLlmProviderConfig(selectedProvider);
  const displayValidation =
    !providerConfig.requiresApiKey &&
    validation.message?.toLowerCase().includes("api key")
      ? { ...validation, checked: false, message: null }
      : validation;

  // Onboarding saves the key itself; this only remembers which entry is chosen.
  // The saved choice applies until the user picks one, e.g. after the OAuth redirect.
  const [localOpenRouterAuth, setOpenRouterAuth] =
    useState<OpenRouterAuth | null>(null);
  const openRouterAuth = localOpenRouterAuth ?? savedOpenRouterAuth ?? null;
  const connectedLabel =
    selectedProvider === "openrouter"
      ? `Connected to ${providerConfig.label} (${
          openRouterAuth === "oauth" || (!openRouterAuth && !llmKeyHint)
            ? "OAuth, default"
            : "apikey"
        })`
      : `${providerConfig.label} connection verified.`;

  return (
    <div data-onboarding-target="model-form">
      <LlmModelConfiguration
        mode="compact"
        disabled={isBusy}
        selectedProvider={selectedProvider}
        savedProvider={savedProvider}
        savedBaseUrl={savedBaseUrl}
        apiKeyHint={llmKeyHint}
        effectiveModel={effectiveModel}
        defaultModel={defaultModel}
        openRouterAuth={{
          value: openRouterAuth,
          onChange: setOpenRouterAuth,
          oauthKeyHint,
        }}
        provider={{
          value: selectedProvider,
          onChange: onProviderChange,
        }}
        baseUrl={{
          value: baseUrl,
          onChange: onBaseUrlChange,
        }}
        apiKey={{
          value: apiKey,
          onChange: onApiKeyChange,
        }}
        model={{
          value: model,
          onChange: onModelChange,
        }}
        validationSlot={
          <InlineValidation
            state={displayValidation}
            successMessage={connectedLabel}
          />
        }
        onCodexAuthStatusChange={onCodexAuthStatusChange}
      />
    </div>
  );
};
