import * as api from "@client/api";
import { formatUserFacingError } from "@client/lib/error-format";
import { queryKeys } from "@client/lib/queryKeys";
import { useQueryClient } from "@tanstack/react-query";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const CALLBACK_STORAGE_KEY = "openrouterOAuthCallback";
let capturedCallbackSearch = "";

/**
 * OpenRouter returns the authorization code in the query string. index.html
 * moves it to sessionStorage before the analytics scripts load; this reads it
 * from there (or from the URL if that script did not run) and clears both. The
 * snapshot lives outside React state because StrictMode renders twice.
 */
function takeCallbackSearch(): string {
  if (typeof window === "undefined") return "";
  const { pathname, search } = window.location;
  try {
    const stored = window.sessionStorage.getItem(CALLBACK_STORAGE_KEY);
    if (stored) {
      capturedCallbackSearch = stored;
      window.sessionStorage.removeItem(CALLBACK_STORAGE_KEY);
    }
  } catch {
    // Storage can be unavailable; the URL fallback below still applies.
  }
  if (search) {
    capturedCallbackSearch = search;
    window.history.replaceState(null, "", pathname);
  }
  return capturedCallbackSearch;
}

export const OpenRouterCallbackPage: React.FC = () => {
  const [callbackSearch] = useState(takeCallbackSearch);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const exchangeStarted = useRef(false);

  useEffect(() => {
    if (exchangeStarted.current) return;
    exchangeStarted.current = true;

    const params = new URLSearchParams(callbackSearch);
    const code = params.get("code");
    const state = params.get("state");
    if (!code || !state) {
      setErrorMessage(
        "OpenRouter did not grant access. Connect again from Settings.",
      );
      return;
    }

    void (async () => {
      try {
        const { returnTo, settings } = await api.completeOpenRouterOAuth({
          code,
          state,
        });
        queryClient.setQueryData(queryKeys.settings.current(), settings);
        toast.success("OpenRouter connected");
        navigate(returnTo, { replace: true });
      } catch (error) {
        setErrorMessage(
          formatUserFacingError(error, "Could not connect OpenRouter"),
        );
      }
    })();
  }, [callbackSearch, navigate, queryClient]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Connecting OpenRouter</CardTitle>
          <CardDescription>
            {errorMessage ?? "Finishing the connection…"}
          </CardDescription>
        </CardHeader>
        {errorMessage ? (
          <CardContent>
            <Button asChild>
              <Link to="/settings">Back to Settings</Link>
            </Button>
          </CardContent>
        ) : null}
      </Card>
    </div>
  );
};
