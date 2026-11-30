# 工具调用

灵犀不支持原生 function calling，插件用「提示词约定 + 输出解析」模拟。

这份文档讲清**怎么做的**、**多可靠**、**踩过哪些坑**。

---

## 为什么必须模拟

对比其他 DSH provider 插件：

| 插件 | 底层 | 工具调用来源 |
|---|---|---|
| `dsh-connect-workbuddy` | Claude Code Agent SDK | 上游原生 function calling |
| `dsh-connect-qoder` | Qoder 私有 API | 上游支持 OpenAI `tool_calls` |
| `dsh-connect-doubao` | 豆包 Web API | **不支持** → 提示词模拟 |
| **本插件** | 灵犀 app-server | **不支持** → 提示词模拟 |

workbuddy / qoder 能直接用原生调用，是因为**它们上游支持**。

灵犀的 `run/start` **不接受自定义工具定义**。实测 6 个位置全被静默忽略：

```js
tools: [...]              // 被忽略
agent_input.tools: [...]  // 被忽略
agent_input.custom_tools  // 被忽略
agent_input.mcp_tools     // 被忽略
config.tools              // 被忽略
tool_defs                 // 被忽略
```

`tools/list` 返回 `NoImpl（40303）`：方法存在，但这个构建没实现。

---

## 格式：用 `lingxi-tool` 围栏

提示词约定模型这样输出：

````
我先看一下目录。

```lingxi-tool
{"tool":"pwsh","arguments":{"command":"ls"}}
```
````

解析器逐增量喂入，闭合瞬间拿到调用。

**为什么用独立语言标记而不是 `json`**：模型经常先贴一段正常代码块再贴工具调用，
用 `json` 会和普通代码块混淆。独立标记让解析器一眼能分辨。

解析器兼容 5 种写法（实测）：

| 写法 | 能解析 |
|---|---|
| ` ```lingxi-tool ` | ✅ |
| ` ```json `（兼容旧版） | ✅ |
| ` ``` `（无标记） | ✅ |
| ` ``` lingxi-tool `（前有空格） | ✅ |
| JSON 数组（多调用） | ✅ |

---

## 最大的敌人：灵犀自己的内置工具

app-server 在系统层注入了 `bash` / `file` / `python_cell_exec` 等原生工具。
模型会优先用它们，无视提示词里列的工具。

模型的思考原文（实测抓到的）：

> `"the tools listed in the user prompt are different from the system tools.`
> `The user prompt says available tools include pwsh, read, write, edit, grep, glob.`
> `But the function schema only has bash, python_cell_exec, file, etc."`
>
> `"I should use bash tool with command."`

后果：命令在**灵犀自己的沙箱**（`E:\lingxi`，不是用户的项目目录）里跑，
DSH 完全不知道，用户会觉得「模型没执行任何步骤」。

### 修法

1. **`agent_input.skills = []`** —— 这一条最有效。不传时实测会走原生工具；
   传空数组后小样本 3/3 全部走围栏
2. **提示词用「划范围」而不是「否认存在」**

```
你是执行型助手，只能通过本次 DSH 请求明确列出的工具操作当前工作区。
```

对比我第一版写的「你没有直接执行能力」—— 那句话会被模型用自己的函数列表反驳。
doubao 那句是**划范围**，不是**否认存在**，实测更有效。

### 实测残留

即使加了 `skills: []`，`kimi-k3` / `qwen4_max` 偶尔仍会绕过。
`deepseek-v4.1-flash` / `GLM-5.4` 比较稳。

---

## 铺垫文字被切断（v2.6.0 修）

### 症状

用户只看到半句：

```
我先
我来
```

### 原因

模型实际输出是完整一句 + json 块：

```
我来读取这个文件。

```json
{"tool":"read_file",…}
```
```

但它**分两批到达**：先 `"我来"`，再 `"读取这个文件。\n\n```json…"`。
第一批已经 emit 给用户了，第二批被识别为工具调用后整批丢弃。

workbuddy / qoder 不会这样，因为它们用原生 function calling：
正文走 `delta.content`，工具调用走 `delta.tool_calls`，两者天然分离。

### 修法

解析器保留 `preambleText`（代码块之前的全部正文）。判定为工具调用后，
把「已发出的」和「完整的」做差，补发缺的尾巴。

修复前后：

| 场景 | 修复前 | 修复后 |
|---|---|---|
| 读文件 | `"我来"` | `"我先读取 C:\path\to\file.txt。"` |
| 搜索 | `"我来"` | `"我先搜索天津今天的天气情况。"` |
| 看屏幕 | `"我先"` | `"我来捕获浏览器窗口的画面。"` |

---

## 并发串台（v2.5.0 修）

DSH 会在同一个 step 里并发发两个请求：主对话 + 会话标题生成。

事件派发原来是裸广播，导致两个 `run()` 互相收到对方的事件。

实测症状（3/3 复现）：标题请求的正文变成

```
"Greeting我先搜索一下天津今天的天气情况。```json{"tool":"web_search",…}"
```

修法：通知带 `session_id` 一起派发，监听器按自己的 sid 过滤。

修复后 15 次并发，0 次串台。

---

## 工具过滤：默认放行 + 黑名单

```js
function isReadonlyTool(name) {
  if (DESTRUCTIVE_TOOL_RE.test(name)) return false   // 命中黑名单 → 拦截
  return true                                        // 其余默认放行
}
```

**为什么不用白名单**：早期用白名单，结果「宁可让用户用上浏览器/抓网页，
也不要因为名字没猜中而拦掉」—— 实测漏了一批本来能用的工具。

---

## 工具预算

| 常量 | 值 | 作用 |
|---|---|---|
| `MAX_TOOLS_IN_PROMPT` | 120 | 超出按优先级丢弃 |
| `MAX_TOOL_PROMPT_CHARS` | 60000 | 字符预算 |
| `MAX_TOOL_DESC_CHARS` | — | 单个工具描述上限 |

三级降级：完整 schema → 紧凑 schema（省 47%）→ 截断。

实测 85 个工具全部保留，不需要降级。

---

## 实测可靠性

| 模型 | 执行命令 | 读文件 | 改文件 |
|---|---|---|---|
| `deepseek-v4.1-flash` | ✅ | ✅ | ✅ |
| `GLM-5.4` | ✅ | ✅ | ✅ |
| `kimi-k3` | ⚠️ 偶尔绕过 | ✅ | ⚠️ |
| `qwen4_max` | ⚠️ 偶尔绕过 | ⚠️ | ⚠️ |

---

## 提示词里有效的约束

这些是实测踩出来的，比格式规则更影响成败：

1. **严禁声称「已完成」除非真收到工具结果** —— 没收到就是没做，编造比承认做不了糟
2. **不要猜参数值** —— 不知道坐标时模型会假设「大概是 x=1750」，然后反复推翻自己
   （实测「不对…」出现 89 次，思考膨胀到正文的 7 倍）
3. **结尾指令用判据式，不用强制终止** —— 写「不要再调用任何工具」会导致多步任务
   截断 7/12；改成「先判断完成了吗」是 12/12
4. **不要要求模型复述工具结果** —— 它会照抄 JSON 当正文（不要求时 0/10 糊 JSON）
5. **已执行标注写「已用过的参数（别重复这一组）」而不是「本轮已执行」** ——
   后者读起来像「这个工具已经完成使命了」，会压掉同一工具的后续调用
