import * as api from "@client/api";
import { formatUserFacingError } from "@client/lib/error-format";
import { CheckCircle2, ExternalLink, Loader2 } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

type OpenRouterOAuthPanelProps = {
  disabled: boolean;
  /** Masked hint of the OAuth-issued key; present once connected via OAuth. */
  oauthKeyHint?: string | null;
};

export const OpenRouterOAuthPanel: React.FC<OpenRouterOAuthPanelProps> = ({
  disabled,
  oauthKeyHint,
}) => {
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connected = Boolean(oauthKeyHint);

  const connect = async () => {
    setIsStarting(true);
    setError(null);
    try {
      const { authUrl } = await api.startOpenRouterOAuth({
        origin: window.location.origin,
        returnTo: window.location.pathname,
      });
      window.location.assign(authUrl);
    } catch (startError) {
      setError(
        formatUserFacingError(startError, "Could not start the connection"),
      );
      setIsStarting(false);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-border/60 bg-muted/20 p-4">
      {connected ? (
        <p className="flex items-center gap-2 text-sm">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />
          Connected to OpenRouter (OAuth, default)
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          Sign in to OpenRouter and approve JobOps. OpenRouter creates an API
          key for your account, billed to your own OpenRouter credits.
        </p>
      )}
      <Button
        type="button"
        variant={connected ? "outline" : "default"}
        onClick={connect}
        disabled={disabled || isStarting}
      >
        {isStarting ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
        ) : (
          <ExternalLink className="mr-2 h-4 w-4" aria-hidden />
        )}
        {connected ? "Reconnect OpenRouter" : "Connect with OpenRouter"}
      </Button>
      {connected ? null : (
        <p className="text-xs text-muted-foreground">
          Unsaved changes on this page are lost when you leave to OpenRouter.
        </p>
      )}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
};
