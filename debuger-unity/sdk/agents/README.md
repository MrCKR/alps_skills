# Agent 接入包开发规范

本目录存放各 agent 的接入包。每个子目录对应一种 agent，包含：
- 接入包主体（监听文件总线 → 向 agent 注入消息）
- 安装脚本（注册到对应 agent 的配置）
- agent 专属提示词（安装指引,可用工具和工具使用指引）

> 如果你是 LLM 在实现接入包，遇到 agent 无法提供某个接口时，应将此情况告知用户。

---

## 目录结构约定

```
sdk/agents/
  <agent-name>/
    <agent-name>-ai-debug.ts   ← 接入包主体（必须）
    install.ts                  ← 安装脚本（必须）
    prompts/
      install-guidelines.md    ← agent 专属安装指引（必须）
      connection-guidelines.md ← agent 专属连接/断开指引（必须）
```

接入包主体的文件名必须以 `<agent-name>-ai-debug.ts` 命名，不可随意取名。
`prompts/` 目录的内容由 SKILL.md 路由引用，内容必须与具体 agent 强绑定，不得放入通用 Skill 层。

---

## 接口契约

接入包必须实现 `src/agents/types.ts` 中定义的 `AgentAdapter` 接口。
接口只规范「因 agent 不同而不同」的能力，通用框架层（connection.ts + FileQueueTransport + cleanup）由所有接入包直接复用。

| 方法 | 类型 | 说明 |
|------|------|------|
| `inject(text, mode)` | 必须 | 将消息注入 agent 当前对话 |
| `persistToken(data)` | 必须 | 将会话令牌写入当前对话的持久存储 |
| `retrieveToken()` | 必须 | 从对话持久存储中检索令牌 |
| `isIdle()` | 必须 | agent 是否空闲，不支持时始终返回 `true` |
| `onBeforeSwitch?()` | 可选 | 切走前挂起，多对话 agent 必须实现 |
| `onResume?()` | 可选 | 切回后恢复，多对话 agent 必须实现 |
| `promptUserChoice?(msg, opts)` | 可选 | 展示多选项，不支持时降级为 notify |

**注入模式选择规则（不可自行修改）：**

```
isIdle() = true             → inject(text, "direct")
isIdle() = false + high     → inject(text, "steer")
isIdle() = false + 其他     → inject(text, "followUp")
```

---

## 接入包必须实现的内容

### 1. 连接必须显式发起，禁止自动连接

连接只能由用户或 Skill 提示词引导 agent 显式触发，禁止在 session 启动时自动连接。

### 2. 单连接独占，基于会话令牌

调用 `claimSession()` 前先通过 `checkClaim()` 检查是否可以连接，或传 `force=true` 强制接管。

`claimSession()` 内部已自动执行连接前清理（清空双向队列 + runtime 动态文件），接入包无需手动调用 `cleanupAiDebug()`。

每次连接生成唯一 `sessionId`（格式：`sess-{16位字符}`），同时写入：
- `active-session.json`（通用框架管理）
- **当前对话的持久存储**（通过 `persistToken` 实现，不得用进程内存）

令牌必须绑定到当前对话，进程重启后可通过 `retrieveToken` 检索。

**pi 的实现方式（参考）：**
```typescript
// persistToken
pi.appendEntry("unity-debug:session-token", { sessionId, projectRoot, connectedAt });

// retrieveToken
const entries = ctx.sessionManager.getBranch();
const found = [...entries].reverse()
  .find(e => e.type === "custom" && e.customType === "unity-debug:session-token");
return found?.data as SessionTokenData | undefined;
```

其他 agent 使用对应的会话持久化 API，确保令牌与对话绑定。

### 3. 断开连接必须调用 releaseSession()

调用 `releaseSession(projectRoot, sessionId)` 后，框架自动执行断开后清理（清空双向队列 + runtime 动态文件）。接入包无需手动调用 `cleanupAiDebug()`。

### 4. 会话切换的完整处理

**切换离开（onBeforeSwitch）：**
- 停止 transport 轮询
- 更新 `active-session.json` 状态为 `suspended`

**切换回来（onResume）：**
从持久存储检索令牌，与 `active-session.json` 对比，执行三分支：

```
令牌 == file.sessionId + suspended  → 询问用户是否丢弃暂停期间积累的消息（见下方规范），然后恢复
令牌 != file.sessionId              → promptUserChoice：
                                        A. 重新开始测试（force connect）
                                        B. 继续测试（警告后 force 接管）
file 已失效 / disconnected          → 提示用户重新 connect
找不到令牌                           → 不处理
```

**恢复时必须询问用户是否丢弃积累消息：**

暂停期间 Unity 可能持续向总线写入消息。恢复连接时，接入包必须通过 agent 的 UI 询问用户：

```
"暂停期间 Unity 可能写入了新消息，如何处理？"
  A. 丢弃积累的消息（从当前时刻重新开始）
  B. 保留并处理积累的消息（继续上次状态）
```

根据用户选择，以 `clearOnStart: true`（丢弃）或 `clearOnStart: false`（保留）启动 transport。

对应 pi 的实现：`ctx.ui.select()`；其他 agent 使用各自的 UI API 实现同等交互。

**新对话 / fork：** 不搜令牌，不处理。

**进程退出：** 更新状态为 `suspended`（不释放），保留令牌供下次恢复。

**不支持会话切换事件时的回退：**
在轮询循环内每 10s 检查一次 `active-session.json`，sessionId 被替换时主动停止。

