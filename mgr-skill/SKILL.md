---
name: mgr-skill
description: 面向 GitHub 来源 Skill 的生命周期管理器。用于批量扫描本地 skills 目录、检查 GitHub 更新，并通过引导式流程升级 Skill 包装层与相关元数据。
license: MIT
---

# Skill 生命周期管理器

这个 Skill 通过自动检测更新并辅助重构过程，帮助你维护整套基于 GitHub 封装而来的 Skill 库。

## 核心能力

1. **审计（Audit）**：扫描本地 skills 文件夹，找出包含 `github_url` 元数据的 Skill。
2. **检查（Check）**：通过 GitHub（使用 `git ls-remote`）比较本地 commit hash 与远端最新 HEAD。
3. **报告（Report）**：生成状态报告，标明哪些 Skill 是 `Stale`、哪些是 `Current`。
4. **更新流程（Update Workflow）**：为 Agent 提供结构化的 Skill 升级步骤。
5. **清单管理（Inventory Management）**：列出所有本地 Skill，并支持删除操作。

## 使用方式

**Trigger**: `/mgr-skill check` 或 `Scan my skills for updates`
**Trigger**: `/mgr-skill list` 或 `List my skills`
**Trigger**: `/mgr-skill delete <skill_name>` 或 `Delete skill <skill_name>`

### 工作流 1：检查更新

1. **运行扫描器（Run Scanner）**：Agent 运行 `scripts/scan_and_check.py`，分析所有 Skill。
2. **查看报告（Review Report）**：脚本输出 JSON 汇总结果，Agent 再将其呈现给用户。
   - 示例：`Found 3 outdated skills: yt-dlp (behind 50 commits), ffmpeg-tool (behind 2 commits)...`

### 工作流 2：更新某个 Skill

**Trigger**: `Update [Skill Name]`（通常在执行过检查之后）

1. **获取新的上下文（Fetch New Context）**：Agent 从远端仓库抓取最新 README。
2. **差异分析（Diff Analysis）**：
   - Agent 对比新的 README 与旧的 `SKILL.md`。
   - 识别新功能、废弃参数或使用方式变化。
3. **重构更新（Refactor）**：
   - Agent 重写 `SKILL.md`，使其反映新的能力与用法。
   - Agent 更新 frontmatter 中的 `github_hash`。
   - 如 CLI 参数发生变化，Agent 可选择同步更新 `wrapper.py`。
4. **结果校验（Verify）**：执行快速验证（如果可用）。

## 脚本说明

- `scripts/scan_and_check.py`：核心脚本。负责扫描目录、解析 Frontmatter、抓取远端标签并返回状态。
- `scripts/update_helper.py`：可选辅助脚本。用于更新前备份文件。
- `scripts/list_skills.py`：列出所有已安装 Skill 及其类型、版本。
- `scripts/delete_skill.py`：永久删除某个 Skill 文件夹。

## 元数据要求

该管理器依赖 `github-to-skills` 制定的元数据规范：
- `github_url`：唯一可信的来源地址。
- `github_hash`：当前本地状态的依据。
