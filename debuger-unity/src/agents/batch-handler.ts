/**
 * 通用批量消息处理器工厂。
 *
 * 封装所有 agent 接入包共用的批量处理逻辑：
 *   - heartbeat 分离与心跳文件更新
 *   - timeline 追加
 *   - 注入模式判断（根据 isIdle 和批消息最高优先级）
 *
 * agent 接入包只需实现两件事：
 *   - onInject：将消息注入 agent 对话（pi 用 sendUserMessage，其他 agent 用各自 API）
 *   - isIdle：当前 agent 是否空闲
 *
 * 消息在传入前已由 FileQueueTransport.startBatch 按 sentAt 排好序，
 * 此处不再重复排序，直接按顺序处理。
 */

import fs from "node:fs/promises";
import path from "node:path";
import { writeJsonAtomic } from "../project/fs.ts";
import type { Envelope, TransportMessageReceipt } from "../protocol/types.ts";
import type { InjectMode } from "./types.ts";

/** createBatchHandler 的配置选项。 */
export interface BatchHandlerOptions {
  /** Unity 心跳文件的写入路径（runtime/unity-heartbeat.json）。 */
  heartbeatPath: string;

  /** timeline.jsonl 所在目录（artifacts/logs/）。 */
  logsRoot: string;

  /**
   * 当前连接会话 ID。
   * 非 heartbeat 消息必须携带匹配的 sessionId 才会被处理，防止跨 session 消息污染当前对话。
   */
  sessionId: string;

  /**
   * 查询 agent 当前是否空闲。
   * 空闲时注入模式为 direct；忙碌时根据消息优先级决定 steer / followUp。
   */
  isIdle: () => boolean;

  /**
   * 将消息注入 agent 对话的 agent 专属实现。
   *
   * messages 为已按 sentAt 排序的非 heartbeat 消息列表（由调用方决定如何格式化与合并）。
   * mode 由通用层根据 isIdle() 和消息优先级计算得出，agent 直接使用。
   */
  onInject: (messages: Envelope[], mode: InjectMode) => Promise<void>;
}

/**
 * 创建可传入 FileQueueTransport.startBatch 的批量消息处理函数。
 *
 * 返回的函数每次被调用时处理一批消息：
 *   1. 分离 heartbeat，更新心跳文件（只保留最新一条）
 *   2. 非 heartbeat 消息追加到 timeline.jsonl
 *   3. 根据 isIdle() 和批最高优先级决定注入模式
 *   4. 调用 onInject(messages, mode)，由 agent 负责格式化与注入
 */
export function createBatchHandler(
  options: BatchHandlerOptions
): (receipts: TransportMessageReceipt[]) => Promise<void> {
  return async (receipts: TransportMessageReceipt[]): Promise<void> => {
    if (receipts.length === 0) return;

    const { heartbeatPath, logsRoot, sessionId, isIdle, onInject } = options;

    // 分离 heartbeat 与需注入的消息
    const heartbeats: Envelope[] = [];
    const allNonHeartbeat: Envelope[] = [];

    for (const r of receipts) {
      if (r.message.type === "heartbeat") {
        heartbeats.push(r.message);
      } else {
        allNonHeartbeat.push(r.message);
      }
    }

    // 只保留最新一条 heartbeat，写入心跳文件（heartbeat 豁免 sessionId 检查）
    if (heartbeats.length > 0) {
      await writeJsonAtomic(heartbeatPath, heartbeats[heartbeats.length - 1]!);
    }

    // 非 heartbeat 消息必须携带匹配的 sessionId 才注入对话
    const toInject = allNonHeartbeat.filter((m) => {
      if (m.sessionId !== sessionId) {
        console.warn(
          `[debuger-unity] 丢弃 sessionId 不匹配的消息：` +
          `messageId=${m.messageId} type=${m.type} ` +
          `got=${m.sessionId ?? "(无)"} expected=${sessionId}`
        );
        return false;
      }
      return true;
    });

    if (toInject.length === 0) return;

    // 追加到 timeline（按传入顺序，transport 已保证 sentAt 有序）
    await appendTimeline(logsRoot, toInject);

    // 计算注入模式：有任意 high 则用 high 优先级对应的模式
    const hasHigh = toInject.some((m) => m.priority === "high");
    const mode    = resolveInjectMode(isIdle(), hasHigh);

    await onInject(toInject, mode);
  };
}

/**
 * 将消息批追加到 timeline.jsonl。
 *
 * 只记录元信息（direction / messageId / type / correlationId / timestamps），
 * 不记录 payload，避免日志膨胀。
 */
async function appendTimeline(logsRoot: string, messages: Envelope[]): Promise<void> {
  await fs.mkdir(logsRoot, { recursive: true });
  const filePath = path.join(logsRoot, "timeline.jsonl");
  const lines = messages.map((m) =>
    JSON.stringify({
      direction:     "unity2skill",
      messageId:     m.messageId,
      type:          m.type,
      correlationId: m.correlationId,
      timestamps:    m.timestamps
    })
  );
  await fs.appendFile(filePath, lines.join("\n") + "\n", "utf8");
}

/**
 * 根据 isIdle 和优先级决定注入模式。
 *
 * 空闲              → direct（触发新轮次）
 * 忙碌 + hasHigh    → steer（打断当前轮次）
 * 忙碌 + 其他       → followUp（排队）
 */
function resolveInjectMode(idle: boolean, hasHigh: boolean): InjectMode {
  if (idle)    return "direct";
  if (hasHigh) return "steer";
  return "followUp";
}
