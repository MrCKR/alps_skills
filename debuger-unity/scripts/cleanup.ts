/**
 * 清理 .ai-debug 运行时状态的 CLI 脚本。
 *
 * 清理内容：bus 双向队列（双方向 inbox/processing/done/failed）+ runtime 动态文件。
 * 不动：specs/、plans/、artifacts/、active-session.json。
 *
 * 调用时机：
 *   - connect 前（清除上次 session 残留，防止脏消息/命令污染新 session）
 *   - disconnect 后（清除本次 session 产物）
 *
 * 用法：
 *   node --experimental-strip-types scripts/cleanup.ts --project /path/to/project
 */

import { findUnityProjectRoot } from "../src/project/detect.ts";
import { getStringFlag, parseArgs } from "../src/cli/args.ts";
import { cleanupAiDebug } from "../src/project/cleanup.ts";

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const target = getStringFlag(args, "project", process.cwd())!;

  const project = await findUnityProjectRoot(target);
  if (!project.isUnityProject) {
    throw new Error(`Not a Unity project: ${target}`);
  }

  await cleanupAiDebug(project.projectRoot);
  console.log(JSON.stringify({ ok: true, projectRoot: project.projectRoot }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
