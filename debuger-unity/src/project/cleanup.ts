/**
 * 运行时状态清理工具。
 *
 * 清理 .ai-debug 目录中的运行时状态：
 *   - bus 双向队列（inbox / processing / done / failed）
 *   - runtime 动态文件（转发策略、心跳文件、当前任务状态）
 *
 * 不清理：specs/、plans/、artifacts/、active-session.json
 */

import fs from "node:fs/promises";
import path from "node:path";
import { getAiDebugPaths } from "./detect.ts";

/**
 * 清理指定 Unity 项目的 .ai-debug 运行时状态。
 *
 * 在 connect 前调用（清除上次 session 残留），以及 disconnect 后调用（清除本次 session 产物）。
 */
export async function cleanupAiDebug(projectRoot: string): Promise<void> {
  const paths = getAiDebugPaths(projectRoot);

  // 清空 bus 双向队列的四个子目录
  const queueRoots = [paths.unityToSkill, paths.skillToUnity];
  const subDirs = ["inbox", "processing", "done", "failed"];
  await Promise.all(
    queueRoots.flatMap((root) =>
      subDirs.map((sub) => clearDir(path.join(root, sub)))
    )
  );

  // 删除 runtime 动态文件（不碰 active-session.json）
  const runtimeFiles = [
    path.join(paths.runtimeRoot, "forward-policy.json"),
    path.join(paths.runtimeRoot, "unity-heartbeat.json"),
    path.join(paths.runtimeRoot, "agent-heartbeat.json"),
    path.join(paths.runtimeRoot, "current-task.json"),
  ];
  await Promise.all(runtimeFiles.map((f) => fs.rm(f, { force: true })));

  // 清空序号计数器目录（sequences/ 内文件可无限积累，连接切换时顺带清理）
  await clearDir(path.join(paths.runtimeRoot, "sequences"));
}

/** 清空目录内所有条目，保留目录本身。目录不存在时静默跳过。 */
async function clearDir(dirPath: string): Promise<void> {
  const entries = await fs.readdir(dirPath, { withFileTypes: true }).catch(() => []);
  await Promise.all(
    entries.map((entry) =>
      fs.rm(path.join(dirPath, entry.name), { recursive: true, force: true })
    )
  );
}
