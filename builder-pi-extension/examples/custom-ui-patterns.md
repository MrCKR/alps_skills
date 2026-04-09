# pi Extension 自定义 TUI 模式：稳定布局、分页、多选、搜索、设置面板

这份文档只讲一件事：

> 当你必须自己写 `ctx.ui.custom()` 时，怎么把 overlay 画得稳定、干净、可维护。

适用场景：

- 多选删除
- 带搜索的选择器
- 设置面板 / 子面板
- 分页列表
- 需要统一页眉 / 页脚 / 正文视觉层次的 overlay

---

## 1. 先记住这几个结论

1. overlay 是**叠加渲染**，不会自动擦底
2. 只 `truncateToWidth()` 不够，**每行要补满宽度**
3. 动态列表要**固定正文高度**，否则 shrink 会留残影
4. 页眉 / 页脚最好居中，正文单独分区
5. 普通刷新用 `tui.requestRender()`；不要把 `requestRender(true)` 当日常刷新的锤子
6. TUI 渲染期间不要往 stderr 打日志

---

## 2. 推荐的 overlay 配置

不要再写旧式的：

```ts
overlayOptions: () => ({ verticalAlign: "center", horizontalAlign: "center" })
```

统一用：

```ts
const OVERLAY_OPTIONS = {
  overlay: true as const,
  overlayOptions: {
    anchor: "center" as const,
    width: "84%" as const,
    minWidth: 72,
    maxHeight: "80%" as const,
    margin: 1,
  },
};
```

说明：

- `anchor: "center"`：新 API，替代旧的 vertical/horizontal align
- `maxHeight`：限制高度，防止内容过长直接把底部挤坏
- `margin`：让 overlay 不贴边，视觉更稳

---

## 3. 先抽公共 helper，不要每个面板重复拼边框

```typescript
import {
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@mariozechner/pi-tui";

/** 将单行文本裁剪并补满宽度，避免右侧漏出底层内容 */
function padToWidth(text: string, width: number): string {
  const truncated = truncateToWidth(text, Math.max(1, width), "…", true);
  return truncated + " ".repeat(Math.max(0, width - visibleWidth(truncated)));
}

/** 在指定宽度内居中文本 */
function centerToWidth(text: string, width: number): string {
  const truncated = truncateToWidth(text, Math.max(1, width), "…", true);
  const rest = Math.max(0, width - visibleWidth(truncated));
  const left = Math.floor(rest / 2);
  const right = rest - left;
  return `${" ".repeat(left)}${truncated}${" ".repeat(right)}`;
}

/** 把正文补齐到固定高度；短内容可选择垂直居中 */
function fitBodyLines(lines: readonly string[], count: number, center = false): string[] {
  const clipped = lines.slice(0, count);
  if (clipped.length >= count) return [...clipped];

  const rest = count - clipped.length;
  const top = center ? Math.floor(rest / 2) : 0;
  const bottom = rest - top;

  return [
    ...Array.from({ length: top }, () => ""),
    ...clipped,
    ...Array.from({ length: bottom }, () => ""),
  ];
}

/** 普通文本换行；正文里需要保留 ANSI 时用它 */
function wrapPlainText(text: string, width: number): string[] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines: string[] = [];

  for (const rawLine of normalized.split("\n")) {
    if (rawLine.length === 0) {
      lines.push("");
      continue;
    }
    lines.push(...wrapTextWithAnsi(rawLine, Math.max(1, width)));
  }

  return lines.length > 0 ? lines : [""];
}
```

---

## 4. 统一面板外壳：页眉居中、正文分区、页脚居中

这是最推荐复用的骨架。

```typescript
interface OverlayPanelOptions {
  title: string;
  subtitle?: string;
  body: readonly string[];
  footer: string;
  bodyRows?: number;
  centerBody?: boolean;
}

function buildOverlayPanel(theme: any, innerWidth: number, options: OverlayPanelOptions): string[] {
  const accent = (t: string) => theme.fg("accent", t);
  const glow = (t: string) => theme.fg("borderAccent", t);
  const pulse = (t: string) => theme.fg("warning", t);
  const dim = (t: string) => theme.fg("dim", t);

  const frame = (text: string) => `${accent("│")}${padToWidth(text, innerWidth)}${accent("│")}`;
  const centered = (text: string) => frame(centerToWidth(text, innerWidth));
  const top = `${pulse("╭")}${glow("─".repeat(innerWidth))}${pulse("╮")}`;
  const divider = `${glow("├")}${glow("─".repeat(innerWidth))}${glow("┤")}`;
  const bottom = `${pulse("╰")}${glow("─".repeat(innerWidth))}${pulse("╯")}`;

  const title = `${pulse("◈")} ${accent(theme.bold(options.title))} ${pulse("◈")}`;
  const bodyLines = options.bodyRows !== undefined
    ? fitBodyLines(options.body, options.bodyRows, options.centerBody)
    : [...options.body];

  const lines: string[] = [
    top,
    frame(""),
    centered(title),
  ];

  if (options.subtitle) {
    lines.push(centered(glow(options.subtitle)));
  }

  lines.push(
    frame(""),
    divider,
    frame(""),
    ...bodyLines.map((line) => frame(line)),
    frame(""),
    divider,
    frame(""),
    centered(dim(options.footer)),
    frame(""),
    bottom,
  );

  return lines;
}
```

