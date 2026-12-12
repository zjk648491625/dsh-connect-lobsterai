# 发布清单：npm 与 dshopen.org 开放插件市场

本文件是 `dsh-connect-lobsterai` 的发布操作清单，覆盖两件事：

1. **发布到 npm**（`https://registry.npmjs.org/`）—— 让用户可以用 `dsh plugin --profile desktop add dsh-connect-lobsterai` 安装。
2. **收录到 dshopen.org 开放插件市场** —— 市场入口为 <https://dshopen.org/index.json>，**由人工策展**，不是自动收录：npm 上架只是收录的前提条件。

---

## 0. 已核实的前置事实

| 事实 | 结论 |
| --- | --- |
| npm 包名 `dsh-connect-lobsterai` | **空闲**，可注册 |
| npm 包名 `@dingminhua/dsh-connect-lobsterai` | **空闲**，可注册（若要用 scope） |
| 市场收录方式 | 人工策展，向 dshopen.org 的索引仓库提交条目 |
| 索引条目必含字段 | `name` / `title` / `icon` / `description` / `repository` / `homepage` / `metadata.category` / `keywords` / `versions[]` |
| `versions[]` 单项结构 | `{ version, publishTimestamp, source: { type: "npm", registry: "https://registry.npmjs.org/" }, engines: { dsh: "..." } }` |
| 引擎区间 | `>=0.2.1-rc.2 <0.3.0-0`（与 `package.json` 的 `engines.dsh` 保持一致） |
| 市场内已有的相关条目 | `dsh-lobsterai-daddy`（LobsterAI 账号面板）。**不冲突**：它的 provider id 与本插件的 `lobsterai` 不同，两者在模型选择器中并列共存 |
| 本插件 provider id | `lobsterai`（显示名 `LobsterAI · 套餐`） |

---

## 0.1 已完成的端到端验证（2026-11，本机实测）

以下结果均在 `--profile lobster-test` 的独立 DSH Web 实例上取得，**全程没有运行 LobsterAI 客户端**：

| 验证项 | 方法 | 结果 |
| --- | --- | --- |
| 凭据直读 | `node:sqlite` 只读打开 `lobsterai.sqlite` | 读到账号 `153****0060`、userId 31068 |
| 令牌有效期 | 解 JWT payload | accessToken 30 天、refreshToken 180 天 |
| 模型目录 | `GET /api/models/available` | 22 个模型，`catalogLive=true` |
| 积分余额 | `GET /api/user/profile-summary` | 5193.36，5 项明细，与客户端顶部一致 |
| 每日签到 | `slot → context → actions/check_in` | `claimedDays=57`、奖励 100 积分/天 |
| **真实对话** | 插件内 `self-test` action 走上游流式接口 | `{"ok":true,"model":"deepseek-flash","reply":"通了","elapsedMs":1326}` |
| 客户端 bundle | 单资源 combo `/plugins/??dsh-connect-lobsterai/client.js` | 33476 字节，含 `plugins.bundle.config`、`conversation.input.left`、`conversation.input.model.label`、`self-test` |
| 设置持久化 | `update-settings` → 读回 → 检查状态文件 | 闭环通过，落盘 `~/.dsh/state/dsh-connect-lobsterai/settings.json` |
| 路由安全 | Host/Origin 校验 | 非本机 Host 返回 403 `host-not-trusted` |

> **调试技巧**：`/api/*` 路由有浏览器信任栅栏，但插件自己的 `/plugins/dsh-connect-lobsterai/*` 路由只校验 Host/Origin，
> 因此 `curl -X POST "http://127.0.0.1:<port>/plugins/dsh-connect-lobsterai/action?action=self-test"` 可直接用于冒烟测试。
> 注意 curl 的 `??` 组合 URL 需要加 `--globoff`。

---

## 0.1.1 协议兼容层（2026-11-10，真实 GUI 回归）

用户实测报告过多类报错：`500 {"code":500,"message":"服务器内部错误"}`、`角色信息不正确`、`API 密钥无效`、`不支持的模型: yd-fast (allowed providers: LobsterAI)`。逐项二分请求体后在**运行中的桌面端 GUI** 全部复现并修掉。这些转换原本由 LobsterAI 客户端内的官方兼容插件 `resources/cfmind/third-party-extensions/lobsterai-model-compat/` 负责；本插件直连官方服务端，必须在自己的 adapter 里补齐同等契约。

