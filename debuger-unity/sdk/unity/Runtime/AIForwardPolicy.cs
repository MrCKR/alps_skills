using System;
using System.IO;
using System.Text.RegularExpressions;
using UnityEngine;

namespace UnityAIDebug
{
    /// <summary>
    /// 消息转发策略文件结构。
    ///
    /// JsonUtility 反序列化要求 public 字段 + [Serializable]。
    /// 字段名与 JSON key 严格对应。
    /// </summary>
    [Serializable]
    public class ForwardPolicyFile
    {
        /// <summary>策略格式版本。</summary>
        public string version = "1";

        /// <summary>
        /// 全不命中时的默认动作。
        /// allow：写入总线；deny：不写入总线。
        /// </summary>
        public string defaultAction = "allow";

        /// <summary>规则列表，从上到下求值，第一条命中即生效。</summary>
        public ForwardRule[] rules = new ForwardRule[0];
    }

    /// <summary>单条转发规则。</summary>
    [Serializable]
    public class ForwardRule
    {
        /// <summary>
        /// 匹配的消息通道。
        /// trigger / log / assert / ack / *（* 匹配全部类型）
        /// </summary>
        public string channel = "*";

        /// <summary>
        /// 匹配的字段路径。
        /// 支持：payload.message / payload.level / payload.status /
        ///       payload.passed / payload.context / type / priority
        /// </summary>
        public string field = "";

        /// <summary>
        /// 匹配模式。
        /// exact / prefix / suffix / contains / regex
        /// </summary>
        public string mode = "exact";

        /// <summary>用于匹配的模式字符串。regex 模式时为正则表达式。</summary>
        public string pattern = "";

        /// <summary>命中时的动作：allow 或 deny。</summary>
        public string action = "allow";
    }

    /// <summary>
    /// 传给 AIForwardPolicy.ShouldEmit 的字段包。
    ///
    /// 只传当前消息类型有意义的字段，其余保持 null。
    /// 这样规则中引用未传字段时不会产生误判（视为"字段不存在"，跳过该规则）。
    /// </summary>
    internal struct MessageFields
    {
        /// <summary>payload.message</summary>
        public string Message;

        /// <summary>payload.level（info / warning / error / exception）</summary>
        public string Level;

        /// <summary>payload.status（accepted / completed / failed / cancelled）</summary>
        public string Status;

        /// <summary>payload.context</summary>
        public string Context;

        /// <summary>payload.passed，布尔序列化为字符串 "true" 或 "false"</summary>
        public string Passed;
    }

    /// <summary>
    /// 消息转发策略评估器。
    ///
    /// 在 AIEventWriter 每次写入前调用 ShouldEmit()，
    /// 决定这条消息是否写入文件总线。
    ///
    /// heartbeat 永远通过，不参与规则求值，确保连接监测不受策略影响。
    ///
    /// 策略加载优先级（高→低）：
    ///   1. .ai-debug/runtime/forward-policy.json   AI 测试期间动态下发
    ///   2. .ai-debug/specs/forward-policy.json     项目默认配置
    ///   3. 内置默认（等效当前行为）
    ///
    /// 缓存：1 秒 TTL，AI 写入新策略后最多 1 秒内生效，无需重启。
    /// </summary>
    internal static class AIForwardPolicy
    {
        private static readonly TimeSpan CacheTtl = TimeSpan.FromSeconds(1.0);
        private static ForwardPolicyFile _cached;
        private static DateTime _cacheTime = DateTime.MinValue;

        /// <summary>
        /// 评估当前消息是否应写入文件总线。
        ///
        /// channel 对应消息类型：trigger / log / assert / ack
        /// fields 包含当前消息与规则匹配相关的字段值。
        /// </summary>
        internal static bool ShouldEmit(string channel, MessageFields fields)
        {
            // heartbeat 不参与策略，永远写入
            if (channel == "heartbeat")
            {
                return true;
            }

            var policy = GetPolicy();

            foreach (var rule in policy.rules)
            {
                if (!MatchesChannel(rule.channel, channel))
                {
                    continue;
                }

                var value = ResolveField(rule.field, channel, fields);

                // 字段不存在则跳过该规则，避免误判
                if (value == null)
                {
                    continue;
                }

                if (MatchesPattern(rule.mode, rule.pattern, value))
                {
                    return rule.action == "allow";
                }
            }

            return policy.defaultAction == "allow";
        }

