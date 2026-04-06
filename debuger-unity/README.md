# Unity AI Debug

> **本 Skill 只能作为项目级 Skill 使用**
>
> 必须安装到 Unity 项目目录下，**不支持全局安装**。
> agent 从 Unity 项目目录启动时自动发现项目路径，所有脚本命令无需额外指定 `--project`。
> 从其他目录启动时，本 Skill 不会生效。

Unity AI 调试与测试编排工具包，通过文件总线将 Unity 侧运行时事件推送给 AI agent，并支持 agent 向 Unity 下发命令。

> **通用 Skill 边界**
>
> 本 Skill 不绑定任何 agent。所有与具体 agent 相关的命令、工具、行为描述、安装步骤、使用指引，
> **一律放入 `sdk/agents/<agent-name>/` 目录下**，不得写入本文件、`SKILL.md` 或 `prompts/` 目录。

---

## 架构概览

```
Unity 项目
  └─ Packages/com.debuger-unity/
       ├─ Runtime/AIDebug.cs            用户调用入口（[Conditional] 保护，零 Release 开销）
       ├─ Runtime/AIEventWriter.cs      事件序列化 + session 状态检查 + sessionId 写入 + 转发策略 + 写总线
       ├─ Runtime/AIForwardPolicy.cs    消息转发策略评估器（1s 缓存热更新）
       ├─ Runtime/JsonBuilder.cs        轻量 JSON 构建器
       ├─ Editor/AISession.cs           共享 session 读取工具（1s 缓存，Editor 专属）
       ├─ Editor/AICommandConsumer.cs   两阶段批量命令消费（按 sentAt 排序 + sessionId 校验）
       ├─ Editor/AICommandRegistry.cs   命令注册表（type → handler，支持项目侧扩展）
       ├─ Editor/Commands/
       │    └─ BuiltinCommands.cs       内置命令：ping / cancel / enter_play_mode /
       │                                exit_play_mode / pause_play_mode / resume_play_mode /
       │                                read_compile_status
       ├─ Editor/AIHeartbeat.cs         定时写心跳（editor-idle / play-mode 精确状态），感知连接
       └─ Editor/AICompilationWatcher.cs 监听编译事件，结果摘要推送总线

文件总线（本地目录队列）
  .ai-debug/
    bus/
      unity2skill/  inbox → processing → done/failed   Unity 写，agent 批量消费
      skill2unity/  inbox → processing → done/failed   agent 写，Unity 批量执行
    specs/
      state-commands.md        项目状态-命令映射（用户维护）
      forward-policy.json      项目默认消息转发策略（用户维护）
    runtime/
      forward-policy.json      session 级策略覆盖（AI 动态下发）
      active-session.json      当前连接会话信息（含 sessionId）
      unity-heartbeat.json     Unity 侧最新心跳
      agent-heartbeat.json     agent 侧最新心跳
    plans/                     编译好的测试计划 JSON
    artifacts/
      logs/timeline.jsonl      消息时间线记录（追加写，不被清理）

消息机制
  Unity 侧：AIForwardPolicy 在每条消息写入总线前检查策略，不符合策略的消息不写入
            AIEventWriter 写入 Envelope 时附加当前 sessionId，
            disconnected / 无 session 时静默丢弃（不写总线）
  agent 侧：FileQueueTransport.startBatch 一次性取出 inbox 所有消息，
            createBatchHandler 按 sessionId 过滤（heartbeat 豁免），
            过滤后按 sentAt 排序，整批传给 onInject

  sessionId 双向校验：
    skill→Unity：命令 Envelope 携带 sessionId，AICommandConsumer 校验一致性才执行
    Unity→skill：事件 Envelope 携带 sessionId，createBatchHandler 校验一致性才注入

会话清理（框架自动处理）
  claimSession()：connect 前自动清理双向队列 + runtime 动态文件
  releaseSession()：disconnect 后自动清理（同上）
  接入包无需手动调用 cleanupAiDebug()

agent 接入包
  sdk/agents/<agent-name>/
    <agent>-ai-debug.ts   使用 startBatch + createBatchHandler，传入 sessionId 过滤
    install.ts            写入 `.pi/extensions/pi-ai-debug.ts`，利用 pi 自动发现加载
    prompts/              agent 专属使用指引（connect/disconnect 流程）

CLI 脚本
  scripts/
    detect-unity.ts           检测 Unity 项目根目录
    detect-sdk.ts             检测 Unity SDK 安装状态
    install-sdk.ts            安装 Unity SDK 到 Packages/
    status.ts                 查看连接状态与队列统计
    cleanup.ts                清理运行时状态（双向队列 + runtime 动态文件）
    enqueue-command.ts        向 Unity 下发命令（含 sessionId 注入，无活跃连接则报错）
    compile-test-plan.ts      将需求编译为 UnityTestPlan JSON，存入 plans/<标题>/plan.json
    read-forward-policy.ts    读取当前生效的消息转发策略
    write-forward-policy.ts   写入 session 级转发策略覆盖
    reset-forward-policy.ts   清除 session 级策略，回退到项目默认
```

---

## 安装

### 1. 安装 Unity SDK

```bash
node --experimental-strip-types scripts/install-sdk.ts --project /path/to/unity-project
```

安装后 `Packages/com.debuger-unity/` 出现 C# SDK 文件，在 Unity Editor 等待编译完成（Console 无报错）。

