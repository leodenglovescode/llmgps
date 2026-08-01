import { NextRequest, NextResponse } from "next/server";

import { getAuthenticatedUsername } from "@/lib/server-auth";
import { logError } from "@/lib/logger";
import { getExecutionSettings } from "@/lib/server-state";

type AgentHealthResponse = {
  ok?: boolean;
  providers?: Record<string, { available?: boolean; version?: string; sdk?: boolean }>;
};

const HEALTH_TIMEOUT_MS = 10_000;

/**
 * Proxies the agent service's /health probe so the Settings UI can test the connection.
 *
 * The shared secret stays on the server — the client never sees it, and only learns whether the
 * service answered and which CLIs it found.
 */
export async function GET(request: NextRequest) {
  const username = await getAuthenticatedUsername(request);

  if (!username) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { agentServiceConfig } = await getExecutionSettings();

  if (!agentServiceConfig.enabled) {
    return NextResponse.json({ error: "The agent service is not enabled." }, { status: 400 });
  }

  const baseUrl = agentServiceConfig.baseUrl.trim().replace(/\/$/, "");
  if (!baseUrl || !agentServiceConfig.sharedSecret.trim()) {
    return NextResponse.json(
      { error: "Set the agent service URL and shared secret first." },
      { status: 400 },
    );
  }

  try {
    const response = await fetch(`${baseUrl}/health`, {
      headers: { Authorization: `Bearer ${agentServiceConfig.sharedSecret}` },
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });

    if (response.status === 401) {
      return NextResponse.json(
        { error: "The agent service rejected the shared secret." },
        { status: 401 },
      );
    }

    if (!response.ok) {
      return NextResponse.json(
        { error: `The agent service responded with HTTP ${response.status}.` },
        { status: 502 },
      );
    }

    const data = (await response.json()) as AgentHealthResponse;
    return NextResponse.json({ ok: true, providers: data.providers ?? {} });
  } catch (error) {
    logError("agent-service/health", "Agent service health check failed", error);
    const message = error instanceof Error ? error.message : "Could not reach the agent service.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
