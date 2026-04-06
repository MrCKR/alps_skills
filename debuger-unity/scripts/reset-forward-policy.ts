/**
 * 清除 session 级消息转发策略，回退到项目默认策略。
 *
 * 删除 .ai-debug/runtime/forward-policy.json。
 * 删除后 AIForwardPolicy 在 1 秒内自动回退到 specs/forward-policy.json，
 * 若 specs 也不存在则使用内置默认。
 *
 * 用法：
 *   node --experimental-strip-types scripts/reset-forward-policy.ts --project /path/to/project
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

  let existed = false;
  try {
    await fs.unlink(runtimePath);
    existed = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }

  console.log(JSON.stringify({
    ok: true,
    deleted: existed,
    path: runtimePath,
    message: existed
      ? "Session policy cleared. Will fall back to specs/forward-policy.json or builtin default."
      : "No session policy file found, nothing to reset."
  }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
