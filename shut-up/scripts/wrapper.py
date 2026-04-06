#!/usr/bin/env python3
from __future__ import annotations

import argparse
import sys
from pathlib import Path

# 默认补充加载的参考文件，覆盖常见改写判断所需规则。
DEFAULT_REFERENCES = [
    "operation-manual.md",
    "structures.md",
    "phrases-zh.md",
    "phrases-en.md",
    "severity.md",
    "scene-guardrails.md",
    "boundary-cases.md",
    "examples.md",
]


def read_text(path: Path) -> str:
    """读取 UTF-8 文本。"""
    return path.read_text(encoding="utf-8")


def list_reference_files(skill_dir: Path) -> list[str]:
    """返回可用参考文件名，按名称排序，便于外部选择性拼装。"""
    refs_dir = skill_dir / "references"
    if not refs_dir.exists():
        return []
    return sorted(p.name for p in refs_dir.glob("*.md") if p.is_file())


def resolve_references(skill_dir: Path, mode: str, selected_refs: list[str] | None) -> list[Path]:
    """根据模式和显式选择，决定要拼装的 references 文件集合。"""
    refs_dir = skill_dir / "references"
    if not refs_dir.exists():
        return []

    if selected_refs:
        ref_names = selected_refs
    elif mode == "full":
        ref_names = DEFAULT_REFERENCES
    else:
        ref_names = []

    resolved: list[Path] = []
    for name in ref_names:
        path = refs_dir / name
        if not path.exists():
            available = ", ".join(list_reference_files(skill_dir)) or "<none>"
            raise FileNotFoundError(f"Unknown reference: {name}. Available references: {available}")
        resolved.append(path)
    return resolved


def build_prompt(skill_dir: Path, mode: str, selected_refs: list[str] | None) -> str:
    """拼装核心规则与可选 references，输出给外部 agent 或脚本使用。"""
    parts = [read_text(skill_dir / "SKILL.md").rstrip()]

    for path in resolve_references(skill_dir, mode, selected_refs):
        parts.append(f"\n\n<!-- BEGIN REFERENCE: {path.name} -->\n")
        parts.append(read_text(path).rstrip())
        parts.append(f"\n<!-- END REFERENCE: {path.name} -->")

    return "\n".join(parts).rstrip() + "\n"


def parse_args() -> argparse.Namespace:
    """解析命令行参数。"""
    parser = argparse.ArgumentParser(
        description="Build the prompt bundle for the shut-up skill."
    )
    parser.add_argument(
        "--mode",
        choices=["core", "full"],
        default="core",
        help="core 只输出 SKILL.md；full 会附带默认 references。",
    )
    parser.add_argument(
        "--ref",
        dest="refs",
        action="append",
        default=None,
        help="显式附加某个 reference 文件，可重复传入。",
    )
    parser.add_argument(
        "--list-refs",
        action="store_true",
        help="列出可用 references 后退出。",
    )
    return parser.parse_args()


def main() -> int:
    """CLI 入口：输出可直接塞给模型的 prompt bundle。"""
    skill_dir = Path(__file__).resolve().parents[1]
    args = parse_args()

    if args.list_refs:
        for name in list_reference_files(skill_dir):
            print(name)
        return 0

    try:
        sys.stdout.write(build_prompt(skill_dir, args.mode, args.refs))
    except FileNotFoundError as exc:
        print(str(exc), file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
