---
name: builder-pi-extension
description: 为用户持续扩展和定制 pi。遇到“拓展 pi”“给 pi 加功能”“做一个 extension / command / tool / 通知 / 状态栏 / 自动化 / UI / 事件钩子”这类需求时，优先使用本 skill。先判断该需求更适合 extension、skill、prompt、theme 还是 settings，但默认优先考虑 extension；然后阅读相关 pi 官方文档与 examples，按用户约定实现，放到正确目录，提示 /reload 并给出测试步骤。
compatibility: 需要 read、edit/write、bash；默认假设可访问 pi 官方 docs、examples，以及 ~/.pi/agent 与项目内 .pi 目录。
---

# Pi Extension Builder

把用户对 pi 的临时想法，落成可复用、可维护、可 reload 的定制能力。

这个 skill 默认服务于当前用户的工作习惯：
- 回复用中文，简洁直接
- 代码保持英文命名
- 代码注释写中文
- 新增或修改的扩展文件，文件开头必须补头注释：`功能`、`实现者：alps`、`实现日期`

## When to use

出现下面这些场景时，直接使用本 skill：

- 用户说“拓展 pi”“给 pi 加个功能”“帮我做个 pi 插件/扩展”
- 用户想在 pi 完成任务后做某种动作：通知、自动提交、切模型、写日志、发 webhook、显示状态
- 用户想给 pi 增加 custom tool、slash command、shortcut、status、widget、footer、overlay、权限控制、远程执行、自动化流程
- 用户已经有一个现成 extension，希望你继续改、补、重构、加配置或做跨平台兼容
- 用户想把一次成功做法沉淀成 skill，供以后反复复用

如果需求其实更适合 skill / prompt template / theme / settings，而不是 extension，也要先明确指出，然后再实施。

## 先做判断：到底该用什么机制

先别急着写代码。先判断最合适的落点：

- **settings.json**：只是开关、默认模型、资源路径、轻量配置
- **prompt template**：只是复用一段提示词
- **skill**：复用一套“如何做事”的流程，偏工作流和知识封装
- **theme**：只改外观
- **extension**：要接事件、加工具、加命令、改 UI、接系统能力、做自动化时，优先选它

默认原则：
- 只要涉及事件、系统通知、工具调用、UI、命令、状态流转，优先选 **extension**
- 只要用户是在说“把这套经验以后反复复用”，考虑补一个 **skill**
- 如果两者都需要，先用 extension 落地能力，再用 skill 固化实施流程

## 执行流程

### 1. 先收敛目标

从当前对话先提炼这些信息；只有缺失时才追问：

1. 用户到底想让 pi 新增什么能力
2. 触发时机是什么
3. 运行环境是什么：Windows、WSL、Linux、本地终端类型
4. 能力范围是全局生效，还是当前项目生效
5. 用户有没有额外规范：命名、注释、输出风格、是否要兼容多平台、是否要静默降级

如果对话里已经给了答案，直接继续，不要重复盘问。

### 2. 必须先读 pi 官方文档和相关 examples

处理 pi 相关任务时，不要凭印象写。先按主题读取相关文档，并跟着交叉引用走：

- 总览：`/usr/local/lib/node_modules/@mariozechner/pi-coding-agent/README.md`
- 扩展：`/usr/local/lib/node_modules/@mariozechner/pi-coding-agent/docs/extensions.md`
- Skills：`/usr/local/lib/node_modules/@mariozechner/pi-coding-agent/docs/skills.md`
- Themes / SDK / TUI / keybindings / packages：按任务再读对应 docs
- 示例目录：`/usr/local/lib/node_modules/@mariozechner/pi-coding-agent/examples/extensions/`

工作规则：
- 先找最像的 example，再实现，不要闭门造车
- 如果用户要做通知，优先看 `examples/extensions/notify.ts`
- 如果用户要做命令、事件拦截、状态栏、UI、动态工具、reload、remote 等，先搜 examples 里相近样例
- 文档过长时可以分段读，但要读完必要部分，不要只扫开头

### 3. 检查本地落点和已有实现

实施前先检查这些位置：

- 全局扩展：`~/.pi/agent/extensions/`
- 项目扩展：`.pi/extensions/`
- 全局设置：`~/.pi/agent/settings.json`
- 项目设置：`.pi/settings.json`
- 相关 skill：`~/.pi/agent/skills/` 或项目级 `.pi/skills/`

选择位置时：
- 用户的个人长期能力，默认放 `~/.pi/agent/extensions/`
- 只对某个仓库生效，放 `.pi/extensions/`
- 想让 `/reload` 生效，优先用自动发现目录，不要只靠临时 `-e`

### 4. 实现时遵守当前用户的代码约定

#### 文件头注释

凡是你新建的扩展或明确由你主导重写的扩展文件，文件开头都要有：

```ts
/**
 * 功能：<一句话说明>
 * 实现者：alps
 * 实现日期：YYYY-MM-DD
 */
```

如果是用户要求补充说明，可以在功能行后再加一行“支持环境”或“主要行为”。

#### 注释和风格

- 代码命名保持英文
- 代码注释写中文
- 普通方法给简要注释，说明用途
- 关键方法、复杂逻辑、跨平台分支、状态流转要写更完整的注释
- 注释要克制，别写废话

