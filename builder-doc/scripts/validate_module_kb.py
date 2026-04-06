#!/usr/bin/env python3
from __future__ import annotations

import argparse
import re
from pathlib import Path


LEGACY_FILE_MAP = {
    "上下文.md": "当前实现.md",
    "原始需求.md": "需求记录.md",
    "图示/代码流程图.md": "图示/关键链路图.md",
    "图示/时序图.md": "图示/关键链路图.md",
}

FLOWCHART_HEADER_RE = re.compile(r"^(?:flowchart|graph)\s+(?:TB|TD|BT|RL|LR)\b")
FLOWCHART_ARROW_TOKENS = ("-->", "---", "-.->", "==>", "--o", "--x", "<--", "<---", "<==")
FLOWCHART_ALLOWED_PREFIXES = (
    "subgraph ",
    "direction ",
    "classDef ",
    "class ",
    "style ",
    "linkStyle ",
    "click ",
)
FLOWCHART_STANDALONE_NODE_RE = re.compile(
    r'^[A-Za-z0-9_\-]+(?:\[[^\[\]]+\]|\([^()]+\)|\{[^{}]+\}|"[^"]+"|\([^)]+\))?$'
)

SEQUENCE_ARROW_TOKENS = ("->", "-->", "->>", "-->>", "-x", "--x", "-)", "--)", "<<->>")
SEQUENCE_ALLOWED_PREFIXES = (
    "participant ",
    "actor ",
    "autonumber",
    "title ",
    "Note ",
    "rect ",
    "activate ",
    "deactivate ",
    "destroy ",
    "create ",
    "box ",
    "link ",
    "links ",
    "alt ",
    "else",
    "opt ",
    "loop ",
    "par ",
    "and",
    "critical ",
    "option ",
    "break ",
    "end",
)

STATE_TRANSITION_TOKENS = ("-->", "<--")
STATE_ALLOWED_PREFIXES = ("state ", "note ", "direction ")


def check_structure(base_dir: Path, issues: list[str], warnings: list[str]) -> None:
    """做增量友好的结构提醒，并阻止使用已废弃文件名。"""
    if not any(base_dir.rglob("*.md")):
        warnings.append("知识库目录下还没有 markdown 文件")

    if not (base_dir / "概览.md").exists():
        warnings.append("建议补充文件: 概览.md")
    if not (base_dir / "当前实现.md").exists():
        warnings.append("建议补充文件: 当前实现.md")
    if not (base_dir / "需求记录.md").exists():
        warnings.append("建议补充文件: 需求记录.md")
    if not (base_dir / "关键决策.md").exists():
        warnings.append("建议补充文件: 关键决策.md")
    if not (base_dir / "注意事项.md").exists():
        warnings.append("建议补充文件: 注意事项.md")

    for legacy_name, canonical_name in LEGACY_FILE_MAP.items():
        if (base_dir / legacy_name).exists():
            issues.append(f"检测到过时文件名: {legacy_name}，请改用 {canonical_name}")



def check_overview(base_dir: Path, issues: list[str]) -> None:
    """检查概览页是否覆盖当前知识库里已经存在的文档。"""
    overview = base_dir / "概览.md"
    if not overview.exists():
        return

    content = overview.read_text(encoding="utf-8")

    for markdown_file in sorted(base_dir.glob("*.md")):
        if markdown_file.name == "概览.md":
            continue
        link = f"[{markdown_file.stem}](./{markdown_file.name})"
        if link not in content:
            issues.append(f"概览.md 缺少导航: {link}")

    graph_dir = base_dir / "图示"
    if not graph_dir.exists():
        return

    for graph_file in sorted(graph_dir.glob("*.md")):
        link = f"[{graph_file.stem}](./图示/{graph_file.name})"
        if link not in content:
            issues.append(f"概览.md 缺少导航: {link}")



def check_link_graph_readability(base_dir: Path, issues: list[str]) -> None:
    """对关键链路图做轻量可读性校验。"""
    graph_file = base_dir / "图示/关键链路图.md"
    if not graph_file.exists():
        return

    content = graph_file.read_text(encoding="utf-8")
    has_flowchart = "```mermaid" in content and ("flowchart" in content or "graph " in content)
    if has_flowchart and "这个节点是干嘛的" not in content and "职责" not in content and "：" not in content and ":" not in content:
        issues.append("图示/关键链路图.md 看起来没有体现节点职责说明")



def strip_mermaid_comment(line: str) -> str:
    """移除 Mermaid 行注释，避免注释内容干扰语法校验。"""
    comment_index = line.find("%%")
    if comment_index >= 0:
        return line[:comment_index].rstrip()
    return line.rstrip()



