/**
 * The DSH adapter that serves the LobsterAI plan models.
 *
 * The shape follows the community connectors: a pi-ai provider over the
 * OpenAI-compatible protocol, wrapped in the host's adapter so the model list
 * is rebuilt on demand rather than snapshotted.
 *
 * @module dsh-connect-lobsterai/adapter
 */

import { randomBytes } from "node:crypto";
import { createProvider } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { LlmAdapter, resolveRetryPolicy } from "@deepseek-ai/dsh-llm";
import { PiAiAdapter } from "@deepseek-ai/dsh-llm-pi-ai";
import {
	CLIENT_CAPABILITIES,
	HEADER_CAPABILITIES,
	HEADER_CLIENT_VERSION,
	PROVIDER_DISPLAY_NAME,
	PROVIDER_ID,
	PROXY_BASE_URL
} from "./constants.js";
import { compatPayload, resolveVirtualModelId } from "./compat.js";

/** The plan is billed in credits, so the host must not price it per token. */
const NO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** How long the upstream may stay silent before the turn is failed. */
const STREAM_IDLE_TIMEOUT_MS = 120_000;

/**
 * An inert pi-ai credential plane.
 *
 * The route authenticates through the plugin's own token resolver, which reads
 * the signed-in account out of the LobsterAI client per request. pi-ai must
 * never manufacture a credential of its own for this route, or a stale store
 * would shadow the real token.
 */
const INERT_AUTH = {
	credentials: {
		async read() {},
		async list() {
			return [];
		},
		async modify() {
			throw new Error("dsh-connect-lobsterai: this route has no pi-ai credential lifecycle");
		},
		async delete() {}
	},
	authContext: {
		async env() {},
		async fileExists() {
			return false;
		}
	}
};

/**
 * Build a W3C trace context header value.
 *
 * The server logs one trace per request; the official client sends the same
 * header, and it is what lets a server-side trace be tied to a turn.
 *
 * @returns {string}
 */
export function newTraceparent() {
	const trace = randomBytes(16).toString("hex");
	const span = randomBytes(8).toString("hex");
	return `00-${trace}-${span}-01`;
}

/**
 * Convert one catalog entry into a pi-ai model.
 *
 * The base URL is a parameter rather than a constant because the plan can be
 * reached either directly or through the client's loopback proxy; pi-ai bakes
 * the URL into the model descriptor, so switching channels rebuilds the list.
 *
 * @param {ReturnType<import("./catalog.js").normalizeModel>} model
 * @param {string} clientVersion
 * @param {string} [baseUrl]
 */
export function toPiModel(model, clientVersion, baseUrl = PROXY_BASE_URL) {
	return {
		id: model.id,
		name: model.name,
		api: "openai-completions",
		provider: PROVIDER_ID,
		baseUrl,
		reasoning: model.reasoning,
		input: model.multimodal ? ["text", "image"] : ["text"],
		cost: { ...NO_COST },
		contextWindow: model.contextWindow,
		maxTokens: model.maxTokens,
		// The plan endpoint is "openai-completions" but is served behind a
		// LobsterAI proxy that is stricter than a stock OpenAI endpoint. pi-ai
		// detects these flags from `model.provider`; ours is `lobsterai`, so the
		// auto-detection misses both of them. Declare them explicitly:
		//   - a `developer` role is rejected as "角色信息不正确" (use `system`)
		//   - a replayed assistant message with tool_calls but no
		//     `reasoning_content` produces a bare HTTP 500
		compat: {
			supportsDeveloperRole: false,
			requiresReasoningContentOnAssistantMessages: true
		},
		headers: {
			[HEADER_CAPABILITIES]: CLIENT_CAPABILITIES,
			[HEADER_CLIENT_VERSION]: clientVersion
		}
	};
}

/**
 * Wrap a pi-ai provider so every outgoing payload follows the plan contract.
 *
 * pi-ai calls `options.onPayload(params, model)` immediately before POSTing the
 * OpenAI-compatible body (`openai-completions.js:204`); the first-party client
 * uses exactly the same hook for its compatibility layer. Wrapping the two
 * stream entry points lets us resolve virtual presets and enforce the Kimi K3
 * contract without patching pi-ai or the host adapter.
 *
 * The model id is rewritten on the way in too: `yd-fast` / `yd-ultra` are
 * virtual presets that the endpoint refuses, so the wire must carry the real
 * model id. `getModels()` still advertises the presets under their own ids.
 *
 * @param {ReturnType<createProvider>} baseProvider
 */
