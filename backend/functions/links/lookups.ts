import { BatchGetCommand, GetCommand, QueryCommand, QueryCommandInput, ScanCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { db, LinkKind, LINKS, LinkTarget, normalizePath, PAGES, pagePk, queryAll, TASKS  } from './shared';

const PAGE_NAMES = { '#p': 'path', '#s': 'status' };
const PAGE_SIZE = 2000; // fxn url is limited to 6MB so make sure this falls under the limit
const LINK_KINDS: LinkKind[] = ['main', 'breadcrumb'];

export type TargetState = 'published' | 'unpublished' | 'notFound' | 'redirected' | 'unexpected' | 'notInSitemap';

export interface LinkCounts {
  path: string;
  referrers: number; // pages linking here from <main>
  outgoing: number; // <main> links on this page
  breadcrumb: number; // pages linking here from their breadcrumb (part of move report)
  children: number; // known pages under this path (part of move report)
}

export interface Paged<T> {
  items: T[];
  nextCursor?: string; // pass back as `cursor` to get the next page; absent on the last page
}

export interface Referrer {
  kind: LinkKind;
  fromPath: string;
  texts: string[]; // old version: array of link text used by the referring page
  links: LinkTarget[]; // new version: array of link text, anchors, and query strings
  position?: number;
  fromState: TargetState; // status of the referring page, 'published', 'redirected' etc.
}

export interface OutgoingLink {
  kind: LinkKind;
  toPath: string;
  texts: string[]; // old version: array of link text used by the page
  links: LinkTarget[]; // new version: array of link text, anchors, and query strings
  position?: number;
  state: TargetState;
}

export interface PairInfo {
  path: string;
  oppPath: string | null; // opposite-language path, or null when unknown
  indexed: boolean; // false when the page isn't in the index (yet)
}

export interface TaskSummary {
  taskId: string;
  nameEN: string;
  nameFR: string;
  countEN: number;
  countFR: number;
}

export interface TaskPage {
  path: string;
  lang: string;
  oppPath?: string;
  h1?: string;
  doubleH1?: string;
}

export interface PageTask {
  taskId: string;
  nameEN: string;
  nameFR: string;
}

export class BadRequestError extends Error {}

/** Most key attributes are strings (except referrerCount in the problems GSI), so a cursor is a base64url JSON object of strings or numbers.
  * DynamoDB rejects a key outside the query's own partition, so a tampered cursor can't read other data.
  */
const encodeCursor = (key?: Record<string, any>) => (key ? Buffer.from(JSON.stringify(key)).toString('base64url') : undefined);

function decodeCursor(cursor?: string): Record<string, string | number> | undefined {
  if (!cursor) return undefined;
  try {
    const key = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf-8'));
    if (key && typeof key === 'object' && !Array.isArray(key) && Object.values(key).every((v) => typeof v === 'string' || typeof v === 'number')) return key;
  } catch {
    // fall through
  }
  throw new BadRequestError('Invalid cursor');
}

/** One page of a Query (up to PAGE_SIZE items), plus a cursor when more remain */
async function queryPage(input: QueryCommandInput, cursor?: string): Promise<Paged<Record<string, any>>> {
  const items: Record<string, any>[] = [];
  let key: Record<string, any> | undefined = decodeCursor(cursor);
  do {
    const response = await db.send(new QueryCommand({ ...input, Limit: PAGE_SIZE - items.length, ExclusiveStartKey: key }));
    items.push(...(response.Items ?? []));
    key = response.LastEvaluatedKey;
  } while (key && items.length < PAGE_SIZE);
  return { items, nextCursor: encodeCursor(key) };
}

/****************************************************************
 ********** PAGES LOOKUP FUNCTIONS ******************************
 ****************************************************************/

/** Opposite-language path (or undefined if the path or its pair is unavailable) */
export async function getPair(path: string): Promise<string | undefined> {
  const response = await db.send(new GetCommand({ TableName: PAGES, Key: { pk: pagePk(path), path } }));
  return response.Item?.pairPath;
}

/** Opposite-language paths for many pages at once */
export async function getPairs(paths: string[]): Promise<Map<string, PairInfo>> {
  const unique = [...new Set(paths)];
  const found = new Map<string, Record<string, any>>();
  for (let i = 0; i < unique.length; i += 100) {
    let keys: Record<string, any>[] = unique.slice(i, i + 100).map((p) => ({ pk: pagePk(p), path: p }));
    while (keys.length) {
      const res = await db.send(
        new BatchGetCommand({
          RequestItems: { [PAGES]: { Keys: keys, ProjectionExpression: '#p, pairPath', ExpressionAttributeNames: { '#p': 'path' } } },
        }),
      );
      for (const item of res.Responses?.[PAGES] ?? []) found.set(item.path, item);
      keys = res.UnprocessedKeys?.[PAGES]?.Keys ?? [];
    }
  }
  return new Map(unique.map((path) => [path, { path, oppPath: (found.get(path)?.pairPath as string | undefined) ?? null, indexed: found.has(path) }]));
}

const toPageItem = ({ pairPath, unpublishedPk, problemPk, orphanPk, iaOrphanPk, ...rest }: Record<string, any>) => ({ ...rest, oppPath: pairPath });

const toPageItems = (page: Paged<Record<string, any>>) => ({ ...page, items: page.items.map(toPageItem) });

/** Every page under a path (at any depth). Includes unpublished pages so filter on status! */
export async function getChildren(path: string, cursor?: string) {
  return toPageItems(await queryPage({
    TableName: PAGES,
    KeyConditionExpression: 'pk = :pk AND begins_with(#p, :prefix)',
    ExpressionAttributeNames: { '#p': 'path' },
    ExpressionAttributeValues: { ':pk': pagePk(path), ':prefix': `${path}/` },
  },
cursor,
));
}

/** Unpublished pages, oldest to newest. Uses the sparse `unpublished` GSI. */
export async function getUnpublished(cursor?: string) {
  return toPageItems(await queryPage(
    {
      TableName: PAGES,
      IndexName: 'unpublished',
      KeyConditionExpression: 'unpublishedPk = :g',
      ExpressionAttributeValues: { ':g': 'UNPUBLISHED' },
    },
    cursor,
  ));
}

/** Checked link targets (notFound, redirected, unexpected), most referrers first. Uses the sparse `problems` GSI. */
export async function getProblems(cursor?: string) {
  return toPageItems(await queryPage(
    {
      TableName: PAGES,
      IndexName: 'problems',
      KeyConditionExpression: 'problemPk = :g',
      ExpressionAttributeValues: { ':g': 'PROBLEM' },
      ScanIndexForward: false,
    },
    cursor,
  ));
}

/** Published pages with no <main> referring links, by path. Uses the sparse `orphans` GSI. */
export async function getOrphans(cursor?: string) {
  return toPageItems(await queryPage(
    {
      TableName: PAGES,
      IndexName: 'orphans',
      KeyConditionExpression: 'orphanPk = :g',
      FilterExpression: '#s = :pub', // unpublished pages keep the flag until the next check
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':g': 'ORPHAN', ':pub': 'published' },
    },
    cursor,
  ));
}

