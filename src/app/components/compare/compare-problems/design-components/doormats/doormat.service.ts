import { Injectable } from '@angular/core';

import { MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE, MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_VALUE } from '../../../../../common/doormat-placeholder.config';
import { DOORMAT_LIMITS, DOORMAT_SELECTORS, DoormatAnalysis, DoormatDeterministicIssueId, DoormatFinding, DoormatPageLanguage, DoormatSummary, DoormatTemplate } from './doormat.config';

import { WELL_KNOWN_PUBLIC_ACRONYMS } from '../../../../../common/prompts/skills.prompts';

interface DoormatCandidate {
  link: HTMLAnchorElement;
  wrapper: HTMLElement | null;
  item: HTMLElement | null;
  descriptionOverride?: string;
  template: DoormatTemplate;
}

@Injectable({ providedIn: 'root' })
export class DoormatService {
  parseHtmlDocument(html: string): Document | null {
    if (!html) return null;
    try {
      return new DOMParser().parseFromString(html, 'text/html');
    } catch {
      return null;
    }
  }

  analyze(html: string): DoormatAnalysis | null {
    const doc = this.parseHtmlDocument(html);
    if (!doc) return null;

    const summaries = this.extractSummaries(doc);
    const language = this.detectPageLanguage(doc);
    return {
      language,
      summaries,
      findings: this.findDeterministicIssues(summaries, doc, language),
      hasLegacyTemplate: summaries.some((summary) => summary.template === 'legacy'),
    };
  }

  hasCandidates(doc: Document): boolean {
    return this.getCandidates(doc).length > 0;
  }

  extractSummaries(doc: Document): DoormatSummary[] {
    try {
      const summaries: DoormatSummary[] = [];
      const seen = new Set<string>();
      const sectionIndexes = new Map<Element | string, number>();
      const sectionSummaries = new Map<number, DoormatSummary[]>();

      for (const candidate of this.getCandidates(doc)) {
        const { link, wrapper, item } = candidate;
        const heading = link.closest<HTMLElement>('h2, h3');
        const headingLinkCount = heading?.querySelectorAll('a[href]').length ?? 1;
        const linkText = headingLinkCount > 1 ? this.cleanElementText(heading) : this.cleanElementText(link);
        const href = link.getAttribute('href') ?? '';
        const identity = item ? this.getItemIdentity(item) : `${href}|${linkText}`;
        if ((!linkText && !href) || seen.has(identity)) continue;
        seen.add(identity);

        const sectionHeading = this.findSectionHeading(link, wrapper);
        const sectionKey: Element | string = sectionHeading ?? wrapper ?? 'topic-doormats';
        let sectionIndex = sectionIndexes.get(sectionKey);
        if (!sectionIndex) {
          sectionIndex = sectionIndexes.size + 1;
          sectionIndexes.set(sectionKey, sectionIndex);
        }
        const sectionTitle = this.cleanText(sectionHeading?.textContent) || `Topic doormats ${sectionIndex}`;
        const sectionRows = sectionSummaries.get(sectionIndex) ?? [];
        sectionSummaries.set(sectionIndex, sectionRows);

        const descriptionElement = item?.querySelector<HTMLElement>('p') ?? null;
        const extractedDescription = this.cleanText(candidate.descriptionOverride) || this.cleanElementText(descriptionElement);
        const isGeneratedPlaceholder = descriptionElement?.getAttribute(MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE) === MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_VALUE;
        const description = isGeneratedPlaceholder ? '' : extractedDescription;
        const fieldflowElement = item?.querySelector<HTMLElement>('.wb-fieldflow') ?? null;
        const fieldflowPrompt = Array.from(fieldflowElement?.querySelectorAll<HTMLElement>('label, legend, p') ?? [])
          .map((element) => this.cleanElementText(element))
          .find(Boolean);
        const fieldflowLinkCount = fieldflowElement?.querySelectorAll('a[href]').length ?? 0;
        const summary: DoormatSummary = {
          index: summaries.length + 1,
          linkText,
          href,
          labels: this.extractLabels(item),
          description,
          hasGeneratedDescriptionPlaceholder: isGeneratedPlaceholder,
          headingLevel: heading ? this.toNumber(heading.tagName.slice(1)) : null,
          itemLinkCount: item?.querySelectorAll('a[href]').length ?? 0,
          fieldflowLinkCount,
          fieldflowPrompt: fieldflowPrompt ?? '',
          headingLinkCount,
          descriptionLinkCount: descriptionElement?.querySelectorAll('a[href]').length ?? 0,
          hasSplitHeadingLink: headingLinkCount > 1,
          hasFieldflow: fieldflowLinkCount > 0,
          hasDescriptionLink: !!descriptionElement?.querySelector('a[href]'),
          hasDescriptionIconOrImage: !!descriptionElement?.querySelector('img, svg, i[class*="glyphicon"], i[class*="fa"], span[class*="glyphicon"], span[class*="fa"]'),
          hasDescriptionSpecialFormatting: !!descriptionElement?.querySelector('strong, b, em, i, ul, ol, li, mark, code'),
          rawItemText: this.cleanElementText(item).slice(0, 500),
          linkTextCharacterCount: linkText.length,
          descriptionCharacterCount: description.length,
          sectionIndex,
          sectionTitle,
          sectionItemIndex: sectionRows.length + 1,
          sectionDoormatCount: 0,
          template: candidate.template,
        };
        summaries.push(summary);
        sectionRows.push(summary);
      }

      for (const sectionRows of sectionSummaries.values()) {
        for (const summary of sectionRows) summary.sectionDoormatCount = sectionRows.length;
      }
      return summaries;
    } catch {
      return [];
    }
  }

