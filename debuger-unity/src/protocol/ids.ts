/**
 * 全局唯一 ID 生成工具。
 *
 * 为消息、关联链路等提供统一的 ID 格式，
 * 避免各处自行生成导致格式不一致。
 */

import { randomUUID } from "node:crypto";
import os from "node:os";

/**
 * 生成全局唯一消息 ID。
 *
 * 格式：{prefix}-{uuid}，prefix 通常为消息的 kind（如 "command"、"event"）。
 */
export function createMessageId(prefix = "msg"): string {
  return `${prefix}-${randomUUID()}`;
}

/**
 * 生成关联链路 ID（correlationId）。
 *
 * 同一条任务链（如一次测试计划）的所有消息应共用同一个 correlationId，
 * 以便报告聚合和链路追踪。
 */
export function createCorrelationId(prefix = "corr"): string {
  return `${prefix}-${randomUUID()}`;
}

/**
 * 生成 extension 或 skill 脚本的实例 ID。
 *
 * 格式：{prefix}-{hostname}-{pid}，用于区分同机器上的多个进程实例。
 */
export function createInstanceId(prefix: string): string {
  return `${prefix}-${os.hostname().toLowerCase()}-${process.pid}`;
}
