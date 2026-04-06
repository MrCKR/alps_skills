/**
 * 文件系统工具函数。
 *
 * 封装常用的文件操作，统一处理错误边界，
 * 供 transport、extension 和 CLI 脚本复用。
 */

import fs from "node:fs/promises";
import path from "node:path";

/** 确保目录存在，不存在时递归创建。 */
export async function ensureDir(dirPath: string): Promise<void> {
  await fs.mkdir(dirPath, { recursive: true });
}

/**
 * 原子写入 JSON 文件。
 *
 * 先写入临时文件，再 rename 为目标文件，防止并发读取时看到半写内容。
 */
export async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  await ensureDir(path.dirname(filePath));
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tempPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  await fs.rename(tempPath, filePath);
}

/**
 * 读取 JSON 文件并解析。
 *
 * 文件不存在时返回 undefined，其他错误继续抛出。
 */
export async function readJsonFile<T>(filePath: string): Promise<T | undefined> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    // 剥除 UTF-8 BOM（C# Encoding.UTF8 默认写出 BOM，JSON.parse 无法处理）
    const content = raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw;
    return JSON.parse(content) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

/**
 * 将文件从 source 移动到 target。
 *
 * 目标目录不存在时自动创建。
 */
export async function moveFile(sourcePath: string, targetPath: string): Promise<void> {
  await ensureDir(path.dirname(targetPath));
  await fs.rename(sourcePath, targetPath);
}

/**
 * 判断指定 pid 的进程是否存活。
 *
 * 通过发送信号 0 探测，不实际发送信号。
 */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * 递归复制目录。
 *
 * 若目标目录已存在，先删除再复制，确保内容完整替换。
 * 用于将 Unity SDK 包安装到项目 Packages 目录。
 */
export async function copyDirectory(sourceDir: string, targetDir: string): Promise<void> {
  await fs.rm(targetDir, { recursive: true, force: true });
  await fs.mkdir(path.dirname(targetDir), { recursive: true });
  await fs.cp(sourceDir, targetDir, { recursive: true });
}

/**
 * 读取目录下所有文件名，并按字典序排序。
 *
 * 目录不存在时返回空数组。只返回文件，不递归子目录。
 */
export async function listFiles(dirPath: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    return entries
      // 只处理 .json 文件，排除 C# AtomicWrite 产生的 .tmp-* 中间文件
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => entry.name)
      .sort((left, right) => left.localeCompare(right));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
}
