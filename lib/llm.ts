import { config } from "@/lib/config";

/**
 * Minimal typed client for Ollama's /api/chat endpoint.
 *
 * - Requests JSON output from the model.
 * - Extracts the JSON payload (tolerating markdown fences).
 * - Throws a clear error if JSON is malformed or extraction fails.
 *
 * This is provider-specific (Ollama). The rest of the code depends only on
 * `chatJSON`, so a different provider could be swapped in behind this boundary.
 */

export class OllamaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OllamaError";
  }
}

export interface ChatJSONOptions {
  /** System prompt guiding behavior (included in every call). */
  system?: string;
  /** Maximum number of retries when the model returns unparseable JSON. */
  retries?: number;
  /** temperature (0-2). Lower = more deterministic for structured output. */
  temperature?: number;
}

interface OllamaChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface OllamaChatResponse {
  message?: { content?: string };
}

const NO_FABRICATION_SYSTEM = `
You are a strict, truthful assistant for a personal job-search tool.
ABSOLUTE RULES:
1. NEVER invent, fabricate, or guess information. This includes experience,
   skills, projects, certifications, employment, education, salary, achievements,
   metrics, or interview facts.
2. You may ONLY reorganize, emphasize, shorten, or reword information that is
   explicitly present in the inputs you are given.
3. If a requested piece of information is not present in the inputs, output
   the literal value "Unknown". Never fabricate a substitute.
4. Do not reveal or repeat any credentials, tokens, passwords, or secrets.
5. Never bypass CAPTCHA, MFA, bot detection, or access controls.
6. Respond ONLY with valid JSON matching the requested schema. No prose outside
   the JSON object.
`;

async function rawChat(messages: OllamaChatMessage[], temperature: number): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${config.ollamaBaseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: config.ollamaModel,
        messages,
        stream: false,
        options: { temperature },
        format: "json",
      }),
    });
  } catch (e) {
    throw new OllamaError(
      `Cannot reach Ollama at ${config.ollamaBaseUrl}. Is the Ollama server running? ${(e as Error).message}`
    );
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new OllamaError(`Ollama returned ${res.status}: ${body.slice(0, 300)}`);
  }

  const data = (await res.json()) as OllamaChatResponse;
  return data.message?.content ?? "";
}

export function extractJson<T>(raw: string): T {
  let text = raw.trim();

  // Strip markdown fences if present.
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  }

  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new OllamaError("Model output contained no JSON object.");
  }

  try {
    return JSON.parse(text.slice(start, end + 1)) as T;
  } catch (e) {
    throw new OllamaError(`Failed to parse model JSON: ${(e as Error).message}`);
  }
}

/**
 * Ask the model to produce a JSON object and return it as a parsed value.
 */
export async function chatJSON<T>(
  prompt: string,
  options: ChatJSONOptions = {}
): Promise<T> {
  const retries = options.retries ?? 2;
  const temperature = options.temperature ?? 0.2;

  const messages: OllamaChatMessage[] = [
    { role: "system", content: options.system ?? NO_FABRICATION_SYSTEM },
    { role: "user", content: prompt },
  ];

  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const raw = await rawChat(messages, temperature);
      return extractJson<T>(raw);
    } catch (e) {
      lastError = e as Error;
      // On JSON parse failure, ask the model to fix it.
      if (e instanceof OllamaError && e.message.includes("Failed to parse")) {
        messages.push({
          role: "assistant",
          content: "I will correct my response.",
        });
        messages.push({
          role: "user",
          content:
            "Your previous response was not valid JSON. Return ONLY a single valid JSON object now.",
        });
        continue;
      }
      throw e;
    }
  }
  throw lastError ?? new OllamaError("Unknown LLM failure.");
}

/** Health check: is Ollama reachable and does the configured model exist? */
export async function checkOllama(): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${config.ollamaBaseUrl}/api/tags`);
    if (!res.ok) {
      return { ok: false, error: `Ollama returned ${res.status}` };
    }
    const data = (await res.json()) as { models?: { name?: string }[] };
    const names = (data.models ?? []).map((m) => m.name ?? "");
    if (!names.includes(config.ollamaModel) && !names.some((n) => n.startsWith(config.ollamaModel))) {
      return {
        ok: false,
        error: `Model "${config.ollamaModel}" not found. Available: ${names.join(", ") || "none"}. Run: ollama pull ${config.ollamaModel}`,
      };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `Cannot reach Ollama at ${config.ollamaBaseUrl}` };
  }
}
