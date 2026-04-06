#if UNITY_EDITOR
using System;
using System.Collections.Generic;

namespace UnityAIDebug
{
    /// <summary>
    /// 命令注册表：维护 type → handler 映射，供 AICommandConsumer 统一查表分派。
    ///
    /// 内置命令由 BuiltinCommands 在 [InitializeOnLoad] 时自动注册；
    /// 项目侧自定义命令通过 Register() 在各自的 [InitializeOnLoad] 类中注册。
    /// 域重载（Domain Reload）后两者均会重新执行静态构造，自动恢复注册。
    ///
    /// 相同 type 重复注册时，后注册的覆盖前者（项目侧可覆盖内置行为）。
    /// </summary>
    public static class AICommandRegistry
    {
        private static readonly Dictionary<string, Action<CommandContext>> _handlers
            = new Dictionary<string, Action<CommandContext>>();

        /// <summary>
        /// 注册命令处理器。
        ///
        /// 推荐在 [InitializeOnLoad] 静态构造函数中调用，确保域重载后自动重新注册。
        /// 传入 null handler 时忽略，不抛异常。
        /// </summary>
        public static void Register(string commandType, Action<CommandContext> handler)
        {
            if (string.IsNullOrEmpty(commandType) || handler == null)
            {
                return;
            }

            _handlers[commandType] = handler;
        }

        /// <summary>
        /// 尝试查找并执行 ctx.Type 对应的 handler。
        ///
        /// 返回 true：找到 handler 并已执行（handler 内部负责写 ack）。
        /// 返回 false：未注册该命令类型，由调用方决定如何处理。
        /// </summary>
        internal static bool TryExecute(CommandContext ctx)
        {
            if (_handlers.TryGetValue(ctx.Type, out var handler))
            {
                handler(ctx);
                return true;
            }

            return false;
        }
    }
}
#endif
