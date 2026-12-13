import {
  DOCS,
  FAQS,
  PLANS,
  SCENARIOS,
  SITE,
  TEMPLATES,
  type Faq,
  type SiteConfig,
} from './content.js';

export interface GeneratedPage {
  path: string;
  html: string;
}

interface LayoutOptions {
  path: string;
  title: string;
  description: string;
  h1: string;
  eyebrow?: string;
  content: string;
  jsonLd?: unknown[];
  breadcrumbs?: Array<{ name: string; path: string }>;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function absolute(config: SiteConfig, path: string): string {
  return `${config.baseUrl}${path === '/' ? '/' : path}`;
}

function jsonLdScripts(items: unknown[]): string {
  return items
    .map(
      (item) =>
        `<script type="application/ld+json">${JSON.stringify(item).replaceAll(
          '</',
          '<\\/',
        )}</script>`,
    )
    .join('\n');
}

function breadcrumbHtml(items: Array<{ name: string; path: string }>): string {
  if (items.length === 0) {
    return '';
  }
  return `<nav class="breadcrumbs" aria-label="面包屑"><a href="/">首页</a>${items
    .map(
      (item) =>
        `<span aria-hidden="true">/</span><a href="${escapeHtml(item.path)}">${escapeHtml(
          item.name,
        )}</a>`,
    )
    .join('')}</nav>`;
}

function breadcrumbSchema(
  config: SiteConfig,
  items: Array<{ name: string; path: string }>,
): unknown {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: '首页', item: config.baseUrl },
      ...items.map((item, index) => ({
        '@type': 'ListItem',
        position: index + 2,
        name: item.name,
        item: absolute(config, item.path),
      })),
    ],
  };
}

function faqHtml(faqs: Faq[]): string {
  if (faqs.length === 0) {
    return '';
  }
  return `<section class="section faq-section">
    <h2>常见问题</h2>
    <div class="faq-list">
      ${faqs
        .map(
          (faq) =>
            `<details><summary>${escapeHtml(faq.question)}</summary><p>${escapeHtml(
              faq.answer,
            )}</p></details>`,
        )
        .join('')}
    </div>
  </section>`;
}

function faqSchema(faqs: Faq[]): unknown {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: { '@type': 'Answer', text: faq.answer },
    })),
  };
}

function layout(config: SiteConfig, options: LayoutOptions): string {
  const canonical = absolute(config, options.path);
  const breadcrumbItems = options.breadcrumbs ?? [];
  const schemas = [
    ...(options.jsonLd ?? []),
    ...(breadcrumbItems.length > 0 ? [breadcrumbSchema(config, breadcrumbItems)] : []),
  ];
  const navScenarios = SCENARIOS.map(
    (scenario) => `<a href="/scenarios/${scenario.slug}">${escapeHtml(scenario.nav)}</a>`,
  ).join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(options.title)}</title>
<meta name="description" content="${escapeHtml(options.description)}">
<link rel="canonical" href="${escapeHtml(canonical)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="顶班同事">
<meta property="og:locale" content="zh_CN">
<meta property="og:title" content="${escapeHtml(options.title)}">
<meta property="og:description" content="${escapeHtml(options.description)}">
<meta property="og:url" content="${escapeHtml(canonical)}">
<meta property="og:image" content="${escapeHtml(absolute(config, '/og.svg'))}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(options.title)}">
<meta name="twitter:description" content="${escapeHtml(options.description)}">
<meta name="dingbantongshi-api" content="${escapeHtml(config.apiUrl)}">
<meta name="dingbantongshi-version" content="${escapeHtml(config.version)}">
<meta name="theme-color" content="#2563eb">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/styles.css">
${jsonLdScripts(schemas)}
</head>
<body>
<a class="skip-link" href="#main">跳到主要内容</a>
<header class="site-header">
  <a class="brand" href="/"><span class="brand-mark" aria-hidden="true"><svg viewBox="10 7 76 70"><circle cx="34" cy="26" r="10" fill="#0e5f54"></circle><path d="M14 72 C14 54 22 44 34 44 C46 44 54 54 54 72 Z" fill="#0e5f54"></path><circle cx="62" cy="26" r="10" fill="none" stroke="#f25a2b" stroke-width="5"></circle><path d="M42 72 C42 54 50 44 62 44 C74 44 82 54 82 72" fill="none" stroke="#f25a2b" stroke-width="5" stroke-linecap="round"></path>