/** Published pages whose breadcrumb parent doesn't link to them from <main>, by path. Uses the sparse `iaOrphans` GSI. */
export async function getIaOrphans(cursor?: string) {
  return toPageItems(await queryPage(
    {
      TableName: PAGES,
      IndexName: 'iaOrphans',
      KeyConditionExpression: 'iaOrphanPk = :g',
      FilterExpression: '#s = :pub', // unpublished pages keep the flag until the next check
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':g': 'IA_ORPHAN', ':pub': 'published' },
    },
    cursor,
  ));
}

/****************************************************************
 ********** LINKS LOOKUP FUNCTIONS ******************************
 ****************************************************************/

 /** Reads new `links` items and old `texts`-only items for compatibility during update */
const toLinks = (i: Record<string, any>): LinkTarget[] => i.links ?? ((i.texts ?? []) as string[]).map((text) => ({ text }));
const toTexts = (links: LinkTarget[]) => [...new Set(links.map((l) => l.text))];

/** Page status for each path (missing = not in the pages table) */
async function getStatuses(paths: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(paths)];
  const status = new Map<string, string>();
  for (let i = 0; i < unique.length; i += 100) {
    let keys: Record<string, any>[] = unique.slice(i, i + 100).map((p) => ({ pk: pagePk(p), path: p }));
    while (keys.length) {
      const response = await db.send(
        new BatchGetCommand({
          RequestItems: { [PAGES]: { Keys: keys, ProjectionExpression: '#p, #s', ExpressionAttributeNames: PAGE_NAMES } },
        }),
      );
      for (const item of response.Responses?.[PAGES] ?? []) status.set(item.path, item.status);
      keys = response.UnprocessedKeys?.[PAGES]?.Keys ?? [];
    }
  }
  return status;
}

