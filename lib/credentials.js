/**
 * Reading the signed-in account out of the LobsterAI client.
 *
 * The client keeps its access token, refresh token, account id and install id
 * in a small key/value table inside `lobsterai.sqlite`. Reading that table
 * read-only is what makes this plugin zero-configuration: the user signs in
 * once in the LobsterAI client and the plugin simply picks the result up.
 *
 * The database is opened read-only and never written, so running this plugin
 * can never corrupt or lock the client's own state.
 *
 * @module dsh-connect-lobsterai/credentials
 */

import { existsSync } from "node:fs";
import { lobsterDatabasePath } from "./paths.js";

/** Keys this plugin needs out of the client's key/value table. */
export const KV_KEYS = ["auth_tokens", "auth_user", "installation_uuid", "keyfrom.attribution.v1"];

let sqliteModule;

/**
 * Load `node:sqlite` once.
 *
 * The host ships Node 24 (Electron 44), where the module is available without
 * a flag. The dynamic import keeps the plugin loadable on an older runtime:
 * the caller then gets a clear "unsupported runtime" error instead of a
 * module-not-found crash at import time.
 */
async function loadSqlite() {
	if (sqliteModule !== undefined) return sqliteModule;
	try {
		sqliteModule = await import("node:sqlite");
	} catch {
		sqliteModule = null;
	}
	return sqliteModule;
}

/** Parse a stored value that is expected to be JSON text. */
function parseJson(value) {
	if (typeof value !== "string") return value;
	try {
		return JSON.parse(value);
	} catch {
		return value;
	}
}

/**
 * Read the given keys out of the client's key/value table.
 *
 * @param {string[]} [keys] keys to read
 * @returns {Promise<Record<string, unknown>>} the parsed values that exist
 */
export async function readClientState(keys = KV_KEYS) {
	const sqlite = await loadSqlite();
	if (!sqlite) {
		throw new Error("当前 Node 运行时不支持 node:sqlite，无法读取 LobsterAI 登录态");
	}
	const database = lobsterDatabasePath();
	if (!existsSync(database)) {
		throw new Error("未找到 LobsterAI 客户端数据，请先安装并登录 LobsterAI");
	}
	const db = new sqlite.DatabaseSync(database, { readOnly: true });
	try {
		const statement = db.prepare("SELECT key, value FROM kv WHERE key = ?");
		const result = {};
		for (const key of keys) {
			const row = statement.get(key);
			if (row === undefined) continue;
			result[key] = parseJson(row.value);
		}
		return result;
	} finally {
		db.close();
	}
}

/**
 * Read the signed-in account.
 *
 * @returns {Promise<{
 *   accessToken: string,
 *   refreshToken: string,
 *   userId: number | undefined,
 *   yid: string | undefined,
 *   nickname: string | undefined,
 *   uuid: string | undefined,
 *   firstKeyfrom: string,
 *   latestKeyfrom: string,
 *   expiresAt: number | undefined
 * }>}
 */
export async function readAccount() {
	const state = await readClientState();
	const tokens = state.auth_tokens ?? {};
	const user = state.auth_user ?? {};
	const keyfrom = state["keyfrom.attribution.v1"] ?? {};
	const accessToken = typeof tokens.accessToken === "string" ? tokens.accessToken : undefined;
	const refreshToken = typeof tokens.refreshToken === "string" ? tokens.refreshToken : undefined;
	if (!accessToken && !refreshToken) {
		throw new Error("LobsterAI 客户端未登录，请先在 LobsterAI 中登录");
	}
	return {
		accessToken,
		refreshToken,
		userId: typeof user.id === "number" ? user.id : undefined,
		yid: typeof user.yid === "string" ? user.yid : undefined,
		nickname: typeof user.nickname === "string" ? user.nickname : undefined,
		uuid: typeof state.installation_uuid === "string" ? state.installation_uuid : undefined,
		firstKeyfrom: typeof keyfrom.firstKeyfrom === "string" ? keyfrom.firstKeyfrom : "official",
		latestKeyfrom: typeof keyfrom.latestKeyfrom === "string" ? keyfrom.latestKeyfrom : "official",
		expiresAt: undefined
	};
}
