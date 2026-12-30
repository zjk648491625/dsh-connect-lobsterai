/**
 * dsh-connect-lobsterai
 *
 * Brings the LobsterAI plan models into the harness.
 *
 * The plugin reads the signed-in account out of the local LobsterAI client and
 * talks to the official server with that account's own token, so the user
 * never signs in twice, never copies a key, and never has to keep the
 * LobsterAI client running for the models to work.
 *
 * @module dsh-connect-lobsterai
 */

import { readFile, stat } from "node:fs/promises";
import { createConnection } from "node:net";
import {
	claimCheckin,
	fetchActivityContext,
	fetchActivitySlot,
	fetchAvailableModels,
	fetchProfileSummary
} from "./api.js";
import { readClientVersion, refreshAccessToken, tokenExpiry } from "./auth.js";
import { createLobsterAdapter } from "./adapter.js";
import { resolveImageAttachmentAccess } from "@deepseek-ai/dsh-llm";
import { ModelCatalog } from "./catalog.js";
import {
	ACTION_PATH,
	CATALOG_TTL_MS,
	CREDITS_TTL_MS,
	PLUGIN_NAME,
	PROVIDER_DISPLAY_NAME,
	PROVIDER_ID,
	PROXY_BASE_URL,
	SIGNIN_TTL_MS,
	STATUS_PATH
} from "./constants.js";
import { readAccount } from "./credentials.js";
import { loopbackStatePath } from "./paths.js";
import { SettingsStore } from "./settings.js";

export const name = PLUGIN_NAME;

/** The host services this plugin needs before it may mount. */
export const inject = ["llm"];

/** Answer a request with a JSON document. */
function json(res, status, body) {
	res.statusCode = status;
	res.setHeader("content-type", "application/json; charset=utf-8");
	res.setHeader("cache-control", "no-store");
	res.end(JSON.stringify(body));
}

/** Whether a hostname names this machine. */
function isLocalHostname(hostname) {
	const value = hostname.toLowerCase();
	return value === "localhost" || value === "127.0.0.1" || value === "::1" || value === "[::1]";
}

/**
 * Whether the request's Host header names this machine.
 *
 * The routes below are loopback-only: they hand out the account's balance and
 * let a browser trigger a check-in, so a page on another machine must not be
 * able to drive them.
 */
function hostIsLocal(req) {
	const host = req.headers.host;
	if (typeof host !== "string" || host.trim().length === 0) return false;
	const hostname = host.startsWith("[") ? host.slice(1, host.indexOf("]")) : host.split(":")[0];
	if (isLocalHostname(hostname)) return true;
	const localAddress = req.socket?.localAddress;
	if (typeof localAddress !== "string") return false;
	return localAddress.replace(/^\[|\]$/g, "") === hostname.replace(/^\[|\]$/g, "");
}

/**
 * Whether a browser-sent Origin may drive the route.
 *
 * An absent Origin passes: that is the shape of a non-browser client.
 */
function originIsLocal(req) {
	const origin = req.headers.origin;
	if (typeof origin !== "string" || origin.trim().length === 0) return true;
	try {
		return isLocalHostname(new URL(origin).hostname);
	} catch {
		return false;
	}
}

/** Whether the request may drive the plugin's routes at all. */
function requireLocal(req, res) {
	if (!hostIsLocal(req)) {
		json(res, 403, { error: "host-not-trusted" });
		return false;
	}
	if (!originIsLocal(req)) {
		json(res, 403, { error: "origin-not-trusted" });
		return false;
	}
	return true;
}

/** Read the action out of a request url. */
function actionOf(url) {
	return queryOf(url).get("action") ?? "";
}

/** Parse a request url into query parameters (never throws on a bad url). */
function queryOf(url) {
	try {
		return new URL(url ?? "", "http://127.0.0.1").searchParams;
	} catch {
		return new URLSearchParams();
	}
}

