/**
 * 检测当前目录（或其祖先）是否为 Unity 项目。
 *
 * 输出 JSON 包含 ok、projectRoot、projectVersion 等字段。
 * 非 Unity 项目时以非零退出码退出。
 *
 * 用法：node --experimental-strip-types scripts/detect-unity.ts --project /path/to/project
 */

import fs from "node:fs/promises";
import { getStringFlag, parseArgs } from "../src/cli/args.ts";
import { findUnityProjectRoot } from "../src/project/detect.ts";

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const target = getStringFlag(args, "project", process.cwd())!;
  const project = await findUnityProjectRoot(target);

  let projectVersion: string | undefined;
  if (project.isUnityProject) {
    try {
      projectVersion = (await fs.readFile(project.projectVersionPath, "utf8")).trim();
    } catch {
      projectVersion = undefined;
    }
  }

  console.log(JSON.stringify({
    ok: project.isUnityProject,
    projectRoot: project.projectRoot,
    projectVersion,
    paths: project
  }, null, 2));

  if (!project.isUnityProject) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
