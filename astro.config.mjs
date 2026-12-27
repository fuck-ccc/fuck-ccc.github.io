import { defineConfig } from 'astro/config';

// https://astro.build/config
export default defineConfig({
  // 如果是用户站点（<用户名>.github.io），site 应为 https://<用户名>.github.io
  // 如果是项目站点（<用户名>/blog），还需设置 base: '/blog/'
  site: 'https://fuck-ccc.github.io',
  markdown: {
    shikiConfig: {
      theme: 'github-dark',
      wrap: true,
    },
  },
});
