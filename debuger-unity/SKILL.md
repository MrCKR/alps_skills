---
name: debuger-unity
description: Unity AI 调试与测试编排 Skill。将 Unity 侧运行时事件推送给 AI agent，支持 agent 向 Unity 下发命令并接收结构化测试报告。用户提到 Unity 调试埋点、AI 测试编排、双向通信、测试报告、文件总线，或需要配置接入、扩展新 agent 适配时使用本 Skill。
compatibility: Node.js 22+；Unity 2019.4+；当前 transport：file-queue；当前已适配 agent：pi。
scope: 项目级 Skill。应安装到 Unity 项目目录下，agent 从项目目录启动时自动发现项目路径，所有命令无需指定路径。
---

# Unity AI Debug

> **本 Skill 只能作为项目级 Skill 使用**
>
> 必须安装到 Unity 项目目录下，**不支持全局安装**。
> 从其他目录启动时，本 Skill 可能不会生效。

> **通用 Skill 边界约束（任何人修改本 Skill 都必须遵守）**
>
> - `SKILL.md` 和 `prompts/` 目录下的内容必须**与具体 agent 无关**。
> - 任何涉及特定 agent 的命令、工具、API、行为描述，一律放入 `sdk/agents/<agent-name>/` 下。
> - 如果流程中需要 agent 操作，只写"读取对应接入包目录下的指引"，不写具体命令。

本 Skill 目前支持四类任务。根据用户意图选择对应章节。

---

## 一、安装与配置

**适用场景：** 用户需要初次接入 Unity AI Debug，或在新项目/新 agent 上完成配置。

> 详细流程见 [prompts/install-guidelines.md](prompts/install-guidelines.md)

**做什么：** 引导用户完成 Unity SDK 安装 + agent 接入包安装 + 首次连接验证。
安装完成的标志是连接成功并输出 sessionId，`status` 显示两侧队列正常。

---

## 二、使用双端通信

**适用场景：** 用户用自然语言描述测试需求，AI 全程自动执行，无需用户手动操作。

> 完整编排流程见 [prompts/test-orchestration-guidelines.md](prompts/test-orchestration-guidelines.md)
> 脚本工具规范见 [prompts/tool-usage-guidelines.md](prompts/tool-usage-guidelines.md)
> agent 专属连接指引见 `sdk/agents/<agent-name>/prompts/connection-guidelines.md`

**标准流程：**

```
前置检查 → 建立连接
  → 读取项目状态-命令映射表
  → 下发消息转发策略（控制哪些消息进总线）
  → 编译测试计划（存入 .ai-debug/plans/）
  → 发送 enter_play_mode
  → 编排循环（信号批量到达 → AI 分析 → 发命令 → 循环）
  → exit_play_mode
  → 重置转发策略 → 断开连接
```



---

## 三、AI 辅助开发（实现功能 + 埋点 + 命令注册）

**适用场景：** AI 为项目编写功能代码，或在现有代码中添加调试能力。

> 完整开发工作流见 [prompts/codegen-guidelines.md](prompts/codegen-guidelines.md)
> 埋点命名规范见 [prompts/instrumentation-guidelines.md](prompts/instrumentation-guidelines.md)

**做什么：** 实现功能代码 → 按规范插入 AIDebug 埋点 → 补充 `state-commands.md` → 注册新命令（如需） → 通过测试编排自测验证。

功能实现和可测性是同一个任务，不是两个步骤。代码写完时，埋点和 state-commands.md 也应同步完成。

---

## 四、扩展 Agent 接入包

**适用场景：** 用户需要为新的 agent 适配接入包，或扩展现有接入包的功能。

> 开发规范见 [sdk/agents/README.md](sdk/agents/README.md)
> 接口类型定义见 [src/agents/types.ts](src/agents/types.ts)
> 批量消息处理见 [src/agents/batch-handler.ts](src/agents/batch-handler.ts)

**做什么：** 按规范在 `sdk/agents/<agent-name>/` 下创建接入包，实现 `AgentAdapter` 接口。

**必须实现：** `inject` / `persistToken` / `retrieveToken` / `isIdle`
**可选实现：** `onBeforeSwitch` / `onResume`（多对话 agent）、`promptUserChoice`（展示冲突选项）

核心要求：使用 `FileQueueTransport.startBatch` + `createBatchHandler` 复用批量处理逻辑，
遵守消息转发策略（过滤已在 Unity 侧完成，agent 侧无需重复判断），实现会话令牌存取。
agent 专属内容（命令、工具、使用指引）全部放入 `sdk/agents/<agent-name>/`，不进入 Skill 通用层。

当前已实现的接入包：

| Agent | 路径 | 可作为参考实现 |
|-------|------|--------------|
| pi | `sdk/agents/pi/` | ✅ |

---

## 五、关键文件索引（所有模块）

| 路径 | 职责 |
|------|------|
| `src/protocol/types.ts` | Envelope / TestPlan / Report 类型 |
| `src/transport/file-queue.ts` | 文件队列 transport（含 startBatch 批量模式） |
| `src/agents/batch-handler.ts` | 通用批量消息处理器工厂 |
| `src/agents/types.ts` | AgentAdapter 接口契约 |
| `src/project/connection.ts` | 会话声明、挂起、释放、存活检查 |
| `sdk/unity/Runtime/AIDebug.cs` | Unity 用户调用入口 |
| `sdk/unity/Runtime/AIEventWriter.cs` | 事件序列化，含转发策略检查点 |
| `sdk/unity/Runtime/AIForwardPolicy.cs` | Unity 侧消息转发策略评估器 |
| `sdk/unity/Editor/AICommandConsumer.cs` | 两阶段批量命令消费（按 sentAt 排序） |
| `sdk/unity/Editor/AICommandRegistry.cs` | 命令注册表 |
| `sdk/unity/Editor/Commands/BuiltinCommands.cs` | 内置命令集 |
| `sdk/unity/Editor/AICompilationWatcher.cs` | 编译事件监听，结果推送总线 |
| `scripts/enqueue-command.ts` | 向 Unity 下发命令 |
| `scripts/read-forward-policy.ts` | 读取当前生效策略 |
| `scripts/write-forward-policy.ts` | 写入 session 级策略 |
| `scripts/reset-forward-policy.ts` | 清除 session 级策略 |
| `references/forward-policy-template.json` | 转发策略格式模板 |
| `prompts/codegen-guidelines.md` | AI 辅助开发工作流（实现 + 埋点 + 注册 + 自测） |
| `prompts/instrumentation-guidelines.md` | 埋点规范（命名、频率控制、correlationId 用法） |