export function createCompatProvider(baseProvider) {
	const wrap = (invoke) => (model, context, requestOptions) =>
		invoke.call(baseProvider, { ...model, id: resolveVirtualModelId(model.id) }, context, {
			...requestOptions,
			onPayload: (params, payloadModel) => {
				const result = compatPayload(params, resolveVirtualModelId(payloadModel?.id ?? model.id));
				const previous = requestOptions?.onPayload;
				return previous ? previous(result, payloadModel) : result;
			}
		});
	return {
		...baseProvider,
		stream: wrap(baseProvider.stream),
		streamSimple: wrap(baseProvider.streamSimple)
	};
}

/**
 * An adapter that adds a per-request trace header to every call.
 *
 * The trace has to be fresh for every request, so it cannot live on the model
 * descriptor; it is injected here, right where the request options are known.
 */
class TracedAdapter extends LlmAdapter {
	#inner;

	constructor(inner) {
		super();
		this.#inner = inner;
	}

	providerInfo(provider) {
		return this.#inner.providerInfo(provider);
	}

	providerRetryPolicy(provider) {
		return this.#inner.providerRetryPolicy(provider);
	}

	listModels(provider) {
		return this.#inner.listModels(provider);
	}

	resolveModel(provider, model, signal) {
		return this.#inner.resolveModel(provider, model, signal);
	}

	async prepareCall(provider, model, signal) {
		const prepared = await this.#inner.prepareCall(provider, model, signal);
		return {
			...prepared,
			stream: (options) => prepared.stream(this.#traced(options))
		};
	}

	stream(options) {
		return this.#inner.stream(this.#traced(options));
	}

	#traced(options) {
		return {
			...options,
			headers: {
				...options?.headers,
				traceparent: newTraceparent()
			}
		};
	}
}

/**
 * Build the adapter that serves the plan's models.
 *
 * @param {{
 *   catalog: { current: () => any[] },
 *   clientVersion: () => string,
 *   resolveAccessToken: () => Promise<string | undefined>,
 *   resolveChannel?: () => { mode: "auto" | "direct" | "local-proxy", baseUrl: string, active: "direct" | "local-proxy" },
 *   resolveAttachments?: () => any,
 *   resolveImageAccess?: (attachments: any, ref: any) => any,
 *   visibleModels?: (model: any) => boolean
 * }} options
 * @returns {{ adapter: LlmAdapter, invalidate: () => void }}
 */
export function createLobsterAdapter(options) {
	const channelOf = () =>
		options.resolveChannel?.() ?? { mode: "auto", baseUrl: PROXY_BASE_URL, active: "direct" };

	const buildModels = () => {
		const channel = channelOf();
		// The model picker is fed from here, so the user's hidden list has to be
		// applied at this point: filtering only the plugin card would leave the
		// checkbox with nothing to show for itself.
		const visible = options.visibleModels === undefined
			? options.catalog.current()
			: options.catalog.current().filter((model) => options.visibleModels(model));
		return visible.map((model) => toPiModel(model, options.clientVersion(), channel.baseUrl));
	};

	const baseProvider = createProvider({
		id: PROVIDER_ID,
		name: PROVIDER_DISPLAY_NAME,
		baseUrl: PROXY_BASE_URL,
		auth: {
			apiKey: {
				name: "LobsterAI access token",
				async resolve() {
					const apiKey = await options.resolveAccessToken();
					return apiKey === undefined || apiKey.length === 0 ? undefined : { auth: { apiKey }, source: "LobsterAI" };
				}
			}
		},
		models: buildModels(),
		api: openAICompletionsApi()
	});

	const provider = {
		...createCompatProvider(baseProvider),
		getModels: () => buildModels()
	};

	const buildProfiles = () => {
		const route = {
			provider: PROVIDER_ID,
			displayName: PROVIDER_DISPLAY_NAME,
			streamIdleTimeoutMs: STREAM_IDLE_TIMEOUT_MS,
			retryPolicy: resolveRetryPolicy(undefined, "dsh-connect-lobsterai retryPolicy"),
			configuredMaxTokens: new Map(),
			modelErrors: new Map(),
			piProvider: provider
		};
		return new Map([[PROVIDER_ID, route]]);
	};

	let profiles = buildProfiles();
	const inner = new PiAiAdapter({
		profiles: () => profiles,
		resolveApiKey: async () => options.resolveAccessToken(),
		auth: INERT_AUTH,
		resolveAttachments: options.resolveAttachments,
		resolveImageAccess: options.resolveImageAccess
	});

	return {
		adapter: new TracedAdapter(inner),
		invalidate: () => {
			profiles = buildProfiles();
		}
	};
}
