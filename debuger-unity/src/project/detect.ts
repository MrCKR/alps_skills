/**
 * Unity 项目检测与路径约定。
 *
 * 提供从任意目录向上查找 Unity 项目根目录的能力，
 * 以及统一的 .ai-debug 目录结构定义。
 * 所有脚本和 agent 接入包应通过此文件获取路径，不应硬编码目录名。
 */

import fs from "node:fs/promises";
import path from "node:path";

/** Unity 项目检测结果。 */
export interface UnityProjectInfo {
  /** 当前目录（或其祖先）是否是 Unity 项目。 */
  isUnityProject: boolean;
  /** 项目根目录的绝对路径。 */
  projectRoot: string;
  assetsPath: string;
  packagesPath: string;
  manifestPath: string;
  projectVersionPath: string;
  /** .ai-debug 根目录的路径。 */
  aiDebugRoot: string;
}

/**
 * 从指定目录向上查找 Unity 项目根目录。
 *
 * 判断条件：同时存在 Assets/ 和 Packages/ 目录，
 * 且包含 Packages/manifest.json 或 ProjectSettings/ProjectVersion.txt。
 * 到达文件系统根目录仍未找到时，返回 isUnityProject=false。
 */
export async function findUnityProjectRoot(startDir: string): Promise<UnityProjectInfo> {
  let current = path.resolve(startDir);
  const filesystemRoot = path.parse(current).root;

  while (true) {
    const assetsPath = path.join(current, "Assets");
    const packagesPath = path.join(current, "Packages");
    const manifestPath = path.join(packagesPath, "manifest.json");
    const projectVersionPath = path.join(current, "ProjectSettings", "ProjectVersion.txt");

    if (
      (await exists(assetsPath)) &&
      (await exists(packagesPath)) &&
      ((await exists(manifestPath)) || (await exists(projectVersionPath)))
    ) {
      return {
        isUnityProject: true,
        projectRoot: current,
        assetsPath,
        packagesPath,
        manifestPath,
        projectVersionPath,
        aiDebugRoot: path.join(current, ".ai-debug")
      };
    }

    if (current === filesystemRoot) {
      const resolved = path.resolve(startDir);
      return {
        isUnityProject: false,
        projectRoot: resolved,
        assetsPath: path.join(resolved, "Assets"),
        packagesPath: path.join(resolved, "Packages"),
        manifestPath: path.join(resolved, "Packages", "manifest.json"),
        projectVersionPath: path.join(resolved, "ProjectSettings", "ProjectVersion.txt"),
        aiDebugRoot: path.join(resolved, ".ai-debug")
      };
    }

    current = path.dirname(current);
  }
}

/**
 * 读取 Unity Packages/manifest.json。
 *
 * 不存在时返回空对象，解析失败时抛出错误。
 */
export async function readUnityManifest(projectRoot: string): Promise<Record<string, unknown>> {
  const manifestPath = path.join(projectRoot, "Packages", "manifest.json");
  try {
    const content = await fs.readFile(manifestPath, "utf8");
    return JSON.parse(content) as Record<string, unknown>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return {};
    }
    throw error;
  }
}

/**
 * 返回 .ai-debug 目录下各路径的集合。
 *
 * 所有脚本和 agent 接入包应通过此函数获取路径，不应自行拼接目录名。
 */
export function getAiDebugPaths(projectRoot: string) {
  const root = path.join(projectRoot, ".ai-debug");
  return {
    root,
    busRoot: path.join(root, "bus"),
    /** unity -> skill 方向的队列根目录 */
    unityToSkill: path.join(root, "bus", "unity2skill"),
    /** skill -> unity 方向的队列根目录 */
    skillToUnity: path.join(root, "bus", "skill2unity"),
    runtimeRoot: path.join(root, "runtime"),
    artifactsRoot: path.join(root, "artifacts"),
    reportsRoot: path.join(root, "artifacts", "reports"),
    logsRoot: path.join(root, "artifacts", "logs"),
    /** agent 接入包（extension）的心跳文件，记录接入包是否在线及其类型 */
    agentHeartbeatPath: path.join(root, "runtime", "agent-heartbeat.json"),
    /** Unity 侧最后一次心跳，由 extension 在收到 heartbeat 事件后写入 */
    unityHeartbeatPath: path.join(root, "runtime", "unity-heartbeat.json"),
    /** 当前正在执行的任务状态，由 extension 在收到 ack 时更新 */
    currentTaskPath: path.join(root, "runtime", "current-task.json"),
    /** 项目定义的状态-命令映射表，AI 在运行测试前读取 */
    specsRoot: path.join(root, "specs"),
    /** 测试人员可见的编译计划文件，一个计划对应一个子目录 */
    plansRoot: path.join(root, "plans"),
    /** SDK 安装标记文件，记录安装版本与时间 */
    sdkSentinelPath: path.join(root, "sdk-version.json"),
    /** 当前活跃连接会话，持有者才允许消费消息 */
    activeSessionPath: path.join(root, "runtime", "active-session.json")
  };
}

/** 检查路径是否可访问。 */
async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}