</svg></span><span>顶班同事</span></a>
  <nav class="site-nav" aria-label="主导航">
    ${navScenarios}
    <a href="/templates">模板</a>
    <a href="/pricing">价格</a>
    <a href="/docs">文档</a>
  </nav>
  <a class="button small" href="/download">免费下载</a>
</header>
${breadcrumbHtml(breadcrumbItems)}
<main id="main">
  <section class="hero compact">
    <p class="eyebrow">${escapeHtml(options.eyebrow ?? '顶班同事')}</p>
    <h1>${escapeHtml(options.h1)}</h1>
  </section>
  ${options.content}
</main>
<footer class="site-footer">
  <div>
    <strong>顶班同事</strong>
    <p>面向业务人员的 Windows 本地自动化工具。任务本地执行，数据不上传云端。</p>
  </div>
  <div class="footer-links">
    <a href="/about">关于</a>
    <a href="/contact">联系</a>
    <a href="/privacy">隐私政策</a>
    <a href="/terms">服务条款</a>
    <a href="/changelog">更新日志</a>
  </div>
  <p class="footer-meta">© 2026顶班同事· ${escapeHtml(
    config.supportEmail,
  )} · 仅支持 Windows 10/11，不支持手机、模拟器、锁屏运行或云端执行。</p>
