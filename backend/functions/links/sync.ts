import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { XMLParser } from 'fast-xml-parser';
import { batchWrite, CRAWL_VERSION, CrawlJob, db, enqueue, isExcluded, LINKS, normalizePath, outgoingKeys, PAGES, pagePk, PageSource, PageStatus, scanAll } from './shared';
import noindexList from './noindex-pages.json';

const SITEMAP_URLS = (process.env.SITEMAP_URLS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
// Abort instead of mass-unpublishing if wonky sitemap would remove more than this ratio of pages
const MAX_UNPUBLISH_RATIO = Number(process.env.MAX_UNPUBLISH_RATIO ?? 0.1);
const MAX_CRAWL_JOBS = Number(process.env.MAX_CRAWL_JOBS ?? Infinity);

interface PageRow {
  path: string;
  lastmod?: string;
  status?: PageStatus;
  crawlVersion?: number;
  source?: PageSource;
}

async function readSitemap(url: string): Promise<CrawlJob[]> {
  const res = await fetch(url).catch((err) => {
    throw new Error(`Sitemap ${url}: ${err.cause?.code ?? err.cause?.message ?? err.message}`);
  });
  if (!res.ok) throw new Error(`Sitemap ${url}: ${res.status}`);
  const xml = new XMLParser({ isArray: (name) => name === 'url' }).parse(await res.text());
  return ((xml.urlset?.url ?? []) as { loc: string; lastmod?: string }[]).map((u) => ({
    loc: u.loc,
    lastmod: u.lastmod ?? '',
    source: 'sitemap' as const,
  }));
}

async function scanPages(): Promise<PageRow[]> {
  return (await scanAll({
    TableName: PAGES,
    ProjectionExpression: '#p, lastmod, #s, crawlVersion, #src',
    ExpressionAttributeNames: { '#p': 'path', '#s': 'status', '#src': 'source' },
  })) as PageRow[];
}

/** Deletes the page's outgoing links first, so a partial removal can be retried on the next run */
async function unpublish(path: string): Promise<void> {
  const edges = await outgoingKeys(path);
  await batchWrite(
    LINKS,
    edges.map((e) => ({ DeleteRequest: { Key: { fromPath: e.fromPath, kindTo: e.kindTo } } })),
  );
  await db.send(
    new UpdateCommand({
      TableName: PAGES,
      Key: { pk: pagePk(path), path },
      UpdateExpression: 'SET #s = :u, unpublishedAt = :now, unpublishedPk = :g',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':u': 'unpublished', ':now': new Date().toISOString(), ':g': 'UNPUBLISHED' },
    }),
  );
}

export const handler = async () => {
  const sitemap = new Map<string, CrawlJob>();
  for (const entry of (await Promise.all(SITEMAP_URLS.map(readSitemap))).flat()) {
    const path = normalizePath(entry.loc);
    if (path) sitemap.set(path, entry);
  }
  if (!sitemap.size) throw new Error('Sitemap is empty; aborting');

  const pages = await scanPages();
  const known = new Map(pages.map((p) => [p.path, p]));
  const published = pages.filter((p) => p.status === 'published');

  // Noindex pages from the reviewed list (sitemap wins if a page is in both)
  const noindex = new Map<string, CrawlJob>();
  for (const { url, lastmod } of noindexList as { url: string; lastmod?: string }[]) {
    const path = normalizePath(url);
    if (!path || isExcluded(path) || sitemap.has(path)) continue;
    noindex.set(path, { loc: url, lastmod: lastmod ?? '', source: 'noindex' });
  }

  // 1 = new, changed, or reappeared; 2 = recrawl for new fields or a noindex page; 0 = up to date
  const sitemapPriority = (path: string, entry: CrawlJob): number => {
    const page = known.get(path);
    if (!page || (page.status !== 'published' && page.status !== 'redirected' && page.status !== 'notFound') || page.lastmod !== entry.lastmod) return 1;
    return page.crawlVersion !== CRAWL_VERSION ? 2 : 0;
  };

  // Noindex pages are only re-queued when they change, so dead links (notFound) aren't refetched every night
  const noindexPriority = (path: string, entry: CrawlJob): number => {
    const page = known.get(path);
    const changed = !page || (page.status !== 'published' && page.status !== 'notFound' && page.status !== 'redirected') || page.lastmod !== entry.lastmod || page.crawlVersion !== CRAWL_VERSION;
    return changed ? 2 : 0;
  };

  // New, changed, or reappeared after being unpublished
  const toCrawl = [
    ...[...sitemap].map(([path, entry]) => ({ entry, priority: sitemapPriority(path, entry) })),
    ...[...noindex].map(([path, entry]) => ({ entry, priority: noindexPriority(path, entry) })),
  ]
    .filter(({ priority }) => priority > 0)
    .sort((a, b) => a.priority - b.priority)
    .map(({ entry }) => entry)
    .slice(0, MAX_CRAWL_JOBS);

  // Published in our table but gone from the sitemap. Already-unpublished pages are ignored.
  const toUnpublish = published.filter((p) => !sitemap.has(p.path) && !noindex.has(p.path));
  if (toUnpublish.length > published.length * MAX_UNPUBLISH_RATIO) {
    throw new Error(`Refusing to unpublish ${toUnpublish.length} of ${published.length} pages`);
  }

  // Separate guard for noindex pages (there are too few for the overall ratio to catch a bad list!)
  const publishedNoindex = published.filter((p) => p.source === 'noindex').length;
  const droppedNoindex = toUnpublish.filter((p) => p.source === 'noindex').length;
  if (publishedNoindex && droppedNoindex > publishedNoindex * MAX_UNPUBLISH_RATIO) {
    throw new Error(`Refusing to unpublish ${droppedNoindex} of ${publishedNoindex} noindex pages; check noindex-pages.json`);
  }

  for (const page of toUnpublish) await unpublish(page.path);
  await enqueue(toCrawl);

  return { sitemap: sitemap.size, queued: toCrawl.length, unpublished: toUnpublish.length };
};