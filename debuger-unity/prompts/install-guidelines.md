# 安装流程指引

用户提到"安装"、"接入"、"初始化"或"配置 Unity AI Debug"时，按以下步骤执行。
**变量约定：**
- `SKILL_ROOT`：本 SKILL.md 所在目录的绝对路径
- `PROJECT`：Unity 项目根目录（项目级 Skill 下通常为 cwd，若用户未提供则从 cwd 向上查找）

---

## Step 0：确认 Unity 项目

```bash
node --experimental-strip-types $SKILL_ROOT/scripts/detect-unity.ts --project $PROJECT
```

- `ok: true` → 继续
- `ok: false` → 告知用户路径不对，让其确认 Unity 项目位置，停止流程

---

## Step 1：安装 Unity SDK

```bash
node --experimental-strip-types $SKILL_ROOT/scripts/install-sdk.ts --project $PROJECT
```

成功后验证：

```bash
node --experimental-strip-types $SKILL_ROOT/scripts/detect-sdk.ts --project $PROJECT
```

`filesPresent` 中四个文件全为 `true` 才算完成。
提示用户：**回到 Unity Editor 等待编译完成（Console 无报错）再继续**。

---

## Step 1.5：初始化项目规范文件

检查项目是否已有规范文件，没有则从模板生成。**文件已存在时跳过，不覆盖用户已有配置。**

```bash
# 初始化 state-commands.md（状态-命令映射表）
if [ ! -f "$PROJECT/.ai-debug/specs/state-commands.md" ]; then
  mkdir -p "$PROJECT/.ai-debug/specs"
  cp "$SKILL_ROOT/references/state-command-spec-template.md" \
     "$PROJECT/.ai-debug/specs/state-commands.md"
fi

# 初始化 forward-policy.json（消息转发策略）
if [ ! -f "$PROJECT/.ai-debug/specs/forward-policy.json" ]; then
  mkdir -p "$PROJECT/.ai-debug/specs"
  cp "$SKILL_ROOT/references/forward-policy-template.json" \
     "$PROJECT/.ai-debug/specs/forward-policy.json"
fi
```

生成后，读取 `$PROJECT/.ai-debug/specs/state-commands.md` 让用户确认，并说明：
- **内置命令**（`ping` / `enter_play_mode` / `exit_play_mode` 等）已由 SDK 自动注册，**无需**填入此表
- 表格目前只有模板示例，后续 AI 为项目添加功能代码时会同步完善
- 现在也可以先跳过，等有了实际功能再填

---

## Step 2：安装 agent 接入包

**确认当前 agent 类型**，读取对应接入包目录下的安装指引：

```
$SKILL_ROOT/sdk/agents/<agent-name>/prompts/install-guidelines.md
```

按该文件的指引执行安装。

当前已实现的接入包：

| Agent | 目录 |
|-------|------|
| pi | `sdk/agents/pi/` |

若当前 agent 尚无对应接入包，告知用户，参考 `sdk/agents/README.md` 开发规范。

---

## Step 3：建立连接

安装完成后，读取对应接入包目录下的连接指引：

```
$SKILL_ROOT/sdk/agents/<agent-name>/prompts/connection-guidelines.md
```

按该文件的指引建立连接并验证链路。
