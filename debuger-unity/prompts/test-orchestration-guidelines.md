# 测试编排流程指引

用户用自然语言描述测试需求时，**AI 全程自动执行以下所有步骤，无需用户手动操作**。

**变量约定：**
- `SKILL_ROOT`：本 SKILL.md 所在目录的绝对路径
- `PROJECT`：Unity 项目根目录（项目级 Skill 下通常为 cwd）

---

## 消息注入机制（必读，理解这个才能正确编排）

Unity 发出的所有消息（trigger / ack / assert / log）由 **extension 后台自动注入到当前对话**，不需要 AI 主动去读文件或轮询。

**正确的节奏是：**
```
AI 发送一条命令（bash 工具调用）
  → 结束本轮，不再继续执行任何工具
  → Unity 处理命令，写消息到总线
  → extension 轮询总线，自动将消息作为新的对话内容注入
  → AI 在下一轮收到 Unity 消息，分析后发下一条命令
```

**严禁以下操作，否则 extension 无法注入消息（AI 会在测试过程中看不到任何 Unity 信号）：**
- 发完命令后继续执行 bash 工具（sleep、轮询、读文件等）
- 用脚本批量发送多条命令然后等待结果
- 用 `sleep N` 等待 Unity 响应
- 读取 `.ai-debug/bus/` 下任何目录或文件来获取 Unity 消息（包括 `done/`、`inbox/`）
- 写任何轮询 Unity 消息的循环脚本

**一句话记住：发一条命令 → 停下来 → 等 Unity 消息以对话消息的形式到来 → 再发下一条命令。**

---

## 第一步：前置检查

```bash
node --experimental-strip-types $SKILL_ROOT/scripts/detect-unity.ts --project $PROJECT
node --experimental-strip-types $SKILL_ROOT/scripts/detect-sdk.ts --project $PROJECT
```

SDK 未安装 → 自动进入安装流程（见 prompts/install-guidelines.md），完成后继续。

---

## 第二步：检查并建立连接

```bash
node --experimental-strip-types $SKILL_ROOT/scripts/status.ts --project $PROJECT
```

然后读取当前 agent 的连接指引并按其执行：

```
$SKILL_ROOT/sdk/agents/<agent-name>/prompts/connection-guidelines.md
```

---

## 第三步：读取项目状态-命令映射表

读取并理解：
```
$PROJECT/.ai-debug/specs/state-commands.md
```

文件不存在 → 告知用户需要先创建，参考模板 `$SKILL_ROOT/references/state-command-spec-template.md`。
等用户创建完成后重新开始流程。

---

## 第四步：下发初始消息转发策略

根据本次测试目标，生成并下发转发策略，控制哪些 Unity 消息会进入文件总线。

**策略写入规则：**
- 只写 `$PROJECT/.ai-debug/runtime/forward-policy.json`（session 级覆盖）
- 不修改 `$PROJECT/.ai-debug/specs/forward-policy.json`（项目默认，属于用户配置）
- 本次测试不需要的消息一律 `deny`，减少总线噪音

```bash
# 查看当前生效策略（合并后）
node --experimental-strip-types $SKILL_ROOT/scripts/read-forward-policy.ts --project $PROJECT

# 下发本次测试的初始策略
node --experimental-strip-types $SKILL_ROOT/scripts/write-forward-policy.ts \
  --project $PROJECT \
  --policy '{"version":"1","defaultAction":"deny","rules":[...]}'
```

**策略设计原则：**
- `trigger`：只 allow 测试计划中明确关注的事件**类型**
- `log`：默认只 allow `error` / `exception`
- `assert`：根据测试阶段决定是否 allow
- `ack`：只 allow `completed` / `failed` / `cancelled`，deny `accepted`

