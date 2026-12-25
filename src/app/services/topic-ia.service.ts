import { inject, Injectable } from '@angular/core';

import { TreeNode } from 'primeng/api';

import { UpdService } from './data-sources/upd.service';
import { FetchService } from './fetch.service';

export interface TopicIaLivePair {
  sourceFinalUrl: string;
  counterpart: TopicIaNodeData;
}

export interface TopicIaNodeData {
  h1: string;
  url: string;
  originalParent?: string;
  visits?: number;
  dropdownOptionCount?: number;
  httpStatus?: number;
  alternateLanguageUrl?: string;
  finalUrl?: string;
  missingFromLanguage?: 'en' | 'fr';
  bilingualIssue?: 'missing' | 'unpairable';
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
  alternateLanguageUrl?: string;
  finalUrl: string;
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
  private readonly updService = inject(UpdService);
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
      const tree = await this.buildIaTreeInternal([normalizedRoot], depth + 1, undefined, state, brokenLinks, options);
      if (!this.updService.hasData()) await this.updService.fetchData();
      this.applyVisits(tree);
      const result: TopicIaResult = {
        rootUrl: normalizedRoot,
        depth,
        tree,
        breadcrumb: state.rootBreadcrumb,
        brokenLinks,
        suggestedSections: this.buildSuggestedSections(tree),
        visitsLoaded: this.updService.hasData(),
        crawledAt: new Date().toISOString(),
      };
      return result;
    } finally {
      options?.onDone?.();
    }
  }

  getVisitsForUrl(url: string): number | null {
    return this.getVisits(url);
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
        nodes.push({
          label: url,
          data: {
            h1: url,
            url,
            originalParent: parentUrl,
            httpStatus: metadata.status,
            finalUrl: metadata.finalUrl,
          },
          expanded: false,
          children: [],
        });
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
          alternateLanguageUrl: metadata.alternateLanguageUrl,
          finalUrl: metadata.finalUrl,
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

  async verifyLiveCounterpart(url: string, language: 'en' | 'fr'): Promise<TopicIaLivePair | null> {
    const source = await this.getPageMetadata(url);
    if (source.status !== 200 || !source.alternateLanguageUrl) return null;
    const target = await this.getPageMetadata(source.alternateLanguageUrl);
    if (target.status !== 200 || !new URL(target.finalUrl).pathname.startsWith(`/${language}/`)) return null;
    return {
      sourceFinalUrl: source.finalUrl,
      counterpart: {
        url: source.alternateLanguageUrl,
        finalUrl: target.finalUrl,
        alternateLanguageUrl: source.finalUrl,
        h1: target.h1 || target.finalUrl,
        visits: this.getVisitsForUrl(target.finalUrl) ?? undefined,
      },
    };
  }

  private async getPageMetadata(url: string): Promise<TopicPageMetadata> {
    try {
      const response = await this.fetchService.fetchContentAndStatus(url, 'prod', 1, 'none', true);
      if (response.status !== 200)
        return {
          h1: '',
          breadcrumb: [],
          links: [],
          dropdownOptionCounts: new Map(),
          dropdownOptionUrls: new Set(),
          status: response.status || 0,
          finalUrl: response.finalUrl || url,
        };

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
      const oppositeLanguage = rootUrl.pathname.startsWith('/fr/') ? 'en' : 'fr';
      const alternateLink = doc.querySelector(`link[rel="alternate"][hreflang|="${oppositeLanguage}"][href]`) ?? doc.querySelector(`#wb-lng a[lang|="${oppositeLanguage}"][href]`);
      const alternateLanguageUrl = alternateLink ? (this.resolveHttpUrl(alternateLink.getAttribute('href') ?? '', response.finalUrl || url) ?? undefined) : undefined;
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

      return { h1, breadcrumb, links, dropdownOptionCounts, dropdownOptionUrls, status: response.status, alternateLanguageUrl, finalUrl: response.finalUrl || url };
    } catch {
      return { h1: '', breadcrumb: [], links: [], dropdownOptionCounts: new Map(), dropdownOptionUrls: new Set(), status: 0, finalUrl: url };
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
    const visits = this.updService.findVisitsByUrl(this.normalizeUrl(url).replace(/^https?:\/\//i, ''));
    return visits >= 0 ? visits : null;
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
