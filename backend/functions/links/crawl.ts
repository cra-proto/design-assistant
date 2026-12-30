import { PutCommand, QueryCommand, UpdateCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import type { SQSBatchItemFailure, SQSBatchResponse, SQSEvent } from 'aws-lambda';
import * as cheerio from 'cheerio';
import { batchWrite, CRAWL_VERSION, CrawlJob, db, langOf, LinkKind, LINKS, LinkTarget, normalizePath, outgoingEdges, outgoingKeys, PAGES, PageStatus, pagePk, parseLink } from './shared';

const MAX_TEXT_LENGTH = 200;
const MAX_LINKS_PER_EDGE = 20;

export interface Edge {
  kind: LinkKind;
  toPath: string;
  links: LinkTarget[];  // array of unique referring link text, anchors, & queries in page order
  position?: number; // breadcrumb only: index in the trail
}

/** Link text (including wb-inv text) or images alt text if no link text available */
function linkText(el: cheerio.Cheerio<any>): string {
  let text = el.text();
  if (!text.trim()) text = el.find('img[alt]').first().attr('alt') ?? '';
  return text
    .replace(/[\u00AD\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TEXT_LENGTH);
}

/** H1 and double H1 from the page */
function extractH1($: cheerio.CheerioAPI): { h1: string; doubleH1?: string } {
  const h1Texts = $('h1')
    .not('.wb-inv')
    .toArray()
    .map((el) => removeExtraWhiteSpace($(el).text()))
    .filter(Boolean);
  let doubleH1 = removeExtraWhiteSpace($('hgroup h1').prev('p').first().text() || $('h1').prev('p.lead').first().text() || '');
  let h1 = '';

  if (h1Texts.length === 1) {
    h1 = h1Texts[0];
  } else if (h1Texts.length > 1) {
    doubleH1 = h1Texts[0];
    h1 = h1Texts.slice(1).join(' - ');
  }
  return { h1, doubleH1 };
}

/** Replaces all whitespace characters from a string with a single space */
const removeExtraWhiteSpace = (text?: string | null): string => (text ?? '').replace(/[ \t\r\n\f]+/g, ' ').replace(/^ | $/g, '');

/** Outgoing links from <main> and the breadcrumb, one edge per kind + target, keyed by `kind#toPath` */
export function extractEdges($: cheerio.CheerioAPI, path: string, base: string): Map<string, Edge> {
  const edges = new Map<string, Edge>();
  const collect = (selector: string, kind: LinkKind) =>
    $(selector).each((i, a) => {
      const parsed = parseLink($(a).attr('href') ?? '', base);
      if (!parsed || parsed.path === path) return;
      const key = `${kind}#${parsed.path}`;
      const edge = edges.get(key) ?? { kind, toPath: parsed.path, links: [], position: kind === 'breadcrumb' ? i : undefined };
      const link: LinkTarget = { text: linkText($(a)), hash: parsed.hash, query: parsed.query };
      const seen = edge.links.some((lnk) => lnk.text === link.text && lnk.hash === link.hash && lnk.query === link.query);
      if (link.text && !seen && edge.links.length < MAX_LINKS_PER_EDGE) edge.links.push(link);
      edges.set(key, edge);
    });
  collect('main a[href]', 'main');
  collect('#wb-bc a[href]', 'breadcrumb');
  return edges;
}

/** DynamoDB doesn't preserve map key order, so compare values, not JSON */
const linkKey = (link: LinkTarget) => `${link.text}\u0000${link.hash ?? ''}\u0000${link.query ?? ''}`;
const sameEdge = (old: Record<string, any>, edge: Edge) => {
  const a = ((old.links ?? []) as LinkTarget[]).map(linkKey);
  const b = edge.links.map(linkKey);
  return old.position === edge.position && a.length === b.length && a.every((k, i) => k === b[i]);
};

/** Classifies a link target that isn't in the sitemap or noindex list. Update (not Put) keeps unpublishedAt. */
async function check(path: string, res: Response, notFound: boolean, referrerCount = 0): Promise<void> {
  const finalPath = normalizePath(res.url);
  const redirectTo = !notFound && res.redirected && finalPath !== path ? (finalPath ?? res.url) : undefined;
  if (!notFound && !redirectTo && !res.ok) throw new Error(`${res.status} ${res.url}`); // retry, don't classify
  const status: PageStatus = notFound ? 'notFound' : redirectTo ? 'redirected' : 'unexpected';
  await db.send(
    new UpdateCommand({
      TableName: PAGES,
      Key: { pk: pagePk(path), path },
      UpdateExpression: `SET #s = :s, lang = :lang, lastChecked = :now, referrerCount = :r, problemPk = :g${redirectTo ? ', redirectTo = :to' : ' REMOVE redirectTo'}`,
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: {
        ':s': status, ':lang': langOf(path), ':now': new Date().toISOString(), ':r': referrerCount, ':g': 'PROBLEM',
        ...(redirectTo && { ':to': redirectTo }),
      },
    }),
  );
}

async function crawl({ loc, lastmod, source = 'sitemap', referrerCount }: CrawlJob): Promise<void> {
  const path = normalizePath(loc);
  if (!path) throw new Error(`Not a Canada.ca URL: ${loc}`);

  const res = await fetch(loc, { signal: AbortSignal.timeout(20_000) });
  const notFound = res.status === 404 || res.status === 410 || new URL(res.url).pathname.endsWith('/404.html');
  if (source === 'check') return check(path, res, notFound, referrerCount);
  if (notFound) {
    const stale = await outgoingKeys(path);
    await batchWrite(LINKS, stale.map((e) => ({ DeleteRequest: { Key: { fromPath: e.fromPath, kindTo: e.kindTo } } })));
    await db.send(
      new PutCommand({
        TableName: PAGES,
        Item: { pk: pagePk(path), path, lang: langOf(path), lastmod, lastCrawled: new Date().toISOString(), status: 'notFound', source, crawlVersion: CRAWL_VERSION },
      }),
    );
    return;
  }
  // For redirected pages, get the content via the jcr:content.html link
  const finalPath = normalizePath(res.url);
  const redirectTo = !notFound && res.redirected && finalPath !== path ? (finalPath ?? res.url) : undefined;
  if (!redirectTo && !res.ok) throw new Error(`${res.status} ${loc}`);
  const pageRes = redirectTo ? await fetch(loc.replace(/\.html$/i, '/jcr:content.html'), { signal: AbortSignal.timeout(20_000) }) : res;
  const $ = cheerio.load(pageRes.ok ? await pageRes.text() : ''); // empty when jcr:content isn't available!
  const noindex = /noindex/i.test($('meta[name="robots"]').attr('content') ?? '');
  const { h1, doubleH1 } = extractH1($);
  const lang = langOf(path);

  // Opposite-language page from <link rel="alternate" hreflang="...">
  const hreflangPair = $('link[rel="alternate"][hreflang]')
    .toArray()
    .filter((el) => $(el).attr('hreflang') !== lang)
    .map((el) => normalizePath($(el).attr('href') ?? '', loc))
    .find((p): p is string => !!p && p !== path);

  // Fallback: the language toggle link, for pages missing hreflang metadata
  const togglePair = $('#wb-lng a[lang][href]')
    .toArray()
    .filter((el) => $(el).attr('lang') !== lang)
    .map((el) => normalizePath($(el).attr('href') ?? '', loc))
    .find((p): p is string => !!p && p !== path);

  const pairPath = hreflangPair ?? togglePair;
  if (!pairPath) console.warn(`No language pair found for ${path}`);

  // Outgoing links: <main> and breadcrumb, keyed by kind#toPath
  const edges = extractEdges($, path, loc);
  const crumbs = $('#wb-bc a[href]').toArray();
  const lastCrumb = crumbs[crumbs.length - 1];
  const parentPath = lastCrumb ? (normalizePath($(lastCrumb).attr('href') ?? '', loc) ?? undefined) : undefined;

  // Only write the difference against the stored edges
  const existing = new Map((await outgoingEdges(path)).map((e) => [e.kindTo as string, e]));
  const requests = [
    ...[...existing.keys()]
      .filter((kindTo) => !edges.has(kindTo))
      .map((kindTo) => ({ DeleteRequest: { Key: { fromPath: path, kindTo } } })),
    ...[...edges]
      .filter(([kindTo, e]) => !existing.has(kindTo) || !sameEdge(existing.get(kindTo)!, e))
      .map(([kindTo, e]) => ({
      PutRequest: {
        Item: { fromPath: path, kindTo, toPath: e.toPath, kindFrom: `${e.kind}#${path}`, links: e.links, position: e.position },
      },
    })),
  ];
  await batchWrite(LINKS, requests);

  // Keeps the orphan flag current when the page itself is recrawled (check.ts catches changes from other pages)
  const referred = await db.send(
    new QueryCommand({
      TableName: LINKS,
      IndexName: 'referrers',
      KeyConditionExpression: 'toPath = :t AND begins_with(kindFrom, :k)',
      ExpressionAttributeValues: { ':t': path, ':k': 'main#' },
      Limit: 1,
    }),
  );

  // IA orphans: the breadcrumb parent is published but doesn't link to this page from <main>
  let iaOrphan = false;
  if (parentPath && parentPath !== path && referred.Items?.length) {
    const [parent, link] = await Promise.all([
      db.send(new GetCommand({ TableName: PAGES, Key: { pk: pagePk(parentPath), path: parentPath }, ProjectionExpression: '#s', ExpressionAttributeNames: { '#s': 'status' } })),
      db.send(new GetCommand({ TableName: LINKS, Key: { fromPath: parentPath, kindTo: `main#${path}` }, ProjectionExpression: 'fromPath' })),
    ]);
    iaOrphan = parent.Item?.status === 'published' && !link.Item;
  }

  // Written last: if anything above fails, lastmod isn't stored and the next sync re-queues the page.
  // A full Put also drops unpublishedAt/unpublishedPk when a page reappears.
  const now = new Date().toISOString();
  await db.send(
    new PutCommand({
      TableName: PAGES,
      Item: {
        pk: pagePk(path), path, lang, pairPath, parentPath, h1, doubleH1, lastmod, lastCrawled: now,
        status: redirectTo ? 'redirected' : 'published', source, noindex, crawlVersion: CRAWL_VERSION,
        ...(redirectTo
          ? { redirectTo, lastChecked: now, problemPk: 'PROBLEM', referrerCount: 0 }
          : { orphanPk: referred.Items?.length ? undefined : 'ORPHAN', iaOrphanPk: iaOrphan ? 'IA_ORPHAN' : undefined  }),
      },
    }),
  );
}

export const handler = async (event: SQSEvent): Promise<SQSBatchResponse> => {
  const batchItemFailures: SQSBatchItemFailure[] = [];
  for (const record of event.Records) {
    try {
      await crawl(JSON.parse(record.body) as CrawlJob);
    } catch (err) {
      console.error('Crawl failed', record.body, err);
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures };
};