| 报错 | 根因 | 修复位置 |
| --- | --- | --- |
| `500 服务器内部错误` | 历史 assistant 带 `tool_calls` 但缺 `reasoning_content`，服务端直接 500 | `model.compat.requiresReasoningContentOnAssistantMessages = true`（pi-ai 原生开关，见 `dist/api/openai-completions.js:1045`） |
| `角色信息不正确` / `role 'developer' is not allowed` | pi-ai 对 reasoning 模型把 system 转成 `developer` role，部分上游不认 | `model.compat.supportsDeveloperRole = false`，改发 `system` |
| `API 密钥无效` / `invalid temperature` / `lobsterai_options ... no valid thinkingConfig` | Kimi K3 系服务端固定采样，不接受 `temperature`/`top_p`/`n`/`presence_penalty`/`frequency_penalty`/`lobsterai_options`/`thinking` | `lib/compat.js` 的 `compatPayload()` 剥离这些字段并强制 `reasoning_effort=max`（对齐官方 `kimiK3StreamWrapper.ts`） |
| `不支持的模型: yd-fast / yd-ultra` | 这两个是虚拟 preset id，代理端点只接受真实模型 id | `resolveVirtualModelId()` 静态映射 `yd-fast→deepseek-flash`、`yd-ultra→kimi-k3.1-pro`（对照 `POST /api/models/{id}/resolve` 实测确认，避免每请求多一次往返） |

实现：`lib/compat.js`（纯函数、可单测）经 `createCompatProvider()` 包装自建 provider 的 `stream`/`streamSimple`，在 pi-ai 的 `options.onPayload`（`openai-completions.js:204`，发请求前最后一刻）改写最终请求体 —— 与官方兼容插件用的是同一个注入点。`getModels()` 仍以虚拟 id 暴露 preset，只在 wire 上替换。

回归入口：`POST /plugins/dsh-connect-lobsterai/action?action=self-test&complex=1[&model=<id>]`。`complex=1` 会构造真实 agent 形状的请求（system + 工具定义 + 回放的 assistant tool-call + 工具结果），正是过去会触发上述报错的形状。

| 模型 | 结果 |
| --- | --- |
| `deepseek-flash` / `deepseek-v4-pro` / `glm-5.3-flashx` | `ok=true`，回复「通了」 |
| `glm-5.3` / `kimi-k3` / `kimi-k3.1-pro` / `MiniMax-M3.1-Flash` / `qwen3.8-max` | `ok=true`（reasoning 模型思考预算内无文本时返回 `stream ok` 提示） |
| `yd-fast` / `yd-ultra`（虚拟模型） | `ok=true`，wire 上分别解析为 `deepseek-flash` / `kimi-k3.1-pro` |


### 0.1.2 签到幂等（2026-11-10）

POST .../action?action=claim-checkin 在当日已签到时，过去会把服务端的「活动奖励已领取」当成异常返回 **HTTP 500**，前端因此显示失败。现在 claim() 先读签到面板，claimed === true 直接短路返回，路由改回 {"ok":true,"alreadyClaimed":true,"message":"今日已签到，无需重复领取"}（实测 claimedDays=58、claimedCredits=5800）。
> 注意：被用户在设置页隐藏的模型不在 pi-ai 目录里，对其自检会返回 `has no configured model` —— 这是 `hiddenModelIds` 的预期行为，不是兼容层故障。

### 0.1.3 界面规整：设置页签化 + 输入框积分卡片（2026-11-10）

设置页原来是一长列 section，插件页（`plugins.bundle.config`）又复制了一份同样的模型列表与设置项，两处都能改、也都不好找。现在：

- **设置页分五个页签**：账号与登录 / 积分 / 模型 / 设置 / 操作。常用按钮放在所属页签顶部（积分页有「刷新积分」「立即签到」，账号页有「刷新登录态」，模型页有「重新载入目录」），「操作」页仍保留全部按钮与三态反馈横幅。页签结构：`role="tablist"` + `role="tab"`（`data-lobster-tab`）+ `role="tabpanel"`（`data-lobster-tab-panel`），默认打开账号页。
- **插件页精简**：只留登录/账号行、余额、今日签到与「立即签到」「刷新积分」「打开设置页」，模型列表与设置项全部下线，附一行指路文案（`cardHint`）。
- **输入框积分改成卡片**（对齐 `dsh-connect-workbuddy` 的 `ComposerCredits`）：胶囊占位从 `conversation.input.left` 移到 `conversation.input.right`，点开后是 portalled 到 `<body>` 的小卡片 —— 标题 + 「刷新积分」「打开设置页」、账号/积分两列表格（当前账号标记）、底部「最近刷新 HH:MM」。卡片按触发器上方定位，视口边缘自动翻转/夹取，点击外部或 Esc 关闭。store 新增 `fetchedAt`，卡片的时间戳才有来源。
- 回归：`lb-tabs-smoke.mjs`（36 项，含页签切换、模型页搜索/勾选、操作页按钮与横幅、胶囊卡片开合与刷新、插件页无模型列表）全 PASS。

### 0.1.4 胶囊跟随模型座位 + 卡片头部改图标胶囊（2026-11-10）

两个使用反馈：

