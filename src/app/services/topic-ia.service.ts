import { inject, Injectable } from '@angular/core';

import { TreeNode } from 'primeng/api';

import { FetchService } from './fetch.service';

export interface TopicIaNodeData {
  h1: string;
  url: string;
  originalParent?: string;
  visits?: number;
  dropdownOptionCount?: number;
}

export interface TopicIaBrokenLink {
  parentUrl?: string;
  url: string;
  status: number;
}

export interface TopicIaBreadcrumbItem {
  label: string;
  url: string;
}

export interface TopicIaResult {
  rootUrl: string;
  depth: number;
  tree: TreeNode<TopicIaNodeData>[];
  breadcrumb: TopicIaBreadcrumbItem[];
  brokenLinks: TopicIaBrokenLink[];
  suggestedSections: TopicIaSuggestedSection[];
  visitsLoaded: boolean;
  crawledAt: string;
}

export type TopicIaSuggestedSectionKey = 'mostRequested' | 'doormats' | 'focusOn' | 'features' | 'notSuggested';

export interface TopicIaSuggestedSection {
  key: TopicIaSuggestedSectionKey;
  nodes: TreeNode<TopicIaNodeData>[];
}

export interface TopicIaBuildOptions {
  onStart?: (totalUrls: number) => void;
  onProgress?: (processed: number, total: number) => void;
  onDone?: () => void;
}

interface TopicPageMetadata {
  h1: string;
  breadcrumb: TopicIaBreadcrumbItem[];
  links: string[];
  dropdownOptionCounts: Map<string, number>;
  dropdownOptionUrls: Set<string>;
  status: number;
}

interface TopicIaCrawlState {
  total: number;
  processed: number;
  rootBreadcrumb: TopicIaBreadcrumbItem[];
  dropdownOptionUrls: Set<string>;
}

@Injectable({ providedIn: 'root' })
export class TopicIaService {
  private readonly fetchService = inject(FetchService);
  private readonly cache = new Map<string, TopicIaResult>();
  private readonly visitsByUrl = new Map<string, number>();
  private readonly visitsByPath = new Map<string, number>();
  private visitsLoadPromise?: Promise<void>;
  private readonly skipFormsAndPubs = new Set([
    'https://www.canada.ca/en/revenue-agency/services/forms-publications/forms.html',
    'https://www.canada.ca/fr/agence-revenu/services/formulaires-publications/formulaires.html',
    'https://www.canada.ca/en/revenue-agency/services/forms-publications/publications.html',
    'https://www.canada.ca/fr/agence-revenu/services/formulaires-publications/publications.html',
  ]);

  async buildIaTree(rootUrl: string, depth: number, options?: TopicIaBuildOptions): Promise<TopicIaResult> {
    const normalizedRoot = this.normalizeUrl(rootUrl);
    const brokenLinks: TopicIaBrokenLink[] = [];
    const state: TopicIaCrawlState = { total: 1, processed: 0, rootBreadcrumb: [], dropdownOptionUrls: new Set() };
    options?.onStart?.(state.total);

    try {
      const tree = await this.buildIaTreeInternal([normalizedRoot], depth, undefined, state, brokenLinks, options);
      await this.ensureVisitsLoaded();
      this.applyVisits(tree);
      const result: TopicIaResult = {
        rootUrl: normalizedRoot,
        depth,
        tree,
        breadcrumb: state.rootBreadcrumb,
        brokenLinks,
        suggestedSections: this.buildSuggestedSections(tree),
        visitsLoaded: this.visitsByUrl.size > 0,
        crawledAt: new Date().toISOString(),
      };
      this.cache.set(normalizedRoot, result);
      return result;
    } finally {
      options?.onDone?.();
    }
  }

  getCachedResultFor(rootUrl: string): TopicIaResult | null {
    return this.cache.get(this.normalizeUrl(rootUrl)) ?? null;
  }

  getVisitsForUrl(url: string): number | null {
    return this.getVisits(url);
  }

  async isLinkedFromBreadcrumbParent(breadcrumb: TopicIaBreadcrumbItem[], pageUrl: string): Promise<boolean | null> {
    const parentUrl = breadcrumb.at(-1)?.url;
    if (!parentUrl) return null;
    const metadata = await this.getPageMetadata(parentUrl);
    if (metadata.status !== 200) return null;
    const pageKey = this.normalizeUrl(pageUrl);
    return metadata.links.some((link) => this.normalizeUrl(link) === pageKey);
  }