安装时会同步初始化 `.ai-debug/specs/state-commands.md` 和 `.ai-debug/specs/forward-policy.json`（已存在则跳过）。

### 2. 安装 agent 接入包

读取对应 agent 接入包的安装指引：

```
sdk/agents/<agent-name>/prompts/install-guidelines.md
```

安装脚本会将接入包路径注册到 agent 的配置文件，重新启动或重载 agent 后生效。

---

## 使用

### 建立连接

连接必须显式发起，读取 agent 专属连接指引：

```
sdk/agents/<agent-name>/prompts/connection-guidelines.md
```

连接成功后输出 sessionId。同一时刻只允许一个活跃连接，切换对话后可通过令牌机制恢复。

**连接建立后需检查 Unity 是否处于 PlayMode**，若是则询问用户是否重启（exit → enter），详见连接指引。

### 在 Unity 代码中埋点

```csharp
using UnityAIDebug;

// 触发调试事件（关键状态变化时调用）
AIDebug.Trigger("player.battle_started", correlationId: "plan-001", context: "BattleSystem");

// 断言（失败时自动提升优先级）
AIDebug.Assert(health > 0, $"血量异常：{health}", correlationId: "plan-001");

// 结构化日志（error/exception 级别会进总线，其余默认过滤）
AIDebug.Log("场景加载完成", level: "info", context: "SceneLoader");
```

`AIDebug` 所有方法用 `[Conditional]` 修饰，Release 构建下调用点被编译器自动移除，零运行时开销。
埋点命名规范和 correlationId 使用方式见 `prompts/instrumentation-guidelines.md`。

### 自定义项目级命令

在项目 `Assets/` 下创建 Editor 脚本，注册自定义命令：

```csharp
#if UNITY_EDITOR
[InitializeOnLoad]
public static class MyProjectCommands
{
    static MyProjectCommands()
    {
        AICommandRegistry.Register("open_ui", ctx =>
        {
            var name = ctx.GetPayloadString("name");
            // 执行项目逻辑...
            ctx.WriteAck("completed", $"Opened {name}");
        });
    }
}
#endif
```

命令处理器在域重载后自动重新注册（`[InitializeOnLoad]` 保证）。注册后在 `state-commands.md` 中补充对应说明。

### 消息转发策略

策略控制哪些消息写入总线（在 Unity 侧源头过滤）：

```bash
# 查看当前生效策略
node --experimental-strip-types scripts/read-forward-policy.ts --project /path/to/project

# 下发 session 级策略（测试期间有效，1 秒内生效）
node --experimental-strip-types scripts/write-forward-policy.ts \
  --project /path/to/project \
  --policy '{"version":"1","defaultAction":"deny","rules":[...]}'

# 测试结束后清除
node --experimental-strip-types scripts/reset-forward-policy.ts --project /path/to/project
```

策略格式见 `references/forward-policy-template.json`。编排循环中可动态调整，详见 `prompts/test-orchestration-guidelines.md`。

### 向 Unity 下发命令

**前提：必须有活跃连接（status=connected），否则 `enqueue-command.ts` 报错退出。**

**内置命令（SDK 自带，无需注册）：**

| 命令 | 说明 |
|------|------|
| `ping` | 测试双向链路 |
| `enter_play_mode` | 进入 PlayMode，完成后写 trigger(playmode_started) |
| `exit_play_mode` | 退出 PlayMode，完成后写 trigger(playmode_stopped) |
| `pause_play_mode` | 暂停 PlayMode |
| `resume_play_mode` | 恢复 PlayMode |
| `cancel` | 标记当前任务取消 |
| `read_compile_status` | 读取最近一次编译状态摘要 |

```bash
node --experimental-strip-types scripts/enqueue-command.ts \
  --project /path/to/unity-project \
  --type enter_play_mode \
  --correlation-id plan-001
```

---

## 适配新 agent

参见 [sdk/agents/README.md](sdk/agents/README.md)。

新接入包的核心步骤：
1. 调用 `claimSession()` 建立连接（内置 connect 前清理）
2. 使用 `FileQueueTransport.startBatch()` 启动监听
3. 使用 `createBatchHandler({ sessionId, ... })` 处理批量消息（**必须传入 sessionId**）
4. 在 `options.onInject` 中实现 agent 专属注入逻辑
5. 实现会话令牌存取（`persistToken` / `retrieveToken`）
6. 恢复连接时询问用户是否丢弃暂停期间积累的消息
7. 调用 `releaseSession()` 断开（内置 disconnect 后清理）

---

## 目录说明

| 路径 | 说明 |
|------|------|
| `sdk/unity/` | Unity C# SDK 源码（embedded package） |
| `sdk/agents/` | 各 agent 的接入包 |
| `src/protocol/` | Envelope / TestPlan / Report 类型与协议工具 |
| `src/transport/` | FileQueueTransport（含 startBatch 批量模式） |
| `src/agents/` | AgentAdapter 接口 + createBatchHandler 通用处理器 |
| `src/project/` | Unity 项目检测、目录结构、会话管理、清理工具 |
| `scripts/` | CLI 入口脚本 |
| `references/` | 协议文档、策略模板、状态-命令规范模板 |
| `prompts/` | AI 编排流程指引、开发规范、埋点规范（agent 无关） |
