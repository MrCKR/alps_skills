/**
 * 向文件总线写入一条命令消息（skill -> unity 方向）。
 *
 * 支持通过 --type 指定命令类型，--payload / --payload-file 指定 payload，
 * --correlation-id 关联任务链。消息写入 skill2unity/inbox 后由 AICommandConsumer 消费。
 *
 * 用法：
 *   node --experimental-strip-types scripts/enqueue-command.ts \
 *     --project /path --type ping --correlation-id plan-001
 */

import fs from "node:fs/promises";
import { ensureAiDebugLayout } from "../src/project/bus.ts";
import { getStringFlag, parseArgs, requireStringFlag } from "../src/cli/args.ts";
import { FileQueueTransport } from "../src/transport/file-queue.ts";
import { createInstanceId } from "../src/protocol/ids.ts";
import { createEnvelope } from "../src/protocol/protocol.ts";
import { findUnityProjectRoot } from "../src/project/detect.ts";
import { readActiveSession } from "../src/project/connection.ts";

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const target = getStringFlag(args, "project", process.cwd())!;
  const commandType = requireStringFlag(args, "type");
  const project = await findUnityProjectRoot(target);
  if (!project.isUnityProject) {
    throw new Error(`Not a Unity project: ${target}`);
  }

  const paths = await ensureAiDebugLayout(project.projectRoot);

  // 校验当前会话，无活跃连接则拒绝发送
  const activeSession = await readActiveSession(project.projectRoot);
  if (!activeSession || activeSession.status !== "connected") {
    throw new Error(
      `无活跃连接，无法发送命令。当前状态：${activeSession?.status ?? "无会话"}。请先建立连接。`
    );
  }
  const sessionId = activeSession.sessionId;
  const instanceId = getStringFlag(args, "instance-id", createInstanceId("skill"))!;
  const correlationId = getStringFlag(args, "correlation-id");
  const causationId = getStringFlag(args, "causation-id");
  const priority = getStringFlag(args, "priority", "normal") as "low" | "normal" | "high";
  const payload = await loadPayload(args);

  const message = createEnvelope({
    kind: "command",
    type: commandType,
    priority,
    correlationId,
    causationId,
    sessionId,
    source: {
      role: "skill",
      instanceId,
      transport: "file-queue"
    },
    payload
  });

  const transport = new FileQueueTransport({ rootDir: paths.skillToUnity });
  const receipt = await transport.send(message);
  await transport.stop();

  console.log(JSON.stringify({ ok: true, path: receipt.path, message }, null, 2));
}

/** 从 --payload-file 或 --payload 参数读取 payload，两者都未指定时返回空对象。 */
async function loadPayload(args: ReturnType<typeof parseArgs>): Promise<Record<string, unknown>> {
  const payloadFile = getStringFlag(args, "payload-file");
  if (payloadFile) {
    const content = await fs.readFile(payloadFile, "utf8");
    return JSON.parse(content) as Record<string, unknown>;
  }

  const payloadString = getStringFlag(args, "payload");
  if (payloadString) {
    return JSON.parse(payloadString) as Record<string, unknown>;
  }

  return {};
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