  private async buildIaTreeInternal(
    urls: string[],
    depth: number,
    parentUrl: string | undefined,
    state: TopicIaCrawlState,
    brokenLinks: TopicIaBrokenLink[],
    options?: TopicIaBuildOptions,
    dropdownOptionCounts = new Map<string, number>(),
  ): Promise<TreeNode<TopicIaNodeData>[]> {
    if (depth <= 0) return [];
    const nodes: TreeNode<TopicIaNodeData>[] = [];

    for (const url of urls) {
      if (state.dropdownOptionUrls.has(this.normalizeUrl(url))) continue;
      const metadata = await this.getPageMetadata(url);
      state.processed += 1;
      options?.onProgress?.(state.processed, state.total);

      if (metadata.status !== 200) {
        brokenLinks.push({ parentUrl, url, status: metadata.status });
        continue;
      }
      metadata.dropdownOptionUrls.forEach((dropdownUrl) => state.dropdownOptionUrls.add(dropdownUrl));
      if (!parentUrl) state.rootBreadcrumb = metadata.breadcrumb;
      if (parentUrl && this.normalizeUrl(metadata.breadcrumb.at(-1)?.url ?? '') !== this.normalizeUrl(parentUrl)) continue;

      const node: TreeNode<TopicIaNodeData> = {
        label: metadata.h1 || url,
        data: {
          h1: metadata.h1 || url,
          url,
          originalParent: parentUrl,
          dropdownOptionCount: dropdownOptionCounts.get(this.normalizeUrl(url)),
        },
        expanded: true,
        children: [],
      };

      if (metadata.links.length && depth > 1) {
        const limit = this.skipFormsAndPubs.has(url) ? 5 : metadata.links.length;
        const links = metadata.links.filter((link) => !state.dropdownOptionUrls.has(this.normalizeUrl(link))).slice(0, limit);
        state.total += links.length;
        options?.onProgress?.(state.processed, state.total);
        node.children = await this.buildIaTreeInternal(links, depth - 1, url, state, brokenLinks, options, metadata.dropdownOptionCounts);
      }

      nodes.push(node);
    }

    return nodes;
  }

