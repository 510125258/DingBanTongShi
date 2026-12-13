import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderSite } from './render.js';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const staticDir = join(packageRoot, 'static');
const outDir = process.env.OUT_DIR ?? join(packageRoot, 'dist');

async function copyStatic(): Promise<void> {
  await cp(staticDir, outDir, { recursive: true });
}

async function writePages(): Promise<number> {
  const { pages, sitemap, robots } = renderSite();
  for (const page of pages) {
    const relative =
      page.path === '/'
        ? 'index.html'
        : page.path === '/404'
          ? '404.html'
          : join(page.path.replace(/^\/+/, ''), 'index.html');
    const target = join(outDir, relative);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, page.html, 'utf8');
  }
  await writeFile(join(outDir, 'sitemap.xml'), sitemap, 'utf8');
  await writeFile(join(outDir, 'robots.txt'), robots, 'utf8');
  return pages.length;
}

async function main(): Promise<void> {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  await copyStatic();
  const count = await writePages();
  const files = await readdir(outDir);
  console.log(`顶班同事 website generated: ${count} pages in ${outDir}`);
  console.log(`Top-level files: ${files.join(', ')}`);
}

void main();
