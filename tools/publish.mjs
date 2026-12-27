#!/usr/bin/env node
/**
 * 博客发布工具（零依赖，Node.js 18+）
 *
 * 功能：
 *   1. 读取你写的 Markdown 文章（可带或不带 frontmatter）
 *   2. 自动补全标题、简介、日期、标签、草稿等元信息
 *   3. 把文中引用的本地图片复制到 public/posts/<slug>/ 并改写路径
 *   4. 写入 src/content/posts/<slug>.md
 *   5. 本地执行 Astro 构建校验（失败会自动回滚，不污染仓库）
 *   6. git 提交并推送到 GitHub，由 GitHub Actions 自动部署成静态网页
 *
 * 用法：
 *   node tools/publish.mjs [文章.md | 目录] [选项]
 *   （不带路径时，默认处理 drafts/ 目录下的所有 .md 文章）
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POSTS_DIR = path.join(ROOT, 'src', 'content', 'posts');
const PUBLIC_DIR = path.join(ROOT, 'public');
const DRAFTS_DIR = path.join(ROOT, 'drafts');
// 兼容 Windows 记事本另存为时产生的 xxx.md.txt
const MD_EXT_RE = /\.(?:md|markdown)(?:\.txt)?$/i;

// ---------------------------------------------------------------------------
// 终端输出样式
// ---------------------------------------------------------------------------
const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const paint = (code, text) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : text);
const c = {
  bold: (t) => paint('1', t),
  dim: (t) => paint('2', t),
  green: (t) => paint('32', t),
  yellow: (t) => paint('33', t),
  red: (t) => paint('31', t),
  cyan: (t) => paint('36', t),
};

class UserError extends Error {}

const HELP = `
${c.bold('博客发布工具')} —— 把 Markdown 文章变成静态网页并上传到博客

${c.bold('用法')}
  node tools/publish.mjs [文章.md | 目录] [选项]
  npm run publish -- [文章.md | 目录] [选项]
  publish [文章.md | 目录] [选项]          ${c.dim('（Windows 下可直接运行 publish.cmd）')}

  不带路径时，默认发布 drafts/ 目录下的全部 .md 文章（相当于收件箱，发布成功后原稿会被移走）。

${c.bold('选项')}
  -t, --title <标题>        覆盖标题（默认取 frontmatter.title → 正文第一个 # 标题 → 文件名）
  -s, --slug <slug>         指定网址路径（默认取文件名，如 my-post → /posts/my-post/）
  -d, --description <简介>  覆盖摘要（默认取 frontmatter.description → 正文第一段，自动截断）
      --tags <a,b,c>        覆盖标签，英文/中文逗号分隔（批量发布时应用到每一篇）
      --date <YYYY-MM-DD>   覆盖发布日期（默认取 frontmatter.pubDate → 今天）
      --draft               强制标记为草稿：只写入本地文件，不提交、不推送
      --publish             强制按正式文章发布（覆盖 frontmatter 中的 draft: true）
      --keep                保留原稿文件（默认 drafts/ 中的原稿发布后会被移走）
      --no-breaks           不自动保留普通文本行之间的换行（默认保留，适合诗歌/短句分行）
      --no-build            跳过本地 Astro 构建校验（不推荐）
      --no-push             只写入文章并本地构建，不提交、不推送
      --dry-run             仅预览将要做什么，不写任何文件
  -h, --help                显示本帮助

${c.bold('示例')}
  publish drafts/我的新文章.md
  publish drafts/                       ${c.dim('# 一次发布 drafts/ 里所有文章')}
  publish 文章.md --tags "技术,Astro" --slug astro-notes
  publish 文章.md --no-push             ${c.dim('# 本地生成并构建，暂不上传')}
  publish 文章.md --dry-run             ${c.dim('# 先看看会生成什么')}

${c.bold('文章写法')}
  直接把 Markdown 丢进 drafts/ 即可，frontmatter 可写可不写：
    ---
    title: 文章标题
    description: 一句话简介
    pubDate: 2026-12-27
    tags: ["技术", "随笔"]
    draft: false
    ---
  正文里的本地图片（如 ![图](./img/a.png)）会自动复制到 public/posts/<slug>/ 并改写链接。
  推送后 GitHub Actions 会自动构建并部署到 GitHub Pages（约 1~2 分钟）。
`.trim();

// ---------------------------------------------------------------------------
// 命令行参数
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const opts = {
    inputs: [],
    title: null,
    slug: null,
    description: null,
    tags: null,
    date: null,
    draft: false,
    publish: false,
    build: true,
    push: true,
    dryRun: false,
    keep: false,
    breaks: true,
    help: false,
  };
  const valueFlags = {
    '-t': 'title',
    '--title': 'title',
    '-s': 'slug',
    '--slug': 'slug',
    '-d': 'description',
    '--description': 'description',
    '--tags': 'tags',
    '--date': 'date',
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') { opts.help = true; continue; }
    if (arg === '--draft') { opts.draft = true; continue; }
    if (arg === '--publish') { opts.publish = true; continue; }
    if (arg === '--no-build') { opts.build = false; continue; }
    if (arg === '--no-push') { opts.push = false; continue; }
    if (arg === '--dry-run') { opts.dryRun = true; continue; }
    if (arg === '--keep') { opts.keep = true; continue; }
    if (arg === '--no-breaks') { opts.breaks = false; continue; }
    if (arg === '--') { opts.inputs.push(...argv.slice(i + 1)); break; }

    let name = arg;
    let value = null;
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    if (eq !== -1) {
      name = arg.slice(0, eq);
      value = arg.slice(eq + 1);
    }
    if (Object.hasOwn(valueFlags, name)) {
      if (value === null) {
        if (i + 1 >= argv.length) throw new UserError(`选项 ${name} 需要一个值`);
        value = argv[++i];
      }
      opts[valueFlags[name]] = value;
      continue;
    }
    if (arg.startsWith('-') && arg !== '-') throw new UserError(`未知选项: ${arg}`);
    opts.inputs.push(arg);
  }

  if (opts.draft && opts.publish) throw new UserError('--draft 与 --publish 不能同时使用');
  return opts;
}

// ---------------------------------------------------------------------------
// 查找文章源文件
// ---------------------------------------------------------------------------
function listMarkdown(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && MD_EXT_RE.test(d.name) && !d.name.startsWith('.'))
    .map((d) => path.join(dir, d.name))
    .sort((a, b) => a.localeCompare(b, 'zh'));
}

function resolveSources(opts) {
  if (opts.inputs.length === 0) {
    if (!fs.existsSync(DRAFTS_DIR)) {
      fs.mkdirSync(DRAFTS_DIR, { recursive: true });
    }
    const files = listMarkdown(DRAFTS_DIR);
    if (files.length === 0) {
      throw new UserError(
        [
          '没有找到待发布的文章。',
          `请把你的 .md 文章放进 drafts/ 目录（${DRAFTS_DIR}），`,
          '或者直接指定文件：node tools/publish.mjs 你的文章.md',
        ].join('\n'),
      );
    }
    return files;
  }

  const files = [];
  for (const input of opts.inputs) {
    const abs = path.resolve(process.cwd(), input);
    if (!fs.existsSync(abs)) throw new UserError(`找不到文件或目录: ${input}`);
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      const md = listMarkdown(abs);
      if (md.length === 0) throw new UserError(`目录里没有 .md 文件: ${input}`);
      files.push(...md);
    } else {
      if (!MD_EXT_RE.test(abs)) throw new UserError(`不是 Markdown 文件: ${input}`);
      files.push(abs);
    }
  }
  // 去重并保持顺序
  return [...new Set(files.map((f) => path.resolve(f)))];
}

// ---------------------------------------------------------------------------
// 通用小工具
// ---------------------------------------------------------------------------
const pad2 = (n) => String(n).padStart(2, '0');
const formatDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const todayStr = () => formatDate(new Date());

function str(value) {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map((v) => str(v)).join(', ').trim();
  return String(value).trim();
}

function normalizeDate(value, label = '日期') {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new UserError(`${label} 不是有效日期`);
    return formatDate(value);
  }
  const s = String(value).trim();
  const m = /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?/.exec(s);
  if (!m) throw new UserError(`${label} 格式无法识别："${s}"（请使用 YYYY-MM-DD，例如 2026-12-27）`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) {
    throw new UserError(`${label} 不是有效日期："${s}"`);
  }
  return formatDate(dt);
}

function parseBool(value) {
  if (typeof value === 'boolean') return value;
  const s = String(value ?? '').trim().toLowerCase();
  return s === 'true' || s === 'yes' || s === '1' || s === 'on';
}

function stripMarkdownInline(input) {
  return String(input)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/(^|[^\w*])\*([^*\n]+)\*/g, '$1$2')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 从正文第一段生成摘要 */
