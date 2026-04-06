/**
 * 统一消息协议类型定义。
 *
 * 本文件定义所有在 transport 上流通的消息结构。
 * 协议层与 transport 实现解耦，切换 transport（如改用 HTTP）时无需修改业务代码。
 */

/** 消息分类：命令 / 事件 / 日志 / 确认。 */
export type MessageKind = "command" | "event" | "log" | "ack";

/** 消息优先级，影响 extension 向 agent 注入消息时的调度模式（steer / followUp）。 */
export type MessagePriority = "low" | "normal" | "high";

/** 消息来源的角色类型。 */
export type SourceRole = "skill" | "unity";

/** ack 消息所描述的命令执行阶段。 */
export type AckStatus = "accepted" | "running" | "completed" | "failed" | "cancelled";

/** 消息来源信息，用于区分不同发送方实例和 transport 类型。 */
export interface MessageSource {
  /** 发送方角色：skill 侧脚本或 Unity 侧 SDK。 */
  role: SourceRole;
  /** 发送方实例标识，推荐格式：{角色}-{机器名}-{pid}。 */
  instanceId: string;
  /** 传输层类型，如 "file-queue" 或 "http"。切换 transport 时此值会变，上层协议不变。 */
  transport?: string;
  /** 发送方所属的 Unity 项目标识，多项目场景下用于消息隔离。 */
  projectId?: string;
}

/**
 * 消息时间戳，用于测量发送端到接收端的链路延迟。
 *
 * 只记录两个时刻：发送端写出时 与 接收端开始处理时。
 * 对比这两个字段可以定位延迟来自 transport 层还是 handler 处理。
 */
export interface MessageTimestamps {
  /** 发送端将消息写入 transport 时的时间（ISO 8601 UTC）。 */
  sentAt: string;
  /** 接收端从 transport 取出消息、开始执行 handler 时的时间（ISO 8601 UTC）。由接收方填写。 */
  receivedAt?: string;
}

/**
 * 统一消息信封。
 *
 * 所有在 transport 上流通的消息都必须符合此结构。
 * payload 的具体格式由 type 字段决定，handler 按 type 进行分派处理。
 *
 * 未来可扩展加密字段、路由字段等，不影响现有 payload 结构。
 */
export interface Envelope<T = Record<string, unknown>> {
  /** 协议版本，用于兼容性检测。 */
  schemaVersion: "0.1.0";
  /** 全局唯一消息 ID。 */
  messageId: string;
  /** 关联 ID，同一条任务链（如一次测试计划）的所有消息共用同一个值，便于聚合报告。 */
  correlationId: string;
  /** 因果 ID，指向触发本消息的上一条消息的 messageId，用于溯源调用链。 */
  causationId?: string;
  /** 发送方所属的连接会话 ID。接收方据此过滤非当前 session 的消息，防止跨 session 污染。 */
  sessionId?: string;
  /** 消息分类。 */
  kind: MessageKind;
  /** 消息的具体类型，如 "ping"、"trigger"、"enter_play_mode"、"ack" 等。 */
  type: string;
  /** 优先级，extension 据此选择注入模式（steer / followUp）。 */
  priority: MessagePriority;
  /** 消息来源信息。 */
  source: MessageSource;
  /** 时间戳，记录发送与接收两个关键时刻。 */
  timestamps: MessageTimestamps;
  /** 消息实际内容，格式由 type 决定。 */
  payload: T;
  /** 可选的附加元数据，不参与业务逻辑，仅用于过滤或调试。 */
  meta?: {
    /** 消息有效期（毫秒），超时后接收方可丢弃。 */
    ttlMs?: number;
    /** 自定义标签，用于分组过滤。 */
    tags?: string[];
  };
}

/** ack 消息的 payload，描述命令的执行进展。 */
export interface AckPayload {
  /** 当前执行阶段。 */
  status: AckStatus;
  /** 被确认的命令消息 ID。 */
  targetMessageId?: string;
  /** 可选的详细描述，失败时应说明原因。 */
  details?: string;
  /** 失败时的错误信息。 */
  error?: string;
}

/** 测试计划的单个执行步骤。 */
export interface UnityTestPlanStep {
  /** 步骤唯一标识，在同一计划内不重复。 */
  id: string;
  /** 执行动作描述。 */
  action: string;
  /** 期望的执行结果，用于断言校验。 */
  expected?: string;
  /** 补充备注。 */
  notes?: string;
}

/**
 * 测试计划。
 *
 * 由 compile-test-plan.ts 将用户需求编译成此结构，存入项目的 .ai-debug/plans/ 目录。
 * 作为 AI 在编排循环中的决策上下文，不作为消息发送给 Unity。
 * planId 同时作为整条任务链的 correlationId。
 */
export interface UnityTestPlan {
  /** 计划唯一标识，同时作为整条任务链的 correlationId。 */
  planId: string;
  /** 计划标题，简述测试目的。 */
  title: string;
  /** 测试目标，描述期望验证的场景或功能。 */
  goal: string;
  /** 优先级，影响执行调度。 */
  priority?: MessagePriority;
  /** 按顺序执行的步骤列表。 */
  steps: UnityTestPlanStep[];
  /** 附加元数据，用于扩展场景。 */
  metadata?: Record<string, unknown>;
}

/** 单个步骤的执行结果。 */
export interface UnityTestResult {
  /** 步骤 ID，对应 UnityTestPlanStep.id。 */
  stepId: string;
  /** 执行状态。 */
  status: "passed" | "failed" | "skipped";
  /** 结果描述，失败时应说明原因。 */
  message?: string;
  /** 执行耗时（毫秒）。 */
  durationMs?: number;
}

/**
 * Unity 测试报告。
 *
 * @deprecated 测试报告现由 AI 直接写入 plans/<标题>/report.md，本类型不再使用。
 */
export interface UnityTestReport {
  reportId: string;
  planId: string;
  status: "pending" | "running" | "completed" | "failed" | "cancelled";
  summary: string;
  results: UnityTestResult[];
  artifacts?: Array<{ type: string; path: string }>;
  timeline?: Array<Record<string, unknown>>;
}

/** transport 投递消息时返回的回执。 */
export interface TransportMessageReceipt {
  /** 消息在 transport 侧的物理标识（文件 transport 为路径，HTTP transport 为消息 ID 等）。 */
  path: string;
  /** 已由 transport 填写 receivedAt 的消息副本。 */
  message: Envelope;
}

/**
 * 消息 transport 的统一接口。
 *
 * 脚本和 extension 只依赖此接口，不感知底层实现。
 * 当前实现：FileQueueTransport（本地目录队列）。
 * 未来可扩展：HttpTransport、WebSocketTransport 等。
 */
export interface Transport {
  /** 启动 transport，开始轮询或监听，收到消息时回调 handler。 */
  start(handler: (receipt: TransportMessageReceipt) => Promise<void>): Promise<void>;
  /** 停止 transport，不再接收新消息。 */
  stop(): Promise<void>;
  /** 向对端发送一条消息。 */
  send(message: Envelope): Promise<{ path: string }>;
}
