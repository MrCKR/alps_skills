/**
 * 连接会话管理。
 *
 * 通过 active-session.json 实现单连接独占：
 *   - connect 时写入会话信息（含唯一 sessionId）
 *   - 其他 agent 实例检测到存活的会话时拒绝连接
 *   - disconnect 或进程退出时释放会话
 *   - 会话心跳过期或 pid 不存在时视为已失效，可被接管
 */

import path from "node:path";
import { isProcessAlive, readJsonFile, writeJsonAtomic } from "./fs.ts";
import { getAiDebugPaths } from "./detect.ts";
import { nowIso } from "../protocol/protocol.ts";
import { cleanupAiDebug } from "./cleanup.ts";

/** 活跃会话的完整描述。 */
export interface ActiveSession {
  /** 本次连接的唯一标识，格式：sess-{uuid}。 */
  sessionId: string;
  /** agent 实例标识，格式：{agentType}-{hostname}-{pid}。 */
  instanceId: string;
  /** agent 类型，如 "pi"。 */
  agentType: string;
  /** 持有会话的进程 PID。 */
  pid: number;
  /** 绑定的 Unity 项目根目录。 */
  projectRoot: string;
  /** 会话建立时间（ISO 8601 UTC）。 */
  connectedAt: string;
  /** 最后一次心跳时间（ISO 8601 UTC）。超过 heartbeatIntervalMs × 3 视为失效。 */
  lastHeartbeatAt: string;
  /** 心跳写入间隔（毫秒）。 */
  heartbeatIntervalMs: number;
  /**
   * 会话状态。
   *   connected   — transport 轮询中，正在接收消息
   *   suspended   — 会话保留（令牌/pid 仍有效），transport 已停，等待恢复
   *   disconnected — 会话已显式释放，下次连接需重新声明
   */
  status: "connected" | "suspended" | "disconnected";
}

/** 检查结果：可以连接 / 被占用 / 强制接管。 */
export type ClaimCheckResult =
  | { ok: true; reason: "free" }
  | { ok: true; reason: "stale"; previous: ActiveSession }
  | { ok: false; reason: "occupied"; session: ActiveSession };

/**
 * 检查当前项目是否可以建立新会话。
 *
 * 返回 ok=true 表示可以连接（空闲或对方已失效）；
 * 返回 ok=false 表示有存活的其他会话在占用。
 */
export async function checkClaim(projectRoot: string): Promise<ClaimCheckResult> {
  const session = await readActiveSession(projectRoot);
  if (!session || session.status === "disconnected") {
    return { ok: true, reason: "free" };
  }
  if (!isSessionAlive(session)) {
    return { ok: true, reason: "stale", previous: session };
  }
  return { ok: false, reason: "occupied", session };
}

/**
 * 写入新会话，声明对当前项目的独占连接。
 *
 * 调用前应先通过 checkClaim 确认可以连接，或传入 force=true 强制接管。
 * 连接前自动执行全量清理（双向队列 + runtime 动态文件），防止上一个 session 残留状态干扰新连接。
 */
export async function claimSession(
  projectRoot: string,
  agentType: string,
  instanceId: string,
  heartbeatIntervalMs = 5000
): Promise<ActiveSession> {
  // 连接前清理运行时状态，避免上次 session 残留干扰
  await cleanupAiDebug(projectRoot);
  const now = nowIso();
  const session: ActiveSession = {
    sessionId: `sess-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
    instanceId,
    agentType,
    pid: process.pid,
    projectRoot,
    connectedAt: now,
    lastHeartbeatAt: now,
    heartbeatIntervalMs,
    status: "connected"
  };
  await writeSession(projectRoot, session);
  return session;
}

/**
 * 释放会话，将状态更新为 disconnected。
 *
 * 只有持有者（sessionId 匹配）才能释放；其他实例无法覆盖释放。
 * 释放后自动执行全量清理，移除本次 session 的玩蔬产物。
 */
export async function releaseSession(
  projectRoot: string,
  sessionId: string
): Promise<void> {
  const current = await readActiveSession(projectRoot);
  if (!current || current.sessionId !== sessionId) return;
  await writeSession(projectRoot, { ...current, status: "disconnected" });
  // 释放后清理本次 session 产物
  await cleanupAiDebug(projectRoot);
}

/**
 * 更新会话心跳时间。
 *
 * 应在 agent 接入包的心跳定时器中定期调用，防止会话被误判为失效。
 */
export async function renewHeartbeat(
  projectRoot: string,
  sessionId: string
): Promise<void> {
  const current = await readActiveSession(projectRoot);
  if (!current || current.sessionId !== sessionId) return;
  await writeSession(projectRoot, { ...current, lastHeartbeatAt: nowIso() });
}

/**
 * 判断会话是否仍然存活。
 *
 * 两个条件均满足才视为存活：
 *   1. 持有进程的 PID 存在
 *   2. 最后心跳时间在有效期内（heartbeatIntervalMs × 3）
 */
export function isSessionAlive(session: ActiveSession): boolean {
  if (!isProcessAlive(session.pid)) return false;
  const elapsed = Date.now() - new Date(session.lastHeartbeatAt).getTime();
  return elapsed < session.heartbeatIntervalMs * 3;
}

/** 读取当前项目的活跃会话，不存在或解析失败时返回 undefined。 */
export async function readActiveSession(
  projectRoot: string
): Promise<ActiveSession | undefined> {
  const paths = getAiDebugPaths(projectRoot);
  return readJsonFile<ActiveSession>(paths.activeSessionPath);
}

/**
 * 暂停会话：停止 transport 轮询，保留会话声明。
 *
 * 对话切换时调用，不释放会话令牌。
 * session_start(reason=resume) 时可通过 resumeSession 自动恢复。
 */
export async function suspendSession(
  projectRoot: string,
  sessionId: string
): Promise<void> {
  const current = await readActiveSession(projectRoot);
  if (!current || current.sessionId !== sessionId) return;
  await writeSession(projectRoot, { ...current, status: "suspended" });
}

/**
 * 恢复会话：将状态从 suspended 更新为 connected。
 *
 * 对话切回时调用。只有 sessionId 匹配且状态为 suspended 时才生效。
 */
export async function resumeSession(
  projectRoot: string,
  sessionId: string
): Promise<ActiveSession | undefined> {
  const current = await readActiveSession(projectRoot);
  if (!current || current.sessionId !== sessionId || current.status !== "suspended") {
    return undefined;
  }
  const updated: ActiveSession = { ...current, status: "connected", lastHeartbeatAt: nowIso() };
  await writeSession(projectRoot, updated);
  return updated;
}

/** 写入会话文件的内部函数。 */
async function writeSession(projectRoot: string, session: ActiveSession): Promise<void> {
  const paths = getAiDebugPaths(projectRoot);
  await writeJsonAtomic(paths.activeSessionPath, session);
}
