import {
  type ModelSelection,
  type ProviderId,
  serializeModelSelection,
} from "@/lib/llm";
import type { Language } from "@/lib/locales";

export type ProxyConfig = {
  enabled: boolean;
  type: "http" | "socks5" | "none";
  host: string;
  port: string;
  username: string;
  password: string;
};

export const defaultProxyConfig: ProxyConfig = {
  enabled: false,
  type: "none",
  host: "",
  port: "",
  username: "",
  password: "",
};

export type OllamaConfig = {
  enabled: boolean;
  baseUrl: string;
  bypassProxy: boolean;
};

export const defaultOllamaConfig: OllamaConfig = {
  enabled: false,
  baseUrl: "http://127.0.0.1:11434",
  bypassProxy: false,
};

export type WebSearchConfig = {
  enabled: boolean;
  provider: "brave" | "tavily";
  apiKey: string;
  maxResults: number;
};

export const defaultWebSearchConfig: WebSearchConfig = {
  enabled: false,
  provider: "brave",
  apiKey: "",
  maxResults: 5,
};

/**
 * Connection to the agent service, which brokers the subscription-CLI providers
 * (`claude-code`, `codex`). llmgps never spawns those CLIs itself — it makes an HTTP call to a
 * separate, deliberately secret-free container. See agent-service/README.md.
 *
 * `sharedSecret` is a credential: it must never be returned to the client. `AppStatusPayload`
 * carries `hasSharedSecret` instead, the same way provider API keys are handled.
 */
export type AgentServiceConfig = {
  enabled: boolean;
  baseUrl: string;
  sharedSecret: string;
};

export const defaultAgentServiceConfig: AgentServiceConfig = {
  enabled: false,
  baseUrl: "http://llmgps-agents:8080",
  sharedSecret: "",
};

export function sanitizeAgentServiceConfig(
  input?: Partial<AgentServiceConfig> | null,
): AgentServiceConfig {
  if (!input) return { ...defaultAgentServiceConfig };

  const baseUrl = typeof input.baseUrl === "string" ? input.baseUrl.trim().replace(/\/$/, "") : "";

  return {
    enabled: Boolean(input.enabled),
    baseUrl: baseUrl || defaultAgentServiceConfig.baseUrl,
    sharedSecret: typeof input.sharedSecret === "string" ? input.sharedSecret.trim() : "",
  };
}

export type CustomEndpointConfig = {
  baseUrl: string;
};

export type UserMemory = {
  id: string;
  text: string;
};

export type UserMemoriesConfig = {
  enabled: boolean;
  memories: UserMemory[];
};

export const defaultUserMemoriesConfig: UserMemoriesConfig = {
  enabled: true,
  memories: [],
};

export function sanitizeUserMemoriesConfig(input?: Partial<UserMemoriesConfig> | null): UserMemoriesConfig {
  if (!input) return { ...defaultUserMemoriesConfig };

  const rawMemories = Array.isArray(input.memories) ? input.memories : [];
  const memories: UserMemory[] = rawMemories
    .filter((m): m is UserMemory => m && typeof m.id === "string" && typeof m.text === "string")
    .map((m) => ({
      id: m.id.trim(),
      text: m.text.trim().split(/\s+/).slice(0, 160).join(" "),
    }))
    .filter((m) => m.id && m.text)
    .slice(0, 20);

  return {
    enabled: Boolean(input.enabled ?? true),
    memories,
  };
}

export const defaultCustomEndpointConfig: CustomEndpointConfig = {
  baseUrl: "",
};

export function sanitizeCustomEndpointConfig(input?: Partial<CustomEndpointConfig> | null): CustomEndpointConfig {
  if (!input) return { ...defaultCustomEndpointConfig };
  return {
    baseUrl: typeof input.baseUrl === "string" ? input.baseUrl.trim() : "",
  };
}

export type CompressionConfig = {
  enabled: boolean;
  rollingContext: boolean;
  targetTokens: number;
  modelContextOverrides: Record<string, number>;
};

export const defaultCompressionConfig: CompressionConfig = {
  enabled: false,
  rollingContext: false,
  targetTokens: 1500,
  modelContextOverrides: {},
};

