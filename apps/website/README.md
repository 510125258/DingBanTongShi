# apps/website

顶班同事 官网，构建时生成完整静态 HTML（SSG），包含 SEO 元数据、结构化数据、sitemap 和下载/线索事件。

## 状态

**M6 P0 已完成：**

- 首页
- 3 个场景页：财务对账、电商订单、票据归档
- 10 个模板页
- 模板索引、文档索引
- 价格、下载、关于、联系、隐私、条款、更新日志、FAQ
- 4 篇文档：快速开始、激活、排障、安全
- 唯一 title / description / canonical / H1
- Open Graph、Twitter Card、JSON-LD
- sitemap.xml、robots.txt、404
- 线索表单和下载事件接入 Cloud API
- 移动端布局和 200KB 以内首屏 JS 预算（当前只加载约 4KB site.js）

## 构建

```bash
pnpm --filter @dingbantongshi/website build
pnpm --filter @dingbantongshi/website test
pnpm --filter @dingbantongshi/website serve
```

打开 `http://127.0.0.1:4173`。

输出：`apps/website/dist/`。

## 环境变量

| 变量 | 用途 | 默认 |
|---|---|---|
| `SITE_URL` | canonical / sitemap 域名 | `https://dingbantongshi.example` |
| `SITE_API_URL` | 线索和下载事件 API | `http://127.0.0.1:8788` |
| `DINGBANTONGSHI_VERSION` | 下载页版本 | 读取 Tauri 配置 |
| `DINGBANTONGSHI_RELEASE_DATE` | 发布日期 | `release.json` / 2026-12-07 |
| `DINGBANTONGSHI_INSTALLER_SIZE` | 安装包大小 | `release.json` / 待发布 |
| `DINGBANTONGSHI_INSTALLER_SHA256` | 安装包 SHA256 | `release.json` / 占位 |

正式发布使用 `scripts/release.ps1`，它会构建 NSIS 安装包、计算 SHA256、复制安装包并生成带正确元数据的官网。

## 页面与 SEO

页面数据在 `src/content.ts`，渲染在 `src/render.ts`，生成器在 `src/generate.ts`。测试覆盖：

- 29 个页面
- 3 场景 / 10 模板 / 4 文档
- 唯一 title、description、canonical、H1
- JSON-LD：Organization、WebSite、SoftwareApplication、HowTo、FAQPage、Offer、BreadcrumbList
- 内链完整性
- 产品边界文案

## 当前限制

- 使用自研 Node 静态生成器，不是 Next.js；需要 ISR/CMS 时再迁移。
- 未接真实搜索站长平台验证。
- Lighthouse 未在本机跑分；上线前需在目标环境验证。
- 下载包尚未签名；`release.ps1 -Sign` 目前使用开发自签名，正式发布必须换成 OV/EV 证书。
