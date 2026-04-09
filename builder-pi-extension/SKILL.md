---
name: builder-pi-extension
description: 为用户持续扩展和定制 pi。只要用户提到“扩展 pi”“做 extension / command / tool / provider / overlay / 状态栏 / 通知 / 自动化 / hook / slash command / 自定义 UI / 资源发现 / reload / package”，或要继续修改现有 pi 扩展，都优先使用本 skill。先判断更适合 extension、skill、prompt template、theme、settings 还是 package，默认优先 extension；随后读取系统消息给出的 pi 官方 README、相关 docs 与 examples，按当前环境实现到正确目录，遵守用户的中文与注释规范，完成静态校验，并明确提示 /reload 与最小测试步骤。
compatibility: 需要 read、edit/write、bash；默认可访问系统消息中给出的 pi 官方 README、docs、examples，以及 ~/.pi/agent 与项目内 .pi 目录。
---

# Builder Pi Extension

把用户对 pi 的想法，落成可复用、可 `/reload` 的扩展能力。

## 用户默认规范

默认遵守，除非用户明确改口：

- 回复使用中文
- 代码标识符保持英文
- 代码注释使用中文
- 新建或主导重写的扩展入口文件，文件头加：

```ts
/**
 * 功能：<一句话说明>
 * 实现者：alps
 * 实现日期：YYYY-MM-DD
 */
```

- 普通方法写简要注释
- 关键方法、复杂逻辑、跨平台分支、状态流转写更完整注释
- 偏好“先能用，再增强”
- 交付必须包含：改了什么、改了哪些文件、下一步 `/reload`、最小测试步骤

## 先判断载体

先判断是不是 extension；不要直接开写。

- `settings.json`：开关、默认值、资源路径、轻量配置
- prompt template：复用一段提示词
- skill：复用一套工作流或知识封装
- theme：只改外观
- extension：事件、工具、命令、UI、provider、状态、自动化
- package：要长期复用、组合多类资源或需要依赖管理

默认规则：

- 涉及 **event / tool / command / UI / provider / session / automation / resource discovery** → 优先 **extension**
- 涉及长期复用、分享、依赖管理 → 评估 **package**
- 如果其实更适合 skill / prompt / theme / settings，要先明确指出，再按更合适的方式做

## 实施前必做

### 1. 先收敛需求

优先从当前对话提取，不足再追问：

1. 要新增什么能力
2. 触发时机
3. 作用范围：全局还是当前项目
4. 运行环境：Windows / WSL / Linux / 终端类型 / 是否 headless
5. 是否需要 UI、持久化、跨平台兼容、静默降级
6. 是否要 package 化

### 2. 先查落点与已有实现

优先检查：

- `~/.pi/agent/extensions/`
- `.pi/extensions/`
- `~/.pi/agent/settings.json`
- `.pi/settings.json`
- 如果已有 package：`package.json`、`pi` manifest、依赖与资源目录

选择规则：

- 用户自己的长期能力 → 默认 `~/.pi/agent/extensions/`
- 只对当前仓库生效 → `.pi/extensions/`
- 多文件 / 有依赖 / 准备长期维护 → 目录结构，必要时加 `package.json`
- 需要 `/reload` 生效 → 优先自动发现目录，不要只靠 `pi -e`

### 3. 先读官方文档与最像的 example

不要猜 API。优先读取：

- 系统消息里给出的 pi 官方文档路径
- 当前安装目录下的 `README.md`
- `docs/extensions.md`

再按主题补读：

- TUI / overlay / editor → `docs/tui.md`
- keybindings / custom editor → `docs/keybindings.md`
- provider / proxy / OAuth → `docs/custom-provider.md`
- skills / resources → `docs/skills.md`
- package / 依赖 → `docs/packages.md`

优先找最像的 example 再实现。常用映射：

- 通知 → `examples/extensions/notify.ts`
- command / tool → `commands.ts`、`hello.ts`、`dynamic-tools.ts`
- 内置工具覆写 → `tool-override.ts`、`built-in-tool-renderer.ts`
- 状态栏 / header / footer / widget → `status-line.ts`、`custom-header.ts`、`custom-footer.ts`、`widget-placement.ts`
- overlay / editor → `overlay-test.ts`、`overlay-qa-tests.ts`、`modal-editor.ts`
- resource discovery / reload → `dynamic-resources/`、`reload-runtime.ts`
- package 依赖 → `with-deps/`

