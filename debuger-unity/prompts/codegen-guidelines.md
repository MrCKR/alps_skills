# AI 辅助开发工作流

当 AI 为 Unity 项目**实现功能代码**时，遵循以下流程。目标是：功能实现、可观测、可测试三者同步完成，不留债。

**变量约定：**
- `SKILL_ROOT`：本 SKILL.md 所在目录的绝对路径
- `PROJECT`：Unity 项目根目录

---

## 第一步：分析需求，规划可观测点

写代码之前，先想清楚三件事：

1. **关键状态有哪些？** —— 功能执行过程中会经过哪些"里程碑"节点，这些节点是后续 AI 测试时判断"是否符合预期"的依据
2. **成功路径和失败路径分别是什么？** —— 成功路径埋 `Trigger`，失败路径埋 `Log(error)`
3. **有没有可以断言的不变量？** —— 有则埋 `Assert`（例如："操作完成后对象不应为 null"）

这一步不需要写代码，只需在实现前明确"我会在哪里埋点、埋什么"，避免事后补埋时找不到合适的位置。

---

## 第二步：实现功能代码

按常规方式实现，同时注意结构上为埋点留好位置：

- 关键状态变化集中在少数位置，不要分散在多个隐藏角落
- 重要入口和出口有明确的代码行（便于插入 Trigger）
- 断言条件能用布尔表达式清晰表达（便于插入 Assert）

---

## 第三步：插入 AIDebug 埋点

按命名规范（见 `prompts/instrumentation-guidelines.md`）在关键位置插入调用：

```csharp
// 关键状态到达 → Trigger
AIDebug.Trigger("feature_name.state_reached", correlationId, "ContextClass");

// 重要信息或错误 → Log
AIDebug.Log("正常流程说明", "info", correlationId, "ContextClass");
AIDebug.Log("出错原因", "error", correlationId, "ContextClass");

// 不变量验证 → Assert
AIDebug.Assert(condition, "断言描述", correlationId, "ContextClass");
```

`correlationId` 从命令上下文取；纯事件触发的埋点（无关联命令）传 `null`。
具体命名规范和频率控制见 `prompts/instrumentation-guidelines.md`。

---

## 第四步：完善 state-commands.md

如果这次实现引入了新的可观测状态或新命令，更新：

```
$PROJECT/.ai-debug/specs/state-commands.md
```

补充规则：
- 新增 `Trigger` 事件 → 在"信号说明"表格中补充对应行
- 新增业务状态 → 在"状态与可用命令"中补充对应块
- 新增自定义命令 → 在对应状态块的命令表格中补充

这份文件是 AI 测试时的"地图"——测试编排时 AI 读它来理解信号含义和可发命令。代码变了，地图就要跟着更新。

---

## 第五步：注册自定义命令（如需）

如果功能需要 AI 通过命令主动触发（而不只是被动观测信号），在项目侧注册：

```csharp
#if UNITY_EDITOR
using UnityEditor;
using UnityAIDebug;

[InitializeOnLoad]
public static class MyFeatureCommands
{
    static MyFeatureCommands()
    {
        AICommandRegistry.Register("feature_do_action", ctx =>
        {
            // 解析 payload（JSON 字符串）
            // var data = JsonUtility.FromJson<MyPayload>(ctx.Payload);

            // 执行操作
            // ...

            // 必须写 ack，AI 靠 ack 判断命令是否完成
            ctx.WriteAck("completed", "操作完成说明");
        });
    }
}
#endif
```

**命令必须写 ack**，否则 AI 会等待超时。
写完后，在 `state-commands.md` 对应状态块的命令表格中补充说明。

命令命名规范：`<功能域>_<动作>`，小写下划线，见 `prompts/instrumentation-guidelines.md`。

---

## 第六步：自测验证

实现完成后，用测试编排流程验证正确性：

1. 读取 `prompts/test-orchestration-guidelines.md` 并执行完整测试流程
2. 测试目标：验证新功能的 Trigger / Assert 信号在预期时机出现、顺序正确
3. 如果信号不符合预期，结合报告分析原因，修正代码后重测

**自测通过的标准：**
- 关键状态 `Trigger` 按预期顺序出现
- 所有 `Assert` 均为 `passed=true`
- 无意外的 `Log(error)` 或 `Assert(passed=false)`

自测通过才算本次开发完成。
