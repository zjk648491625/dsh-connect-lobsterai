/**
 * Filesystem locations the plugin reads and writes.
 *
 * Everything is resolved lazily so the plugin still mounts on a machine where
 * the LobsterAI client was never installed — the failure then surfaces as a
 * status message instead of a crash at load time.
 *
 * @module dsh-connect-lobsterai/paths
 */

import { homedir } from "node:os";
import { join } from "node:path";

/** Root of the LobsterAI client's roaming data. */
export function lobsterHome() {
	const appData = process.env.APPDATA;
	if (appData) return join(appData, "LobsterAI");
	return join(homedir(), ".config", "LobsterAI");
}

/** The client's SQLite database, which holds the signed-in account tokens. */
export function lobsterDatabasePath() {
	return join(lobsterHome(), "lobsterai.sqlite");
}

/** The client's loopback state, which holds the local proxy port and token. */
export function loopbackStatePath() {
	return join(lobsterHome(), "openclaw", "loopback-state.json");
}

/** Root of the DSH home directory. */
export function dshHome() {
	return process.env.DSH_HOME ?? join(homedir(), ".dsh");
}

/** Directory this plugin owns for its own state files. */
export function stateDir() {
	return join(dshHome(), "state", "dsh-connect-lobsterai");
}