**策略规则写法要点（防止硬编码）：**
- 用 `mode: "prefix"` 或 `mode: "contains"` 匹配一类事件，不要用 `mode: "exact"` 加具体业务值
- **错误示例**：`{"mode":"exact","pattern":"player_name_updated:TestPlayer"}` ← 把具体测试数据写进策略，换一次测试就失效
- **正确示例**：`{"mode":"prefix","pattern":"player_name_updated"}` ← 匹配所有改名事件
- **正确示例**：`{"mode":"regex","pattern":"^(playmode_started|playmode_stopped|mock_state_reset)$"}` ← 精确但不涉及业务数据的固定事件名

策略在 Unity 写消息前生效（1 秒内热更新），后续可在编排循环中随时调整。

---

## 第五步：编译测试计划

理解用户需求，自动生成计划：

```bash
node --experimental-strip-types $SKILL_ROOT/scripts/compile-test-plan.ts \
  --project $PROJECT \
  --title "<中文标题>" \
  --goal "<测试目标>" \
  --step "<步骤意图 1>" \
  --step "<步骤意图 2>"
```

计划存入 `$PROJECT/.ai-debug/plans/<标题>/plan.json`，记录本次测试的 `planId`。

**编写测试计划的原则：**
- 先抽取测试目标 `goal`，一句话说清楚验证什么
- 再拆出步骤意图 `steps`，每步是 AI 需要完成的一个操作意图
- 步骤意图面向 AI，不面向 Unity 执行端——AI 根据意图和 `state-commands.md` 动态决定发哪条命令
- 步骤描述要足够明确，让 AI 能判断"当前信号是否符合这步的预期结果"
- `planId` 全程作为 `correlationId` 使用，报告聚合依赖此字段

---

## 第六步：进入 PlayMode

```bash
node --experimental-strip-types $SKILL_ROOT/scripts/enqueue-command.ts \
  --project $PROJECT \
  --type enter_play_mode \
  --correlation-id <planId>
```

**发送后立即结束本轮，不再调用任何工具，等待 Unity 消息注入。**

Unity 进入 PlayMode 后会发回 `trigger(playmode_started)`，该消息将自动出现在对话中。
收到后继续第七步；超过 15 秒未收到消息，可调用 `status.ts` 检查心跳或发 `ping` 探测，仍无响应则告知用户检查 Unity Editor。

---

## 第七步：编排循环

**每轮只做两件事：分析已到达的 Unity 消息，然后发送下一条命令。**

### 分析阶段

收到的消息会作为对话内容自动出现。对照 `state-commands.md` 和测试计划判断：
- 信号是否符合本步骤的预期结果
- 当前状态对应哪个后续命令

### 发送阶段

分析完成后，发送下一条命令：

```bash
node --experimental-strip-types $SKILL_ROOT/scripts/enqueue-command.ts \
  --project $PROJECT \
  --type <命令类型> \
  --payload '{"key":"value"}' \
  --correlation-id <planId>
```

**发送后立即结束本轮，等待下一批 Unity 消息注入。不要在同一轮发多条命令。**

### 循环结束条件

- 收到 `ack(status=completed)` 且测试计划所有步骤均已确认 → 进入第八步
- 收到 `ack(status=failed)` 或 `assert(passed=false)` → 分析原因，自主决定继续、补救还是退出，不询问用户
- 超过 30 秒未收到任何消息 → 发 `ping`；仍无响应则标记超时退出

### 消息到达说明

- extension 每次将 inbox 中所有积压消息**整批**注入，按 `sentAt` 排序
- 一次可能同时收到多条 trigger + ack，统一分析后再决定下一步
- **心跳消息（heartbeat）不注入对话**，只更新 `unity-heartbeat.json`
- 编排循环中如需确认命令参数或信号含义，**优先查 `state-commands.md`**——该文件已包含所有命令的 payload 格式和预期信号，避免在循环中读取项目源码文件，每次额外的文件读取都会增加轮次延迟

---

### 运行时动态调整转发策略

这是编排循环中的常规操作，不是特殊手段。策略写入后 Unity 侧 **1 秒内生效**，不需要重启 PlayMode。