  detectPageLanguage(doc: Document): DoormatPageLanguage {
    const htmlLanguage = (doc.documentElement.getAttribute('lang') ?? '').trim().toLowerCase();
    if (htmlLanguage.startsWith('fr')) return 'fr';
    if (htmlLanguage.startsWith('en')) return 'en';

    const metadataLanguage = (doc.querySelector<HTMLMetaElement>('meta[name="dcterms.language"]')?.content ?? '').trim().toLowerCase();
    if (metadataLanguage.startsWith('fr')) return 'fr';
    if (metadataLanguage.startsWith('en')) return 'en';

    const text = this.cleanText(doc.body?.textContent).toLowerCase();
    return ['services et information', 'services et renseignements', 'impôt', 'impôts', 'renseignements', 'déclaration'].some((value) => text.includes(value)) ? 'fr' : 'en';
  }

  findDeterministicIssues(summaries: DoormatSummary[], doc?: Document, pageLanguage: DoormatPageLanguage = doc ? this.detectPageLanguage(doc) : 'en'): DoormatFinding[] {
    const findings: DoormatFinding[] = [];
    const addDoormatFinding = (summary: DoormatSummary, issueId: DoormatDeterministicIssueId, severity: DoormatFinding['severity'], evidenceParams?: Record<string, string | number>): void => {
      findings.push({
        issueId,
        severity,
        rowType: 'doormat',
        doormatIndex: summary.index,
        affectedDoormatIndexes: [summary.index],
        sectionIndex: summary.sectionIndex,
        sectionTitle: summary.sectionTitle,
        source: 'deterministic',
        include: true,
        evidenceParams,
      });
    };

    for (const summary of summaries) {
      if (summary.hasFieldflow) {
        findings.push({
          issueId: 'valid-dropdown-enhancement',
          severity: 'OK',
          rowType: 'doormat',
          doormatIndex: summary.index,
          affectedDoormatIndexes: [summary.index],
          sectionIndex: summary.sectionIndex,
          sectionTitle: summary.sectionTitle,
          source: 'deterministic',
          include: false,
          evidenceParams: { count: summary.fieldflowLinkCount },
        });
      }
      if (summary.hasSplitHeadingLink) addDoormatFinding(summary, 'split-heading-link', 'High');
      const nonFieldflowLinkCount = summary.itemLinkCount - summary.fieldflowLinkCount;
      if (nonFieldflowLinkCount > 1 && !summary.hasSplitHeadingLink && !summary.hasDescriptionLink) addDoormatFinding(summary, 'multiple-links', 'High');
      if (summary.hasDescriptionLink) addDoormatFinding(summary, 'description-contains-link', 'Medium');
      if (!summary.description) addDoormatFinding(summary, 'missing-description', 'High');
      if (this.endsWithPunctuation(summary.linkText)) addDoormatFinding(summary, 'link-name-trailing-punctuation', 'Low');
      const openingPronoun = this.getOpeningPronoun(summary.description);
      if (openingPronoun) addDoormatFinding(summary, 'description-uses-first-or-second-person', 'Low', { pronoun: openingPronoun });
      if (doc) {
        const unintroducedAcronyms = this.getUnintroducedAcronyms(summary, doc, pageLanguage);
        if (unintroducedAcronyms.length) addDoormatFinding(summary, 'unintroduced-acronym', 'Medium', { acronyms: unintroducedAcronyms.join(', ') });
      }
    }

    const sections = new Map<number, DoormatSummary[]>();
    for (const summary of summaries) {
      const sectionSummaries = sections.get(summary.sectionIndex) ?? [];
      sectionSummaries.push(summary);
      sections.set(summary.sectionIndex, sectionSummaries);
    }
    const legacySummaries = summaries.filter((summary) => summary.template === 'legacy');
    const firstLegacy = legacySummaries[0];
    if (firstLegacy) {
      findings.unshift({
        issueId: 'outdated-topic-page-template',
        severity: 'High',
        rowType: 'section',
        affectedDoormatIndexes: legacySummaries.map((summary) => summary.index),
        sectionIndex: firstLegacy.sectionIndex,
        sectionTitle: firstLegacy.sectionTitle,
        source: 'deterministic',
        include: true,
      });
    }
    for (const sectionSummaries of sections.values()) {
      const first = sectionSummaries[0];
      if (!first) continue;
      if (sectionSummaries.length > DOORMAT_LIMITS.maximumItemsPerSection) {
        findings.push({
          issueId: 'too-many-doormats-in-section',
          severity: 'Low',
          rowType: 'section',
          affectedDoormatIndexes: sectionSummaries.map((summary) => summary.index),
          sectionIndex: first.sectionIndex,
          sectionTitle: first.sectionTitle,
          source: 'deterministic',
          include: true,
        });
      }
      const descriptionsWithPunctuation = sectionSummaries.filter((item) => this.endsWithPunctuation(item.description));
      if (descriptionsWithPunctuation.length > 1) {
        findings.push({
          issueId: 'description-trailing-punctuation',
          severity: 'Low',
          rowType: 'section',
          affectedDoormatIndexes: descriptionsWithPunctuation.map((summary) => summary.index),
          sectionIndex: first.sectionIndex,
          sectionTitle: first.sectionTitle,
          source: 'deterministic',
          include: true,
        });
      } else if (descriptionsWithPunctuation[0]) {
        addDoormatFinding(descriptionsWithPunctuation[0], 'description-trailing-punctuation', 'Low');
      }

      findings.push(...this.buildLengthFindings(sectionSummaries, first, pageLanguage));
      const repeatedOpening = this.buildRepeatedOpeningFinding(sectionSummaries, first);
      if (repeatedOpening) findings.push(repeatedOpening);
    }
    if (doc) findings.push(...this.buildMostRequestedDuplicateFindings(summaries, doc));
    return findings;
  }

