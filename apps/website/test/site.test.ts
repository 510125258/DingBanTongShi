import { describe, expect, it } from 'vitest';

import { pageByPath, renderSite } from '../src/render';

const { pages, sitemap, robots } = renderSite();
const pagePaths = new Set(pages.map((page) => page.path));
const html = (path: string) => pages.find((page) => page.path === path)?.html ?? '';

function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`${name}="([^"]*)"`).exec(tag);
  return match?.[1];
}

describe('DingBanTongShi website', () => {
  it('generates the P0 page set', () => {
    expect(pages).toHaveLength(27);
    expect(pagePaths.has('/')).toBe(true);
    expect(pagePaths.has('/pricing')).toBe(true);
    expect(pagePaths.has('/download')).toBe(true);
    expect(pagePaths.has('/templates')).toBe(true);
    expect(pagePaths.has('/docs')).toBe(true);
    expect(pagePaths.has('/contact')).toBe(true);
    expect(pagePaths.has('/privacy')).toBe(true);
    expect(pagePaths.has('/terms')).toBe(true);
    expect(pagePaths.has('/404')).toBe(true);
  });

  it('generates 3 scenarios, 8 templates and 4 docs', () => {
    expect([...pagePaths].filter((path) => path.startsWith('/scenarios/'))).toHaveLength(3);
    expect(
      [...pagePaths].filter((path) => path.startsWith('/templates/') && path !== '/templates'),
    ).toHaveLength(8);
    expect([...pagePaths].filter((path) => path.startsWith('/docs/'))).toHaveLength(4);
  });

  it('gives every page unique title, description, H1 and canonical', () => {
    const titles = new Set<string>();
    const descriptions = new Set<string>();
    const canonicals = new Set<string>();

    for (const page of pages) {
      const title = /<title>([^<]+)<\/title>/.exec(page.html)?.[1];
      const description = attribute(
        page.html.match(/<meta name="description" content="[^"]*">/)?.[0] ?? '',
        'content',
      );
      const canonical = attribute(
        page.html.match(/<link rel="canonical" href="[^"]*">/)?.[0] ?? '',
        'href',
      );
      const h1Count = (page.html.match(/<h1>/g) ?? []).length;

      expect(title, page.path).toBeTruthy();
      expect(description, page.path).toBeTruthy();
      expect(canonical, page.path).toBeTruthy();
      expect(h1Count, page.path).toBe(1);
      titles.add(title!);
      descriptions.add(description!);
      canonicals.add(canonical!);
    }

    expect(titles.size).toBe(pages.length);
    expect(descriptions.size).toBe(pages.length);
    expect(canonicals.size).toBe(pages.length);
  });

  it('emits Open Graph, Twitter and JSON-LD metadata', () => {
    const home = html('/');

    expect(home).toContain('property="og:title"');
    expect(home).toContain('name="twitter:card"');
    expect(home).toContain('"@type":"SoftwareApplication"');
    expect(home).toContain('"@type":"Organization"');
    expect(home).toContain('"@type":"WebSite"');
    expect(html('/scenarios/finance-reconciliation')).toContain('"@type":"HowTo"');
    expect(html('/templates/bank-statement-download')).toContain('FAQPage');
    expect(html('/pricing')).toContain('"@type":"Offer"');
  });

  it('keeps all internal links valid', () => {
    const assets = new Set([
      '/styles.css',
      '/site.js',
      '/favicon.svg',
      '/og.svg',
      '/sitemap.xml',
      '/robots.txt',
    ]);
    const broken: string[] = [];

    for (const page of pages) {
      for (const match of page.html.matchAll(/href="(\/[^"#?]*)"/g)) {
        const href = match[1]!;
        if (
          href.startsWith('/downloads/') ||
          assets.has(href) ||
          pagePaths.has(href) ||
          pagePaths.has(href.replace(/\/$/, ''))
        ) {
          continue;
        }
        broken.push(`${page.path} -> ${href}`);
      }
    }

    expect(broken).toEqual([]);
  });

  it('writes sitemap and robots for indexable pages', () => {
    expect(sitemap).toContain('<loc>https://dingbantongshi.example/</loc>');
    expect(sitemap).toContain('/templates/bank-statement-download');
    expect(sitemap).not.toContain('/404');
    expect(robots).toContain('Sitemap: https://dingbantongshi.example/sitemap.xml');
    expect(robots).toContain('Disallow: /404');
  });

  it('includes unique template content and boundaries', () => {
    const bank = html('/templates/bank-statement-download');
    const files = html('/templates/file-batch-rename');

    expect(bank).toContain('银行流水批量下载模板');
    expect(files).toContain('文件批量重命名与归档模板');
    expect(bank).toContain('不会做什么');
    expect(files).toContain('不静默删除文件');
    expect(bank).not.toBe(files);
  });

  it('states product boundaries without promising unsupported features', () => {
    const text = pages.map((page) => page.html).join('\n');

    expect(text).toContain('不支持手机');
    expect(text).toContain('不支持手机、模拟器、锁屏运行或云端执行');
    expect(text).toContain('本地执行');
    expect(text).not.toContain('云端执行任务');
    expect(text).not.toContain('支持远程控制');
  });

  it('contains the lead form and download tracking hooks', () => {
    const contact = html('/contact');
    const download = html('/download');

    expect(contact).toContain('data-lead-form');
    expect(contact).toContain('name="email"');
    expect(download).toContain('data-download="download-page"');
    expect(download).toContain('SHA256');
    expect(pageByPath('/pricing')?.html).toContain('Professional');
  });
});
