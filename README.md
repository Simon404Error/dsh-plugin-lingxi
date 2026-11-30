# dsh-plugin-lingxi

把 **WPS 灵犀**（金山办公 AI 助手）接入 [DeepSeek Harness](https://github.com/deepseek-ai/dsh)。

接入后，你可以在 DSH 的模型选择器里直接选灵犀的 14 个真实模型，用你自己的灵犀账号
对话、跑工具、消耗智点 —— 和用其他 provider 没有区别。

> **npm 包名是 `dsh-plugin-lingxi`，GitHub 仓库是 `dsh-connect-lingxi`。**
> 两者不同是因为 `dsh-connect-lingxi` 这个名字在 npm 上已被另一个同类项目占用。

---

## 它提供什么

| provider | 模型 | 工具调用 | 需要客户端 | 定位 |
| --- | --- | --- | --- | --- |
| **`lingxi-http`** | **14 个真实模型** | ✅ **原生 `tool_calls`** | ❌ 不需要 | **默认，推荐** |
| `lingxi-rpc` | 同一批 14 个 | ⚠️ 提示词模拟 | ✅ 需要 | 备用通道 |
| `lingxi` | 1 个（`model-s`） | ❌ 上游已砍 | ❌ 不需要 | 免费兜底，仅对话 |

三条通道的开关都在**插件设置卡片顶部**，带实时状态（运行中 / 未就绪 / 已关闭）。

**默认只开 `lingxi-http`。** 你只需要登录，不需要装任何客户端。

---

## 安装

### 1. 安装

**方式 A：用 dsh 的插件命令（推荐）**

```powershell
# 从 npm 装
dsh plugin --profile desktop add dsh-plugin-lingxi

# 或者直接从 GitHub 装（不需要 npm 上有包）
dsh plugin --profile desktop add github:mzhz666/dsh-connect-lingxi
```

两条命令装出来的东西**完全一样** —— `package.json` 的 `name` 都是 `dsh-plugin-lingxi`，
所以落在 `node_modules/dsh-plugin-lingxi/`，行为没有区别。

**方式 B：手动放进 profile**

```powershell
# 从 npm 装到 profile
cd "$env:USERPROFILE\.dsh\profiles\desktop"
pnpm add dsh-plugin-lingxi
```

或者从源码拷（改代码调试时用）：

```powershell
git clone https://github.com/mzhz666/dsh-connect-lingxi.git `
  "$env:USERPROFILE\.dsh\plugins\dsh-plugin-lingxi"

$src = "$env:USERPROFILE\.dsh\plugins\dsh-plugin-lingxi"
$dst = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-plugin-lingxi"
Copy-Item $src $dst -Recurse -Force
```

### 2. 登录

在 DSH 的「设置 → 插件 → DSH Connect 灵犀」里点**扫码登录**。

如果本机已登录过灵犀客户端，可以省掉扫码 —— **完全退出灵犀**（托盘也要退），然后：

```powershell
cd "$env:USERPROFILE\.dsh\plugins\dsh-plugin-lingxi"
powershell -ExecutionPolicy Bypass -File .\refresh-lingxi-cred.ps1
```

这会从客户端的 Chromium Cookie 库里解出 `kso_sid` / `wps_sid` 写到 `~/.dsh/lingxi-cred.json`。
脚本做的是本地离线解密，不联网、不上传任何东西。

### 3. 重启 DSH

模型选择器里会出现 14 个模型。

### 4. 挑模型（可选）

设置卡片里的「模型启用」可以逐项勾选，列表带**智点倍率**（`hy4-flash` 是 0.04x，
`kimi-k3` 是 1.60x），勾之前就知道哪个费智点。

---

## 每日自动签到

默认开启，每天 `00:05` 自动领智点（**不消耗任何模型 token**）。

设置卡片里可以：

- **开关**：点复选框直接开/关，不用重启
- **改时间**：选小时与分钟，立即生效
- **立即手动签到**：错过定时、或想确认今天签没签时用

自动签到和手动签到**不是重复功能** —— 前者到点自动领，后者是现在领一次。
两者调同一个上游接口，重复领会被上游拒绝（回 `skipped`），不会多领也不会白扣。

卡片上还有近 7 天网格，能一眼看出连续签到情况。

---

## 已知限制

| 限制 | 原因 |
| --- | --- |
| **不能插话** | 灵犀单次输出是一个连续 step，DSH 的插话要等 step 边界 |
| **不支持图片输入** | 上游没有稳定的图片通道；声明了只会让每个请求都失败 |
| **缓存 token 常为 0** | 上游确实会返回 `cached_tokens`，但多数请求是 0 |
| **`lingxi-rpc` 的工具调用不如 HTTP 稳** | 它是提示词模拟，`deepseek-v4.1-flash` / `GLM-5.4` 比较稳，`kimi-k3` 偶尔会绕过去 |
| **协议可能随灵犀升级漂移** | 走的是未公开的内部接口，灵犀改一次就可能失效 |

---

## 常见问题

**Q：模型选择器里只有一个模型？**

检查设置卡片顶部的通道状态。可能原因：

1. 模型启用里只勾了 1 个 → 点「全部启用」
2. HTTP 通道显示「未就绪」→ 登录态过期，重新扫码
3. 本地有残留设置 → 删掉 `~/.dsh/dsh-connect-lingxi.settings.json` 重启

**Q：报 `InvalidArgument | 参数错误`？**

这是上游对请求形状的拒绝。日志里会打出「请求形状」，带 `roles=` / `content=` / `tools=`
等信息。把那一行贴到 issue 里即可定位。

**Q：报 `Unknown provider: lingxi-rpc`？**

已在 3.1.2 修复：`lingxi-rpc` 现在始终注册，关着时会自动转发到 HTTP 通道。
升级到最新版即可。

**Q：报 `Stream ended without finish_reason`？**

已在 3.2.0 修复。升级即可。

**Q：需要装灵犀客户端吗？**

**不需要。** 默认的 `lingxi-http` 通道只要登录态。只有你主动打开备用通道
`lingxi-rpc`（为了看单次智点消耗）时才需要客户端。

---

## 技术细节

实现原理、协议坑、实测数据都在单独文档里：

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) —— 三条通道的架构、协议细节、模型清单
- [`docs/TOOL-CALLING.md`](docs/TOOL-CALLING.md) —— 工具调用：原生 vs 提示词模拟
- [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) —— 踩过的坑与修复记录

想贡献代码看 [`CONTRIBUTING.md`](CONTRIBUTING.md)。

---

## 卸载

1. 删掉插件目录（npm 装的在 `~/.dsh/profiles/desktop/node_modules/dsh-plugin-lingxi`，
   源码装的在 `~/.dsh/plugins/<你起的目录名>`）
2. 删掉 `~/.dsh/lingxi-cred.json` —— 这是你的凭据
3. 删掉本地状态（可选，删了就丢签到记录与勾选）：
   - `~/.dsh/dsh-connect-lingxi.settings.json`
   - `~/.dsh/dsh-connect-lingxi.autocheckin.json`

> 两个状态文件的文件名带 `dsh-connect-lingxi` 前缀，是插件早期版本留下的路径。
> 现在没改是因为改了会让老用户的配置失效。
4. 重启 DSH

---

## 免责与合规

- 这是**第三方工具**，与金山办公（WPS）无关，未获其授权或认可。
- 你需要**自己的 WPS 账号**。插件不提供、不共享任何账号。
- `refresh-lingxi-cred.ps1` 会**解密本机浏览器的 Cookie 库**来读取登录态。这是它工作的
  必要步骤，全程本地完成、不联网。你可以不用它，改走扫码登录。
- 插件走的是灵犀**未公开的内部接口**。使用它是否符合 WPS 的服务条款，由你自己判断和承担。
- 作者不对因使用本插件导致的账号异常、智点损失或服务中断负责。

## 许可

MIT
