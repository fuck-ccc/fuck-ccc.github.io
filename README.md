# 我的博客

基于 [Astro](https://astro.build) 的静态博客，部署在 GitHub Pages。

## 本地开发

```bash
npm install      # 首次安装依赖
npm run dev      # 本地预览 http://localhost:4321
npm run build    # 构建到 dist/
npm run preview  # 预览构建结果
```

## 发布文章（推荐）：一键生成网页并上传

写好的 Markdown 文章丢进 `drafts/` 目录（首次运行自动创建，已被 git 忽略），然后运行：

```bash
publish                        # Windows 可直接运行 publish.cmd；不带参数处理 drafts/ 里所有 .md
npm run publish                # 或指定文件
node tools/publish.mjs drafts/我的文章.md
```

工具会自动完成：

1. 补全 frontmatter（标题、简介、日期、标签，frontmatter 可写可不写）
2. 把文中引用的本地图片复制到 `public/posts/<slug>/` 并改写链接
3. 写入 `src/content/posts/<slug>.md`，并移走 `drafts/` 中的原稿（加 `--keep` 可保留）
4. 本地执行 Astro 构建校验，失败会自动回滚，不会污染仓库
5. `git commit` 并推送到 GitHub，GitHub Actions 自动构建部署，约 1~2 分钟后可访问

常用选项：

```bash
publish 文章.md --tags "技术,Astro" --slug astro-notes  # 指定标签 / 网址
publish 文章.md --no-breaks      # 不自动保留文本行换行（默认保留，适合诗歌/短句分行）
publish 文章.md --draft          # 只保存为草稿，不提交推送
publish 文章.md --publish        # 覆盖 draft: true，强制正式发布
publish 文章.md --dry-run        # 预览，不写任何文件
publish 文章.md --no-push        # 只写入并本地构建，暂不上传
publish 文章.md --no-build       # 跳过本地构建校验
publish --help                   # 查看全部用法
```

> 如果终端里 `publish` 不认识（需要把仓库目录加入 PATH，或直接输入 `publish.cmd`），用 `node tools/publish.mjs` 效果完全相同。
> 更新已发布文章：把修改后的同名 `.md` 放回 `drafts/`，再运行一次即可（保留原发布日期，自动加更新日期）。

## 手动写文章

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
tools/
  publish.mjs                # 发布工具（零依赖）
publish.cmd                  # Windows 启动包装
drafts/                      # 待发布文章收件箱（git 忽略）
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