</footer>
<script src="/site.js" defer></script>
</body>
</html>`;
}

const organizationSchema = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: '顶班同事',
  url: SITE.baseUrl,
  description: '面向业务人员的 Windows 本地自动化工具。',
  contactPoint: {
    '@type': 'ContactPoint',
    contactType: 'customer support',
    email: SITE.supportEmail,
    availableLanguage: ['zh-CN'],
  },
};

const websiteSchema = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: '顶班同事',
  url: SITE.baseUrl,
  inLanguage: 'zh-CN',
};

const softwareSchema = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: '顶班同事',
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'Windows 10, Windows 11',
  description:
    '面向业务人员的本地自动化工具，通过模板、录制或画布完成浏览器、桌面、Excel 和文件操作。',
  offers: {
    '@type': 'Offer',
    price: '199',
    priceCurrency: 'CNY',
    priceValidUntil: '2027-12-31',
  },
  publisher: { '@type': 'Organization', name: '顶班同事' },
};

function cta(): string {
  return `<section class="section cta-section">
    <div>
      <h2>准备好让电脑替你干活了吗？</h2>
      <p>先下载试用，用模板跑通一个真实场景，再决定是否购买。</p>
    </div>
    <div class="button-row">
      <a class="button" href="/download" data-download="cta">免费下载 Windows 版</a>
      <a class="button secondary" href="/contact?intent=demo">预约演示</a>
    </div>
  </section>`;
}

export function renderHome(config: SiteConfig): GeneratedPage {
  const scenarioCards = SCENARIOS.map(
    (scenario) => `<a class="card scenario-card" href="/scenarios/${scenario.slug}">
      <h3>${escapeHtml(scenario.nav)}</h3>
      <p>${escapeHtml(scenario.description)}</p>
      <span>查看场景 →</span>
    </a>`,
  ).join('');

  const content = `<section class="section home-lead">
    <p class="lead">录一遍、选个模板，重复的网页、Excel、文件操作自动完成。业务数据留在你的电脑上，不需要写代码。</p>
    <div class="button-row">
      <a class="button large" href="/download" data-download="hero">免费下载 Windows 版</a>
      <a class="button secondary large" href="/contact?intent=demo">预约演示</a>
    </div>
    <p class="meta">Windows 10/11 · 本地执行 · 不强制留邮箱</p>
  </section>
  <section class="section">
    <h2>每天重复的电脑操作，交给顶班同事</h2>
    <div class="grid three">
      ${scenarioCards}
    </div>
  </section>
  <section class="section split">
    <div>
      <h2>三步开始</h2>
      <ol class="steps">
        <li><strong>选模板、录一遍或说一句话</strong><span>业务动作卡片，不写代码。</span></li>
        <li><strong>试跑确认</strong><span>查看每一步耗时和结果，高风险文件操作先确认。</span></li>
        <li><strong>每天自动运行</strong><span>保持客户端打开，按计划在本机执行。</span></li>
      </ol>
    </div>
    <div class="security-card">
      <h2>数据留在你的电脑上</h2>
      <p>浏览器内容、业务文件、截图和账号密码不上传云端。云端只保存授权、模板版本和运行摘要。</p>
      <a href="/docs/security">了解安全边界 →</a>
    </div>
  </section>
  ${faqHtml(FAQS.slice(0, 4))}
  ${cta()}`;

  return {
    path: '/',
    html: layout(config, {
      path: '/',
      title: '顶班同事：不会技术，也能让电脑替你干活',
      description:
        '录制一遍或选择模板，让顶班同事自动完成网页、桌面、Excel 和文件操作。Windows 本地执行，业务数据不上传云端。',
      h1: '不会技术，也能让电脑替你干活',
      eyebrow: 'Windows 本地自动化',
      content,
      jsonLd: [organizationSchema, websiteSchema, softwareSchema, faqSchema(FAQS.slice(0, 4))],
    }),
  };
}

export function renderScenarioPage(config: SiteConfig, slug: string): GeneratedPage {
  const scenario = SCENARIOS.find((item) => item.slug === slug);
  if (!scenario) {
    throw new Error(`unknown scenario: ${slug}`);
  }
  const templateLinks = scenario.templateSlugs
    .map((templateSlug) => {
      const template = TEMPLATES.find((item) => item.slug === templateSlug);
      return template
        ? `<a class="card" href="/templates/${template.slug}"><h3>${escapeHtml(
            template.name,
          )}</h3><p>${escapeHtml(template.description)}</p></a>`
        : '';
    })
    .join('');
  const content = `<section class="section"><p class="lead">${escapeHtml(
    scenario.intro,
  )}</p></section>
  <section class="section split">
    <div><h2>常见痛点</h2><ul class="check-list">${scenario.pains
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join('')}</ul></div>
    <div><h2>可以自动完成</h2><ul class="check-list">${scenario.automations
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join('')}</ul></div>
  </section>
  <section class="section"><h2>怎么做</h2><ol class="steps">${scenario.steps
    .map(
      (step) =>
        `<li><strong>${escapeHtml(step.title)}</strong><span>${escapeHtml(step.text)}</span></li>`,
    )
    .join('')}</ol></section>
  <section class="section"><h2>适用模板</h2><div class="grid three">${templateLinks}</div></section>
  <section class="section limits"><h2>限制与前提</h2><ul>${scenario.limits
    .map((item) => `<li>${escapeHtml(item)}</li>`)
    .join(
      '',
    )}</ul><p class="disclaimer">顶班同事是独立工具，不声称与银行、电商平台或其他第三方存在官方合作。</p></section>
  ${faqHtml(scenario.faqs)}
  ${cta()}`;

  return {
    path: `/scenarios/${scenario.slug}`,
    html: layout(config, {
      path: `/scenarios/${scenario.slug}`,
      title: scenario.title,
      description: scenario.description,
      h1: scenario.h1,
      eyebrow: '业务场景',
      content,
      breadcrumbs: [{ name: scenario.nav, path: `/scenarios/${scenario.slug}` }],
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'HowTo',
          name: scenario.h1,
          description: scenario.description,
          step: scenario.steps.map((step, index) => ({
            '@type': 'HowToStep',
            position: index + 1,
            name: step.title,
            text: step.text,
          })),
        },
        faqSchema(scenario.faqs),
      ],
    }),
  };
}

export function renderTemplatePage(config: SiteConfig, slug: string): GeneratedPage {
  const template = TEMPLATES.find((item) => item.slug === slug);
  if (!template) {
    throw new Error(`unknown template: ${slug}`);
  }
  const scenario = SCENARIOS.find((item) => item.slug === template.scenarioSlug);
  const related = TEMPLATES.filter(
    (item) => item.scenarioSlug === template.scenarioSlug && item.slug !== template.slug,
  ).slice(0, 3);
  const content = `<section class="section"><p class="lead">${escapeHtml(template.intro)}</p>
    <p class="meta">适用场景：<a href="/scenarios/${template.scenarioSlug}">${escapeHtml(
      scenario?.nav ?? '',
    )}</a> · 预计节省：${escapeHtml(template.timeSaved)} · 更新：${escapeHtml(
      template.updatedAt,
    )}</p>
  </section>
  <section class="section split">
    <div><h2>支持的平台/软件</h2><ul>${template.platforms
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join('')}</ul></div>
    <div><h2>需要准备什么</h2><ul>${template.prepare
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join('')}</ul></div>
  </section>
  <section class="section"><h2>模板会做什么</h2><ol class="steps">${template.steps
    .map((item) => `<li>${escapeHtml(item)}</li>`)
    .join('')}</ol></section>
  <section class="section limits"><h2>不会做什么</h2><ul>${template.notDo
    .map((item) => `<li>${escapeHtml(item)}</li>`)
    .join('')}</ul></section>
  ${faqHtml(template.faqs)}
  ${
    related.length > 0
      ? `<section class="section"><h2>相关模板</h2><div class="grid three">${related
          .map(
            (item) =>
              `<a class="card" href="/templates/${item.slug}"><h3>${escapeHtml(
                item.name,
              )}</h3><p>${escapeHtml(item.description)}</p></a>`,
          )
          .join('')}</div></section>`
      : ''
  }
  ${cta()}`;

  return {
    path: `/templates/${template.slug}`,
    html: layout(config, {
      path: `/templates/${template.slug}`,
      title: template.title,
      description: template.description,
      h1: template.h1,
      eyebrow: '模板',
      content,
      breadcrumbs: [
        { name: '模板', path: '/templates' },
        { name: template.name, path: `/templates/${template.slug}` },
      ],
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'HowTo',
          name: template.h1,
          description: template.description,
          step: template.steps.map((step, index) => ({
            '@type': 'HowToStep',
            position: index + 1,
            text: step,
          })),
        },
        faqSchema(template.faqs),
      ],
    }),
  };
}

export function renderTemplatesIndex(config: SiteConfig): GeneratedPage {
  const groups = SCENARIOS.map((scenario) => {
    const items = TEMPLATES.filter((item) => item.scenarioSlug === scenario.slug);
    return `<section class="section"><h2>${escapeHtml(scenario.nav)}</h2><div class="grid three">${items
      .map(
        (item) =>
          `<a class="card" href="/templates/${item.slug}"><h3>${escapeHtml(
            item.name,
          )}</h3><p>${escapeHtml(item.description)}</p><span>${escapeHtml(
            item.timeSaved,
          )}</span></a>`,
      )
      .join('')}</div></section>`;
  }).join('');

  return {
    path: '/templates',
    html: layout(config, {
      path: '/templates',
      title: '模板中心：财务、电商、票据和文件自动化 |顶班同事',
      description:
        '查看顶班同事首发自动化模板：银行流水、对账 Excel、电商订单、多平台汇总、发票 OCR 和文件整理。',
      h1: '模板中心',
      eyebrow: '从熟悉的场景开始',
      content: `<section class="section"><p class="lead">每个模板都可以改成你自己的网址、文件夹和字段。模板只提供步骤，不会在你不知情时自动执行。</p></section>${groups}${cta()}`,
      breadcrumbs: [{ name: '模板', path: '/templates' }],
    }),
  };
}

export function renderDocsIndex(config: SiteConfig): GeneratedPage {
  return {
    path: '/docs',
    html: layout(config, {
      path: '/docs',
      title: '顶班同事文档：快速开始、激活、排障与安全',
      description:
        '顶班同事中文文档：10 分钟完成第一个任务、激活许可证、排查常见失败和了解数据安全边界。',
      h1: '顶班同事文档',
      eyebrow: '文档',
      content: `<section class="section"><div class="grid two">${DOCS.map(
        (doc) =>
          `<a class="card" href="/docs/${doc.slug}"><h3>${escapeHtml(
            doc.h1,
          )}</h3><p>${escapeHtml(doc.description)}</p></a>`,
      ).join(
        '',
      )}<a class="card" href="/faq"><h3>常见问题</h3><p>下载、试用、数据边界和模板维护的常见回答。</p></a></div></section>`,
      breadcrumbs: [{ name: '文档', path: '/docs' }],
    }),
  };
}

export function renderDocPage(config: SiteConfig, slug: string): GeneratedPage {
  const doc = DOCS.find((item) => item.slug === slug);
  if (!doc) {
    throw new Error(`unknown doc: ${slug}`);
  }
  const sections = doc.sections
    .map(
      (section) =>
        `<section class="section doc-section"><h2>${escapeHtml(section.title)}</h2>${(
          section.paragraphs ?? []
        )
          .map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`)
          .join('')}${
          section.bullets
            ? `<ul>${section.bullets.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`
            : ''
        }</section>`,
    )
    .join('');

  return {
    path: `/docs/${doc.slug}`,
    html: layout(config, {
      path: `/docs/${doc.slug}`,
      title: doc.title,
      description: doc.description,
      h1: doc.h1,
      eyebrow: '文档',
      content: `<section class="section meta">更新：${escapeHtml(
        doc.updatedAt,
      )} · <a href="/docs">返回文档首页</a></section>${sections}${cta()}`,
      breadcrumbs: [
        { name: '文档', path: '/docs' },
        { name: doc.h1, path: `/docs/${doc.slug}` },
      ],
    }),
  };
}

