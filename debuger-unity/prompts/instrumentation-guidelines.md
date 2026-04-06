# 埋点规范

Unity 侧埋点统一通过 `AIDebug` 类实现。所有调用由 `[Conditional]` 特性保护，在非 `UNITY_EDITOR` / `DEVELOPMENT_BUILD` 构建下编译器自动删除调用点，无运行时开销，无需手动加 `#if`。

---

## 三种埋点的语义与选择

### AIDebug.Trigger — 状态到达通知

通知 AI"一个值得关注的状态已到达"，是 AI 决策和测试断言的主要依据。

**适合：**
- 一个关键流程节点已完成（登录成功、关卡加载完毕）
- 功能进入某个可测量的状态（进入战斗状态、UI 面板已打开）
- 有意义的操作完成（UI 按钮响应完毕、保存操作结束）

**不适合：**
- 每帧执行的逻辑（高频噪音，会淹没真实信号）
- 纯粹用于人类阅读的调试信息（用 Log）
- 可以用布尔表达式量化的条件（用 Assert 更精准）

---

### AIDebug.Log — 结构化日志

补充上下文信息，或记录错误。

| 级别 | 使用场景 |
|------|---------|
| `"info"` | 正常流程中值得记录的信息 |
| `"warning"` | 降级处理、非预期但可继续的情况 |
| `"error"` | 操作失败、异常被捕获等 |
| `"exception"` | catch 到 Exception 时 |

`error` / `exception` 级别会自动提升优先级，agent 立即转发，不受转发策略过滤。

---

### AIDebug.Assert — 不变量验证

验证"某个条件在此时应当成立"，是最精准的可测性工具。

**适合：**
- 功能完成后验证结果（保存后文件应存在）
- 状态机不变量（战斗结束时血量不应为负）
- 操作后的后置条件（登录后用户对象不为 null）

断言失败（`passed=false`）自动提升优先级，agent 立即处理。

---

## 命名规范

### Trigger 事件名

格式：`<功能域>.<事件>`，全小写，点分隔域和事件，下划线分隔单词。

```
login.completed          // 登录完成
level.loaded             // 关卡加载完毕
ui.panel_opened          // UI 面板打开
combat.enemy_spawned     // 敌人生成
inventory.item_added     // 物品添加到背包
player.state_changed     // 玩家状态切换
```

**不要用：**
```
LoginCompleted           // 大驼峰（风格不统一）
login_completed          // 下划线分割域（域和事件分不清）
done                     // 无域前缀（歧义，无法溯源）
loginOK                  // 混合大小写缩写
```

---

### 自定义命令名

格式：`<功能域>_<动作>`，全小写，下划线分隔。

```
ui_click_button
ui_input_text
combat_spawn_enemy
inventory_add_item
player_set_position
scene_load
```

---

### context 参数

填写调用所在的类名或系统名，方便 AI 在报告中定位代码位置。

```csharp
AIDebug.Trigger("login.completed", correlId, "LoginController");
AIDebug.Log("用户输入为空", "warning", correlId, "LoginController");
AIDebug.Assert(user != null, "登录后 user 不为空", correlId, "LoginController");
```

---

## correlationId 使用规则

- AI 发起测试时生成 `planId`，通过命令的 `correlationId` 字段传下来
- `CommandContext.CorrelationId` 可取到当前命令的 correlationId
- **埋点时尽量传入 correlationId**，报告聚合依赖此字段
- 自发触发的埋点（无关联命令）传 `null` 也可以，但报告不会聚合该条

```csharp
// 从命令触发 —— 把 correlationId 传进去
AICommandRegistry.Register("do_something", ctx =>
{
    DoWork(ctx.CorrelationId);
    ctx.WriteAck("completed", "完成");
});

private void DoWork(string correlId)
{
    // ...
    AIDebug.Trigger("feature.work_done", correlId, "MySystem");
}

// 自发触发 —— 传 null
private void OnPlayerDied()
{
    AIDebug.Trigger("player.died", null, "PlayerController");
}
```

---

## 频率控制

高频路径（每帧、每秒多次）不要埋 `Trigger` 或 `Log(info)`，会淹没信号，让 AI 无法判断真实状态。

```csharp
// ❌ 不要在 Update 内埋 Trigger
void Update()
{
    AIDebug.Trigger("player.position_updated", null, "Player");
}

// ✅ 改为在状态变化时埋
void OnStateChanged(PlayerState newState)
{
    AIDebug.Trigger($"player.state_changed.{newState.ToString().ToLower()}", null, "Player");
}
```

`Log(error)` 和 `Log(exception)` 不受此限制——异常路径通常不高频，且信息价值高。

---

## 条件编译说明

`AIDebug` 调用无需手动加 `#if`，`[Conditional]` 已处理。

**但自定义命令注册必须加 `#if UNITY_EDITOR`：**

```csharp
#if UNITY_EDITOR
[InitializeOnLoad]
public static class MyCommands
{
    static MyCommands()
    {
        AICommandRegistry.Register("my_cmd", ctx => { ... });
    }
}
#endif
```

命令注册依赖 Editor API，不加 `#if` 会导致 Runtime 构建报错。
