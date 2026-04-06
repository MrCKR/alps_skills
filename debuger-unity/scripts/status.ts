/**
 * 查询当前 Unity 项目的 agent 接入包状态与队列统计。
 *
 * 输出 agent 接入包心跳、Unity 侧心跳、SDK 安装信息，
 * 以及各方向队列（inbox/processing/done/failed）的文件数量统计。
 *
 * 用法：node --experimental-strip-types scripts/status.ts --project /path/to/project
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
  const agentHeartbeat = await readJsonFile<Record<string, unknown>>(paths.agentHeartbeatPath);
  const unityHeartbeat = await readJsonFile<Record<string, unknown>>(paths.unityHeartbeatPath);
  const sdkSentinel    = await readJsonFile<Record<string, unknown>>(paths.sdkSentinelPath);
  const activeSession  = await readJsonFile<Record<string, unknown>>(paths.activeSessionPath);

  console.log(JSON.stringify({
    ok: true,
    projectRoot: project.projectRoot,
    agent: {
      heartbeat: agentHeartbeat,
      session: activeSession
        ? { sessionId: activeSession.sessionId, status: activeSession.status, instanceId: activeSession.instanceId }
        : undefined
    },
    unity: {
      heartbeat: unityHeartbeat
    },
    sdk: sdkSentinel,
    queues: {
      unity2skill: await summarizeQueue(paths.unityToSkill),
      skill2unity: await summarizeQueue(paths.skillToUnity)
    }
  }, null, 2));
}

/** 统计队列各子目录的文件数量。 */
async function summarizeQueue(rootDir: string) {
  return {
    inbox:      await countFiles(path.join(rootDir, "inbox")),
    processing: await countFiles(path.join(rootDir, "processing")),
    done:       await countFiles(path.join(rootDir, "done")),
    failed:     await countFiles(path.join(rootDir, "failed"))
  };
}

async function countFiles(dirPath: string): Promise<number> {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    return entries.filter((e) => e.isFile()).length;
  } catch {
    return 0;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