        /// <summary>
        /// 读取策略文件并缓存。
        ///
        /// TTL 过期后重新读取，支持 AI 动态下发后自动热更新。
        /// 读取或解析失败时静默回退到内置默认策略，不抛异常，不影响消息写入流程。
        /// </summary>
        private static ForwardPolicyFile GetPolicy()
        {
            var now = DateTime.Now;
            if (_cached != null && (now - _cacheTime) < CacheTtl)
            {
                return _cached;
            }

            ForwardPolicyFile policy = null;

            try
            {
                var root        = AIEventWriter.AiDebugRootPath;
                var runtimePath = Path.Combine(root, "runtime", "forward-policy.json");
                var specsPath   = Path.Combine(root, "specs",   "forward-policy.json");

                if (File.Exists(runtimePath))
                {
                    policy = TryParse(File.ReadAllText(runtimePath, System.Text.Encoding.UTF8));
                }

                if (policy == null && File.Exists(specsPath))
                {
                    policy = TryParse(File.ReadAllText(specsPath, System.Text.Encoding.UTF8));
                }
            }
            catch
            {
                // 路径不可用（如沙箱限制）时静默兜底
            }

            _cached    = policy ?? BuiltinDefault();
            _cacheTime = now;
            return _cached;
        }

        /// <summary>
        /// 尝试将 JSON 字符串解析为策略对象。
        /// 解析失败返回 null，由调用方决定是否回退到下一优先级。
        /// </summary>
        private static ForwardPolicyFile TryParse(string json)
        {
            try
            {
                // 剥除 UTF-8 BOM
                if (!string.IsNullOrEmpty(json) && json[0] == '\uFEFF')
                {
                    json = json.Substring(1);
                }

                var result = JsonUtility.FromJson<ForwardPolicyFile>(json);
                return result != null ? result : null;
            }
            catch
            {
                return null;
            }
        }

        /// <summary>
        /// 内置默认策略。
        ///
        /// 等效于现有过滤行为：
        ///   - log(info)     不写总线
        ///   - log(warning)  不写总线
        ///   - ack(accepted) 不写总线
        ///   - 其余全部写总线
        /// </summary>
        private static ForwardPolicyFile BuiltinDefault()
        {
            return new ForwardPolicyFile
            {
                version       = "1",
                defaultAction = "allow",
                rules = new[]
                {
                    new ForwardRule { channel = "log", field = "payload.level",  mode = "exact", pattern = "info",     action = "deny" },
                    new ForwardRule { channel = "log", field = "payload.level",  mode = "exact", pattern = "warning",  action = "deny" },
                    new ForwardRule { channel = "ack", field = "payload.status", mode = "exact", pattern = "accepted", action = "deny" },
                }
            };
        }

        /// <summary>
        /// 判断规则通道是否与当前消息类型匹配。
        /// * 匹配所有类型。
        /// </summary>
        private static bool MatchesChannel(string ruleChannel, string channel)
        {
            return ruleChannel == "*" || ruleChannel == channel;
        }

        /// <summary>
        /// 将字段路径解析为对应的字段值。
        /// 字段不存在时返回 null，规则跳过。
        /// </summary>
        private static string ResolveField(string field, string channel, MessageFields fields)
        {
            switch (field)
            {
                case "type":
                case "channel":         return channel;
                case "payload.message": return fields.Message;
                case "payload.level":   return fields.Level;
                case "payload.status":  return fields.Status;
                case "payload.context": return fields.Context;
                case "payload.passed":  return fields.Passed;
                default:                return null;
            }
        }

        /// <summary>
        /// 按指定模式匹配字段值与模式字符串。
        /// </summary>
        private static bool MatchesPattern(string mode, string pattern, string value)
        {
            if (value == null || pattern == null)
            {
                return false;
            }

            switch (mode)
            {
                case "exact":    return string.Equals(value, pattern, StringComparison.Ordinal);
                case "prefix":   return value.StartsWith(pattern, StringComparison.Ordinal);
                case "suffix":   return value.EndsWith(pattern,   StringComparison.Ordinal);
                case "contains": return value.IndexOf(pattern,    StringComparison.Ordinal) >= 0;
                case "regex":    return Regex.IsMatch(value, pattern);
                default:         return false;
            }
        }
    }
}