/** Referring links for a given path. Defaults to `['main']` but can include both `['main', 'breadcrumb']`. Unpublished pages are not included since their outgoing links are removed. */
export async function getReferrers(path: string, kinds: LinkKind[] = ['main'], cursor?: string): Promise<Paged<Referrer>> {
  const wanted = LINK_KINDS.filter((k) => kinds.includes(k));
  if (!wanted.length) return { items: [] };
  const everyKind = wanted.length === LINK_KINDS.length;
  const page = await queryPage(
    {
      TableName: LINKS,
      IndexName: 'referrers',
      KeyConditionExpression: everyKind ? 'toPath = :t' : 'toPath = :t AND begins_with(kindFrom, :k)',
      ExpressionAttributeValues: everyKind ? { ':t': path } : { ':t': path, ':k': `${wanted[0]}#` },
    },
    cursor,
  );
  const fromOf = (i: Record<string, any>) => (i.kindFrom as string).slice((i.kindFrom as string).indexOf('#') + 1);
  const status = await getStatuses(page.items.map(fromOf));
  return {
    items: page.items.map((i) => {
      const kindFrom = i.kindFrom as string;
      const links = toLinks(i);
      return {
        kind: kindFrom.slice(0, kindFrom.indexOf('#')) as LinkKind,
        fromPath: fromOf(i),
        texts: toTexts(links),
        links,
        position: i.position as number | undefined,
        fromState: (status.get(fromOf(i)) ?? 'notInSitemap') as TargetState,
      };
    }),
    nextCursor: page.nextCursor,
  };
}

/** Outgoing links for a given path. Tagged with target state: `published`, `unpublished`, `notFound`, `redirected`, `unexpected`, `notInSitemap` */
export async function getOutgoing(path: string, cursor?: string): Promise<Paged<OutgoingLink>> {
  const page = await queryPage(
    { TableName: LINKS, KeyConditionExpression: 'fromPath = :f', ExpressionAttributeValues: { ':f': path } },
    cursor,
  );
  const edges = page.items;
  const status = await getStatuses(edges.map((e) => e.toPath as string));
  return {
    items: edges.map((e) => {
    const links = toLinks(e);
    return {
      kind: (e.kindTo as string).split('#')[0] as LinkKind,
      toPath: e.toPath as string,
      texts: toTexts(links),
      links,
      position: e.position as number | undefined,
      state: (status.get(e.toPath) ?? 'notInSitemap') as TargetState,
    };
  }),
    nextCursor: page.nextCursor,
  };
}

/****************************************************************
 ********** LINK TEXT LOOKUP FUNCTIONS **************************
 ****************************************************************/

const SCAN_BUDGET_MS = 20_000; // must be under the 30s Lambda timeout (the frontend can continue scanning with the cursor)
const MAX_HITS = 5000; // keeps it under the 6MB limit
const MAX_TEXTS = 20000; // unique texts per counts response, keeps it under the 6MB limit
const MAX_TEXT_QUERY = 200;
const TEXT_MATCHES = ['contains', 'startsWith', 'endsWith', 'exact'] as const;
export type TextMatch = (typeof TEXT_MATCHES)[number];

export interface LinkTextHit {
  fromPath: string;
  dest: string; // toPath plus #anchor
  text: string;
}

export interface TextCount {
  text: string; // lowercased, whitespace normalized
  count: number; // page + destination pairs using this text
}

const normText = (text: string) => text.replace(/\s+/g, ' ').trim().toLocaleLowerCase();