本目录内优先参考：

- `examples/custom-ui-patterns.md`：复杂 TUI、分页、多选、搜索、状态机面板、统一外壳布局
- `examples/tui-render-hygiene.md`：overlay 残影、流式 markdown 抖动、全量重绘边界、调试方法
- `examples/runtime-instruction-patterns.md`：`before_agent_start` / `context` / retained transcript 注入模式

路径要写精确文件名，**不要写 `docs/extensions` 这种省略 `.md` 的伪路径**。

## 实现原则

### 总体原则

- 先做小而稳的实现，再增强
- 能复用官方 example，就别重新发明
- 能用内置 `ctx.ui.confirm/select/input`，就不要先上 `ctx.ui.custom`
- 非核心失败优先降级，不要拖垮主流程
- 修改现有扩展时优先增量修改，除非结构已经失控

### 自定义工具

- 字符串枚举优先用 `StringEnum`
- 会改文件的工具优先接入 `withFileMutationQueue`
- 大输出必须做 truncation，不要把超大文本直接塞回上下文
- 需要把工具标记为失败时，直接 `throw`
- 路径参数注意清理可能的前导 `@`

### 覆盖内置工具

- 执行覆写与渲染覆写是两回事
- 可以只覆写执行或只覆写渲染
- `details` 结构必须兼容对应工具预期

### 生命周期与状态

- `before_agent_start`：适合改 `systemPrompt`、准备本轮数据
- `context`：适合注入**非持久**消息
- `before_provider_request`：适合调试 payload
- `tool_call`：适合拦截、改参、阻止执行
- `tool_result`：适合链式改结果
- 需要恢复的状态，不要只放内存，优先从 session 重建

### reload 与运行时变更

- 触发 reload 时，优先用 command
- `await ctx.reload(); return;`
- `pi.registerTool()`、`pi.registerProvider()`、`pi.unregisterProvider()` 可运行时生效，但要考虑当前会话与后续会话的一致性

## TUI / Overlay 高优先级原则

### 1. overlay 是“叠加渲染”，不是自动擦底

- overlay 会画在已有内容之上
- 它默认不会先把底层区域清空
- 只做 `truncateToWidth()` 不够；**每行必须补满宽度**，否则右侧底层文字会漏出来

推荐抽 helper：

- `padToWidth()`：单行裁剪后补空格到整宽
- `fitBodyLines()`：动态正文补齐固定高度
- `buildOverlayPanel()`：统一页眉 / 分隔线 / 正文 / 页脚布局

### 2. 不要再用旧 overlay API

旧写法：

```ts
overlayOptions: () => ({ verticalAlign: "center", horizontalAlign: "center" })
```

统一替换成：

```ts
overlay: true,
overlayOptions: {
  anchor: "center",
  width: "84%",
  minWidth: 72,
  maxHeight: "80%",
  margin: 1,
}
```

### 3. 动态区必须控高

对这些场景固定正文高度：

- 搜索结果列表
- 多选列表
- `SelectList` / `Input` 组合面板
- 列表变少会收缩的 overlay

否则会出现：

- 旧行残留
- 页脚上跳
- 视觉抖动

### 4. 页眉 / 页脚要居中，正文与它们分区

推荐结构：

1. 顶框
2. 空白行
3. 居中页眉
4. 可选居中副标题
5. 空白行
6. 分隔线
7. 空白行
8. 正文区
9. 空白行
10. 分隔线
11. 空白行
12. 居中页脚
13. 空白行
14. 底框

短正文（例如输入框）可以垂直居中到正文区中间。

### 5. 分层浏览器别再额外塞“返回上一级”操作项

适用场景：

- 文件浏览器
- 目录树选择器
- 多层设置面板
- 任何明显存在“层级进入 / 退出”语义的 overlay

默认规则：

- `Enter`：进入当前目录 / 子面板
- `Esc`：返回上一级
- 已在顶层时，`Esc` 直接退出

不要这样做：

- 顶部再放一个常驻“返回上一级”菜单项
- 让“返回”和“选择动作”挤在同一组主操作里

原因：

- 会占掉正文区一行
- 会把光标默认落点推离真正的内容区
- 层级语义已经很明确时，这个动作是重复噪音

### 6. 多分页区域要拆开键位，不要共用一套翻页键

如果一个 overlay 里同时存在两个可翻页区域，例如：

- 待选列表
- 已选列表 / 详情列表 / 右侧摘要