  private buildLengthFindings(sectionSummaries: DoormatSummary[], first: DoormatSummary, pageLanguage: DoormatPageLanguage): DoormatFinding[] {
    const findings: DoormatFinding[] = [];
    const configurations: {
      issueId: 'link-name-too-long' | 'description-too-long';
      count: (summary: DoormatSummary) => number;
      limit: number;
      mediumMaximum: number;
    }[] = [
      {
        issueId: 'link-name-too-long',
        count: (summary) => Math.max(summary.linkTextCharacterCount, summary.oppositeLanguageLinkTextCharacterCount ?? 0),
        limit: 45,
        mediumMaximum: 75,
      },
      {
        issueId: 'description-too-long',
        count: (summary) => Math.max(summary.descriptionCharacterCount, summary.oppositeLanguageDescriptionCharacterCount ?? 0),
        limit: 120,
        mediumMaximum: 140,
      },
    ];
    for (const configuration of configurations) {
      const eligibleSummaries =
        configuration.issueId === 'description-too-long'
          ? sectionSummaries.filter((summary) => !summary.hasGeneratedDescriptionPlaceholder || summary.oppositeLanguageDescriptionCharacterCount !== undefined)
          : sectionSummaries;
      const affected = eligibleSummaries.filter((summary) => configuration.count(summary) > configuration.limit);
      if (!affected.length) continue;
      const severity = affected.reduce<DoormatFinding['severity']>((highest, summary) => {
        const count = configuration.count(summary);
        const severity: DoormatFinding['severity'] =
          count > configuration.mediumMaximum ? 'High' : count > configuration.limit + (configuration.issueId === 'link-name-too-long' ? 15 : 10) ? 'Medium' : 'Low';
        return this.severityRank(severity) > this.severityRank(highest) ? severity : highest;
      }, 'Low');
      findings.push({
        issueId: configuration.issueId,
        severity,
        rowType: 'section',
        affectedDoormatIndexes: affected.map((summary) => summary.index),
        sectionIndex: first.sectionIndex,
        sectionTitle: first.sectionTitle,
        evidenceItems: affected
          .slice()
          .sort((left, right) => left.sectionItemIndex - right.sectionItemIndex)
          .map((summary) => this.buildLengthEvidenceItem(summary, configuration.issueId, configuration.limit, pageLanguage)),
        source: 'deterministic',
        include: true,
      });
    }
    return findings;
  }