  private async getPageMetadata(url: string): Promise<TopicPageMetadata> {
    try {
      const response = await this.fetchService.fetchContentAndStatus(url, 'prod', 1, 'none', true);
      if (response.status !== 200) return { h1: '', breadcrumb: [], links: [], dropdownOptionCounts: new Map(), dropdownOptionUrls: new Set(), status: response.status || 0 };

      const doc = response.doc;
      const h1 = Array.from(doc.querySelectorAll('h1'))
        .map((heading) => heading.textContent?.trim() ?? '')
        .filter(Boolean)
        .join(' / ');
      const breadcrumb = Array.from(doc.querySelectorAll<HTMLAnchorElement>('.breadcrumb li a[href]'))
        .map((anchor) => {
          const breadcrumbUrl = this.resolveHttpUrl(anchor.getAttribute('href') ?? '', response.finalUrl);
          if (!breadcrumbUrl) return null;
          return {
            label: anchor.textContent?.trim() || breadcrumbUrl,
            url: breadcrumbUrl,
          };
        })
        .filter((value): value is TopicIaBreadcrumbItem => !!value);
      const root = doc.querySelector('main');
      const rootUrl = new URL(response.finalUrl || url);
      const dropdownOptionCounts = new Map<string, number>();
      const dropdownOptionUrls = new Set<string>();
      root?.querySelectorAll<HTMLElement>('.wb-fieldflow').forEach((fieldflow) => {
        const item = fieldflow.closest<HTMLElement>('.col-lg-4, .col-md-6, li');
        const primaryLink = item?.querySelector<HTMLAnchorElement>('h2 a[href], h3 a[href]');
        const primaryUrl = primaryLink ? this.resolveHttpUrl(primaryLink.getAttribute('href') ?? '', response.finalUrl || url) : null;
        const optionUrls = Array.from(fieldflow.querySelectorAll<HTMLAnchorElement>('a[href]'))
          .map((anchor) => this.resolveHttpUrl(anchor.getAttribute('href') ?? '', response.finalUrl || url))
          .filter((optionUrl): optionUrl is string => !!optionUrl);
        optionUrls.forEach((optionUrl) => dropdownOptionUrls.add(this.normalizeUrl(optionUrl)));
        const optionCount = optionUrls.length;
        if (primaryUrl && optionCount) {
          const key = this.normalizeUrl(primaryUrl);
          dropdownOptionCounts.set(key, (dropdownOptionCounts.get(key) ?? 0) + optionCount);
        }
      });
      const links = root
        ? Array.from(
            new Set(
              Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]'))
                .filter((anchor) => !anchor.closest('.wb-fieldflow'))
                .map((anchor) => this.resolveHttpUrl(anchor.getAttribute('href') ?? '', response.finalUrl || url))
                .filter((value): value is string => !!value)
                .filter((value) => !dropdownOptionUrls.has(this.normalizeUrl(value)))
                .filter((value) => {
                  const candidate = new URL(value);
                  return candidate.origin === rootUrl.origin && this.normalizeUrl(value) !== this.normalizeUrl(response.finalUrl || url);
                }),
            ),
          )
        : [];

      return { h1, breadcrumb, links, dropdownOptionCounts, dropdownOptionUrls, status: response.status };
    } catch {
      return { h1: '', breadcrumb: [], links: [], dropdownOptionCounts: new Map(), dropdownOptionUrls: new Set(), status: 0 };
    }
  }

  private resolveHttpUrl(href: string, baseUrl: string): string | null {
    if (!href || href.startsWith('#')) return null;
    try {
      const resolved = new URL(href, baseUrl);
      if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
      resolved.hash = '';
      return resolved.toString();
    } catch {
      return null;
    }
  }

  private ensureVisitsLoaded(): Promise<void> {
    this.visitsLoadPromise ??= this.loadVisits();
    return this.visitsLoadPromise;
  }

  private async loadVisits(): Promise<void> {
    try {
      const response = await fetch(new URL('visits-urls.json', document.baseURI).toString());
      if (!response.ok) return;
      const entries: unknown = await response.json();
      if (!Array.isArray(entries)) return;

      for (const entry of entries) {
        if (!entry || typeof entry !== 'object') continue;
        const typed = entry as { url?: unknown; visits?: unknown };
        if (typeof typed.url !== 'string') continue;
        const visits = typeof typed.visits === 'number' ? Math.round(typed.visits) : typeof typed.visits === 'string' ? this.parseVisits(typed.visits) : null;
        if (visits === null) continue;
        const url = /^https?:\/\//i.test(typed.url) ? typed.url : `https://${typed.url.replace(/^\/+/, '')}`;
        const normalized = this.normalizeUrl(url);
        this.visitsByUrl.set(normalized, visits);
        const path = this.normalizedPath(url);
        if (path) this.visitsByPath.set(path, visits);
      }
    } catch {
      // Visits improve suggestions but should never prevent the IA crawl from completing.
    }
  }

  private applyVisits(nodes: TreeNode<TopicIaNodeData>[]): void {
    for (const node of nodes) {
      const visits = this.getVisits(node.data?.url);
      if (visits !== null && node.data) node.data.visits = visits;
      if (node.children?.length) this.applyVisits(node.children);
    }
  }

  private buildSuggestedSections(tree: TreeNode<TopicIaNodeData>[]): TopicIaSuggestedSection[] {
    const root = tree[0];
    const doormats = (root?.children ?? []).map((node) => this.cloneSuggestionNode(node));
    const deeper: TreeNode<TopicIaNodeData>[] = [];
    const seen = new Set<string>();

    const collect = (nodes: TreeNode<TopicIaNodeData>[]): void => {
      for (const node of nodes) {
        const key = this.normalizeUrl(node.data?.url ?? '');
        if (key && !seen.has(key)) {
          seen.add(key);
          deeper.push(this.cloneSuggestionNode(node));
        }
        if (node.children?.length) collect(node.children);
      }
    };
    for (const child of root?.children ?? []) collect(child.children ?? []);

    const mostRequested = deeper
      .filter((node) => node.data?.visits !== undefined)
      .sort((a, b) => (b.data?.visits ?? 0) - (a.data?.visits ?? 0))
      .slice(0, 6);
    const mostRequestedUrls = new Set(mostRequested.map((node) => this.normalizeUrl(node.data?.url ?? '')));
    const notSuggested = deeper.filter((node) => !mostRequestedUrls.has(this.normalizeUrl(node.data?.url ?? ''))).sort((a, b) => (b.data?.visits ?? -1) - (a.data?.visits ?? -1));

    return [
      { key: 'mostRequested', nodes: mostRequested },
      { key: 'doormats', nodes: doormats },
      { key: 'focusOn', nodes: [] },
      { key: 'features', nodes: [] },
      { key: 'notSuggested', nodes: notSuggested },
    ];
  }

  private cloneSuggestionNode(node: TreeNode<TopicIaNodeData>): TreeNode<TopicIaNodeData> {
    return {
      label: node.label,
      data: node.data ? { ...node.data } : undefined,
      expanded: false,
      children: [],
    };
  }

  private getVisits(url?: string): number | null {
    if (!url) return null;
    const byUrl = this.visitsByUrl.get(this.normalizeUrl(url));
    if (byUrl !== undefined) return byUrl;
    const path = this.normalizedPath(url);
    return path ? (this.visitsByPath.get(path) ?? null) : null;
  }

  private normalizedPath(url: string): string | null {
    try {
      return decodeURIComponent(new URL(this.normalizeUrl(url)).pathname)
        .replace(/\/$/, '')
        .toLowerCase();
    } catch {
      return null;
    }
  }

  private parseVisits(value: string): number | null {
    const parsed = Number(value.replace(/[^\d.]/g, ''));
    return Number.isFinite(parsed) ? Math.round(parsed) : null;
  }

  private normalizeUrl(url: string): string {
    try {
      const normalized = new URL(url);
      normalized.hash = '';
      normalized.search = '';
      if (normalized.hostname.toLowerCase() === 'www.canada.ca' && normalized.pathname.startsWith('/content/canadasite/')) {
        normalized.pathname = normalized.pathname.slice('/content/canadasite'.length);
      }
      return normalized.toString().replace(/\/$/, '');
    } catch {
      return url.trim().split(/[?#]/, 1)[0].replace(/\/$/, '');
    }
  }
}
