# dsh-connect-lobsterai

把你在 **LobsterAI** 桌面客户端里已登录账号的「积分套餐」搬进 **DeepSeek Harness** —— 零配置、不用设环境变量，**也不需要开着 LobsterAI 客户端**。

插件读取客户端里已经登录好的账号，注册一个 `LobsterAI · 套餐` provider，让你可以直接选用套餐内的任意模型；剩余积分与每日签到则显示在插件卡片里。

> English version: [README.md](./README.md)。

## 亮点

- **零配置** —— 在 LobsterAI 客户端登录一次，插件自动接管这个账号。
- **不必常驻客户端** —— 请求直接发往官方服务端；客户端的本地代理只作为可选的回退通道。
- **动态模型目录** —— 套餐可用模型从服务端读取，模型选择器始终与账号权限一致；服务端不可达时回落到静态列表，选择器不会空白。
- **积分余额** —— 在你工作的地方显示剩余积分，数字与 LobsterAI 客户端完全一致。
- **每日签到** —— 在插件卡片里领取每日积分奖励（每天 100 积分），可手动，也可自动。
- **自动续期** —— 访问令牌到期前自动静默刷新，provider 可以稳定用上几个月。
- **隐私优先** —— 客户端数据库只读打开，插件只写自己的状态文件，本机 HTTP 路由不对外暴露。
- **图片输入** —— `multimodal` 模型声明 `input: ["text","image"]`；宿主附件服务经 `resolveAttachments` / `resolveImageAccess`（惰性读取）透传给 PiAiAdapter，图片经兼容层原样发送给 LobsterAI 服务端。

## 前置条件

- **Windows**，已安装 **LobsterAI** 桌面客户端并**完成登录**。
- 安装了本插件的 **DeepSeek Harness** 桌面端（或 Web 端）。
- 插件会读取 LobsterAI 客户端的数据目录：

  | 内容 | Windows 路径 |
  | --- | --- |
  | 客户端数据根目录 | `%APPDATA%\LobsterAI` |
  | 账号数据库（令牌、账号 id） | `%APPDATA%\LobsterAI\lobsterai.sqlite` |
  | 客户端版本 / 本地代理状态 | `%APPDATA%\LobsterAI\openclaw\loopback-state.json` |

插件访问的官方服务端为 `https://lobsterai-server.youdao.com`。

## 安装

### 从本地目录安装

把插件目录放进 profile 的 `node_modules` —— 桌面 profile 即
`%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-connect-lobsterai`，或者交给命令行：

```powershell
dsh plugin --profile desktop add "<你的插件源码目录>/dsh-connect-lobsterai"
```

之后重启 DeepSeek Harness（或重新加载插件）。provider 会以 `LobsterAI · 套餐`
出现在模型选择器里。

### 从 npm 安装

```powershell
dsh plugin --profile desktop add @zjk01/dsh-connect-lobsterai
```

## 使用

1. 在 LobsterAI 客户端里登录一次。插件不提供自己的登录流程，也绝不会向你要密码。
2. 在 DeepSeek Harness 的模型选择器里，选择 **LobsterAI · 套餐** 下的任意模型。
3. 打开 **设置 → LobsterAI 套餐**，这里是插件的完整管理面板，分成三个小页签：
   - **总览** —— 从上到下两段，一屏看全：
     - 上段「账号与登录」：昵称、账号、用户 ID、登录态到期时间、当前实际使用的通道，配刷新登录态、连通自检、查找客户端，末尾显示自检结果与客户端路径；
     - 下段「积分」：剩余积分大号数字、签到进度，以及每一项的来源、剩余额度、到期时间，配刷新积分、立即签到、一键全部刷新。
   - **模型** —— 服务端返回的完整模型目录，逐项开关（写入 `hiddenModelIds`），支持搜索、只看已启用、一键全开、全关与「从服务端刷新目录」；保存后选择器立即刷新，不用重启或重连；
   - **设置** —— 下表中的所有选项。
   每个按钮都有进行中、成功、失败三态反馈，成功时会显示服务端返回的具体结果与耗时。
4. 输入框旁的积分胶囊只在**当前会话选中的是 LobsterAI 套餐模型时**出现（选了别的 provider 就自动隐藏，也不再轮询）；点开后是一张小卡片：账号、余额、读数时间，以及头部两个小图标按钮“刷新”“设置”。
5. 插件卡片（插件页）只保留简版：余额、今日签到、立即签到、打开设置页——模型与各项设置统一在设置页里改。

## 设置项

| 设置项 | 默认值 | 含义 |
| --- | --- | --- |
| `enabled` | `true` | 是否在模型选择器中提供该 provider。关闭后模型选择器不再出现 LobsterAI 套餐模型，但组件显示的账号与积分不受影响。 |
| `showCreditsInMainUi` | `true` | 是否在主界面显示积分余额。 |
| `creditPosition` | `composer` | 余额显示位置：`composer`（输入框旁）或 `stats`（会话统计）。 |
| `autoCheckin` | `false` | 是否由插件自动领取每日签到。**默认关闭** —— 签到是对你账号的写操作，需要你主动开启。 |
| `channelMode` | `auto` | 请求走哪条通道：`auto`（优先直连，本地代理兜底）、`direct`（只走直连）或 `local-proxy`（只走客户端本地代理，需要客户端正在运行）。 |
| `syncTokenToLobsterAI` | `false` | 是否把刷新后的令牌写回 LobsterAI 客户端。**默认关闭** —— 关闭时插件绝不写入客户端的任何文件。 |
| `hiddenModelIds` | `[]` | 需要从选择器隐藏的模型 id；空数组表示全部显示。设置页的模型开关直接读写这一项。 |
| `refreshIntervalSeconds` | `60` | 状态文档（积分、签到状态、模型）的刷新间隔，单位秒。 |

