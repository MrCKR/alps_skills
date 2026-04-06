#if UNITY_EDITOR
using System.Text.RegularExpressions;

namespace UnityAIDebug
{
    /// <summary>
    /// 命令执行上下文，封装当前命令的关键元数据与便捷操作。
    ///
    /// 由 AICommandConsumer 解析 Envelope JSON 后构建，传入命令处理器（Action&lt;CommandContext&gt;）。
    /// handler 通过此对象读取 payload 字段，并调用 WriteAck 回写执行状态。
    /// </summary>
    public class CommandContext
    {
        /// <summary>命令的 messageId，写 ack 时作为 targetMessageId 和 causationId。</summary>
        public readonly string MessageId;

        /// <summary>任务链路标识，写 ack / trigger 时透传，保证同一任务的消息可聚合。</summary>
        public readonly string CorrelationId;

        /// <summary>命令类型（如 ping / enter_play_mode / open_ui）。</summary>
        public readonly string Type;

        // 原始 Envelope JSON，用于提取 payload 字段
        private readonly string _rawJson;

        private CommandContext(string messageId, string correlationId, string type, string rawJson)
        {
            MessageId     = messageId;
            CorrelationId = correlationId;
            Type          = type;
            _rawJson      = rawJson;
        }

        /// <summary>
        /// 从完整的 Envelope JSON 字符串构建 CommandContext。
        /// 由 AICommandConsumer 内部调用，不对外开放。
        /// </summary>
        internal static CommandContext FromJson(string json)
        {
            return new CommandContext(
                messageId:     ExtractString(json, "messageId"),
                correlationId: ExtractString(json, "correlationId"),
                type:          ExtractString(json, "type"),
                rawJson:       json
            );
        }

        /// <summary>
        /// 从 payload 中提取字符串字段。
        ///
        /// 实现上在全 JSON 范围搜索，因 Envelope 顶层字段名与常见 payload 字段名
        /// 无重叠，此方式安全可用。不支持同名嵌套字段的精确定位。
        /// </summary>
        public string GetPayloadString(string key)
        {
            return ExtractString(_rawJson, key);
        }

        /// <summary>
        /// 判断 payload 是否显式包含某个字段。
        ///
        /// 用于区分“未传字段”和“字段值恰好为 0 / false / 空字符串”。
        /// </summary>
        public bool HasPayloadField(string key)
        {
            var pattern = "\"" + Regex.Escape(key) + "\"\\s*:";
            return Regex.IsMatch(_rawJson, pattern);
        }

        /// <summary>
        /// 从 payload 中提取整数字段。
        ///
        /// 同时兼容两种写法：
        ///   - { "amount": 10 }
        ///   - { "amount": "10" }
        /// 未命中或解析失败时返回 defaultValue。
        /// </summary>
        public int GetPayloadInt(string key, int defaultValue = 0)
        {
            var stringValue = ExtractString(_rawJson, key);
            if (!string.IsNullOrEmpty(stringValue) && int.TryParse(stringValue, out var parsedString))
            {
                return parsedString;
            }

            return ExtractInt(_rawJson, key, defaultValue);
        }

        /// <summary>
        /// 从 payload 中提取布尔字段。
        ///
        /// 同时兼容两种写法：
        ///   - { "enabled": true }
        ///   - { "enabled": "true" }
        /// 未命中时返回 defaultValue。
        /// </summary>
        public bool GetPayloadBool(string key, bool defaultValue = false)
        {
            var stringValue = ExtractString(_rawJson, key);
            if (!string.IsNullOrEmpty(stringValue) && bool.TryParse(stringValue, out var parsedString))
            {
                return parsedString;
            }

            return ExtractBool(_rawJson, key, defaultValue);
        }

        /// <summary>
        /// 向 skill 侧写入 ack，自动填充 targetMessageId / causationId / correlationId。
        /// handler 无需自行组装 Envelope，直接调用此方法即可。
        /// </summary>
        public void WriteAck(string status, string details = null)
        {
            AIEventWriter.WriteAck(status, MessageId, CorrelationId, details);
        }

        /// <summary>在 JSON 字符串中提取指定字段的字符串值（首次匹配）。</summary>
        private static string ExtractString(string json, string fieldName)
        {
            var pattern = "\"" + Regex.Escape(fieldName) + "\"\\s*:\\s*\"(?<value>[^\"]*)\"";
            var match   = Regex.Match(json, pattern);
            return match.Success ? match.Groups["value"].Value : string.Empty;
        }

        /// <summary>在 JSON 字符串中提取指定字段的整数字面量。</summary>
        private static int ExtractInt(string json, string fieldName, int defaultValue)
        {
            var pattern = "\"" + Regex.Escape(fieldName) + "\"\\s*:\\s*(?<value>-?[0-9]+)";
            var match   = Regex.Match(json, pattern);
            return match.Success && int.TryParse(match.Groups["value"].Value, out var result)
                ? result
                : defaultValue;
        }

        /// <summary>在 JSON 字符串中提取指定字段的布尔字面量。</summary>
        private static bool ExtractBool(string json, string fieldName, bool defaultValue)
        {
            var pattern = "\"" + Regex.Escape(fieldName) + "\"\\s*:\\s*(?<value>true|false)";
            var match   = Regex.Match(json, pattern);
            return match.Success && bool.TryParse(match.Groups["value"].Value, out var result)
                ? result
                : defaultValue;
        }
    }
}
#endif
