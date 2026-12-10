import { OpenAICompatibleEnrichmentProvider } from "./external.js";

export const OPENROUTER_FREE_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
export const OPENROUTER_FREE_MODEL = "openrouter/free";

/** OpenRouter's free router or a pinned free variant, with a dedicated key. */
export class OpenRouterFreeEnrichmentProvider extends OpenAICompatibleEnrichmentProvider {
  override readonly kind = "openrouter-free" as const;

  constructor(options: {
    readonly model?: string;
    readonly maxEvidenceBytes?: number;
    readonly timeoutSeconds?: number;
    /** A loopback endpoint is accepted only for local integration tests. */
    readonly testEndpoint?: string;
  } = {}) {
    const model = options.model ?? OPENROUTER_FREE_MODEL;
    if (model !== OPENROUTER_FREE_MODEL && !/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+:free$/.test(model)) {
      throw new Error("OpenRouter free provider requires openrouter/free or a model ID ending in :free.");
    }
    if (options.testEndpoint) {
      const endpoint = new URL(options.testEndpoint);
      if (endpoint.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)) {
        throw new Error("OpenRouter test endpoint must be loopback HTTP.");
      }
    }
    super({
      endpoint: options.testEndpoint ?? OPENROUTER_FREE_ENDPOINT,
      model,
      apiKeyEnvVar: "OPENROUTER_API_KEY",
      maxEvidenceBytes: options.maxEvidenceBytes,
      timeoutSeconds: options.timeoutSeconds,
    });
  }
}