def check_balanced_symbols(line: str) -> str | None:
    """检查单行中最常见的括号与引号闭合问题。"""
    stack: list[str] = []
    pairs = {
        "]": "[",
        ")": "(",
        "}": "{",
    }
    quote: str | None = None

    for char in line:
        if char in ('"', "'"):
            if quote is None:
                quote = char
            elif quote == char:
                quote = None
            continue

        if quote is not None:
            continue

        if char in "([{":
            stack.append(char)
        elif char in pairs:
            if not stack or stack[-1] != pairs[char]:
                return f"括号不匹配: {line.strip()}"
            stack.pop()

    if quote is not None:
        return f"引号未闭合: {line.strip()}"
    if stack:
        return f"括号未闭合: {line.strip()}"
    return None



def extract_mermaid_blocks(markdown_file: Path, issues: list[str]) -> list[tuple[int, list[tuple[int, str]]]]:
    """提取 markdown 中的 Mermaid 代码块，并记录未闭合代码块。"""
    lines = markdown_file.read_text(encoding="utf-8").splitlines()
    blocks: list[tuple[int, list[tuple[int, str]]]] = []
    block_lines: list[tuple[int, str]] = []
    block_start = 0
    in_mermaid = False

    for line_no, line in enumerate(lines, start=1):
        stripped = line.strip()
        if not in_mermaid and stripped.startswith("```mermaid"):
            in_mermaid = True
            block_start = line_no
            block_lines = []
            continue

        if in_mermaid and stripped == "```":
            blocks.append((block_start, block_lines))
            in_mermaid = False
            block_lines = []
            continue

        if in_mermaid:
            block_lines.append((line_no, line))

    if in_mermaid:
        issues.append(f"第 {block_start} 行 Mermaid 代码块未闭合")

    return blocks



def get_header_line(block_lines: list[tuple[int, str]]) -> tuple[int, str] | None:
    """获取 Mermaid 代码块的首个有效头部行。"""
    for line_no, line in block_lines:
        stripped = strip_mermaid_comment(line).strip()
        if stripped:
            return line_no, stripped
    return None



def validate_flowchart(block_lines: list[tuple[int, str]], issues: list[str]) -> None:
    """校验 flowchart/graph 的基础语法，覆盖方向、连线和常见括号问题。"""
    header = get_header_line(block_lines)
    if header is None:
        issues.append("Mermaid 代码块为空")
        return

    header_line_no, header_text = header
    if not FLOWCHART_HEADER_RE.match(header_text):
        issues.append(f"第 {header_line_no} 行 flowchart 头部不合法: {header_text}")

    for line_no, raw_line in block_lines:
        stripped = strip_mermaid_comment(raw_line).strip()
        if not stripped or line_no == header_line_no:
            continue

        balance_error = check_balanced_symbols(stripped)
        if balance_error is not None:
            issues.append(f"第 {line_no} 行 {balance_error}")
            continue

        if stripped == "end":
            continue
        if stripped.startswith(FLOWCHART_ALLOWED_PREFIXES):
            continue
        if any(token in stripped for token in FLOWCHART_ARROW_TOKENS):
            continue
        if FLOWCHART_STANDALONE_NODE_RE.match(stripped):
            continue

        issues.append(f"第 {line_no} 行不像合法的 flowchart 语句: {stripped}")



def validate_sequence(block_lines: list[tuple[int, str]], issues: list[str]) -> None:
    """校验 sequenceDiagram 的基础语法，覆盖声明、消息行与控制块。"""
    header = get_header_line(block_lines)
    if header is None:
        issues.append("Mermaid 代码块为空")
        return

    header_line_no, header_text = header
    if header_text != "sequenceDiagram":
        issues.append(f"第 {header_line_no} 行 sequenceDiagram 头部不合法: {header_text}")

    has_participant_or_message = False
    control_depth = 0

    for line_no, raw_line in block_lines:
        stripped = strip_mermaid_comment(raw_line).strip()
        if not stripped or line_no == header_line_no:
            continue

        balance_error = check_balanced_symbols(stripped)
        if balance_error is not None:
            issues.append(f"第 {line_no} 行 {balance_error}")
            continue

        if stripped.startswith(("alt ", "opt ", "loop ", "par ", "critical ", "break ", "rect ", "box ")):
            control_depth += 1
            has_participant_or_message = True
            continue
        if stripped in {"else", "and", "end"} or stripped.startswith(("else ", "and ", "option ")):
            if stripped == "end":
                if control_depth == 0:
                    issues.append(f"第 {line_no} 行存在多余的 end")
                else:
                    control_depth -= 1
            has_participant_or_message = True
            continue
        if stripped.startswith(SEQUENCE_ALLOWED_PREFIXES):
            has_participant_or_message = True
            continue
        if any(token in stripped for token in SEQUENCE_ARROW_TOKENS):
            has_participant_or_message = True
            continue

        issues.append(f"第 {line_no} 行不像合法的 sequenceDiagram 语句: {stripped}")

    if control_depth != 0:
        issues.append("sequenceDiagram 存在未闭合的控制块，请检查 end")
    if not has_participant_or_message:
        issues.append("sequenceDiagram 缺少参与者或消息定义")



