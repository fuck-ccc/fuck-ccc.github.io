# 我的博客

基于 [Astro](https://astro.build) 的静态博客，部署在 GitHub Pages。

## 本地开发

```bash
npm install      # 首次安装依赖
npm run dev      # 本地预览 http://localhost:4321
npm run build    # 构建到 dist/
npm run preview  # 预览构建结果
```

## 写文章

1. 在 `src/content/posts/` 下新建 `<slug>.md`（文件名就是网址里的路径）。
2. 文件开头写 frontmatter：

```yaml
---
title: 文章标题
description: 一句话简介（可选）
pubDate: 2026-01-01
tags: ["标签一", "标签二"]   # 可选
draft: false                 # true 则不上线
---
```

3. 正文直接写 Markdown。
4. 提交并推送，GitHub Actions 自动部署：

```bash
git add .
git commit -m "post: 文章标题"
git push
```

## 目录结构

```
src/
  content.config.ts          # 文章集合 schema
  content/posts/*.md         # 文章
  layouts/BaseLayout.astro   # 公共布局
  pages/index.astro          # 首页
  pages/posts/[...slug].astro # 文章详情
  pages/tags/index.astro     # 标签总览
  pages/tags/[tag].astro     # 单个标签页
  styles/global.css          # 全局样式
public/favicon.svg           # 站点图标
astro.config.mjs             # 站点配置（site 字段）
.github/workflows/deploy.yml # 自动部署
```

## 部署

推送到 `main` 后，在 GitHub 仓库 **Settings → Pages → Source** 选择 **GitHub Actions**。
之后访问 `https://<用户名>.github.io`。
