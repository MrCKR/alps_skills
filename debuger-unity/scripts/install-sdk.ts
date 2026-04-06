/**
 * 将 Unity AI Debug SDK 安装到目标 Unity 项目。
 *
 * 以 embedded package 方式将 sdk/unity 目录复制到
 * Packages/com.debuger-unity，并写入 .ai-debug/sdk-version.json 安装记录。
 * 目标目录已存在时会先删除再复制，确保内容完整替换。
 *
 * 用法：node --experimental-strip-types scripts/install-sdk.ts --project /path/to/project
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureAiDebugLayout } from "../src/project/bus.ts";
import { getStringFlag, parseArgs } from "../src/cli/args.ts";
import { copyDirectory, writeJsonAtomic } from "../src/project/fs.ts";
import { findUnityProjectRoot } from "../src/project/detect.ts";

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const target = getStringFlag(args, "project", process.cwd())!;
  const project = await findUnityProjectRoot(target);
  if (!project.isUnityProject) {
    throw new Error(`Not a Unity project: ${target}`);
  }

  // 定位 skill 目录下的 sdk/unity 源目录
  const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const sourcePackageRoot = path.join(skillRoot, "sdk", "unity");
  const targetPackageRoot = path.join(project.projectRoot, "Packages", "com.debuger-unity");
  const aiDebugPaths = await ensureAiDebugLayout(project.projectRoot);

  await copyDirectory(sourcePackageRoot, targetPackageRoot);

  // 写入安装标记文件，记录版本与来源信息
  await writeJsonAtomic(aiDebugPaths.sdkSentinelPath, {
    sdkVersion: "0.1.0",
    protocolVersion: "0.1.0",
    installedAt: new Date().toISOString(),
    targetPackageRoot,
    sourcePackageRoot
  });

  console.log(JSON.stringify({
    ok: true,
    projectRoot: project.projectRoot,
    installedTo: targetPackageRoot,
    sentinel: aiDebugPaths.sdkSentinelPath
  }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
