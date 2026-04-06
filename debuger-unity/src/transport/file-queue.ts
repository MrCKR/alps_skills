/**
 * 基于本地目录队列的 transport 实现。
 *
 * 每条消息对应一个 JSON 文件，通过 inbox / processing / done / failed 四个子目录
 * 管理消息生命周期。使用轮询而非文件 watcher，原因是跨 Windows / WSL 场景下
 * watcher 的可靠性不稳定。
 *
 * 未来可扩展为 watcher + 轮询降级兜底的混合策略，或替换为 HttpTransport，
 * 上层调用代码不受影响。
 */

import fs from "node:fs/promises";
import path from "node:path";
import { buildQueueFileName, markReceived, nowIso } from "../protocol/protocol.ts";
import { ensureDir, listFiles, moveFile, readJsonFile, writeJsonAtomic } from "../project/fs.ts";
import type { Envelope, Transport, TransportMessageReceipt } from "../protocol/types.ts";

/** FileQueueTransport 的构造参数。 */
interface FileQueueTransportOptions {
  /** 队列根目录，内部会自动创建 inbox / processing / done / failed 子目录。 */
  rootDir: string;
  /** 轮询间隔（毫秒），默认 50。 */
  pollIntervalMs?: number;
  /** processing 目录中文件的最长持有时间（毫秒）。超时后视为孤儿消息并回收至 inbox。默认 30000。 */
  processingLeaseMs?: number;
  /** 启动时是否清空当前队列。仅全新连接时开启，恢复旧会话时必须关闭。 */
  clearOnStart?: boolean;
}

/**
 * 目录队列 transport。
 *
 * send()  → 写入 inbox
 * 轮询    → 移至 processing → 调用 handler → 移至 done（失败时移至 failed）
 */
export class FileQueueTransport implements Transport {
  private readonly inboxDir: string;
  private readonly processingDir: string;
  private readonly doneDir: string;
  private readonly failedDir: string;
  private readonly pollIntervalMs: number;
  private readonly processingLeaseMs: number;
  private readonly options: FileQueueTransportOptions;
  private running = false;
  private timer?: NodeJS.Timeout;
  private handler?: (receipt: TransportMessageReceipt) => Promise<void>;
  private batchHandler?: (receipts: TransportMessageReceipt[]) => Promise<void>;
  private draining = false;

  constructor(options: FileQueueTransportOptions) {
    this.options = options;
    this.inboxDir = path.join(options.rootDir, "inbox");
    this.processingDir = path.join(options.rootDir, "processing");
    this.doneDir = path.join(options.rootDir, "done");
    this.failedDir = path.join(options.rootDir, "failed");
    this.pollIntervalMs = options.pollIntervalMs ?? 50;
    this.processingLeaseMs = options.processingLeaseMs ?? 30_000;
  }

  /**
   * 启动 transport，初始化目录结构后开始轮询。
   *
   * 仅在 clearOnStart=true 时清空当前队列，用于全新连接场景；
   * 旧会话恢复时必须保留现有消息，避免中断同一条测试链。
   */
  async start(handler: (receipt: TransportMessageReceipt) => Promise<void>): Promise<void> {
    this.handler = handler;
    this.running = true;
    await this.ensureStructure();
    if (this.options.clearOnStart) {
      await this.clearQueueState();
    } else {
      await this.recoverStaleProcessing();
    }
    await this.drainOnce();
    this.schedule();
  }

  /**
   * 以批量模式启动 transport。
   *
   * 每次轮询时一次性取出 inbox 中所有消息，按 sentAt 排序后作为数组整批传入 handler。
   * handler 只会被调用一次，适合需要聚合上下文再决策的场景（如 agent 把一批消息合并后发给 AI）。
   *
   * 与 start() 互斥，同一 transport 实例只能选择一种模式。
   */
  async startBatch(handler: (receipts: TransportMessageReceipt[]) => Promise<void>): Promise<void> {
    this.batchHandler = handler;
    this.running = true;
    await this.ensureStructure();
    if (this.options.clearOnStart) {
      await this.clearQueueState();
    } else {
      await this.recoverStaleProcessing();
    }
    await this.drainBatch();
    this.schedule();
  }

  /** 停止轮询，不再接收新消息。已在 processing 中的消息不受影响。 */
  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  /**
   * 向对端发送一条消息。
   *
   * 将 Envelope 序列化为 JSON，原子写入 inbox 目录。
   * 文件名包含 sentAt 和 sequence 以保证排序稳定。
   */
  async send(message: Envelope): Promise<{ path: string }> {
    await this.ensureStructure();
    const targetPath = path.join(this.inboxDir, buildQueueFileName(message));
    await writeJsonAtomic(targetPath, message);
    return { path: targetPath };
  }

  /** 确保四个子目录存在。 */
  private async ensureStructure(): Promise<void> {
    await Promise.all([
      ensureDir(this.inboxDir),
      ensureDir(this.processingDir),
      ensureDir(this.doneDir),
      ensureDir(this.failedDir)
    ]);
  }

  /** 清空当前队列的四个子目录。 */
  private async clearQueueState(): Promise<void> {
    await Promise.all([
      this.clearDirectory(this.inboxDir),
      this.clearDirectory(this.processingDir),
      this.clearDirectory(this.doneDir),
      this.clearDirectory(this.failedDir)
    ]);
  }

