using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace UnityAIDebug
{
    /// <summary>
    /// 轻量 JSON 对象构建器。
    ///
    /// 将字段名与序列化逻辑分离，避免把字段名硬编码进字符串拼接代码。
    /// 支持字符串、布尔、整数、浮点数和嵌套对象/数组。
    /// 不依赖任何外部库，可在所有 Unity 版本中使用。
    /// </summary>
    internal sealed class JsonObject
    {
        private readonly List<(string Key, string RawValue)> _fields
            = new List<(string, string)>();

        /// <summary>添加字符串字段，值自动转义。</summary>
        public JsonObject Add(string key, string value)
        {
            _fields.Add((key, QuoteString(value)));
            return this;
        }

        /// <summary>添加布尔字段。</summary>
        public JsonObject Add(string key, bool value)
        {
            _fields.Add((key, value ? "true" : "false"));
            return this;
        }

        /// <summary>添加整数字段。</summary>
        public JsonObject Add(string key, long value)
        {
            _fields.Add((key, value.ToString(CultureInfo.InvariantCulture)));
            return this;
        }

        /// <summary>添加浮点字段，保留 3 位小数。</summary>
        public JsonObject Add(string key, double value)
        {
            _fields.Add((key, value.ToString("F3", CultureInfo.InvariantCulture)));
            return this;
        }

        /// <summary>添加嵌套 JSON 对象字段。</summary>
        public JsonObject Add(string key, JsonObject nested)
        {
            _fields.Add((key, nested.ToString()));
            return this;
        }

        /// <summary>添加 JSON 数组字段。</summary>
        public JsonObject Add(string key, JsonArray array)
        {
            _fields.Add((key, array.ToString()));
            return this;
        }

        /// <summary>
        /// 仅当值不为空时才添加字符串字段，适合可选字段（如 causationId、context）。
        /// </summary>
        public JsonObject AddIfNotEmpty(string key, string value)
        {
            if (!string.IsNullOrEmpty(value))
            {
                _fields.Add((key, QuoteString(value)));
            }
            return this;
        }

        /// <summary>序列化为 JSON 字符串。</summary>
        public override string ToString()
        {
            var sb = new StringBuilder("{");
            for (var i = 0; i < _fields.Count; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append('"');
                sb.Append(_fields[i].Key);
                sb.Append('"');
                sb.Append(':');
                sb.Append(_fields[i].RawValue);
            }
            sb.Append('}');
            return sb.ToString();
        }

        /// <summary>将字符串包裹为 JSON 字符串字面量（带引号，内容转义）。</summary>
        internal static string QuoteString(string value)
        {
            var escaped = (value ?? string.Empty)
                .Replace("\\", "\\\\")
                .Replace("\"", "\\\"")
                .Replace("\r", "\\r")
                .Replace("\n", "\\n")
                .Replace("\t", "\\t");
            return "\"" + escaped + "\"";
        }
    }

    /// <summary>
    /// 轻量 JSON 数组构建器，配合 JsonObject 使用。
    /// </summary>
    internal sealed class JsonArray
    {
        private readonly List<string> _items = new List<string>();

        /// <summary>追加一个 JSON 对象元素。</summary>
        public JsonArray Add(JsonObject item)
        {
            _items.Add(item.ToString());
            return this;
        }

        /// <summary>追加一个字符串元素，值自动转义。</summary>
        public JsonArray Add(string value)
        {
            _items.Add(JsonObject.QuoteString(value));
            return this;
        }

        /// <summary>序列化为 JSON 数组字符串。</summary>
        public override string ToString()
        {
            return "[" + string.Join(",", _items) + "]";
        }
    }
}