1. **积分胶囊应只在该用有道模型时出现。** 原来只要 `showCreditsInMainUi` 打开，任何模型（包括直连的 DeepSeek）旁边都挂着 LobsterAI 余额，噪音。现在 `ComposerCreditsGate` 读宿主的 `ctx.modelDirectories`：`context.inject(["modelDirectories"], …)` 拿到按 session 的 `directoryFor(sessionId).store`，订阅 `{ current: { provider, model } }`（`conversation.input.right` 是 session 作用域槽位，宿主会注入 `sessionId`）。判定：
   - `current.provider === "lobsterai"` → 显示；
   - 选了别的 provider，或座位仍在解析（`current === null`）→ 不渲染，连轮询也一起停；
   - 宿主没有该服务（旧 shell / 读不到）→ 保持原行为（显示），不因探测失败把功能藏掉。
   两个订阅源：directory store（选择变化）+ 服务本身（服务可能在组件挂载之后才就绪），后者用模块级 `selectionListeners` 广播。
2. **卡片头部两个按钮不再换行。** 原来复用通用 `actionButton`（`padding: 4px 10px`、不设 `nowrap`），在 264px 卡片里「刷新积分」「打开设置页」被挤成两行。现在改用 `creditsHeadButtonStyle` 徽章式胶囊：12px SVG 图标（`refreshIcon` 圆形箭头、`gearIcon` 齿轮）+ 单字文案（`actionRefreshShort`「刷新」/`actionOpenSettingsShort`「设置」），`flex: none` + `whiteSpace: nowrap`，高度固定 16px 行高；设置按钮带品牌色 10% 背景（`var(--dsw-alias-brand-primary)`），刷新按钮透明、刷新中降透明度。

回归：`lb-tabs-smoke.mjs` 扩到 44 项并全 PASS，其中新增「切换 provider 后胶囊隐藏 / 切回显示 / 座位解析中隐藏」「头部恰好两个胶囊」「胶囊 `whiteSpace: nowrap` 且 `flex: none`」「两个 12px SVG 图标」等断言。活体 GUI（55037）`status` 与 `self-test&complex=1` 均正常。

### 0.1.5 勾选模型即时同步到模型选择器（2026-11-10）

反馈：在设置页勾掉某个模型后，模型选择器里仍然列着它，像没保存一样。

根因不在保存链路（`update-settings` → `settings.update` → `invalidate()` 都已生效，`status` 也一直是全量列表），而在**通知**：客户端的模型目录是按连接缓存的，`dsh-client-ui-model-selection` 只在三个宿主事件之一到达时重载——`llm/adapters-updated`、`settings/document-updated`、`credentials/reference-updated`。插件通过自己的 HTTP action 改自己的 `settings.json`，绕开了宿主的 settings 文档，所以这三个事件一个都不会发；只有重连或重启才会重新拉目录。

修复放在 `lib/index.js`：新增 `announceModelCatalog()`，先 `invalidate()` 重建 profile，再用 `registerAdapter()` 返回的 handle 做一次 `replace([PROVIDER_ID])` 重新提交路由。`dsh-llm` 的 `commitRoutes()` 在每次提交（含等值替换）后都会 `emitAdaptersUpdated()`，该事件由 `dsh-api-remotes` 以 `mode: "emit"` 转发给客户端（`lib/types/remote-events.js`），客户端目录随之 `catalog.refresh()`，选择器、宿主的设置页与插件卡片三处同时更新。四个入口统一走它：挂载后的首次目录拉取、`refresh-models`、`refresh-all`、`update-settings`（`enabled` / `hiddenModelIds` / `channelMode` 变化时）。替换失败（例如注册已被释放）只记 `ctx.logger.warn`，不影响设置本身已保存。

顺带确认 `pi-ai` 的 `getModels()` 是动态求值的（`dist/models.js` 的 `getModels(provider)` 直接调 provider 的 `getModels()`），所以 `visibleModels` 里的 `settings.get(...)` 过滤条件在保存后立刻作用于下一次 `listModels`，无需重建 provider 对象。

活体（GUI 50617）：`update-settings` 把 `glm-5.3` 加入 `hiddenModelIds` → `{"ok":true,"message":"设置已保存"}`，随后还原为原列表；`status` 仍返回全部 21 个模型（设置页需要看到被隐藏项才能重新勾选），`self-test&complex=1` 正常。客户端仍按磁盘内容生成 bundle，宿主侧已热重载，浏览器 Ctrl+R 一次即可。
### 0.1.6 界面现代化：令牌驱动样式表（2026-11-10）

反馈：界面要参考 `dsh-connect-workbuddy` / `dsh-connect-trae` 做得更现代一些。

