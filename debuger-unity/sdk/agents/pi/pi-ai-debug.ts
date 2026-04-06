/**
 * Unity AI Debug — pi extension。
 *
 * 将 Unity 侧写入文件总线的事件直接注入当前 pi 对话窗口。
 *
 * 连接必须由 agent 或用户显式发起，不会自动连接。
 * 正确使用方式：用户携带测试计划调用 Skill，由 Skill 提示词引导 agent 执行连接。
 *
 * 令牌通过 pi.appendEntry 写入 session 文件（非内存），切换对话后可脚本化恢复。
 *
 * 安装：
 *   node --experimental-strip-types sdk/agents/pi/install.ts --project /path/to/unity-project
 *
 * 连接：
 *   /unity-debug connect --project <path>
 *
 * 断开：
 *   /unity-debug disconnect
 */

import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { FileQueueTransport } from "../../../src/transport/file-queue.ts";
import { createBatchHandler } from "../../../src/agents/batch-handler.ts";
import { nowIso } from "../../../src/protocol/protocol.ts";
import { writeJsonAtomic } from "../../../src/project/fs.ts";
import { findUnityProjectRoot, getAiDebugPaths } from "../../../src/project/detect.ts";
import { ensureAiDebugLayout } from "../../../src/project/bus.ts";
import {
  checkClaim,
  claimSession,
  releaseSession,
  renewHeartbeat,
  readActiveSession,
  suspendSession,
  resumeSession,
  isSessionAlive
} from "../../../src/project/connection.ts";
import type { Envelope, TransportMessageReceipt } from "../../../src/protocol/types.ts";
import type { ActiveSession } from "../../../src/project/connection.ts";

/** session 文件中存储令牌的 customType 键。 */
const SESSION_TOKEN_ENTRY = "unity-debug:session-token";
/** agent 类型标识。 */
const AGENT_TYPE = "pi";