  private buildLengthEvidenceItem(
    summary: DoormatSummary,
    issueId: 'link-name-too-long' | 'description-too-long',
    limit: number,
    pageLanguage: DoormatPageLanguage,
  ): NonNullable<DoormatFinding['evidenceItems']>[number] {
    const currentCount = issueId === 'link-name-too-long' ? summary.linkTextCharacterCount : summary.descriptionCharacterCount;
    const oppositeCount = issueId === 'link-name-too-long' ? summary.oppositeLanguageLinkTextCharacterCount : summary.oppositeLanguageDescriptionCharacterCount;
    const formatMetric = (language: DoormatPageLanguage, count: number, showLanguage: boolean): string => {
      const value = issueId === 'link-name-too-long' ? `${count}/${limit}` : `${count}`;
      return showLanguage ? `${language.toUpperCase()} ${value}` : value;
    };
    const bilingual = typeof oppositeCount === 'number' && !!summary.oppositeLanguage;
    const metricParts: NonNullable<DoormatFinding['evidenceItems']>[number]['metricParts'] = [
      {
        metric: formatMetric(pageLanguage, currentCount, bilingual),
        severity: this.getLengthMetricSeverity(currentCount, issueId, limit),
      },
    ];
    if (bilingual) {
      metricParts.push({
        metric: formatMetric(summary.oppositeLanguage!, oppositeCount, true),
        severity: this.getLengthMetricSeverity(oppositeCount, issueId, limit),
      });
    }
    const severity = metricParts.reduce<DoormatFinding['severity']>((highest, part) => (this.severityRank(part.severity) > this.severityRank(highest) ? part.severity : highest), 'OK');
    return { doormatIndex: summary.sectionItemIndex || summary.index, metricParts, severity };
  }

  private getLengthMetricSeverity(count: number, issueId: 'link-name-too-long' | 'description-too-long', limit: number): DoormatFinding['severity'] {
    if (count <= limit) return 'OK';
    const lowMaximum = limit + (issueId === 'link-name-too-long' ? 15 : 10);
    const mediumMaximum = limit + (issueId === 'link-name-too-long' ? 30 : 20);
    if (count <= lowMaximum) return 'Low';
    if (count <= mediumMaximum) return 'Medium';
    return 'High';
  }