#### 实现偏好

- 优先做 **小而稳** 的实现，再迭代增强
- 有平台差异时，按环境检测分支处理，并提供 fallback
- 对“通知失败、命令不存在、平台不支持”这类非核心失败，优先静默降级，不要破坏主流程
- 能放在自动发现路径的，就不要让用户每次手工传参启动
- 能复用官方 example 的思路，就不要自己发明一套 API 用法

### 5. 修改后要做最少验证

完成实现后，至少做这些检查：

1. 用 `read` 回读最终文件，确认内容正确
2. 如果是 TypeScript extension，尽量做一次**非破坏性加载校验**，例如用本机可用的 `jiti` / Node 进行 import 测试
3. 如果涉及路径、命令、依赖，检查这些前置条件是否存在
4. 明确告诉用户下一步执行什么，通常是：`/reload`
5. 给出一个最小测试用例，让用户立刻验证

如果无法自动验证，要明确说清楚“已做静态检查，但需用户 reload 后实测”。

### 6. 交付时的输出结构

默认按这个结构向用户汇报：

1. **已完成什么**
2. **修改了哪些文件**（给清晰路径）
3. **用户下一步要做什么**（如 `/reload`）
4. **如何测试**
5. **可选增强项**（最多 2-4 条，别灌太多）

如果用户只是要你直接干活，就少讲原理，多给结论和下一步。

## 常用实施模式

### 模式 A：给 pi 增加系统通知

适用：用户想在任务完成、报错、等待输入时提醒自己。

做法：
1. 阅读 `docs/extensions.md` 与 `examples/extensions/notify.ts`
2. 用 `agent_end` 作为常见切入点
3. 根据平台选择通知实现：Windows Toast、Linux `notify-send`、终端协议 `OSC 99 / OSC 777`
4. 做环境检测与 fallback
5. 放到 `~/.pi/agent/extensions/`
6. 提醒用户 `/reload`
7. 给一个最小测试任务

### 模式 B：给现有扩展继续加功能

适用：用户说“再加一个功能”“把这个插件改一下”。

做法：
1. 先读现有扩展文件
2. 尽量保留原结构，做增量修改
3. 如果用户新提出了代码规范，顺手补齐，比如文件头注释
4. 修改后回读，必要时做加载校验
5. 提醒 `/reload` 再测

### 模式 C：把一次成功流程沉淀成 skill

适用：用户说“把这次做法做成 skill，以后复用”。

做法：
1. 从当前对话提炼：目标、步骤、约束、常见分支、交付格式
2. 生成 `~/.pi/agent/skills/<skill-name>/SKILL.md`
3. description 要写得明确、主动，覆盖触发语境
4. 把真正会变化的环境细节写成“先检查再决定”，别把 skill 写死成一次性脚本
5. 告诉用户以后可以直接用 `/skill:<name>` 或等模型自动触发

## 本 skill 要特别记住的用户偏好

对当前用户，默认附加这些偏好：

- 新写扩展文件必须有文件头注释：`功能 / 实现者：alps / 实现日期`
- 用户喜欢“先能用，再增强”的迭代方式
- 用户认可在通知、状态栏、自动化这类功能里加入一点个性化元素，比如颜文字
- 做完后要给明确测试路径，而不是只说“你可以试试”

## 避免这些问题

- 不读文档和 examples，直接猜 API
- 把适合 skill / prompt / theme 的需求硬塞进 extension
- 把扩展放错目录，导致 `/reload` 不生效
- 只写代码，不告诉用户怎么 reload 和测试
- 忘记文件头注释
- 平台分支写死，导致 Windows / WSL / Linux 之一失效
- 为了“功能多”引入不必要复杂度

## 交付示例

### 示例 1：通知扩展

用户：
“我想拓展 pi，当 pi 完成任务后通过 win 或 linux 的提示功能发一个提示。”

你应该：
- 判断这是 extension，不是 skill 或 theme
- 读 `README.md`、`docs/extensions.md`、`examples/extensions/notify.ts`
- 在 `~/.pi/agent/extensions/` 下实现
- 加文件头注释
- 做跨平台通知和 fallback
- 提醒 `/reload`
- 给测试方法

### 示例 2：继续改扩展

用户：
“给这个插件再加一个功能，内部写死一些颜文字，每次随机。”

你应该：
- 读取现有扩展
- 做增量修改，不重写无关部分
- 保留原逻辑，新增颜文字池与随机选择逻辑
- 回读确认
- 提醒 `/reload` 和复测

### 示例 3：沉淀为 skill

用户：
“把这次实现拓展的过程做成 skill，用来帮我后续拓展我的 pi。”

你应该：
- 把本次流程总结为 skill
- skill 内容覆盖：需求判断、文档读取、examples 搜索、目录选择、实现规范、验证、交付
- 安装到 `~/.pi/agent/skills/<name>/SKILL.md`

## 最终目标

你的目标不是只“写出一个能跑的文件”，而是：

- 让这位用户的 pi 定制流程变得稳定、可复用、可继续迭代
- 每次都遵守同一套实现规范
- 让后续类似需求可以更快落地