export default function (pi: ExtensionAPI) {
  let projectRoot: string | undefined;
  let transport: FileQueueTransport | undefined;
  let activeSession: ActiveSession | undefined;
  let heartbeatTimer: NodeJS.Timeout | undefined;
  let currentCtx: ExtensionContext | undefined;

  // ── 生命周期 ────────────────────────────────────────────────

  /**
   * 对话切换前：暂停当前连接。
   *
   * 只暂停 transport 轮询，会话令牌保留在 active-session.json（status=suspended）。
   * 切换回本对话时，session_start 会通过 session 文件中的令牌自动恢复。
   */
  pi.on("session_before_switch", async (_event, ctx) => {
    if (transport || activeSession) {
      await suspend();
      ctx.ui.notify("Unity AI Debug：对话切换，连接已暂停", "info");
    }
  });

  /**
   * 对话启动：搜索当前 session 文件中的令牌，判断是否需要恢复或处理冲突。
   *
   * reason=resume  → 切换回此对话，执行三分支逻辑
   * reason=reload  → 扩展重载，与 resume 相同处理
   * reason=startup → pi 启动加载现有 session，提示用户但不自动连接
   * reason=new/fork → 全新对话，无令牌，不处理
   */
  pi.on("session_start", async (event, ctx) => {
    currentCtx = ctx;

    if (event.reason === "new" || event.reason === "fork") {
      return;
    }

    const { sessionId: savedId, projectRoot: savedRoot } = findTokenInEntries(ctx);
    if (!savedId || !savedRoot) return;

    const fileSession = await readActiveSession(savedRoot);

    if (event.reason === "startup") {
      // pi 重启，提示而不自动连接
      if (!fileSession || !isSessionAlive(fileSession)) {
        ctx.ui.notify(
          `Unity AI Debug：上次连接（${savedId}）已失效，使用 /unity-debug connect 重新连接`,
          "info"
        );
      }
      return;
    }

    // reason=resume 或 reload：执行恢复逻辑
    await handleResumeLogic(savedId, savedRoot, fileSession, ctx);
  });

  /**
   * 对话关闭：若 transport 仍在运行则暂停（保留令牌，非显式断开）。
   *
   * /new 或 /resume 的情况下，session_before_switch 已先暂停，此处是空操作。
   * pi 退出（Ctrl+C）的情况下，transport 仍在运行，执行最后一次暂停。
   * 会话最终以 suspended 状态留在文件中，pid 过期后自动视为 stale。
   */
  pi.on("session_shutdown", async () => {
    if (transport) {
      await suspend();
    }
  });

  // ── 命令 ────────────────────────────────────────────────────

  pi.registerCommand("unity-debug", {
    description: [
      "管理 Unity AI Debug 连接。运行在项目目录时自动发现项目路径。",
      "子命令：",
      "  connect [--force]    建立连接（生成会话令牌）",
      "  disconnect           断开连接，显式释放会话",
      "  pause                暂停接收消息，会话保留（适合测试中途聊天）",
      "  resume [--keep]      恢复接收消息（默认丢弃暂停期间积累的消息，--keep 则保留）",
      "  status               查看当前会话状态",
    ].join("\n"),
    handler: async (args, ctx) => {
      currentCtx = ctx;
      const parts = args.trim().split(/\s+/).filter(Boolean);
      const sub = parts[0] ?? "connect";

      if (sub === "connect") {
        const force = parts.includes("--force");
        const info = await findUnityProjectRoot(process.cwd());
        if (!info.isUnityProject) {
          ctx.ui.notify(`未在当前目录找到 Unity 项目，请在项目目录下运行 pi`, "warning");
          return;
        }
        await connect(info.projectRoot, force, ctx);
        return;
      }

      if (sub === "disconnect") {
        await disconnect();
        ctx.ui.notify("Unity AI Debug：已断开连接，会话已释放", "info");
        return;
      }

      if (sub === "pause") {
        if (!transport && !activeSession) {
          ctx.ui.notify("Unity AI Debug：当前未连接，无需暂停", "warning");
          return;
        }
        await pause();
        ctx.ui.notify("Unity AI Debug：已暂停，消息接收停止，会话保留。恢复请用 /unity-debug resume", "info");
        return;
      }

      if (sub === "resume") {
        const keep = parts.includes("--keep");
        await resumeFromPause(!keep, ctx);
        return;
      }

      if (sub === "status") {
        await showStatus(ctx);
        return;
      }

      ctx.ui.notify(`未知子命令：${sub}。可用：connect / disconnect / pause / resume / status`, "warning");
    }
  });

  // ── AI 可调用的 Tool（自动化测试编排用） ───────────────────────

  /**
   * 连接工具，AI 在测试编排开始时自动调用。
   * 不需要用户手动输入命令，与 /unity-debug connect 共用同一内部逻辑。
   */
  pi.registerTool({
    name: "unity_debug_connect",
    label: "连接 Unity",
    description: "建立与 Unity 项目的调试连接。测试编排开始前由 AI 自动调用。项目路径从 cwd 自动发现，已占用时会提示用户处理。",
    parameters: {
      type: "object" as const,
      properties: {
        force: { type: "boolean", description: "强制接管已有连接，默认 false" }
      }
    },
    async execute(_, params, __, ___, ctx) {
      currentCtx = ctx;
      const info = await findUnityProjectRoot(process.cwd());
      if (!info.isUnityProject) {
        return { content: [{ type: "text" as const, text: "未在当前目录找到 Unity 项目，请确认 pi 是否在项目目录下运行" }] };
      }
      await connect(info.projectRoot, params.force ?? false, ctx);
      return {
        content: [{ type: "text" as const, text: `已连接 ${path.basename(info.projectRoot)}，会话令牌：${activeSession?.sessionId ?? "unknown"}` }]
      };
    }
  });

  /**
   * 断开工具，测试结束或异常退出时由 AI 调用。
   */
  pi.registerTool({
    name: "unity_debug_disconnect",
    label: "断开 Unity",
    description: "断开与 Unity 的调试连接，释放会话。测试流程全部结束时由 AI 调用。",
    parameters: { type: "object" as const, properties: {} },
    async execute(_1, _2, _3, _4, ctx) {
      currentCtx = ctx;
      await disconnect();
      return { content: [{ type: "text" as const, text: "Unity AI Debug 连接已断开" }] };
    }
  });

  /**
   * 暂停工具。
   *
   * 测试中途需要与用户交流、临时不想被 Unity 消息打断时调用。
   * 暂停后会话保留，Unity 仍可继续写总线，恢复时可选择保留或丢弃这段消息。
   */
  pi.registerTool({
    name: "unity_debug_pause",
    label: "暂停 Unity 连接",
    description: "暂停接收 Unity 消息，会话保留。适合测试中途需要与用户交流、不想被 Unity 消息打断的场景。恢复请调用 unity_debug_resume。",
    parameters: { type: "object" as const, properties: {} },
    async execute(_1, _2, _3, _4, ctx) {
      currentCtx = ctx;
      if (!transport && !activeSession) {
        return { content: [{ type: "text" as const, text: "Unity AI Debug：当前未连接，无需暂停" }] };
      }
      await pause();
      return { content: [{ type: "text" as const, text: "已暂停 Unity AI Debug 消息接收，会话保留" }] };
    }
  });

  /**
   * 恢复工具。
   *
   * 默认丢弃暂停期间积累的消息，避免旧消息一次性涌入当前对话。
   * 如需处理积累消息，将 discardAccumulated 设为 false。
   */
  pi.registerTool({
    name: "unity_debug_resume",
    label: "恢复 Unity 连接",
    description: "恢复接收 Unity 消息。默认丢弃暂停期间积累的消息（防止旧消息涌入对话）。",
    parameters: {
      type: "object" as const,
      properties: {
        discardAccumulated: { type: "boolean", description: "是否丢弃暂停期间积累的消息，默认 true" }
      }
    },
    async execute(_1, params, _3, _4, ctx) {
      currentCtx = ctx;
      const discard = params.discardAccumulated ?? true;
      await resumeFromPause(discard, ctx);
      return {
        content: [{ type: "text" as const, text: discard
          ? "Unity AI Debug 已恢复，暂停期间积累的消息已丢弃"
          : "Unity AI Debug 已恢复，将处理暂停期间积累的消息"
        }]
      };
    }
  });

  // ── 连接核心逻辑 ────────────────────────────────────────────

  /**
   * 建立连接：检查占用，声明会话，启动 transport，写入令牌到 session 文件。
   *
   * 令牌通过 appendEntry 写入当前 session 的 JSONL 文件，非内存存储。
   * 切换对话后 session_start 可通过 sessionManager.getBranch() 脚本化读取。
   */
  async function connect(
    root: string,
    force: boolean,
    ctx: ExtensionContext
  ): Promise<void> {
    if (transport) await suspend();

    if (!force) {
      const check = await checkClaim(root);
      if (!check.ok) {
        const { session } = check;
        ctx.ui.notify(
          `连接被占用：${session.agentType} 实例 ${session.instanceId}\n` +
          `会话 ID：${session.sessionId}\n` +
          `如需强制接管，使用 /unity-debug connect --force`,
          "warning"
        );
        return;
      }
    }

    projectRoot = root;
    const instanceId = `${AGENT_TYPE}-${os.hostname()}-${process.pid}`;
    activeSession = await claimSession(root, AGENT_TYPE, instanceId);

    await startTransport(ctx, true);
    startHeartbeatRenewal(root);

    // 将令牌写入 session 文件，用于对话切换后的脚本化恢复
    pi.appendEntry(SESSION_TOKEN_ENTRY, {
      sessionId: activeSession.sessionId,
      projectRoot: root,
      connectedAt: activeSession.connectedAt
    });

    ctx.ui.notify(
      `Unity AI Debug：已连接 ${path.basename(root)}\n会话令牌：${activeSession.sessionId}`,
      "info"
    );
  }

  /**
   * 暂停连接：停止 transport 和心跳续期，更新 session 状态为 suspended。
   *
   * 不释放会话令牌，session_start(resume) 可恢复。
   */
  async function suspend(): Promise<void> {
    stopHeartbeatRenewal();
    if (transport) {
      await transport.stop();
      transport = undefined;
    }
    if (projectRoot && activeSession) {
      const paths = getAiDebugPaths(projectRoot);
      await writeExtensionHeartbeat(paths, "stopped").catch(() => undefined);
      await suspendSession(projectRoot, activeSession.sessionId);
    }
    // 保留 projectRoot 和 activeSession，同进程内切换回来时可用
  }

  /**
   * 主动暂停：停止 transport 轮询，会话保留（status=suspended）。
   *
   * 与 suspend() 的区别：suspend() 用于对话切换等框架内部场景；
   * pause() 用于用户/AI 在测试过程中主动暂停以便交流。
   * 两者底层逻辑相同，语义分开便于未来差异化扩展。
   */
  async function pause(): Promise<void> {
    await suspend();
  }

  /**
   * 从主动暂停中恢复。
   *
   * discard=true（默认）：清空 inbox，从当前时刻起重新监听，
   *   避免暂停期间积累的旧消息一次性涌入当前对话。
   * discard=false：保留 inbox，继续消费暂停期间 Unity 写入的消息。
   *
   * 会话必须处于已暂停状态（有 projectRoot + activeSession）。
   */
  async function resumeFromPause(discard: boolean, ctx: ExtensionContext): Promise<void> {
    if (!projectRoot || !activeSession) {
      ctx.ui.notify("Unity AI Debug：没有可恢复的暂停会话，请先 connect", "warning");
      return;
    }

    const resumed = await resumeSession(projectRoot, activeSession.sessionId);
    if (!resumed) {
      ctx.ui.notify("Unity AI Debug：会话已失效，请重新 connect", "warning");
      projectRoot = undefined;
      activeSession = undefined;
      return;
    }

    activeSession = resumed;
    await startTransport(ctx, discard);
    startHeartbeatRenewal(projectRoot);

    const msg = discard
      ? `已恢复连接 ${path.basename(projectRoot)}，暂停期间积累的消息已丢弃`
      : `已恢复连接 ${path.basename(projectRoot)}，将处理暂停期间积累的消息`;
    ctx.ui.notify(`Unity AI Debug：${msg}`, "info");
  }

  /**
   * 断开连接：暂停后释放会话令牌，清空本地状态。
   *
   * 仅在用户显式执行 /unity-debug disconnect 时调用。
   */
  async function disconnect(): Promise<void> {
    await suspend();
    if (projectRoot && activeSession) {
      await releaseSession(projectRoot, activeSession.sessionId);
    }
    projectRoot   = undefined;
    activeSession = undefined;
  }

  /**
   * 切换回本对话时的恢复逻辑，包含三个分支：
   *   1. 令牌匹配 + suspended → 静默恢复
   *   2. 令牌不匹配（其他对话创建了新连接）→ 展示选项让用户决策
   *   3. 令牌存在但 session 失效/找不到 → 提示重新连接
   */
  async function handleResumeLogic(
    savedId: string,
    savedRoot: string,
    fileSession: ActiveSession | undefined,
    ctx: ExtensionContext
  ): Promise<void> {
    if (!fileSession) {
      ctx.ui.notify(
        `Unity AI Debug：上次连接（${savedId}）已释放，使用 /unity-debug connect 重新连接`,
        "info"
      );
      return;
    }

    if (fileSession.sessionId === savedId) {
      if (fileSession.status === "suspended") {
        // 同一对话切回，询问用户是否保留暂停期间的积累消息
        const choice = await ctx.ui.select(
          `Unity AI Debug：对话切换期间 Unity 可能写入了新消息，如何处理？`,
          [
            "丢弃积累的消息（从当前时刻重新开始）",
            "保留并处理积累的消息（继续上次状态）"
          ]
        );
        const discard = !choice || choice.startsWith("丢弃");

        const resumed = await resumeSession(savedRoot, savedId);
        if (resumed) {
          projectRoot   = savedRoot;
          activeSession = resumed;
          await startTransport(ctx, discard);
          startHeartbeatRenewal(savedRoot);
          ctx.ui.notify(
            `Unity AI Debug：已恢复连接 ${path.basename(savedRoot)}` +
            (discard ? "，积累消息已丢弃" : "，将处理积累消息"),
            "info"
          );
        }
      }
      // status=connected：边界情况（同进程 reload），transport 已重建，不需处理
      return;
    }

    // 令牌不匹配：当前 Unity 连接属于另一个对话
    const choice = await ctx.ui.select(
      `Unity AI Debug：当前 Unity 连接（${fileSession.sessionId}）不属于本对话`,
      [
        "重新开始测试（断开当前连接，重新建立）",
        "继续当前测试（接管连接，可能干扰其他测试）",
        "忽略（不操作）"
      ]
    );

    if (!choice || choice.startsWith("忽略")) return;

    if (choice.startsWith("重新开始")) {
      await connect(savedRoot, true, ctx);
    } else if (choice.startsWith("继续")) {
      ctx.ui.notify("⚠️ 已接管 Unity 连接，注意可能与其他测试冲突", "warning");
      await connect(savedRoot, true, ctx);
    }
  }

  /** 查看当前会话状态。 */
  async function showStatus(ctx: ExtensionContext): Promise<void> {
    if (!projectRoot || !activeSession) {
      ctx.ui.notify(
        "Unity AI Debug：未连接。\n使用 /unity-debug connect --project <path> 建立连接。",
        "info"
      );
      return;
    }
    const paths = getAiDebugPaths(projectRoot);
    const unityHb = await readJsonSafe(paths.unityHeartbeatPath);
    const queueCount = await countInbox(paths.unityToSkill);
    ctx.ui.notify(
      `项目：${path.basename(projectRoot)}\n` +
      `会话令牌：${activeSession.sessionId}\n` +
      `会话状态：${activeSession.status}\n` +
      `Unity 心跳：${unityHb ? (unityHb as any).timestamps?.sentAt ?? "有" : "无"}\n` +
      `待处理消息：${queueCount}`,
      "info"
    );
  }

  // ── transport 与心跳 ─────────────────────────────────────────

  /**
   * 初始化目录结构并以批量模式启动文件总线轮询。
   *
   * 使用 startBatch：每次轮询一次性取出 inbox 所有消息，
   * 按 sentAt 排序后整批传入 handler，保证 AI 看到完整快照。
   *
   * clearOnStart=true  用于全新 connect，先清空历史消息
   * clearOnStart=false 用于旧会话恢复，保留现有消息继续消费
   */
  async function startTransport(ctx: ExtensionContext, clearOnStart: boolean): Promise<void> {
    if (!projectRoot || !activeSession) return;
    const paths = await ensureAiDebugLayout(projectRoot);
    const sessionId = activeSession.sessionId; // 捕获当前 session ID，供消息过滤使用
    transport = new FileQueueTransport({
      rootDir: paths.unityToSkill,
      pollIntervalMs: 500,
      clearOnStart
    });
    await transport.startBatch(
      createBatchHandler({
        heartbeatPath: paths.unityHeartbeatPath,
        logsRoot:      paths.logsRoot,
        sessionId,
        isIdle:        () => currentCtx?.isIdle() ?? true,
        onInject: async (messages, mode) => {
          const text = messages.map(formatMessage).join("\n\n---\n\n");
          if (mode === "direct") {
            pi.sendUserMessage(text);
          } else {
            pi.sendUserMessage(text, { deliverAs: mode });
          }
        }
      })
    );
    await writeExtensionHeartbeat(paths, "running");
  }

  /** 启动心跳续期定时器，防止会话被误判为失效。 */
  function startHeartbeatRenewal(root: string): void {
    stopHeartbeatRenewal();
    heartbeatTimer = setInterval(async () => {
      if (activeSession) {
        await renewHeartbeat(root, activeSession.sessionId);
      }
    }, 5000);
  }

  /** 停止心跳续期定时器。 */
  function stopHeartbeatRenewal(): void {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
    }
  }

  // ── 消息处理 ────────────────────────────────────────────────

    /** 更新 extension 心跳文件，记录在线状态和当前会话令牌。 */
  async function writeExtensionHeartbeat(
    paths: ReturnType<typeof getAiDebugPaths>,
    status: "running" | "stopped"
  ): Promise<void> {
    await writeJsonAtomic(paths.agentHeartbeatPath, {
      type: "pi-extension",
      status,
      pid: process.pid,
      sessionId: activeSession?.sessionId,
      projectRoot,
      updatedAt: nowIso()
    });
  }

}