/** Scans <main> links in chunks until the table ends, the time budget runs out, or stop() is true */
async function scanMainLinks(cursor: string | undefined, onEdge: (edge: Record<string, any>) => void, stop: () => boolean): Promise<string | undefined> {
  const started = Date.now();
  let key: Record<string, any> | undefined = decodeCursor(cursor);
  do {
    const res = await db.send(
      new ScanCommand({
        TableName: LINKS,
        ProjectionExpression: 'fromPath, toPath, links, texts',
        FilterExpression: 'begins_with(kindTo, :k)',
        ExpressionAttributeValues: { ':k': 'main#' },
        ExclusiveStartKey: key,
      }),
    );
    for (const edge of res.Items ?? []) onEdge(edge);
    key = res.LastEvaluatedKey;
  } while (key && !stop() && Date.now() - started < SCAN_BUDGET_MS);
  return encodeCursor(key);
}

/** <main> links whose text matches q (case and whitespace insensitive) */
export async function searchLinkText(q: string, match: TextMatch, cursor?: string): Promise<Paged<LinkTextHit>> {
  const needle = normText(q);
  const test: Record<TextMatch, (t: string) => boolean> = {
    contains: (t) => t.includes(needle),
    startsWith: (t) => t.startsWith(needle),
    endsWith: (t) => t.endsWith(needle),
    exact: (t) => t === needle,
  };
  const items: LinkTextHit[] = [];
  const nextCursor = await scanMainLinks(
    cursor,
    (edge) => {
      for (const link of toLinks(edge)) {
        if (test[match](normText(link.text))) {
          items.push({ fromPath: edge.fromPath, dest: edge.toPath + (link.hash ? `#${link.hash}` : ''), text: link.text });
        }
      }
    },
    () => items.length >= MAX_HITS,
  );
  return { items, nextCursor };
}

/** Partial counts per link text; the frontend merges the pages */
export async function countLinkTexts(cursor?: string): Promise<Paged<TextCount>> {
  const counts = new Map<string, number>();
  const nextCursor = await scanMainLinks(
    cursor,
    (edge) => {
      for (const text of new Set(toLinks(edge).map((l) => normText(l.text)).filter(Boolean))) {
        counts.set(text, (counts.get(text) ?? 0) + 1);
      }
    },
    () => counts.size >= MAX_TEXTS,
  );
  return { items: [...counts].map(([text, count]) => ({ text, count })), nextCursor };
}

/****************************************************************
 ********** SHARED LOOKUP FUNCTIONS ******************************
 ****************************************************************/

/** Counts matching items without returning them */
async function countAll(input: QueryCommandInput): Promise<number> {
  let total = 0;
  let key: Record<string, any> | undefined;
  do {
    const response = await db.send(new QueryCommand({ ...input, Select: 'COUNT', ExclusiveStartKey: key }));
    total += response.Count ?? 0;
    key = response.LastEvaluatedKey;
  } while (key);
  return total;
}

/** Counts only. Children includes unpublished pages, since they still sit under the path and get updated during a move. */
export async function getCounts(path: string): Promise<LinkCounts> {
  const referrerCount = (kind: LinkKind) =>
    countAll({
      TableName: LINKS,
      IndexName: 'referrers',
      KeyConditionExpression: 'toPath = :t AND begins_with(kindFrom, :k)',
      ExpressionAttributeValues: { ':t': path, ':k': `${kind}#` },
    });

  const [referrers, breadcrumb, outgoing, children] = await Promise.all([
    referrerCount('main'),
    referrerCount('breadcrumb'),
    countAll({
      TableName: LINKS,
      KeyConditionExpression: 'fromPath = :f AND begins_with(kindTo, :k)',
      ExpressionAttributeValues: { ':f': path, ':k': 'main#' },
    }),
    countAll({
      TableName: PAGES,
      KeyConditionExpression: 'pk = :pk AND begins_with(#p, :prefix)',
      ExpressionAttributeNames: { '#p': 'path' },
      ExpressionAttributeValues: { ':pk': pagePk(path), ':prefix': `${path}/` },
    }),
  ]);
  return { path, referrers, outgoing, breadcrumb, children };
}

