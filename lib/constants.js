/**
 * Shared constants for the LobsterAI connection plugin.
 *
 * Every network endpoint and identifier the plugin uses lives here so the
 * credential layer, the model catalog and the HTTP surface cannot drift apart.
 *
 * @module dsh-connect-lobsterai/constants
 */

/** Loader entry name; also the id the bundle patch inserts. */
export const PLUGIN_NAME = "dsh-connect-lobsterai";

/**
 * The provider route this plugin owns.
 *
 * Deliberately NOT `lobsterai-plan`: the LobsterAI client itself writes a
 * `lobsterai-plan` route into the shared settings document, and registering
 * the same id twice makes the host refuse the configuration directory
 * (`DUPLICATE_DIRECTORY`). A fresh id keeps the two side by side.
 */
export const PROVIDER_ID = "lobsterai";

/** How the provider is shown in the model picker. */
export const PROVIDER_DISPLAY_NAME = "LobsterAI · 套餐";

/** Official LobsterAI server. Overridable for self-hosted deployments. */
export const SERVER_BASE_URL = process.env.LOBSTERAI_SERVER_BASE_URL ?? "https://lobsterai-server.youdao.com";

/** The OpenAI-compatible proxy that serves the plan models. */
export const PROXY_BASE_URL = `${SERVER_BASE_URL}/api/proxy/v1`;

/** Capability flags the server expects from a first-party client. */
export const CLIENT_CAPABILITIES = "virtual-models-v1,kimi-k3-agentic-v1,thinking-level-control-v1";

/** Client version advertised to the server when the local one cannot be read. */
export const FALLBACK_CLIENT_VERSION = "2026.10.30";

/** Header names used by the first-party client. */
export const HEADER_CAPABILITIES = "X-LobsterAI-Client-Capabilities";
export const HEADER_CLIENT_VERSION = "X-LobsterAI-Client-Version";

/** Route serving the read-only status document to the plugin card. */
export const STATUS_PATH = `/plugins/${PLUGIN_NAME}/status`;

/** Route the card posts to when it wants something done rather than read. */
export const ACTION_PATH = `/plugins/${PLUGIN_NAME}/action`;

/** How often the model directory may be re-read. */
export const CATALOG_TTL_MS = 5 * 60 * 1000;

/** How often the credit balance may be re-read. */
export const CREDITS_TTL_MS = 60 * 1000;

/** How often the daily check-in cycle may be re-read. */
export const SIGNIN_TTL_MS = 5 * 60 * 1000;

/** How long a refreshed access token is trusted before it is re-checked. */
export const TOKEN_SKEW_MS = 60 * 1000;

/**
 * Refresh failures that cannot be recovered from by retrying.
 *
 * The official client treats these as terminal: the account is gone, the
 * refresh token is dead, or the plan is not part of this account.
 */
export const TERMINAL_REFRESH_CODES = new Set([40100, 40101, 41602]);

/**
 * The activity code of the daily check-in campaign.
 *
 * The client reads it from the server-side slot placement rather than
 * hard-coding it; this is the fallback for when the slot cannot be read.
 */
export const FALLBACK_CHECKIN_ACTIVITY = "daily-check-in-evergreen-prod-20260814";

/** Placement the client uses when asking for the activity slot. */
export const CHECKIN_PLACEMENT = "desktop_sidebar";

/**
 * Static model directory used when the server cannot be reached.
 *
 * Sourced from the model list the official client ships in its own
 * configuration, so a cold start without network access still shows the
 * plan's models instead of an empty picker.
 */
export const FALLBACK_MODELS = [
	{ id: "deepseek-flash", name: "DeepSeek Flash", contextWindow: 1000000, maxTokens: 65536, reasoning: false },
	{ id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", contextWindow: 1000000, maxTokens: 65536, reasoning: true },
	{ id: "deepseek-v4-flash", name: "DeepSeek V4 Flash", contextWindow: 262144, maxTokens: 65536, reasoning: false },
	{ id: "glm-5.3-flash", name: "GLM 5.3 Flash", contextWindow: 262144, maxTokens: 65536, reasoning: false },
	{ id: "glm-5.3-flashx", name: "GLM 5.3 Flash X", contextWindow: 262144, maxTokens: 65536, reasoning: false },
	{ id: "glm-5.3", name: "GLM 5.3", contextWindow: 262144, maxTokens: 65536, reasoning: true },
	{ id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro", contextWindow: 262144, maxTokens: 65536, reasoning: true },
	{ id: "kimi-k2.8-preview", name: "Kimi K2.8 Preview", contextWindow: 262144, maxTokens: 65536, reasoning: false },
	{ id: "minimax-m3.1-flash", name: "minimax M3.1 Flash", contextWindow: 262144, maxTokens: 65536, reasoning: false },
	{ id: "minimax-m3", name: "minimax M3", contextWindow: 262144, maxTokens: 65536, reasoning: true },
	{ id: "qwen3.8-max", name: "Qwen 3.8 Max", contextWindow: 262144, maxTokens: 65536, reasoning: true },
	{ id: "qwen3.8-flash", name: "Qwen 3.8 Flash", contextWindow: 262144, maxTokens: 65536, reasoning: false },
	{ id: "qwen3.7-max", name: "Qwen 3.7 Max", contextWindow: 262144, maxTokens: 65536, reasoning: true },
	{ id: "qwen3.7-plus", name: "Qwen 3.7 Plus", contextWindow: 262144, maxTokens: 65536, reasoning: false },
	{ id: "doubao-seed-2-1-pro-260915", name: "Doubao Seed 2.1 Pro", contextWindow: 256000, maxTokens: 65536, reasoning: false },
	{ id: "yd-fast", name: "有道快速", contextWindow: 262144, maxTokens: 65536, reasoning: false },
	{ id: "yd-ultra", name: "有道增强", contextWindow: 262144, maxTokens: 65536, reasoning: true }
];