**何时调整：**

| 场景 | 操作 |
|------|------|
| 进入新测试阶段 | 收紧策略，只 allow 本阶段关注的信号，防止上阶段残余信号污染判断 |
| 总线出现大量无关噪音 | 动态 deny 噪声来源的 channel / pattern，立即减少干扰 |
| 遇到意外行为需要诊断 | 临时放开策略，allow 更多 channel 收集诊断信息，定位后再收回 |

**调整方式：**

```bash
node --experimental-strip-types $SKILL_ROOT/scripts/write-forward-policy.ts \
  --project $PROJECT \
  --policy '{"version":"1","defaultAction":"deny","rules":[...]}'
```

写入后等约 1 秒再发下一条命令，确保新策略已在 Unity 侧生效。

**策略设计要点：**
- 优先用 `defaultAction: "deny"` + 白名单规则——比 `allow` + 黑名单更安全，新增埋点不会意外击穿过滤
- `error` / `exception` 级日志始终建议 allow，失败时需要诊断信息
- `ack(accepted)` 是中间态，几乎总是 deny，减少往返噪音
- 使用 `mode: "prefix"` 可以一条规则覆盖整个功能域

---

## 第八步：退出 PlayMode

```bash
node --experimental-strip-types $SKILL_ROOT/scripts/enqueue-command.ts \
  --project $PROJECT \
  --type exit_play_mode \
  --correlation-id <planId>
```

**发送后立即结束本轮，等待 Unity 消息注入。**

收到 `trigger(playmode_stopped)` 后继续第九步。

---

## 第九步：生成测试报告

根据整个测试过程，**直接写入**报告文件（AI 使用 write 工具写文件，不调用脚本）：

```
$PROJECT/.ai-debug/plans/<测试标题>/report.md
```

**报告必须包含以下章节：**

```markdown
# <测试标题>

**日期：** YYYY-MM-DD  
**结果：** ✅ 通过 / ❌ 失败 / ⚠️ 未完成

## 测试目标
一句话说明本次验证了什么。

## 执行步骤
| 步骤 | 操作说明 | 结果 |
|------|----------|------|
| 1 | 重置游戏状态 | ✅ |
| 2 | 加载用户资料 | ✅ |

## 断言结果
| 字段 | 期望值 | 实际值 | 结论 |
|------|--------|--------|------|
| screen | Shop | Shop | ✅ |
| coins | 100 | 100 | ✅ |

## 总结
测试通过/失败说明，关键观察，异常情况或建议。
```

**写入规则：**
- 步骤描述用自然语言，面向人，不写原始命令名（写“打开商店界面”而非“open_ui”）
- 步骤结果：✅ 成功 / ❌ 失败 / ⚠️ 跳过或异常
- 断言章节：如果未发 `assert_state` 命令，在总结中注明“未执行断言”，断言表格留空
- 总结说明与预期的关键差异，不要复述步骤列表

---

## 第十步：清理与断开连接

**测试结束后必须执行，无论成功还是失败。**

```bash
# 清除 session 级转发策略，避免影响下次测试
node --experimental-strip-types $SKILL_ROOT/scripts/reset-forward-policy.ts --project $PROJECT
```

然后读取 agent 专属断开指引并执行：

```
$SKILL_ROOT/sdk/agents/<agent-name>/prompts/connection-guidelines.md
```

断开连接会释放 session 令牌，允许其他对话重新连接。

---

## 注意事项

- `correlation-id` 全程使用同一个 `planId`
- 每次发命令前确认 Unity 心跳正常（可调用 `status.ts` 查看 `unity.heartbeat`）
- 不要读写 `.ai-debug/bus/` 下的任何文件（包括 `done/`、`inbox/`、`failed/`）
- 不要写轮询脚本或用 sleep 等待 Unity 响应——等待的方式是结束本轮工具调用
- 测试异常中断时，也必须执行第十步的清理与断开