export function renderPricing(config: SiteConfig): GeneratedPage {
  const cards = PLANS.map(
    (plan) => `<article class="card price-card ${plan.featured ? 'featured' : ''}">
      <h3>${escapeHtml(plan.name)}</h3>
      <p class="price">${escapeHtml(plan.price)}<span>${escapeHtml(plan.period)}</span></p>
      <p>${escapeHtml(plan.description)}</p>
      <ul>${plan.features.map((feature) => `<li>${escapeHtml(feature)}</li>`).join('')}</ul>
      <a class="button" href="/download">${plan.id === 'starter' ? '免费试用' : '下载并购买'}</a>
    </article>`,
  ).join('');

  return {
    path: '/pricing',
    html: layout(config, {
      path: '/pricing',
      title: '价格：Starter、Professional、Business |顶班同事',
      description:
        '顶班同事价格透明：本地执行、按设备授权。查看三档套餐的设备数、任务数和企业管理能力。',
      h1: '价格透明，先试用再购买',
      eyebrow: '价格',
      content: `<section class="section"><div class="grid three">${cards}</div><p class="muted">价格为示例，正式价格以购买页为准。年付折扣和企业私有化方案请联系销售。</p></section>${faqHtml(
        FAQS.slice(0, 5),
      )}${cta()}`,
      breadcrumbs: [{ name: '价格', path: '/pricing' }],
      jsonLd: [
        {
          ...softwareSchema,
          offers: PLANS.map((plan) => ({
            '@type': 'Offer',
            name: plan.name,
            price: plan.price.replace(/[^0-9.]/g, '') || '0',
            priceCurrency: 'CNY',
          })),
        },
      ],
    }),
  };
}

