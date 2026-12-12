/**
 * Wire-level compatibility for the LobsterAI plan endpoint.
 *
 * The first-party LobsterAI client ships a `lobsterai-model-compat` extension
 * that rewrites outgoing OpenAI-compatible payloads before they hit
 * `/api/proxy/v1/chat/completions`. This plugin talks to that same endpoint
 * directly, so it must reproduce those rewrites itself; otherwise the server
 * answers with the exact failures the client never produces:
 *
 *   - `500 {"code":500,"message":"服务器内部错误"}` — a replayed assistant
 *     message with `tool_calls` but no `reasoning_content` (DeepSeek family).
 *   - `角色信息不正确` / `role 'developer' is not allowed` — pi-ai emits a
 *     `developer` role for reasoning models, which the plan endpoint rejects.
 *   - `API 密钥无效` / `invalid temperature` / `lobsterai_options: model does
 *     not have a valid thinkingConfig` — Kimi K3 fixes sampling server-side
 *     and rejects any client-supplied sampling or options fields.
 *
 * Reference: `resources/cfmind/third-party-extensions/lobsterai-model-compat/`
 * (`kimiK3StreamWrapper.ts`, `requestOptions.ts`) and
 * `dist-electron/shared/providers/modelRuntimeProfiles.js` in the client.
 *
 * @module dsh-connect-lobsterai/compat
 */

/** Fields Kimi K3 fixes server-side; sending any of them fails the request. */
const KIMI_FIXED_SAMPLING_FIELDS = [
	"temperature",
	"top_p",
	"n",
	"presence_penalty",
	"frequency_penalty"
];

/** Fields that must never reach the plan endpoint from a foreign caller. */
const FOREIGN_PAYLOAD_FIELDS = [
	"thinking",
	"reasoningEffort",
	"reasoning",
	"lobsterai_options"
];

/**
 * Whether a model id belongs to the Kimi K3 family.
 *
 * The plan maps `yd-ultra` onto a K3 model too, so the virtual id must be
 * treated the same way (it is replaced by `resolveVirtualModelId` first, but
 * keeping it here makes the payload rewrite correct even if that mapping is
 * ever bypassed).
 *
 * @param {string} modelId
 */
export function isKimiK3Model(modelId) {
	return /kimi|k3|moonshot/i.test(modelId) || modelId === "yd-ultra";
}

/**
 * Whether a model id is one of LobsterAI's virtual presets.
 *
 * These are not executable model ids: the endpoint rejects them with
 * `不支持的模型: yd-fast (allowed providers: LobsterAI)`. The client resolves
 * them through `/api/models/{id}/resolve` to a real model first.
 *
 * @param {string} modelId
 */
export function isVirtualModel(modelId) {
	return modelId === "yd-fast" || modelId === "yd-ultra";
}

/**
 * Map a virtual preset to a real, executable model id.
 *
 * The server's resolver is authoritative, but its answer is a fixed preset
 * mapping (verified against `/api/models/{id}/resolve` on 2026-11-09):
 * `yd-fast` → `deepseek-flash` (balanced), `yd-ultra` → `kimi-k3.1-pro`
 * (ultimate). Resolving on every turn would add a round trip and a failure
 * mode; the mapping is applied statically and can be overridden with the
 * `VIRTUAL_MODEL_MAP` constant if the presets ever change.
 *
 * @param {string} modelId
 * @returns {string}
 */
export const VIRTUAL_MODEL_MAP = Object.freeze({
	"yd-fast": "deepseek-flash",
	"yd-ultra": "kimi-k3.1-pro"
});

export function resolveVirtualModelId(modelId) {
	return VIRTUAL_MODEL_MAP[modelId] ?? modelId;
}

/**
 * Rewrite one outgoing OpenAI-compatible payload in place.
 *
 * This mirrors the client's `applyKimiK3PayloadContract` plus the replay
 * policy's `reasoning_content` guard. It is deliberately defensive about
 * shapes: the object comes from pi-ai, not from untrusted input, but a missing
 * field must never turn into a thrown error mid-turn.
 *
 * @param {unknown} payload the params pi-ai is about to POST
 * @param {string} modelId the model the request is for (already resolved)
 * @returns {unknown} the same object, mutated
 */
export function compatPayload(payload, modelId) {
	if (!payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
	const p = /** @type {Record<string, unknown>} */ (payload);

	// A virtual id should never survive to the wire; belt-and-braces in case a
	// caller forgot to resolve it.
	if (isVirtualModel(p.model)) p.model = resolveVirtualModelId(p.model);

	if (Array.isArray(p.messages)) {
		for (const message of p.messages) {
			if (!message || typeof message !== "object" || Array.isArray(message)) continue;
			const m = /** @type {Record<string, unknown>} */ (message);
			// The endpoint only accepts `system`; pi-ai emits `developer` for
			// reasoning models (compat.supportsDeveloperRole).
			if (m.role === "developer") m.role = "system";
			// Replayed assistant tool calls must carry `reasoning_content`, even
			// an empty string, or the DeepSeek-family upstream returns a bare 500.
			if (
				m.role === "assistant" &&
				Array.isArray(m.tool_calls) &&
				m.tool_calls.length > 0 &&
				!("reasoning_content" in m)
			) {
				m.reasoning_content = "";
			}
		}
	}

	if (isKimiK3Model(modelId)) {
		for (const field of FOREIGN_PAYLOAD_FIELDS) delete p[field];
		for (const field of KIMI_FIXED_SAMPLING_FIELDS) delete p[field];
		p.reasoning_effort = "max";
	} else {
		// No first-party caller sends these; drop them so a stray field can
		// never make an otherwise valid request fail with
		// "model does not have a valid thinkingConfig".
		delete p.lobsterai_options;
		delete p.reasoningEffort;
		delete p.thinking;
	}

	return p;
}