/****************************************************************
 ********** TASKS LOOKUP FUNCTIONS ******************************
 ****************************************************************/

 /** Every task with its published page counts, sorted by English name */
export async function getTasks(cursor?: string): Promise<Paged<TaskSummary>> {
  const page = await queryPage(
    { TableName: TASKS, IndexName: 'taskList', KeyConditionExpression: 'listPk = :t', ExpressionAttributeValues: { ':t': 'TASK' } },
    cursor,
  );
  return {
    items: page.items.map(({ taskId, nameEN, nameFR, countEN, countFR }) => ({ taskId, nameEN, nameFR, countEN, countFR })),
    nextCursor: page.nextCursor,
  };
}

/** Published pages in a task, with H1s and opposite-language paths */
export async function getTaskPages(taskId: string, cursor?: string): Promise<Paged<TaskPage>> {
  const page = await queryPage(
    {
      TableName: TASKS,
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :p)',
      ExpressionAttributeValues: { ':pk': `TASK#${taskId}`, ':p': 'PAGE#' },
    },
    cursor,
  );
  return {
    items: page.items.map(({ path, lang, pairPath, h1, doubleH1 }) => ({ path, lang, oppPath: pairPath, h1, doubleH1 })),
    nextCursor: page.nextCursor,
  };
}

/** Tasks a published page belongs to */
export async function getPageTasks(path: string): Promise<PageTask[]> {
  const items = await queryAll({
    TableName: TASKS,
    IndexName: 'byPath',
    KeyConditionExpression: '#p = :path',
    ExpressionAttributeNames: { '#p': 'path' },
    ExpressionAttributeValues: { ':path': path },
  });
  return items.map(({ taskId, nameEN, nameFR }) => ({ taskId, nameEN, nameFR }));
}

/******************************************************************
* HTTP handler
* GET ?lookup=counts&path=/en/... (counts only)
* GET ?lookup=referrers&kinds=main|breadcrumb&path=/en/...
* GET ?lookup=pair|children|outgoing&path=/en/...
* GET ?lookup=unpublished
* GET ?lookup=problems
* GET ?lookup=orphans
* GET ?lookup=iaOrphans
* GET ?lookup=linkText&q=click%20here&match=contains|startsWith|endsWith|exact
* GET ?lookup=linkTextCounts
* POST {"paths": [...]} (up to MAX_BATCH) -> counts for each path
* GET ?lookup=tasks
* GET ?lookup=taskPages&taskId=123
* GET ?lookup=pageTasks&path=/en/...
* POST {"lookup": "pageTasks", "paths": [...]} -> tasks for each path
******************************************************************/

const LOOKUPS = ['pair', 'children', 'referrers', 'outgoing', 'counts', 'unpublished', 'problems', 'orphans', 'iaOrphans', 'linkText', 'linkTextCounts', 'tasks', 'taskPages', 'pageTasks'] as const;
type Lookup = (typeof LOOKUPS)[number];
const MAX_BATCH = 100;