/**
 * Resolve which upstream the plan is reached through.
 *
 * `direct` talks to the official server with the account token, which is what
 * makes the plugin work while the client is closed. `local-proxy` goes through
 * the client's loopback proxy instead and authenticates with the proxy token;
 * it only exists while the client runs, so it is never the default. `auto`
 * prefers direct and falls back to the proxy for the models the server refuses.
 *
 * @param {import("./settings.js").SettingsStore} settings
 */
function createChannelResolver(settings) {
	const state = { mode: "direct", baseUrl: PROXY_BASE_URL, proxyToken: undefined, port: undefined, alive: false, checkedAt: 0 };

	/**
	 * Is something actually listening on the proxy port?
	 *
	 * The loopback state file outlives the client that wrote it, so the file
	 * alone proves nothing: a stale token would just produce ECONNREFUSED.
	 */
	function probePort(port) {
		return new Promise((resolve) => {
			const socket = createConnection({ host: "127.0.0.1", port });
			const done = (result) => {
				socket.destroy();
				resolve(result);
			};
			socket.setTimeout(400);
			socket.once("connect", () => done(true));
			socket.once("timeout", () => done(false));
			socket.once("error", () => done(false));
		});
	}

	/** Re-read the client's loopback state, at most every few seconds. */
	async function refresh() {
		if (Date.now() - state.checkedAt < 5_000) return;
		state.checkedAt = Date.now();
		const loopback = await readLoopbackState();
		state.proxyToken = loopback.proxyToken;
		state.port = loopback.port;
		state.alive = typeof loopback.port === "number" ? await probePort(loopback.port) : false;
	}

	return {
		/** The channel to use right now, cheap enough to call per model build. */
		current() {
			const preference = settings.get("channelMode");
			const proxyUsable = state.alive && typeof state.port === "number" && typeof state.proxyToken === "string";

			if (preference === "local-proxy" && proxyUsable) {
				state.mode = "local-proxy";
				state.baseUrl = `http://127.0.0.1:${state.port}/v1`;
			} else {
				// Direct is the default and also the fallback: the client being
				// closed must never break the plan, even if the proxy was pinned.
				state.mode = "direct";
				state.baseUrl = PROXY_BASE_URL;
			}
			return { mode: state.mode, baseUrl: state.baseUrl, active: state.mode };
		},

		/** The proxy token, when the proxy channel is in use. */
		proxyToken() {
			return state.proxyToken;
		},

		async ensureFresh() {
			state.checkedAt = 0;
			await refresh();
		},

		/** True when the client is running and its proxy accepts connections. */
		proxyAvailable() {
			return state.alive;
		}
	};
}

/**
 * The account's token, kept fresh.
 *
 * The token is read from the LobsterAI client on demand and refreshed through
 * the official refresh endpoint when it is about to expire. Nothing is cached
 * on disk by the plugin itself.
 */
class TokenManager {
	#token;
	#expiresAt = 0;
	#inflight = null;
	#account = null;
	#clientVersion = "";
	#onRefreshed;

	constructor(onRefreshed) {
		this.#onRefreshed = onRefreshed;
	}

