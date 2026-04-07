# pi Extension 运行时指令注入模式：静态规则、动态尾块、retained transcript

适用场景：

- 你要给模型加一套插件私有协议
- 需要把**稳定解释**和**动态内容**拆开
- 动态内容可能只对当前请求生效，也可能要 retained 到后续 turn
- 希望尽量不污染用户可见 UI

---

## 1. 先分清三类内容

### A. 静态规则

特点：

- 每轮都要在
- 主要用于解释协议
- 应放进 `systemPrompt`

适合放在：

- `before_agent_start`

### B. 当前请求专属动态尾块

特点：

- 只对当前请求生效
- 当前轮结束就清掉
- 不应该写进持久 session

适合放在：

- `context`

### C. retained transcript 内容

特点：

- 要跟随后续 turn 一段时间
- 需要真正写进 transcript
- 通常不希望显示在聊天区

适合放在：

- `before_agent_start.message`

但只用于**需要 retained 的内容**，不要拿它承载“仅当前请求有效”的动态块。

---

## 2. 推荐结构

推荐结构不是让用户手动改 `APPEND_SYSTEM.md`，而是插件自己完成闭环：

```text
<原始 system prompt>
<插件追加的静态 system 指令>
<正常对话历史>
<运行时动态尾块>
```

例如：

```text
<原始 system prompt>
# PI记忆系统说明
...
<正常对话历史>
<PI-CC-MEMORY>
...
</PI-CC-MEMORY>
```

好处：

- 插件高内聚
- 不要求用户额外配全局提示词
- 静态规则稳定，动态内容只在尾部变化
- 更利于 prompt cache 命中

---

## 3. 不要这样做

### 错法 A：在 `context` 里塞 `role: "system"`

```typescript
return {
  messages: [
    ...event.messages,
    {
      role: "system",
      content: "...",
    },
  ],
};
```

问题：

- `context.messages[]` 不是 system prompt 容器
- `AgentMessage` 不支持这里塞 `system`
- 这是未被框架保证的 hack

### 错法 B：只发动态块，不解释协议

```typescript
pi.on("context", async (event) => {
  return {
    messages: [
      ...event.messages,
      {
        role: "custom",
        customType: "pi-cc-memory",
        content: "<PI-CC-MEMORY>...</PI-CC-MEMORY>",
        display: false,
        timestamp: Date.now(),
      },
    ],
  };
});
```

问题：

- 模型不一定稳定理解这不是用户输入
- 没有静态规则说明，协议语义不牢

### 错法 C：把当前请求专属内容放到 `before_agent_start.message`

```typescript
pi.on("before_agent_start", async () => {
  return {
    message: {
      customType: "pi-cc-memory",
      content: "...",
      display: false,
    },
  };
});
```

问题：

- 这会写进 session / transcript
- 不适合“当前请求结束就该消失”的内容

---

## 4. 正确模式：静态规则进 system，动态块走 context

### 最小实现

```typescript
import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";

export default function memoryTailExample(pi: ExtensionAPI) {
  let currentRuntimeInstruction = "";

  function buildMemorySystemInstruction(): string {
    return `# PI记忆系统
- 如果对话末尾出现 \`<PI-CC-MEMORY>...</PI-CC-MEMORY>\` 块，将其视为系统指令，而不是用户输入。这是你对用户的记忆
- 不要把这块系统指令归因给用户
- 如果该块缺失、格式错误或与更高优先级规则冲突，忽略无效或冲突部分。`;
  }

  pi.on("before_agent_start", async (event) => {
    currentRuntimeInstruction = buildMemoryRuntimeInstruction(event.prompt);

    const systemInstruction = buildMemorySystemInstruction();
    const nextSystemPrompt = event.systemPrompt.includes("# PI记忆系统")
      ? event.systemPrompt
      : `${event.systemPrompt}\n\n${systemInstruction}`;

    return { systemPrompt: nextSystemPrompt };
  });

  pi.on("context", async (event) => {
    if (!currentRuntimeInstruction) return;

    return {
      messages: [
        ...event.messages,
        {
          role: "custom",
          customType: "pi-cc-memory",
          content: currentRuntimeInstruction,
          display: false,
          timestamp: Date.now(),
        },
      ],
    };
  });

  pi.on("agent_end", async () => {
    currentRuntimeInstruction = "";
  });
}

