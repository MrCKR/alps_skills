/**
 * 将命令行参数或 JSON 文件编译为标准 UnityTestPlan 格式。
 *
 * 输出默认存入 .ai-debug/plans/<计划标题>.json，方便测试人员直接识别。
 * 指定 --out 可覆盖输出路径。
 *
 * 用法：
 *   node --experimental-strip-types scripts/compile-test-plan.ts \
 *     --project /path/to/project \
 *     --title "小股东登录冲破测试" --goal "验证登录流程完整" --step "输入账号" --step "点击登录"
 */

import fs from "node:fs/promises";
import path from "node:path";
import { getStringArrayFlag, getStringFlag, parseArgs } from "../src/cli/args.ts";
import { createCorrelationId } from "../src/protocol/ids.ts";
import { findUnityProjectRoot } from "../src/project/detect.ts";
import { ensureAiDebugLayout } from "../src/project/bus.ts";
import type { UnityTestPlan } from "../src/protocol/types.ts";

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const inputPath = getStringFlag(args, "input");
  const outputPath = getStringFlag(args, "out");
  const projectArg = getStringFlag(args, "project", process.cwd())!;

  let plan: UnityTestPlan;
  if (inputPath) {
    const content = await fs.readFile(inputPath, "utf8");
    plan = JSON.parse(content) as UnityTestPlan;
  } else {
    const title = getStringFlag(args, "title");
    const goal = getStringFlag(args, "goal");
    const steps = getStringArrayFlag(args, "step");
    if (!title || !goal || steps.length === 0) {
      throw new Error("Either --input or (--title --goal --step ...) is required");
    }

    plan = {
      planId: getStringFlag(args, "plan-id", createCorrelationId("plan"))!,
      title,
      goal,
      priority: getStringFlag(args, "priority", "normal") as "low" | "normal" | "high",
      steps: steps.map((step, index) => ({
        id: `step-${index + 1}`,
        action: step
      }))
    };
  }

  // 默认存入项目的 .ai-debug/plans/<标题>/plan.json
  let resolvedPath: string;
  if (outputPath) {
    resolvedPath = outputPath;
  } else {
    const project = await findUnityProjectRoot(projectArg);
    if (project.isUnityProject) {
      const paths = await ensureAiDebugLayout(project.projectRoot);
      const planDir = path.join(paths.plansRoot, plan.title);
      await fs.mkdir(planDir, { recursive: true });
      resolvedPath = path.join(planDir, "plan.json");
    } else {
      resolvedPath = path.resolve(process.cwd(), `${plan.title}.json`);
    }
  }

  await fs.writeFile(resolvedPath, `${JSON.stringify(plan, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ ok: true, path: resolvedPath, plan }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
