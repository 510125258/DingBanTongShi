# ADR-0017: 官网静态生成与发布链路（M6）

- 状态：Accepted
- 日期：2026-12-07
- 决策者：顶班同事
- 关联：M6；ADR-0016

## 背景

M6 需要官网 P0：首页、3 个场景页、10 个模板页、价格、下载、文档、隐私/条款，并要求 SSG、SEO、下载与线索度量。产品方案最初建议 Next.js，但当前 Monorepo 没有 Next.js 依赖。

## 决策

- 使用 Node + TypeScript 自研静态生成器，构建时输出纯 HTML、CSS、JS 和 sitemap。
- 内容集中在 `apps/website/src/content.ts`，渲染与 JSON-LD 在 `src/render.ts`，生成器在 `src/generate.ts`。
- 页面使用语义化 HTML，首屏内容不依赖客户端 JS；交互仅保留下载识别、下载事件和线索表单。
- 每个页面生成唯一 title、description、canonical、H1、Open Graph、Twitter Card 和 BreadcrumbList。
- 场景/模板页输出 HowTo + FAQPage；首页输出 Organization、WebSite、SoftwareApplication；价格页输出 Offer。
- sitemap.xml、robots.txt、404 和移动端布局在构建时生成。
- 下载事件和线索表单提交到 Cloud API 的 `/v1/public/*`，平台后台查看线索和下载事件。
- `scripts/release.ps1` 构建 NSIS、计算 SHA256、复制安装包并带 release 元数据重建官网。

## 后果

好处：

- 构建产物完全是静态 HTML，部署简单，大陆静态托管/CDN 友好。
- 首屏 JS 很小，SEO 抓取不依赖客户端渲染。
- 页面数据和测试集中在仓库内，容易做唯一元数据和内链检查。
- 不引入 Next.js 运行时和构建依赖，M6 交付更快。

代价与约束：

- 没有 ISR、CMS 预览、图片优化和 Next.js 生态；内容更新需要重新构建。
- 自研生成器需要自己维护路由、sitemap 和结构化数据。
- 目前只有中文，英文 hreflang 和国际化未接。
- Lighthouse、站长平台验证、真实域名/CDN 和备案仍需上线环境完成。
- 安装包签名仍需 OV/EV 证书；`-Sign` 的开发自签名不能用于公开发布。

## 备选方案

- Next.js SSG：生态完整，但增加构建依赖和迁移成本；在需要 ISR/CMS 时再迁移。
- 纯 HTML 手写：可控，但 29 个页面难维护，元数据容易不一致。
- 第三方建站：上线快，但 SEO、代码复用和数据边界不可控。