	/** The version the plugin reports to the server. */
	async clientVersion() {
		if (this.#clientVersion.length === 0) this.#clientVersion = await readClientVersion();
		return this.#clientVersion;
	}

	/** A token that is good for at least another minute. */
	async current() {
		if (this.#token && this.#expiresAt - Date.now() > 60_000) return this.#token;
		return this.refresh();
	}

	/** Read the account from the client and refresh the token if needed. */
	async refresh() {
		if (this.#inflight) return this.#inflight;
		this.#inflight = (async () => {
			try {
				const account = await readAccount();
				this.#account = account;
				const expiry = tokenExpiry(account.accessToken);
				if (account.accessToken && expiry !== undefined && expiry - Date.now() > 60_000) {
					this.#token = account.accessToken;
					this.#expiresAt = expiry;
					return this.#token;
				}
				if (!account.refreshToken) {
					throw new Error("LobsterAI 登录态已过期，请重新在 LobsterAI 客户端登录");
				}
				const refreshed = await refreshAccessToken({
					refreshToken: account.refreshToken,
					firstKeyfrom: account.firstKeyfrom,
					latestKeyfrom: account.latestKeyfrom,
					uuid: account.uuid,
					userId: account.userId,
					version: await this.clientVersion()
				});
				this.#token = refreshed.accessToken;
				this.#expiresAt = tokenExpiry(refreshed.accessToken) ?? Date.now() + 25 * 24 * 3600 * 1000;
				await this.#onRefreshed?.(refreshed, account);
				return this.#token;
			} finally {
				this.#inflight = null;
			}
		})();
		return this.#inflight;
	}

	/** The account the token belongs to. */
	account() {
		return this.#account;
	}

	/** When the current token expires, in milliseconds since the epoch. */
	expiresAt() {
		return this.#expiresAt;
	}
}

/**
 * Write a refreshed token back into the LobsterAI client.
 *
 * Off unless the user asks for it: the client owns its own database, and a
 * plugin that writes there has to be right every time.
 */
async function writeTokenBack(refreshed) {
	const { DatabaseSync } = await import("node:sqlite");
	const { lobsterDatabasePath } = await import("./paths.js");
	const database = lobsterDatabasePath();
	const db = new DatabaseSync(database);
	try {
		const columns = db.prepare("PRAGMA table_info(kv)").all().map((row) => row.name);
		const hasUpdatedAt = columns.includes("updated_at");
		// Merge into whatever the client already keeps, so a field this plugin
		// does not know about is never dropped by a write.
		let existing = {};
		const row = db.prepare("SELECT value FROM kv WHERE key = ?").get("auth_tokens");
		if (row !== undefined && typeof row.value === "string") {
			try {
				existing = JSON.parse(row.value);
			} catch {
				existing = {};
			}
		}
		const payload = JSON.stringify({ ...existing, ...refreshed });
		if (hasUpdatedAt) {
			db.prepare("INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, ?)").run("auth_tokens", payload, Date.now());
		} else {
			db.prepare("INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)").run("auth_tokens", payload);
		}
	} finally {
		db.close();
	}
}

/**
 * Read the local proxy state of the LobsterAI client.
 *
 * The client runs a loopback proxy that only exists while the client runs.
 * It is a fallback channel, never a requirement.
 */
async function readLoopbackState() {
	try {
		const raw = await readFile(loopbackStatePath(), "utf8");
		const parsed = JSON.parse(raw);
		const port = parsed?.ports?.tokenProxy;
		return {
			proxyToken: typeof parsed?.proxyToken === "string" ? parsed.proxyToken : undefined,
			port: typeof port === "number" ? port : undefined
		};
	} catch {
		return { proxyToken: undefined, port: undefined };
	}
}

/**
 * The plugin's view of the world: the account, its balance, the models and
 * the daily check-in.
 */
class LobsterSession {
	#tokens;
	#catalog;
	#settings;
	#channel;
	#credits = { total: undefined, items: [], fetchedAt: 0, error: undefined };
	#signin = { fetchedAt: 0, error: undefined };

	constructor(tokens, catalog, settings, channel) {
		this.#tokens = tokens;
		this.#catalog = catalog;
		this.#settings = settings;
		this.#channel = channel;
	}