function summarize(body, title = '') {
  const titleKey = stripMarkdownInline(title);
  let inCode = false;
  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (/^(`{3,}|~{3,})/.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (inCode || !line) continue;
    if (/^#{1,6}\s/.test(line)) continue;
    if (/^([-*_]\s*){3,}$/.test(line)) continue;
    if (/^>/.test(line)) continue;
    if (/^[-*+]\s/.test(line) || /^\d+[.)]\s/.test(line) || /^\|/.test(line)) continue;
    const text = stripMarkdownInline(line);
    if (!text) continue;
    if (titleKey && text === titleKey) continue; // 跳过与标题相同的行
    return text.length > 80 ? `${text.slice(0, 80)}…` : text;
  }
  return '';
}

/**
 * 保留普通文本行之间的换行：给连续的非空文本行末尾补两个空格（Markdown 硬换行），
 * 避免诗歌、短句分行在渲染时被合并成一行。
 */
function preserveLineBreaks(body) {
  const isPlain = (line) => {
    if (!line || !line.trim()) return false;
    if (/^\s/.test(line)) return false; // 缩进代码块 / 嵌套结构
    if (/^(#{1,6}\s|>|[-*+]\s|\d+[.)]\s|\||`{3,}|~{3,}|<)/.test(line)) return false;
    if (/^\[[^\]]+\]:/.test(line)) return false; // 链接引用定义
    if (/^([-*_]\s*){3,}$/.test(line.trim())) return false;
    if (/(?:  |\\)$/.test(line)) return false; // 已有硬换行
    return true;
  };
  const lines = body.split('\n');
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (!isPlain(line)) continue;
    const next = lines[i + 1];
    if (next == null || !isPlain(next)) continue;
    lines[i] = line.replace(/\s+$/, '') + '  ';
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 简易 frontmatter 解析（支持标量、行内数组、块列表、| 和 > 多行文本）
// ---------------------------------------------------------------------------
function splitFrontmatter(raw) {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  let start = 0;
  while (start < lines.length && lines[start].trim() === '') start++;
  if (start >= lines.length || lines[start].trim() !== '---') return { yamlLines: null, body: text };
  for (let i = start + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t === '---' || t === '...') {
      return { yamlLines: lines.slice(start + 1, i), body: lines.slice(i + 1).join('\n') };
    }
  }
  throw new UserError('文章以 --- 开头，但没有找到结束的 ---，请检查 frontmatter 是否完整');
}

