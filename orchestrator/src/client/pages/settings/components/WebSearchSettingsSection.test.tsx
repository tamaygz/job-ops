import type { UpdateSettingsInput } from "@shared/settings-schema.js";
import { render, screen } from "@testing-library/react";
import type React from "react";
import { FormProvider, useForm } from "react-hook-form";
import { describe, expect, it } from "vitest";
import type { WebSearchValues } from "../types";
import { WebSearchSettingsSection } from "./WebSearchSettingsSection";

const values: WebSearchValues = {
  providers: { effective: ["searxng"], default: [] },
  resultLimit: { effective: 8, default: 8 },
  market: { effective: "en-US", default: "en-US" },
  bingEndpoint: {
    effective: "https://bing.test",
    default: "https://bing.test",
  },
  searxngBaseUrl: { effective: "", default: "" },
  bingApiKeyHint: null,
  searxngApiKeyHint: null,
  braveApiKeyHint: null,
};

const Harness = ({ editableKeys }: { editableKeys?: string[] }) => {
  const methods = useForm<UpdateSettingsInput>();
  return (
    <FormProvider {...methods}>
      <WebSearchSettingsSection
        values={values}
        isLoading={false}
        isSaving={false}
        layoutMode="panel"
        editableKeys={editableKeys}
      />
    </FormProvider>
  ) as React.ReactElement;
};

describe("WebSearchSettingsSection", () => {
  it("locks admin-only endpoints for users who cannot edit them", () => {
    render(
      <Harness editableKeys={["webSearchProviders", "webSearchBingApiKey"]} />,
    );
    expect(screen.getByLabelText("SearXNG Base URL")).toBeDisabled();
    expect(screen.getByLabelText("Bing Endpoint")).toBeDisabled();
    expect(screen.getByLabelText("Bing API Key")).not.toBeDisabled();
    expect(screen.getAllByText("Set by a system admin.")).toHaveLength(3);
  });

  it("keeps endpoints editable for admins", () => {
    render(
      <Harness
        editableKeys={[
          "webSearchBingEndpoint",
          "webSearchSearxngBaseUrl",
          "webSearchSearxngApiKey",
        ]}
      />,
    );
    expect(screen.getByLabelText("SearXNG Base URL")).not.toBeDisabled();
    expect(screen.queryByText("Set by a system admin.")).toBeNull();
  });
});