这套外壳解决了：

- 页眉 / 页脚对齐乱
- 标题直接贴正文
- 短内容显得空
- 整个 panel 没层次

---

## 5. 分页多选：固定正文高度 + 勾选状态

```typescript
import { matchesKey } from "@mariozechner/pi-tui";

const PAGE_SIZE = 20;
const OVERLAY_OPTIONS = {
  overlay: true as const,
  overlayOptions: {
    anchor: "center" as const,
    width: "92%" as const,
    minWidth: 80,
    maxHeight: "85%" as const,
    margin: 1,
  },
};

function formatRow(item: Item, theme: any, isCursor: boolean, checked: boolean): string {
  const accent = (t: string) => theme.fg("accent", t);
  const muted = (t: string) => theme.fg("muted", t);
  const dim = (t: string) => theme.fg("dim", t);

  const mark = checked ? accent("[x]") : dim("[ ]");
  const name = isCursor ? accent(theme.bold(item.name)) : item.name;
  return ` ${mark} ${name}  ${muted(item.type)}  ${dim(item.summary)}`;
}

async function pickMulti(ctx: ExtensionCommandContext, items: Item[]) {
  return ctx.ui.custom<Item[] | null>((tui, theme, _kb, done) => {
    const checked = new Set<string>();
    let cursor = 0;

    return {
      render(width: number) {
        const iw = Math.max(1, width - 2);
        const page = Math.floor(cursor / PAGE_SIZE);
        const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
        const start = page * PAGE_SIZE;
        const pageItems = items.slice(start, start + PAGE_SIZE);

        const bodyLines = Array.from({ length: PAGE_SIZE }, (_, i) => {
          const item = pageItems[i];
          if (!item) return "";
          return formatRow(item, theme, start + i === cursor, checked.has(item.id));
        });

        return buildOverlayPanel(theme, iw, {
          title: checked.size > 0 ? `批量选择 · 已选 ${checked.size} 条` : "批量选择",
          subtitle: `第 ${page + 1}/${pageCount} 页`,
          body: bodyLines,
          bodyRows: PAGE_SIZE,
          footer: "↑↓ 移动 · ←→ 翻页 · space 勾选 · enter 确认 · esc 取消",
        });
      },

      invalidate() {},

      handleInput(data: string) {
        if (matchesKey(data, "up")) {
          cursor = (cursor - 1 + items.length) % items.length;
        } else if (matchesKey(data, "down")) {
          cursor = (cursor + 1) % items.length;
        } else if (matchesKey(data, "left") || matchesKey(data, "pageup")) {
          cursor = Math.max(0, cursor - PAGE_SIZE);
        } else if (matchesKey(data, "right") || matchesKey(data, "pagedown")) {
          cursor = Math.min(items.length - 1, cursor + PAGE_SIZE);
        } else if (matchesKey(data, "space")) {
          const id = items[cursor]?.id;
          if (id) checked.has(id) ? checked.delete(id) : checked.add(id);
        } else if (matchesKey(data, "enter")) {
          if (checked.size === 0 && items[cursor]) checked.add(items[cursor].id);
          done(items.filter((item) => checked.has(item.id)));
          return;
        } else if (matchesKey(data, "escape")) {
          done(null);
          return;
        }
        tui.requestRender();
      },
    };
  }, OVERLAY_OPTIONS);
}
```

关键点：

- 正文区固定 `PAGE_SIZE`
- 空行也显式补出来
- 页眉和页脚始终稳定

### 5.1 如果界面里有两个分页区域，键位要拆开

单个列表分页时，可以把：

- `← / →`
- `PgUp / PgDn`

都视作翻页键。

但如果同一个 overlay 里同时有：

- 待选列表
- 已选列表 / 详情列表 / 摘要列表

就不要再共用同一套翻页键。

更稳的默认约定：

- `← / →`：主列表翻页
- `PgUp / PgDn`：次列表翻页

这样用户不会搞不清“当前翻的是正文还是底部摘要”。

### 5.2 分层浏览器优先用 `Esc` 返回，不要额外塞返回菜单项

适用：

- 文件浏览器
- 目录树选择器
- 多层设置面板

默认规则：

- `Enter`：进入下一层
- `Esc`：返回上一层
- 顶层 `Esc`：直接退出
- 文件浏览器默认 **目录在前，同类按名称排序**

如果层级关系已经很明显，不要再在操作区塞一个常驻“返回上一级”。

原因：

- 会占掉正文区可用行数
- 会把默认光标推离真正内容
- 在目录浏览器里属于重复语义

---

## 6. 搜索选择器：`SelectList` + `Input` + 固定行数

`SelectList.render()` 的高度会变。
如果筛选结果从 10 条变成 2 条，不补齐就容易留残影。