优先这样分配：

- `← / →`：主列表翻页
- `PgUp / PgDn`：次列表翻页

不要把两块区域都绑到同一组翻页键上，否则用户会混淆“当前翻的是哪一块”。

### 7. `tui.requestRender()` 与 `tui.requestRender(true)` 的边界

常规状态变化：

```ts
tui.requestRender();
```

只在这些情况考虑：

```ts
tui.requestRender(true);
```

- 外部编辑器 / alternate screen 返回
- 终端 suspend / resume 后恢复
- 明确需要整屏重置

**不要**把 `requestRender(true)` 当成普通 overlay 刷新手段；会更闪、更重。

### 8. overlay 宽度要跟着终端变；缓存必须对尺寸敏感

如果 overlay 用了百分比宽度，例如：

```ts
width: "88%"
```

那 `render(width)` 里就要直接尊重传入的 `width`。

不要再做这类二次钳制：

```ts
const panelWidth = Math.min(FIXED_WIDTH, Math.max(72, width));
```

这会让窗口放大后面板看起来“不变宽”。

同理，若做 render 缓存：

- 缓存 key 必须包含 `width` / `height`
- 或者对尺寸敏感的 overlay 直接不要缓存

否则拖动窗口后，面板仍然会复用旧宽度对应的内容。

### 9. TUI 期间不要写 stderr

- 不要在 overlay 打开期间 `console.error()`
- 不要把调试日志直接打到终端
- 收集变更，等 overlay 关闭后再写日志文件或通知

### 10. `display: false` 的 custom message 不会显示

- `display: false` 只参与上下文，不参与聊天区显示
- 如果要在 UI 看见它，必须 `display: true`
- 内部原因字段（例如 queue reason / late settle）不要期待靠隐藏 custom message 做“可见标记”

### 11. 流式 markdown 有特殊残影风险

assistant streaming 遇到这些内容时更容易抖：

- 长串 `---`
- markdown table
- heading / hr 边界
- CJK + ambiguous width 符号混排

如果扩展会生成流式文本或装饰尾注：

- 不要让尾注以长串 `---` 开头
- 尽量用普通文本标签而不是 markdown 分隔线
- 把视觉装饰放进自定义 TUI，而不是拼到 markdown 文本里

### 12. 复杂 UI 诊断顺序

先判断是哪类问题：

1. overlay 擦底不完整
2. 动态区域 shrink 残影
3. streaming markdown 重排
4. 终端宽度 / CJK 宽度差异
5. stderr / debug 输出污染

调试优先手段：

- `terminal.clearOnShrink = true`
- `PI_TUI_WRITE_LOG=...` 抓 ANSI 原始流
- 缩小问题：先去掉颜色，再去掉副标题，再去掉动态高度，再看是否仍复现

## 动态尾注入原则

只有在确实需要“**稳定前缀 + 变化尾部上下文**”时才用这套模式；它的核心目的之一是**提高 prompt cache 命中**。

做法：

- 把稳定解释规则放进 `before_agent_start` 追加的 `systemPrompt`
- 把当前请求专属的动态内容放到 `context` 尾部临时注入
- 当前请求结束后清掉临时状态
- 只把对模型安全、对用户安全的字段放进 retained content / details

不要这样做：

- 不要把当前请求专属内容写进持久 session
- 不要在 `context` 里塞 `role: "system"`
- 不要用 `before_agent_start.message` 承载仅当前请求有效的动态尾块
- 不要把内部原因字段直接拼进用户可见内容
- 不要先要求用户改 `APPEND_SYSTEM.md` 才能使用插件私有协议

## 交付

默认按这个结构汇报：

1. 已完成什么
2. 修改了哪些文件
3. 下一步做什么（通常是 `/reload`）
4. 如何测试
5. 可选增强项（最多 2-4 条）

## 避免这些问题

- 不读 docs 和 examples，直接猜 API
- 把更适合 settings / prompt / theme 的需求硬塞进 extension
- 把扩展放错目录，导致 `/reload` 不生效
- UI 只裁剪不补宽，导致 overlay 右侧漏底
- 动态列表不控高，导致 shrink 残影
- 继续使用 `verticalAlign` / `horizontalAlign` 旧写法
- 在 TUI 期间输出 `console.error` / `debugLog`
- 误以为 `display: false` 的 custom message 会显示在聊天区
- 改完不告诉用户怎么 reload 和怎么测
