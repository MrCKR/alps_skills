/**
 * 读取当前生效的消息转发策略。
 *
 * 依次查找：
 *   1. .ai-debug/runtime/forward-policy.json   (session 动态覆盖)
 *   2. .ai-debug/specs/forward-policy.json      (项目默认)
 *
 * 输出合并后的有效策略及其来源。
 *
 * 用法：
 *   node --experimental-strip-types scripts/read-forward-policy.ts --project /path/to/project
 */

import fs from "node:fs/promises";
import path from "node:path";
import { getStringFlag, parseArgs } from "../src/cli/args.ts";
import { findUnityProjectRoot, getAiDebugPaths } from "../src/project/detect.ts";

async function main(): Promise<void> {
  const args    = parseArgs(process.argv.slice(2));
  const target  = getStringFlag(args, "project", process.cwd())!;
  const project = await findUnityProjectRoot(target);

  if (!project.isUnityProject) {
    throw new Error(`Not a Unity project: ${target}`);
  }

  const paths       = getAiDebugPaths(project.projectRoot);
  const runtimePath = path.join(path.dirname(paths.agentHeartbeatPath), "forward-policy.json");
  const specsPath   = path.join(project.projectRoot, ".ai-debug", "specs", "forward-policy.json");

  const runtime = await tryRead(runtimePath);
  const specs   = await tryRead(specsPath);

  // 有效策略：runtime 覆盖 specs，两者都没有则显示内置默认
  const effective = runtime ?? specs ?? builtinDefault();
  const source    = runtime ? "runtime" : specs ? "specs" : "builtin-default";

  console.log(JSON.stringify({
    source,
    runtimePath:  runtime ? runtimePath : null,
    specsPath:    specs   ? specsPath   : null,
    effective
  }, null, 2));
}

async function tryRead(filePath: string): Promise<unknown | null> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** 内置默认策略，与 AIForwardPolicy.cs BuiltinDefault() 等效。 */
function builtinDefault() {
  return {
    version: "1",
    defaultAction: "allow",
    rules: [
      { channel: "log", field: "payload.level",  mode: "exact", pattern: "info",     action: "deny" },
      { channel: "log", field: "payload.level",  mode: "exact", pattern: "warning",  action: "deny" },
      { channel: "ack", field: "payload.status", mode: "exact", pattern: "accepted", action: "deny" }
    ]
  };
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
