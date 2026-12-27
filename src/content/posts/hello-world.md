---
title: 你好，世界
description: 第一篇文章，记录这个博客的诞生。
pubDate: 2026-01-01
tags: ["随笔", "博客"]
draft: false
---

欢迎来到我的博客！这是一篇示例文章。

## 怎么写新文章

在 `src/content/posts/` 目录下新建一个 `.md` 文件，顶部写上 frontmatter：

```yaml
---
title: 文章标题
description: 一句话简介
pubDate: 2026-01-01
tags: ["标签一", "标签二"]
draft: false
---
```

然后正文直接写 Markdown 即可，提交推送到 GitHub 后会自动部署。

## 支持的能力

- **代码块高亮**：

```ts
function greet(name: string): string {
  return `你好，${name}！`;
}
```

- **列表**、**引用**、**链接**、**图片** 等标准 Markdown 语法。
- **标签**：写在 frontmatter 的 `tags` 里，会自动生成标签页。
- **草稿**：`draft: true` 的文章不会显示在线上。

> 开始写吧，世界在等你的文字。