function unquote(s) {
  const t = s.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    try {
      return JSON.parse(t);
    } catch {
      return t.slice(1, -1).replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
  }
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) {
    return t.slice(1, -1).replace(/''/g, "'");
  }
  return null;
}

function splitInlineArray(inner) {
  const items = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && quote === '"' && i + 1 < inner.length) {
        cur += inner[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ',') {
      items.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  items.push(cur);
  return items.map((s) => s.trim()).filter((s) => s !== '');
}

function parseScalar(raw) {
  const s = raw.trim();
  if (s === '') return '';
  if (s.startsWith('[') && s.endsWith(']')) {
    return splitInlineArray(s.slice(1, -1)).map((item) => {
      const un = unquote(item);
      return un !== null ? un : item;
    });
  }
  const un = unquote(s);
  if (un !== null) return un;
  if (/^true$/i.test(s)) return true;
  if (/^false$/i.test(s)) return false;
  if (/^null$/i.test(s) || s === '~') return null;
  return s;
}

function parseFrontmatterYaml(lines) {
  const data = {};
  const warnings = [];
  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) { i++; continue; }

    const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(trimmed);
    if (!m) {
      warnings.push(`无法解析的 frontmatter 行：${trimmed}`);
      i++;
      continue;
    }
    const key = m[1];
    const rest = m[2].trim();
    i++;

    // 多行文本 | 或 >
    if (/^[|>][+-]?$/.test(rest)) {
      const block = [];
      while (i < lines.length && (lines[i].trim() === '' || /^\s+/.test(lines[i]))) {
        block.push(lines[i].replace(/^(?: {1,4}|\t)/, ''));
        i++;
      }
      while (block.length && block[block.length - 1].trim() === '') block.pop();
      data[key] = rest.startsWith('|')
        ? block.join('\n')
        : block.join(' ').replace(/\s+/g, ' ').trim();
      continue;
    }

    // 空值：可能是块列表
    if (rest === '') {
      const items = [];
      let j = i;
      while (j < lines.length) {
        const l = lines[j];
        if (!l.trim() || l.trim().startsWith('#')) { j++; continue; }
        const li = /^\s*-\s*(.*)$/.exec(l);
        if (!li) break;
        const itemRaw = li[1].trim();
        const un = unquote(itemRaw);
        items.push(un !== null ? un : itemRaw);
        j++;
      }
      if (items.length) {
        data[key] = items;
        i = j;
      } else {
        data[key] = '';
      }
      continue;
    }

    data[key] = parseScalar(rest);
  }
  return { data, warnings };
}

function parsePostFile(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const { yamlLines, body } = splitFrontmatter(raw);
  const parsed = yamlLines ? parseFrontmatterYaml(yamlLines) : { data: {}, warnings: [] };
  return { raw, frontmatter: parsed.data, warnings: parsed.warnings, body };
}

// ---------------------------------------------------------------------------
// 标题 / slug / 标签
// ---------------------------------------------------------------------------
function extractLeadingTitle(body) {
  const lines = body.split('\n');
  let idx = 0;
  while (idx < lines.length && lines[idx].trim() === '') idx++;
  if (idx >= lines.length) return { title: null, body };
  const m = /^#\s+(.+?)\s*#*\s*$/.exec(lines[idx]);
  if (!m) return { title: null, body };
  const title = stripMarkdownInline(m[1]);
  const rest = [...lines.slice(0, idx), ...lines.slice(idx + 1)];
  while (rest.length && rest[0].trim() === '') rest.shift();
  return { title: title || null, body: rest.join('\n') };
}

