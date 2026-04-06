/**
 * CLI 参数解析工具。
 *
 * 提供轻量的命令行参数解析能力，
 * 支持 --key value、--flag（布尔）和重复参数（多次出现的 --key 收集为数组）。
 * 不依赖外部库，减少安装步骤。
 */

/** 解析后的参数结构。 */
export interface ParsedArgs {
  /** 具名参数，值可为字符串、布尔或字符串数组（重复参数场景）。 */
  flags: Record<string, string | boolean | string[]>;
  /** 无名位置参数列表。 */
  positionals: string[];
}

/**
 * 解析 argv 中的命令行参数。
 *
 * 支持：
 * - `--key value`：普通具名参数
 * - `--flag`：布尔参数（后跟 `--` 开头时不消耗下一个 token）
 * - 重复 `--key`：自动合并为数组
 */
export function parseArgs(argv: string[]): ParsedArgs {
  const flags: Record<string, string | boolean | string[]> = {};
  const positionals: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }

    const key = token.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) {
      flags[key] = true;
      continue;
    }

    const current = flags[key];
    if (current === undefined) {
      flags[key] = next;
    } else if (Array.isArray(current)) {
      current.push(next);
    } else {
      flags[key] = [String(current), next];
    }
    index += 1;
  }

  return { flags, positionals };
}

/**
 * 获取字符串参数值。
 *
 * 重复参数时取最后一个值；参数不存在时返回 fallback。
 */
export function getStringFlag(args: ParsedArgs, key: string, fallback?: string): string | undefined {
  const value = args.flags[key];
  if (Array.isArray(value)) {
    return value.at(-1);
  }
  if (typeof value === "string") {
    return value;
  }
  return fallback;
}

/**
 * 获取可重复的字符串参数数组。
 *
 * 参数不存在时返回空数组。
 */
export function getStringArrayFlag(args: ParsedArgs, key: string): string[] {
  const value = args.flags[key];
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === "string") {
    return [value];
  }
  return [];
}

/**
 * 获取必填字符串参数。
 *
 * 参数不存在时抛出错误，脚本快速失败，避免空值传播。
 */
export function requireStringFlag(args: ParsedArgs, key: string): string {
  const value = getStringFlag(args, key);
  if (!value) {
    throw new Error(`Missing required flag --${key}`);
  }
  return value;
}
