import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';

import { firstValueFrom } from 'rxjs';

import { environment } from '../../../environments/environment';

export type LinkKind = 'main' | 'breadcrumb';
export type TargetState = 'published' | 'unpublished' | 'notFound' | 'redirected' | 'unexpected' | 'notInSitemap';
export type TextMatch = 'contains' | 'startsWith' | 'endsWith' | 'exact';

/** One page of a list (backend caps a page to 2000 items to keep under 6MB transfer limit).
 *  `nextCursor` is present when more pages remain. Pass it back to get the next page.
 */
export interface Paged<T> {
  items: T[];
  nextCursor?: string;
}

export interface PageItem {
  pk: string;
  path: string;
  lang: string;
  oppPath?: string;
  h1?: string;
  lastmod?: string;
  lastCrawled?: string;
  status: Exclude<TargetState, 'notInSitemap'>;
  unpublishedAt?: string;
  redirectTo?: string;
  lastChecked?: string;
  referrerCount?: number;
  parentPath?: string;
  mainReferrerCount?: number;
}

export interface LinkTarget {
  text: string;
  hash?: string; // anchor, without '#'
  query?: string; // query string, without '?'
}

/** One row per destination + anchor, each with the link texts used for that anchor */
export function splitByAnchor<T extends { links: LinkTarget[] }>(row: T): (T & { hash?: string; texts: string[] })[] {
  const byHash = new Map<string, Set<string>>();
  for (const { text, hash } of row.links) {
    const key = hash ?? '';
    byHash.set(key, (byHash.get(key) ?? new Set()).add(text));
  }
  return [...byHash].map(([hash, texts]) => ({ ...row, hash: hash || undefined, texts: [...texts] }));
}

export interface Referrer {
  kind: LinkKind;
  fromPath: string;
  texts: string[]; // array of link text used on the referring page
  links: LinkTarget[];
  position?: number;
  fromState: TargetState;
}

export interface OutgoingLink {
  kind: LinkKind;
  toPath: string;
  texts: string[];
  links: LinkTarget[];
  position?: number;
  state: TargetState;
}

export interface LinkCounts {
  path: string;
  referrers: number; // <main> links pointing to the page
  outgoing: number; // <main> links on the page
  breadcrumb: number; // referring links from breadcrumbs (for move report)
  children: number; // child pages based on URL structure (for move report)
}

export interface LinkPair {
  path: string;
  oppPath: string | null; // null when unknown
  indexed: boolean; // false when the page isn't in the index yet
}

export interface BatchCounts {
  items: LinkCounts[];
  invalid: string[]; // inputs that weren't canada.ca paths or URLs
}

export interface LinkTextHit {
  fromPath: string;
  dest: string; // toPath plus #anchor
  text: string;
}

export interface TextCount {
  text: string; // lowercased, whitespace normalized
  count: number;
}

const BATCH_SIZE = 100; // the API's per-request limit

/** Lookups against the link index. Every `path` can be a path or a full Canada.ca URL. Errors are thrown for the caller to handle.
 *  INDEXING IS NOT COMPLETE. DO NOT INTEGRATE THIS INTO OTHER COMPONENTS YET!
 */
@Injectable({ providedIn: 'root' })
export class LinksService {
  private readonly http = inject(HttpClient);

  private readonly FUNCTION_URL = environment.linksFunctionUrl;

  /** Builds query string for various link lookups */
  private get<T>(lookup: string, path?: string, extra: Record<string, string | undefined> = {}): Promise<T> {
    let params = new HttpParams({ fromObject: { lookup } });
    if (path !== undefined) params = params.set('path', path);
    for (const [key, value] of Object.entries(extra)) {
      if (value !== undefined) params = params.set(key, value);
    }
    return firstValueFrom(this.http.get<T>(this.FUNCTION_URL, { params }));
  }

