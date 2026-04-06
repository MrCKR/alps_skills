using System.Diagnostics;

namespace UnityAIDebug
{
    /// <summary>
    /// Unity 侧对外暴露的统一调试入口。
    ///
    /// 用 [Conditional] 而非 #if 包裹，原因：
    ///   - 用户代码可以自由调用这些方法，无需任何 #if 保护
    ///   - 编译器在非 UNITY_EDITOR / DEVELOPMENT_BUILD 下自动删除所有调用点
    ///   - 方法体仍编译进项目，但 IL2CPP Managed Stripping 会清除未被调用的代码
    ///
    /// 多条 [Conditional] 是 OR 关系：任意一个宏成立，调用点都保留。
    /// </summary>
    public static class AIDebug
    {
        /// <summary>
        /// 触发一个值得 agent 关注的调试事件。
        /// 适合用于关键状态变化、异常路径、值得分析的行为节点。
        /// </summary>
        [Conditional("UNITY_EDITOR"), Conditional("DEVELOPMENT_BUILD")]
        public static void Trigger(string message, string correlationId = null, string context = null)
        {
            AIEventWriter.WriteTrigger(message, correlationId, context);
        }

        /// <summary>
        /// 写一条结构化调试日志。
        /// error / exception 级别自动提升优先级，agent 接入包收到后立即转发。
        /// </summary>
        [Conditional("UNITY_EDITOR"), Conditional("DEVELOPMENT_BUILD")]
        public static void Log(string message, string level = "info", string correlationId = null, string context = null)
        {
            AIEventWriter.WriteLog(message, level, correlationId, context);
        }

        /// <summary>
        /// 写一条断言结果。
        /// 断言失败时优先级自动提升为 high，agent 接入包收到后立即通知。
        /// </summary>
        [Conditional("UNITY_EDITOR"), Conditional("DEVELOPMENT_BUILD")]
        public static void Assert(bool passed, string message, string correlationId = null, string context = null)
        {
            AIEventWriter.WriteAssert(passed, message, correlationId, context);
        }
    }
}