做法：不再逐处写内联样式，改为向 `document.head` 注入一张样式表（`installStyles()`，`<style data-plugin="dsh-connect-lobsterai" data-plugin-css="dsh-connect-lobsterai/client.css">`；已存在则改写 `textContent`，因此热重载不会叠加标签）。全部颜色、圆角、阴影读宿主真实主题令牌，所以亮/暗色自动跟随。

关键取舍（先核对令牌表，避免猜变量名）：早期代码里的 `--dsh-panel-border`、`--dsw-alias-border`、`--dsw-alias-background-elevated`、`--dsw-alias-state-*-surface` 在 `dsh-client-ui-theme` 里**并不存在**，已全部替换为真实令牌（`--dsw-alias-border-l1/l2/l3/l4`、`--dsw-alias-bg-layer-1/2/3`、`--dsw-alias-settings-card-fill/stroke`、`--dsw-alias-label-primary/secondary/tertiary/dimmed`、`--dsw-alias-interactive-bg-hover`、`--dsw-alias-brand-primary`、`--dsw-elevation-panel/prominent/soft`、`--dsw-specific-menu`、`--dsw-menu-backdrop-filter`、`--dsw-radius-*`）。

视觉规范（对齐 workbuddy）：设置页与插件页为居中单列（`max-width` 约束 + 28px 上留白）、卡片化分区、页签为分段控件（`[aria-selected="true"]` 用 `bg-layer-3` + `elevation-soft`）；主按钮为**反相**样式（`label-primary` 作底色、`bg-layer-3` 作文字），品牌蓝只用于描边、下划线、焦点环与复选框——这一条来自参考插件的实测规范，不是主观选择。输入框焦点带 3px 品牌色光晕；模型行 `[data-off="true"]` 降透明；弹层用 `--dsw-specific-menu` 背景 + `elevation-prominent` 阴影 + `menu-backdrop-filter`，与宿主菜单同质感。

清理：删掉 34 个已废弃的内联样式常量（共 226 行），文件从 2432 行降到 2207 行；所有 `>` / `+` / `~` 子选择器计数为 0，因此 0.2.3 新增的 `[data-slot-item]` / `[data-slot-children]` / `[data-slot-factory]` 包裹层不会破坏本插件样式。

回归：`test/ui-smoke.mjs` 增加 6 项样式断言（样式表注入且唯一、带热重载标记、关键规则存在、含 `:hover`/`:focus-visible`、主题令牌引用数 > 40、主按钮确为反相），合计 **50 项 PASS**。活体（GUI 51485）：`status` 21 模型、`channel=direct`、积分 6983.75。
## 0.1.7 与 DSH 版本升级的兼容性核对（2026-11-10）

本机桌面端内置 **0.2.2-rc.5**（`C:\soft\DeepSeek Harness\resources\app.asar` 内 `@deepseek-ai/dsh/package.json`；监听端口 51485 的进程即该实例）。npm 上最新为 `0.2.3-alpha.3`。逐条比对 `docs/upgrade-guide` 里 0.2.3 的条目，对本插件有实际影响的是三条：

1. **`react-19-client-runtime`（0.2.3-alpha.2）** —— 客户端 React 从 18.3 升到 19.3。已审计：本插件只用 `useState` / `useEffect` / `useRef` / `useLayoutEffect` 与 `ReactDOM.createPortal`，**不含** `ReactDOM.render`、`findDOMNode`、`unmountComponentAtNode`、`react-dom/test-utils`、`propTypes`、`defaultProps`、字符串 ref、legacy context 任何一项（逐项计数均为 0）。`react` / `react-dom` 通过宿主模块表 `require`，不打包副本，因此升级后自动跑在 React 19 上，无需改代码。
2. **`theme-standard-prop`（0.2.3-alpha.2）** —— 每个 Slot 组件新增必填标准 prop `useTheme`。本插件不手写完整 props、也没有自注入 `hooks.theme`（计数 0），只从 `inject` 拿 `t`，因此不受影响；若日后需要读主题，按指南改读 `props.useTheme`。
3. **DOM 根节点变化**（`list-item-roots` / `hoc-slot-children-outlet` / `factory-content-roots`，均 0.2.3-alpha.2）—— 新增 `[data-slot-item]`、`[data-slot-children]`、`[data-slot-factory]` 包裹层（`display: contents`）。这些只影响 CSS 子代/兄弟选择器；本插件样式表里的 `>` / `+` / `~` 组合子计数为 0，全部靠自身类名命中，因此不受影响。

其余条目（`plugin-update-method` 的 `BundleInfo.updatable` → `update`、`node-24-22-3` 的 Node 版本下限、`session-query-inspect-session-removed`、`invalid-tool-arguments-code` 等）均不涉及本插件使用的能力。**结论：本插件在 0.2.3 上无需改动即可运行**；`engines.dsh` 已声明为 `>=0.2.1-rc.2 <0.3.0-0`，覆盖到 0.2.x 全系。

