#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEditor.Compilation;

namespace UnityAIDebug
{
    /// <summary>
    /// 监听 Unity Editor 脚本编译过程，并把编译结果摘要写入 Unity AI Debug 总线。
    ///
    /// 目标不是逐条镜像 Console，而是给 agent 一个稳定、低噪音的编译摘要：
    /// - 编译成功：写 trigger，包含 assemblies / warnings 摘要
    /// - 编译失败：写 error log，包含 errors / warnings 与前几条样例
    ///
    /// 同时通过 SessionState 持久化“当前编译中的汇总状态”和“上一轮编译摘要”，
    /// 供内置命令 read_compile_status 主动读取。
    /// </summary>
    [InitializeOnLoad]
    public static class AICompilationWatcher
    {
        private const int MaxSamples = 8;
        private const int MaxLineLength = 220;

        private const string CurrentCorrelationIdKey = "debuger-unity.compile.current.correlationId";
        private const string CurrentStartedAtKey     = "debuger-unity.compile.current.startedAt";
        private const string CurrentAssembliesKey    = "debuger-unity.compile.current.assemblies";
        private const string CurrentErrorsKey        = "debuger-unity.compile.current.errors";
        private const string CurrentWarningsKey      = "debuger-unity.compile.current.warnings";
        private const string CurrentSamplesKey       = "debuger-unity.compile.current.samples";
        private const string LastSummaryKey          = "debuger-unity.compile.last.summary";
        private const string LastFinishedAtKey       = "debuger-unity.compile.last.finishedAt";

        static AICompilationWatcher()
        {
            CompilationPipeline.compilationStarted += OnCompilationStarted;
            CompilationPipeline.assemblyCompilationFinished += OnAssemblyCompilationFinished;
            CompilationPipeline.compilationFinished += OnCompilationFinished;
        }

        /// <summary>
        /// 返回当前编译状态摘要，供 read_compile_status 命令主动查询。
        ///
        /// 若正在编译，则返回进行中的累计信息；
        /// 若当前空闲，则返回上一轮编译结果；
        /// 若尚无历史记录，则返回“无记录”。
        /// </summary>
        public static string GetStatusSummary()
        {
            if (EditorApplication.isCompiling)
            {
                var startedAt = SessionState.GetString(CurrentStartedAtKey, string.Empty);
                var assemblies = SessionState.GetInt(CurrentAssembliesKey, 0);
                var errors = SessionState.GetInt(CurrentErrorsKey, 0);
                var warnings = SessionState.GetInt(CurrentWarningsKey, 0);
                var samples = SessionState.GetString(CurrentSamplesKey, string.Empty);

                var summary = $"Unity is compiling. startedAt={startedAt}, assemblies={assemblies}, errors={errors}, warnings={warnings}";
                if (!string.IsNullOrEmpty(samples))
                {
                    summary += "\nSamples:\n" + samples;
                }
                return summary;
            }

            var lastSummary = SessionState.GetString(LastSummaryKey, string.Empty);
            var finishedAt = SessionState.GetString(LastFinishedAtKey, string.Empty);
            if (string.IsNullOrEmpty(lastSummary))
            {
                return "Unity editor idle. No compilation record yet.";
            }

            return $"Unity editor idle. Last compile finishedAt={finishedAt}. {lastSummary}";
        }

        /// <summary>
        /// 编译开始时初始化一次新的统计上下文。
        /// correlationId 贯穿整轮编译，便于消息聚合。
        /// </summary>
        private static void OnCompilationStarted(object _)
        {
            SessionState.SetString(CurrentCorrelationIdKey, "compile-" + Guid.NewGuid().ToString("N"));
            SessionState.SetString(CurrentStartedAtKey, DateTimeOffset.UtcNow.ToString("O", System.Globalization.CultureInfo.InvariantCulture));
            SessionState.SetInt(CurrentAssembliesKey, 0);
            SessionState.SetInt(CurrentErrorsKey, 0);
            SessionState.SetInt(CurrentWarningsKey, 0);
            SessionState.SetString(CurrentSamplesKey, string.Empty);
        }

