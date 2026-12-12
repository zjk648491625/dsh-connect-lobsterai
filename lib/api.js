/**
 * Talking to the LobsterAI server.
 *
 * Every call carries the signed-in account's access token and the same
 * capability headers the first-party client sends, so the server treats the
 * plugin as what it is: the same account, on the same plan.
 *
 * @module dsh-connect-lobsterai/api
 */

import {
	CHECKIN_PLACEMENT,
	CLIENT_CAPABILITIES,
	FALLBACK_CHECKIN_ACTIVITY,
	HEADER_CAPABILITIES,
	HEADER_CLIENT_VERSION,
	SERVER_BASE_URL
} from "./constants.js";

/**
 * Build the headers every server request carries.
 *
 * @param {string | undefined} accessToken
 * @param {string} clientVersion
 */
export function serverHeaders(accessToken, clientVersion) {
	const headers = {
		accept: "application/json",
		"content-type": "application/json",
		[HEADER_CAPABILITIES]: CLIENT_CAPABILITIES,
		[HEADER_CLIENT_VERSION]: clientVersion
	};
	if (accessToken) headers.authorization = `Bearer ${accessToken}`;
	return headers;
}

/**
 * Perform one server request and unwrap the `{code, message, data}` envelope.
 *
 * @param {string} path path below the server base url
 * @param {{
 *   method?: string,
 *   accessToken?: string,
 *   clientVersion: string,
 *   body?: unknown,
 *   query?: Record<string, string | undefined>,
 *   baseUrl?: string,
 *   raw?: boolean
 * }} options
 */
export async function serverRequest(path, options) {
	const baseUrl = options.baseUrl ?? SERVER_BASE_URL;
	const query = new URLSearchParams();
	for (const [key, value] of Object.entries(options.query ?? {})) {
		if (value !== undefined) query.set(key, value);
	}
	const url = `${baseUrl}${path}${query.size > 0 ? `?${query.toString()}` : ""}`;
	const response = await fetch(url, {
		method: options.method ?? "GET",
		headers: serverHeaders(options.accessToken, options.clientVersion),
		body: options.body === undefined ? undefined : JSON.stringify(options.body)
	});
	if (options.raw) return response;
	const text = await response.text();
	let payload;
	try {
		payload = text.length > 0 ? JSON.parse(text) : {};
	} catch {
		throw new Error(`LobsterAI 服务返回了无法解析的内容（HTTP ${response.status}）`);
	}
	if (!response.ok) {
		throw new Error(payload?.message ? String(payload.message) : `LobsterAI 服务请求失败（HTTP ${response.status}）`);
	}
	const code = typeof payload?.code === "number" ? payload.code : 0;
	if (code !== 0) {
		throw new Error(payload?.message ? String(payload.message) : `LobsterAI 服务返回错误码 ${code}`);
	}
	return payload?.data ?? payload;
}

/**
 * Pull a list out of a response that may wrap it in a few different shapes.
 *
 * @param {unknown} data
 * @returns {unknown[]}
 */
export function pickList(data) {
	if (Array.isArray(data)) return data;
	if (data && typeof data === "object") {
		for (const key of ["models", "list", "items", "rows", "data"]) {
			const value = data[key];
			if (Array.isArray(value)) return value;
		}
	}
	return [];
}

/**
 * Read the plan's model directory.
 *
 * @param {{accessToken?: string, clientVersion: string, baseUrl?: string}} options
 * @returns {Promise<unknown[]>}
 */
export async function fetchAvailableModels(options) {
	const data = await serverRequest("/api/models/available", options);
	return pickList(data);
}

/**
 * Read the account's credit balance.
 *
 * This is the same document the LobsterAI client shows in its header, so the
 * numbers agree with what the user sees.
 *
 * @param {{accessToken?: string, clientVersion: string, baseUrl?: string}} options
 */
export async function fetchProfileSummary(options) {
	return serverRequest("/api/user/profile-summary", {
		...options,
		query: { ...options.query, keyfrom: "official" }
	});
}

/**
 * Read the check-in activity slot.
 *
 * The server decides which campaign is running; the client only asks which
 * activity belongs to this placement.
 *
 * @param {{accessToken?: string, clientVersion: string, baseUrl?: string}} options
 */
export async function fetchActivitySlot(options) {
	const data = await serverRequest("/api/client-activities/slot", {
		...options,
		query: {
			placement: CHECKIN_PLACEMENT,
			clientVersion: options.clientVersion,
			containerApiVersion: "2",
			platform: "win32"
		}
	});
	// The slot answers with `{slotState, activity}`; the interesting part is
	// the activity, which carries the code and the revision the context call
	// needs.
	return (data && typeof data === "object" && data.activity ? data.activity : data) ?? {};
}

/**
 * Read the check-in activity's current state.
 *
 * The revision is not optional: the server rejects the call without it, and
 * a missing one would look like a broken server rather than a broken caller.
 *
 * @param {{accessToken?: string, clientVersion: string, baseUrl?: string, activityCode?: string, configRevision?: string | number}} options
 */
export async function fetchActivityContext(options) {
	const activityCode = options.activityCode ?? FALLBACK_CHECKIN_ACTIVITY;
	const configRevision = options.configRevision;
	if (configRevision === undefined || configRevision === null || configRevision === "") {
		throw new Error("缺少签到活动版本号（configRevision），请先刷新签到活动");
	}
	return serverRequest(`/api/client-activities/${encodeURIComponent(activityCode)}/context`, {
		...options,
		query: { ...options.query, configRevision: String(configRevision) }
	});
}

/**
 * Claim the daily check-in reward.
 *
 * @param {{accessToken?: string, clientVersion: string, baseUrl?: string, activityCode?: string, configRevision?: string, idempotencyKey?: string}} options
 */
export async function claimCheckin(options) {
	const activityCode = options.activityCode ?? FALLBACK_CHECKIN_ACTIVITY;
	return serverRequest(`/api/client-activities/${encodeURIComponent(activityCode)}/actions/check_in`, {
		...options,
		method: "POST",
		body: {
			configRevision: options.configRevision,
			idempotencyKey: options.idempotencyKey ?? `daily-check-in-${crypto.randomUUID()}`,
			payload: {}
		}
	});
}
