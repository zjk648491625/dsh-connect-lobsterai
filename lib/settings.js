/**
 * The plugin's own settings.
 *
 * The settings live in a small JSON file the plugin owns, next to the other
 * per-plugin state under the DSH home. They are deliberately separate from the
 * shared settings document the LobsterAI client also writes to: the client
 * owns that one, and two writers on the same file would fight.
 *
 * @module dsh-connect-lobsterai/settings
 */

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { stateDir } from "./paths.js";

/** The values a fresh installation starts with. */
export const DEFAULT_SETTINGS = {
	/** Whether the provider is offered to the model picker at all. */
	enabled: true,
	/** Whether the credit balance is shown in the composer. */
	showCreditsInMainUi: true,
	/** Where the balance is shown: next to the composer or in the session stats. */
	creditPosition: "composer",
	/** Whether the plugin claims the daily check-in on its own. */
	autoCheckin: false,
	/** Which channel carries the requests. */
	channelMode: "auto",
	/**
	 * Whether a refreshed token is written back into the LobsterAI client.
	 *
	 * Off by default: the plugin then never writes to the client's own files.
	 * The cost of leaving it off is that the client keeps using its old token
	 * until it refreshes on its own, which is exactly what it would do anyway.
	 */
	syncTokenToLobsterAI: false,
	/** Model ids the user hid from the picker. Empty means "show everything". */
	hiddenModelIds: [],
	/** How often the status document is refreshed, in seconds. */
	refreshIntervalSeconds: 60
};

/** Settings the plugin accepts but does not persist (they are per-session). */
const TRANSIENT_KEYS = new Set([]);

/**
 * The settings store.
 */
export class SettingsStore {
	#file;
	#values = { ...DEFAULT_SETTINGS };
	#loaded = false;

	constructor(file = join(stateDir(), "settings.json")) {
		this.#file = file;
	}

	/** The current values, merged over the defaults. */
	all() {
		return { ...this.#values };
	}

	/** Read one value. */
	get(key) {
		return this.#values[key];
	}

	/**
	 * Change some values and persist them.
	 *
	 * Unknown keys are dropped rather than stored: the file is also read by
	 * hand, and a typo should not become a setting nobody can remove.
	 *
	 * @param {Record<string, unknown>} patch
	 */
	async update(patch) {
		const next = { ...this.#values };
		for (const [key, value] of Object.entries(patch ?? {})) {
			if (TRANSIENT_KEYS.has(key)) continue;
			if (!(key in DEFAULT_SETTINGS)) continue;
			next[key] = value;
		}
		this.#values = next;
		await this.#persist();
		return this.all();
	}

	/** Load the file once; later reads come from memory. */
	async load() {
		if (this.#loaded) return this.all();
		this.#loaded = true;
		try {
			const raw = await readFile(this.#file, "utf8");
			const parsed = JSON.parse(raw);
			if (parsed && typeof parsed === "object") {
				for (const key of Object.keys(DEFAULT_SETTINGS)) {
					if (key in parsed) this.#values[key] = parsed[key];
				}
			}
		} catch {
			// No file yet: the defaults are the configuration.
		}
		return this.all();
	}

	/** Write the values out, atomically. */
	async #persist() {
		await mkdir(dirname(this.#file), { recursive: true });
		const temporary = `${this.#file}.tmp`;
		await writeFile(temporary, `${JSON.stringify(this.#values, null, 2)}\n`, "utf8");
		await rename(temporary, this.#file);
	}
}