若未来要升级到 0.3.x，`engines.dsh` 的上界需要同步放宽，并按 `references/upgrading.md` 的做法从 `v0.2.3-*` 目录逐版推进核对。
### 0.1.8 页签合并：账号 / 积分 / 操作合成一页三段（2026-11-10）

反馈：账号与登录、积分、操作三个页签内容都不长，分三处点开反而绕，合并成上中下三段。

结果：页签从 5 个降到 **3 个**——`总览` / `模型` / `设置`，默认停在 `总览`。

- **上段**「账号与登录」：刷新登录态 / 查找客户端按钮，昵称、yid、userId、令牌到期、当前通道。
- **中段**「积分」：刷新积分 / 立即签到 / 一键全部刷新按钮，大号余额、签到进度、积分条目明细。
- **下段**「操作」：全部七个动作按钮，以及连通自检结果与客户端路径。

实现：`accountBody` / `creditsBody` / `actionsBody` 三个数组改为 `accountSection` / `creditsSection` / `actionsSection` 三个 `section(...)`（带标题的卡片），总览页签的 body 就是这三者的数组，`.lb-panel` 的 `flex-direction: column; gap: 10px` 直接给出上中下的间距，不需要额外容器。原来每个页签顶部的按钮保留在各段卡片内部，不再重复。操作反馈横幅仍由页面底部统一渲染，因为动作现在都在同一页，不需要按页签分家。

文案：新增 `sectionOverviewTitle`（总览 / Overview）；旧的 `sectionLoginTitle` / `sectionCreditsTitle` / `sectionActionsTitle` 继续作为三段卡片的标题使用，未废弃。

回归：`test/ui-smoke.mjs` 从 50 项扩到 **55 项 PASS**，新增/改写的是——页签恰好 3 个、旧页签 id 已消失、默认停在 overview、总览是三张上下堆叠的卡片且标题顺序为「账号与登录 → 积分 → 操作」、余额与签到落在中段、七个按钮落在下段。活体（GUI 51485）：21 模型、`channel=direct`、积分 6983.68、签到 78 天、复杂自检「通了」672ms。

### 0.1.9 积分条目列表限高滚动（2026-11-10）

反馈：积分明细把页面撑太长，希望列表矮一点、超出的部分出滚动条。

实测这个账号的 `credits.items` 有 **23 条**（22 条「每日登录奖励」+ 1 条「加油包」），一条 18px 左右，整段接近 420px，确实会把下段「操作」挤出视口。

实现：积分明细原来复用了模型列表的 `.lb-models`，两者共用无法单独限高，故拆出独立类 `.lb-credits`（并加 `data-lobster-credit-items` 便于断言）：

- `max-height: 132px` —— 用 `max-height` 而不是 `height`，条目少时保持自然高度，不会留一条空轨道。
- `overflow-y: auto` + `overscroll-behavior: contain` —— 滚到底不把整页一起带走。
- 细滚动条：`scrollbar-width: thin` + `::-webkit-scrollbar` 8px 圆角滑块，颜色用 `--dsw-alias-border-l2`，轨道透明。
- `> li { flex: none }` —— 防止 flex 列布局压缩行高导致文字挤压。

回归：`test/ui-smoke.mjs` 扩到 **61 项 PASS**。活体（GUI 51485）：23 条条目、积分 6983.65、21 模型、`channel=direct`。

### 0.1.10 总览折叠 + 模型列表限高（2026-11-10）

反馈：总览三块支持折叠；模型列表也用滚动条展示，不要整页展开。

实现：

- **折叠**：新增 `FoldableSection` 组件——标题栏是一颗真实 `<button class="lb-card-head">`（可键盘聚焦、`aria-expanded` 标注状态），右侧 12px chevron 随开合旋转（`.lb-fold-icon` 的 CSS transform 过渡）。点标题切换一枚本地 boolean，`open === false` 时不渲染 `lb-card-body`。总览三块（账号与登录 / 积分 / 操作）从静态 `section(...)` 换成 `foldableSection(foldId, title, ...)`，`foldId` 分别为 `account` / `credits` / `actions`，DOM 标注落在 `data-lobster-fold` / `data-lobster-fold-toggle` / `data-lobster-fold-body`。默认全部展开，与旧版一致；折叠态不跨页签记忆（「是否展开」是浏览态不是配置）。
- **模型列表限高**：`.lb-models` 从不限制改为限高 + `overflow-y: auto` + 细滚动条，与 `.lb-credits` 同一契约；`overscroll-behavior: contain` 防止滚到底把整页带走。
- **0.1.11 更新（2026-11-11）：限高改为随窗口自适应**——两处固定 `max-height` 改为 `clamp()` 视口比例：`.lb-models` 用 `clamp(180px, 58vh, 560px)`（下限保三行可用、上限防止大屏吞整页）、`.lb-credits` 用 `clamp(120px, 26vh, 300px)`（积分明细是次级信息占更小份额）。窗口拉伸时列表跟着变高、缩小时自动滚动，不再有「固定 264px 在大窗口里浪费、在小窗口里超高」的问题；68 项 PASS。