export function renderDownload(config: SiteConfig): GeneratedPage {
  return {
    path: '/download',
    html: layout(config, {
      path: '/download',
      title: '下载顶班同事Windows 版 | 本地执行',
      description:
        '下载顶班同事Windows 10/11 安装包。查看版本、发布日期、SHA256、系统要求和安装步骤。',
      h1: '下载顶班同事Windows 版',
      eyebrow: '下载',
      content: `<section class="section download-box">
        <div>
          <p class="version">版本 ${escapeHtml(config.version)} · 发布 ${escapeHtml(
            config.releaseDate,
          )} · ${escapeHtml(config.installerSize)}</p>
          <a class="button large" href="${escapeHtml(
            config.downloadPath,
          )}" data-download="download-page">下载 Windows 安装包</a>
          <p class="muted">支持 Windows 10/11 x64。安装包不强制留邮箱。</p>
        </div>
        <div class="sha-box">
          <span>SHA256</span>
          <code>${escapeHtml(config.sha256)}</code>
          <p>下载后请校验文件完整性；正式发布使用代码签名。</p>
        </div>
      </section>
      <section class="section"><h2>安装步骤</h2><ol class="steps">
        <li><strong>下载安装包</strong><span>保存到本地并核对 SHA256。</span></li>
        <li><strong>运行安装</strong><span>按 Windows 提示完成当前用户安装。</span></li>
        <li><strong>激活</strong><span>在设置 → 云端授权填写激活码。</span></li>
        <li><strong>选择模板</strong><span>从财务、电商或票据模板开始试跑。</span></li>
      </ol></section>
      <section class="section limits"><h2>系统要求与边界</h2><ul>
        <li>Windows 10/11 x64，保持用户已登录且未锁屏。</li>
        <li>浏览器和桌面自动化需要活动桌面；RDP 断开时不能运行。</li>
        <li>不支持手机、模拟器、云端执行或远程控制。</li>
      </ul></section>
      <section class="section"><p>安装遇到问题？<a href="/docs/troubleshooting">查看排查文档</a> 或 <a href="/contact">联系我们</a>。</p></section>`,
      breadcrumbs: [{ name: '下载', path: '/download' }],
    }),
  };
}