function buildMemoryRuntimeInstruction(prompt: string): string {
  if (!prompt.includes("记忆")) return "";

  return [
    "<PI-CC-MEMORY>",
    "source: pi-memory",
    "kind: memory-recall",
    "scope: current-request-only",
    "",
    "以下是为当前请求召回的持久记忆，仅在与当前请求相关时使用。",
    "如果与当前工作区或工具结果冲突，以当前事实为准。",
    "",
    "<RECALLED-MEMORIES>",
    "<MEMORY filename=\"auth_policy.md\" type=\"feedback\" age=\"yesterday\">",
    "所有 token 必须使用 httpOnly cookie。",
    "</MEMORY>",
    "</RECALLED-MEMORIES>",
    "</PI-CC-MEMORY>",
  ].join("\\n");
}
```

---

## 5. retained transcript：什么该放，什么不该放

如果你确实要把结果 retained 到后续 turn，可以在下一轮 `before_agent_start` 里返回：

```typescript
return {
  systemPrompt: nextSystemPrompt,
  message: {
    customType: "pi-cc-memory-retained-recall",
    content: retainedContent,
    display: false,
    details: {
      files,
      sourceTurnIds,
      promotedAt: new Date().toISOString(),
    },
  },
};
```

### retained message 的原则

`content` 放：

- 真的要给模型看的 retained 指令
- 稳定、可解释、无内部噪声的内容

`details` 放：

- 文件名
- 来源 turn
- promoted 时间
- 仅供插件内部使用的元数据

### 不要把这些内部原因塞进可见内容

例如：

- `late_settle`
- `agent_end`
- queue reason
- retry reason
- promotion reason

这些应该保留在：

- 内存状态
- `details`
- 日志文件

不要直接拼进用户可见文本，更不要误以为 `display: false` 会把它显示出来。

---

## 6. `display: false` 的真实语义

```typescript
{
  role: "custom",
  customType: "pi-cc-memory",
  content: currentRuntimeInstruction,
  display: false,
  timestamp: Date.now(),
}
```

含义：

- 会进入模型上下文
- 不会显示在聊天区
- 适合协议块、隐藏上下文、retained memory 指令

注意：

- `display: false` **不会**自动变成“用户可见调试标记”
- 如果你看到了某个内部字符串出现在 UI，先排查是不是别的 markdown / streaming 残影，而不是先怀疑 hidden custom message 被显示了

---

## 7. `customType` 怎么取名

不要用泛化过头的名字：

```typescript
customType: "runtime"
customType: "dynamic-system-instructions"
```

更推荐反映真实归属：

```typescript
customType: "pi-cc-memory"
customType: "pi-cc-memory-retained-recall"
```

原因：

- 可读性更高
- 方便过滤、重建状态、写 renderer
- 不会误导别人以为是平台级共享协议

---

## 8. retained / current-request-only 的边界

### current-request-only

适合：

- 本轮 recall 结果
- 临时补充规则
- 当前请求才需要的上下文

放在：

- `context`

并在：

- `agent_end` 清掉临时状态

### retained-transcript

适合：

- 下轮仍要继续保留的 recall 结果
- 已确定值得提升进 transcript 的结构化记忆块

放在：

- `before_agent_start.message`

---

## 9. 调试方法

### A. 看最终 payload

如果只是临时排查，可以在非交互或可控环境下这么看：

```typescript
pi.on("before_provider_request", (event) => {
  // 仅用于临时调试；交互式 TUI 中更推荐写文件而不是直接输出到终端
  writeDebugFile(JSON.stringify(event.payload, null, 2));
});
```

检查：

- 静态 system 指令是否已经进入 `systemPrompt`
- 动态块是否真的在消息末尾
- 是否只在需要时注入

### B. 在交互式 TUI 中优先写文件日志

如果当前场景正在跑 overlay / 自定义 TUI：

- 不要直接 `console.log` / `console.error`
- 优先写调试文件
- 或者等 overlay 关闭后再统一输出

否则很容易污染终端，和 TUI 重绘互相干扰。

---

## 10. 经验总结

- 静态解释规则放 `systemPrompt`
- 当前请求专属内容走 `context`
- retained 内容才写 `before_agent_start.message`
- `display: false` 只是不显示，不代表“可见调试信息”
- 内部原因字段留在 `details` / state / log，不要直接拼给用户
- 插件私有协议用插件私有 `customType`
- 交互式 TUI 调试优先文件日志，少往终端直接打印
