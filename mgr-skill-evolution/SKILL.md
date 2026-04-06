---
name: mgr-skill-evolution
description: 专门用于在对话结束后，根据用户反馈与对话内容总结、优化并迭代现有 Skills 的核心工具。它通过吸收对话中的“有效经验”（如成功方案、失败教训、特定代码规范）来持续演进整个 Skills 库。
license: MIT
---

# Skill 演进管理器

这是整个 AI 技能系统的“进化中枢”。它不仅负责优化单个 Skill，还负责在多个 Skill 之间复盘、沉淀并复用经验。

## 核心职责

1. **会话复盘（Session Review）**：在对话结束时，分析所有被调用 Skill 的表现。
2. **经验提炼（Experience Extraction）**：将非结构化的用户反馈转化为结构化 JSON 数据（`evolution.json`）。
3. **智能缝合（Smart Stitching）**：把沉淀下来的经验自动写回 `SKILL.md`，实现持久化，并避免在版本更新时被覆盖。

## 使用场景

**Trigger**:
- `/evolve`
- `复盘一下刚才的对话`
- `我觉得刚才那个工具不太好用，记录一下`
- `把这个经验保存到 Skill 里`

## 工作流（The Evolution Workflow）

### 1. 经验复盘与提炼（Review & Extract）
当用户触发复盘时，Agent 必须执行：
1. **扫描上下文**：找出用户不满意的点（如报错、风格不符、参数错误）或满意的点（如某个 Prompt 效果很好）。
2. **定位 Skill**：确定需要进化的是哪个 Skill（例如 `yt-dlp` 或 `baoyu-comic`）。
3. **生成 JSON**：在内存中构建如下 JSON 结构：
  ```json
  {
    "preferences": ["用户希望下载默认静音"],
    "fixes": ["Windows 下 ffmpeg 路径需转义"],
    "custom_prompts": "在执行前总是先打印预估耗时"
  }
  ```

### 2. 经验持久化（Persist）
Agent 调用 `scripts/merge_evolution.py`，将上述 JSON 增量写入目标 Skill 的 `evolution.json` 文件。
- **命令**：`python scripts/merge_evolution.py <skill_path> <json_string>`

### 3. 文档缝合（Stitch）
Agent 调用 `scripts/smart_stitch.py`，将 `evolution.json` 中的内容转为 Markdown，并追加到 `SKILL.md` 末尾。
- **命令**：`python scripts/smart_stitch.py <skill_path>`

### 4. 跨版本对齐（Align）
当 `mgr-skill` 更新某个 Skill 后，Agent 应主动运行 `smart_stitch.py`，把之前保存的经验重新“缝合”进新版文档。

## 核心脚本

- `scripts/merge_evolution.py`：**增量合并工具**。负责读取旧 JSON、对新列表内容去重合并并保存。
- `scripts/smart_stitch.py`：**文档生成工具**。负责读取 JSON，在 `SKILL.md` 末尾生成或更新 `## User-Learned Best Practices & Constraints` 章节。
- `scripts/align_all.py`：**全量对齐工具**。一键遍历所有 Skill 文件夹，将存在于 `evolution.json` 中的经验重新缝合回对应的 `SKILL.md`。常用于 `mgr-skill` 批量更新后的经验恢复。

## 最佳实践

- **不要直接修改 `SKILL.md` 正文**：除非只是修复明显的拼写错误。所有经验性修正都应通过 `evolution.json` 通道沉淀，这样在 Skill 升级时经验才不会丢失。
- **支持多 Skill 协同演进**：如果一次对话涉及多个 Skill，应依次为每个 Skill 执行上述流程。
