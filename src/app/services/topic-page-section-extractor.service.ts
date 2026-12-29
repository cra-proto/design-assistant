import { inject, Injectable } from '@angular/core';

import { DoormatTemplateNormalizerService } from '../components/compare/compare-problems/design-components/doormats/doormat-template-normalizer.service';
import { DoormatService } from '../components/compare/compare-problems/design-components/doormats/doormat.service';

export type TopicPageCurrentSection = 'mostRequested' | 'doormats' | 'focusOn' | 'features';

export interface TopicPageCurrentLink {
  section: TopicPageCurrentSection;
  label: string;
  description?: string;
  dropdownOptionCount?: number;
  order: number;
}

export interface TopicPageSectionExtraction {
  isTopicPage: boolean;
  sections: Map<string, TopicPageCurrentLink>;
}

@Injectable({ providedIn: 'root' })
export class TopicPageSectionExtractorService {
  private readonly doormatService = inject(DoormatService);
  private readonly templateNormalizer = inject(DoormatTemplateNormalizerService);

  extract(html: string, baseUrl: string): TopicPageSectionExtraction {
    if (!html) return { isTopicPage: false, sections: new Map() };
    const normalizedHtml = this.templateNormalizer.normalizeLegacyDoormats(html).html;
    const doc = this.doormatService.parseHtmlDocument(normalizedHtml);
    if (!doc || !this.doormatService.hasCandidates(doc)) return { isTopicPage: false, sections: new Map() };

    const sections = new Map<string, TopicPageCurrentLink>();
    this.collectLinks(doc.querySelectorAll('.gc-most-requested'), 'mostRequested', baseUrl, sections);
    this.collectLinks(doc.querySelectorAll('.gc-srvinfo'), 'doormats', baseUrl, sections);
    const focus = this.findFocusOnContainer(doc);
    if (focus) this.collectLinks([focus], 'focusOn', baseUrl, sections);
    const features = this.findFeaturesContainer(doc);
    if (features) this.collectLinks([features], 'features', baseUrl, sections);
    this.supplementRecognizedLegacyDoormats(html, baseUrl, sections);
    return { isTopicPage: true, sections };
  }

  private supplementRecognizedLegacyDoormats(sourceHtml: string, baseUrl: string, sections: Map<string, TopicPageCurrentLink>): void {
    const source = this.doormatService.parseHtmlDocument(sourceHtml);
    if (!source) return;

    for (const links of this.legacyDoormatLinkGroups(source)) {
      const resolved = links
        .map((link) => {
          const href = link.getAttribute('href');
          const url = href && !href.startsWith('#') ? this.resolveUrl(href, baseUrl) : null;
          return url ? { link, url, key: this.normalizeUrl(url) } : null;
        })
        .filter((item): item is { link: HTMLAnchorElement; url: string; key: string } => !!item);
      const recognizedOrders = resolved
        .map((item) => sections.get(item.key))
        .filter((item): item is TopicPageCurrentLink => item?.section === 'doormats')
        .map((item) => item.order);
      if (!recognizedOrders.length) continue;
      const orderStart = Math.min(...recognizedOrders);

      resolved.forEach((item, index) => {
        const existing = sections.get(item.key);
        if (existing?.section === 'doormats') {
          existing.order = orderStart + index;
          return;
        }
        if (existing) return;
        sections.set(item.key, {
          section: 'doormats',
          label: this.cleanText(item.link.textContent) || item.url,
          description: this.legacyDescription(item.link) || undefined,
          order: orderStart + index,
        });
      });
    }
  }

  private legacyDoormatLinkGroups(doc: Document): HTMLAnchorElement[][] {
    const groups: HTMLAnchorElement[][] = [];
    doc.querySelectorAll<HTMLElement>('main ul.list-group').forEach((list) => {
      const links = Array.from(list.children)
        .filter((child): child is HTMLElement => child instanceof HTMLElement && child.matches('li'))
        .map((item) => item.querySelector<HTMLAnchorElement>('a[href]'))
        .filter((link): link is HTMLAnchorElement => !!link);
      if (links.length) groups.push(links);
    });
    return groups;
  }