const json = (statusCode: number, body: unknown): APIGatewayProxyResultV2 => ({
  statusCode,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/** POST { lookup?: 'counts' | 'pairs' | 'pageTasks', paths: string[] }. Invalid paths are listed, not failed. */
async function batchLookup(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  let body: any;
  try {
    const text = event.isBase64Encoded && event.body ? Buffer.from(event.body, 'base64').toString('utf-8') : event.body;
    body = JSON.parse(text || '{}');
  } catch {
    return json(400, { error: 'Body must be JSON' });
  }

  const kind = body?.lookup ?? 'counts';
  if (kind !== 'counts' && kind !== 'pairs' && kind !== 'pageTasks') return json(400, { error: "lookup must be 'counts' or 'pairs' or 'pageTasks'" });
  const paths: unknown = body?.paths;
  if (!Array.isArray(paths) || !paths.length || paths.length > MAX_BATCH || paths.some((p) => typeof p !== 'string')) {
    return json(400, { error: `paths must be an array of 1-${MAX_BATCH} strings` });
  }

  const inputs: { input: string; path: string }[] = [];
  const invalid: string[] = [];
  for (const raw of paths as string[]) {
    const path = normalizePath(raw);
    if (path) inputs.push({ input: raw, path });
    else invalid.push(raw);
  }
  const unique = [...new Set(inputs.map((i) => i.path))];

  try {
    if (kind === 'pairs') {
      const pairs = await getPairs(unique);
      return json(200, { items: inputs.map(({ input, path }) => ({ input, ...pairs.get(path)! })), invalid });
    }
    if (kind === 'pageTasks') {
      const found = new Map<string, PageTask[]>();
      for (let i = 0; i < unique.length; i += 10) {
        const chunk = unique.slice(i, i + 10);
        const results = await Promise.all(chunk.map(getPageTasks));
        chunk.forEach((p, n) => found.set(p, results[n]));
      }
      return json(200, { items: inputs.map(({ input, path }) => ({ input, path, tasks: found.get(path)! })), invalid });
    }
    const results: LinkCounts[] = [];
    for (let i = 0; i < unique.length; i += 10) {
      results.push(...(await Promise.all(unique.slice(i, i + 10).map(getCounts))));
    }
    return json(200, { items: results, invalid });
  } catch (error) {
    console.error('Batch lookup error:', error);
    return json(500, { error: 'Lookup failed' });
  }
}

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const method = event.requestContext.http.method;
  if (method === 'OPTIONS') return { statusCode: 200, body: '' };
  if (method === 'POST') return batchLookup(event);
  if (method !== 'GET') return json(405, { error: 'Method not allowed' });

  const { lookup, path: rawPath, kinds, cursor, taskId, q, match } = event.queryStringParameters ?? {};
  if (!lookup || !(LOOKUPS as readonly string[]).includes(lookup)) {
    return json(400, { error: `lookup must be one of: ${LOOKUPS.join(', ')}` });
  }
  const type = lookup as Lookup;

  try {
    if (type === 'unpublished') return json(200, await getUnpublished(cursor));
    if (type === 'problems') return json(200, await getProblems(cursor));
    if (type === 'orphans') return json(200, await getOrphans(cursor));
    if (type === 'iaOrphans') return json(200, await getIaOrphans(cursor));
    if (type === 'linkText') {
      const text = (q ?? '').trim();
      if (text.length < 3 || text.length > MAX_TEXT_QUERY) return json(400, { error: `q must be 3-${MAX_TEXT_QUERY} characters` });
      const mode = (match ?? 'contains') as TextMatch;
      if (!TEXT_MATCHES.includes(mode)) return json(400, { error: `match must be one of: ${TEXT_MATCHES.join(', ')}` });
      return json(200, await searchLinkText(text, mode, cursor));
    }
    if (type === 'linkTextCounts') return json(200, await countLinkTexts(cursor));
    if (type === 'tasks') return json(200, await getTasks(cursor));
    if (type === 'taskPages') {
      if (!taskId || !/^\d+$/.test(taskId)) return json(400, { error: 'taskId must be a number' });
      return json(200, await getTaskPages(taskId, cursor));
    }

    // Accepts a full URL or a path; anything that isn't a www.canada.ca link is rejected
    const path = rawPath ? normalizePath(rawPath) : null;
    if (!path) return json(400, { error: 'path must be a canada.ca path or URL' });

    switch (type) {
      case 'pair':
        return json(200, { path, oppPath: (await getPair(path)) ?? null });
      case 'counts':
        return json(200, await getCounts(path));
      case 'children':
        return json(200, await getChildren(path, cursor));
      case 'referrers': {
        const requested = (kinds ?? 'main').split(',').filter((k): k is LinkKind => LINK_KINDS.includes(k as LinkKind));
        if (!requested.length) return json(400, { error: `kinds must include: ${LINK_KINDS.join(', ')}` });
        return json(200, await getReferrers(path, requested, cursor));
      }
      case 'pageTasks':
        return json(200, { path, items: await getPageTasks(path) });
      default:
        return json(200, await getOutgoing(path, cursor));
    }
  } catch (error) {
    if (error instanceof BadRequestError) return json(400, { error: error.message });
    console.error('Lookup error:', error);
    return json(500, { error: 'Lookup failed' });
  }
};