#if UNITY_EDITOR
using UnityEditor;

namespace UnityAIDebug
{
    /// <summary>
    /// SDK 内置命令集，在 Editor 加载时自动注册到 AICommandRegistry。
    ///
    /// 包含通用 Unity Editor 控制命令，项目侧无需任何配置即可直接使用：
    ///   ping             - 测试链路连通性
    ///   cancel           - 取消当前任务
    ///   enter_play_mode  - 进入 PlayMode，进入后写 trigger(playmode_started)
    ///   exit_play_mode   - 退出 PlayMode，退出后写 trigger(playmode_stopped)
    ///   pause_play_mode  - 暂停 PlayMode
    ///   resume_play_mode - 恢复 PlayMode
    ///
    /// enter_play_mode / exit_play_mode 会触发域重载，correlationId 通过
    /// SessionState 跨域重载传递，确保 trigger 事件的 correlationId 与命令一致。
    /// </summary>
    [InitializeOnLoad]
    public static class BuiltinCommands
    {
        // SessionState 键，跨域重载传递 correlationId
        private const string EnterPlayModeCorrelKey = "debuger-unity.enter-play-mode.correlationId";
        private const string ExitPlayModeCorrelKey  = "debuger-unity.exit-play-mode.correlationId";

        static BuiltinCommands()
        {
            RegisterAll();
            // 每次域重载后重新挂钩，处理跨重载的 PlayMode trigger 写入
            EditorApplication.playModeStateChanged += OnPlayModeStateChanged;
        }

        private static void RegisterAll()
        {
            // ping：测试双向链路是否连通
            AICommandRegistry.Register("ping", ctx =>
            {
                ctx.WriteAck("accepted", "Unity editor accepted ping");
                AIEventWriter.WriteLog("Unity editor received ping", "info", ctx.CorrelationId, "ping");
                ctx.WriteAck("completed", "Unity editor completed ping");
            });

            // cancel：标记当前任务为已取消
            AICommandRegistry.Register("cancel", ctx =>
            {
                ctx.WriteAck("cancelled", "Unity editor marked current task as cancelled");
                AIEventWriter.WriteLog("Received cancel command", "warning", ctx.CorrelationId, "cancel");
            });

            // enter_play_mode：进入 PlayMode
            // 设置 isPlaying = true 会触发域重载，correlationId 存入 SessionState 供重载后使用
            AICommandRegistry.Register("enter_play_mode", ctx =>
            {
                if (EditorApplication.isPlaying)
                {
                    ctx.WriteAck("failed", "Already in play mode");
                    return;
                }

                ctx.WriteAck("accepted", "Entering play mode");
                SessionState.SetString(EnterPlayModeCorrelKey, ctx.CorrelationId);
                EditorApplication.isPlaying = true;
            });

            // exit_play_mode：退出 PlayMode
            AICommandRegistry.Register("exit_play_mode", ctx =>
            {
                if (!EditorApplication.isPlaying)
                {
                    ctx.WriteAck("failed", "Not in play mode");
                    return;
                }

                ctx.WriteAck("accepted", "Exiting play mode");
                SessionState.SetString(ExitPlayModeCorrelKey, ctx.CorrelationId);
                EditorApplication.isPlaying = false;
            });

            // pause_play_mode：暂停 PlayMode（仅在运行中有效）
            AICommandRegistry.Register("pause_play_mode", ctx =>
            {
                if (!EditorApplication.isPlaying)
                {
                    ctx.WriteAck("failed", "Not in play mode");
                    return;
                }

                EditorApplication.isPaused = true;
                ctx.WriteAck("completed", "Play mode paused");
            });

            // resume_play_mode：恢复已暂停的 PlayMode
            AICommandRegistry.Register("resume_play_mode", ctx =>
            {
                if (!EditorApplication.isPlaying)
                {
                    ctx.WriteAck("failed", "Not in play mode");
                    return;
                }

                EditorApplication.isPaused = false;
                ctx.WriteAck("completed", "Play mode resumed");
            });

            // read_compile_status：读取当前或最近一次编译状态摘要
            AICommandRegistry.Register("read_compile_status", ctx =>
            {
                ctx.WriteAck("completed", AICompilationWatcher.GetStatusSummary());
            });
        }

        /// <summary>
        /// 监听 PlayMode 状态变化，在状态稳定后写 trigger。
        ///
        /// 通过 SessionState 获取跨域重载传递的 correlationId。
        /// 只有在收到对应命令（correlationId 有值）时才写 trigger，
        /// 用户手动点击 Play/Stop 按钮不触发。
        /// </summary>
        private static void OnPlayModeStateChanged(PlayModeStateChange state)
        {
            if (state == PlayModeStateChange.EnteredPlayMode)
            {
                var correlId = SessionState.GetString(EnterPlayModeCorrelKey, string.Empty);
                if (!string.IsNullOrEmpty(correlId))
                {
                    SessionState.EraseString(EnterPlayModeCorrelKey);
                    AIEventWriter.WriteTrigger("playmode_started", correlId, "enter_play_mode");
                }
            }
            else if (state == PlayModeStateChange.EnteredEditMode)
            {
                var correlId = SessionState.GetString(ExitPlayModeCorrelKey, string.Empty);
                if (!string.IsNullOrEmpty(correlId))
                {
                    SessionState.EraseString(ExitPlayModeCorrelKey);
                    AIEventWriter.WriteTrigger("playmode_stopped", correlId, "exit_play_mode");
                }
            }
        }
    }
}
#endif