export function renderAbout(config: SiteConfig): GeneratedPage {
  return {
    path: '/about',
    html: layout(config, {
      path: '/about',
      title: '关于顶班同事：让业务人员自己完成自动化',
      description: '顶班同事面向中小企业业务人员，用模板、录制和可视化画布完成本地重复工作。',
      h1: '关于顶班同事',
      eyebrow: '关于我们',
      content: `<section class="section"><p class="lead">顶班同事的目标不是做一套给工程师用的 RPA，而是让财务、运营、行政自己完成日常自动化。</p>
      <p>我们把技术细节收进业务动作卡片：打开网页、读取表格、保存到 Excel、归档文件。任务在本地执行，云端只保存授权、模板和摘要。</p></section>
      <section class="section limits"><h2>我们明确不做</h2><ul>
        <li>不做手机端和模拟器。</li>
        <li>不做云端执行和远程控制。</li>
        <li>不绕过验证码、U 盾和生物识别。</li>
        <li>不读取客户业务文件或密码。</li>
      </ul></section>${cta()}`,
      breadcrumbs: [{ name: '关于', path: '/about' }],
    }),
  };
}

export function renderContact(config: SiteConfig): GeneratedPage {
  return {
    path: '/contact',
    html: layout(config, {
      path: '/contact',
      title: '联系顶班同事：演示、采购与支持',
      description: '预约顶班同事演示、咨询企业采购、许可证或技术支持。',
      h1: '联系我们',
      eyebrow: '联系',
      content: `<section class="section split">
        <div>
          <h2>预约演示或采购咨询</h2>
          <p>留下工作邮箱和场景，我们会回复演示安排或采购信息。不会自动订阅营销邮件。</p>
          <form class="lead-form" data-lead-form>
            <label>称呼<input name="name" required maxlength="100"></label>
            <label>工作邮箱<input name="email" type="email" required maxlength="200"></label>
            <label>公司<input name="company" maxlength="200"></label>
            <label>想解决什么问题<textarea name="message" rows="4" maxlength="2000"></textarea></label>
            <button class="button" type="submit">提交咨询</button>
            <p class="form-status" data-form-status aria-live="polite"></p>
          </form>
        </div>
        <div class="security-card">
          <h2>支持与销售</h2>
          <p>支持：<a href="mailto:${escapeHtml(config.supportEmail)}">${escapeHtml(
            config.supportEmail,
          )}</a></p>
          <p>销售：<a href="mailto:${escapeHtml(config.salesEmail)}">${escapeHtml(
            config.salesEmail,
          )}</a></p>
          <p class="muted">表单提交到顶班同事Cloud API，只保存你填写的联系信息，不包含业务数据。</p>
        </div>
      </section>`,
      breadcrumbs: [{ name: '联系', path: '/contact' }],
    }),
  };
}

export function renderPrivacy(config: SiteConfig): GeneratedPage {
  return {
    path: '/privacy',
    html: layout(config, {
      path: '/privacy',
      title: '隐私政策 |顶班同事',
      description: '顶班同事官网、客户端和云端分别收集哪些数据，以及数据最小化原则。',
      h1: '隐私政策',
      eyebrow: '法律',
      content: `<section class="section doc-section"><p>更新日期：2026-12-07</p>
      <h2>官网</h2><p>官网使用基础访问日志和下载/线索事件，用于了解页面效果。我们不把客户业务数据放进分析事件。</p>
      <h2>客户端</h2><p>任务在本地执行。业务文件、网页内容、截图、密码默认不上传云端；运行摘要只包含任务名、时间、结果、耗时和失败码。</p>
      <h2>云端</h2><p>云端保存企业、成员、设备、许可证、签名内容和运行摘要。平台管理员不能读取客户业务文件。</p>
      <h2>你的权利</h2><p>可以请求导出或删除账号联系信息；许可证撤销后保留本地记录导出能力。具体联系方式见联系页。</p></section>`,
      breadcrumbs: [{ name: '隐私政策', path: '/privacy' }],
    }),
  };
}

