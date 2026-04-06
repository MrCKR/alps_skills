#if UNITY_EDITOR
using System.IO;
using System.Text.RegularExpressions;
using UnityEditor;

namespace UnityAIDebug
{
    /// <summary>
    /// 共享的 active-session 读取工具，带 1 秒 TTL 缓存。
    ///
    /// 供 AIHeartbeat 和 AICommandConsumer 复用，避免重复读取文件。
    /// 使用 EditorApplication.timeSinceStartup 计时，仅限 Editor 使用。
    /// </summary>
    internal static class AISession
    {
        private static string _cachedSessionId;
        private static string _cachedStatus;
        private static double _cacheTime = double.MinValue;
        private const  double CacheTtl   = 1.0;

        /// <summary>
        /// 获取当前活跃会话信息（1 秒缓存）。
        ///
        /// 返回 (sessionId, status)。
        /// 文件不存在、状态非 connected/suspended，或解析失败时 sessionId 为 null。
        /// </summary>
        internal static (string sessionId, string status) Get()
        {
            if (EditorApplication.timeSinceStartup - _cacheTime < CacheTtl)
                return (_cachedSessionId, _cachedStatus);

            _cacheTime       = EditorApplication.timeSinceStartup;
            _cachedSessionId = null;
            _cachedStatus    = null;

            var sessionPath = Path.Combine(
                AIEventWriter.AiDebugRootPath, "runtime", "active-session.json");

            if (!File.Exists(sessionPath))
                return (null, null);

            try
            {
                var json         = File.ReadAllText(sessionPath, System.Text.Encoding.UTF8);
                _cachedStatus    = Extract(json, "status");
                _cachedSessionId = Extract(json, "sessionId");
            }
            catch { /* 解析失败静默返回 null */ }

            return (_cachedSessionId, _cachedStatus);
        }

        private static string Extract(string json, string field)
        {
            var match = Regex.Match(
                json, "\"" + Regex.Escape(field) + "\"\\s*:\\s*\"(?<v>[^\"]*)\"");
            return match.Success ? match.Groups["v"].Value : null;
        }
    }
}
#endif
