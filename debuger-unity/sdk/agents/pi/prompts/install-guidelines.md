# pi 接入包安装指引

> 适用条件：当前 agent 为 pi。

---

## 安装 pi Extension

```bash
node --experimental-strip-types $SKILL_ROOT/sdk/agents/pi/install.ts --project $PROJECT
```

脚本在 `$PROJECT/.pi/extensions/pi-ai-debug.ts` 写入薄包装文件，
pi 启动时自动发现 `.pi/extensions/` 目录并加载，**无需修改 settings.json**。

包装文件使用静态相对路径，换机器或移动项目目录后路径仍然有效，无需重新安装。

安装完成后，在 pi 中执行：

```
/reload
```

重载后 extension 生效。

---

## 验证安装

连接成功后，`status.ts` 输出的 `session` 字段显示 `status: connected` 表示 extension 已激活。

---

## 连接与工具使用

见 [connection-guidelines.md](connection-guidelines.md)
