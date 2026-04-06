/**
 * agent 接入包的标准接口契约。
 *
 * 设计原则：
 *   - 接口只规范「因 agent 不同而不同」的三类能力：注入、令牌存取、空闲判断
 *   - 会话生命周期（connect / disconnect / session claim）由通用框架层统一管理
 *     （src/project/connection.ts + src/transport/file-queue.ts），接入包直接复用
 *   - 会话切换和用户交互为可选能力，不支持的 agent 可不实现
 */

/**
 * 消息注入模式。
 *
 * direct   — agent 空闲时，直接投递，触发新的对话轮次
 * steer    — agent 忙碌 + 消息优先级为 high 时，打断当前轮次
 * followUp — agent 忙碌 + 其他优先级时，排队等待当前轮次结束后处理
 */
export type InjectMode = "direct" | "steer" | "followUp";

/** persistToken / retrieveToken 存取的令牌结构。 */
export interface SessionTokenData {
  /** 本次连接的唯一令牌，格式：sess-{16位字符}。 */
  sessionId: string;
  /** 绑定的 Unity 项目根目录。 */
  projectRoot: string;
  /** 连接建立时间（ISO 8601 UTC）。 */
  connectedAt: string;
}

/**
 * agent 接入包必须实现的最小接口。
 *
 * 每个接入包将此接口的三类能力适配到具体 agent：
 *   - 注入：pi 用 sendUserMessage，HTTP agent 用 POST，…
 *   - 令牌：pi 用 appendEntry，其他 agent 用对话元数据或本地文件
 *   - 空闲：pi 用 ctx.isIdle()，不支持时始终返回 true
 *
 * 可选能力（实现后框架自动启用对应行为）：
 *   - onBeforeSwitch / onResume：支持多对话切换的 agent 实现
 *   - promptUserChoice：支持 UI 交互的 agent 实现，否则降级为 notify
 */
export interface AgentAdapter {
  /**
   * 将消息文本注入 agent 当前对话。
   *
   * 注入模式由调用方根据 isIdle() 和消息优先级动态决定，
   * 接入包不应硬编码模式。
   */
  inject(text: string, mode: InjectMode): Promise<void>;

  /**
   * 将会话令牌写入当前对话的持久存储。
   *
   * 必须绑定到当前对话，不得使用进程内存。
   * 进程重启后必须可通过 retrieveToken() 检索。
   *
   * pi: pi.appendEntry("unity-debug:session-token", data)
   * 其他 agent: 写对话元数据或以 instanceId 为 key 的本地文件
   */
  persistToken(data: SessionTokenData): void;

  /**
   * 从当前对话持久存储中检索令牌。
   *
   * 返回 undefined 表示此对话从未建立过连接。
   *
   * pi: ctx.sessionManager.getBranch() 搜索 customType="unity-debug:session-token"
   * 其他 agent: 读对应的持久化位置
   */
  retrieveToken(): Promise<SessionTokenData | undefined>;

  /**
   * 查询 agent 当前是否空闲（无正在进行的对话轮次）。
   *
   * 用于决定注入模式：空闲 → direct，忙碌 → steer 或 followUp。
   * 若宿主 agent 无法提供此能力，应始终返回 true（保守假设空闲）。
   */
  isIdle(): boolean;

  /**
   * 对话切换离开前的通知钩子（可选）。
   *
   * 支持多对话切换的 agent 必须实现。
   * 框架收到此回调后会 suspend transport 并更新 active-session.json。
   */
  onBeforeSwitch?(): Promise<void>;

  /**
   * 切换回本对话时的通知钩子（可选）。
   *
   * 框架会在此回调中执行令牌对比和三分支恢复逻辑。
   */
  onResume?(): Promise<void>;

  /**
   * 向用户展示多选项并返回所选内容（可选）。
   *
   * 用于连接冲突时的用户决策（重启/继续/忽略）。
   * 不支持时降级为 notify + 等待用户手动输入命令。
   *
   * pi: ctx.ui.select(message, options)
   */
  promptUserChoice?(message: string, options: string[]): Promise<string | undefined>;
}