  /** 清空目录下的所有内容，保留目录本身。 */
  private async clearDirectory(dirPath: string): Promise<void> {
    const entries = await fs.readdir(dirPath, { withFileTypes: true }).catch(() => []);
    await Promise.all(entries.map((entry) => {
      const targetPath = path.join(dirPath, entry.name);
      return fs.rm(targetPath, { recursive: true, force: true });
    }));
  }

  /** 调度下一次轮询。 */
  private schedule(): void {
    if (!this.running) {
      return;
    }
    this.timer = setTimeout(async () => {
      if (this.batchHandler) {
        await this.drainBatch();
      } else {
        await this.drainOnce();
      }
      this.schedule();
    }, this.pollIntervalMs);
  }

  /**
   * 串行消费 inbox 中的所有文件（逐条模式）。
   *
   * 每次处理前先移至 processing，确保同一消息不被重复消费。
   * handler 执行成功后移至 done，失败后移至 failed。
   */
  private async drainOnce(): Promise<void> {
    if (!this.running || !this.handler || this.draining) {
      return;
    }

    this.draining = true;
    try {
      const fileNames = await listFiles(this.inboxDir);
      for (const fileName of fileNames) {
        const inboxPath = path.join(this.inboxDir, fileName);
        const processingPath = path.join(this.processingDir, fileName);
        try {
          await moveFile(inboxPath, processingPath);
        } catch (moveError) {
          if ((moveError as NodeJS.ErrnoException).code === "ENOENT") {
            continue;
          }
          throw moveError;
        }

        try {
          const message = await readJsonFile<Envelope>(processingPath);
          if (!message) {
            throw new Error(`Unable to parse message: ${processingPath}`);
          }

          await this.handler({
            path: processingPath,
            message: markReceived(message, nowIso())
          });

          await moveFile(processingPath, path.join(this.doneDir, fileName));
        } catch (error) {
          await moveFile(processingPath, path.join(this.failedDir, fileName)).catch(async () => {
            await fs.writeFile(path.join(this.failedDir, `${fileName}.error.txt`), String(error), "utf8");
          });
        }
      }
    } finally {
      this.draining = false;
    }
  }

  /**
   * 批量消费 inbox 中的所有文件。
   *
   * Phase 1：将 inbox 中所有文件一次性移至 processing 并读取内容。
   * Phase 2：按 sentAt 排序，整批传入 batchHandler（handler 只调用一次）。
   * Phase 3：按各文件处理结果分别移至 done / failed。
   *
   * 与 drainOnce 的核心区别：所有消息先全部读取完毕再统一处理，
   * 保证 handler 看到的是一个完整的、时序正确的消息快照。
   */
  private async drainBatch(): Promise<void> {
    if (!this.running || !this.batchHandler || this.draining) {
      return;
    }

    this.draining = true;
    try {
      const fileNames = await listFiles(this.inboxDir);
      if (fileNames.length === 0) return;

      // Phase 1：全部移入 processing，读取并解析 JSON
      type Entry = { fileName: string; processingPath: string; receipt: TransportMessageReceipt };
      const entries: Entry[] = [];
      const now = nowIso();

      for (const fileName of fileNames) {
        const inboxPath = path.join(this.inboxDir, fileName);
        const processingPath = path.join(this.processingDir, fileName);
        try {
          await moveFile(inboxPath, processingPath);
        } catch (moveError) {
          if ((moveError as NodeJS.ErrnoException).code === "ENOENT") continue;
          throw moveError;
        }
        const message = await readJsonFile<Envelope>(processingPath);
        if (!message) {
          await moveFile(processingPath, path.join(this.failedDir, fileName));
          continue;
        }
        entries.push({
          fileName,
          processingPath,
          receipt: { path: processingPath, message: markReceived(message, now) }
        });
      }

      if (entries.length === 0) return;

      // Phase 2：按 sentAt 排序，整批传入 handler
      entries.sort((a, b) =>
        (a.receipt.message.timestamps.sentAt ?? "").localeCompare(
          b.receipt.message.timestamps.sentAt ?? ""
        )
      );

      try {
        await this.batchHandler(entries.map((e) => e.receipt));
        // Phase 3：全部移至 done
        for (const entry of entries) {
          await moveFile(entry.processingPath, path.join(this.doneDir, entry.fileName));
        }
      } catch (error) {
        // handler 整批失败，全部移至 failed
        for (const entry of entries) {
          await moveFile(entry.processingPath, path.join(this.failedDir, entry.fileName)).catch(
            async () => {
              await fs.writeFile(
                path.join(this.failedDir, `${entry.fileName}.error.txt`),
                String(error),
                "utf8"
              );
            }
          );
        }
      }
    } finally {
      this.draining = false;
    }
  }

  /**
   * 回收 processing 中的孤儿消息。
   *
   * extension 或 CLI 脚本异常退出时，消息可能卡在 processing 目录。
   * 超过持有时间的消息会被放回 inbox 等待重新消费。
   * TODO: 未来可升级为基于租约文件的显式锁机制，支持跨进程续租。
   */
  private async recoverStaleProcessing(): Promise<void> {
    const fileNames = await listFiles(this.processingDir);
    const now = Date.now();

    for (const fileName of fileNames) {
      const processingPath = path.join(this.processingDir, fileName);
      const stat = await fs.stat(processingPath);
      if (now - stat.mtimeMs < this.processingLeaseMs) {
        continue;
      }
      await moveFile(processingPath, path.join(this.inboxDir, fileName));
    }
  }
}
