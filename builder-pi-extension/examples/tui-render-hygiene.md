# pi Extension TUI 渲染卫生：overlay 残影、streaming 抖动、调试顺序

这份文档专门记录 UI bug 排查经验。

适用场景：

- overlay 重影 / 穿透 / 边框重复
- 页脚上跳、旧行残留
- markdown streaming 末尾花屏
- 怀疑是 custom message / retained transcript 泄漏到 UI

---

## 1. 先区分三类问题

### A. overlay 擦底不完整

现象：

- 右侧漏出底层内容
- 边框重复
- 不同 overlay 叠着像没清干净

常见原因：

- 每行只裁剪，不补满宽度
- 动态内容高度变小，旧行没被覆盖
- 还在用旧 overlay API，布局不稳定

### B. streaming markdown 重排

现象：

- assistant 最后一行装饰线被打断
- 末尾分隔线重复 / 粘连
- 某一帧像把 markdown 和普通文本叠在一起

常见原因：

- 文本在流式过程中先被解析成 markdown 结构，后面 token 到齐又变成普通文本
- 长串 `---`、表格、heading、code fence、CJK 符号混排容易触发

### C. 终端被 stderr / console 输出污染

现象：

- 界面中间突然出现日志
- overlay 打开时混入 debug 文本
- 一按键就出现莫名其妙的行

常见原因：

- TUI 渲染期间 `console.log` / `console.error`
- 直接往 stderr 打调试信息

---

## 2. overlay 问题的第一原则：每行都要画满

错误习惯：

```typescript
const wrap = (t: string) => `${border("│")}${truncateToWidth(t, iw, "…", true)}${border("│")}`;
```

这只能保证：

- 不超宽

但不能保证：

- 整行都被覆盖

正确做法：

```typescript
function padToWidth(text: string, width: number): string {
  const truncated = truncateToWidth(text, Math.max(1, width), "…", true);
  return truncated + " ".repeat(Math.max(0, width - visibleWidth(truncated)));
}

const wrap = (t: string) => `${border("│")}${padToWidth(t, iw)}${border("│")}`;
```

---

## 3. 高度变化要控住

如果正文区高度会变，overlay 很容易留下旧内容。

典型高风险区：

- 搜索结果列表
- `SelectList.render()`
- 输入框 + 搜索框组合面板
- 滚动列表缩短

修法：

```typescript
function padLines(lines: readonly string[], count: number): string[] {
  const result = lines.slice(0, count);
  while (result.length < count) result.push("");
  return result;
}
```

对于正文区，进一步固定外壳高度：

```typescript
body: padLines(list.render(w), 11),
bodyRows: 11,
```

---

## 4. 新 overlay API 统一写法

不要再保留：

```typescript
overlayOptions: () => ({ verticalAlign: "center", horizontalAlign: "center" })
```

统一替换成：

```typescript
{
  overlay: true,
  overlayOptions: {
    anchor: "center",
    width: "84%",
    minWidth: 72,
    maxHeight: "80%",
    margin: 1,
  },
}
```

这不只是 API 新旧问题，也能让布局更稳定。

---

## 5. `display: false` 不会显示在聊天区

如果你通过：

```typescript
{
  role: "custom",
  customType: "my-hidden-block",
  content: "...",
  display: false,
}
```

注入内容，那么：

- 会进上下文
- 不会直接显示在聊天区

因此当你在 UI 里看到某个内部字符串时，优先怀疑：

- markdown streaming 残影
- overlay 擦底问题
- stderr 污染

而不是先怀疑 hidden custom message 被显示了。

---

## 6. `tui.requestRender()` 与 `tui.requestRender(true)`

### 日常 UI 更新

```typescript
tui.requestRender();
```

适用于：

- 光标移动
- 勾选状态切换
- 搜索条件变化
- 子面板切换

### 全量重绘

```typescript
tui.requestRender(true);
```

适用于：

- 外部编辑器返回
- alternate screen 切回
- suspend / resume
- 需要明确整屏重置的场景

不要因为普通 overlay 有残影，就先把所有刷新都改成 `requestRender(true)`。

副作用：

- 更闪
- 更重
- streaming 体验更差

---

## 7. 宽度变化不跟随，通常不是 overlay API 的锅，而是你把 render 写死了

典型症状：

- 拖动终端变宽，overlay 看起来不变宽
- overlay 内部文字还是按旧宽度裁剪
- 明明 `width: "88%"`，结果视觉上像固定 80 列

常见原因：

- 在 `render(width)` 里又手动套了一层固定上限
- 做了 `cachedLines`，但缓存没有按 `width` / `height` 区分
- `invalidate()` 只在主题变化时清缓存，窗口变化时没清

高风险写法：

```typescript
const panelWidth = Math.min(FIXED_WIDTH, Math.max(72, width));
if (cachedLines) return cachedLines;
```

更稳的规则：

- overlay 用百分比宽度时，优先直接信任 `render(width)` 传进来的宽度
- 如果一定要缓存，缓存 key 至少包含 `width` / `height`
- 对尺寸敏感的 overlay，宁可不缓存，也不要缓存错宽度的结果

---

## 8. markdown streaming 的特殊坑

### 典型危险文本

- `--------------------`
- markdown table
- `# heading`
- code fence
- 行尾带 East Asian / ambiguous width 符号的装饰文本

### 真实经验

如果 assistant 的末尾装饰线写成：

```text
-----------------------------[´・ω・`]-----------------------------
```

流式阶段很容易先经历：

```text
---
--------
-----------------
```

这些中间态会被 markdown 当成分隔线 / 结构文本；等后续 token 补齐又变回普通文本。

于是就可能看到：

- 分隔线断裂
- 末尾重复
- 一条线像叠了两种状态

### 更稳的做法

- 不要让装饰文本以长串 `---` 开头
- 把装饰放到自定义 TUI，而不是 markdown 主体里
- 需要结尾签名时，用普通标签，例如：

```text
[ok]
※ [´・ω・`]
```

---

## 9. 调试顺序

建议按这个顺序查：

1. 是否只裁剪没补宽
2. 是否正文高度会 shrink
3. 是否在 TUI 期间输出 stderr
4. 是否用了旧 overlay API
5. 是否是 markdown streaming 文本本身在抖
6. 是否终端对 CJK / ambiguous width 有偏差

---

## 10. 推荐的辅助开关

### A. 内容 shrink 时清空多余空行

`~/.pi/agent/settings.json`

```json
{
  "terminal": {
    "clearOnShrink": true
  }
}
```

注意：

- 它能缓解 shrink 残影
- 但不能替代 `padToWidth()`

### B. 抓 ANSI 原始输出

```bash
PI_TUI_WRITE_LOG=/tmp/tui-ansi.log pi
```

适合排查：

- 是扩展输出错了
- 还是终端显示错了

---

## 11. 什么时候该怀疑终端而不是代码

如果你已经确认：

- 每行补满宽度了
- 正文区固定高度了
- 没在 TUI 期间打印日志
- 没用旧 overlay API

但问题仍然只在某一个终端出现，那就该怀疑：

- 终端对 ANSI / CJK 宽度的处理
- 终端对 overlay / differential render 的兼容性

这时可以：

- 换 WezTerm / Ghostty / Kitty 复测
- 用 `PI_TUI_WRITE_LOG` 对比实际输出

---

## 12. 总结

最实用的四条：

1. 每行必须 `padToWidth()`
2. 动态区必须控高
3. overlay 统一改成 `anchor` 新 API
4. TUI 期间别往终端打日志

如果还不稳，再去查 streaming markdown 和终端兼容性。
