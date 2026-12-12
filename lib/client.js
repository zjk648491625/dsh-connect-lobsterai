"use strict";
/**
 * The browser half of dsh-connect-lobsterai.
 *
 * The host loads a client bundle as a classic script and calls
 * `window.__ModuleLoader__.load`, handing the factory a `require` that resolves
 * against the browser's own module table. React therefore comes from the host:
 * this file installs no React of its own, ships no bundler output, and depends
 * on no third-party package — only on the services the host injects.
 *
 * Three surfaces read the same data, through ONE store with ONE ticker:
 *
 *   - the card on the plugin's own page (`plugins.bundle.config`),
 *   - the credit pill beside the composer (`conversation.input.right`), which
 *     opens a small card with the account, the balance and its age,
 *   - the badge beside a model name (`conversation.input.model.label`).
 *
 * The account API is therefore asked once per interval no matter how many
 * surfaces are on screen, and the ticker stops with the last subscriber.
 *
 * @module dsh-connect-lobsterai/client
 */
;(function bootstrapLobsterAiClient() {
	/** The bundle id; also the key the plugin page dispatches to. */
	const BUNDLE_NAME = "dsh-connect-lobsterai";
	/**
	 * npm package name: the Loader entry id for the browser module and the
	 * value the host matches when it tags or evicts this plugin's styles.
	 * Distinct from BUNDLE_NAME, which backs the route and settings namespace.
	 */
	const PACKAGE_NAME = "@zjk01/dsh-connect-lobsterai";
	/** The locale namespace this plugin's copy is registered under. */
	const NAMESPACE = "dsh-connect-lobsterai";
	/** The read-only status document the card reads. */
	const STATUS_PATH = "/plugins/dsh-connect-lobsterai/status";
	/** The route the card posts to when it wants something done. */
	const ACTION_PATH = "/plugins/dsh-connect-lobsterai/action";
	/**
	 * The provider id the host side registers with `llm.registerAdapter`.
	 *
	 * Duplicated here on purpose: this half is a classic script that cannot
	 * import the host's module, and the id is the one the projection reports.
	 */
	const PROVIDER_ID = "lobsterai";
	/** Fallback polling interval, used until the server says otherwise. */
	const DEFAULT_POLL_INTERVAL_MS = 60_000;
	/** The polling interval is clamped to this band, in milliseconds. */
	const MIN_POLL_INTERVAL_MS = 5_000;
	const MAX_POLL_INTERVAL_MS = 600_000;
	/**
	 * The priority this plugin registers the model-label slot at.
	 *
	 * `conversation.input.model.label` is a `single` slot: it holds ONE cell, and
	 * the host's `SlotCore.register()` THROWS when a second registration claims
	 * the same priority ("single slot … already has a registration at priority 0
	 * … register at a different priority to shadow it (lowest renders)"). The
	 * lowest priority number is the one that renders, so a value below every
	 * shipped claimant is what makes this plugin's marker visible at all.
	 *
	 * The cost is paid on other providers' rows: holding the cell means the
	 * host's own fallback (and any other plugin's badge) is not drawn. This
	 * component therefore redraws the model name AND the catalog badge the host
	 * would have drawn, so nothing is lost but the other plugin's own chip.
	 */
	const MODEL_LABEL_PRIORITY = -1000;
	/** Every action the card may ask the host to perform. */
	const ACTIONS = {
		refreshModels: "refresh-models",
		refreshCredits: "refresh-credits",
		refreshLogin: "refresh-login",
		claimCheckin: "claim-checkin",
		refreshAll: "refresh-all",
		updateSettings: "update-settings",
		openClient: "open-lobsterai",
		selfTest: "self-test"
	};
	/** The channel modes the host accepts. */
	const CHANNEL_MODES = ["auto", "direct", "local-proxy"];
	/**
	 * The settings-section id.
	 *
	 * It is the plugin's own name, unnamespaced: the shell renders the nav row
	 * and the glyph by this id, and it must stay stable across deployments where
	 * the Loader entry id may differ.
	 */
	const SETTINGS_SECTION_ID = "dsh-connect-lobsterai";
	/** The shell slot that owns the settings dialog and its store seat. */
	const SETTINGS_SLOT = "sidebar.settings";
	/** The badge tones the host's catalog may carry, and the tokens they use. */
	const BADGE_TONES = {
		neutral: {
			color: "var(--dsw-alias-label-secondary, currentColor)",
			background: "var(--dsw-alias-background-secondary, transparent)"
		},
		info: {
			color: "var(--dsw-alias-state-business-primary, currentColor)",
			background: "color-mix(in srgb, var(--dsw-alias-state-business-primary, currentColor) 12%, transparent)"
		},
		success: {
			color: "var(--dsw-alias-state-success-primary, currentColor)",
			background: "color-mix(in srgb, var(--dsw-alias-state-success-primary, currentColor) 12%, transparent)"
		},
		warning: {
			color: "var(--dsw-alias-state-warn-primary, currentColor)",
			background: "color-mix(in srgb, var(--dsw-alias-state-warn-primary, currentColor) 12%, transparent)"
		}
	};
	const zh = {
		title: "LobsterAI 套餐",
		providerBadge: "LobsterAI",
		summary: "{total} 积分 · {models} 个模型",
		pillTitle: "LobsterAI 积分",
		cardHint: "模型、签到、渠道等设置已统一到 DSH 设置页 →「LobsterAI 套餐」",
		selfTestNone: "尚未运行连通自检",
		loading: "读取中…",
		loginTitle: "登录状态",
		loggedIn: "已登录",
		loggedOut: "未登录",
		account: "账号",
		tokenExpires: "登录态到期",
		tokenUnknown: "未知",
		balanceTitle: "积分余额",
		balance: "{total} 积分",
		unavailable: "积分不可用",
		signedOut: "尚未登录 LobsterAI",
		notSignedIn: "未登录",
		accountColumn: "账号",
		creditsColumn: "积分",
		currentAccount: "当前选用",
		lastRefresh: "最近刷新 {time}",
		refreshing: "刷新中…",
		creditItem: "{name} 剩余 {remain} / {amount}",
		creditItemPlain: "{type} 剩余 {remain} / {amount}",
		creditItemRemain: "{name} 剩余 {remain}",
		creditItemRemainPlain: "{type} 剩余 {remain}",
		creditExpires: "到期 {date}",
		signinTitle: "每日签到",
		signinClaimed: "今日已签到",
		signinClaimable: "今日可签到",
		signinUnavailable: "签到信息不可用",
		signinProgress: "已签到 {days} / {total} 天",
		signinReward: "今日奖励 {credits} 积分",
		signinClaimedCredits: "累计 {credits} 积分",
		modelsTitle: "模型目录",
		modelsCount: "{count} 个模型",
		noModels: "没有可用模型",
		modelContext: "上下文 {tokens}",
		modelMaxTokens: "上限 {tokens}",
		modelReasoning: "推理",
		modelMultimodal: "图片",
		modelBusy: "繁忙",
		modelCost: "倍率 {multiplier}",
		modelSearchPlaceholder: "搜索模型名或 ID",
		modelOnlyEnabled: "只看已启用",
		modelDraftHint: "有未保存的修改",
		modelSave: "保存",
		modelDiscard: "放弃",
		catalogLive: "实时目录",
		catalogFallback: "内置目录",
		channelLabel: "渠道",
		settingsTitle: "设置",
		settingShowCredits: "在输入框显示积分",
		settingAutoCheckin: "自动每日签到",
		settingSyncToken: "把登录态回写到 LobsterAI 客户端",
		settingChannelMode: "请求渠道",
		channelAuto: "自动",
		channelDirect: "直连官方接口",
		channelLocalProxy: "本机代理",
		actionsTitle: "操作",
		actionRefreshModels: "刷新模型",
		actionRefreshCredits: "刷新积分",
		actionRefreshShort: "刷新",
		actionRefreshLogin: "刷新登录态",
		actionClaimCheckin: "立即签到",
		actionRefreshAll: "一键全部刷新",
		actionOpenClient: "查找客户端",
		actionSelfTest: "连通自检",
		selfTestResult: "自检结果",
		clientPath: "客户端路径",
		clientPathUnknown: "未找到 LobsterAI 客户端",
		navPanel: "LobsterAI 套餐",
		sectionLoginTitle: "账号与登录",
		sectionOverviewTitle: "总览",
		sectionCreditsTitle: "积分",
		sectionModelsTitle: "模型",
		sectionActionsTitle: "操作",
		sectionSettingsTitle: "设置",
		accountName: "昵称",
		accountYid: "账号",
		accountUserId: "用户 ID",
		statusOk: "正常",
		statusPending: "处理中…",
		statusFailed: "失败",
		statusDone: "完成",
		actionRunning: "正在{action}…",
		actionSucceeded: "已完成：{message}",
		actionSucceededElapsed: "已完成：{message}（{elapsed} ms）",
		actionFailed: "失败：{message}",
		actionNoMessage: "已完成",
		modelVisible: "启用",
		modelHidden: "停用",
		modelsHint: "勾选会立即生效：停用的模型不再出现在模型选择器里。",
		modelToggleAll: "全部启用",
		modelToggleNone: "全部停用",
		modelsVisibleCount: "已启用 {enabled} / {total} 个模型",
		enabledToggle: "启用 LobsterAI 套餐",
		enabledHint: "关闭后该 provider 不再提供任何模型，已保存的会话不受影响。",
		refreshIntervalLabel: "自动刷新间隔（秒）",
		reloadModels: "从服务端刷新目录",
		actionOpenSettings: "打开设置页",
		actionOpenSettingsShort: "设置",
		actionOpenSettingsFailed: "这台宿主没有可打开的设置页，已改为打开插件页",
		errorTitle: "错误"
	};
	const en = {
		title: "LobsterAI plan",
		providerBadge: "LobsterAI",
		summary: "{total} credits · {models} models",
		pillTitle: "LobsterAI credits",
		cardHint: "Models, check-in and channel settings live in the DSH settings page → LobsterAI plan.",
		selfTestNone: "Connectivity self-test not run yet",
		loading: "Loading…",
		loginTitle: "Sign-in",
		loggedIn: "Signed in",
		loggedOut: "Not signed in",
		account: "Account",
		tokenExpires: "Sign-in expires",
		tokenUnknown: "unknown",
		balanceTitle: "Credit balance",
		balance: "{total} credits",
		unavailable: "Credits unavailable",
		signedOut: "Not signed in to LobsterAI",
		notSignedIn: "Not signed in",
		accountColumn: "Account",
		creditsColumn: "Credits",
		currentAccount: "In use",
		lastRefresh: "Last refreshed {time}",
		refreshing: "Refreshing…",
		creditItem: "{name}: {remain} left of {amount}",
		creditItemPlain: "{type}: {remain} left of {amount}",
		creditItemRemain: "{name}: {remain} left",
		creditItemRemainPlain: "{type}: {remain} left",
		creditExpires: "expires {date}",
		signinTitle: "Daily check-in",
		signinClaimed: "Claimed today",
		signinClaimable: "Claimable today",
		signinUnavailable: "Check-in information unavailable",
		signinProgress: "{days} of {total} days claimed",
		signinReward: "{credits} credits today",
		signinClaimedCredits: "{credits} credits claimed in total",
		modelsTitle: "Model catalog",
		modelsCount: "{count} models",
		noModels: "No model available",
		modelContext: "{tokens} context",
		modelMaxTokens: "{tokens} max",
		modelReasoning: "reasoning",
		modelMultimodal: "images",
		modelBusy: "busy",
		modelCost: "×{multiplier}",
		modelSearchPlaceholder: "Search name or id",
		modelOnlyEnabled: "Enabled only",
		modelDraftHint: "Unsaved changes",
		modelSave: "Save",
		modelDiscard: "Discard",
		catalogLive: "Live catalog",
		catalogFallback: "Built-in catalog",
		channelLabel: "Channel",
		settingsTitle: "Settings",
		settingShowCredits: "Show the balance in the composer",
		settingAutoCheckin: "Claim the daily check-in on its own",
		settingSyncToken: "Write the refreshed sign-in back to the LobsterAI client",
		settingChannelMode: "Request channel",
		channelAuto: "Automatic",
		channelDirect: "Direct to the official API",
		channelLocalProxy: "Local proxy",
		actionsTitle: "Actions",
		actionRefreshModels: "Refresh models",
		actionRefreshCredits: "Refresh credits",
		actionRefreshShort: "Refresh",
		actionRefreshLogin: "Refresh sign-in",
		actionClaimCheckin: "Check in now",
		actionRefreshAll: "Refresh everything",
		actionOpenClient: "Find the client",
		actionSelfTest: "Self-test",
		selfTestResult: "Self-test result",
		clientPath: "Client path",
		clientPathUnknown: "No LobsterAI client found",
		navPanel: "LobsterAI plan",
		sectionLoginTitle: "Account and sign-in",
		sectionOverviewTitle: "Overview",
		sectionCreditsTitle: "Credits",
		sectionModelsTitle: "Models",
		sectionActionsTitle: "Actions",
		sectionSettingsTitle: "Settings",
		accountName: "Nickname",
		accountYid: "Account",
		accountUserId: "User ID",
		statusOk: "Normal",
		statusPending: "Working…",
		statusFailed: "Failed",
		statusDone: "Done",
		actionRunning: "Running {action}…",
		actionSucceeded: "Done: {message}",
		actionSucceededElapsed: "Done: {message} ({elapsed} ms)",
		actionFailed: "Failed: {message}",
		actionNoMessage: "Done",
		modelVisible: "Enabled",
		modelHidden: "Disabled",
		modelsHint: "Toggles apply at once: a disabled model disappears from the model picker.",
		modelToggleAll: "Enable all",
		modelToggleNone: "Disable all",
		modelsVisibleCount: "{enabled} of {total} models enabled",
		enabledToggle: "Enable the LobsterAI plan",
		enabledHint: "When off, this provider offers no models; saved sessions are unaffected.",
		refreshIntervalLabel: "Auto-refresh interval (seconds)",
		reloadModels: "Refresh from server",
		actionOpenSettings: "Open settings page",
		actionOpenSettingsShort: "Settings",
		actionOpenSettingsFailed: "This shell exposes no settings dialog; opened the plugin page instead",
		errorTitle: "Error"
	};
	const loader = globalThis.__ModuleLoader__;
	if (loader === undefined) return;
	loader.load({
		id: PACKAGE_NAME,
		factory(require) {
			const React = require("react");
			const h = React.createElement;
			/**
			 * ReactDOM is optional, and only the composer card needs it.
			 *
			 * The card is portalled to `<body>` so the composer cannot clip it; a
			 * host that exposes no `react-dom` still gets the card, drawn in place.
			 */
			let ReactDOM;
			try {
				ReactDOM = require("react-dom");
			} catch {
				ReactDOM = undefined;
			}

			/**
			 * The stylesheet, injected once per page.
			 *
			 * Inline styles cannot express `:hover`, `:focus-visible`,
			 * `:checked`, transitions or `@media`, and those are most of what
			 * makes the reference plugins (dsh-connect-workbuddy,
			 * dsh-connect-trae) feel current. So the shapes stay inline where
			 * they are per-row data, and everything stateful lives here.
			 *
			 * Every colour is a host theme token, so light, dark and the
			 * accent settings all come for free; each rule carries a plain
			 * fallback for a host that has not defined the token yet.
			 */
			const STYLE_ID = "dsh-connect-lobsterai/client.css";
			const CARD_CSS = `
.lb-root { color: var(--dsw-alias-label-primary, CanvasText); }
.lb-root *, .lb-root *::before, .lb-root *::after { box-sizing: border-box; }

/* ---- the settings page frame ---- */
.lb-page { display: flex; flex-direction: column; gap: 8px; padding: 2px 2px 10px; font-size: 13px; line-height: 1.45; }
.lb-head { display: flex; align-items: center; gap: 10px; }
.lb-head-icon { flex: none; width: 34px; height: 34px; border-radius: var(--dsw-radius-md, 9px); }
.lb-head-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.lb-title { font-size: 15px; font-weight: 600; line-height: 1.35; color: var(--dsw-alias-label-primary, CanvasText); }
.lb-sub { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary, #8a8f98); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lb-head-state { margin-left: auto; flex: none; }

/* ---- tabs: a segmented control, the way both reference plugins do it ---- */
.lb-tabs { display: flex; align-items: center; gap: 2px; padding: 3px; border-radius: var(--dsw-radius-lg, 12px);
  border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.24)); background: var(--dsw-alias-bg-layer-1, rgba(127,127,127,.05)); }
.lb-tab { appearance: none; border: 1px solid transparent; background: transparent; border-radius: var(--dsw-radius-md, 9px);
  padding: 5px 12px; font: inherit; font-size: 13px; line-height: 1.5; color: var(--dsw-alias-label-tertiary, #8a8f98);
  cursor: pointer; white-space: nowrap; transition: background-color .14s ease, color .14s ease, border-color .14s ease; }
.lb-tab:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.10)); color: var(--dsw-alias-label-secondary, #444); }
.lb-tab:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #5686fe); outline-offset: 1px; }
.lb-tab[aria-selected="true"] { background: var(--dsw-alias-bg-layer-3, Canvas); border-color: var(--dsw-alias-border-l2, rgba(127,127,127,.3));
  color: var(--dsw-alias-label-primary, CanvasText); font-weight: 600; box-shadow: var(--dsw-elevation-soft, 0 1px 2px rgba(0,0,0,.08)); }
.lb-panel { display: flex; flex-direction: column; gap: 7px; }

/* ---- cards: the settings card tokens the host itself uses ---- */
.lb-card { display: flex; flex-direction: column; gap: 6px; padding: 9px 12px; border-radius: var(--dsw-radius-lg, 12px);
  border: 1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2, rgba(127,127,127,.28)));
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1, transparent)); }
.lb-card-title { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary, #444); }
.lb-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0; margin: 0;
  border: none; background: transparent; font: inherit; text-align: left; cursor: pointer; width: 100%;
  border-radius: var(--dsw-radius-md, 9px); color: inherit; }
.lb-card-head:hover .lb-card-title { color: var(--dsw-alias-label-primary, CanvasText); }
.lb-card-head:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #5686fe); outline-offset: 2px; }
.lb-fold-icon { display: inline-flex; flex: none; color: var(--dsw-alias-label-tertiary, #8a8f98); transition: transform .16s ease; }
.lb-card-body { display: flex; flex-direction: column; gap: 8px; }
.lb-row { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; font-size: 13px; line-height: 1.45; }
.lb-row-label { color: var(--dsw-alias-label-tertiary, #8a8f98); }
.lb-row-value { color: var(--dsw-alias-label-primary, CanvasText); text-align: right; min-width: 0; overflow-wrap: anywhere; }
.lb-muted { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary, #8a8f98); }
.lb-num { font-size: 17px; font-weight: 600; line-height: 1.1; color: var(--dsw-alias-label-primary, CanvasText); letter-spacing: -.01em; }

/* ---- buttons ---- */
.lb-btn { appearance: none; display: inline-flex; align-items: center; gap: 5px; border-radius: 999px; padding: 4px 12px;
  font: inherit; font-size: 12px; line-height: 1.6; cursor: pointer; white-space: nowrap;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3)); background: transparent;
  color: var(--dsw-alias-label-secondary, #444);
  transition: background-color .14s ease, border-color .14s ease, color .14s ease; }
.lb-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.10)); color: var(--dsw-alias-label-primary, CanvasText); }
.lb-btn:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active, rgba(127,127,127,.16)); }
.lb-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #5686fe); outline-offset: 1px; }
.lb-btn:disabled { opacity: .55; cursor: default; }
.lb-btn-primary { border-color: var(--dsw-alias-label-primary, CanvasText); background: var(--dsw-alias-label-primary, CanvasText); color: var(--dsw-alias-bg-layer-3, Canvas); font-weight: 500; }
.lb-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-label-primary-dimmed, var(--dsw-alias-label-primary, CanvasText)); color: var(--dsw-alias-bg-layer-3, Canvas); }
.lb-btn-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }

/* ---- inputs ---- */
.lb-input { appearance: auto; border-radius: var(--dsw-radius-md, 9px); padding: 4px 9px; font: inherit; font-size: 12px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3)); background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, CanvasText); transition: border-color .14s ease, box-shadow .14s ease; }
.lb-input:hover { border-color: var(--dsw-alias-label-dimmed, rgba(127,127,127,.5)); }
.lb-input:focus { outline: none; border-color: var(--dsw-alias-brand-primary, #5686fe); box-shadow: 0 0 0 3px rgba(86,134,254,.16); }
.lb-search { flex: 1 1 180px; min-width: 130px; }

/* ---- checkboxes ---- */
.lb-check { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--dsw-alias-label-secondary, #444); cursor: pointer; }
.lb-check input { accent-color: var(--dsw-alias-brand-primary, #5686fe); cursor: pointer; margin: 0; }
.lb-check input:disabled { cursor: default; }

/* ---- model list ---- */
/* Fit the window, never spill past it: the cap is the viewport minus the page
 * chrome around the list (head, tabs, search row, draft bar, paddings), so the
 * settings page itself never grows an outer scrollbar. The reservation is one
 * model row taller than the chrome alone: the outer scrollbar also costs the
 * host's own margins, and a list that ends flush at the fold still shows a
 * scrollbar on the page. clamp() keeps a floor for tiny windows and a ceiling
 * for huge monitors. */
.lb-models { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none;
  max-height: clamp(132px, calc(100vh - 520px), 360px); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin;
  scrollbar-color: var(--dsw-alias-border-l2, rgba(127,127,127,.4)) transparent; }
.lb-models::-webkit-scrollbar { width: 8px; }
.lb-models::-webkit-scrollbar-thumb { border-radius: 999px; background: var(--dsw-alias-border-l2, rgba(127,127,127,.4)); }
.lb-models::-webkit-scrollbar-track { background: transparent; }
.lb-model { display: flex; align-items: flex-start; gap: 9px; padding: 5px 9px; border-radius: var(--dsw-radius-md, 9px);
  border: 1px solid transparent; transition: background-color .12s ease, border-color .12s ease; }
.lb-model:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.08)); }
.lb-model[data-off="true"] { opacity: .62; }
.lb-model input { margin: 2px 0 0; flex: none; accent-color: var(--dsw-alias-brand-primary, #5686fe); cursor: pointer; }
.lb-model-main { display: flex; flex-direction: column; gap: 1px; min-width: 0; flex: 1 1 auto; }
.lb-model-name { display: flex; align-items: baseline; gap: 6px; min-width: 0; font-size: 13px; color: var(--dsw-alias-label-primary, CanvasText); }
.lb-model-id { flex: none; font-size: 11px; color: var(--dsw-alias-label-tertiary, #8a8f98); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.lb-model-meta { font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-tertiary, #8a8f98); }

/* ---- credit items ----
 * A plan can carry dozens of top-up packs, and every one of them is a row the
 * page does not need to show at once: cap the list and let it scroll instead of
 * pushing the action section off the screen. The cap tracks the window like the
 * model list does (a smaller share, the items are secondary), and max-height,
 * not height, keeps a short list at its natural size with no empty track. This
 * is the only elastic element in the overview, so it also carries that page's
 * headroom: at 19vh it gives back roughly one model row compared with the 26vh
 * it started at, which is what stopped the overview from growing its own
 * scrollbar. */
.lb-credits { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none;
  max-height: clamp(72px, 13vh, 168px); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin;
  scrollbar-color: var(--dsw-alias-border-l2, rgba(127,127,127,.4)) transparent; }
.lb-credits::-webkit-scrollbar { width: 8px; }
.lb-credits::-webkit-scrollbar-thumb { border-radius: 999px; background: var(--dsw-alias-border-l2, rgba(127,127,127,.4)); }
.lb-credits::-webkit-scrollbar-track { background: transparent; }
.lb-credits > li { flex: none; }

/* ---- banners ---- */
.lb-banner { padding: 6px 10px; border-radius: var(--dsw-radius-md, 9px); font-size: 12px; line-height: 1.55;
  border: 1px solid var(--dsw-alias-state-success-secondary, rgba(127,127,127,.28));
  color: var(--dsw-alias-state-success-primary, var(--dsw-alias-label-primary, CanvasText));
  background: var(--dsw-alias-state-success-tertiary, transparent); }
.lb-banner-error { border-color: var(--dsw-alias-state-error-secondary, rgba(127,127,127,.28));
  color: var(--dsw-alias-state-error-primary, var(--dsw-alias-label-primary, CanvasText)); background: transparent; }
.lb-draft { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 7px 10px; border-radius: var(--dsw-radius-md, 9px);
  font-size: 12px; color: var(--dsw-alias-state-warn-label, var(--dsw-alias-label-secondary, #444));
  border: 1px solid var(--dsw-alias-state-warn-secondary, rgba(127,127,127,.3)); background: var(--dsw-alias-state-warn-tertiary, transparent); }
.lb-error { display: flex; flex-direction: column; gap: 3px; padding: 8px 10px; border-radius: var(--dsw-radius-md, 9px); font-size: 12px;
  border: 1px solid var(--dsw-alias-state-error-secondary, rgba(127,127,127,.3));
  color: var(--dsw-alias-state-error-primary, var(--dsw-alias-label-primary, CanvasText)); }
.lb-error-title { font-weight: 600; }

/* ---- the composer card ---- */
.lb-pill { appearance: none; display: inline-flex; align-items: center; gap: 5px; border-radius: 999px; padding: 1px 9px;
  font: inherit; font-size: 12px; line-height: 1.5; cursor: pointer; white-space: nowrap;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3)); background: transparent;
  color: var(--dsw-alias-label-secondary, #444); transition: background-color .14s ease, border-color .14s ease, color .14s ease; }
.lb-pill:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.10)); color: var(--dsw-alias-label-primary, CanvasText); }
.lb-pill:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #5686fe); outline-offset: 1px; }
.lb-pill-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--dsw-alias-state-success-primary, #2ea043); flex: none; }
.lb-pop { position: fixed; z-index: 60; display: flex; flex-direction: column; gap: 9px; padding: 12px;
  border-radius: var(--dsw-radius-lg, 14px); border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.28));
  background: var(--dsw-specific-menu, var(--dsw-alias-bg-layer-3, Canvas));
  box-shadow: var(--dsw-elevation-prominent, 0 8px 32px rgba(0,0,0,.22));
  backdrop-filter: var(--dsw-menu-backdrop-filter, none);
  font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary, #444); }
.lb-pop-head { display: flex; align-items: center; gap: 8px; }
.lb-pop-title { flex: none; white-space: nowrap; font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary, CanvasText); }
.lb-pop-actions { flex: none; margin-left: auto; display: flex; align-items: center; gap: 4px; }
.lb-mini { appearance: none; display: inline-flex; align-items: center; gap: 4px; flex: none; white-space: nowrap;
  padding: 3px 8px 3px 6px; border-radius: 999px; font: inherit; font-size: 11px; line-height: 16px; font-weight: 500;
  border: 1px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary, #444); cursor: pointer;
  transition: background-color .12s ease, border-color .12s ease, color .12s ease; }
.lb-mini:hover:not(:disabled) { background: rgba(127,127,127,.10); border-color: var(--dsw-alias-border-l2, rgba(127,127,127,.3)); color: var(--dsw-alias-label-primary, CanvasText); }
.lb-mini:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #5686fe); outline-offset: 1px; }
.lb-mini:disabled { opacity: .6; cursor: default; }
.lb-mini-brand { background: rgba(86,134,254,.10); color: var(--dsw-alias-brand-primary, #5686fe); }
.lb-mini-brand:hover:not(:disabled) { background: rgba(86,134,254,.18); border-color: rgba(86,134,254,.34); color: var(--dsw-alias-brand-primary, #5686fe); }
.lb-mini-icon { flex: none; display: block; }
.lb-spin { animation: lb-spin .9s linear infinite; }
@keyframes lb-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .lb-spin { animation: none; opacity: .55; } }
.lb-pop-table { display: flex; flex-direction: column; gap: 2px; }
.lb-pop-tr { display: flex; align-items: center; gap: 8px; padding: 3px 0; }
.lb-pop-th { flex: 1 1 auto; min-width: 0; font-weight: 400; font-size: 11px; color: var(--dsw-alias-label-tertiary, #8a8f98); }
.lb-pop-td { flex: none; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-primary, CanvasText); }
.lb-pop-foot { font-size: 11px; color: var(--dsw-alias-label-tertiary, #8a8f98); }

/* ---- the plugin's own page ---- */
.lb-summary { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--dsw-alias-label-tertiary, #8a8f98); }
`;

			/**
			 * Put the stylesheet on the page, once.
			 *
			 * Rewritten rather than appended when the id already exists: a hot
			 * reload swaps this module while the old `<style>` stays behind.
			 */
			function installStyles() {
				if (typeof document === "undefined") return;
				try {
					const existing = document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`);
					if (existing !== null) {
						existing.textContent = CARD_CSS;
						return;
					}
					const tag = document.createElement("style");
					tag.dataset.plugin = PACKAGE_NAME;
					tag.dataset.pluginCss = STYLE_ID;
					tag.textContent = CARD_CSS;
					document.head.appendChild(tag);
				} catch {
					// A host without a DOM still renders; it just loses the polish.
				}
			}
			installStyles();

			/** Format an epoch timestamp as a local wall-clock time. */
			function clock(value) {
				if (!Number.isFinite(value)) return "—";
				const date = new Date(value);
				if (Number.isNaN(date.getTime())) return "—";
				return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
			}

			/** Format a credit amount with the two decimals the balance is read in. */
			function credits(value) {
				if (value === undefined || value === null || !Number.isFinite(value)) return "—";
				return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
			}

			/** Format a token count compactly. */
			function tokens(value) {
				if (!Number.isFinite(value)) return "—";
				if (value < 1000) return String(value);
				if (value < 1000000) return `${(value / 1000).toFixed(1)}k`;
				return `${(value / 1000000).toFixed(2)}M`;
			}

			/** Format an epoch timestamp as a local date and time. */
			function dateTime(value) {
				if (value === undefined || value === null) return undefined;
				const date = new Date(value);
				if (Number.isNaN(date.getTime())) return undefined;
				return date.toLocaleString();
			}

			/** The translator used before the host binds one (and as a fallback). */
			function fallbackTranslator(key, params) {
				const template = zh[key] ?? key;
				return template.replace(/\{(\w+)\}/g, (_match, name) => String(params?.[name] ?? ""));
			}

			/**
			 * The host context, captured when the plugin is applied.
			 *
			 * The components are declared before `apply` runs, so they cannot
			 * close over the context directly; it is published here instead.
			 */
			let hostContext;
			/**
			 * The shared status store.
			 *
			 * One ticker serves every surface, so a second surface costs no extra
			 * request. The store starts when the first surface subscribes and stops
			 * when the last one leaves. The interval is the one the server asks
			 * for (`settings.refreshIntervalSeconds`), so the card and the server
			 * cannot drift apart.
			 */
			const listeners = new Set();
			let snapshot;
			/**
			 * When the snapshot was last accepted from the server.
			 *
			 * The composer popover prints it the way the workbuddy card does
			 * ("最近刷新 09:34"): a balance without an age is a number the user
			 * cannot trust, and the ticker's interval is user-configurable.
			 */
			let fetchedAt;
			let transportError;
			let actionError;
			let clientPath;
			let selfTestResult;
			/**
			 * The outcome of the last action, per surface.
			 *
			 * A button that only greys out while working leaves the user unable to
			 * tell a success from a no-op, so the action's own answer is kept here
			 * and rendered next to the buttons: `pending` while the request is in
			 * flight, then `ok`/`failed` with the message the host returned.
			 */
			let actionState;
			let timer;
			let timerIntervalMs;
			/** The action now in flight, so two buttons cannot race each other. */
			let pendingAction;

			/** The interval the server asks for, clamped to a sane band. */
			function intervalMs() {
				const seconds = snapshot?.settings?.refreshIntervalSeconds;
				const requested = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : DEFAULT_POLL_INTERVAL_MS;
				return Math.min(MAX_POLL_INTERVAL_MS, Math.max(MIN_POLL_INTERVAL_MS, requested));
			}

			/** (Re)start the ticker when the requested interval changed. */
			function syncTimer() {
				const next = intervalMs();
				if (timer !== undefined && next === timerIntervalMs) return;
				if (timer !== undefined) clearInterval(timer);
				timerIntervalMs = next;
				timer = setInterval(() => {
					void load();
				}, next);
			}

			/** The store's current value, as every surface sees it. */
			function view() {
				return {
					status: snapshot,
					fetchedAt,
					transportError,
					actionError,
					clientPath,
					selfTestResult,
					actionState,
					pendingAction
				};
			}

			/** Tell every subscriber what the store holds now. */
			function publish() {
				const next = view();
				for (const listener of listeners) listener(next);
			}

			/** Read the status document once. */
			async function load() {
				try {
					const response = await fetch(STATUS_PATH, { headers: { accept: "application/json" } });
					if (!response.ok) {
						const detail = await response.json().catch(() => undefined);
						transportError = typeof detail?.error === "string" ? detail.error : `HTTP ${response.status}`;
						publish();
						return;
					}
					const payload = await response.json();
					snapshot = payload;
					fetchedAt = Date.now();
					transportError = undefined;
					syncTimer();
					publish();
				} catch (error) {
					// Keep the last value: a failed poll is not worth a blank card.
					transportError = error instanceof Error ? error.message : String(error);
					publish();
				}
			}

			/**
			 * Subscribe to the store.
			 *
			 * The settings page is mounted lazily, long after the pill and the
			 * badge have subscribed. A "first subscriber only" load would leave
			 * that late surface staring at 读取中… forever (or until the next
			 * 60-second tick), so every subscriber is given the value the store
			 * already holds *synchronously*, and a fresh read is always kicked
			 * off. The ticker itself is still owned by the first subscriber.
			 */
			function subscribe(listener) {
				listener(view());
				listeners.add(listener);
				if (listeners.size === 1) syncTimer();
				void load();
				return () => {
					listeners.delete(listener);
					if (listeners.size === 0 && timer !== undefined) {
						clearInterval(timer);
						timer = undefined;
						timerIntervalMs = undefined;
					}
				};
			}

			/**
			 * The host's per-session model-selection service (`ctx.modelDirectories`).
			 *
			 * The composer pill only belongs beside a LobsterAI model: a balance for
			 * this account is noise while a DeepSeek model is in the seat. The seat is
			 * the host's own, so its current selection is read from the host's
			 * directory rather than guessed from what this plugin offers.
			 */
			let hostModelDirectories;
			/** Callbacks waiting for the service (or a selection) to change. */
			const selectionListeners = new Set();

			/**
			 * The face this plugin needs from one session's directory.
			 *
			 * `directoryFor` throws for a session the host has no binding for, and a
			 * shell without the service yields `undefined`: both mean "no opinion",
			 * which keeps the pill visible on hosts that cannot answer.
			 */
			function modelSelectionStore(sessionId) {
				if (hostModelDirectories === undefined || sessionId === undefined) return undefined;
				try {
					return hostModelDirectories.directoryFor(sessionId)?.store;
				} catch {
					return undefined;
				}
			}

			/**
			 * Read the seat's selection.
			 *
			 * `undefined` = this shell cannot tell (show the pill, as before);
			 * `{}` = known to be unresolved yet (hide, the seat is still loading);
			 * otherwise the `{ provider, model }` actually in the seat.
			 */
			function readModelSelection(sessionId) {
				const store = modelSelectionStore(sessionId);
				if (store === undefined) return undefined;
				let current;
				try {
					current = store.getSnapshot()?.current;
				} catch {
					return undefined;
				}
				if (current === undefined || current === null) return {};
				return { provider: current.provider, model: current.model };
			}

			/** Track the model seat of one session. */
			function useModelSelection(sessionId) {
				const [selection, setSelection] = React.useState(() => readModelSelection(sessionId));
				React.useEffect(() => {
					const update = () => setSelection(readModelSelection(sessionId));
					// Two sources: the directory's own store (selection changes) and
					// the service itself (it may resolve after this component mounts).
					const stopStore = modelSelectionStore(sessionId)?.subscribe(update);
					selectionListeners.add(update);
					update();
					return () => {
						if (typeof stopStore === "function") stopStore();
						selectionListeners.delete(update);
					};
				}, [sessionId]);
				return selection;
			}

			/** Read the shared status into a component's state. */
			function useStatus() {
				// Seed from the store directly: the effect may run a frame later,
				// and a mounted settings page must not paint 读取中… in between.
				// Keep the local name off `view` — that is the store's snapshot
				// function, and shadowing it would break the lazy initialiser.
				const [state, setState] = React.useState(() => view());
				React.useEffect(() => subscribe(setState), []);
				return [state, () => { void load(); }];
			}

			/**
			 * Ask the host to do something, and let the card read the result.
			 *
			 * A failure is kept where the card can show it: the request itself may
			 * fail (the plugin is not mounted, the page is not served), and the
			 * host may refuse the action. Neither is swallowed.
			 */
			/**
			 * Record a local failure that never reached the host.
			 *
			 * Both surfaces show the same banner, so a click the plugin could not
			 * route — a settings dialog this shell does not expose — must report
			 * itself in the same place as a failed request rather than silently
			 * doing nothing.
			 */
			function setActionFailure(message) {
				actionError = message;
				actionState = { action: undefined, phase: "failed", message, at: Date.now() };
				publish();
			}

			async function act(action, body) {
				pendingAction = action;
				actionState = { action, phase: "pending", message: undefined, at: Date.now() };
				publish();
				let succeeded = false;
				try {
					const response = await fetch(`${ACTION_PATH}?action=${encodeURIComponent(action)}`, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(body ?? {})
					});
					const payload = await response.json().catch(() => undefined);
					if (!response.ok) {
						const detail = typeof payload?.error === "string" ? payload.error : `HTTP ${response.status}`;
						actionError = detail;
						actionState = { action, phase: "failed", message: detail, at: Date.now() };
					} else if (payload?.ok === false) {
						// A probe that reached the upstream and failed is an answer too:
						// show what it said instead of a green tick.
						const detail = typeof payload?.error === "string" ? payload.error : `HTTP ${response.status}`;
						actionError = detail;
						actionState = { action, phase: "failed", message: detail, at: Date.now() };
					} else {
						succeeded = true;
						actionError = undefined;
						if (typeof payload?.path === "string") clientPath = payload.path;
						if (typeof payload?.reply === "string") {
							selfTestResult = `${payload.model ?? "?"}: ${payload.reply} (${payload.elapsedMs}ms)`;
						}
						// The host answers each action with what it actually did,
						// which is what the user needs to see after the click.
						actionState = {
							action,
							phase: "ok",
							message: typeof payload?.message === "string" ? payload.message : undefined,
							elapsedMs: payload?.elapsedMs,
							at: Date.now()
						};
					}
					publish();
				} catch (error) {
					const detail = error instanceof Error ? error.message : String(error);
					actionError = detail;
					actionState = { action, phase: "failed", message: detail, at: Date.now() };
					publish();
				} finally {
					pendingAction = undefined;
				}
				// Read the state the host produced, so the card shows what happened.
				void load();
				// Callers with a draft (the model picker) keep it on failure and
				// discard it only after the host accepted the save.
				return succeeded;
			}

			/** A row of label and value. */
			function row(label, value) {
				return h(
					"div",
					{ className: "lb-row" },
					h("span", { className: "lb-row-label" }, label),
					h("span", { className: "lb-row-value" }, value)
				);
			}

			/**
			 * A titled block.
			 *
			 * Children are variadic because every call site lists its rows as
			 * separate arguments; taking one child would silently drop the rest,
			 * which is exactly how a "no feedback" row disappears without an error.
			 */
			function section(title, ...children) {
				return h(
					"div",
					{ className: "lb-card" },
					h("div", { className: "lb-card-title" }, title),
					...children
				);
			}

			/**
			 * The folding chevron: points down while open, right while folded.
			 * The rotation lives in CSS so the flip animates for free.
			 */
			function chevronIcon(open) {
				return h(
					"span",
					{
						className: "lb-fold-icon",
						"aria-hidden": "true",
						style: open === false ? { transform: "rotate(-90deg)" } : undefined
					},
					h(
						"svg",
						{
							width: 12,
							height: 12,
							viewBox: "0 0 16 16",
							fill: "none",
							stroke: "currentColor",
							strokeWidth: 1.5,
							strokeLinecap: "round",
							strokeLinejoin: "round",
							focusable: "false"
						},
						h("path", { d: "M4 6l4 4 4-4" })
					)
				);
			}

			/**
			 * A titled block whose body folds away under its title.
			 *
			 * The overview stacks account, credits and actions; with the credit
			 * list capped but the sections full, one page was still a long read.
			 * The header is a real <button> (keyboard and screen-reader friendly)
			 * that flips one boolean; the body stays mounted so fold/unfold never
			 * re-fetches or loses scroll, it only stops being painted. Default is
			 * open, matching the old layout, so nothing hides without a click.
			 */
			function FoldableSection(props) {
				const [open, setOpen] = React.useState(true);
				const children = Array.isArray(props.children) ? props.children : [props.children];
				return h(
					"div",
					{ className: "lb-card", "data-lobster-fold": props.foldId },
					h(
						"button",
						{
							type: "button",
							className: "lb-card-head",
							"aria-expanded": open,
							"data-lobster-fold-toggle": props.foldId,
							onClick: () => setOpen(!open)
						},
						h("span", { className: "lb-card-title" }, props.title),
						chevronIcon(open)
					),
					open === false
						? null
						: h("div", { className: "lb-card-body", "data-lobster-fold-body": props.foldId }, ...props.children)
				);
			}

			/** `section` for overview blocks: same card, with a folding header. */
			function foldableSection(foldId, title, ...children) {
				return h(FoldableSection, { foldId, title, children });
			}

			/**
			 * An untitled block.
			 *
			 * The tabbed settings page names the view in its tab already, so the
			 * body is a plain card; the blocks that still need a heading in the
			 * middle of a tab use `section`.
			 */
			function block(...children) {
				return h("div", { className: "lb-card" }, ...children);
			}

			/** A small action button. */
			function actionButton(label, onClick, disabled, variant) {
				return h(
					"button",
					{
						type: "button",
						className: variant === "primary" ? "lb-btn lb-btn-primary" : "lb-btn",
						disabled: disabled === true,
						onClick
					},
					label
				);
			}

			/** The line under the buttons: what the last click actually did.
			 * Both surfaces share it so a click never looks like it did nothing. */
			function actionBanner(t, state, actionName) {
				if (state === undefined) return null;
				const text = state.phase === "pending"
					? t("actionRunning", { action: actionName(state.action) })
					: state.phase === "failed"
						? t("actionFailed", { message: state.message ?? "" })
						: typeof state.elapsedMs === "number"
							? t("actionSucceededElapsed", { message: state.message ?? t("actionNoMessage"), elapsed: String(state.elapsedMs) })
							: t("actionSucceeded", { message: state.message ?? t("actionNoMessage") });
				return h(
					"div",
					{
						className: state.phase === "failed" ? "lb-banner lb-banner-error" : "lb-banner",
						"data-lobster-action-state": state.phase
					},
					text
				);
			}

			/** A labelled checkbox. */
			function checkbox(label, checked, onChange, disabled) {
				return h(
					"label",
					{ className: "lb-check" },
					h("input", {
						type: "checkbox",
						checked: checked === true,
						disabled: disabled === true,
						onChange: (event) => onChange(event?.target?.checked === true)
					}),
					h("span", null, label)
				);
			}

			/** Compact human-readable metadata for one catalog row. */
			function modelDescription(t, model) {
				const parts = [];
				if (Number.isFinite(model.contextWindow)) parts.push(t("modelContext", { tokens: tokens(model.contextWindow) }));
				if (Number.isFinite(model.maxTokens)) parts.push(t("modelMaxTokens", { tokens: tokens(model.maxTokens) }));
				if (model.reasoning === true) parts.push(t("modelReasoning"));
				if (model.multimodal === true) parts.push(t("modelMultimodal"));
				if (model.busy === true) parts.push(t("modelBusy"));
				if (Number.isFinite(model.costMultiplier)) parts.push(t("modelCost", { multiplier: model.costMultiplier }));
				return parts.join(" · ");
			}

			/**
			 * The checkable model catalogue, shared by the plugin page and the
			 * settings page. Mirrors dsh-connect-trae / dsh-connect-workbuddy:
			 * a search box, bulk toggles, a per-row checkbox, a draft with
			 * Save / Discard, and a meta line per model.
			 *
			 * The host stores a blacklist (`hiddenModelIds`), so the draft holds
			 * the hidden set; `enabled` is simply the complement. An undefined
			 * draft means "show the saved state"; saving only clears it after
			 * the host confirms, so a failed write never loses the user's edits.
			 */
			function ModelConfigList(props) {
				const t = props.t ?? fallbackTranslator;
				const models = Array.isArray(props.models) ? props.models : [];
				const saved = Array.isArray(props.hiddenModelIds) ? props.hiddenModelIds : [];
				const [draft, setDraft] = React.useState(undefined);
				const [query, setQuery] = React.useState("");
				const [onlyEnabled, setOnlyEnabled] = React.useState(false);
				const hidden = draft ?? saved;
				const dirty = draft !== undefined;
				const busy = props.busy !== undefined;
				const keyOf = (model, index) => String(model?.id ?? `model-${index}`);
				const isHidden = (id) => hidden.includes(id);

				const toggleOne = (id, on) => {
					const base = draft ?? saved;
					const next = on ? base.filter((value) => value !== id) : [...new Set([...base, id])];
					setDraft(next);
				};
				const setAll = (on) => {
					const next = on ? [] : models.map(keyOf);
					setDraft(next);
				};
				const save = async () => {
					if (draft === undefined) return;
					const ok = await props.onSave(draft);
					if (ok === true) setDraft(undefined);
				};
				const discard = () => setDraft(undefined);

				const needle = String(query).trim().toLowerCase();
				const shown = models
					.map((model, index) => ({ model, id: keyOf(model, index), index }))
					.filter(({ model, id }) => {
						if (onlyEnabled && isHidden(id)) return false;
						if (needle.length === 0) return true;
						return String(model?.name ?? "").toLowerCase().includes(needle) || id.toLowerCase().includes(needle);
					});
				const enabledCount = models.filter((model, index) => !isHidden(keyOf(model, index))).length;

				return h(
					"div",
					{ className: "lb-root", "data-lobster-model-config": true },
					h(
						"div",
						{ className: "lb-muted" },
						t("modelsVisibleCount", { enabled: enabledCount, total: models.length }),
						" · ",
						props.catalogLive === true ? t("catalogLive") : t("catalogFallback")
					),
					h(
						"div",
						{ className: "lb-btn-row" },
						h("input", {
							type: "search",
							className: "lb-input lb-search",
							placeholder: t("modelSearchPlaceholder"),
							value: query,
							"aria-label": t("modelSearchPlaceholder"),
							onChange: (event) => setQuery(String(event?.target?.value ?? ""))
						}),
						actionButton(t("reloadModels"), () => props.onReload(), busy),
						actionButton(t("modelToggleAll"), () => setAll(true), busy),
						actionButton(t("modelToggleNone"), () => setAll(false), busy)
					),
					h(
						"div",
						{ className: "lb-btn-row" },
						checkbox(t("modelOnlyEnabled"), onlyEnabled, setOnlyEnabled),
						h("span", { className: "lb-muted" }, t("modelsHint"))
					),
					dirty
						? h(
							"div",
							{ className: "lb-draft", "data-lobster-draft": true },
							h("span", null, t("modelDraftHint")),
							actionButton(t("modelSave"), () => { void save(); }, busy, "primary"),
							actionButton(t("modelDiscard"), discard, busy)
						)
						: null,
					shown.length === 0
						? h("div", { className: "lb-muted" }, t("noModels"))
						: h(
							"ul",
							{ className: "lb-models" },
							...shown.map(({ model, id }) =>
								h(
									"li",
									{ key: `model-${id}`, className: "lb-model", "data-off": isHidden(id) === true, title: id },
									h(
										"input",
										{
											type: "checkbox",
											checked: !isHidden(id),
											disabled: busy,
											"aria-label": String(model?.name ?? id),
											onChange: (event) => toggleOne(id, event?.target?.checked === true)
										}
									),
									h(
										"div",
										{ className: "lb-model-main" },
										h(
											"div",
											{ className: "lb-model-name" },
											h("span", null, String(model?.name ?? id)),
											h("span", { className: "lb-model-id" }, id)
										),
										h("div", { className: "lb-model-meta" }, modelDescription(t, model))
									)
								)
							)
						)
				);
			}

			/**
			 * Open this plugin's page in the plugin manager.
			 *
			 * `pluginNavigation` is optional: a host without the plugin manager
			 * simply has nowhere to navigate to, and the card says so instead of
			 * throwing.
			 */
			/**
			 * Open this plugin's section in DSH's settings window.
			 *
			 * The settings dialog belongs to another bundle, so its store is
			 * probed per press rather than captured during apply: a seat that
			 * applied after us would otherwise stay invisible for the session,
			 * and a dead button is worse than a fallback. `entries()` answers an
			 * empty list for a slot nobody declared, so the probe is stateless.
			 *
			 * Returns false when the host offers no route, which lets the caller
			 * say so instead of pretending the click landed.
			 */
			function openSettingsSection() {
				try {
					const slots = hostContext?.get("slots");
					const seat = slots?.entries?.(SETTINGS_SLOT)?.[0]?.store;
					const instance = typeof seat?.create === "function" ? seat.create() : undefined;
					const openSection = instance?.actions?.openSection;
					if (typeof openSection === "function") {
						openSection(SETTINGS_SECTION_ID);
						return true;
					}
				} catch {
					// A shell with a different shape: fall back to the plugin page.
				}
				return openPluginPage();
			}

			function openPluginPage() {
				try {
					const navigation = hostContext?.get("pluginNavigation");
					if (navigation !== undefined && typeof navigation.openBundle === "function") {
						navigation.openBundle(PACKAGE_NAME);
						return true;
					}
				} catch {
					// No navigation on this host: the card stays the only surface.
				}
				return false;
			}

/** The floating card's width, in pixels. */
			const CREDITS_PANEL_WIDTH = 264;
			/** `useLayoutEffect` exists in every React the host ships, but a test
			 * double may only implement `useEffect`; placement tolerates either. */
			const useIsomorphicLayoutEffect = typeof React.useLayoutEffect === "function" ? React.useLayoutEffect : React.useEffect;

			/**
			 * Pin the portalled card to the pill's top-right corner.
			 *
			 * The card lives under `<body>` so the composer cannot clip it, which
			 * means its coordinates have to be measured rather than inherited. It
			 * is laid out once hidden, then placed above the pill (or below it
			 * when the frame is short) and clamped inside the viewport.
			 */
			function useAnchoredPosition(open, anchorRef, panelRef) {
				const [position, setPosition] = React.useState(undefined);
				useIsomorphicLayoutEffect(() => {
					if (!open) {
						setPosition(undefined);
						return undefined;
					}
					const place = () => {
						const anchor = anchorRef.current;
						if (anchor === null || anchor === undefined || typeof window === "undefined") return;
						if (typeof anchor.getBoundingClientRect !== "function") return;
						const rect = anchor.getBoundingClientRect();
						const panel = panelRef.current;
						const height = panel === null || panel === undefined ? 0 : panel.offsetHeight ?? 0;
						const margin = 8;
						const maxLeft = Math.max(margin, window.innerWidth - CREDITS_PANEL_WIDTH - margin);
						const left = Math.min(Math.max(rect.right - CREDITS_PANEL_WIDTH, margin), maxLeft);
						const above = rect.top - 6 - height;
						// A card taller than the space above the pill hangs below it
						// instead: clamping alone would cover the composer.
						const top = above >= margin ? above : rect.bottom + 6;
						setPosition({ left, top });
					};
					place();
					window.addEventListener("resize", place);
					window.addEventListener("scroll", place, true);
					return () => {
						window.removeEventListener("resize", place);
						window.removeEventListener("scroll", place, true);
					};
				}, [open, anchorRef, panelRef]);
				return position;
			}

			/**
			 * The credit pill beside the composer, with the card it opens.
			 *
			 * Position mirrors dsh-connect-workbuddy: the right-hand group of the
			 * composer, next to the model chip. The pill is the always-on reading;
			 * the card carries the account, the balance, the age of the reading and
			 * the two shortcuts that are worth having inside a conversation —
			 * refresh the balance, open the settings page.
			 *
			 * The balance belongs to the account the next request will use, so the
			 * pill only appears while the plugin asks for it there (`showCreditsInMainUi`
			 * and `creditPosition === "composer"`).
			 */
			function ComposerCredits(props) {
				const t = props.t ?? fallbackTranslator;
				const status = props.status;
				const credits_ = status?.credits ?? {};
				const total = credits_.total;
				const failure = props.transportError ?? credits_.error ?? status?.error;
				const [open, setOpen] = React.useState(false);
				const [busy, setBusy] = React.useState(false);
				const [localError, setLocalError] = React.useState(undefined);
				const rootRef = React.useRef(null);
				const panelRef = React.useRef(null);
				const position = useAnchoredPosition(open, rootRef, panelRef);
				const label = total === undefined
					? (failure === undefined ? "—" : t("unavailable"))
					: t("balance", { total: credits(total) });

				/** Close the card when a click lands outside every part of it. */
				React.useEffect(() => {
					if (!open) return undefined;
					if (typeof document === "undefined") return undefined;
					const onPointerDown = (event) => {
						const target = event?.target;
						if (rootRef.current?.contains?.(target) === true) return;
						if (panelRef.current?.contains?.(target) === true) return;
						setOpen(false);
					};
					const onKeyDown = (event) => {
						if (event?.key === "Escape") setOpen(false);
					};
					document.addEventListener("pointerdown", onPointerDown, true);
					document.addEventListener("keydown", onKeyDown, true);
					return () => {
						document.removeEventListener("pointerdown", onPointerDown, true);
						document.removeEventListener("keydown", onKeyDown, true);
					};
				}, [open]);

				const refresh = async () => {
					setLocalError(undefined);
					setBusy(true);
					try {
						await act(ACTIONS.refreshCredits);
					} finally {
						setBusy(false);
					}
				};

				const nickname = status?.account?.nickname ?? status?.account?.yid ?? status?.account?.userId;
				const signedIn = status?.loggedIn === true;
				const refreshed = typeof props.fetchedAt === "number" ? clock(props.fetchedAt) : "—";
				const shownError = failure ?? localError;

				const card = h(
					"div",
					{
						ref: panelRef,
						className: "lb-root lb-pop",
						style: position === undefined
							? { width: `${CREDITS_PANEL_WIDTH}px`, visibility: "hidden", left: 0, top: 0 }
							: { width: `${CREDITS_PANEL_WIDTH}px`, left: `${position.left}px`, top: `${position.top}px` },
						role: "dialog",
						"aria-label": t("pillTitle"),
						"data-lobster-credits-panel": true
					},
					h(
						"div",
						{ className: "lb-pop-head" },
						h("span", { className: "lb-pop-title" }, t("pillTitle")),
						h(
							"span",
							{ className: "lb-pop-actions" },
							h(
								"button",
								{
									type: "button",
									className: "lb-mini",
									style: { whiteSpace: "nowrap", flex: "none" },
									disabled: busy,
									title: t("actionRefreshCredits"),
									"aria-label": t("actionRefreshCredits"),
									"data-lobster-credits-refresh": true,
									onClick: () => { void refresh(); }
								},
								refreshIcon(busy),
								h("span", null, busy ? t("refreshing") : t("actionRefreshShort"))
							),
							h(
								"button",
								{
									type: "button",
									className: "lb-mini lb-mini-brand",
									style: { whiteSpace: "nowrap", flex: "none" },
									title: t("actionOpenSettings"),
									"aria-label": t("actionOpenSettings"),
									"data-lobster-credits-settings": true,
									onClick: () => {
										if (!openSettingsSection()) setLocalError(t("actionOpenSettingsFailed"));
									}
								},
								gearIcon(),
								h("span", null, t("actionOpenSettingsShort"))
							)
						)
					),
					signedIn ? null : h("div", { className: "lb-muted" }, t("signedOut")),
					h(
						"div",
						{ className: "lb-pop-table" },
						h(
							"div",
							{ className: "lb-pop-tr" },
							h("span", { className: "lb-pop-th" }, t("accountColumn")),
							h("span", { className: "lb-pop-th lb-pop-td" }, t("creditsColumn"))
						),
						h(
							"div",
							{ className: "lb-pop-tr" },
							h(
								"span",
								{ className: "lb-pop-th", style: { display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0 } },
								h("span", { style: creditsDotStyle(signedIn) }),
								h("span", { style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, nickname === undefined ? t("notSignedIn") : String(nickname)),
								nickname === undefined ? null : h("span", { style: creditsMarkStyle }, t("currentAccount"))
							),
							h("span", { className: "lb-pop-td" }, total === undefined ? t("unavailable") : credits(total))
						)
					),
					h("div", { className: "lb-pop-foot" }, t("lastRefresh", { time: refreshed })),
					shownError === undefined
						? null
						: h("div", { className: "lb-error", "data-lobster-credits-error": true }, `${t("errorTitle")}: ${shownError}`)
				);

				const portalTarget = typeof document === "undefined" ? undefined : document.body;
				const canPortal = portalTarget !== undefined && ReactDOM !== undefined && typeof ReactDOM.createPortal === "function";
				return h(
					"span",
					{ ref: rootRef, className: "lb-root", style: creditsTriggerWrapStyle },
					h(
						"button",
						{
							type: "button",
							className: "lb-pill",
							title: failure === undefined ? t("pillTitle") : `${t("errorTitle")}: ${failure}`,
							"aria-haspopup": "dialog",
							"aria-expanded": open,
							"data-lobster-credits-trigger": true,
							onClick: () => setOpen(!open)
						},
						h("span", { className: "lb-pill-dot", "aria-hidden": "true" }),
						label
					),
					open
						? (canPortal ? ReactDOM.createPortal(card, portalTarget) : card)
						: null
				);
			}

			/**
			 * The pill, gated on the plugin's own settings.
			 *
			 * The gate is the only subscriber of this surface, so hiding the pill
			 * also stops the polling it caused.
			 */
			function ComposerCreditsGate(props) {
				const [view] = useStatus();
				const settings = view?.status?.settings;
				// The seat's own selection decides whether this balance is relevant:
				// a LobsterAI model is the one this account pays for. `undefined`
				// means the shell cannot answer, and the pill stays as it was.
				const selection = useModelSelection(props.sessionId);
				if (settings?.showCreditsInMainUi !== true) return null;
				if (settings?.creditPosition !== "composer") return null;
				// `{}` (selection still loading) hides too: no point showing this
				// account's balance before the seat says whose model it runs.
				if (selection !== undefined && selection.provider !== PROVIDER_ID) return null;
				return h(ComposerCredits, {
					...props,
					status: view?.status,
					fetchedAt: view?.fetchedAt,
					transportError: view?.transportError
				});
			}

			/**
			 * The badge beside a model name.
			 *
			 * The cell is the host's, so this component is called for every
			 * provider's rows: it redraws the model name, redraws the catalog
			 * badge the host would have drawn, and adds this plugin's marker to
			 * its own models.
			 */
			function ModelLabel(props) {
				const t = props.t ?? fallbackTranslator;
				const provider = props.provider;
				const model = props.model;
				const name = typeof model?.name === "string" ? model.name : "";
				const ours = provider?.id === PROVIDER_ID;
				const badgeText = resolveBadgeText(model?.badge, activeLocale());
				const hostBadge = badgeText === undefined
					? null
					: h(
						"span",
						{ style: badgeStyle(BADGE_TONES[model?.badge?.tone] ?? BADGE_TONES.neutral), title: badgeText },
						badgeText
					);
				const ownBadge = ours
					? h("span", { style: badgeStyle(BADGE_TONES.info), title: t("providerBadge") }, t("providerBadge"))
					: null;
				// The host draws the badge before the name in the trigger and after
				// it in the menus; the same order is kept here.
				const head = props.placement === "trigger" ? [hostBadge, ownBadge] : [];
				const tail = props.placement === "trigger" ? [] : [hostBadge, ownBadge];
				return h(
					"span",
					{ style: labelWrapStyle },
					...head,
					h("span", { style: labelTextStyle }, name),
					...tail
				);
			}

			/** The language the host shows right now, for the catalog badge text. */
			function activeLocale() {
				try {
					return hostContext?.locale?.getSnapshot?.()?.active;
				} catch {
					return undefined;
				}
			}

			/** The text of the host's catalog badge, in the active language. */
			function resolveBadgeText(badge, locale) {
				const text = badge?.text;
				if (typeof text === "string") return text.length > 0 ? text : undefined;
				if (text === null || typeof text !== "object") return undefined;
				const active = typeof locale === "string" ? locale : undefined;
				const value = active === undefined ? undefined : text[active];
				const fallback = text.en;
				const resolved = typeof value === "string" ? value : fallback;
				return typeof resolved === "string" && resolved.length > 0 ? resolved : undefined;
			}

/**
			 * The card on the plugin's own page.
			 *
			 * Deliberately short: everything that changes a setting now lives in
			 * DSH's own settings window, where the 账号登录 / 积分 / 模型 / 设置 /
			 * 操作 tabs hold the details. This card keeps the three things worth
			 * reading from the plugin list — the balance, today's check-in and the
			 * way into that page — and nothing else.
			 */
			function PluginPage(props) {
				const [view] = useStatus();
				const [busy, setBusy] = React.useState(undefined);
				const t = props.t ?? fallbackTranslator;
				const status = view?.status;
				const credits_ = status?.credits ?? {};
				const signin = status?.signin ?? {};
				const models = status?.models ?? [];
				const actionState = view?.actionState;
				const actionName = (action) => {
					if (action === ACTIONS.refreshModels) return t("actionRefreshModels");
					if (action === ACTIONS.refreshCredits) return t("actionRefreshCredits");
					if (action === ACTIONS.refreshLogin) return t("actionRefreshLogin");
					if (action === ACTIONS.claimCheckin) return t("actionClaimCheckin");
					if (action === ACTIONS.refreshAll) return t("actionRefreshAll");
					if (action === ACTIONS.selfTest) return t("actionSelfTest");
					if (action === ACTIONS.openClient) return t("actionOpenClient");
					if (action === ACTIONS.updateSettings) return t("settingsTitle");
					return action;
				};
				const failures = [
					view?.transportError,
					view?.actionError,
					status?.error,
					credits_?.error,
					signin?.error
				].filter((value) => typeof value === "string" && value.length > 0);

				/** Run one action and keep the button disabled while it is in flight. */
				const run = async (action, body) => {
					setBusy(action);
					try {
						return await act(action, body);
					} finally {
						setBusy(undefined);
					}
				};

				if (props.view === "summary") {
					if (status === undefined) return h("span", { className: "lb-root lb-summary" }, t("loading"));
					const total = credits_.total === undefined ? "—" : credits(credits_.total);
					return h("span", { className: "lb-root lb-summary" }, t("summary", { total, models: models.length }));
				}

				const loginRow = status === undefined
					? row(t("loginTitle"), t("loading"))
					: row(t("loginTitle"), status.loggedIn === true ? t("loggedIn") : t("loggedOut"));
				const nickname = status?.account?.nickname ?? status?.account?.yid ?? status?.account?.userId;
				const expires = dateTime(status?.tokenExpiresAt);

				return h(
					"div",
					{ className: "lb-root lb-page", "data-lobster-card": true },
					h(
						"div",
						{ className: "lb-head" },
						h(
							"div",
							{ className: "lb-head-text" },
							h("div", { className: "lb-title" }, status?.displayName ?? t("title")),
							h(
								"div",
								{ className: "lb-sub" },
								status?.loggedIn === true ? t("loggedIn") : t("loggedOut"),
								nickname === undefined ? "" : ` · ${nickname}`
							)
						),
						status === undefined
							? null
							: h(
								"span",
								{ className: "lb-head-state", style: statusPillStyle(status.loggedIn === true) },
								status.loggedIn === true ? t("statusOk") : t("errorTitle")
							)
					),
					block(
						loginRow,
						row(t("tokenExpires"), expires ?? t("tokenUnknown")),
						row(t("channelLabel"), channelLabel(t, status?.channel))
					),
					section(
						t("balanceTitle"),
						h(
							"div",
							{ className: "lb-num" },
							credits_.total === undefined ? t("unavailable") : t("balance", { total: credits(credits_.total) })
						),
						row(
							signin.claimed === true ? t("signinClaimed") : t("signinClaimable"),
							signin.claimedDays === undefined
								? ""
								: t("signinProgress", { days: signin.claimedDays, total: signin.totalDays ?? 0 })
						)
					),
					section(
						t("actionsTitle"),
						actionBanner(t, actionState, actionName),
						h(
							"div",
							{ className: "lb-btn-row" },
							actionButton(
								busy === ACTIONS.claimCheckin ? `${t("actionClaimCheckin")}…` : t("actionClaimCheckin"),
								() => { void run(ACTIONS.claimCheckin); },
								busy !== undefined,
								"primary"
							),
							actionButton(
								busy === ACTIONS.refreshCredits ? `${t("actionRefreshCredits")}…` : t("actionRefreshCredits"),
								() => { void run(ACTIONS.refreshCredits); },
								busy !== undefined
							),
							actionButton(
								busy === ACTIONS.refreshLogin ? `${t("actionRefreshLogin")}…` : t("actionRefreshLogin"),
								() => { void run(ACTIONS.refreshLogin); },
								busy !== undefined
							),
							actionButton(t("actionOpenSettings"), () => {
								if (!openSettingsSection()) setActionFailure(t("actionOpenSettingsFailed"));
							}, busy !== undefined)
						)
					),
					h("div", { className: "lb-muted" }, t("cardHint")),
					failures.length === 0
						? null
						: h(
							"div",
							{ className: "lb-error", "data-lobster-error": true },
							h("div", { className: "lb-error-title" }, t("errorTitle")),
							...failures.map((failure, index) => h("div", { key: `failure-${index}` }, failure))
						)
				);
			}

/**
			 * The plugin's page inside DSH's own settings window.
			 *
			 * This is where the configuration belongs: the plugin page in the
			 * plugin manager only ever described the plugin, while every other
			 * preference lives in the settings window. The page is organised the
			 * way dsh-connect-trae / dsh-connect-workbuddy organise theirs — one
			 * row of small tabs (账号登录 / 积分 / 模型 / 设置 / 操作) with the
			 * buttons that belong to each tab at its top — so a long scroll of
			 * unrelated blocks becomes four short, predictable views.
			 */
			function SettingsPanel(props) {
				const [view] = useStatus();
				const [tab, setTab] = React.useState("overview");
				const t = props.t ?? fallbackTranslator;
				const status = view?.status;
				const settings = status?.settings ?? {};
				const credits_ = status?.credits ?? {};
				const signin = status?.signin ?? {};
				const models = status?.models ?? [];
				const account = status?.account;
				const actionState = view?.actionState;
				const busy = view?.pendingAction;
				const hidden = Array.isArray(settings.hiddenModelIds) ? settings.hiddenModelIds : [];
				const failures = [
					view?.transportError,
					status?.error,
					credits_?.error,
					signin?.error
				].filter((value) => typeof value === "string" && value.length > 0);

				/** Run one action; the store keeps its outcome for the banner. */
				const run = (action, body) => {
					void act(action, body);
				};
				/** A button label that says "working" while its own action runs. */
				const pending = (action, label) => (busy === action ? `${label}…` : label);

				if (status === undefined) {
					return h("div", { className: "lb-root lb-page" }, h("div", { className: "lb-muted" }, t("loading")));
				}

				const actionName = (action) => {
					if (action === ACTIONS.refreshModels) return t("actionRefreshModels");
					if (action === ACTIONS.refreshCredits) return t("actionRefreshCredits");
					if (action === ACTIONS.refreshLogin) return t("actionRefreshLogin");
					if (action === ACTIONS.claimCheckin) return t("actionClaimCheckin");
					if (action === ACTIONS.refreshAll) return t("actionRefreshAll");
					if (action === ACTIONS.selfTest) return t("actionSelfTest");
					if (action === ACTIONS.openClient) return t("actionOpenClient");
					if (action === ACTIONS.updateSettings) return t("settingsTitle");
					return action;
				};

				/** The line under the body: what the last click actually did. */
				const banner = actionBanner(t, actionState, actionName);
				/** The buttons that belong to one tab, at its top. */
				const quick = (...buttons) => h("div", { className: "lb-btn-row" }, ...buttons);
				const creditItems = credits_.items ?? [];

				/** The top third of the merged page: who is signed in,
				 * plus the connectivity self-test (the actions section
				 * was folded away, so this is where a probe belongs). */
				const accountSection = foldableSection(
					"account",
					t("sectionLoginTitle"),
					quick(
						actionButton(
							pending(ACTIONS.refreshLogin, t("actionRefreshLogin")),
							() => run(ACTIONS.refreshLogin),
							busy !== undefined
						),
						actionButton(
							pending(ACTIONS.selfTest, t("actionSelfTest")),
							() => run(ACTIONS.selfTest),
							busy !== undefined
						),
						actionButton(t("actionOpenClient"), () => run(ACTIONS.openClient), busy !== undefined)
					),
					account?.nickname === undefined ? null : row(t("accountName"), account.nickname),
					account?.yid === undefined ? null : row(t("accountYid"), account.yid),
					account?.userId === undefined ? null : row(t("accountUserId"), String(account.userId)),
					row(t("tokenExpires"), dateTime(status.tokenExpiresAt) ?? t("tokenUnknown")),
					row(t("channelLabel"), channelLabel(t, status.channel)),
					view?.selfTestResult === undefined
						? h("div", { className: "lb-muted" }, t("selfTestNone"))
						: row(t("selfTestResult"), view.selfTestResult),
					view?.clientPath === undefined ? null : row(t("clientPath"), view.clientPath)
				);

				/** The middle third: what is left to spend. */
				const creditsSection = foldableSection(
					"credits",
					t("sectionCreditsTitle"),
					quick(
						actionButton(
							pending(ACTIONS.refreshCredits, t("actionRefreshCredits")),
							() => run(ACTIONS.refreshCredits),
							busy !== undefined
						),
						actionButton(
							pending(ACTIONS.claimCheckin, t("actionClaimCheckin")),
							() => run(ACTIONS.claimCheckin),
							busy !== undefined
						),
						actionButton(
							pending(ACTIONS.refreshAll, t("actionRefreshAll")),
							() => run(ACTIONS.refreshAll),
							busy !== undefined
						)
					),
					h(
						"div",
						{ className: "lb-num" },
						credits_.total === undefined ? t("unavailable") : t("balance", { total: credits(credits_.total) })
					),
					h(
						"div",
						{ className: "lb-row" },
						h("span", { className: "lb-row-label" }, signin.claimed === true ? t("signinClaimed") : t("signinClaimable")),
						h(
							"span",
							{ className: "lb-row-value" },
							[
								signin.claimedDays === undefined ? undefined : t("signinProgress", { days: signin.claimedDays, total: signin.totalDays ?? 0 }),
								signin.claimedCredits === undefined ? undefined : t("signinClaimedCredits", { credits: credits(signin.claimedCredits) })
							].filter((value) => value !== undefined).join(" · ")
						)
					),
					creditItems.length === 0
						? null
						: h(
							"ul",
							{ className: "lb-credits", "data-lobster-credit-items": true },
							...creditItems.map((item, index) => {
								const name = item.label ?? item.name;
								const remain = item.creditsRemaining ?? item.remain;
								const lang = typeof props.locale === "string" ? props.locale : undefined;
								const shown = lang !== undefined && lang.startsWith("en") && typeof item.labelEn === "string" ? item.labelEn : name;
								const text = shown === undefined
									? t("creditItemRemainPlain", { type: item.type ?? "", remain: credits(remain) })
									: t("creditItemRemain", { name: shown, remain: credits(remain) });
								const expiry = dateTime(item.expiresAt);
								return h(
									"li",
									{ key: `credit-${index}`, className: "lb-row" },
									h("span", { className: "lb-row-label" }, text),
									h("span", { className: "lb-row-value" }, expiry === undefined ? "" : t("creditExpires", { date: expiry }))
								);
							})
						)
				);

				const modelsBody = [
					block(
						h(ModelConfigList, {
							t,
							models,
							hiddenModelIds: hidden,
							catalogLive: status.catalogLive,
							busy,
							onReload: () => run(ACTIONS.refreshModels),
							onSave: async (ids) => {
								// The boolean is what lets the draft discard itself
								// only after the host accepted the write.
								const ok = await act(ACTIONS.updateSettings, { hiddenModelIds: ids });
								return ok;
							}
						})
					)
				];

				const settingsBody = [
					block(
						checkbox(t("enabledToggle"), settings.enabled !== false, (value) => run(ACTIONS.updateSettings, { enabled: value })),
						h("div", { className: "lb-muted" }, t("enabledHint")),
						checkbox(t("settingShowCredits"), settings.showCreditsInMainUi === true, (value) => {
							run(ACTIONS.updateSettings, { showCreditsInMainUi: value });
						}),
						checkbox(t("settingAutoCheckin"), settings.autoCheckin === true, (value) => {
							run(ACTIONS.updateSettings, { autoCheckin: value });
						}),
						checkbox(t("settingSyncToken"), settings.syncTokenToLobsterAI === true, (value) => {
							run(ACTIONS.updateSettings, { syncTokenToLobsterAI: value });
						})
					),
					block(
						h(
							"div",
							{ className: "lb-row", style: { alignItems: "center" } },
							h("span", { className: "lb-row-label" }, t("settingChannelMode")),
							h(
								"select",
								{
									className: "lb-input",
									value: CHANNEL_MODES.includes(settings.channelMode) ? settings.channelMode : "auto",
									onChange: (event) => {
										const value = String(event?.target?.value ?? "auto");
										run(ACTIONS.updateSettings, { channelMode: value });
									}
								},
								...CHANNEL_MODES.map((mode) => h("option", { key: mode, value: mode }, channelLabel(t, mode)))
							)
						),
						h(
							"div",
							{ className: "lb-row", style: { alignItems: "center" } },
							h("span", { className: "lb-row-label" }, t("refreshIntervalLabel")),
							h("input", {
								type: "number",
								min: 5,
								max: 600,
								step: 5,
								className: "lb-input",
								style: { width: "88px" },
								value: settings.refreshIntervalSeconds ?? 60,
								onChange: (event) => {
									const value = Number(event?.target?.value);
									if (Number.isFinite(value) && value >= 5 && value <= 600) {
										run(ACTIONS.updateSettings, { refreshIntervalSeconds: value });
									}
								}
							})
						)
					)
				];

				const bodies = {
					overview: [accountSection, creditsSection],
					models: modelsBody,
					settings: settingsBody
				};
				const tabs = [
					{ id: "overview", label: t("sectionOverviewTitle") },
					{ id: "models", label: t("sectionModelsTitle") },
					{ id: "settings", label: t("sectionSettingsTitle") }
				];
				const active = bodies[tab] === undefined ? bodies.overview : bodies[tab];

				return h(
					"div",
					{ className: "lb-root lb-page", "data-lobster-settings": true },
					h(
						"div",
						{ className: "lb-head" },
						h(
							"div",
							{ className: "lb-head-text" },
							h("div", { className: "lb-title" }, status.displayName ?? t("title")),
							h(
								"div",
								{ className: "lb-sub" },
								status.loggedIn === true ? t("loggedIn") : t("loggedOut"),
								account?.nickname === undefined ? "" : ` · ${account.nickname}`,
								status.channel === undefined ? "" : ` · ${channelLabel(t, status.channel)}`
							)
						),
						h(
							"span",
							{ className: "lb-head-state", style: statusPillStyle(status.loggedIn === true) },
							status.loggedIn === true ? t("statusOk") : t("errorTitle")
						)
					),
					h(
						"div",
						{ className: "lb-tabs", role: "tablist" },
						...tabs.map((entry) => h(
							"button",
							{
								key: entry.id,
								type: "button",
								role: "tab",
								className: "lb-tab",
								"aria-selected": tab === entry.id,
								"data-lobster-tab": entry.id,
								onClick: () => setTab(entry.id)
							},
							entry.label
						))
					),
					h(
						"div",
						{ className: "lb-panel", role: "tabpanel", "data-lobster-tab-panel": tab },
						...active
					),
					banner,
					failures.length === 0
						? null
						: h(
							"div",
							{ className: "lb-error", "data-lobster-error": true },
							h("div", { className: "lb-error-title" }, t("errorTitle")),
							...failures.map((failure, index) => h("div", { key: `failure-${index}` }, failure))
						)
				);
			}

			/** The channel mode, in words. */
			function channelLabel(t, mode) {
				if (mode === "direct") return t("channelDirect");
				if (mode === "local-proxy") return t("channelLocalProxy");
				return t("channelAuto");
			}

			const rowStyle = {
				display: "flex",
				justifyContent: "space-between",
				gap: "16px"
			};
			/** The composer pill's wrapper: the outside-click root of the card. */
			const creditsTriggerWrapStyle = { display: "inline-flex", alignItems: "center" };
			/** An icon inside a header pill: never squashed by its label. */
			const creditsIconStyle = { flex: "none", display: "block" };
			/** The refresh glyph: a circular arrow; dimmed while a refresh runs. */
			const refreshIcon = (busy) =>
				h(
					"svg",
					{
						width: 12,
						height: 12,
						viewBox: "0 0 16 16",
						fill: "none",
						stroke: "currentColor",
						strokeWidth: 1.5,
						strokeLinecap: "round",
						strokeLinejoin: "round",
						"aria-hidden": "true",
						focusable: "false",
						style: { ...creditsIconStyle, opacity: busy === true ? 0.55 : 1 }
					},
					h("path", { d: "M13.3 8a5.3 5.3 0 1 1-1.55-3.75" }),
					h("path", { d: "M13.4 2.2v2.9h-2.9" })
				);
			/** The settings glyph: a gear, the shape workbuddy's card uses. */
			const gearIcon = () =>
				h(
					"svg",
					{
						width: 12,
						height: 12,
						viewBox: "0 0 16 16",
						fill: "none",
						stroke: "currentColor",
						strokeWidth: 1.5,
						strokeLinecap: "round",
						strokeLinejoin: "round",
						"aria-hidden": "true",
						focusable: "false",
						style: creditsIconStyle
					},
					h("circle", { cx: 8, cy: 8, r: 2.2 }),
					h("path", {
						d: "M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1"
					})
				);
			const creditsCellStyle = {
				padding: "3px 0",
				fontWeight: 400,
				textAlign: "left",
				verticalAlign: "middle"
			};
			/** The signed-in dot: green while the account is healthy, red otherwise. */
			const creditsDotStyle = (ok) => ({
				display: "inline-block",
				width: "7px",
				height: "7px",
				borderRadius: "50%",
				marginRight: "6px",
				verticalAlign: "middle",
				background: ok
					? "var(--dsw-alias-state-success-primary, #30a46c)"
					: "var(--dsw-alias-state-danger-primary, #d93025)"
			});
			const creditsMarkStyle = { marginLeft: "6px", fontSize: "11px", opacity: 0.7 };
			const valueStyle = {
				textAlign: "right",
				opacity: 0.85
			};
			const mutedStyle = { opacity: 0.7, fontSize: "12px" };
			const actionButtonStyle = {
				appearance: "none",
				background: "transparent",
				border: "1px solid var(--dsh-panel-border, var(--dsw-alias-border, currentColor))",
				borderRadius: "6px",
				color: "inherit",
				cursor: "pointer",
				font: "inherit",
				fontSize: "12px",
				padding: "2px 10px",
				width: "fit-content"
			};
			const buttonRowStyle = {
				display: "flex",
				flexWrap: "wrap",
				gap: "6px"
			};
			const selectStyle = {
				appearance: "auto",
				background: "transparent",
				border: "1px solid var(--dsh-panel-border, var(--dsw-alias-border, currentColor))",
				borderRadius: "6px",
				color: "inherit",
				font: "inherit",
				fontSize: "12px",
				padding: "1px 6px",
				width: "fit-content"
			};
			/** A state chip: green while the sign-in is healthy, red otherwise. */
			const statusPillStyle = (ok) => ({
				flex: "none",
				fontSize: "11px",
				lineHeight: "18px",
				padding: "0 8px",
				borderRadius: "999px",
				color: ok
					? "var(--dsw-alias-state-success-primary, var(--dsw-alias-label-primary, currentColor))"
					: "var(--dsw-alias-state-danger-primary, var(--dsw-alias-label-primary, currentColor))",
				background: ok
					? "var(--dsw-alias-state-success-surface, var(--dsh-panel-border, rgba(127,127,127,0.12)))"
					: "var(--dsw-alias-state-danger-surface, var(--dsh-panel-border, rgba(127,127,127,0.12)))"
			});
			/** The outcome banner under the action buttons. */
			const actionBannerStyle = {
				padding: "4px 8px",
				borderRadius: "6px",
				border: "1px solid var(--dsw-alias-state-success-border, var(--dsh-panel-border, currentColor))",
				fontSize: "12px",
				color: "var(--dsw-alias-state-success-primary, var(--dsw-alias-label-primary, currentColor))"
			};
			const numberInputStyle = {
				appearance: "auto",
				background: "transparent",
				border: "1px solid var(--dsh-panel-border, var(--dsw-alias-border, currentColor))",
				borderRadius: "6px",
				color: "inherit",
				font: "inherit",
				fontSize: "12px",
				padding: "1px 6px",
				width: "88px"
			};
			const labelWrapStyle = {
				display: "inline-flex",
				alignItems: "center",
				gap: "4px",
				maxWidth: "100%"
			};
			const labelTextStyle = {
				textOverflow: "ellipsis",
				minWidth: 0,
				overflow: "hidden",
				whiteSpace: "nowrap"
			};
			/** The chip the host's own badge uses, drawn with the theme tokens. */
			const badgeStyle = (tone) => ({
				flex: "none",
				fontSize: "11px",
				lineHeight: "16px",
				padding: "0 5px",
				borderRadius: "4px",
				color: tone.color,
				background: tone.background
			});

			return {
				inject: ["slots", "locale"],
				apply(ctx) {
					const context = ctx;
					// The components are declared before the context exists, so it is
					// published here for the ones that need the host's services.
					hostContext = context;
					// The composer pill is tied to the seat's selection, which the
					// host owns: subscribe to its directory service when this shell
					// exposes one. A shell without it leaves the pill as it was
					// (visible whenever the setting is on) rather than removing it.
					try {
						context.inject(["modelDirectories"], (scope) => {
							hostModelDirectories = scope.modelDirectories;
							for (const notify of [...selectionListeners]) notify();
						});
					} catch {
						// An older shell: no selection service, no gate.
					}
					// Visible text goes through the host's locale service.
					context.effect(
						() => context.locale.register(NAMESPACE, { zh, en }),
						`${BUNDLE_NAME}: locale`
					);
					// The slots carry no translator in their standard props, so the
					// bound one is injected into all of them. Without this the
					// components fall back to their own Chinese copy and an English
					// host shows Chinese labels.
					const t = context.locale.bind(NAMESPACE);
					// The configuration lives in DSH's own settings window, where
					// every other preference is, so this is the primary page. The
					// id is the plugin's own: it is also the icon's address, and
					// both are registered from this one callback so the pairing
					// cannot drift apart.
					context.slots.inject("settings.section", () => {
						const disposers = [];
						try {
							disposers.push(
								context.slots.register(
									{
										name: "settings.section",
										id: SETTINGS_SECTION_ID,
										order: 40,
										label: () => t("navPanel"),
										locale: NAMESPACE,
										inject: () => ({ t })
									},
									SettingsPanel
								)
							);
						} catch (error) {
							console.error("[dsh-connect-lobsterai] the settings section failed to register:", error);
							for (const dispose of disposers) {
								try {
									dispose();
								} catch {
									// Nothing to do: the page is what mattered.
								}
							}
							return () => {};
						}
						// The nav glyph is a separate slot a host line may not
						// declare; the page must still appear without it.
						try {
							disposers.push(
								context.slots.inject("settings.section.icon", () =>
									context.slots.register(
										{
											name: "settings.section.icon",
											id: SETTINGS_SECTION_ID,
											locale: NAMESPACE
										},
										(props_) => {
											const size = typeof props_?.size === "number" && props_.size > 0 ? props_.size : 16;
											return h("img", {
	src: "data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2048%2048%22%20width%3D%2248%22%20height%3D%2248%22%20role%3D%22img%22%20aria-label%3D%22DSH%20Connect%20LobsterAI%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22bg%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%221%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%23b4232a%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23f0762b%22%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Crect%20x%3D%222%22%20y%3D%222%22%20width%3D%2244%22%20height%3D%2244%22%20rx%3D%2211%22%20fill%3D%22url(%23bg)%22%2F%3E%3Cg%20fill%3D%22%23ffffff%22%3E%3Cellipse%20cx%3D%2224%22%20cy%3D%2215.5%22%20rx%3D%226.2%22%20ry%3D%224.8%22%2F%3E%3Cellipse%20cx%3D%2211.8%22%20cy%3D%2217.5%22%20rx%3D%226%22%20ry%3D%223.9%22%20transform%3D%22rotate(-24%2011.8%2017.5)%22%2F%3E%3Cellipse%20cx%3D%2236.2%22%20cy%3D%2217.5%22%20rx%3D%226%22%20ry%3D%223.9%22%20transform%3D%22rotate(24%2036.2%2017.5)%22%2F%3E%3Cellipse%20cx%3D%2224%22%20cy%3D%2227.5%22%20rx%3D%224.6%22%20ry%3D%227.2%22%2F%3E%3Cpath%20d%3D%22M19.3%2032.4Q24%2034.2%2028.7%2032.4L26.1%2039.9Q24%2041.6%2021.9%2039.9Z%22%2F%3E%3C%2Fg%3E%3Cg%20fill%3D%22none%22%20stroke%3D%22%23ffffff%22%20stroke-width%3D%221.9%22%20stroke-linecap%3D%22round%22%3E%3Cpath%20d%3D%22M20.6%2011.4C19.4%208.2%2016.8%206.6%2014%206.4%22%2F%3E%3Cpath%20d%3D%22M27.4%2011.4C28.6%208.2%2031.2%206.6%2034%206.4%22%2F%3E%3Cpath%20d%3D%22M19.8%2024.5%2015.4%2027.6%22%2F%3E%3Cpath%20d%3D%22M19.6%2029.4%2015.8%2032.8%22%2F%3E%3Cpath%20d%3D%22M28.2%2024.5%2032.6%2027.6%22%2F%3E%3Cpath%20d%3D%22M28.4%2029.4%2032.2%2032.8%22%2F%3E%3C%2Fg%3E%3Ccircle%20cx%3D%2237%22%20cy%3D%2236.5%22%20r%3D%222.8%22%20fill%3D%22%23ffd166%22%2F%3E%3C%2Fsvg%3E",
	alt: "",
	width: size,
	height: size,
	"aria-hidden": "true",
	style: {
		width: `${size}px`,
		height: `${size}px`,
		display: "block",
		borderRadius: "4px",
		objectFit: "contain",
		opacity: props_?.active === false ? 0.75 : 1
	}
});
										}
									)
								)
							);
						} catch (error) {
							console.error("[dsh-connect-lobsterai] the settings nav icon failed to register (page unaffected):", error);
						}
						return () => {
							for (const dispose of disposers) {
								try {
									dispose();
								} catch {
									// A failed disposer must not stop the others.
								}
							}
						};
					});
					// The plugin's own page, keyed by the bundle's package name, where
					// the balance, the check-in, the catalog and the settings are
					// spelled out.
					context.slots.inject("plugins.bundle.config", () => {
						try {
							return context.slots.register(
								{
									name: "plugins.bundle.config",
									key: BUNDLE_NAME,
									locale: NAMESPACE,
									inject: () => ({ t })
								},
								PluginPage
							);
						} catch (error) {
							// A refused registration must not take the page down: the
							// card is one contribution among several.
							console.error("[dsh-connect-lobsterai] the plugin page card failed to register:", error);
							return () => {};
						}
					});
					// The right-hand group of the composer, next to the model chip —
					// the same seat dsh-connect-workbuddy reads the balance from. The
					// balance belongs to the account the next request uses, so it sits
					// where that request is composed; the gate hides it when the plugin
					// asks for it elsewhere.
					context.slots.inject("conversation.input.right", () => {
						try {
							return context.slots.register(
								{
									name: "conversation.input.right",
									id: "lobster-credits",
									order: 4,
									locale: NAMESPACE,
									inject: () => ({ t })
								},
								ComposerCreditsGate
							);
						} catch (error) {
							console.error("[dsh-connect-lobsterai] the credit pill failed to register:", error);
							return () => {};
						}
					});
					// The marker beside a model name. The cell is the host's, so the
					// registration is made at a priority of its own: the default one
					// is taken by the host's own badge.
					context.slots.inject("conversation.input.model.label", () => {
						try {
							return context.slots.register(
								{
									name: "conversation.input.model.label",
									priority: MODEL_LABEL_PRIORITY,
									locale: NAMESPACE,
									inject: () => ({ t })
								},
								ModelLabel
							);
						} catch (error) {
							console.error("[dsh-connect-lobsterai] the model badge failed to register (host badge unaffected):", error);
							return () => {};
						}
					});
				}
			};
		}
	});
})();
