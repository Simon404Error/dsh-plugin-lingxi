# 排障与历史修复记录

用户遇到问题先看 [README 的常见问题](../README.md#常见问题)。这份文档更深一层：
**每个症状的根因是什么、当时怎么修的**。

---

## 模型列表为空 / 只有「直接 model-s」

### 根因

`model-s` 是灵犀免费通道的固定模型名。早期版本给它挂了 11 个假模型名
（`lingxi-expert` provider），实际全部跑 `model-s`。

`expect_model` 实测 **8 种写法全部无效**：传 `deepseek-v4.1-flash` / `kimi-k3` /
`zzz-fake-999` / 空字符串，响应里的 `model` 字段恒定是 `model-s`。

### 已修

2.0.0 删掉了 `lingxi-expert`。现在真模型只走 `lingxi-rpc`。

---

## 智点不降 / token 偏低

同上面：假模型通道走的是免费接口，不消耗智点。

`lingxi-rpc` 能拿到真实智点（`run.end` 的 `credit_consumed`）和真实 token
（`token_usage.updated`）。

---

## 缓存 token 永远是 0

**上游从不返回缓存命中数。** 五条路径都验证过：

1. 免费通道 SSE 全部叶子键——29 个键里没有 cache 相关
2. 响应头——没有
3. cowork 的 `c_token_usage`——没有 cache 字段
4. 13 个候选端点——全 404
5. 智点余额变化——请求前后不变

所以插件明确报 `prompt_tokens_details.cached_tokens: 0` 且
`cache_data_available: false`，**不假装有**。

---

## 上下文超限但没报错

早期版本把上游的超限错误吞掉了。修法：识别超限类错误后显式抛 `context_length_exceeded`。

`LINGXI_CONTEXT_WINDOW = 300000` 是实测出来的，不是看文档：

| 输入 | 结果 |
|---|---|
| 中文 390K 字符 | 通过 |
| 中文 420K 字符 | 失败 |
| 英文 1.2M 字符 | 通过 |
| 英文 1.5M 字符 | 失败 |

交汇点在 ≈30 万 token，与 `compaction_limit: 350000` 同量级。

---

## 思考过程很长且重复

### 现场

2678 字符的思考里「不对」出现 67 次，正文只有 300 字。

### 两个成因

**成因 1：结尾指令写成了强制终止**

原来的提示词结尾：「不要再调用任何工具」。模型理解成「必须立刻给出最终答案」，
于是在多步任务里反复自我否定。

改成**判据式**：「先判断完成了吗」——多步任务成功率从 7/12 提升到 12/12。

**成因 2：缺参数时反复猜**

模型不知道按钮坐标时，会假设「1920 宽的窗口，右下角大概 x=1750」，
然后反复推翻自己（「不对…」89 次），最后仍填了个猜的值。

加了硬规则「不要猜参数值」后，行为变成直接说「我不知道，需要先截图识别」。

---

## 一轮做不完一件事

### 根因

同上（强制终止指令）。实测 12 次/变体 × 2 场景对照：

| 结尾指令 | 多步任务完成率 |
|---|---|
| 「不要再调用任何工具」 | 7/12 |
| 「先判断完成了吗」 | **12/12** |

---

## 图片输入崩溃

### 症状

```
pi-ai image input requires the durable attachment service
```

### 原因

在模型描述符里声明 `input: ['text', 'image']` 但没接 pi-ai 的附件服务。

### 已修

`input: ['text']` 恒不声明 image。上游协议也没给稳定的图片通道，
声明了只会让每个请求都失败。

---

## 模型描述符导致整轮失败

### 症状

```
TypeError: Cannot read properties of undefined (reading 'tiers')
```

### 原因

pi-ai 的 `calculateCost()` 会读 `model.cost.tiers`，模型对象缺 `cost` 时直接抛。

### 已修

```js
cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tiers: [] }
```

零价占位，不是真实计费。

---

## 设置保存失败 / 静默回滚

### 症状

设置卡片显示「保存失败」，或显示成功但重启后回滚。

### 根因

宿主 `settings.mutate` 对这个插件不可靠：插件 fiber 永远到不了 ACTIVE
（停在 LOADING），`entry.fiber.runtime.Config` 从未被填充。
`mutate()` 报 `No configurable plugin entry`，**每次写入都被静默丢弃**。

这是从 `dsh-connect-doubao` 的注释里学到的（它踩过同样的坑）。

### 已修

改用自己的设置文件 `~/.dsh/dsh-connect-lingxi.settings.json`，原子写
（临时文件 + rename）。

`Config` 里的字段必须用 `asVolatile()` 包，否则 `settings.describe()` 里
根本不出现这个插件。

---

## 保存后必须重启 DSH 才生效

### 根因

DSH 客户端的 `ModelCatalogDirectory` 把模型目录缓存进一个 `status === 'ready'`
就短路返回的 store，只在四个宿主事件上重读：

- `llm/adapters-updated` ← 关键
- `settings/document-updated`
- `credentials/record-updated`
- `credentials/reference-updated`

不广播就没有任何东西通知客户端重读。

### 已修

保存后 `ctx.emit('llm/adapters-updated')`。照
`dsh-providers-hub/lib/catalog-broadcast.js` 的实现，带三条语义：

1. **同 tick 合并** —— 一次保存可能牵动多个调用点
2. **`queueMicrotask` 派发** —— 同步 emit 会让监听器重入
3. **`pending` 在 emit 之后才删** —— 否则 emit 期间的重入会形成广播风暴

---

## 会话同步到灵犀客户端

### 症状

在 DSH 里聊天，灵犀客户端的历史列表里也多出会话。

### 根因

早期用的 `cowork_client` session_type 是客户端可见的类型。

### 已修

改用 `cowork_timer_client`（不进客户端列表），并且每轮 `finally` 里
`session/delete` 清理。

---

## 打开客户端类应用闪退

### 症状

让插件打开哔哩哔哩 / aDrive / GameSir Connect 等 Electron 应用，
进程启动后立即静默退出（code=0，无报错）。

浏览器（Edge）却正常。

### 根因

`ELECTRON_RUN_AS_NODE=1` 被 DSH 主进程注入到子进程环境。

DSH 自己要用这个变量让同一个 Electron 二进制跑内部 Node 脚本
（`dsh-desktop-host`、`dsh-subprocess-local/runner.js`、
`computer-use-win/mcp/server.mjs`），但子进程默认继承环境，
于是漏到了 `desktop_launch` 启动的用户程序上。

任何 Electron 应用看到它就会把自己当成 Node 运行时，找不到入口脚本就退出。

实测对照（4 组，只改这一个变量）：

| 应用 | 有变量 | 剔掉后 |
|---|---|---|
| 哔哩哔哩 | 退出 | **存活** |
| aDrive | 退出 | **存活** |
| GameSir Connect | 退出 | **存活** |
| quark | 存活 | 存活（自带启动器） |

旁证：给应用传 `--enable-logging` 会回报 `bad option: --enable-logging` ——
只有以 Node 模式运行时才会这样拒绝 Electron 自己的开关。

### 这个不在本插件范围内

要先说明：这是 **DSH 的 `dsh-desktop-sidecar`** 的问题，不是本插件的。
修它是改 DSH 自带包，升级会被覆盖。

如果你遇到这个，两个选择：

1. 改 `dsh-desktop-sidecar/lib/index.js` 的 `spawnSafe`，启动时 `delete env.ELECTRON_RUN_AS_NODE`
2. 等 DSH 官方修

`ELECTRON_RUN_AS_NODE` **不能全局删** —— DSH 内部有 3 个进程靠它跑，
删了 DSH 自己会崩（实测清掉后 `DSH.exe script.js` 输出为空）。

---

## 灵犀客户端历史面板看不到内容

2.2.1 起这个面板从设置卡片移除了，代码保留。

原因：`rollout.jsonl` 里**也包含 RPC 通道自己的对话**（实测跑几十轮测试后多出
95 个会话），展示的是「RPC 已经实时给过你的东西」，但时机更晚、模型名全空、还会无限膨胀。

`/cowork` 路由仍然可用，想查客户端历史可以直接访问。
