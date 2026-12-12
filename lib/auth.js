/**
 * Token handling: decoding the access token and refreshing it when needed.
 *
 * The plugin never stores a token of its own and never writes one back into
 * the LobsterAI client unless the user turns that on explicitly. The access
 * token lives for about 30 days and the refresh token for about 180 days, so
 * a silent refresh is what keeps the plugin working for months.
 *
 * @module dsh-connect-lobsterai/auth
 */

import { readFile } from "node:fs/promises";
import { FALLBACK_CLIENT_VERSION, SERVER_BASE_URL, TERMINAL_REFRESH_CODES } from "./constants.js";
import { loopbackStatePath } from "./paths.js";

/**
 * Decode the payload of a JWT without verifying it.
 *
 * The signature is the server's business; the plugin only needs the claims to
 * know when the token expires.
 *
 * @param {string | undefined} token
 * @returns {{ sub?: string, exp?: number, iat?: number, accountMode?: string } | undefined}
 */
export function decodeToken(token) {
	if (typeof token !== "string") return undefined;
	const parts = token.split(".");
	if (parts.length < 2) return undefined;
	try {
		const payload = Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
		const parsed = JSON.parse(payload);
		return typeof parsed === "object" && parsed !== null ? parsed : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Absolute expiry of a token in milliseconds since the epoch.
 *
 * @param {string | undefined} token
 * @returns {number | undefined}
 */
export function tokenExpiry(token) {
	const claims = decodeToken(token);
	if (!claims || typeof claims.exp !== "number") return undefined;
	return claims.exp * 1000;
}

/**
 * Read the client version the local LobsterAI installation reports.
 *
 * The server uses it to pick a compatible behaviour, so the plugin reports the
 * same version the installed client would.
 *
 * @returns {Promise<string>}
 */
export async function readClientVersion() {
	try {
		const raw = await readFile(loopbackStatePath(), "utf8");
		const parsed = JSON.parse(raw);
		if (typeof parsed.appVersion === "string" && parsed.appVersion.length > 0) return parsed.appVersion;
	} catch {
		// The loopback state only exists while the client has run at least
		// once. A missing file is not an error: the fallback version is fine.
	}
	return FALLBACK_CLIENT_VERSION;
}

/**
 * Build the body the refresh endpoint expects.
 *
 * The official client signs the refresh with the attribution fields it keeps
 * locally, plus the install id, the account id and the client version.
 *
 * @param {{refreshToken: string, firstKeyfrom: string, latestKeyfrom: string, uuid?: string, userId?: number, version: string}} input
 */
export function buildRefreshBody(input) {
	return {
		refreshToken: input.refreshToken,
		firstKeyfrom: input.firstKeyfrom,
		latestKeyfrom: input.latestKeyfrom,
		uuid: input.uuid,
		userId: input.userId,
		version: input.version
	};
}

/**
 * Exchange the refresh token for a new access token.
 *
 * @param {{
 *   refreshToken: string,
 *   firstKeyfrom: string,
 *   latestKeyfrom: string,
 *   uuid?: string,
 *   userId?: number,
 *   version: string,
 *   baseUrl?: string
 * }} input
 * @returns {Promise<{ accessToken: string, refreshToken?: string }>}
 */
export async function refreshAccessToken(input) {
	const baseUrl = input.baseUrl ?? SERVER_BASE_URL;
	const body = buildRefreshBody(input);
	const response = await fetch(`${baseUrl}/api/auth/refresh`, {
		method: "POST",
		headers: { "content-type": "application/json", accept: "application/json" },
		body: JSON.stringify(body)
	});
	if (!response.ok) {
		throw new Error(`刷新 LobsterAI 登录态失败：HTTP ${response.status}`);
	}
	const payload = await response.json();
	const code = typeof payload?.code === "number" ? payload.code : 0;
	if (code !== 0) {
		if (TERMINAL_REFRESH_CODES.has(code)) {
			throw new Error(`LobsterAI 登录态已失效（错误码 ${code}），请在 LobsterAI 客户端重新登录`);
		}
		throw new Error(`刷新 LobsterAI 登录态失败（错误码 ${code}）`);
	}
	const data = payload?.data ?? {};
	if (typeof data.accessToken !== "string" || data.accessToken.length === 0) {
		throw new Error("刷新 LobsterAI 登录态失败：服务端未返回新的访问令牌");
	}
	return {
		accessToken: data.accessToken,
		refreshToken: typeof data.refreshToken === "string" ? data.refreshToken : undefined
	};
}