设置保存在插件自己的文件里：`%USERPROFILE%\.dsh\state\dsh-connect-lobsterai\settings.json`。

## 工作原理

插件不保存任何自己的凭据。每次请求时，它从 LobsterAI 客户端的数据库中读出已登录的账号并用其访问官方服务端：

- **账号** —— `%APPDATA%\LobsterAI\lobsterai.sqlite` 的 `kv` 表保存访问令牌、刷新令牌、账号 id 与安装 id；数据库以只读方式打开。
- **模型** —— 服务端的 `GET /api/models/available`；结果会短暂缓存，服务端不可达时回落到静态目录。
- **积分** —— `GET /api/user/profile-summary`，与 LobsterAI 客户端顶部展示的是同一份数据。
- **签到** —— client-activities 流程：先取活动槽位，再取活动上下文，最后执行签到动作领取每日奖励（每天 100 积分）。
- **请求** —— `POST https://lobsterai-server.youdao.com/api/proxy/v1/chat/completions`，携带账号的访问令牌、客户端能力头，并为每个请求生成新的 trace 头。
- **续期** —— `POST /api/auth/refresh` 用刷新令牌（约 180 天有效）换取新的访问令牌（约 30 天有效），在旧令牌到期前完成。

## 隐私与安全

**读取的文件**

- `%APPDATA%\LobsterAI\lobsterai.sqlite` —— 只读，用于取账号令牌与 id。
- `%APPDATA%\LobsterAI\openclaw\loopback-state.json` —— 用于取客户端版本；在回退通道下还包含本地代理端口与令牌。

**写入的文件**

- `%USERPROFILE%\.dsh\state\dsh-connect-lobsterai\settings.json` —— 插件自己的设置。
- 除非你显式开启 `syncTokenToLobsterAI`，插件**绝不**写入 LobsterAI 客户端自己的文件。

**令牌**

- 访问令牌与刷新令牌只保留在插件内存中：不写入插件状态文件，不写入共享设置文档，也不经由环境变量传递。
- 令牌只通过 HTTPS 发往 LobsterAI 官方服务端。

**网络接口**

- 插件自有路由为 `GET /plugins/dsh-connect-lobsterai/status` 与
  `POST /plugins/dsh-connect-lobsterai/action`；两者都会拒绝 `Host` 或 `Origin` 不是本机的请求，
  因此仅回环地址可访问。

## 故障排查

**提示"未登录"／看不到模型**
插件在 `%APPDATA%\LobsterAI\lobsterai.sqlite` 中没有找到账号。请打开 LobsterAI 客户端登录，
插件会在下次刷新时接管该账号。若客户端装在非默认位置，请确认 `%APPDATA%\LobsterAI` 存在。

**提示"登录态已失效"**
刷新令牌被判定为终态失败（错误码 `40100`、`40101` 或 `41602`）。需要回到 LobsterAI 客户端重新登录
—— 账号被吊销后插件无法自行恢复。

**令牌似乎已过期**
正常情况下不会发生：插件会在访问令牌到期前完成刷新。若刷新因网络错误失败，插件会继续沿用旧令牌，
直到服务端接受刷新为止。

**模型列表为空或过旧**
目录来自服务端。服务端不可达时插件会回落到静态列表，保证选择器不为空 —— 请查看插件卡片上的
目录来源标记（实时／回落），并按刷新按钮。账号本身无权使用的模型会被服务端过滤掉。

**提示"LobsterAI 服务不可达"**
插件访问 `https://lobsterai-server.youdao.com`。请检查网络、代理与防火墙。若是自建部署，
可通过环境变量 `LOBSTERAI_SERVER_BASE_URL` 指向其它服务地址。

**签到失败**
签到是对你账号的写操作，且只在活动进行期间可用。请以插件卡片上的错误信息为准：若当日奖励已领取，
状态只会显示"已领取"；若活动对你的账号未开放，请改在 LobsterAI 客户端里签到。

**安装后什么都没出现**
确认插件目录确实位于 profile 的 `node_modules` 中，并重启 DeepSeek Harness。
provider 名称为 `LobsterAI · 套餐`，provider id 为 `lobsterai` —— 刻意**不叫** `lobsterai-plan`，
因为那是 LobsterAI 客户端自己注册的路由。

## 致谢与参考

本插件在思路上与 DeepSeek Harness 的社区连接器保持一致：

- [dsh-connect-workbuddy](https://github.com/dingminhua/dsh-connect-workbuddy)
- [dsh-connect-trae](https://github.com/dingminhua/dsh-connect-trae)
- [dsh-connect-minimaxcode](https://github.com/JeffTsuiCUG/dsh-connect-minimaxcode)

本插件沿用了它们在 provider 注册、模型目录、积分展示与签到等方面的做法，感谢这些项目的作者。

## License

[MIT](./LICENSE) © 2026 LobsterAI Plan Connector contributors
