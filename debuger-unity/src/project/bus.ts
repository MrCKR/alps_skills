/**
 * .ai-debug 目录初始化工具。
 *
 * 统一创建文件总线所需的目录结构，
 * 脚本和 agent 接入包初次运行时调用。
 */

import path from "node:path";
import { ensureDir } from "./fs.ts";
import { getAiDebugPaths } from "./detect.ts";

/**
 * 初始化 .ai-debug 目录结构。
 *
 * 包含两个方向的消息队列（unity2skill、skill2unity），
 * 每个队列包含 inbox / processing / done / failed 四个子目录，
 * 以及 runtime 和 artifacts 目录。
 * 目录已存在时不会覆盖内容。
 */
export async function ensureAiDebugLayout(projectRoot: string): Promise<ReturnType<typeof getAiDebugPaths>> {
  const paths = getAiDebugPaths(projectRoot);
  const queueRoots = [paths.unityToSkill, paths.skillToUnity];

  await Promise.all([
    ensureDir(paths.root),
    ensureDir(paths.runtimeRoot),
    ensureDir(paths.artifactsRoot),
    ensureDir(paths.logsRoot),
    ensureDir(paths.specsRoot),
    ensureDir(paths.plansRoot),
    ...queueRoots.flatMap((root) => [
      ensureDir(path.join(root, "inbox")),
      ensureDir(path.join(root, "processing")),
      ensureDir(path.join(root, "done")),
      ensureDir(path.join(root, "failed"))
    ])
  ]);

  return paths;
}
