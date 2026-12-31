import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { CrawlJob, db, enqueue, isCraPath, isExcluded, LINKS, normalizePath, ORIGIN, PAGES, pagePk, PageStatus, scanAll } from './shared';
import noindexList from './noindex-pages.json';

const MAX_CHECK_JOBS = Number(process.env.MAX_CHECK_JOBS ?? 500);
const RECHECK_DAYS = Number(process.env.RECHECK_DAYS ?? 30);
const RECHECK: PageStatus[] = ['unpublished', 'notFound', 'redirected', 'unexpected'];
const NOINDEX = new Set((noindexList as { url: string }[]).map((p) => normalizePath(p.url)).filter(Boolean));

/**
 * Weekly: queues CRA link targets missing from the pages table, and rechecks problem pages that still have referrers.
 * Noindex-list pages are skipped since sync.ts already handles them.
 */
export const handler = async () => {
  // Distinct referring pages per CRA target
  const referrers = new Map<string, Set<string>>();
  const hasMainReferrer = new Set<string>();
  const mainReferrerCounts = new Map<string, number>();
  const mainEdges = new Set<string>(); 
  for (const { fromPath, toPath, kindTo } of await scanAll({ TableName: LINKS, ProjectionExpression: 'fromPath, toPath, kindTo' })) {
    if ((kindTo as string).startsWith('main#')) {
      hasMainReferrer.add(toPath);
      mainEdges.add(`${fromPath}|${toPath}`);
      mainReferrerCounts.set(toPath, (mainReferrerCounts.get(toPath) ?? 0) + 1);
    }
    if (!isCraPath(toPath) || isExcluded(toPath)) continue;
    if (!referrers.has(toPath)) referrers.set(toPath, new Set());
    referrers.get(toPath)!.add(fromPath);
  }

  const pages = new Map(
    (
      await scanAll({
        TableName: PAGES,
        ProjectionExpression: '#p, #s, #src, lastChecked, referrerCount, orphanPk, parentPath, iaOrphanPk, mainReferrerCount',
        ExpressionAttributeNames: { '#p': 'path', '#s': 'status', '#src': 'source' },
      })
    ).map((p) => [p.path as string, p]),
  );

  const cutoff = new Date(Date.now() - RECHECK_DAYS * 86_400_000).toISOString();
  const newTargets: CrawlJob[] = [];
  const rechecks: { job: CrawlJob; lastChecked: string }[] = [];
  for (const [path, from] of referrers) {
    if (NOINDEX.has(path)) continue; 
    const page = pages.get(path);
    const job: CrawlJob = { loc: `${ORIGIN}${path}.html`, lastmod: '', source: 'check', referrerCount: from.size };
    if (!page) newTargets.push(job);
    else if (RECHECK.includes(page.status) && page.source !== 'noindex' && (page.lastChecked ?? '') < cutoff) {
      rechecks.push({ job, lastChecked: page.lastChecked ?? '' });
    }
  }

  // New targets first, then the longest since checked
  const jobs = [...newTargets, ...rechecks.sort((a, b) => a.lastChecked.localeCompare(b.lastChecked)).map((r) => r.job)].slice(0, MAX_CHECK_JOBS);
  const queued = new Set(jobs.map((j) => j.loc));
  await enqueue(jobs);

  // Keep counts current for checked pages that aren't being refetched, so the report stays accurate
  let countsUpdated = 0;
  for (const page of pages.values()) {
    if (!page.lastChecked || !RECHECK.includes(page.status) || queued.has(`${ORIGIN}${page.path}.html`)) continue;
    const count = referrers.get(page.path)?.size ?? 0;
    if (count === page.referrerCount) continue;
    await db.send(
      new UpdateCommand({
        TableName: PAGES,
        Key: { pk: pagePk(page.path), path: page.path },
        UpdateExpression: 'SET referrerCount = :r',
        ExpressionAttributeValues: { ':r': count },
      }),
    );
    countsUpdated++;
  }

   // Published pages with no <main> referrers
  let orphansUpdated = 0;
  for (const page of pages.values()) {
    const orphan = page.status === 'published' && !hasMainReferrer.has(page.path);
    if (orphan === !!page.orphanPk) continue;
    await db.send(
      new UpdateCommand({
        TableName: PAGES,
        Key: { pk: pagePk(page.path), path: page.path },
        UpdateExpression: orphan ? 'SET orphanPk = :o' : 'REMOVE orphanPk',
        ...(orphan && { ExpressionAttributeValues: { ':o': 'ORPHAN' } }),
      }),
    );
    orphansUpdated++;
  }

  // Published pages whose breadcrumb parent doesn't link to them from <main> (true orphans are reported separately)
  let iaOrphansUpdated = 0;
  for (const page of pages.values()) {
    const parent = page.parentPath && page.parentPath !== page.path ? pages.get(page.parentPath) : undefined;
    const iaOrphan = page.status === 'published' && parent?.status === 'published' && hasMainReferrer.has(page.path) && !mainEdges.has(`${page.parentPath}|${page.path}`);
    const count = mainReferrerCounts.get(page.path) ?? 0;
     if (iaOrphan === !!page.iaOrphanPk && (!iaOrphan || page.mainReferrerCount === count)) continue;
    await db.send(
      new UpdateCommand({
        TableName: PAGES,
        Key: { pk: pagePk(page.path), path: page.path },
        UpdateExpression: iaOrphan ? 'SET iaOrphanPk = :o, mainReferrerCount = :c' : 'REMOVE iaOrphanPk, mainReferrerCount',
        ...(iaOrphan && { ExpressionAttributeValues: { ':o': 'IA_ORPHAN', ':c': count } }),
      }),
    );
    iaOrphansUpdated++;
  }

  return { targets: referrers.size, newTargets: newTargets.length, rechecks: rechecks.length, queued: jobs.length, countsUpdated, orphansUpdated, iaOrphansUpdated };
};