/**
 * Central runtime configuration for JobPilot.
 *
 * These are LOCAL configuration values (endpoint URLs / model names), NOT secrets.
 * Never place passwords, tokens, cookies, or OTPs here or in .env.
 */

export const config = {
  ollamaBaseUrl: process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434",
  ollamaModel: process.env.OLLAMA_MODEL || "qwen2.5:3b",

  // Absolute path to the project data directory (runtime files).
  dataDir: process.env.JOBPILOT_DATA_DIR || "/Users/vatsalkudecha/Vatsal/JobPilot/data",
};