### 5. 监听 unity2skill 队列，传入 sessionId

**必须复用 `FileQueueTransport`**，不要自己实现文件读取逻辑。
调用 `createBatchHandler` 时**必须传入当前 session 的 `sessionId`**，框架据此过滤非当前 session 的消息：

```typescript
import { FileQueueTransport } from "../../src/transport/file-queue.ts";

const transport = new FileQueueTransport({
  rootDir: paths.unityToSkill,
  pollIntervalMs: 500,
  clearOnStart     // true = 全新连接；false = 恢复旧会话
});
await transport.startBatch(
  createBatchHandler({
    heartbeatPath: paths.unityHeartbeatPath,
    logsRoot:      paths.logsRoot,
    sessionId:     activeSession.sessionId,  // ← 必须传入，用于消息过滤
    isIdle:        () => adapter.isIdle(),
    onInject: async (messages, mode) => {
      const text = messages.map(formatMessage).join("\n\n---\n\n");
      await adapter.inject(text, mode);
    }
  })
);
```

`heartbeat` 类型消息豁免 sessionId 校验，其他所有类型的消息只有 sessionId 匹配才会被注入对话。

`createBatchHandler` 来自 `src/agents/batch-handler.ts`，封装了所有通用批处理逻辑：
- heartbeat 分离与心跳文件更新
- sessionId 过滤（非当前 session 的消息直接丢弃并打 warning）
- timeline 追加
- 注入模式判断（direct / steer / followUp）

### 6. 消息转发策略

**过滤在 Unity 层完成，agent 侧不再做类型级过滤。**

Unity 在每条消息写入文件总线前，读取当前生效的 `forward-policy.json` 决定是否写入。
agent 侧只需处理两种情况：

| 消息类型 | 处理方式 |
|---------|----------|
| `heartbeat` | 更新 `runtime/unity-heartbeat.json`，不注入对话 |
| 其他所有类型 | sessionId 校验通过后注入 agent 对话 |

**策略文件优先级（Unity 侧读取）：**
1. `.ai-debug/runtime/forward-policy.json` — AI 动态下发，1 秒内生效
2. `.ai-debug/specs/forward-policy.json` — 项目默认
3. 内置默认（deny log(info/warning) + deny ack(accepted)）

### 7. 向 agent 注入消息

过滤通过后，调用 `AgentAdapter.inject(text, mode)`，由接入包适配到具体 API。

### 8. 心跳文件

收到 `heartbeat` 写入 `runtime/unity-heartbeat.json`。
连接 `connected` 时每 5s 写入 `runtime/agent-heartbeat.json`：

```json
{
  "type": "<agent-name>-extension",
  "status": "running",
  "pid": 12345,
  "sessionId": "sess-xxxxxxxxxxxxxxxx",
  "projectRoot": "/path/to/project",
  "updatedAt": "2026-04-04T..."
}
```

`suspended` / `disconnected` 时写一次 `status: "stopped"`，停止续写。

---

## Unity 侧心跳联动

`AIHeartbeat.cs` 读取 `active-session.json`：
- `status=connected` + 心跳未过期 → 正常写 Unity 心跳
- `status=suspended` 或过期 → 停止写，打印一次 Warning，上线后自动恢复

`AIEventWriter.cs` 写事件时检查 session 状态：
- `status=connected` 或 `suspended` → 写入总线，附上 `sessionId`
- `status=disconnected` 或无文件 → 静默丢弃，不写入

`AICommandConsumer.cs` 消费命令时校验 `sessionId`：
- 命令的 `sessionId` 必须与当前 `active-session.json` 中的 `sessionId` 一致，否则拒绝执行并移入 `failed/`

接入包只需保持心跳续写，无需处理此联动。

---

## 安装脚本规范

`install.ts` 接受 `--project <path>`，默认用 cwd。
在 `$PROJECT/.pi/extensions/` 写入薄包装文件，利用 pi 自动发现机制加载，无需修改 `settings.json`。

包装文件使用静态相对路径引用实际实现，与项目绝对路径无关，换机器或移动目录后无需重新安装。

pi 示例：写入 `.pi/extensions/pi-ai-debug.ts`，内容为 `export { default } from "../skills/debuger-unity/sdk/agents/pi/pi-ai-debug.ts"`。

---

## 可选但推荐实现的内容

| 功能 | 说明 |
|------|------|
| `connect --force` | 强制接管存活的其他会话 |
| `status` 命令 | 显示会话 ID、项目路径、Unity 心跳、队列统计 |
| Timeline 写入 | 消息追加到 `.ai-debug/artifacts/logs/timeline.jsonl`（batch-handler 已自动处理） |

> 接入包必须提供**连接**和**断开**两个用户可触发的操作（命名可自定义）：
> - 连接：调用 `checkClaim` + `claimSession`，启动 transport
> - 断开：停止 transport，调用 `releaseSession`

---

## 当前已实现的接入包

| Agent | 目录 | 状态 |
|-------|------|------|
| pi | `sdk/agents/pi/` | ✅ |

---

## 参考

- 接口类型定义：`src/agents/types.ts`
- 文件总线协议：`references/protocol.md`
- Envelope 类型：`src/protocol/types.ts`
- 传输层：`src/transport/file-queue.ts`
- 会话管理：`src/project/connection.ts`
- 运行时清理：`src/project/cleanup.ts`