```typescript
import { SelectList, Input, fuzzyFilter } from "@mariozechner/pi-tui";
import type { SelectItem } from "@mariozechner/pi-tui";

const VISIBLE_ROWS = 10;
const RENDER_ROWS = VISIBLE_ROWS + 1; // SelectList 可能多一行 scroll info

function padLines(lines: readonly string[], count: number): string[] {
  const result = lines.slice(0, count);
  while (result.length < count) result.push("");
  return result;
}

async function pickWithSearch(ctx: ExtensionCommandContext, entries: Entry[]) {
  return ctx.ui.custom<Entry | null>((tui, theme, _kb, done) => {
    const toItems = (items: Entry[]): SelectItem[] =>
      items.map((item) => ({ value: item.value, label: item.label, description: item.description }));

    const listTheme = {
      selectedPrefix: (t: string) => theme.fg("accent", t),
      selectedText: (t: string) => theme.fg("accent", t),
      description: (t: string) => theme.fg("muted", t),
      scrollInfo: (t: string) => theme.fg("dim", t),
      noMatch: (t: string) => theme.fg("warning", t),
    };

    let query = "";
    let filtered = entries;
    const searchInput = new Input();
    let list = new SelectList(toItems(entries), Math.min(entries.length, VISIBLE_ROWS), listTheme);

    function wireList() {
      list.onSelect = (item) => done(filtered.find((entry) => entry.value === item.value) ?? null);
      list.onCancel = () => done(null);
    }
    wireList();

    function applyFilter(nextQuery: string) {
      filtered = nextQuery
        ? fuzzyFilter(entries, nextQuery, (entry) => `${entry.label} ${entry.description ?? ""}`)
        : entries;

      list = new SelectList(
        toItems(filtered),
        Math.min(filtered.length, VISIBLE_ROWS),
        listTheme
      );
      wireList();
    }

    return {
      render(width: number) {
        const iw = Math.max(1, width - 2);
        return buildOverlayPanel(theme, iw, {
          title: "选择选项",
          subtitle: `搜索：${query || "（全部）"}`,
          body: padLines(list.render(iw), RENDER_ROWS),
          bodyRows: RENDER_ROWS,
          footer: "输入过滤 · enter 确认 · esc 返回",
        });
      },

      invalidate() {
        list.invalidate();
      },

      handleInput(data: string) {
        const before = list.getSelectedItem();
        list.handleInput(data);
        const after = list.getSelectedItem();

        if (before === after) {
          searchInput.handleInput(data);
          const next = searchInput.getValue();
          if (next !== query) {
            query = next;
            applyFilter(query);
          }
        }

        tui.requestRender();
      },
    };
  }, OVERLAY_OPTIONS);
}
```

---

## 7. 设置面板：同一 `ctx.ui.custom()` 内维护状态机

不要在设置面板里再嵌一层 `ctx.ui.custom()`。
最稳的方式是一个 factory，内部 `mode` 切换。

```typescript
type Mode = "settings" | "model-picker" | "timeout-input";
```

常见模式：

- `settings`：主列表
- `model-picker`：子选择器
- `timeout-input`：输入框子面板

要点：

- `mode` 切换只改状态，不新开 overlay
- 搜索输入 / 子列表都放同一个组件里
- 每个子面板也走同一个 `buildOverlayPanel()`
- 输入框这种短内容，正文用 `centerBody: true`

短输入框面板推荐写法：

```typescript
if (mode === "timeout-input") {
  return buildOverlayPanel(theme, w, {
    title: "设置超时（毫秒）",
    subtitle: "输入整数值",
    body: timeoutInput.render(w),
    bodyRows: 5,
    centerBody: true,
    footer: "enter 确认 · esc 返回",
  });
}
```

---

## 8. 渲染卫生检查表

### overlay 残影 / 穿透

先查：

- 是否只裁剪没补宽
- 是否列表高度会收缩
- 是否在 TUI 期间写 stderr
- 是否还在用旧 overlay API

### 必做项

- 每行先 `padToWidth()`
- 动态区 `fitBodyLines()` 或 `padLines()`
- overlay 改成 `anchor: "center"`
- 输入后统一 `tui.requestRender()`
- `done()` 后立即 `return`

### 不要滥用

```typescript
tui.requestRender(true)
```

它适合：

- 外部编辑器返回
- alternate screen 恢复
- suspend / resume

不适合普通 overlay 刷新。

---

## 9. 额外建议

如果你想要“更好看”的 overlay：

- 页眉 / 页脚居中
- 标题和正文之间留一行空白
- 正文和页脚之间再留一行空白
- 分隔线用 `borderAccent`
- 标题点缀可以用 `◈` / `◆` 这种小装饰
- 颜色只强化边框和标题，不要整屏高亮

---

## 10. 什么时候该停手

如果需求只是：

- 单个确认
- 简单单选
- 一次文本输入

那就别自己拼 overlay，直接用：

- `ctx.ui.confirm()`
- `ctx.ui.select()`
- `ctx.ui.input()`

`ctx.ui.custom()` 只留给真正复杂的 UI。
