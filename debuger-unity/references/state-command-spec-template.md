# 状态-命令映射表（项目模板）

> 此文件由项目开发者维护，存放在 `.ai-debug/specs/state-commands.md`。
> AI 在执行测试编排前会读取此文件，了解本项目的信号含义与可用命令。
> 复制此模板到你的项目并按实际情况填写。

---

## 信号说明

Unity 发出的信号及其代表的状态：

| 信号 | 含义 |
|------|------|
| `heartbeat(state=editor-idle)` | Unity Editor 已打开，未进入 PlayMode |
| `trigger(type=playmode_started)` | 已进入 PlayMode，测试环境就绪 |
| `trigger(type=playmode_stopped)` | 已退出 PlayMode |
| `trigger(type=<自定义>)` | 项目自定义事件（在此补充） |
| `assert(passed=false)` | 断言失败 |
| `ack(status=completed)` | 上一条命令执行完成 |
| `ack(status=failed)` | 上一条命令执行失败 |
| `ack(status=cancelled)` | 上一条命令已取消 |

---

## 状态与可用命令

### editor-idle（编辑器空闲）
**触发信号：** `heartbeat(state=editor-idle)`

| 命令 | 参数 | 说明 |
|------|------|------|
| `enter_play_mode` | 无 | 进入 PlayMode |
| `ping` | 无 | 探测连接是否存活 |

---

### play-mode-ready（PlayMode 就绪）
**触发信号：** `trigger(type=playmode_started)`

| 命令 | 参数 | 说明 |
|------|------|------|
| `exit_play_mode` | 无 | 退出 PlayMode |
| `ping` | 无 | 探测连接 |
| （在此补充项目自定义命令） | | |

---

### （在此添加项目自定义状态）

示例：

### ui-login-screen（登录界面）
**触发信号：** `trigger(type=ui_opened, payload.name=LoginPanel)`

| 命令 | 参数 | 说明 |
|------|------|------|
| `input_text` | `{"element":"UsernameField","value":"测试账号"}` | 输入用户名 |
| `click_button` | `{"element":"LoginButton"}` | 点击登录 |
| `assert_ui_state` | `{"element":"ErrorMessage","visible":false}` | 断言无错误提示 |

---

## 命令参数格式

所有命令通过 `enqueue-command.ts` 的 `--payload` 参数传入 JSON：

```bash
node --experimental-strip-types $SKILL/scripts/enqueue-command.ts \
  --project $PROJECT \
  --type click_button \
  --payload '{"element":"LoginButton"}' \
  --correlation-id <planId>
```