export function sanitizeCompressionConfig(
  input?: Partial<CompressionConfig> | null,
): CompressionConfig {
  if (!input) return { ...defaultCompressionConfig };

  const targetTokens =
    typeof input.targetTokens === "number" && input.targetTokens >= 200 && input.targetTokens <= 16000
      ? Math.round(input.targetTokens)
      : defaultCompressionConfig.targetTokens;

  const modelContextOverrides: Record<string, number> = {};
  if (input.modelContextOverrides && typeof input.modelContextOverrides === "object") {
    for (const [key, value] of Object.entries(input.modelContextOverrides)) {
      if (typeof key === "string" && key.trim() && typeof value === "number" && value >= 1000) {
        modelContextOverrides[key.trim()] = value;
      }
    }
  }

  return {
    enabled: Boolean(input.enabled),
    rollingContext: Boolean(input.rollingContext),
    targetTokens,
    modelContextOverrides,
  };
}

export type RoutingPreferencesPayload = {
  compressionConfig: CompressionConfig;
  compressionModel: ModelSelection | null;
  customModels: ModelSelection[];
  debateMode: boolean;
  responderModels: ModelSelection[];
  searchQueryModel: ModelSelection | null;
  synthesizerModel: ModelSelection | null;
};

export const defaultRoutingPreferences: RoutingPreferencesPayload = {
  compressionConfig: { ...defaultCompressionConfig },
  compressionModel: null,
  customModels: [],
  debateMode: false,
  responderModels: [],
  searchQueryModel: null,
  synthesizerModel: null,
};

export type ThinkingConfig = {
  anthropicExtendedThinking: boolean;
  anthropicBudgetTokens: number;
};

export const defaultThinkingConfig: ThinkingConfig = {
  anthropicExtendedThinking: false,
  anthropicBudgetTokens: 8000,
};

export function sanitizeThinkingConfig(input?: Partial<ThinkingConfig> | null): ThinkingConfig {
  if (!input) return { ...defaultThinkingConfig };
  const budget =
    typeof input.anthropicBudgetTokens === "number" &&
    input.anthropicBudgetTokens >= 1000 &&
    input.anthropicBudgetTokens <= 32000
      ? Math.round(input.anthropicBudgetTokens)
      : defaultThinkingConfig.anthropicBudgetTokens;
  return {
    anthropicExtendedThinking: Boolean(input.anthropicExtendedThinking),
    anthropicBudgetTokens: budget,
  };
}

/**
 * Client-visible view of {@link AgentServiceConfig}. The shared secret is replaced by a boolean
 * so the credential never leaves the server.
 */
export type AgentServiceStatus = {
  enabled: boolean;
  baseUrl: string;
  hasSharedSecret: boolean;
};

export type AppStatusPayload = {
  agentServiceConfig: AgentServiceStatus;
  authenticated: boolean;
  configuredProviders: ProviderId[];
  customEndpointConfig: CustomEndpointConfig;
  initialized: boolean;
  language: Language;
  ollamaConfig: OllamaConfig;
  proxyConfig: ProxyConfig;
  routingPreferences: RoutingPreferencesPayload;
  shouldPromptForApiKeys: boolean;
  thinkingConfig: ThinkingConfig;
  userMemories: UserMemoriesConfig;
  username: string | null;
  webSearchConfig: WebSearchConfig;
};

export function sanitizeLanguage(input: unknown): Language {
  if (input === "en" || input === "zh") return input;
  return "auto";
}

export { type Language };

function sanitizeModelSelection(input: unknown): ModelSelection | null {
  if (!input || typeof input !== "object") {
    return null;
  }

  const candidate = input as Partial<ModelSelection>;
  const providerId = candidate.providerId;

  if (
    providerId !== "openai" &&
    providerId !== "anthropic" &&
    providerId !== "gemini" &&
    providerId !== "openrouter" &&
    providerId !== "deepseek" &&
    providerId !== "kimi" &&
    providerId !== "qwen" &&
    providerId !== "mistral" &&
    providerId !== "zhipu" &&
    providerId !== "xai" &&
    providerId !== "custom" &&
    providerId !== "ollama" &&
    providerId !== "claude-code" &&
    providerId !== "codex"
  ) {
    return null;
  }

  const rawModelId = typeof candidate.modelId === "string" ? candidate.modelId.trim() : "";
  const labelSource = typeof candidate.label === "string" ? candidate.label.trim() : "";

  if (!rawModelId) {
    return null;
  }

  // DeepSeek retired the `deepseek-chat` / `deepseek-reasoner` aliases; both were served by
  // V4-Flash (non-thinking and thinking respectively), so Flash is the cost-neutral landing spot.
  // Selections saved before the rename would otherwise fail at request time.
  const legacyDeepseek =
    providerId === "deepseek" && (rawModelId === "deepseek-chat" || rawModelId === "deepseek-reasoner");
  const modelId = legacyDeepseek ? "deepseek-v4-flash" : rawModelId;

  return {
    providerId,
    modelId,
    label: legacyDeepseek ? "DeepSeek V4 Flash" : labelSource || modelId,
  };
}