// ── 纯函数工具 ──────────────────────────────────────────────────

/**
 * 从 session branch entries 中找到最近一条令牌记录。
 *
 * 返回 { sessionId, projectRoot }，找不到时两者均为 undefined。
 * 这是"脚本搜索 session 上下文中令牌"的核心实现。
 */
function findTokenInEntries(ctx: ExtensionContext): {
  sessionId: string | undefined;
  projectRoot: string | undefined;
} {
  const entries = ctx.sessionManager.getBranch();
  const tokenEntry = [...entries]
    .reverse()
    .find((e: any) => e.type === "custom" && e.customType === SESSION_TOKEN_ENTRY);

  if (!tokenEntry) return { sessionId: undefined, projectRoot: undefined };

  const data = (tokenEntry as any).data as Record<string, unknown> | undefined;
  return {
    sessionId: typeof data?.sessionId === "string" ? data.sessionId : undefined,
    projectRoot: typeof data?.projectRoot === "string" ? data.projectRoot : undefined
  };
}

/**
 * 消息过滤已移至 Unity 层 AIForwardPolicy。
 * agent 侧不再需要类型级过滤，此函数已删除。
 */

/** 将 Envelope 格式化为适合注入对话的可读文本。 */
function formatMessage(message: Envelope): string {
  const lines: string[] = [
    `[Unity AI Debug]`,
    `类型：${message.type}  优先级：${message.priority}`,
    `correlationId：${message.correlationId}`,
    `来源：${message.source.role} / ${message.source.instanceId}`,
    `发送时间：${message.timestamps.sentAt}`,
  ];

  if (message.timestamps.receivedAt) {
    const delay = new Date(message.timestamps.receivedAt).getTime() -
                  new Date(message.timestamps.sentAt).getTime();
    lines.push(`传输延迟：${delay} ms`);
  }

  const payload = message.payload as Record<string, unknown>;
  if (payload.message) lines.push(`消息：${payload.message}`);
  if (payload.passed !== undefined) lines.push(`断言结果：${payload.passed ? "通过" : "失败"}`);
  if (payload.level) lines.push(`日志级别：${payload.level}`);
  if (payload.status) lines.push(`执行状态：${payload.status}`);
  if (payload.details) lines.push(`详情：${payload.details}`);

  return lines.join("\n");
}

/** 安全读取 JSON 文件，失败时返回 undefined。 */
async function readJsonSafe(filePath: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch {
    return undefined;
  }
}

/** 统计 inbox 目录的文件数量。 */
async function countInbox(queueRoot: string): Promise<number> {
  try {
    const entries = await fs.readdir(path.join(queueRoot, "inbox"));
    return entries.filter(n => n.endsWith(".json")).length;
  } catch {
    return 0;
  }
}