def validate_state(block_lines: list[tuple[int, str]], issues: list[str]) -> None:
    """校验 stateDiagram-v2 的基础语法，覆盖状态声明、迁移与块闭合。"""
    header = get_header_line(block_lines)
    if header is None:
        issues.append("Mermaid 代码块为空")
        return

    header_line_no, header_text = header
    if header_text != "stateDiagram-v2":
        issues.append(f"第 {header_line_no} 行 stateDiagram-v2 头部不合法: {header_text}")

    brace_depth = 0
    has_transition = False

    for line_no, raw_line in block_lines:
        stripped = strip_mermaid_comment(raw_line).strip()
        if not stripped or line_no == header_line_no:
            continue

        balance_error = check_balanced_symbols(stripped)
        if balance_error is not None:
            issues.append(f"第 {line_no} 行 {balance_error}")
            continue

        if stripped == "}":
            brace_depth -= 1
            if brace_depth < 0:
                issues.append(f"第 {line_no} 行存在多余的 }}")
                brace_depth = 0
            continue
        if stripped.startswith("state "):
            if stripped.endswith("{"):
                brace_depth += 1
            continue
        if stripped.startswith(STATE_ALLOWED_PREFIXES):
            continue
        if any(token in stripped for token in STATE_TRANSITION_TOKENS):
            has_transition = True
            continue

        issues.append(f"第 {line_no} 行不像合法的 stateDiagram-v2 语句: {stripped}")

    if brace_depth != 0:
        issues.append("stateDiagram-v2 存在未闭合的状态块，请检查 { 和 }")
    if not has_transition:
        issues.append("stateDiagram-v2 缺少状态迁移定义")



def validate_mermaid_blocks(base_dir: Path, issues: list[str]) -> None:
    """扫描知识库内所有 Mermaid 图，并做基础语法校验。"""
    for markdown_file in sorted(base_dir.rglob("*.md")):
        relative_path = markdown_file.relative_to(base_dir)
        mermaid_block_issues: list[str] = []
        blocks = extract_mermaid_blocks(markdown_file, mermaid_block_issues)
        for issue in mermaid_block_issues:
            issues.append(f"{relative_path} {issue}")

        for block_start, block_lines in blocks:
            header = get_header_line(block_lines)
            if header is None:
                issues.append(f"{relative_path}:{block_start} Mermaid 代码块为空")
                continue

            _, header_text = header
            block_issues: list[str] = []
            if header_text.startswith(("flowchart ", "graph ")):
                validate_flowchart(block_lines, block_issues)
            elif header_text == "sequenceDiagram":
                validate_sequence(block_lines, block_issues)
            elif header_text == "stateDiagram-v2":
                validate_state(block_lines, block_issues)
            else:
                block_issues.append(f"不支持的 Mermaid 图类型: {header_text}")

            for issue in block_issues:
                issues.append(f"{relative_path}:{block_start} {issue}")



def main() -> int:
    parser = argparse.ArgumentParser(description="校验知识库文档与 Mermaid 基础语法")
    parser.add_argument("path", help="目标知识库目录，例如 .doc/战斗系统")
    args = parser.parse_args()

    base_dir = Path(args.path)
    issues: list[str] = []
    warnings: list[str] = []

    if not base_dir.exists():
        print(f"[AI]-[doc-kb]: path not found: {base_dir}")
        return 2

    check_structure(base_dir, issues, warnings)
    check_overview(base_dir, issues)
    check_link_graph_readability(base_dir, issues)
    validate_mermaid_blocks(base_dir, issues)

    if issues:
        print("[AI]-[doc-kb]: validation failed")
        for issue in issues:
            print(f"- {issue}")
        if warnings:
            print("[AI]-[doc-kb]: warnings")
            for warning in warnings:
                print(f"- {warning}")
        return 1

    if warnings:
        print(f"[AI]-[doc-kb]: validation passed with warnings for {base_dir}")
        for warning in warnings:
            print(f"- {warning}")
        return 0

    print(f"[AI]-[doc-kb]: validation passed for {base_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
