import { inject, Injectable } from '@angular/core';

import { TreeNode } from 'primeng/api';

import { FetchService } from './fetch.service';

export interface TopicIaNodeData {
  h1: string;
  url: string;
  originalParent?: string;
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
  crawledAt: string;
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
  status: number;
}

interface TopicIaCrawlState {
  total: number;
  processed: number;
  rootBreadcrumb: TopicIaBreadcrumbItem[];
}

@Injectable({ providedIn: 'root' })
export class TopicIaService {
  private readonly fetchService = inject(FetchService);
  private readonly cache = new Map<string, TopicIaResult>();
  private readonly skipFormsAndPubs = new Set([
    'https://www.canada.ca/en/revenue-agency/services/forms-publications/forms.html',
    'https://www.canada.ca/fr/agence-revenu/services/formulaires-publications/formulaires.html',
    'https://www.canada.ca/en/revenue-agency/services/forms-publications/publications.html',
    'https://www.canada.ca/fr/agence-revenu/services/formulaires-publications/publications.html',
  ]);

  async buildIaTree(rootUrl: string, depth: number, options?: TopicIaBuildOptions): Promise<TopicIaResult> {
    const normalizedRoot = this.normalizeUrl(rootUrl);
    const brokenLinks: TopicIaBrokenLink[] = [];
    const state: TopicIaCrawlState = { total: 1, processed: 0, rootBreadcrumb: [] };
    options?.onStart?.(state.total);

    try {
      const tree = await this.buildIaTreeInternal([normalizedRoot], depth, undefined, state, brokenLinks, options);
      const result: TopicIaResult = {
        rootUrl: normalizedRoot,
        depth,
        tree,
        breadcrumb: state.rootBreadcrumb,
        brokenLinks,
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
  ): Promise<TreeNode<TopicIaNodeData>[]> {
    if (depth <= 0) return [];
    const nodes: TreeNode<TopicIaNodeData>[] = [];

    for (const url of urls) {
      const metadata = await this.getPageMetadata(url);
      state.processed += 1;
      options?.onProgress?.(state.processed, state.total);

      if (metadata.status !== 200) {
        brokenLinks.push({ parentUrl, url, status: metadata.status });
        continue;
      }
      if (!parentUrl) state.rootBreadcrumb = metadata.breadcrumb;
      if (parentUrl && this.normalizeUrl(metadata.breadcrumb.at(-1)?.url ?? '') !== this.normalizeUrl(parentUrl)) continue;

      const node: TreeNode<TopicIaNodeData> = {
        label: metadata.h1 || url,
        data: {
          h1: metadata.h1 || url,
          url,
          originalParent: parentUrl,
        },
        expanded: true,
        children: [],
      };

      if (metadata.links.length && depth > 1) {
        const limit = this.skipFormsAndPubs.has(url) ? 5 : metadata.links.length;
        const links = metadata.links.slice(0, limit);
        state.total += links.length;
        options?.onProgress?.(state.processed, state.total);
        node.children = await this.buildIaTreeInternal(links, depth - 1, url, state, brokenLinks, options);
      }

      nodes.push(node);
    }

    return nodes;
  }

  private async getPageMetadata(url: string): Promise<TopicPageMetadata> {
    try {
      const response = await this.fetchService.fetchContentAndStatus(url, 'prod', 1, 'none', true);
      if (response.status !== 200) return { h1: '', breadcrumb: [], links: [], status: response.status || 0 };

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
      const links = root
        ? Array.from(
            new Set(
              Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]'))
                .map((anchor) => this.resolveHttpUrl(anchor.getAttribute('href') ?? '', response.finalUrl || url))
                .filter((value): value is string => !!value)
                .filter((value) => {
                  const candidate = new URL(value);
                  return candidate.origin === rootUrl.origin && this.normalizeUrl(value) !== this.normalizeUrl(response.finalUrl || url);
                }),
            ),
          )
        : [];

      return { h1, breadcrumb, links, status: response.status };
    } catch {
      return { h1: '', breadcrumb: [], links: [], status: 0 };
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