测试基建：`test/ui-smoke.mjs` 的 React mock 修了两处与真实 React 不符的语义——`createElement` 在无 rest 参数时保留 `config.children`（折叠卡以 prop 传 children，旧 mock 会把它抹成 undefined）；hook 状态改按「组件函数 + 元素路径」为 key（三张折叠卡共用一个组件函数，按函数 key 会让三张卡共享同一枚 `open`、点一张全收起）。回归从 61 项扩到 **67 项 PASS**，新增——模型列表限高样式、三张卡都带 `data-lobster-fold`、折叠头 `aria-expanded`、折叠积分卡只收自己的 body、其余两块不受影响、再展开还原。活体（GUI 51485）：21 模型、积分 6983.6、复杂自检「通了」900ms。

---
### 0.1.12 操作块取消 + 按钮归位 + 模型页贴合窗口（2026-11-11）

- **操作块取消**：总览从三段（账号与登录 / 积分 / 操作）收敛为两段。原来「操作」卡片里的七个按钮按归属拆分，没有一个动作丢失：
  - 连通自检 → 「账号与登录」（连同自检结果行与客户端路径行一起搬过去，探针属于身份/连通性范畴）；
  - 刷新登录态、查找客户端 → 「账号与登录」；
  - 刷新积分、立即签到、一键全部刷新 → 「积分」；
  - 刷新模型 → 只保留模型页那一处（见下条）。
- **重复按钮清理**：核对确认「操作」块的「刷新模型」与模型页的「重新载入目录」绑定的是同一个 action（`refresh-models` → 后端 `catalog.refresh({ force: true })`，强制绕过缓存从服务端重拉目录）。按「一样就放弃」的规则删除操作块里的重复项，只留模型页一个，并把文案从「重新载入目录」改为「**从服务端刷新目录**」（英文 `Refresh from server`）——原文案看不出它与本地缓存无关，改名后按钮含义自明。
- **模型页贴合窗口**：`.lb-models` 的 `max-height` 从 `clamp(180px, 58vh, 560px)` 改为 `clamp(160px, calc(100vh - 400px), 560px)`。58vh 没有把页面头部、页签、搜索行、内边距算进去，窗口一矮列表仍会顶出外层滚动条；改成「视口高度减去页面其余部分」后，列表高度 + 页面chrome 恒小于视口，设置页自身不再出现外层滚动条，只在列表内部滚动。
- 回归 68 → **71 项 PASS**：新增「操作卡片已消失」「连通自检已移入账号区」「总览不再有重复的刷新模型按钮」，并把折叠序列、卡片数量、底部按钮段、cap 正则等旧断言同步到两段结构。
- 活体（GUI 51485）：21 模型、`channel=direct`、积分 7083.48、24 条积分明细；复杂自检「通了」767ms；`refresh-models` 返回「已刷新模型目录：21 个可用模型」。

---

### 0.1.13 两个页签再让出一行高度（2026-11-11）

0.1.12 之后「总览」和「模型」仍然会冒出外层滚动条。原因是预留的 chrome 高度不够——按行数算恰好贴着折叠线，实际渲染里宿主的边距、卡片 padding 和草稿条又把内容顶出视口一截。

- **模型页**：`.lb-models` 的扣除量从 `calc(100vh - 400px)` 提到 `calc(100vh - 440px)`，即多留一行模型的高度（一行约 40px：`padding: 7px 9px` + 名称 13px 行 + 元信息 11px 行）。
- **总览页**：这一页没有模型列表，唯一可伸缩的元素是积分明细 `.lb-credits`，所以由它承担整页余量——从 `clamp(120px, 26vh, 300px)` 降到 `clamp(104px, 19vh, 260px)`。19vh 在常见窗口下比 26vh 少约一行高度，正好抵消总览多出来的那截。
- 两处仍是 `max-height` 而非 `height`，条目少时保持自然高度、不留空轨道；滚动条样式与 `overscroll-behavior: contain` 不变。
- 回归 **71 项 PASS**（cap 断言本就只匹配 `clamp(..., calc(100vh - Npx), ...)` 与 `clamp(..., Nvh, ...)` 的形状，数值调整不影响判定）。
- 活体（GUI 51485）：21 模型、`channel=direct`、积分 7083.36、24 条明细；复杂自检「通了」456ms。

---


## 0.2 本地安装方式（未发布 npm 时的正确做法）

