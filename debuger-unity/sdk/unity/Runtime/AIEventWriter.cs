using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using UnityEngine;

namespace UnityAIDebug
{
    /// <summary>
    /// 负责将 Unity 侧事件序列化并写入文件总线（unity2skill 队列）。
    ///
    /// 公开的 Write* 方法均用 [Conditional] 修饰，原因与 AIDebug 相同：
    ///   - 调用方无需 #if 保护
    ///   - 编译器在非 UNITY_EDITOR / DEVELOPMENT_BUILD 下自动删除调用点
    ///   - 私有方法（WriteEnvelope 等）随之变为死代码，IL2CPP 会 strip
    ///
    /// timestamps 只写 sentAt，接收端（agent 接入包）补写 receivedAt。
    /// 使用 JsonObject 构建器，不将字段名硬编码在字符串拼接里。
    /// </summary>
    public static class AIEventWriter
    {
        private const string SchemaVersion = "0.1.0";
        private static string _instanceId;

        // session 状态缓存（1 秒 TTL），供 WriteEnvelope 内部使用
        private static string   _cachedSessionId;
        private static string   _cachedSessionStatus;
        private static DateTime _sessionCacheTime = DateTime.MinValue;
        private static readonly TimeSpan SessionCacheTtl = TimeSpan.FromSeconds(1.0);

        /// <summary>Unity 项目根目录（Assets 的父目录）。</summary>
        public static string ProjectRootPath
            => Directory.GetParent(Application.dataPath)?.FullName ?? Application.dataPath;

        /// <summary>.ai-debug 根目录路径。</summary>
        public static string AiDebugRootPath
            => Path.Combine(ProjectRootPath, ".ai-debug");

        /// <summary>unity2skill 队列的 inbox 目录路径。</summary>
        public static string UnityToSkillInboxPath
            => Path.Combine(AiDebugRootPath, "bus", "unity2skill", "inbox");

        /// <summary>测试报告输出目录路径。</summary>
        public static string ReportsPath
            => Path.Combine(AiDebugRootPath, "artifacts", "reports");

        /// <summary>
        /// 写入 trigger 事件，表示代码中有值得 agent 关注的调试触发点。
        /// </summary>
        [Conditional("UNITY_EDITOR"), Conditional("DEVELOPMENT_BUILD")]
        public static void WriteTrigger(string message, string correlationId = null, string context = null)
        {
            if (!AIForwardPolicy.ShouldEmit("trigger", new MessageFields
            {
                Message = message,
                Context = context
            })) return;

            var payload = new JsonObject()
                .Add("message", message)
                .AddIfNotEmpty("context", context);

            WriteEnvelope("event", "trigger", "normal", correlationId, payload);
        }

        /// <summary>
        /// 写入结构化日志事件。
        /// error / exception 级别会提升为高优先级，agent 接入包收到后会转发。
        /// </summary>
        [Conditional("UNITY_EDITOR"), Conditional("DEVELOPMENT_BUILD")]
        public static void WriteLog(string message, string level = "info", string correlationId = null, string context = null)
        {
            if (!AIForwardPolicy.ShouldEmit("log", new MessageFields
            {
                Message = message,
                Level   = level,
                Context = context
            })) return;

            var priority = (level == "error" || level == "exception") ? "high" : "normal";
            var payload = new JsonObject()
                .Add("message", message)
                .Add("level", level)
                .AddIfNotEmpty("context", context);

            WriteEnvelope("log", "log", priority, correlationId, payload);
        }

        /// <summary>
        /// 写入断言结果事件。
        /// 断言失败时优先级自动提升为 high，agent 接入包收到后立即转发。
        /// </summary>
        [Conditional("UNITY_EDITOR"), Conditional("DEVELOPMENT_BUILD")]
        public static void WriteAssert(bool passed, string message, string correlationId = null, string context = null, string stepId = null)
        {
            if (!AIForwardPolicy.ShouldEmit("assert", new MessageFields
            {
                Message = message,
                Passed  = passed ? "true" : "false",
                Context = context
            })) return;

            var payload = new JsonObject()
                .Add("passed", passed)
                .Add("message", message)
                .AddIfNotEmpty("context", context)
                .AddIfNotEmpty("stepId", stepId);

            WriteEnvelope("event", "assert", passed ? "normal" : "high", correlationId, payload);
        }