  private buildRepeatedOpeningFinding(sectionSummaries: DoormatSummary[], first: DoormatSummary): DoormatFinding | null {
    const byOpening = new Map<string, { label: string; summaries: DoormatSummary[] }>();
    for (const summary of sectionSummaries) {
      const words = summary.description.match(/[\p{L}\p{M}\p{N}]+(?:[-'’][\p{L}\p{M}\p{N}]+)*/gu) ?? [];
      if (words.length < 2) continue;
      const label = words.slice(0, 2).join(' ');
      const key = label.normalize('NFKC').replace(/’/g, "'").toLocaleLowerCase();
      const group = byOpening.get(key) ?? { label, summaries: [] };
      group.summaries.push(summary);
      byOpening.set(key, group);
    }
    const repeated = Array.from(byOpening.values()).filter((group) => group.summaries.length >= 2 && group.summaries.length / sectionSummaries.length >= 0.4);
    if (!repeated.length) return null;
    const medium = repeated.some((group) => {
      const indexes = group.summaries.map((summary) => summary.sectionItemIndex).sort((left, right) => left - right);
      return group.summaries.length / sectionSummaries.length > 0.6 || indexes.some((index, position) => position > 0 && index === indexes[position - 1] + 1);
    });
    return {
      issueId: 'repeated-description-opening',
      severity: medium ? 'Medium' : 'Low',
      rowType: 'section',
      affectedDoormatIndexes: [...new Set(repeated.flatMap((group) => group.summaries.map((summary) => summary.index)))],
      sectionIndex: first.sectionIndex,
      sectionTitle: first.sectionTitle,
      evidenceParams: {
        openings: repeated.map((group) => `“${group.label}” (${group.summaries.map((summary) => summary.sectionItemIndex).join(', ')})`).join('; '),
        total: sectionSummaries.length,
      },
      source: 'deterministic',
      include: true,
    };
  }

  private buildMostRequestedDuplicateFindings(summaries: DoormatSummary[], doc: Document): DoormatFinding[] {
    const mostRequested = Array.from(doc.querySelectorAll<HTMLAnchorElement>('.gc-most-requested a[href], .most-requested a[href], .most-requested-bullets a[href]')).map((link) => ({
      href: link.getAttribute('href') ?? '',
      text: this.cleanText(link.textContent),
    }));
    return summaries.flatMap((summary) => {
      const summaryUrl = this.comparableUrl(summary.href);
      const duplicate = summaryUrl ? mostRequested.find((link) => this.comparableUrl(link.href) === summaryUrl) : undefined;
      if (!duplicate) return [];
      return [
        {
          issueId: 'duplicate-link-in-most-requested',
          severity: 'Medium',
          rowType: 'doormat',
          doormatIndex: summary.index,
          affectedDoormatIndexes: [summary.index],
          sectionIndex: summary.sectionIndex,
          sectionTitle: summary.sectionTitle,
          evidenceParams: { doormat: summary.linkText, mostRequested: duplicate.text, href: duplicate.href },
          source: 'deterministic',
          include: true,
        } satisfies DoormatFinding,
      ];
    });
  }

  private getOpeningPronoun(description: string): string {
    const token = this.cleanText(description).match(/^\s*["'([]?\s*([\p{L}\p{M}\p{N}_]+(?:['’][\p{L}\p{M}\p{N}_]+)?)/u)?.[1] ?? '';
    if (token === 'US') return '';
    const base = token.normalize('NFKC').replace(/’/g, "'").toLocaleLowerCase().split("'")[0];
    return new Set([
      'i',
      'me',
      'my',
      'mine',
      'myself',
      'we',
      'us',
      'our',
      'ours',
      'ourselves',
      'you',
      'your',
      'yours',
      'yourself',
      'yourselves',
      'je',
      'j',
      'm',
      'moi',
      'mon',
      'ma',
      'mes',
      'nous',
      'notre',
      'nos',
      'tu',
      'te',
      't',
      'toi',
      'ton',
      'ta',
      'tes',
      'vous',
      'votre',
      'vos',
    ]).has(base)
      ? token
      : '';
  }

  private comparableUrl(href: string): string | null {
    try {
      const url = new URL(href, 'https://www.canada.ca');
      const host = url.hostname.toLowerCase().replace(/^www\./, '');
      const path = url.pathname.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/';
      return `${host}${path}${url.search}${url.hash}`.toLowerCase();
    } catch {
      return null;
    }
  }

  private severityRank(severity: DoormatFinding['severity']): number {
    return severity === 'High' ? 3 : severity === 'Medium' ? 2 : severity === 'Low' ? 1 : 0;
  }

  private getUnintroducedAcronyms(summary: DoormatSummary, doc: Document, language: DoormatPageLanguage): string[] {
    const candidate = this.getCandidates(doc).find((item) => item.link.getAttribute('href') === summary.href);
    if (!candidate) return [];
    const root = doc.querySelector('main') ?? doc.body;
    const allowed = new Set<string>(WELL_KNOWN_PUBLIC_ACRONYMS[language]);
    if (root?.contains(candidate.link)) {
      const range = doc.createRange();
      range.setStart(root, 0);
      range.setEndBefore(candidate.link);
      this.extractIntroducedAcronyms(range.cloneContents().textContent ?? '').forEach((acronym) => allowed.add(acronym));
    }

    const violations = new Set<string>();
    this.findUnintroducedAcronymsInText(summary.linkText, allowed).forEach((acronym) => violations.add(acronym));
    this.findUnintroducedAcronymsInText(summary.description, allowed).forEach((acronym) => violations.add(acronym));
    return [...violations];
  }

  private findUnintroducedAcronymsInText(value: string, allowed: Set<string>): string[] {
    const violations = new Set<string>();
    for (const match of value.matchAll(/\b[A-ZÀ-ÖØ-Þ]{2,}(?:[&/][A-ZÀ-ÖØ-Þ]{2,})*\b/gu)) {
      const acronym = match[0];
      const index = match.index ?? 0;
      const isParenthetical = value[index - 1] === '(' && value[index + acronym.length] === ')';
      const precedingText = value.slice(Math.max(0, index - 120), index - 1);
      const isIntroduction = isParenthetical && /\p{L}*[\p{Ll}][\p{L}'’.-]*(?:\s+[\p{L}'’.-]+)*\s*$/u.test(precedingText);
      if (isIntroduction) allowed.add(acronym);
      else if (!allowed.has(acronym)) violations.add(acronym);
    }
    return [...violations];
  }

  private extractIntroducedAcronyms(value: string): string[] {
    const allowed = new Set<string>();
    this.findUnintroducedAcronymsInText(value, allowed);
    return [...allowed];
  }

  private getCandidates(doc: Document): DoormatCandidate[] {
    const candidates: DoormatCandidate[] = [];

    for (const heading of Array.from(doc.querySelectorAll<HTMLElement>(`${DOORMAT_SELECTORS.currentSection} h2, ${DOORMAT_SELECTORS.currentSection} h3`))) {
      const link = heading.querySelector<HTMLAnchorElement>('a[href]');
      if (!link) continue;
      const wrapper = heading.closest<HTMLElement>(DOORMAT_SELECTORS.currentSection);
      candidates.push({ link, wrapper, item: this.findItem(link, wrapper), template: 'current' });
    }

    for (const wrapper of Array.from(doc.querySelectorAll<HTMLElement>(DOORMAT_SELECTORS.legacyContainer))) {
      for (const link of Array.from(wrapper.querySelectorAll<HTMLAnchorElement>('h2 a[href], h3 a[href]'))) {
        candidates.push({ link, wrapper, item: this.findItem(link, wrapper), template: 'legacy' });
      }
    }

    for (const item of Array.from(doc.querySelectorAll<HTMLElement>(DOORMAT_SELECTORS.legacyItem))) {
      const link = item.querySelector<HTMLAnchorElement>('h2 a[href], h3 a[href], a[href]');
      if (!link) continue;
      const wrapper = item.closest<HTMLElement>(DOORMAT_SELECTORS.legacyContainer) ?? item.parentElement;
      candidates.push({ link, wrapper, item, template: 'legacy' });
    }

    for (const list of Array.from(doc.querySelectorAll<HTMLElement>('main ul.list-group'))) {
      if (!this.isLegacyTopicList(list)) continue;
      for (const item of Array.from(list.children).filter((child): child is HTMLElement => child instanceof HTMLElement && child.matches('li'))) {
        const link = item.querySelector<HTMLAnchorElement>('a[href]');
        const descriptionOverride = this.getLegacyListDescription(item);
        if (link && descriptionOverride) candidates.push({ link, wrapper: list, item, descriptionOverride, template: 'legacy' });
      }
    }
    return candidates;
  }

  private isLegacyTopicList(list: HTMLElement): boolean {
    if (list.closest(`nav, header, footer, aside, details, [hidden], [aria-hidden="true"], .gc-most-requested, .pagedetails, ${DOORMAT_SELECTORS.currentSection}, .gc-subway`)) return false;
    const qualifyingItems = Array.from(list.children).filter((child) => child instanceof HTMLElement && !!child.querySelector('a[href]') && !!this.getLegacyListDescription(child)).length;
    if (qualifyingItems < 2) return false;
    const heading = this.findPreviousHeading(list);
    return !!heading && /^(services and information|topics|services et renseignements|services et information|sujets)$/i.test(this.cleanText(heading.textContent));
  }

  private findPreviousHeading(element: HTMLElement): HTMLElement | null {
    let current = element.previousElementSibling as HTMLElement | null;
    while (current) {
      if (current.matches('h1')) return null;
      if (current.matches('h2, h3')) return current;
      current = current.previousElementSibling as HTMLElement | null;
    }
    return null;
  }

  private getLegacyListDescription(item: HTMLElement): string {
    const clone = item.cloneNode(true) as HTMLElement;
    clone.querySelector('a[href]')?.remove();
    clone.querySelectorAll('ul, ol, nav, details, [hidden], [aria-hidden="true"], .pagedetails').forEach((element) => element.remove());
    return this.cleanText(clone.textContent);
  }

  private findItem(link: HTMLAnchorElement, wrapper: HTMLElement | null): HTMLElement | null {
    let current: HTMLElement | null = link;
    while (current && current !== wrapper) {
      if (current !== link && current.querySelector('p')) return current;
      current = current.parentElement;
    }
    return wrapper?.querySelector('p') ? wrapper : null;
  }

  private findSectionHeading(link: HTMLAnchorElement, wrapper: HTMLElement | null): HTMLElement | null {
    if (wrapper?.matches('h2, h3')) return wrapper;
    const linkHeading = link.closest('h2');
    const searchRoot = wrapper ?? link.ownerDocument.body;
    const precedingHeading = Array.from(searchRoot.querySelectorAll<HTMLElement>('h2'))
      .filter((heading) => heading !== linkHeading && !!(heading.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING))
      .pop();
    if (precedingHeading) return precedingHeading;

    let current: HTMLElement | null = wrapper;
    while (current) {
      let previous = current.previousElementSibling as HTMLElement | null;
      while (previous) {
        if (previous.matches('h2')) return previous;
        const nestedHeading = Array.from(previous.querySelectorAll<HTMLElement>('h2')).pop();
        if (nestedHeading) return nestedHeading;
        previous = previous.previousElementSibling as HTMLElement | null;
      }
      current = current.parentElement;
    }
    return null;
  }

  private extractLabels(item: HTMLElement | null): string[] {
    if (!item) return [];
    return [
      ...new Set(
        Array.from(item.querySelectorAll<HTMLElement>(DOORMAT_SELECTORS.label))
          .map((element) => this.cleanText(element.textContent))
          .filter(Boolean),
      ),
    ];
  }

  private getItemIdentity(item: HTMLElement): string {
    return `${this.cleanElementText(item)}|${item.querySelectorAll('a[href]').length}`;
  }

  private cleanElementText(element: Element | null | undefined): string {
    if (!element) return '';
    const clone = element.cloneNode(true) as Element;
    clone.querySelectorAll(DOORMAT_SELECTORS.label).forEach((label) => label.remove());
    return this.cleanText(clone.textContent);
  }

  private cleanText(value: unknown): string {
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  }

  private toNumber(value: string): number | null {
    const number = Number.parseInt(value, 10);
    return Number.isFinite(number) ? number : null;
  }

  private endsWithPunctuation(value: string): boolean {
    return /[.!?;:,]\s*$/.test(value);
  }
}
