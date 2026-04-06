#if UNITY_EDITOR
using UnityEditor;
using UnityEngine;

namespace UnityAIDebug
{
    /// <summary>
    /// 定时写 Unity Editor 心跳，并监测 agent 连接是否存活。
    ///
    /// 只要 active-session.json 显示 agent 状态为 connected，才写心跳。
    /// agent 断开后停止写心跳，打印一次警告；恢复后自动继续写。
    /// 其他事件（trigger / assert / log / ack）不受此影响，继续正常写入队列。
    ///
    /// session 状态读取通过 AISession.Get() 共享缓存，不重复读文件。
    /// </summary>
    [InitializeOnLoad]
    public static class AIHeartbeat
    {
        private static double _nextHeartbeatTime;
        private static bool   _wasAgentConnected;
        private static bool   _disconnectWarned;

        static AIHeartbeat()
        {
            EditorApplication.update += OnEditorUpdate;
        }

        private static void OnEditorUpdate()
        {
            if (EditorApplication.timeSinceStartup < _nextHeartbeatTime)
            {
                return;
            }

            _nextHeartbeatTime = EditorApplication.timeSinceStartup + 5.0d;

            var (_, status) = AISession.Get();
            var agentAlive  = (status == "connected");

            if (agentAlive)
            {
                // agent 在线：写心跳，重置断开警告标志
                if (!_wasAgentConnected)
                {
                    _wasAgentConnected = true;
                    _disconnectWarned  = false;
                    Debug.Log("[AIDebug] Agent 已连接，开始写入心跳。");
                }
                // 根据实际状态写入 heartbeat：运行中 vs 编辑器空闲
                var state = EditorApplication.isPlaying ? "play-mode" : "editor-idle";
                AIEventWriter.WriteHeartbeat(state);
            }
            else
            {
                // agent 离线：停止写心跳，只警告一次
                if (_wasAgentConnected && !_disconnectWarned)
                {
                    _disconnectWarned  = true;
                    _wasAgentConnected = false;
                    Debug.LogWarning("[AIDebug] Agent 连接已断开，暂停心跳写入。其他事件（Trigger/Assert/Log）继续正常输出。");
                }
            }
        }
    }
}
#endif