  private legacyDescription(link: HTMLAnchorElement): string {
    const item = link.closest('li');
    if (!item) return '';
    const clone = item.cloneNode(true) as HTMLElement;
    clone.querySelector('a[href]')?.remove();
    clone.querySelectorAll('ul, ol, nav, details, [hidden], [aria-hidden="true"]').forEach((element) => element.remove());
    return this.cleanText(clone.textContent);
  }

  private collectLinks(containers: Iterable<Element>, section: TopicPageCurrentSection, baseUrl: string, result: Map<string, TopicPageCurrentLink>): void {
    let order = this.nextSectionOrder(result, section);
    for (const container of containers) {
      container.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((link) => {
        if (link.closest('.wb-fieldflow')) return;
        if (section === 'features' && this.isSocialMediaLink(link, baseUrl)) return;
        const href = link.getAttribute('href');
        if (!href || href.startsWith('#')) return;
        const url = this.resolveUrl(href, baseUrl);
        if (!url) return;
        result.set(this.normalizeUrl(url), {
          section,
          label: this.linkLabel(link, section) || href,
          description: section === 'doormats' ? this.doormatDescription(link) : section === 'features' ? this.featureDescription(link) : undefined,
          dropdownOptionCount: section === 'doormats' ? (link.closest('.col-lg-4, .col-md-6, li')?.querySelectorAll('.wb-fieldflow a[href]').length ?? undefined) : undefined,
          order,
        });
        order += 1;
      });
    }
  }

  private nextSectionOrder(result: Map<string, TopicPageCurrentLink>, section: TopicPageCurrentSection): number {
    return (
      Math.max(
        -1,
        ...Array.from(result.values())
          .filter((item) => item.section === section)
          .map((item) => item.order),
      ) + 1
    );
  }

  private findFocusOnContainer(doc: Document): Element | null {
    const heading = Array.from(doc.querySelectorAll('h2')).find((item) => /^(focus on|en relief)$/i.test(this.cleanText(item.textContent)));
    return heading?.closest('.well') ?? heading?.parentElement ?? null;
  }

  private findFeaturesContainer(doc: Document): Element | null {
    const byClass = doc.querySelector('section.gc-features');
    if (byClass) return byClass;
    const heading = Array.from(doc.querySelectorAll('h2')).find((item) => /^(featured|features|en vedette|caractéristiques)$/i.test(this.cleanText(item.textContent)));
    return heading?.closest('section') ?? null;
  }

  private linkLabel(link: Element, section: TopicPageCurrentSection): string {
    if (section === 'features') {
      const caption = this.cleanText(link.querySelector('figcaption')?.textContent);
      if (caption) return caption;
    }
    return this.cleanText(link.textContent);
  }

  private doormatDescription(link: Element): string {
    const description = link.closest('.col-lg-4, .col-md-6, li')?.querySelector('p')?.cloneNode(true) as Element | undefined;
    description?.querySelectorAll('.wb-fieldflow').forEach((fieldflow) => fieldflow.remove());
    return this.cleanText(description?.textContent);
  }

  private featureDescription(link: Element): string {
    return this.cleanText(link.querySelector('p')?.textContent);
  }

  private isSocialMediaLink(link: Element, baseUrl: string): boolean {
    const href = link.getAttribute('href');
    if (!href) return false;
    try {
      const host = new URL(href, baseUrl).hostname.toLowerCase();
      return ['facebook.com', 'instagram.com', 'linkedin.com', 'threads.net', 'twitter.com', 'x.com', 'youtube.com'].some((domain) => host === domain || host.endsWith(`.${domain}`));
    } catch {
      return false;
    }
  }

  private resolveUrl(href: string, baseUrl: string): string | null {
    try {
      return new URL(href, baseUrl).href;
    } catch {
      return null;
    }
  }

  normalizeUrl(url: string): string {
    try {
      const parsed = new URL(url);
      parsed.hash = '';
      parsed.search = '';
      if (parsed.hostname.toLowerCase() === 'www.canada.ca' && parsed.pathname.startsWith('/content/canadasite/')) {
        parsed.pathname = parsed.pathname.slice('/content/canadasite'.length);
      }
      return parsed.toString().replace(/\/$/, '');
    } catch {
      return url.trim().split(/[?#]/, 1)[0].replace(/\/$/, '');
    }
  }

  private cleanText(value: string | null | undefined): string {
    return (value ?? '').replace(/\s+/g, ' ').trim();
  }
}
