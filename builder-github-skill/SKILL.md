---
name: builder-github-skill
description: 用于将 GitHub 仓库自动封装为专用 AI Skill 的工厂型工具。当用户提供 GitHub URL，并希望将仓库“打包”、“封装”或“创建为 Skill”时使用。它会自动抓取仓库信息、最新提交 hash，并生成适合后续生命周期管理的标准化 Skill 结构与增强元数据。
license: MIT
---

# GitHub 仓库转 Skill 工厂

这个 Skill 用于将 GitHub 仓库自动转换为可直接使用的 AI Skill。

## 核心功能

1. **分析（Analysis）**：抓取仓库元数据（Description、README、最新 Commit Hash）。
2. **脚手架生成（Scaffolding）**：创建标准化的 Skill 目录结构。
3. **元数据注入（Metadata Injection）**：生成带有扩展 frontmatter 的 `SKILL.md`，记录来源、版本、hash 等信息，便于后续自动化管理。
4. **包装器生成（Wrapper Generation）**：创建 `scripts/wrapper.py`（或同类文件）作为与工具交互的入口。

## 使用方式

**Trigger**: `/builder-github-skill <github_url>` 或 `Package this repo into a skill: <url>`

### 必需的元数据结构

由该工厂创建的每个 Skill，必须在其 `SKILL.md` 中包含如下扩展 YAML frontmatter。这是后续 `mgr-skill` 正常工作的关键前提。

```yaml
---
name: <kebab-case-repo-name>
description: <concise-description-for-agent-triggering>
# EXTENDED METADATA (MANDATORY)
github_url: <original-repo-url>
github_hash: <latest-commit-hash-at-time-of-creation>
version: <tag-or-0.1.0>
created_at: <ISO-8601-date>
entry_point: scripts/wrapper.py # or main script
dependencies: # List main dependencies if known, e.g., ["yt-dlp", "ffmpeg"]
---
```

## 工作流程

1. **抓取信息（Fetch Info）**：Agent 先运行 `scripts/fetch_github_info.py`，获取仓库的原始数据。
2. **制定方案（Plan）**：Agent 分析 README，理解该工具的调用方式（CLI 参数、Python API 等）。
3. **生成文件（Generate）**：Agent 参考 `skill-creator` 的模式编写 `SKILL.md` 与包装脚本，并确保**扩展元数据**完整存在。
4. **校验结果（Verify）**：检查 commit hash 是否已正确记录。

## 相关资源

- `scripts/fetch_github_info.py`：用于抓取仓库详情（README、Hash、Tags）的工具脚本。
- `scripts/create_github_skill.py`：负责搭建目录结构并写入初始文件的编排脚本。

## 为生成出的 Skill 提供的最佳实践

- **隔离性（Isolation）**：生成后的 Skill 应尽量自行安装依赖（例如使用 venv、`uv` 或 `pip`），或至少清晰声明依赖项。
- **渐进披露（Progressive Disclosure）**：不要把整个仓库内容原封不动塞进 Skill。只保留必要的包装代码，并在需要深入了解时引用原仓库。
- **幂等更新（Idempotency）**：`github_hash` 字段使后续 `mgr-skill` 能通过 `if remote_hash != local_hash` 来判断是否需要触发更新。