        /// <summary>
        /// 每个程序集编译完成时累计 errors / warnings，并采样前几条消息。
        ///
        /// 不在这里直接写总线，避免一轮编译产生过多噪音。
        /// 最终统一在 compilationFinished 时发一条摘要消息。
        /// </summary>
        private static void OnAssemblyCompilationFinished(string assemblyPath, CompilerMessage[] messages)
        {
            SessionState.SetInt(CurrentAssembliesKey, SessionState.GetInt(CurrentAssembliesKey, 0) + 1);

            var errors = SessionState.GetInt(CurrentErrorsKey, 0);
            var warnings = SessionState.GetInt(CurrentWarningsKey, 0);
            var samples = LoadSamples();

            for (var i = 0; i < messages.Length; i += 1)
            {
                var message = messages[i];
                if (message.type == CompilerMessageType.Error)
                {
                    errors += 1;
                }
                else if (message.type == CompilerMessageType.Warning)
                {
                    warnings += 1;
                }
                else
                {
                    continue;
                }

                if (samples.Count >= MaxSamples)
                {
                    continue;
                }

                samples.Add(FormatCompilerMessage(assemblyPath, message));
            }

            SessionState.SetInt(CurrentErrorsKey, errors);
            SessionState.SetInt(CurrentWarningsKey, warnings);
            SaveSamples(samples);
        }

        /// <summary>
        /// 编译结束时统一发一条摘要消息。
        ///
        /// 成功：trigger("compilation_succeeded: ...")
        /// 失败：error log("compilation_failed: ...")
        /// </summary>
        private static void OnCompilationFinished(object _)
        {
            var correlationId = SessionState.GetString(CurrentCorrelationIdKey, string.Empty);
            var assemblies = SessionState.GetInt(CurrentAssembliesKey, 0);
            var errors = SessionState.GetInt(CurrentErrorsKey, 0);
            var warnings = SessionState.GetInt(CurrentWarningsKey, 0);
            var samples = SessionState.GetString(CurrentSamplesKey, string.Empty);
            var finishedAt = DateTimeOffset.UtcNow.ToString("O", System.Globalization.CultureInfo.InvariantCulture);

            if (string.IsNullOrEmpty(correlationId))
            {
                return;
            }

            var summary = $"assemblies={assemblies}, errors={errors}, warnings={warnings}";
            var details = string.IsNullOrEmpty(samples)
                ? summary
                : summary + "\n" + samples;

            if (errors > 0)
            {
                AIEventWriter.WriteLog("compilation_failed: " + details, "error", correlationId, nameof(AICompilationWatcher));
                SessionState.SetString(LastSummaryKey, "compilation_failed: " + summary);
            }
            else
            {
                AIEventWriter.WriteTrigger("compilation_succeeded: " + details, correlationId, nameof(AICompilationWatcher));
                SessionState.SetString(LastSummaryKey, "compilation_succeeded: " + summary);
            }

            SessionState.SetString(LastFinishedAtKey, finishedAt);
            SessionState.SetString(CurrentCorrelationIdKey, string.Empty);
            SessionState.SetString(CurrentStartedAtKey, string.Empty);
            SessionState.SetInt(CurrentAssembliesKey, 0);
            SessionState.SetInt(CurrentErrorsKey, 0);
            SessionState.SetInt(CurrentWarningsKey, 0);
            SessionState.SetString(CurrentSamplesKey, string.Empty);
        }

        /// <summary>
        /// 读取当前采样消息列表。
        /// SessionState 只存字符串，这里用换行拼接做最小序列化。
        /// </summary>
        private static List<string> LoadSamples()
        {
            var raw = SessionState.GetString(CurrentSamplesKey, string.Empty);
            if (string.IsNullOrEmpty(raw))
            {
                return new List<string>();
            }

            return new List<string>(raw.Split(new[] { "\n" }, StringSplitOptions.RemoveEmptyEntries));
        }

        /// <summary>
        /// 将采样消息列表写回 SessionState。
        /// </summary>
        private static void SaveSamples(List<string> samples)
        {
            SessionState.SetString(CurrentSamplesKey, string.Join("\n", samples.ToArray()));
        }

        /// <summary>
        /// 将 CompilerMessage 格式化为单行摘要，便于塞进 trigger / log 文本。
        /// </summary>
        private static string FormatCompilerMessage(string assemblyPath, CompilerMessage message)
        {
            var level = message.type == CompilerMessageType.Error ? "Error" : "Warning";
            var fileName = string.IsNullOrEmpty(message.file)
                ? Path.GetFileName(assemblyPath)
                : Path.GetFileName(message.file);
            var line = message.line > 0 ? ":" + message.line : string.Empty;
            var text = $"[{level}] {fileName}{line} {message.message}";
            return TrimLine(text, MaxLineLength);
        }

        /// <summary>
        /// 截断过长行，避免单条编译摘要挤爆对话窗口。
        /// </summary>
        private static string TrimLine(string line, int maxLength)
        {
            if (string.IsNullOrEmpty(line) || line.Length <= maxLength)
            {
                return line;
            }

            return line.Substring(0, maxLength - 3) + "...";
        }
    }
}
#endif
