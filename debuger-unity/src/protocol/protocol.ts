/**
 * 消息协议工具函数。
 *
 * 封装 Envelope 的构建与时间戳标记逻辑，确保调用方不需要手动拼字段，
 * 降低漏填关键字段的风险。transport 切换时此文件无需修改。
 */

import { createCorrelationId, createMessageId } from "./ids.ts";
import type { Envelope, MessageKind, MessagePriority, MessageSource } from "./types.ts";

/** 获取当前 UTC 时间的 ISO 8601 字符串。 */
export function nowIso(): string {
  return new Date().toISOString();
}

/**
 * 创建统一消息信封。
 *
 * 自动填写 schemaVersion、messageId、sentAt 等固定字段，
 * 调用方只需传入业务相关内容。
 */
export function createEnvelope<T>(input: {
  kind: MessageKind;
  type: string;
  payload: T;
  source: MessageSource;
  priority?: MessagePriority;
  correlationId?: string;
  causationId?: string;
  sessionId?: string;
}): Envelope<T> {
  return {
    schemaVersion: "0.1.0",
    messageId: createMessageId(input.kind),
    correlationId: input.correlationId ?? createCorrelationId(),
    causationId: input.causationId,
    sessionId: input.sessionId,
    kind: input.kind,
    type: input.type,
    priority: input.priority ?? "normal",
    source: input.source,
    timestamps: {
      sentAt: nowIso()
      // receivedAt 由接收方（transport 层）在取出消息时填写
    },
    payload: input.payload
  };
}

/**
 * 标记消息的接收时间，返回新的消息副本（不修改原消息）。
 *
 * 由 transport 在将消息交给 handler 之前调用，记录接收端开始处理的时刻。
 * sentAt 与 receivedAt 的差值即为 transport 层引入的延迟。
 */
export function markReceived<T>(message: Envelope<T>, receivedAt = nowIso()): Envelope<T> {
  return {
    ...message,
    timestamps: {
      ...message.timestamps,
      receivedAt
    }
  };
}

/**
 * 生成适合文件队列自然排序的稳定文件名。
 *
 * 格式：{sentAt}__{type}__{messageId}.json
 * messageId 保证全局唯一，sentAt 保证时序可排序。
 */
export function buildQueueFileName(message: Envelope): string {
  const safeType = message.type.replace(/[^a-zA-Z0-9_-]/g, "-");
  const safeSentAt = message.timestamps.sentAt.replace(/[:.]/g, "-");
  return `${safeSentAt}__${safeType}__${message.messageId}.json`;
}