	/** Read the balance, at most once per minute. */
	async credits(options = {}) {
		const fresh = Date.now() - this.#credits.fetchedAt < CREDITS_TTL_MS;
		if (!options.force && fresh) return this.#credits;
		try {
			const token = await this.#tokens.current();
			const summary = await fetchProfileSummary({
				accessToken: token,
				clientVersion: await this.#tokens.clientVersion()
			});
			const items = Array.isArray(summary?.creditItems) ? summary.creditItems : [];
			this.#credits = {
				total: typeof summary?.totalCreditsRemaining === "number" ? summary.totalCreditsRemaining : undefined,
				items: items.map((item) => ({
					type: typeof item?.type === "string" ? item.type : "unknown",
					label: typeof item?.label === "string" ? item.label : undefined,
					labelEn: typeof item?.labelEn === "string" ? item.labelEn : undefined,
					creditsRemaining: typeof item?.creditsRemaining === "number" ? item.creditsRemaining : undefined,
					expiresAt: typeof item?.expiresAt === "string" ? item.expiresAt : undefined
				})),
				fetchedAt: Date.now(),
				error: undefined
			};
		} catch (error) {
			this.#credits = { ...this.#credits, error: error instanceof Error ? error.message : String(error) };
		}
		return this.#credits;
	}

	/** Read the check-in state, at most once every few minutes. */
	async signin(options = {}) {
		const fresh = Date.now() - this.#signin.fetchedAt < SIGNIN_TTL_MS;
		if (!options.force && fresh) return this.#signin;
		try {
			const token = await this.#tokens.current();
			const clientVersion = await this.#tokens.clientVersion();
			const slot = await fetchActivitySlot({ accessToken: token, clientVersion });
			const activityCode = typeof slot?.activityCode === "string" ? slot.activityCode : undefined;
			const configRevision = slot?.configRevision;
			const context = await fetchActivityContext({
				accessToken: token,
				clientVersion,
				activityCode,
				configRevision
			});
			const state = context?.state ?? {};
			this.#signin = {
				activityCode,
				configRevision,
				rewardCredits: typeof state.rewardCredits === "number" ? state.rewardCredits : undefined,
				claimed: typeof state.claimedToday === "boolean" ? state.claimedToday : undefined,
				claimedDays: typeof state.claimedDays === "number" ? state.claimedDays : undefined,
				claimedCredits: typeof state.claimedCredits === "number" ? state.claimedCredits : undefined,
				totalDays: typeof state.totalDays === "number" ? state.totalDays : undefined,
				timezone: typeof state.timezone === "string" ? state.timezone : undefined,
				fetchedAt: Date.now(),
				error: undefined
			};
		} catch (error) {
			this.#signin = { ...this.#signin, error: error instanceof Error ? error.message : String(error) };
		}
		return this.#signin;
	}

	/** Claim the daily check-in. */
	async claim(options = {}) {
		const state = await this.signin({ force: true });
		if (state.claimed === true) return { ...state, alreadyClaimed: true };
		const token = await this.#tokens.current();
		const clientVersion = await this.#tokens.clientVersion();
		const result = await claimCheckin({
			accessToken: token,
			clientVersion,
			activityCode: state.activityCode,
			configRevision: state.configRevision,
			idempotencyKey: options.idempotencyKey
		});
		this.#signin = { ...state, fetchedAt: 0 };
		await this.signin({ force: true });
		return result;
	}

	/** The document the plugin card reads. */
	async status() {
		const settings = this.#settings.all();
		const account = this.#tokens.account();
		let loggedIn = false;
		let error;
		try {
			await this.#tokens.current();
			loggedIn = true;
		} catch (failure) {
			error = failure instanceof Error ? failure.message : String(failure);
		}
		// A stale directory is worse than a slow one: read it now when the
		// cached copy has expired, so the card never shows the fallback list
		// while the server is reachable.
		if (!this.#catalog.isLive()) await this.#catalog.refresh();
		const credits = await this.credits();
		const signin = await this.signin();
		// The settings list needs EVERY usable model so a disabled one stays
		// visible and can be re-enabled. Filtering by hiddenModelIds belongs in
		// the adapter's visibleModels() (the model picker), not in this status
		// document — otherwise unchecking a row makes it vanish from the list.
		const models = this.#catalog.current().filter((model) => model.accessible !== false);
		return {
			ok: loggedIn,
			plugin: PLUGIN_NAME,
			provider: PROVIDER_ID,
			displayName: PROVIDER_DISPLAY_NAME,
			loggedIn,
			account: account
				? {
						nickname: account.nickname,
						yid: account.yid,
						userId: account.userId
					}
				: undefined,
			tokenExpiresAt: this.#tokens.expiresAt() || undefined,
			channel: this.#channel.current().active,
			channelPreference: settings.channelMode,
			proxyAvailable: this.#channel.proxyAvailable(),
			credits: {
				total: credits.total,
				items: credits.items,
				error: credits.error
			},
			models: models.map((model) => ({
				id: model.id,
				name: model.name,
				contextWindow: model.contextWindow,
				maxTokens: model.maxTokens,
				reasoning: model.reasoning,
				multimodal: model.multimodal,
				busy: model.busy,
				costMultiplier: model.costMultiplier
			})),
			signin: {
				activityCode: signin.activityCode,
				rewardCredits: signin.rewardCredits,
				claimed: signin.claimed,
				claimedDays: signin.claimedDays,
				claimedCredits: signin.claimedCredits,
				totalDays: signin.totalDays,
				timezone: signin.timezone,
				error: signin.error
			},
			settings,
			catalogLive: this.#catalog.isLive(),
			catalogError: this.#catalog.lastError(),
			error
		};
	}
}

