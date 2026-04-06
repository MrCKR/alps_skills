# Unity AI Debug 协议说明

## 1. 设计原则

协议层只描述"消息是什么"，不描述"消息如何被传输"。

- `Envelope` / `Command` / `Event` / `Ack` 属于**协议层**，与 transport 无关。
- `file-queue` / `http` / `websocket` / `sqlite` 属于 **transport 层**，可独立替换。

切换 transport 时，只需替换 transport 实现类，业务 handler 和报告聚合逻辑不变。

---

## 2. Envelope 字段说明

```json
{
  "schemaVersion": "0.1.0",
  "messageId": "command-uuid",
  "correlationId": "corr-uuid",
  "causationId": "msg-parent-uuid",
  "kind": "command|event|log|ack",
  "type": "ping",
  "priority": "low|normal|high",
  "sequence": 12,
  "source": {
    "role": "skill|unity",
    "instanceId": "pi-hostname-12345",
    "transport": "file-queue"
  },
  "timestamps": {
    "sentAt": "2026-04-03T15:10:11.234Z",
    "receivedAt": "2026-04-03T15:10:11.800Z"
  },
  "payload": {}
}
```

| 字段 | 说明 |
|------|------|
| `schemaVersion` | 协议版本，用于兼容性检测 |
| `messageId` | 全局唯一消息 ID |
| `correlationId` | 同一任务链的所有消息共用，用于聚合报告 |
| `causationId` | 指向触发本消息的上一条消息，用于溯源 |
| `kind` | 消息分类：command / event / log / ack |
| `type` | 具体类型，如 "ping"、"enter_play_mode"、"trigger" |
| `priority` | 影响 agent 接入包的注入模式选择 |
| `sequence` | 同一 source 内的递增序号，确保排序稳定 |
| `source.role` | 发送方角色：`skill`（agent 侧）或 `unity` |
| `source.instanceId` | 发送方实例标识，格式 `{role}-{hostname}-{pid}` |
| `source.transport` | 当前使用的 transport 类型 |
| `timestamps.sentAt` | 发送端写出消息的时间（ISO 8601 UTC） |
| `timestamps.receivedAt` | 接收端开始处理的时间，由接收方填写 |

---

## 3. 为什么只记录两个时间戳

`sentAt` 与 `receivedAt` 的差值即为 transport 层引入的延迟（轮询间隔 + 文件读写时间）。
这足以定位"消息是 Unity 发出晚了，还是 agent 侧取到晚了"。

其他阶段（业务处理时长、agent 响应时长）不在协议层记录，
避免字段过多导致填写遗漏和维护成本上升。

---

## 4. 文件总线目录状态 ≠ 业务状态

`inbox / processing / done / failed` 是 `FileQueueTransport` 的内部状态，不应被上层业务依赖。

真正的业务状态由 `ack` 消息的 `payload.status` 字段表达：

| 状态 | 含义 |
|------|------|
| `accepted` | 命令已被 Unity 侧接收 |
| `running` | 命令正在执行 |
| `completed` | 命令执行成功 |
| `failed` | 命令执行失败 |
| `cancelled` | 命令被取消 |

---

## 5. 消息排序规则

**同一 source 内**：优先按 `sequence`，再按 `sentAt`，再按文件名。

**跨 source 聚合**：按 `correlationId` 分组，组内按 `sentAt` + `sequence` 排序。
不要跨不同 source 直接用单一时间戳做全局排序。

---

## 6. 支持的命令与事件类型

### Skill → Unity（agent 侧通过 enqueue-command.ts 发送）

| type | 说明 |
|------|------|
| `ping` | 验证双向链路连通性 |
| `enter_play_mode` | 让 Unity Editor 进入 PlayMode（TODO：Unity 侧待实现）|
| `exit_play_mode` | 退出 PlayMode（TODO：Unity 侧待实现）|
| `cancel` | 取消当前正在执行的任务 |
| 项目自定义 | open_ui / click_button / call_api 等原子命令，由项目在 `.ai-debug/specs/state-commands.md` 定义 |

### Unity → Skill

| type | 说明 |
|------|------|
| `heartbeat` | Unity Editor 存活心跳，不转发给 agent |
| `trigger` | 代码中的调试触发点，总是转发给 agent |
| `log` | 结构化日志，error/exception 级别转发给 agent |
| `assert` | 断言结果，失败时 priority 自动提升为 high 并转发 |
| `ack` | 命令执行进度反馈，终态时转发给 agent |
| `playmode_started` | 进入 PlayMode 后的 trigger（TODO：Unity 侧待实现）|
| `playmode_stopped` | 退出 PlayMode 后的 trigger（TODO：Unity 侧待实现）|

---

## 7. 切换 transport 的原则

- 保持 Envelope 结构不变
- 保持 `correlationId` / `causationId` / `timestamps` 语义不变
- 只替换 `FileQueueTransport` 为新实现，实现相同的 `Transport` 接口
