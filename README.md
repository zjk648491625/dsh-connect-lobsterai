# dsh-connect-lobsterai

Use the credit plan of your already signed-in **LobsterAI** desktop client inside **DeepSeek Harness** — with no configuration, no environment variables and no need to keep the LobsterAI client running.

The plugin reads the account that the LobsterAI client has already logged in, registers a `LobsterAI · 套餐` provider, and lets you pick any model your plan includes. The remaining credit balance and the daily check-in are shown in the plugin card.

> 简体中文版本见 [README.zh.md](./README.zh.md)。

## Highlights

- **Zero configuration** — sign in once in the LobsterAI client; the plugin picks the account up on its own.
- **No client in the background required** — requests go straight to the official server. The client's local proxy is only an optional fallback channel.
- **Dynamic model directory** — the plan's models are read from the server, so the picker always matches what your account may use. A static list keeps the picker usable when the server cannot be reached.
- **Credit balance** — the remaining credits are displayed where you work, and they are the same numbers the LobsterAI client shows.
- **Daily check-in** — claim the daily credit reward (100 credits per day) from the plugin card, manually or automatically.
- **Automatic token renewal** — the access token is refreshed silently before it expires, so the provider keeps working for months.
- **Privacy first** — the client database is opened read-only, the plugin writes only its own state file, and its HTTP routes are reachable from this machine only.
- **Image input** — `multimodal` models declare `input: ["text","image"]`; the host attachment service is passed to PiAiAdapter lazily via `resolveAttachments` / `resolveImageAccess`, and images pass through the compat layer unchanged to the LobsterAI server.

## Requirements

- **Windows**, with the **LobsterAI** desktop client installed **and signed in**.
- **DeepSeek Harness** desktop (or web) with the plugin installed.
- The LobsterAI client data directory, which the plugin reads:

  | What | Windows path |
  | --- | --- |
  | Client data root | `%APPDATA%\LobsterAI` |
  | Account database (tokens, account id) | `%APPDATA%\LobsterAI\lobsterai.sqlite` |
  | Client version / local proxy state | `%APPDATA%\LobsterAI\openclaw\loopback-state.json` |

The plugin talks to the official server at `https://lobsterai-server.youdao.com`.

## Installation

### From a local directory

Copy the plugin directory into the profile's `node_modules` — for the desktop profile that is
`%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-connect-lobsterai` — or let the CLI do it:

```powershell
dsh plugin --profile desktop add "<你的插件源码目录>/dsh-connect-lobsterai"
```

Restart DeepSeek Harness (or reload the plugins) afterwards. The provider appears under
`LobsterAI · 套餐` in the model picker.

### From npm

```powershell
dsh plugin --profile desktop add @zjk01/dsh-connect-lobsterai
```

## Usage

1. Sign in to the LobsterAI client once. The plugin does not run a login flow of its own and never asks for your password.
2. Open the model picker in DeepSeek Harness and pick any model under **LobsterAI · 套餐**.
3. Open **Settings → LobsterAI plan**. That page is the plugin's full console, split into three tabs:
   - **Overview** — two stacked sections, the whole account in one screen:
     - *Account and login*: nickname, account, user id, token expiry and the channel actually in use, with refresh-login, the connectivity self-test and find-client; the self-test result and the client path close the card;
     - *Credits*: the balance as a large number, check-in progress, and every item behind it (source, remaining amount, expiry), with refresh-credits, check-in and refresh-all.
   - **Models** — the full directory the server returns, with a switch per model (written to `hiddenModelIds`), search, an enabled-only filter, enable-all, disable-all and "refresh from server"; as soon as a save lands the picker refreshes itself, no restart or reconnect;
   - **Settings** — every option in the table below.
   Every button reports pending, success and failure, and a successful run shows the server's own message and how long it took.