/**
 * Mount the plugin.
 *
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
export function apply(ctx) {
	const settings = new SettingsStore();
	void settings.load();

	const channel = createChannelResolver(settings);
	void channel.ensureFresh();

	const tokens = new TokenManager(async (refreshed) => {
		if (settings.get("syncTokenToLobsterAI") !== true) return;
		try {
			await writeTokenBack(refreshed);
			ctx.logger.info("dsh-connect-lobsterai: 已把刷新后的登录态写回 LobsterAI 客户端");
		} catch (error) {
			ctx.logger.warn(`dsh-connect-lobsterai: 写回登录态失败：${error instanceof Error ? error.message : String(error)}`);
		}
	});

	const catalog = new ModelCatalog(async () => {
		const token = await tokens.current();
		return fetchAvailableModels({
			accessToken: token,
			clientVersion: await tokens.clientVersion()
		});
	});

	const { adapter, invalidate } = createLobsterAdapter({
		catalog,
		clientVersion: () => tokens.clientVersion(),
		// Lazy per-request reads: the host's attachment service and read-only image
		// path mapping are looked up when a request is made, never cached at load.
		resolveAttachments: () => ctx.get("attachments"),
		resolveImageAccess: (attachments, ref) => resolveImageAttachmentAccess(
			attachments,
			(hostPath) => ctx.get("fs")?.processPathFromHostPath(hostPath),
			ref
		),
		// The same filter the card uses, so a model hidden in the settings page
		// disappears from the model picker too. `enabled: false` retires the
		// whole route: an empty model list is how a provider says "not offered".
		visibleModels: (model) => {
			if (settings.get("enabled") === false) return false;
			if (!model.accessible) return false;
			const hidden = settings.get("hiddenModelIds") ?? [];
			return !hidden.includes(model.id);
		},
		resolveAccessToken: async () => {
			// The proxy accepts its own token, not the account token; sending the
			// account token there would be rejected as an invalid proxy token.
			if (channel.current().mode === "local-proxy") {
				const proxyToken = channel.proxyToken();
				if (typeof proxyToken === "string" && proxyToken.length > 0) return proxyToken;
			}
			return tokens.current();
		},
		resolveChannel: () => channel.current()
	});

	const session = new LobsterSession(tokens, catalog, settings, channel);
	const settingsNs = ctx.fiber.entry?.options?.id ?? PLUGIN_NAME;

	// Read the directory once at mount so the model picker is filled without
	// waiting for the first tick.
	void catalog.refresh().then(() => {
		// The promise settles after this setup body finishes, so the helper
		// below is initialised by then.
		announceModelCatalog();
	});

	const releaseAdapter = ctx.llm.registerAdapter([PROVIDER_ID], adapter);

	/**
	 * Rebuild the route and announce it to the host.
	 *
	 * `invalidate()` alone only swaps the plugin's own profiles: the client
	 * caches the model catalog per connection and refreshes it on
	 * `llm/adapters-updated` (see `dsh-client-ui-model-selection`), an event the
	 * host publishes from the llm service whenever a route set is committed.
	 * Replacing the route set with itself is the documented no-op way to
	 * republish it, so a model hidden in the settings page — or a catalog
	 * refresh that discovered new models — reaches the picker immediately
	 * instead of after a reconnect.
	 */
	const announceModelCatalog = () => {
		invalidate();
		try {
			releaseAdapter.replace([PROVIDER_ID]);
		} catch (error) {
			ctx.logger.warn(
				`dsh-connect-lobsterai: 模型目录变更已生效，但通知宿主失败：${error instanceof Error ? error.message : String(error)}`
			);
		}
	};
	const releaseDirectory = ctx.llm.registerConfigurableProviders([
		{
			provider: PROVIDER_ID,
			displayName: PROVIDER_DISPLAY_NAME,
			settingsNs,
			settingsPath: [],
			declared: false
		}
	]);
	ctx.llm.registerModelDiscovery(settingsNs, async (_request, _signal) => {
		if (!catalog.isLive()) await catalog.refresh();
		const models = catalog.current();
		return models
			.filter((model) => model.accessible)
			.map((model) => ({
				id: model.id,
				name: model.name,
				contextWindow: model.contextWindow,
				maxTokens: model.maxTokens,
				inputModalities: model.multimodal ? ["text", "image"] : ["text"]
			}));
	});

	try {
		ctx.effect(() => () => {
			releaseAdapter?.();
			releaseDirectory?.();
		});
	} catch {
		releaseAdapter?.();
		releaseDirectory?.();
	}

	/** Re-read everything the status document shows. */
	const refreshAll = async () => {
		await catalog.refresh();
		announceModelCatalog();
		await session.credits({ force: true });
		await session.signin({ force: true });
	};

	/**
	 * Ask the registered route for one tiny completion.
	 *
	 * This goes through the same adapter the chat turns use, so a green result
	 * here means the whole chain works: the client's token, the upstream proxy,
	 * the capability headers and the stream assembly.
	 *
	 * With `complex`, the request is shaped like a real agent turn — a system
	 * prompt, a tool definition, a replayed assistant tool call and its result.
	 * Those are exactly the shapes that used to make the plan endpoint answer
	 * `500 服务器内部错误` / `角色信息不正确` before the compatibility layer,
	 * so this is the regression check for the reported failures.
	 */
	const selfTest = async ({ complex = false, model: requested } = {}) => {
		const started = Date.now();
		const models = catalog.current().filter((model) => model.accessible && model.busy !== true);
		const probe = (requested ? models.find((m) => m.id === requested) : undefined)
			?? models.find((model) => model.id === "deepseek-flash") ?? models[0];
		if (probe === undefined) return { ok: false, error: "模型目录为空，无法自检" };
		const messages = complex
			? [
					{ role: "system", content: [{ type: "text", text: "你是代码助手，请简短回复。" }], source: { kind: "system-prompt" } },
					{ role: "user", content: [{ type: "text", text: "列出文件，然后只回复两个字：通了" }], source: { kind: "user" } },
					{ role: "assistant", content: [{ type: "text", text: "好的" }, { type: "tool-call", id: "call_probe_1", name: "list_files", arguments: { path: "." } }], source: { kind: "model", provider: PROVIDER_ID, model: probe.id } },
					{ role: "user", content: [{ type: "tool-result", toolCallId: "call_probe_1", content: [{ type: "text", text: "a.txt" }], isError: false }], source: { kind: "tool", callId: "call_probe_1" } }
				]
			: [{ role: "user", content: [{ type: "text", text: "只回复两个字：通了" }] }];
		try {
			let text = "";
			let chunks = 0;
			for await (const chunk of adapter.stream({
				provider: PROVIDER_ID,
				model: probe.id,
				messages,
				tools: complex ? [{ name: "list_files", description: "List files", parameters: { type: "object", properties: { path: { type: "string" } } } }] : undefined,
				// Reasoning models can spend most of a short budget on thinking;
				// 512 leaves room for an actual text reply so a green result is visible.
				maxTokens: 512
			})) {
				chunks++;
				if (chunk.type === "text-delta") text += chunk.text ?? "";
			}
			const reply = text.trim().length > 0 ? text.slice(0, 200) : `(stream ok, ${chunks} chunks, no text — reasoning-only model)`;
			return { ok: true, model: probe.id, complex, reply, elapsedMs: Date.now() - started };
		} catch (error) {
			return {
				ok: false,
				model: probe.id,
				complex,
				elapsedMs: Date.now() - started,
				error: error instanceof Error ? error.message : String(error)
			};
		}
	};

	ctx.inject(["webServer"], (webCtx) => {
		webCtx.effect(() => {
			const disposeStatus = webCtx.webServer.register({
				kind: "exact",
				path: STATUS_PATH,
				handler: async (req, res) => {
					if (req.method !== "GET") {
						json(res, 405, { error: "method not allowed" });
						return;
					}
					if (!requireLocal(req, res)) return;
					try {
						json(res, 200, await session.status());
					} catch (error) {
						json(res, 500, { error: error instanceof Error ? error.message : String(error) });
					}
				}
			});
			const disposeAction = webCtx.webServer.register({
				kind: "exact",
				path: ACTION_PATH,
				handler: async (req, res) => {
					if (req.method !== "POST") {
						json(res, 405, { error: "method not allowed" });
						return;
					}
					if (!requireLocal(req, res)) return;
					const action = actionOf(req.url);
					try {
						switch (action) {
							case "refresh-models": {
								const startedAt = Date.now();
								await catalog.refresh({ force: true });
								announceModelCatalog();
								const models = catalog.current().filter((model) => model.accessible);
								json(res, 200, {
									ok: true,
									action,
									message: catalog.lastError() === undefined
										? `已刷新模型目录：${models.length} 个可用模型`
										: `模型目录刷新失败，仍使用上次结果：${catalog.lastError()}`,
									models: models.length,
									catalogLive: catalog.isLive(),
									elapsedMs: Date.now() - startedAt
								});
								return;
							}
							case "refresh-credits": {
								const startedAt = Date.now();
								const fresh = await session.credits({ force: true });
								json(res, 200, {
									ok: true,
									action,
									message: typeof fresh.total === "number"
										? `积分已刷新：${fresh.total}`
										: "积分已刷新",
									credits: fresh.total,
									elapsedMs: Date.now() - startedAt
								});
								return;
							}
							case "refresh-login": {
								const startedAt = Date.now();
								await tokens.refresh();
								const account = tokens.account();
								json(res, 200, {
									ok: true,
									action,
									message: `登录态有效，到期 ${new Date(tokens.expiresAt()).toLocaleString()}`,
									account: account ? { nickname: account.nickname, userId: account.userId } : undefined,
									tokenExpiresAt: tokens.expiresAt() || undefined,
									elapsedMs: Date.now() - startedAt
								});
								return;
							}
							case "claim-checkin": {
								const startedAt = Date.now();
								const claimed = await session.claim();
								// Re-read the check-in panel: the claim itself answers with
								// the server ack, while the panel holds the new totals.
								const after = await session.signin({ force: true }).catch(() => undefined);
								const already = claimed?.alreadyClaimed === true;
								json(res, 200, {
									ok: true,
									action,
									alreadyClaimed: already,
									message: already
										? "今日已签到，无需重复领取"
										: typeof after?.rewardCredits === "number"
											? `签到完成，今日奖励 ${after.rewardCredits} 积分`
											: "签到完成",
									signin: after,
									elapsedMs: Date.now() - startedAt
								});
								return;
							}
							case "refresh-all": {
								const startedAt = Date.now();
								await refreshAll();
								const fresh = await session.status().catch(() => undefined);
								json(res, 200, {
									ok: true,
									action,
									message: "已刷新全部状态",
									credits: fresh?.credits?.total,
									models: fresh?.models?.length,
									elapsedMs: Date.now() - startedAt
								});
								return;
							}
							case "update-settings": {
								const body = await readBody(req);
								const beforeChannel = settings.get("channelMode");
								const beforeEnabled = settings.get("enabled");
								const beforeHidden = JSON.stringify(settings.get("hiddenModelIds") ?? []);
								const next = await settings.update(body ?? {});
								// The upstream address is baked into each model
								// descriptor, so a channel change needs a rebuild.
								const channelChanged = settings.get("channelMode") !== beforeChannel;
								// The model list is built from the settings too: hiding a
								// model (or switching the route off) has to reach an open
								// picker, so the change is announced rather than merely
								// applied to this process.
								const modelsChanged =
									settings.get("enabled") !== beforeEnabled ||
									JSON.stringify(settings.get("hiddenModelIds") ?? []) !== beforeHidden;
								if (channelChanged) {
									await channel.ensureFresh();
								}
								if (channelChanged || modelsChanged) {
									announceModelCatalog();
								}
								json(res, 200, {
									ok: true,
									action,
									message: "设置已保存",
									settings: next
								});
								return;
							}
							case "open-lobsterai": {
								json(res, 200, { ok: true, path: await locateClient() });
								return;
							}
							case "self-test": {
								const q = queryOf(req.url);
								json(res, 200, await selfTest({
									complex: q.get("complex") === "1",
									model: q.get("model") ?? undefined
								}));
								return;
							}
							default:
								json(res, 400, { error: `unknown action: ${action}` });
								return;
						}
					} catch (error) {
						json(res, 500, { error: error instanceof Error ? error.message : String(error) });
					}
				}
			});
			return () => {
				disposeStatus?.();
				disposeAction?.();
			};
		});
	});

	/** Claim the daily check-in when the user opted in and it is unclaimed. */
	const autoCheckin = async () => {
		try {
			if (!settings.get("autoCheckin")) return;
			const state = await session.signin();
			if (state.claimed === false) await session.claim();
		} catch (error) {
			ctx.logger.warn(
				`dsh-connect-lobsterai: 自动签到未完成: ${error instanceof Error ? error.message : String(error)}`
			);
		}
	};

	// Keep the model list and the balance fresh without being asked.
	const timer = setInterval(() => {
		void catalog.refresh();
		void session.credits();
		void autoCheckin();
	}, CATALOG_TTL_MS);
	timer.unref?.();
	ctx.effect(() => () => clearInterval(timer));

	ctx.logger.info("dsh-connect-lobsterai: 已挂载，等待本机 LobsterAI 登录态");
}

/** Read a request body as JSON, tolerating an empty body. */
async function readBody(req) {
	const chunks = [];
	for await (const chunk of req) chunks.push(chunk);
	if (chunks.length === 0) return undefined;
	try {
		return JSON.parse(Buffer.concat(chunks).toString("utf8"));
	} catch {
		return undefined;
	}
}

/** Where the LobsterAI client lives, so the card can point the user at it. */
async function locateClient() {
	const candidates = [
		process.env.LOBSTERAI_PATH,
		"C:\\soft\\LobsterAI\\LobsterAI.exe",
		"C:\\Program Files\\LobsterAI\\LobsterAI.exe"
	].filter((candidate) => typeof candidate === "string" && candidate.length > 0);
	for (const candidate of candidates) {
		try {
			await stat(candidate);
			return candidate;
		} catch {
			// Try the next candidate.
		}
	}
	return undefined;
}