**不要把未发布的版本号写成纯版本号。** 若 desktop profile 的 `dependencies` 写成 `"dsh-connect-lobsterai": "0.1.0"`，而该版本在 npm 上不存在（`registry.npmjs.org` 返回 404），桌面端一旦执行 `pnpm install` 就会解析失败，可能连带影响整个 profile 的依赖安装。

本机采用 `file:` 协议指向源码目录：

```jsonc
// .dsh/profiles/desktop/package.json
"dependencies": {
  "dsh-connect-lobsterai": "file:../../../插件/dsh-connect-lobsterai"
}
```

相对路径以 profile 目录（`.dsh/profiles/desktop/`）为基准，向上三级到工作区根，再进入 `插件/`。已用 pnpm v11.28.5 实测：`file:` 依赖被正确解析并写入 lockfile，`resolution: {directory: ..., type: directory}`，`pnpm install` 成功装出可加载的目录，`lib/index.js` 与 `lib/client.js` 均存在。

### ⚠️ 改完源码必须重新同步

pnpm 对 `file:` 目录依赖的处理是**复制（hard link 入库）而非符号链接**，因此：

- 修改 `插件/dsh-connect-lobsterai/lib/*.js` 后，`.dsh/profiles/desktop/node_modules/dsh-connect-lobsterai/` **不会自动更新**；
- 必须重跑 `pnpm install`，或手动 `Copy-Item` 覆盖对应文件；
- 客户端 bundle 的 `rev` 由文件 mtime/ctime/size 生成，复制后需重启桌面端（或触发 profile 重载）才会重新打包。

只改 `lib/client.js` / `locale/*.json` 时，手动复制即可；改了 `package.json` 的 `exports` / `dsh.client` 等字段，则必须 `pnpm install` 并重启。

### 1.1 发布前检查项

- [ ] `npm pack --dry-run` 输出的文件清单符合预期（至少包含 `lib/`、`locale/`、`icon.svg`、`cordis.patch.yml`、`README.md`、`LICENSE`）。
- [ ] `lib/client.js` 存在且可被加载（`package.json` 的 `exports` 指向 `./lib/client.js`）。
- [ ] `locale/` 目录存在且包含 `zh.json` / `en.json`（`exports` 中声明了 `./locale/*`）。
- [ ] `icon.svg` 存在且是纯 SVG（无外部引用、viewBox 正方形）。
- [ ] `README.md` 与 `README.zh.md` 内容一致、命令可复制执行、路径为 Windows 路径。
- [ ] `LICENSE` 为 MIT 全文，版权行 `Copyright (c) 2026 LobsterAI Plan Connector contributors`。
- [ ] `package.json` 中：`name` / `version` / `description` / `license` / `icon` / `engines.node` / `engines.dsh` / `peerDependencies` / `files` / `publishConfig` 均已就位。
- [ ] `engines.dsh` 为 `>=0.2.1-rc.2 <0.3.0-0`，`engines.node` 覆盖带 `node:sqlite` 的运行时。
- [ ] `private` 不为 `true`，`publishConfig.registry` 为 `https://registry.npmjs.org`、`access` 为 `public`。
- [ ] `npm whoami` 显示的账号有权发布该包名。
- [ ] 版本号符合语义化：修 bug 用 patch，加设置项/新模型用 minor，动 API 用 major。
- [ ] 发布成功后，把本机 desktop profile 的依赖从 `file:../../../插件/dsh-connect-lobsterai` 改为正式版本号（如 `0.1.0`），再重跑一次 `pnpm install` 验证从 registry 安装可用（详见 0.2 节）。

### 1.2 发布步骤

```powershell
cd <你的插件源码目录>/dsh-connect-lobsterai

npm pack --dry-run          # 先看清单
npm version patch           # 或 minor / major，会自动打 git tag（若在仓库中）
npm publish --access public
```

- 若启用 npm 2FA，发布时需要一次性口令（`npm publish --otp=XXXXXX`）。
- 发布后验证：

```powershell
npm view dsh-connect-lobsterai versions --registry https://registry.npmjs.org/
npm view dsh-connect-lobsterai engines --registry https://registry.npmjs.org/
```

- 用户侧安装验证（在干净 profile 上）：

```powershell
dsh plugin --profile desktop add dsh-connect-lobsterai
```

### 1.3 发布后

- [ ] 把发布后的版本号与时间写回本文件第 3 节的发布记录表。
- [ ] 确认 `https://registry.npmjs.org/dsh-connect-lobsterai` 可访问、README 在包页正常渲染。
- [ ] 打 tag（如 `v0.1.0`）并推送到仓库。

---

## 2. 收录到 dshopen.org 开放插件市场

### 2.1 前置条件

