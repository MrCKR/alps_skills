/**
 * 写入 session 级消息转发策略，覆盖项目默认。
 *
 * 写入路径：.ai-debug/runtime/forward-policy.json
 * Unity 侧 AIForwardPolicy 在 1 秒内自动读取新策略，无需重启。
 *
 * 策略仅影响本次连接会话；断开连接后可用 reset-forward-policy.ts 清除。
 *
 * 用法（传入完整 JSON）：
 *   node --experimental-strip-types scripts/write-forward-policy.ts \
 *     --project /path --policy '{"version":"1","defaultAction":"deny","rules":[...]}'
 *
 * 用法（传入文件）：
 *   node --experimental-strip-types scripts/write-forward-policy.ts \
 *     --project /path --policy-file ./my-policy.json
 */

import fs from "node:fs/promises";
import path from "node:path";
import { getStringFlag, parseArgs } from "../src/cli/args.ts";
import { findUnityProjectRoot, getAiDebugPaths } from "../src/project/detect.ts";
import { writeJsonAtomic } from "../src/project/fs.ts";

async function main(): Promise<void> {
  const args    = parseArgs(process.argv.slice(2));
  const target  = getStringFlag(args, "project", process.cwd())!;
  const project = await findUnityProjectRoot(target);

  if (!project.isUnityProject) {
    throw new Error(`Not a Unity project: ${target}`);
  }

  const policy = await loadPolicy(args);

  // 验证基本结构
  if (!policy || typeof policy !== "object") {
    throw new Error("Policy must be a JSON object");
  }
  if (!("defaultAction" in policy)) {
    throw new Error("Policy must have a 'defaultAction' field (allow|deny)");
  }

  const paths       = getAiDebugPaths(project.projectRoot);
  const runtimePath = path.join(path.dirname(paths.agentHeartbeatPath), "forward-policy.json");

  await writeJsonAtomic(runtimePath, policy);

  console.log(JSON.stringify({
    ok: true,
    path: runtimePath,
    policy
  }, null, 2));
}

async function loadPolicy(args: ReturnType<typeof parseArgs>): Promise<unknown> {
  // 优先从文件读取
  const policyFile = getStringFlag(args, "policy-file");
  if (policyFile) {
    const raw = await fs.readFile(policyFile, "utf8");
    return JSON.parse(raw);
  }

  // 其次从内联 JSON 读取
  const policyJson = getStringFlag(args, "policy");
  if (policyJson) {
    return JSON.parse(policyJson);
  }

  throw new Error("Must provide --policy '<json>' or --policy-file <path>");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