export function renderTerms(config: SiteConfig): GeneratedPage {
  return {
    path: '/terms',
    html: layout(config, {
      path: '/terms',
      title: '服务条款 |顶班同事',
      description: '顶班同事软件许可、试用、许可证撤销、责任边界和使用限制。',
      h1: '服务条款',
      eyebrow: '法律',
      content: `<section class="section doc-section"><p>更新日期：2026-12-07</p>
      <h2>许可范围</h2><p>顶班同事按设备和席位授权，许可证不可转让。过期或撤销后云端功能受限，本地记录仍可导出。</p>
      <h2>使用限制</h2><p>不得用顶班同事绕过验证码、访问未授权系统、规避平台风控或从事违法活动。</p>
      <h2>第三方平台</h2><p>顶班同事是独立工具，与银行、电商平台等没有官方合作关系。平台改版可能导致模板失效。</p>
      <h2>责任边界</h2><p>涉及文件写入、移动和归档的步骤会要求确认。请在试跑中核对结果，重要数据请保留备份。</p></section>`,
      breadcrumbs: [{ name: '服务条款', path: '/terms' }],
    }),
  };
}

export function renderChangelog(config: SiteConfig): GeneratedPage {
  return {
    path: '/changelog',
    html: layout(config, {
      path: '/changelog',
      title: '顶班同事更新日志',
      description: '顶班同事客户端、模板和云服务的版本更新记录。',
      h1: '更新日志',
      eyebrow: '版本',
      content: `<section class="section changelog">
        <article><h2>v${escapeHtml(config.version)} · ${escapeHtml(config.releaseDate)}</h2><ul>
          <li>首发 Windows 客户端、185 张业务动作卡片和 2 个模板。</li>
          <li>本地调度、运行记录、失败恢复和凭证保险库。</li>
          <li>Cloud API 激活、许可证、设备审批和摘要补报。</li>
          <li>官网、模板页、文档和下载页。</li>
        </ul></article>
      </section>`,
      breadcrumbs: [{ name: '更新日志', path: '/changelog' }],
    }),
  };
}

export function renderFaqPage(config: SiteConfig): GeneratedPage {
  return {
    path: '/faq',
    html: layout(config, {
      path: '/faq',
      title: '顶班同事常见问题：数据、试用、平台与限制',
      description: '顶班同事是否上传数据、支持哪些平台、验证码怎么处理、能否锁屏运行等常见问题。',
      h1: '常见问题',
      eyebrow: 'FAQ',
      content: faqHtml(FAQS) + cta(),
      breadcrumbs: [{ name: '常见问题', path: '/faq' }],
      jsonLd: [faqSchema(FAQS)],
    }),
  };
}

export function renderNotFound(config: SiteConfig): GeneratedPage {
  return {
    path: '/404',
    html: layout(config, {
      path: '/404',
      title: '页面不存在 |顶班同事',
      description: '你访问的页面不存在或已经移动。',
      h1: '页面不存在',
      eyebrow: '404',
      content: `<section class="section"><p>你访问的页面不存在。可以回到<a href="/">首页</a>、查看<a href="/templates">模板</a>或<a href="/docs">文档</a>。</p></section>`,
    }),
  };
}

export function renderSite(): {
  pages: GeneratedPage[];
  sitemap: string;
  robots: string;
} {
  const pages: GeneratedPage[] = [
    renderHome(SITE),
    renderTemplatesIndex(SITE),
    renderDocsIndex(SITE),
    renderPricing(SITE),
    renderDownload(SITE),
    renderAbout(SITE),
    renderContact(SITE),
    renderPrivacy(SITE),
    renderTerms(SITE),
    renderChangelog(SITE),
    renderFaqPage(SITE),
    renderNotFound(SITE),
    ...SCENARIOS.map((scenario) => renderScenarioPage(SITE, scenario.slug)),
    ...TEMPLATES.map((template) => renderTemplatePage(SITE, template.slug)),
    ...DOCS.map((doc) => renderDocPage(SITE, doc.slug)),
  ];

  const indexable = pages.filter((page) => page.path !== '/404');
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${indexable
  .map(
    (page) =>
      `  <url><loc>${escapeHtml(absolute(SITE, page.path))}</loc><lastmod>2026-12-07</lastmod><changefreq>${
        page.path === '/' ? 'weekly' : 'monthly'
      }</changefreq><priority>${page.path === '/' ? '1.0' : '0.8'}</priority></url>`,
  )
  .join('\n')}
</urlset>`;
  const robots = `User-agent: *
Allow: /
Disallow: /404

Sitemap: ${SITE.baseUrl}/sitemap.xml
`;
  return { pages, sitemap, robots };
}

export function pageByPath(path: string): GeneratedPage | undefined {
  return renderSite().pages.find((page) => page.path === path);
}