4. The credit pill beside the composer only appears **while the session's selected model belongs to the LobsterAI plan** (pick another provider and it hides itself along with its poller); clicking it opens a small card with account, balance, when the reading was taken, and two compact icon buttons — "Refresh" and "Settings" — in the header.
5. The plugin card is now the short version: balance, today's check-in, the check-in button and a link into settings — models and preferences live in the settings page only.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Whether the provider is offered in the model picker at all. Turning it off removes the models from the picker; the account and credits shown by the panel are unaffected. |
| `showCreditsInMainUi` | `true` | Whether the credit balance is shown in the main UI. |
| `creditPosition` | `composer` | Where the balance is shown: `composer` (next to the input box) or `stats` (in the session statistics). |
| `autoCheckin` | `false` | Whether the plugin claims the daily check-in on its own. **Off by default** — the claim is a write operation on your account, so you opt in. |
| `channelMode` | `auto` | Which channel carries the requests: `auto` (direct first, local proxy as fallback), `direct` (only the direct channel) or `local-proxy` (only the client's local proxy, which requires the client to be running). |
| `syncTokenToLobsterAI` | `false` | Whether a refreshed token is written back into the LobsterAI client. **Off by default** — the plugin then never writes to the client's own files. |
| `hiddenModelIds` | `[]` | Model ids to hide from the picker. Empty means "show everything". The per-model switches on the settings page read and write this list. |
| `refreshIntervalSeconds` | `60` | How often the status document (credits, check-in state, models) is refreshed, in seconds. |

Settings are stored in the plugin's own file, `%USERPROFILE%\.dsh\state\dsh-connect-lobsterai\settings.json`.

## How it works

The plugin keeps no credentials of its own. On every request it reads the signed-in account
from the LobsterAI client's database and uses it against the official server:

- **Account** — the `kv` table of `%APPDATA%\LobsterAI\lobsterai.sqlite` holds the access token, the
  refresh token, the account id and the install id. The database is opened read-only.
- **Models** — `GET /api/models/available` on the server; the result is cached briefly and falls back
  to a static directory when the server is unreachable.
- **Credits** — `GET /api/user/profile-summary`, the same document the LobsterAI client shows in its header.
- **Check-in** — the client-activities flow: the activity slot, the activity context and then the
  check-in action that grants the daily reward (100 credits per day).
- **Requests** — `POST https://lobsterai-server.youdao.com/api/proxy/v1/chat/completions` with the
  account's access token, the client capability headers and a fresh trace header per request.
- **Renewal** — `POST /api/auth/refresh` exchanges the refresh token (valid for about 180 days) for a
  new access token (valid for about 30 days) before the old one expires.

## Privacy and security

**Files read**

- `%APPDATA%\LobsterAI\lobsterai.sqlite` — read-only, for the account tokens and ids.
- `%APPDATA%\LobsterAI\openclaw\loopback-state.json` — for the installed client version and, in the
  fallback channel, the local proxy port and token.

**Files written**

- `%USERPROFILE%\.dsh\state\dsh-connect-lobsterai\settings.json` — the plugin's own settings.
- The LobsterAI client's own files are **never** written, unless you explicitly turn
  `syncTokenToLobsterAI` on.

**Tokens**

- The access and refresh tokens stay in the plugin's memory. They are not stored in the plugin's
  state file, not written to the shared settings document and not passed through environment variables.
- A token is only ever sent to the official LobsterAI server over HTTPS.

**Network surface**

- The plugin's own routes are `GET /plugins/dsh-connect-lobsterai/status` and
  `POST /plugins/dsh-connect-lobsterai/action`. Both reject requests whose `Host` or `Origin` is not
  this machine, so they are reachable from the loopback interface only.

## Troubleshooting

**"Not signed in" / no models appear**
The plugin could not find an account in `%APPDATA%\LobsterAI\lobsterai.sqlite`. Open the LobsterAI
client and sign in; the plugin picks the account up on the next refresh. If the client is installed
in a non-default location, check that `%APPDATA%\LobsterAI` exists.

**"The login state is no longer valid"**
The refresh token was rejected as final (error codes `40100`, `40101` or `41602`). Sign in again in the
LobsterAI client — the plugin has no way to recover a revoked account on its own.

**The token seems expired**
It should not happen on its own: the plugin refreshes the access token shortly before it expires.
If refreshes fail with a network error, the plugin keeps using the old token until the server
accepts a refresh again.

**The model list is empty or stale**
The directory is read from the server. When the server cannot be reached, the plugin falls back to a
static list so the picker is not empty — check the plugin card, whether the catalog is marked as live
or as fallback, and press the refresh action. Models your account may not use are filtered out by the
server itself.

**"The LobsterAI service could not be reached"**
The plugin talks to `https://lobsterai-server.youdao.com`. Check the network, corporate proxies and
firewalls. In a self-hosted deployment the base url can be pointed elsewhere with the
`LOBSTERAI_SERVER_BASE_URL` environment variable.

**The check-in fails**
The check-in is a write operation on your account and is only available while the campaign runs.
Read the error message in the plugin card: if today's reward was already claimed, the state simply
shows it as claimed. If the campaign is not active for your account, claim it in the LobsterAI client
instead.

**Nothing appears after installing**
Confirm that the plugin directory sits in the profile's `node_modules` and restart DeepSeek Harness.
The provider is named `LobsterAI · 套餐` and its provider id is `lobsterai` — it is deliberately not
`lobsterai-plan`, which the LobsterAI client registers on its own.

## Acknowledgements

Built in the same spirit as the community connectors for DeepSeek Harness:

- [dsh-connect-workbuddy](https://github.com/dingminhua/dsh-connect-workbuddy)
- [dsh-connect-trae](https://github.com/dingminhua/dsh-connect-trae)
- [dsh-connect-minimaxcode](https://github.com/JeffTsuiCUG/dsh-connect-minimaxcode)

Thanks to their authors for the provider registration, catalog, credit display and check-in patterns
this plugin follows.

## License

[MIT](./LICENSE) © 2026 LobsterAI Plan Connector contributors
