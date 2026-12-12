/**
 * The plan's model directory.
 *
 * The server is the authority for which models the account may use, so the
 * directory is read from the server and cached for a short while. A static
 * copy of the same list is kept as a fallback so the model picker is never
 * empty, not even before the first successful read.
 *
 * @module dsh-connect-lobsterai/catalog
 */

import { CATALOG_TTL_MS, FALLBACK_MODELS } from "./constants.js";

/** Read a number out of a server field that may be missing or a string. */
function num(value, fallback) {
	const parsed = typeof value === "string" ? Number(value) : value;
	return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Read a boolean out of a server field that may be missing. */
function bool(value, fallback = false) {
	if (typeof value === "boolean") return value;
	if (value === "true") return true;
	if (value === "false") return false;
	return fallback;
}

/**
 * Normalize one model record from the server.
 *
 * @param {unknown} raw
 * @returns {{id: string, name: string, contextWindow: number, maxTokens: number, reasoning: boolean, multimodal: boolean, accessible: boolean, busy: boolean, costMultiplier: number} | undefined}
 */
export function normalizeModel(raw) {
	if (!raw || typeof raw !== "object") return undefined;
	const record = /** @type {Record<string, unknown>} */ (raw);
	const id = typeof record.id === "string" ? record.id : typeof record.modelId === "string" ? record.modelId : undefined;
	if (!id || id.length === 0) return undefined;
	const modalities = Array.isArray(record.inputModalities) ? record.inputModalities : undefined;
	const multimodal = bool(record.multimodal, bool(record.supportsImage, modalities?.includes("image") ?? false));
	const label =
		typeof record.modelName === "string" && record.modelName.length > 0
			? record.modelName
			: typeof record.name === "string" && record.name.length > 0
				? record.name
				: id;
	return {
		id,
		name: label,
		contextWindow: num(record.contextWindow ?? record.contextLength ?? record.context_window, 131072),
		maxTokens: num(record.maxTokens ?? record.maxOutputTokens ?? record.max_tokens, 65536),
		reasoning: bool(record.reasoning ?? record.supportsReasoning ?? record.supportsThinking ?? record.thinking, false),
		multimodal,
		accessible: bool(record.accessible ?? record.enabled, true),
		busy: bool(record.busy ?? record.busyLevel !== undefined, false),
		costMultiplier: num(record.costMultiplier, 1),
		presetId: typeof record.presetId === "string" ? record.presetId : undefined,
		description: typeof record.description === "string" ? record.description : undefined
	};
}

/**
 * The static directory used before the first successful server read.
 *
 * @returns {ReturnType<typeof normalizeModel>[]}
 */
export function fallbackModels() {
	return FALLBACK_MODELS.map((model) => normalizeModel(model));
}

/**
 * A cached view of the server's model directory.
 */
export class ModelCatalog {
	#fetch;
	#ttlMs;
	#models = [];
	#fetchedAt = 0;
	#inflight = null;
	#error = undefined;

	/**
	 * @param {() => Promise<unknown[]>} fetchModels reads the server's directory
	 * @param {number} [ttlMs] how long a directory may be reused
	 */
	constructor(fetchModels, ttlMs = CATALOG_TTL_MS) {
		this.#fetch = fetchModels;
		this.#ttlMs = ttlMs;
		this.#models = fallbackModels();
	}

	/** The models to show right now. */
	current() {
		return this.#models;
	}

	/** Whether the directory came from the server rather than the fallback. */
	isLive() {
		return this.#fetchedAt > 0 && Date.now() - this.#fetchedAt < this.#ttlMs;
	}

	/** The last error seen while refreshing, if any. */
	lastError() {
		return this.#error;
	}

	/**
	 * Re-read the directory when the cached one has expired.
	 *
	 * A failed refresh keeps the previous directory: an unreachable server
	 * must not empty the model picker.
	 *
	 * @param {{force?: boolean}} [options]
	 */
	async refresh(options = {}) {
		const expired = Date.now() - this.#fetchedAt >= this.#ttlMs;
		if (!options.force && !expired) return this.#models;
		if (this.#inflight) return this.#inflight;
		this.#inflight = (async () => {
			try {
				const raw = await this.#fetch();
				const models = raw.map((model) => normalizeModel(model)).filter((model) => model !== undefined);
				if (models.length > 0) {
					this.#models = models;
					this.#fetchedAt = Date.now();
					this.#error = undefined;
				}
			} catch (error) {
				this.#error = error instanceof Error ? error.message : String(error);
			} finally {
				this.#inflight = null;
			}
			return this.#models;
		})();
		return this.#inflight;
	}
}
