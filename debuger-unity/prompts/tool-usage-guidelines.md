# 脚本工具使用规范

## 基本原则

1. **不要手写** `.ai-debug/bus/**/*.json`，统一通过 `scripts/enqueue-command.ts` 或 Unity SDK 操作
2. **检测状态**时优先用 `detect-unity`、`detect-sdk`、`status`
3. **下发命令**统一走 `enqueue-command.ts`，不要直接写文件到队列目录
4. **管理策略**统一走 `read/write/reset-forward-policy.ts`，不要手动修改 `runtime/forward-policy.json`
5. **测试报告**由 AI 在测试结束后直接写入 `plans/<标题>/report.md`

保证 Envelope 字段完整（messageId、sentAt 等），避免时序混乱。

---

## 命令下发

```bash
node --experimental-strip-types $SKILL/scripts/enqueue-command.ts \
  --project $PROJECT \
  --type <命令类型> \
  --correlation-id <id> \
  [--payload '{"key":"value"}'] \
  [--priority normal|high|low]
```

内置命令：`ping` / `enter_play_mode` / `exit_play_mode` / `pause_play_mode` / `resume_play_mode` / `cancel` / `read_compile_status`

项目侧自定义命令：由项目的 `[InitializeOnLoad]` 类注册到 `AICommandRegistry`，命令名自定义。

---

## 消息转发策略

```bash
# 查看当前生效策略（来源：runtime 覆盖 specs 覆盖内置默认）
node --experimental-strip-types $SKILL/scripts/read-forward-policy.ts --project $PROJECT

# 写入 session 级覆盖（测试期间有效，1 秒内生效）
node --experimental-strip-types $SKILL/scripts/write-forward-policy.ts \
  --project $PROJECT \
  --policy '{"version":"1","defaultAction":"deny","rules":[...]}'

# 也可以传文件
node --experimental-strip-types $SKILL/scripts/write-forward-policy.ts \
  --project $PROJECT \
  --policy-file ./my-policy.json

# 清除 session 级覆盖，回退到 specs 默认或内置默认
node --experimental-strip-types $SKILL/scripts/reset-forward-policy.ts --project $PROJECT
```

策略格式见 `references/forward-policy-template.json`。

**重要**：测试结束后必须调用 `reset-forward-policy.ts`，避免策略残留影响下次测试。

---

## 测试计划

```bash
node --experimental-strip-types $SKILL/scripts/compile-test-plan.ts \
  --project $PROJECT \
  --title "中文标题" \
  --goal "测试目标描述" \
  --step "步骤意图 1" \
  --step "步骤意图 2"
```

计划存入 `$PROJECT/.ai-debug/plans/<标题>/plan.json`。

---

## 状态查看

```bash
node --experimental-strip-types $SKILL/scripts/status.ts --project $PROJECT
```

输出：session 状态 / Unity 心跳 / agent 心跳 / inbox 队列统计。