        /// <summary>
        /// 写入 ack 事件，向 skill 侧反馈命令的执行进度。
        /// causationId 填写对应命令的 messageId，便于溯源。
        /// </summary>
        [Conditional("UNITY_EDITOR"), Conditional("DEVELOPMENT_BUILD")]
        public static void WriteAck(string status, string targetMessageId, string correlationId, string details = null)
        {
            if (!AIForwardPolicy.ShouldEmit("ack", new MessageFields
            {
                Status = status
            })) return;

            var priority = (status == "failed") ? "high" : "normal";
            var payload = new JsonObject()
                .Add("status", status)
                .AddIfNotEmpty("targetMessageId", targetMessageId)
                .AddIfNotEmpty("details", details);

            WriteEnvelope("ack", "ack", priority, correlationId, payload, causationId: targetMessageId);
        }

        /// <summary>
        /// 写入心跳事件，表明 Unity Editor 仍然存活。
        /// agent 接入包收到后更新 unity-heartbeat.json，不会转发。
        /// </summary>
        [Conditional("UNITY_EDITOR"), Conditional("DEVELOPMENT_BUILD")]
        public static void WriteHeartbeat(string state = "editor-idle", string correlationId = null)
        {
            var payload = new JsonObject()
                .Add("state", state);

            WriteEnvelope("event", "heartbeat", "low", correlationId, payload);
        }

        /// <summary>
        /// 将测试执行结果写入报告文件（artifacts/reports 目录）。
        /// </summary>
        [Conditional("UNITY_EDITOR"), Conditional("DEVELOPMENT_BUILD")]
        public static void WriteReport(string planId, string correlationId, string status, string summary)
        {
            EnsureDirectory(ReportsPath);
            var sentAt = DateTimeOffset.UtcNow.ToString("O", System.Globalization.CultureInfo.InvariantCulture);
            var reportId = "report-" + (string.IsNullOrEmpty(correlationId) ? Guid.NewGuid().ToString("N") : correlationId);
            var effectivePlanId = string.IsNullOrEmpty(planId) ? correlationId : planId;

            var stepResult = new JsonObject()
                .Add("stepId", "step-1")
                .Add("status", "passed")
                .Add("message", "测试执行完成")
                .Add("durationMs", 0L);

            var timelineEntry = new JsonObject()
                .Add("sentAt", sentAt)
                .Add("message", summary);

            var report = new JsonObject()
                .Add("reportId", reportId)
                .Add("planId", effectivePlanId)
                .Add("status", status)
                .Add("summary", summary)
                .Add("results", new JsonArray().Add(stepResult))
                .Add("artifacts", new JsonArray())
                .Add("timeline", new JsonArray().Add(timelineEntry));

            var fileName = SanitizeFileName(reportId) + "-" + SanitizeFileName(sentAt) + ".json";
            AtomicWrite(Path.Combine(ReportsPath, fileName), report.ToString());
        }

        /// <summary>
        /// 将所有字段组装为 Envelope 并原子写入 unity2skill inbox。
        ///
        /// 写入前检查 session 状态：只有 connected 或 suspended 才允许写入。
        /// disconnected / 无会话时静默丢弃，避免无效消息堆积在总线。
        /// </summary>
        private static void WriteEnvelope(
            string kind,
            string type,
            string priority,
            string correlationId,
            JsonObject payload,
            string causationId = null)
        {
            // 检查 session 状态：只有 connected 或 suspended 才写入
            var (sessionId, sessionStatus) = GetActiveSession();
            if (sessionStatus != "connected" && sessionStatus != "suspended") return;

            EnsureDirectory(UnityToSkillInboxPath);

            var messageId = "unity-" + Guid.NewGuid().ToString("N");
            var sentAt = DateTimeOffset.UtcNow.ToString("O", System.Globalization.CultureInfo.InvariantCulture);
            var effectiveCorrelationId = string.IsNullOrEmpty(correlationId)
                ? "corr-" + Guid.NewGuid().ToString("N")
                : correlationId;

            // timestamps 只写 sentAt，receivedAt 由接收方（agent 接入包）在取出消息时填写
            var timestamps = new JsonObject()
                .Add("sentAt", sentAt);

            var source = new JsonObject()
                .Add("role", "unity")
                .Add("instanceId", GetInstanceId())
                .Add("transport", "file-queue");

            var envelope = new JsonObject()
                .Add("schemaVersion", SchemaVersion)
                .Add("messageId", messageId)
                .Add("correlationId", effectiveCorrelationId)
                .AddIfNotEmpty("causationId", causationId)
                .AddIfNotEmpty("sessionId", sessionId)
                .Add("kind", kind)
                .Add("type", type)
                .Add("priority", priority)
                .Add("source", source)
                .Add("timestamps", timestamps)
                .Add("payload", payload);

            var fileName = SanitizeFileName(sentAt)
                + "__" + SanitizeFileName(type)
                + "__" + SanitizeFileName(messageId)
                + ".json";

            AtomicWrite(Path.Combine(UnityToSkillInboxPath, fileName), envelope.ToString());
        }

