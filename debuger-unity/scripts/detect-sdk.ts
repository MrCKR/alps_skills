/**
 * 检测 Unity 项目中是否已安装 AI Debug SDK。
 *
 * 检查 Packages/com.debuger-unity 目录及关键 C# 文件是否存在，
 * 同时读取 .ai-debug/sdk-version.json 中的安装元数据。
 * SDK 未安装时以非零退出码退出，供调用方判断是否需要执行安装。
 *
 * 用法：node --experimental-strip-types scripts/detect-sdk.ts --project /path/to/project
 */

import fs from "node:fs/promises";
import path from "node:path";
import { getStringFlag, parseArgs } from "../src/cli/args.ts";
import { readJsonFile } from "../src/project/fs.ts";
import { findUnityProjectRoot, getAiDebugPaths } from "../src/project/detect.ts";

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const target = getStringFlag(args, "project", process.cwd())!;
  const project = await findUnityProjectRoot(target);
  if (!project.isUnityProject) {
    throw new Error(`Not a Unity project: ${target}`);
  }

  const paths = getAiDebugPaths(project.projectRoot);
  const packageRoot = path.join(project.projectRoot, "Packages", "com.debuger-unity");
  const packageJsonPath = path.join(packageRoot, "package.json");
  const sentinel = await readJsonFile<Record<string, unknown>>(paths.sdkSentinelPath);
  const packageJson = await readJsonFile<Record<string, unknown>>(packageJsonPath);

  // 检查所有关键 C# 文件是否存在
  const runtimeFiles = [
    path.join(packageRoot, "Runtime", "AIDebug.cs"),
    path.join(packageRoot, "Runtime", "AIEventWriter.cs"),
    path.join(packageRoot, "Editor", "AICommandConsumer.cs"),
    path.join(packageRoot, "Editor", "AIHeartbeat.cs")
  ];

  const fileChecks = await Promise.all(runtimeFiles.map(async (filePath) => {
    try {
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }));

  const installed = Boolean(packageJson) && fileChecks.every(Boolean);

  console.log(JSON.stringify({
    ok: installed,
    projectRoot: project.projectRoot,
    packageRoot,
    packageJson,
    sentinel,
    filesPresent: Object.fromEntries(runtimeFiles.map((filePath, index) => [filePath, fileChecks[index]]))
  }, null, 2));

  if (!installed) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