function sanitizeModelSelectionList(input: unknown, maxItems?: number) {
  if (!Array.isArray(input)) {
    return [];
  }

  const seen = new Set<string>();
  const next: ModelSelection[] = [];

  for (const item of input) {
    const selection = sanitizeModelSelection(item);
    if (!selection) {
      continue;
    }

    const key = serializeModelSelection(selection);
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    next.push(selection);

    if (typeof maxItems === "number" && next.length >= maxItems) {
      break;
    }
  }

  return next;
}

export function sanitizeRoutingPreferences(
  input?: Partial<RoutingPreferencesPayload> | null,
): RoutingPreferencesPayload {
  if (!input) {
    return {
      compressionConfig: { ...defaultCompressionConfig },
      compressionModel: null,
      customModels: [],
      debateMode: false,
      responderModels: [],
      searchQueryModel: null,
      synthesizerModel: null,
    };
  }

  return {
    compressionConfig: sanitizeCompressionConfig(input.compressionConfig),
    compressionModel: sanitizeModelSelection(input.compressionModel),
    customModels: sanitizeModelSelectionList(input.customModels),
    debateMode: Boolean(input.debateMode),
    responderModels: sanitizeModelSelectionList(input.responderModels, 5),
    searchQueryModel: sanitizeModelSelection(input.searchQueryModel),
    synthesizerModel: sanitizeModelSelection(input.synthesizerModel),
  };
}

export function buildProxyUrl(proxyConfig: ProxyConfig) {
  if (!proxyConfig.enabled || proxyConfig.type === "none") {
    return undefined;
  }

  const host = proxyConfig.host.trim();
  const port = proxyConfig.port.trim();

  if (!host || !port) {
    return undefined;
  }

  const username = proxyConfig.username.trim();
  const password = proxyConfig.password.trim();

  if (username || password) {
    return `${proxyConfig.type}://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${host}:${port}`;
  }

  return `${proxyConfig.type}://${host}:${port}`;
}

export function sanitizeOllamaConfig(input?: Partial<OllamaConfig> | null): OllamaConfig {
  if (!input) {
    return { ...defaultOllamaConfig };
  }

  const baseUrl = typeof input.baseUrl === "string" ? input.baseUrl.trim() : "";

  return {
    enabled: Boolean(input.enabled),
    baseUrl: baseUrl || defaultOllamaConfig.baseUrl,
    bypassProxy: Boolean(input.bypassProxy),
  };
}

export function sanitizeWebSearchConfig(input?: Partial<WebSearchConfig> | null): WebSearchConfig {
  if (!input) {
    return { ...defaultWebSearchConfig };
  }

  const provider = input.provider === "brave" || input.provider === "tavily"
    ? input.provider
    : "brave";

  const maxResults = typeof input.maxResults === "number"
    ? Math.max(1, Math.min(10, Math.round(input.maxResults)))
    : defaultWebSearchConfig.maxResults;

  return {
    enabled: Boolean(input.enabled),
    provider,
    apiKey: typeof input.apiKey === "string" ? input.apiKey : "",
    maxResults,
  };
}

export function sanitizeProxyConfig(input?: Partial<ProxyConfig> | null): ProxyConfig {
  if (!input) {
    return { ...defaultProxyConfig };
  }

  const type = input.type === "http" || input.type === "socks5" || input.type === "none"
    ? input.type
    : "none";

  return {
    enabled: Boolean(input.enabled),
    type,
    host: typeof input.host === "string" ? input.host.trim() : "",
    port: typeof input.port === "string" ? input.port.trim() : "",
    username: typeof input.username === "string" ? input.username : "",
    password: typeof input.password === "string" ? input.password : "",
  };
}
