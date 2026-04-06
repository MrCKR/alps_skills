#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;
using UnityEditor;

namespace UnityAIDebug
{
    /// <summary>
    /// 轮询 skill → unity 队列，按时间顺序批量消费命令。
    ///
    /// 每 500ms 扫描一次 inbox。消费分两阶段：
    ///   Phase 1：将 inbox 所有文件一次性移入 processing 并读取 JSON（不执行）。
    ///   Phase 2：按 sentAt 排序后逐条校验 sessionId，通过后再执行。
    ///
    /// sessionId 校验规则：
    ///   - 命令的 sessionId 必须与当前 active-session.json 中的 sessionId 一致
    ///   - 不一致或无活跃 session 时移入 failed/，打 error 日志，不执行
    ///   - 命令无 sessionId 字段（旧格式）→ 拒绝执行
    ///
    /// 未注册的命令类型写 ack(failed) 并记录 error 日志。
    /// </summary>
    [InitializeOnLoad]
    public static class AICommandConsumer
    {
        private static double _nextPollTime;

        static AICommandConsumer()
        {
            EditorApplication.update += OnEditorUpdate;
        }

        private static void OnEditorUpdate()
        {
            if (EditorApplication.timeSinceStartup < _nextPollTime)
            {
                return;
            }

            _nextPollTime = EditorApplication.timeSinceStartup + 0.5d;

            try
            {
                ProcessInbox();
            }
            catch (Exception ex)
            {
                AIEventWriter.WriteLog($"AICommandConsumer failed: {ex.Message}", "error", context: "AICommandConsumer");
            }
        }

        private static void ProcessInbox()
        {
            var queueRoot  = Path.Combine(AIEventWriter.AiDebugRootPath, "bus", "skill2unity");
            var inbox      = Path.Combine(queueRoot, "inbox");
            var processing = Path.Combine(queueRoot, "processing");
            var done       = Path.Combine(queueRoot, "done");
            var failed     = Path.Combine(queueRoot, "failed");

            Directory.CreateDirectory(inbox);
            Directory.CreateDirectory(processing);
            Directory.CreateDirectory(done);
            Directory.CreateDirectory(failed);

            var inboxFiles = Directory.GetFiles(inbox, "*.json");
            if (inboxFiles.Length == 0)
            {
                return;
            }

            // Phase 1：将所有 inbox 文件一次性移入 processing 并读取 JSON
            var batch = new List<CommandEntry>(inboxFiles.Length);
            foreach (var sourcePath in inboxFiles)
            {
                var fileName       = Path.GetFileName(sourcePath);
                var processingPath = Path.Combine(processing, fileName);
                try
                {
                    File.Move(sourcePath, processingPath);
                }
                catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException)
                {
                    // 文件已被其他进程处理，跳过
                    continue;
                }

                var json      = File.ReadAllText(processingPath);
                var sentAt    = ExtractString(json, "sentAt");
                var sessionId = ExtractString(json, "sessionId");
                batch.Add(new CommandEntry(processingPath, fileName, json, sentAt, sessionId));
            }

            // Phase 2：按 sentAt 排序，校验 sessionId，通过后执行
            batch.Sort((a, b) => string.CompareOrdinal(a.SentAt, b.SentAt));

            // 读取当前活跃 session（共享缓存，1 秒内只读一次文件）
            var (activeSessionId, activeStatus) = AISession.Get();
            var sessionValid = activeStatus == "connected" || activeStatus == "suspended";

            foreach (var entry in batch)
            {
                // 无活跃 session 或 sessionId 不匹配 → 拒绝
                if (!sessionValid
                    || string.IsNullOrEmpty(entry.SessionId)
                    || entry.SessionId != activeSessionId)
                {
                    var reason = !sessionValid
                        ? $"无活跃连接（status={activeStatus ?? "无"}）"
                        : string.IsNullOrEmpty(entry.SessionId)
                            ? "命令缺少 sessionId 字段"
                            : $"sessionId 不匹配（命令={entry.SessionId} 当前={activeSessionId}）";

                    AIEventWriter.WriteLog(
                        $"命令已拒绝：{reason}。文件={entry.FileName}",
                        "error", context: "AICommandConsumer");

                    if (File.Exists(entry.ProcessingPath))
                        File.Move(entry.ProcessingPath, Path.Combine(failed, entry.FileName));

                    continue;
                }

                // sessionId 校验通过 → 执行命令
                try
                {
                    ExecuteCommand(entry.Json);
                    File.Move(entry.ProcessingPath, Path.Combine(done, entry.FileName));
                }
                catch (Exception ex)
                {
                    AIEventWriter.WriteLog(
                        $"Command execution failed: {ex.Message}", "error", context: "AICommandConsumer");
                    if (File.Exists(entry.ProcessingPath))
                        File.Move(entry.ProcessingPath, Path.Combine(failed, entry.FileName));
                }
            }
        }

        /// <summary>
        /// 从 JSON 构建 CommandContext，通过注册表查找并执行 handler。
        /// 未找到 handler 时写 ack(failed) 并记录 error 日志。
        /// </summary>
        private static void ExecuteCommand(string json)
        {
            var ctx = CommandContext.FromJson(json);

            if (!AICommandRegistry.TryExecute(ctx))
            {
                ctx.WriteAck("failed", $"Unknown command type: {ctx.Type}");
                AIEventWriter.WriteLog(
                    $"Unknown command type: {ctx.Type}", "error", ctx.CorrelationId, "AICommandConsumer");
            }
        }

        /// <summary>从 Envelope JSON 提取顶层字符串字段。</summary>
        private static string ExtractString(string json, string fieldName)
        {
            var match = Regex.Match(
                json, "\"" + Regex.Escape(fieldName) + "\"\\s*:\\s*\"(?<value>[^\"]*)\"");
            return match.Success ? match.Groups["value"].Value : string.Empty;
        }

        /// <summary>
        /// 批量命令处理的临时数据容器。
        /// 持有 processing 路径、文件名、原始 JSON、sentAt 和 sessionId。
        /// </summary>
        private sealed class CommandEntry
        {
            public readonly string ProcessingPath;
            public readonly string FileName;
            public readonly string Json;
            public readonly string SentAt;
            /// <summary>从 Envelope 提取的 sessionId，用于校验是否属于当前 session。</summary>
            public readonly string SessionId;

            public CommandEntry(
                string processingPath, string fileName,
                string json, string sentAt, string sessionId)
            {
                ProcessingPath = processingPath;
                FileName       = fileName;
                Json           = json;
                SentAt         = sentAt;
                SessionId      = sessionId;
            }
        }
    }
}
#endif