function makeSlug(name) {
  return String(name)
    .trim()
    .replace(MD_EXT_RE, '')
    .replace(/\s+/g, '-')
    .replace(/[\\/:*?"<>|#%]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
}

function validateSlug(slug) {
  const s = String(slug).trim().replace(/^\/+|\/+$/g, '');
  if (!s || s === '.' || s === '..' || s.startsWith('.') || /[\\/:*?"<>|\s#%]/.test(s)) {
    throw new UserError(`无效的 slug："${slug}"（不能包含空格、斜杠、#、% 等字符，也不能以 . 开头）`);
  }
  return s;
}

function normalizeTags(value) {
  if (value == null) return [];
  const arr = Array.isArray(value) ? value : String(value).split(/[,，]/);
  const out = [];
  for (const raw of arr) {
    const t = String(raw ?? '')
      .replace(/^#+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 图片处理：分析阶段只计算，不写文件
// ---------------------------------------------------------------------------
const IMAGE_RE = /(!\[[^\]]*\]\()\s*(<[^>]*>|[^\s)]+)((?:\s+(?:"[^"]*"|'[^']*'))?)\s*\)/g;

function rewriteImages(body, slug, sourceDir, usedNames) {
  const copies = [];
  const missing = [];

  const newBody = body.replace(IMAGE_RE, (match, prefix, rawUrl, titlePart) => {
    let url = rawUrl.startsWith('<') && rawUrl.endsWith('>') ? rawUrl.slice(1, -1) : rawUrl;
    url = url.trim();
    if (!url) return match;
    // 外链、协议地址、根路径、锚点保持原样
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(url)) return match;

    let clean = url.split('#')[0].split('?')[0];
    try { clean = decodeURIComponent(clean); } catch { /* 保留原样 */ }

    const abs = path.resolve(sourceDir, clean);
    const relToSource = path.relative(sourceDir, abs);
    const inside = relToSource !== '' && !relToSource.startsWith('..') && !path.isAbsolute(relToSource);
    const exists = inside && fs.existsSync(abs) && fs.statSync(abs).isFile();
    if (!exists) {
      missing.push(url);
      return match;
    }

    let base = path.basename(abs).replace(/\s+/g, '-').replace(/[\\/:*?"<>|#%]/g, '');
    if (!base || base.startsWith('.')) base = `image-${base.replace(/^\.+/, '') || copies.length + 1}`;

    // 同一次发布里同名但不同源的文件自动加后缀
    let destName = base;
    let n = 2;
    const existing = usedNames.get(destName);
    if (existing && existing !== abs) {
      const ext = path.extname(base);
      const stem = base.slice(0, base.length - ext.length);
      while (usedNames.has(`${stem}-${n}${ext}`) && usedNames.get(`${stem}-${n}${ext}`) !== abs) n++;
      destName = `${stem}-${n}${ext}`;
    }
    usedNames.set(destName, abs);

    const destAbs = path.join(PUBLIC_DIR, 'posts', slug, destName);
    const destRel = path.posix.join('public', 'posts', slug, destName);
    if (!copies.some((cp) => cp.to === destAbs)) {
      copies.push({ from: abs, to: destAbs, rel: destRel });
    }

    const encodedSlug = encodeURIComponent(slug);
    const encodedName = encodeURIComponent(destName);
    return `${prefix}/posts/${encodedSlug}/${encodedName}${titlePart || ''})`;
  });

  return { body: newBody, copies, missing };
}

// ---------------------------------------------------------------------------
// 组装一篇文章（不写文件）
// ---------------------------------------------------------------------------
const ALLOWED_FM_KEYS = new Set(['title', 'description', 'pubDate', 'updatedDate', 'tags', 'draft']);

function prepareArticle(sourcePath, opts, single, usedImageNames) {
  if (!fs.existsSync(sourcePath)) throw new UserError(`找不到文件: ${sourcePath}`);
  const parsed = parsePostFile(sourcePath);
  const fm = parsed.frontmatter;
  const warnings = [...parsed.warnings];
  for (const key of Object.keys(fm)) {
    if (!ALLOWED_FM_KEYS.has(key)) {
      warnings.push(`忽略不支持的 frontmatter 字段：${key}`);
    }
  }

  const sourceInPosts = path.dirname(sourcePath) === POSTS_DIR;
  const relToDrafts = path.relative(DRAFTS_DIR, sourcePath);
  const sourceInsideDrafts = relToDrafts !== '' && !relToDrafts.startsWith('..') && !path.isAbsolute(relToDrafts);
  const stem = path.basename(sourcePath).replace(MD_EXT_RE, '');

  // slug
  let slug;
  if (single && opts.slug != null) {
    slug = validateSlug(opts.slug);
    if (sourceInPosts && slug !== stem) {
      throw new UserError('文章已经在 src/content/posts/ 里了，不支持用 --slug 改名，请直接重命名文件');
    }
  } else if (sourceInPosts) {
    slug = stem;
  } else {
    slug = makeSlug(stem);
    if (!slug) throw new UserError(`无法从文件名「${stem}」生成 slug，请使用 --slug 指定`);
    slug = validateSlug(slug);
  }

  const targetPath = path.join(POSTS_DIR, slug + '.md');
  const targetRel = path.posix.join('src', 'content', 'posts', `${slug}.md`);
  const existing = fs.existsSync(targetPath) ? parsePostFile(targetPath) : null;

  // 标题与正文
  let body = parsed.body.replace(/\r\n?/g, '\n');
  const extracted = extractLeadingTitle(body);
  const cliTitle = single ? str(opts.title) : '';
  const fmTitle = str(fm.title);
  const title = cliTitle || fmTitle || extracted.title || stem;
  if (extracted.title && (extracted.title === title || (!cliTitle && !fmTitle))) {
    body = extracted.body;
  }
  // 若正文第一行（普通文本）与标题相同，去掉重复行
  {
    const lines = body.split('\n');
    let idx = 0;
    while (idx < lines.length && lines[idx].trim() === '') idx++;
    if (idx < lines.length && lines[idx].trim() !== '' && stripMarkdownInline(lines[idx]) === stripMarkdownInline(title)) {
      const rest = [...lines.slice(0, idx), ...lines.slice(idx + 1)];
      while (rest.length && rest[0].trim() === '') rest.shift();
      body = rest.join('\n');
    }
  }
  body = body.replace(/^\n+/, '').replace(/\n+$/, '');
  if (opts.breaks) body = preserveLineBreaks(body);

  // 简介
  const cliDesc = single && opts.description != null ? stripMarkdownInline(str(opts.description)) : '';
  const fmDesc = stripMarkdownInline(str(fm.description));
  const description = cliDesc || fmDesc || summarize(body, title);

  // 日期
  const cliDate = single && opts.date != null ? normalizeDate(opts.date, '--date') : null;
  const fmDate = fm.pubDate != null && str(fm.pubDate) !== '' ? normalizeDate(fm.pubDate, 'pubDate') : null;
  const existingFm = existing?.frontmatter ?? {};
  const existingDate = existingFm.pubDate != null && str(existingFm.pubDate) !== ''
    ? normalizeDate(existingFm.pubDate, '原文章 pubDate')
    : null;
  const pubDate = cliDate || fmDate || existingDate || todayStr();

  // 标签
  const cliTags = opts.tags != null ? normalizeTags(opts.tags) : null;
  const fmTags = fm.tags != null ? normalizeTags(fm.tags) : null;
  const existingTags = existingFm.tags != null ? normalizeTags(existingFm.tags) : null;
  const tags = cliTags ?? fmTags ?? existingTags ?? [];

  // 草稿状态
  let draft;
  if (opts.publish) draft = false;
  else if (opts.draft) draft = true;
  else if (fm.draft != null && str(fm.draft) !== '') draft = parseBool(fm.draft);
  else draft = false;

  // 图片
  const images = rewriteImages(body, slug, path.dirname(sourcePath), usedImageNames);
  const finalBody = images.body;
  const copies = images.copies;
  const missingImages = images.missing;

  // 判断相对已有文章是否有改动，并决定 updatedDate
  const today = todayStr();
  const existingBody = existing ? existing.body.replace(/^\n+/, '').replace(/\n+$/, '') : null;
  const existingUpdated = existingFm.updatedDate != null && str(existingFm.updatedDate) !== ''
    ? normalizeDate(existingFm.updatedDate, '原文章 updatedDate')
    : null;
  const existingDraft = existingFm.draft != null ? parseBool(existingFm.draft) : false;

  const coreChanged = !existing || (
    bodyChanged(existingBody, finalBody)
    || str(existingFm.title) !== title
    || stripMarkdownInline(str(existingFm.description)) !== description
    || normalizeDate(existingFm.pubDate, '原文章 pubDate') !== pubDate
    || JSON.stringify(normalizeTags(existingFm.tags)) !== JSON.stringify(tags)
    || existingDraft !== draft
  );

  let updatedDate = existingUpdated;
  if (!existing) {
    updatedDate = null;
  } else if (coreChanged && today !== pubDate) {
    updatedDate = today;
  }

  // 文章无需更新时，保持已有 updatedDate 不变（避免无意义的改动）
  if (existing && !coreChanged) {
    updatedDate = existingUpdated;
  }

  const content = renderPost({ title, description, pubDate, updatedDate, tags, draft, body: finalBody });
  const changed = !existing || existing.raw.replace(/\r\n?/g, '\n') !== content;

  return {
    sourcePath,
    sourceInsideDrafts,
    targetPath,
    targetRel,
    slug,
    title,
    description,
    pubDate,
    updatedDate,
    tags,
    draft,
    content,
    changed,
    copies,
    missingImages,
    warnings,
    moved: sourcePath !== targetPath && sourceInsideDrafts,
  };
}

function bodyChanged(a, b) {
  if (a == null) return true;
  return a.replace(/\s+$/gm, '').trim() !== b.replace(/\s+$/gm, '').trim();
}

function renderPost({ title, description, pubDate, updatedDate, tags, draft, body }) {
  const lines = ['---', `title: ${JSON.stringify(title)}`];
  if (description) lines.push(`description: ${JSON.stringify(description)}`);
  lines.push(`pubDate: ${pubDate}`);
  if (updatedDate) lines.push(`updatedDate: ${updatedDate}`);
  lines.push(`tags: [${tags.map((t) => JSON.stringify(t)).join(', ')}]`);
  lines.push(`draft: ${draft}`);
  lines.push('---');
  const head = lines.join('\n');
  return body ? `${head}\n\n${body}\n` : `${head}\n`;
}

// ---------------------------------------------------------------------------
// 输出
// ---------------------------------------------------------------------------
function getSiteUrl() {
  try {
    const cfg = fs.readFileSync(path.join(ROOT, 'astro.config.mjs'), 'utf8');
    const m = /site\s*:\s*['"]([^'"]+)['"]/.exec(cfg);
    if (m) return m[1].replace(/\/+$/, '');
  } catch { /* 忽略 */ }
  return '';
}

function articleUrl(slug) {
  return `${getSiteUrl()}/posts/${slug}/`;
}

function relToRoot(file) {
  return path.relative(ROOT, file) || file;
}

function printPlan(articles, opts) {
  console.log(c.bold(`\n准备发布 ${articles.length} 篇文章${opts.dryRun ? '（预览模式，不会写入任何文件）' : ''}\n`));
  for (const a of articles) {
    const status = a.draft ? c.yellow('草稿（不提交、不推送）') : c.green('正式发布');
    const srcRel = relToRoot(a.sourcePath);
    const targetRel = relToRoot(a.targetPath);
    const moved = a.moved && !opts.keep ? '（发布后移走原稿）' : '';
    console.log(`  ${c.cyan('《' + a.title + '》')}`);
    console.log(`    文件：${srcRel} ${a.sourcePath !== a.targetPath ? `→ ${targetRel} ${moved}` : '（原地更新）'}`);
    console.log(`    网址：${articleUrl(a.slug)}`);
    console.log(`    日期：${a.pubDate}${a.updatedDate ? `（更新于 ${a.updatedDate}）` : ''}    状态：${status}`);
    console.log(`    标签：${a.tags.length ? a.tags.map((t) => `#${t}`).join(' ') : c.dim('无')}`);
    if (a.description) console.log(`    简介：${a.description}`);
    if (a.copies.length) console.log(`    图片：${a.copies.length} 张 → public/posts/${a.slug}/`);
    if (a.changed) console.log(`    变更：${c.green('将写入/更新')}`);
    else if (a.sourcePath === a.targetPath) console.log(`    变更：${c.dim('内容无变化')}`);
    for (const miss of a.missingImages) console.log(`    ${c.yellow(`警告：找不到图片 ${miss}，链接保持原样`)}`);
    for (const w of a.warnings) console.log(`    ${c.yellow(`提示：${w}`)}`);
    console.log('');
  }
}

// ---------------------------------------------------------------------------
// 文件写入与回滚
// ---------------------------------------------------------------------------
function writeTracked(file, data, journal) {
  const prev = fs.existsSync(file) ? fs.readFileSync(file) : null;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  journal.push({ file, prev });
}

function rollback(journal) {
  for (const entry of journal.slice().reverse()) {
    try {
      if (entry.prev === null) {
        fs.rmSync(entry.file, { force: true });
      } else {
        fs.writeFileSync(entry.file, entry.prev);
      }
    } catch { /* 尽力回滚 */ }
  }
}

// ---------------------------------------------------------------------------
// Git 操作
// ---------------------------------------------------------------------------
function git(args, options = {}) {
  return spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', ...options });
}

function gitOutput(args) {
  const r = git(args);
  if (r.error) throw new UserError(`无法执行 git：${r.error.message}`);
  if (r.status !== 0) {
    throw new UserError(`git ${args.join(' ')} 失败：\n${(r.stderr || r.stdout || '').trim()}`);
  }
  return (r.stdout || '').trim();
}

function warnUnrelatedChanges(articles) {
  const ours = new Set();
  for (const a of articles) {
    ours.add(a.targetRel);
    for (const cp of a.copies) ours.add(cp.rel);
  }
  const r = git(['-c', 'core.quotePath=false', 'status', '--porcelain']);
  if (r.status !== 0) return;
  const unrelated = [];
  for (const line of r.stdout.split('\n')) {
    if (!line.trim()) continue;
    let p = line.slice(3).trim();
    if (p.includes(' -> ')) p = p.split(' -> ').pop().trim();
    p = p.replace(/^"|"$/g, '');
    if (ours.has(p)) continue;
    unrelated.push(p);
  }
  if (unrelated.length) {
    console.log(c.yellow('提示：工作区还有其他未提交的改动，它们不会被本次发布提交，GitHub 上的构建也不会包含它们：'));
    for (const p of unrelated.slice(0, 5)) console.log(c.yellow(`  - ${p}`));
    if (unrelated.length > 5) console.log(c.yellow(`  … 以及另外 ${unrelated.length - 5} 个`));
    console.log('');
  }
}

function ensureGitRepo() {
  const r = git(['rev-parse', '--is-inside-work-tree']);
  if (r.status !== 0) throw new UserError(`${ROOT} 不是 Git 仓库，无法提交推送`);
}

function resolveAstroBin() {
  const pkgPath = path.join(ROOT, 'node_modules', 'astro', 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.astro;
      if (bin) {
        const binPath = path.resolve(path.dirname(pkgPath), bin);
        if (fs.existsSync(binPath)) return { binPath, isJs: /\.(mjs|cjs|js)$/i.test(binPath) };
      }
    } catch { /* 走默认路径 */ }
  }
  const fallback = path.join(ROOT, 'node_modules', 'astro', 'bin', 'astro.mjs');
  if (fs.existsSync(fallback)) return { binPath: fallback, isJs: true };
  return null;
}

function runBuild() {
  const astro = resolveAstroBin();
  if (!astro) {
    throw new UserError('没有找到 Astro 依赖，请先在博客目录执行 npm install 后重试（或加 --no-build 跳过构建校验）');
  }
  const res = astro.isJs
    ? spawnSync(process.execPath, [astro.binPath, 'build'], { cwd: ROOT, stdio: 'inherit' })
    : spawnSync(astro.binPath, ['build'], { cwd: ROOT, stdio: 'inherit' });
  if (res.error) throw new UserError(`无法启动 Astro 构建：${res.error.message}`);
  return res.status ?? 1;
}

function gitPublish(articles, opts) {
  const publishable = articles.filter((a) => !a.draft);
  if (publishable.length === 0) {
    console.log(c.yellow('草稿只保存在本地，不提交、不推送。去掉 frontmatter 中的 draft: true（或加 --publish）即可正式发布。'));
    return;
  }

  ensureGitRepo();

  // 需要提交的文件
  const stagePaths = [];
  for (const a of publishable) {
    stagePaths.push(a.targetRel);
    for (const cp of a.copies) stagePaths.push(cp.rel);
  }
  const uniquePaths = [...new Set(stagePaths)];

  gitOutput(['add', '--', ...uniquePaths]);

  const staged = git(['-c', 'core.quotePath=false', 'diff', '--cached', '--name-only', '--', ...uniquePaths]);
  if (staged.status !== 0) {
    throw new UserError(`检查暂存区失败：\n${(staged.stderr || staged.stdout || '').trim()}`);
  }
  const stagedFiles = staged.stdout.split('\n').map((s) => s.trim()).filter(Boolean);

  let committed = false;
  if (stagedFiles.length > 0) {
    const n = publishable.length;
    const message = n === 1
      ? `post: ${publishable[0].title}`
      : `post: ${publishable[0].title} 等 ${n} 篇`;
    const res = git(['commit', '-m', message, '--', ...uniquePaths]);
    if (res.status !== 0) {
      throw new UserError(`git commit 失败：\n${(res.stderr || res.stdout || '').trim()}`);
    }
    committed = true;
    console.log(c.green(`已提交：${message}`));
  } else {
    console.log(c.dim('文章内容与仓库中一致，没有新的改动需要提交。'));
  }

  // 检查是否有尚未推送的本地提交
  const upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  let ahead = 0;
  if (upstream.status === 0) {
    const cnt = git(['rev-list', '--count', '@{u}..HEAD']);
    if (cnt.status === 0) ahead = Number((cnt.stdout || '0').trim()) || 0;
  }

  if (!committed && ahead === 0) {
    console.log(c.dim('没有需要推送的内容。'));
    return;
  }

  const branch = gitOutput(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (!branch || branch === 'HEAD') {
    throw new UserError('当前处于游离 HEAD 状态，无法推送。请先切换到 main 分支。');
  }

  console.log(c.bold('\n推送到 GitHub ...'));
  const pushArgs = upstream.status === 0 ? ['push'] : ['push', '-u', 'origin', branch];
  const pushRes = git(pushArgs, { stdio: 'inherit' });
  if (pushRes.status !== 0) {
    throw new UserError(
      [
        '推送失败：文章已提交到本地仓库，但还没有上传到博客。',
        '请检查网络连接或 GitHub SSH 配置（ssh -T git@github.com 可测试），然后手动执行：',
        '  git push',
        '推送成功后 GitHub Actions 会自动构建并部署到 GitHub Pages。',
      ].join('\n'),
    );
  }
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------
function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(HELP);
    return;
  }

  const sources = resolveSources(opts);
  if (sources.length > 1) {
    const bad = [
      ['title', '--title'],
      ['slug', '--slug'],
      ['description', '--description'],
      ['date', '--date'],
    ].filter(([key]) => opts[key] != null);
    if (bad.length) {
      throw new UserError(`一次发布多篇文章时不能使用 ${bad.map((b) => b[1]).join('、')} 选项`);
    }
  }
  const single = sources.length === 1;

  // 1. 准备（解析、校验，不写文件）
  const articles = [];
  const seenSlugs = new Map();
  for (const source of sources) {
    let article;
    try {
      article = prepareArticle(source, opts, single, new Map());
    } catch (err) {
      const label = relToRoot(source);
      if (err instanceof UserError) throw new UserError(`${label}：${err.message}`);
      throw err;
    }
    const key = article.slug.toLowerCase();
    if (seenSlugs.has(key)) {
      throw new UserError(
        `两篇文章生成了相同的网址 slug「${article.slug}」：\n  ${relToRoot(seenSlugs.get(key))}\n  ${relToRoot(source)}`,
      );
    }
    seenSlugs.set(key, source);
    articles.push(article);
  }

  printPlan(articles, opts);
  warnUnrelatedChanges(articles);

  if (opts.dryRun) {
    console.log(c.dim('预览结束，未写入任何文件。去掉 --dry-run 即可正式发布。'));
    return;
  }

  // 2. 写入 + 本地构建（失败回滚）
  const journal = [];
  try {
    for (const a of articles) {
      writeTracked(a.targetPath, a.content, journal);
      for (const cp of a.copies) {
        writeTracked(cp.to, fs.readFileSync(cp.from), journal);
      }
    }

    if (opts.build && articles.some((a) => !a.draft)) {
      console.log(c.bold('本地构建校验...\n'));
      const status = runBuild();
      if (status !== 0) {
        throw new UserError(`本地构建失败（退出码 ${status}），已回滚本次改动。请根据上面的报错修改文章后重试。`);
      }
      for (const a of articles) {
        if (a.draft) continue;
        const html = path.join(ROOT, 'dist', 'posts', a.slug, 'index.html');
        if (!fs.existsSync(html)) {
          console.log(c.yellow(`提示：没有找到构建产物 dist/posts/${a.slug}/index.html，请检查文章是否被正常收录。`));
        }
      }
      console.log(c.green('构建通过。\n'));
    } else if (opts.build) {
      console.log(c.dim('全部为草稿，跳过本地构建校验。\n'));
    }
  } catch (err) {
    rollback(journal);
    if (err instanceof UserError) throw err;
    throw new UserError(`写入/构建过程中出错，已回滚本次改动：${err.message}`);
  }

  // 3. 发布成功后，清理 drafts/ 中的原稿（相当于移入博客）
  for (const a of articles) {
    if (a.moved && !opts.keep) {
      try {
        fs.rmSync(a.sourcePath);
      } catch (err) {
        console.log(c.yellow(`提示：无法移走原稿 ${relToRoot(a.sourcePath)}：${err.message}`));
      }
    }
  }

  // 4. 提交并推送
  if (!opts.push) {
    console.log(c.yellow('已写入文章并完成本地构建（--no-push，未提交、未推送）。'));
    console.log(c.dim('检查无误后执行 git add / git commit / git push，或重新运行本工具（不带 --no-push）。'));
    return;
  }

  gitPublish(articles, opts);

  // 5. 结果汇总
  console.log(c.bold(c.green('\n发布完成')));
  for (const a of articles) {
    if (a.draft) {
      console.log(`  《${a.title}》 ${c.dim('草稿，仅保存在本地')}`);
    } else {
      console.log(`  《${a.title}》 ${c.cyan(articleUrl(a.slug))}`);
    }
  }
  if (articles.some((a) => !a.draft)) {
    console.log(c.dim('\nGitHub Actions 正在构建并部署静态网页，通常 1~2 分钟后即可访问上面的网址。'));
    console.log(c.dim('可打开 GitHub 仓库的 Actions 页面查看部署进度。'));
  }
}

try {
  main();
} catch (err) {
  if (err instanceof UserError) {
    console.error(`\n${c.red('错误：')}${err.message}\n`);
  } else {
    console.error(`\n${c.red('发生未预期的错误：')}${err?.stack || err}\n`);
  }
  process.exitCode = 1;
}
