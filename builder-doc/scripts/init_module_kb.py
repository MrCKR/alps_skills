#!/usr/bin/env python3
from __future__ import annotations

import argparse
from pathlib import Path


CORE_ROOT_FILES = {
    "概览.md": "templates/概览.md",
    "当前实现.md": "templates/当前实现.md",
    "需求记录.md": "templates/需求记录.md",
    "关键决策.md": "templates/关键决策.md",
    "注意事项.md": "templates/注意事项.md",
}

OPTIONAL_ROOT_FILES = {
    "执行链路.md": "templates/执行链路.md",
    "流程拆解.md": "templates/流程拆解.md",
}

GRAPH_FILES = {
    "总览图.md": "templates/图示/总览图.md",
    "关键链路图.md": "templates/图示/关键链路图.md",
    "状态图.md": "templates/图示/状态图.md",
}

OPTIONAL_NAV_TEXT = "- [执行链路](./执行链路.md)\n- [流程拆解](./流程拆解.md)"
OPTIONAL_NAV_PLACEHOLDER = "- 本次未补充按需文档；后续新增 `执行链路.md` / `流程拆解.md` 时，再补导航"
OPTIONAL_NAV_SECTION = "### 3.2 按需补充文档"


def render_template(template_path: Path, doc_name: str) -> str:
    """读取模板并替换知识库标题占位符。"""
    content = template_path.read_text(encoding="utf-8")
    return content.replace("<文档名>", doc_name)



def ensure_file(target_path: Path, content: str, overwrite: bool) -> None:
    """按需写入文件，默认不覆盖已有内容。"""
    if target_path.exists() and not overwrite:
        return
    target_path.parent.mkdir(parents=True, exist_ok=True)
    target_path.write_text(content, encoding="utf-8")



def ensure_optional_nav(overview_path: Path) -> None:
    """在初始化按需文档时，同步把概览页导航补齐。"""
    if not overview_path.exists():
        return

    content = overview_path.read_text(encoding="utf-8")
    if "[执行链路](./执行链路.md)" in content and "[流程拆解](./流程拆解.md)" in content:
        return

    if OPTIONAL_NAV_PLACEHOLDER in content:
        content = content.replace(OPTIONAL_NAV_PLACEHOLDER, OPTIONAL_NAV_TEXT)
    elif OPTIONAL_NAV_SECTION in content:
        content = content.replace(OPTIONAL_NAV_SECTION, f"{OPTIONAL_NAV_SECTION}\n\n{OPTIONAL_NAV_TEXT}")
    else:
        content += f"\n\n{OPTIONAL_NAV_SECTION}\n\n{OPTIONAL_NAV_TEXT}\n"

    overview_path.write_text(content, encoding="utf-8")



def write_templates(
    output_dir: Path,
    skill_dir: Path,
    file_map: dict[str, str],
    doc_name: str,
    overwrite: bool,
) -> None:
    """将一组模板批量写入目标目录。"""
    for file_name, template_rel in file_map.items():
        template_path = skill_dir / template_rel
        ensure_file(output_dir / file_name, render_template(template_path, doc_name), overwrite)



def main() -> int:
    parser = argparse.ArgumentParser(description="初始化知识库骨架")
    parser.add_argument("--name", required=True, help="知识库文档名，例如 战斗头顶条")
    parser.add_argument(
        "--doc-root",
        default=".doc",
        help="知识库根目录，默认 .doc",
    )
    parser.add_argument(
        "--with-optional",
        action="store_true",
        help="同时初始化按需文档模板（执行链路.md、流程拆解.md）",
    )
    parser.add_argument(
        "--overwrite",
        action="store_true",
        help="覆盖已存在文件",
    )
    args = parser.parse_args()

    skill_dir = Path(__file__).resolve().parents[1]
    output_dir = Path(args.doc_root) / args.name
    graph_dir = output_dir / "图示"

    output_dir.mkdir(parents=True, exist_ok=True)
    graph_dir.mkdir(parents=True, exist_ok=True)

    write_templates(output_dir, skill_dir, CORE_ROOT_FILES, args.name, args.overwrite)
    if args.with_optional:
        write_templates(output_dir, skill_dir, OPTIONAL_ROOT_FILES, args.name, args.overwrite)
        ensure_optional_nav(output_dir / "概览.md")
    write_templates(graph_dir, skill_dir, GRAPH_FILES, args.name, args.overwrite)

    print(f"[AI]-[doc-kb]: initialized {output_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
