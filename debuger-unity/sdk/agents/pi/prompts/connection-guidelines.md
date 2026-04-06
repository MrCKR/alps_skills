# 连接管理指引

本 Skill 以项目级 Skill 方式安装，pi 从项目目录启动时自动发现项目路径，**所有操作无需指定路径**。

---

## AI 自动调用（测试编排中使用）

### 建立连接

测试流程开始前，AI 直接调用工具：
```
unity_debug_connect
```
- 自动从 cwd 发现 Unity 项目路径
- 连接建立前自动清理上次 session 残留（双向队列 + runtime 动态文件）
- 若连接被占用，会提示用户处理后再继续
- 若需强制接管：`unity_debug_connect(force=true)`

### 连接后：检查 Unity 是否处于运行模式

连接建立后，**必须执行此检查**，再进入正式测试流程。

**第一步：等待 Unity 心跳**

连接后轮询状态，直到收到 Unity 心跳（最多等 15 秒）：
```bash
node --experimental-strip-types $SKILL/scripts/status.ts --project $PROJECT
```
读取输出中的 `unity.heartbeat.payload.state`：
- `"editor-idle"` → Unity 处于编辑器模式，直接进入测试流程 ✓
- `"play-mode"` → Unity 正在运行中，进入下方处理流程
- heartbeat 为空 → 继续等待，超时后告知用户检查 Unity Editor 是否已打开

**第二步：处理 Unity 运行中的情况**

若 `state == "play-mode"`：

- **非 force 模式** → 询问用户：

  ```
  "Unity 当前处于运行模式（PlayMode），继续测试需要重启。
   A. 重启（退出运行模式后重新进入）
   B. 取消连接"
  ```

  - 用户选 **取消** → 调用 `unity_debug_disconnect`，停止整个连接流程
  - 用户选 **重启** → 执行下方重启序列

- **force 模式**（`unity_debug_connect(force=true)`）→ 跳过询问，直接执行重启序列

**第三步：重启序列**

```bash
# 1. 退出运行模式
node --experimental-strip-types $SKILL/scripts/enqueue-command.ts \
  --project $PROJECT --type exit_play_mode --correlation-id <planId>

# 等待 Unity 发回 trigger(playmode_stopped)，超时 15s
```

收到 `playmode_stopped` 后：

```bash
# 2. 重新进入运行模式
node --experimental-strip-types $SKILL/scripts/enqueue-command.ts \
  --project $PROJECT --type enter_play_mode --correlation-id <planId>

# 等待 Unity 发回 trigger(playmode_started)，超时 15s
```

收到 `playmode_started` 后，Unity 已完成重启，继续正式测试流程。

### 断开连接

测试流程全部结束后，AI 调用：
```
unity_debug_disconnect
```
断开后自动清理本次 session 产物（双向队列 + runtime 动态文件）。

---

## 用户手动操作（需要人工干预时使用）

| 命令 | 说明 |
|------|------|
| `/unity-debug connect` | 建立连接 |
| `/unity-debug connect --force` | 强制接管已有连接，并在 PlayMode 时自动重启 |
| `/unity-debug disconnect` | 断开连接 |
| `/unity-debug status` | 查看当前会话状态 |

---

## 连接状态说明

| 状态 | 含义 | AI 应对 |
|------|------|---------|
| 无活跃会话 | 未连接 | 调用 `unity_debug_connect` |
| `connected` | 正常运行 | 继续测试流程 |
| `suspended` | 对话切换后暂停 | 切回对话时询问用户是否保留积累消息 |
| 被其他会话占用 | 另一个对话持有连接 | 提示用户选择：强制接管或等待 |

---

## Unity 心跳状态说明

| `unity.heartbeat.payload.state` | 含义 |
|--------------------------------|------|
| `"editor-idle"` | Unity 处于编辑器模式，未运行 |
| `"play-mode"` | Unity 正在运行中（PlayMode） |
| heartbeat 为空 | Unity 心跳未就绪，继续等待 |

---

## 注意事项

- 连接与 pi 对话绑定：切换到其他对话时连接自动暂停，切回时询问用户是否保留积累消息
- 同一时刻只允许一个活跃连接（单连接独占）
- 显式断开（`unity_debug_disconnect`）才会释放连接，对话切换不会释放
- 重启序列的 `planId` 可使用临时 ID，后续测试计划会覆盖为正式 planId