- [ ] **已经发布到 npm**。市场的 `versions[].source` 固定为 npm 源，没有 npm 包就无法收录。
- [ ] 仓库地址可公开访问（GitHub 仓库 README 与本仓库的 README 内容一致或等效）。
- [ ] 插件图标、描述、分类、关键词齐备。

### 2.2 需要的条目字段

| 字段 | 本插件应填的值 |
| --- | --- |
| `name` | `dsh-connect-lobsterai` |
| `title` | `DSH Connect LobsterAI`（或中文名「LobsterAI 套餐」） |
| `icon` | 图标地址（通常指向仓库或 npm 包内的 `icon.svg`） |
| `description` | 插件的一句话简介（英文或中英各一版） |
| `repository` | 仓库地址对象，例如 `{ "url": "https://github.com/<owner>/dsh-connect-lobsterai" }` |
| `homepage` | 插件主页（可与 repository 相同） |
| `metadata.category` | 建议 `providers`（模型 provider）；若同时强调"读取本机客户端凭据"的集成属性，也可选 `integrations` |
| `keywords` | 建议含 `lobsterai`、`model-provider`、`credits`、`check-in`、`dsh`、`deepseek-harness` |
| `versions[]` | 见下 |

`versions[]` 单项：

```json
{
  "version": "0.1.0",
  "publishTimestamp": "2026-11-09T07:00:00.000Z",
  "source": {
    "type": "npm",
    "registry": "https://registry.npmjs.org/"
  },
  "engines": {
    "dsh": ">=0.2.1-rc.2 <0.3.0-0"
  }
}
```

### 2.3 提交流程

- [ ] 向 dshopen.org 的索引仓库提交上述条目（提交方式以该仓库当前的贡献说明为准）。
- [ ] 等待人工策展确认；条目出现在 <https://dshopen.org/index.json> 后再对外宣传。
- [ ] 每次发新版本，向索引追加一个新的 `versions[]` 项（不要覆盖历史版本项）。

### 2.4 收录后检查

- [ ] 在 <https://dshopen.org/index.json> 中能检索到 `dsh-connect-lobsterai`。
- [ ] 条目中的 `engines.dsh` 与 npm 包 `package.json` 的 `engines.dsh` 一致。
- [ ] `source.registry` 指向 npmjs 官方 registry。
- [ ] 在干净环境执行 `dsh plugin --profile desktop add dsh-connect-lobsterai` 可以从市场路径正常安装。

---

## 3. 发布记录

| 版本 | npm 发布时间 | 是否已提交市场 | 备注 |
| --- | --- | --- | --- |
| 0.1.0 | 待填 | 待填 | 首个版本 |

---

## 4. 发布前仍缺的东西

`npm pack --dry-run` 当前清单：**20 个文件**，`lib/`(11) + `locale/`(2) + `docs/`(1) + README 中英 + `icon.svg` + `cordis.patch.yml` + `LICENSE` + `package.json`，无 `node_modules`、无 `test/`，`unpackedSize` 约 205 KiB。已就位：

- `README.zh.md` 已在 `files` 里（此前待办已解决）。
- `lib/client.js` 与 `locale/` 均真实存在并被 `exports` / `files` 正确引用。
- `engines.dsh` = `>=0.2.1-rc.2 <0.3.0-0`，`engines.node` = `^22.19.0 || >=24.0.0`（满足 0.2.3 的 Node 24.22.3+ 要求的上界开放写法）。
- `private: false`，`publishConfig` 指向 npmjs 且 `access: public`。
- 详情页：`locale/*.json` 只有 `meta.title` / `meta.description`，未声明 `meta.detail`，因此插件详情页回退到 README（这是规范允许的路径）。**若要更完整的详情页**，可加 `docs/DETAIL.md`（单图 + 一行图注）与 `preview.svg`，并在两个 locale 里加 `meta.detail`；不做也能发布。

仍需人工处理（**只有这几项，且都只需你做一次**）：

1. **公开仓库地址** —— `package.json` 里还没有 `repository` / `homepage` / `bugs`。npm 页面与市场条目都需要它。
2. **npm 账号与 2FA** —— `npm whoami` 确认已登录、2FA 可用、对该包名有发布权。
3. **包名是否可用** —— `npm view dsh-connect-lobsterai` 若已被占用需换名（例如加 `@dingminhua/` scope）。
4. **市场收录** —— 向 dshopen.org 索引仓库提交条目（字段见 2.2），这一步是人工策展，无自动通道。

---

## 5. 撤回与回滚

- **npm 撤包**：在 72 小时内 `npm unpublish dsh-connect-lobsterai` 可完全下架；超过 72 小时只能把新版本标记为 deprecated。
- **市场撤条目**：向索引仓库提交移除该条目的变更。
- **插件自身回滚**：把已安装 profile 中的插件目录还原到上一个发布版本，或用 `dsh plugin --profile desktop remove dsh-connect-lobsterai` 卸载。
