/**
 * pi extension 安装脚本。
 *
 * 在 Unity 项目的 .pi/extensions/ 目录下写入薄包装文件 pi-ai-debug.ts，
 * pi 启动时自动发现 .pi/extensions/ 下的 .ts 文件并加载，无需修改 settings.json。
 *
 * 包装文件使用静态相对路径引用 skill 内的实际实现，与绝对路径无关，
 * 换机器或移动项目目录后无需重新安装。
 *
 * 用法：
 *   node --experimental-strip-types install.ts --project /path/to/unity-project
 *
 * 不传 --project 时默认使用当前工作目录。
 */

import fs from "node:fs/promises";
import path from "node:path";
import { getStringFlag, parseArgs } from "../../../src/cli/args.ts";

/** 写入 .pi/extensions/pi-ai-debug.ts 的包装文件内容（静态相对路径）。 */
const WRAPPER_CONTENT = `/**
 * Unity AI Debug extension 入口。
 * 由 install.ts 自动生成，请勿手动修改。
 * 重新安装：node --experimental-strip-types .pi/skills/debuger-unity/sdk/agents/pi/install.ts
 */
export { default } from "../skills/debuger-unity/sdk/agents/pi/pi-ai-debug.ts";
`;

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const projectDir = path.resolve(getStringFlag(args, "project", process.cwd())!);

  const extensionsDir = path.join(projectDir, ".pi", "extensions");
  const wrapperPath = path.join(extensionsDir, "pi-ai-debug.ts");

  // 已存在且内容一致则跳过
  try {
    const existing = await fs.readFile(wrapperPath, "utf8");
    if (existing === WRAPPER_CONTENT) {
      console.log(JSON.stringify({
        ok: true,
        alreadyInstalled: true,
        wrapperPath,
        message: "Extension 已安装，无需重复操作。"
      }, null, 2));
      return;
    }
  } catch {
    // 文件不存在，继续写入
  }

  await fs.mkdir(extensionsDir, { recursive: true });
  await fs.writeFile(wrapperPath, WRAPPER_CONTENT, "utf8");

  console.log(JSON.stringify({
    ok: true,
    alreadyInstalled: false,
    wrapperPath,
    message: "Extension 已安装。在 pi 中执行 /reload 后生效。"
  }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