  /** All pages are fetched consecutively using cursor from the previous response */
  private async loadAll<T>(getPage: (cursor?: string) => Promise<Paged<T>>, cursor?: string): Promise<T[]> {
    const items: T[] = [];
    do {
      const page = await getPage(cursor);
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return items;
  }

  /** Returns the opposite-language path, or null if the page or its pair isn't indexed */
  async getPair(path: string): Promise<string | null> {
    const result = await this.get<{ path: string; oppPath: string | null }>('pair', path);
    return result.oppPath;
  }

  /** Returns all child pages under the path, including unpublished ones since they impact move references */
  getChildren(path: string, cursor?: string): Promise<Paged<PageItem>> {
    return this.get('children', path, { cursor });
  }

  /** Returns all referring links for the path. Defaults to <main> links only but can include breadcrumb or both */
  getReferrers(path: string, kinds: LinkKind[] = ['main'], cursor?: string): Promise<Paged<Referrer>> {
    return this.get('referrers', path, { kinds: kinds.join(','), cursor });
  }

  /** <main> and breadcrumb links on the page, each tagged with its target's state (published, unpublished, notFound, redirected, unexpected, notInSitemap) */
  getOutgoing(path: string, cursor?: string): Promise<Paged<OutgoingLink>> {
    return this.get('outgoing', path, { cursor });
  }

  /** Counts only, for one page */
  getCounts(path: string): Promise<LinkCounts> {
    return this.get('counts', path);
  }

  /** Counts for many pages, sent in batches of 100. Invalid paths are returned in `invalid`. */
  async getCountsBatch(paths: string[]): Promise<BatchCounts> {
    const result: BatchCounts = { items: [], invalid: [] };
    for (let i = 0; i < paths.length; i += BATCH_SIZE) {
      const batch = await firstValueFrom(this.http.post<BatchCounts>(this.FUNCTION_URL, { paths: paths.slice(i, i + BATCH_SIZE) }));
      result.items.push(...batch.items);
      result.invalid.push(...batch.invalid);
    }
    return result;
  }

  /** Every <main> link text with its usage count, most used first. Slow: scans the whole links table. */
  async getLinkTextCounts(): Promise<TextCount[]> {
    const totals = new Map<string, number>();
    let cursor: string | undefined;
    do {
      const page = await this.get<Paged<TextCount>>('linkTextCounts', undefined, { cursor });
      for (const { text, count } of page.items) totals.set(text, (totals.get(text) ?? 0) + count);
      cursor = page.nextCursor;
    } while (cursor);
    return [...totals].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
  }

  /** Returns opposite-language paths for many links (paths or full URLs). */
  async getPairs(links: string[]): Promise<Map<string, LinkPair>> {
    const unique = [...new Set(links)];
    const batches: string[][] = [];
    for (let i = 0; i < unique.length; i += BATCH_SIZE) batches.push(unique.slice(i, i + BATCH_SIZE));

    const responses = await Promise.all(
      batches.map((paths) => firstValueFrom(this.http.post<{ items: (LinkPair & { input: string })[]; invalid: string[] }>(this.FUNCTION_URL, { lookup: 'pairs', paths }))),
    );

    const pairs = new Map<string, LinkPair>();
    for (const { items } of responses) {
      for (const { input, ...pair } of items) pairs.set(input, pair);
    }
    return pairs;
  }

  /** Pages that dropped out of the sitemap, oldest first */
  getUnpublished(cursor?: string): Promise<Paged<PageItem>> {
    return this.get('unpublished', undefined, { cursor });
  }

  /** Checked link targets (notFound, redirected, unexpected), most referrers first */
  getProblems(cursor?: string): Promise<Paged<PageItem>> {
    return this.get('problems', undefined, { cursor });
  }

  /** Published pages with no <main> referring links, by path */
  getOrphans(cursor?: string): Promise<Paged<PageItem>> {
    return this.get('orphans', undefined, { cursor });
  }

  /** Published pages whose breadcrumb parent doesn't link to them, by path */
  getIaOrphans(cursor?: string): Promise<Paged<PageItem>> {
    return this.get('iaOrphans', undefined, { cursor });
  }

  /** One chunk of a link text search. Pass `nextCursor` back to continue the scan. */
  searchLinkText(q: string, match: TextMatch, cursor?: string): Promise<Paged<LinkTextHit>> {
    return this.get('linkText', undefined, { q, match, cursor });
  }

  /** The getAll functions send one request per 2000 items.
   *  Avoid using these until the data is actually needed. Load time will be much slower for top level pages.
   */

  /** All remaining referring links, from `cursor` onward (or from the start). */
  getAllReferrers(path: string, kinds: LinkKind[] = ['main'], cursor?: string): Promise<Referrer[]> {
    return this.loadAll((next) => this.getReferrers(path, kinds, next), cursor);
  }

  /** All remaining outgoing links, from `cursor` onward (or from the start) */
  getAllOutgoing(path: string, cursor?: string): Promise<OutgoingLink[]> {
    return this.loadAll((next) => this.getOutgoing(path, next), cursor);
  }

  /** All remaining child pages, from `cursor` onward (or from the start) */
  getAllChildren(path: string, cursor?: string): Promise<PageItem[]> {
    return this.loadAll((next) => this.getChildren(path, next), cursor);
  }

  /** All remaining unpublished pages, from `cursor` onward (or from the start) */
  getAllUnpublished(cursor?: string): Promise<PageItem[]> {
    return this.loadAll((next) => this.getUnpublished(next), cursor);
  }

  /** All remaining problem pages, from `cursor` onward (or from the start) */
  getAllProblems(cursor?: string): Promise<PageItem[]> {
    return this.loadAll((next) => this.getProblems(next), cursor);
  }

  /** All remaining orphaned pages, from `cursor` onward (or from the start) */
  getAllOrphans(cursor?: string): Promise<PageItem[]> {
    return this.loadAll((next) => this.getOrphans(next), cursor);
  }

  /** All remaining IA orphaned pages, from `cursor` onward (or from the start) */
  getAllIaOrphans(cursor?: string): Promise<PageItem[]> {
    return this.loadAll((next) => this.getIaOrphans(next), cursor);
  }

  /** Every match, up to `max`. `truncated` is true when there were more. Slow: scans the whole links table. */
  async searchAllLinkText(q: string, match: TextMatch, max = 10000): Promise<{ items: LinkTextHit[]; truncated: boolean }> {
    const items: LinkTextHit[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.searchLinkText(q, match, cursor);
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor && items.length < max);
    return { items: items.slice(0, max), truncated: !!cursor || items.length > max };
  }
}