        /// <summary>获取当前 Unity Editor 实例的唯一标识。
        /// 格式：unity-editor-{机器名}-{产品名}
        /// </summary>
        private static string GetInstanceId()
        {
            if (!string.IsNullOrEmpty(_instanceId))
            {
                return _instanceId;
            }
            _instanceId = "unity-editor-" + Environment.MachineName + "-" + Application.productName;
            return _instanceId;
        }

        /// <summary>
        /// 读取当前活跃会话的 sessionId 和 status（1 秒 TTL 缓存）。
        ///
        /// 不依赖 EditorApplication，可在 Runtime 上下文使用。
        /// 文件不存在或解析失败时返回 (null, null)。
        /// </summary>
        private static (string sessionId, string status) GetActiveSession()
        {
            var now = DateTime.UtcNow;
            if ((now - _sessionCacheTime) < SessionCacheTtl)
                return (_cachedSessionId, _cachedSessionStatus);

            _sessionCacheTime    = now;
            _cachedSessionId     = null;
            _cachedSessionStatus = null;

            var sessionPath = Path.Combine(AiDebugRootPath, "runtime", "active-session.json");
            if (!File.Exists(sessionPath))
                return (null, null);

            try
            {
                var json             = File.ReadAllText(sessionPath, System.Text.Encoding.UTF8);
                _cachedSessionStatus = ExtractSessionField(json, "status");
                _cachedSessionId     = ExtractSessionField(json, "sessionId");
            }
            catch { /* 解析失败静默返回 null */ }

            return (_cachedSessionId, _cachedSessionStatus);
        }

        private static string ExtractSessionField(string json, string field)
        {
            var match = System.Text.RegularExpressions.Regex.Match(
                json, "\"" + System.Text.RegularExpressions.Regex.Escape(field) + "\"\\s*:\\s*\"(?<v>[^\"]*)\"");
            return match.Success ? match.Groups["v"].Value : null;
        }

        /// <summary>
        /// 原子写文件：先写临时文件，再 rename 为目标文件。
        /// 防止接收端读取到写入中途的半完整文件。
        /// </summary>
        private static void AtomicWrite(string filePath, string content)
        {
            var tempPath = filePath + ".tmp-" + Guid.NewGuid().ToString("N");
            // 使用无 BOM 的 UTF-8，Node.js JSON.parse 不接受 BOM 开头的文本
            File.WriteAllText(tempPath, content + Environment.NewLine, new UTF8Encoding(false));
            if (File.Exists(filePath))
            {
                File.Delete(filePath);
            }
            File.Move(tempPath, filePath);
        }

        /// <summary>目录不存在时创建。</summary>
        private static void EnsureDirectory(string dirPath)
        {
            if (!Directory.Exists(dirPath))
            {
                Directory.CreateDirectory(dirPath);
            }
        }

        /// <summary>将字符串中不适合作为文件名的字符替换为短横线。</summary>
        private static string SanitizeFileName(string value)
        {
            var result = value ?? string.Empty;
            foreach (var ch in Path.GetInvalidFileNameChars())
            {
                result = result.Replace(ch, '-');
            }
            return result.Replace(':', '-').Replace('.', '-').Replace('/', '-').Replace(' ', '_');
        }
    }
}
