import { inject, Injectable } from '@angular/core';

import { TranslateService } from '@ngx-translate/core';

import { firstValueFrom } from 'rxjs';

import { OpenRouterService } from '../../../../../services/ai/openrouter.service';
import { ChatMessage } from '../../../../../services/ai/prompt.service';
import { HtmlNormalizationService } from '../../../../../services/html-normalization.service';
import { DoormatAnalysisService } from './doormat-analysis.service';
import { DoormatTemplateNormalizerService } from './doormat-template-normalizer.service';
import { DoormatService } from './doormat.service';

import { findCraTerminologyViolations, getCanadaCaStylePromptRules, getMatchedCraTerminology, getPromptTaskText, resolveCraTerminologyEntries } from '../../../../../common/prompts/_prompt.util';

import {
  MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE,
  MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_KEY,
  MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_VALUE,
  MISSING_FEATURE_DESCRIPTION_PLACEHOLDER_VALUE,
} from '../../../../../common/doormat-placeholder.config';
import { DoormatSummary } from './doormat.config';

import { DoormatIssueData, Lang, SourceVersion, TopicPagePlan } from '../../../../../common/data.model';
import { PagePromptKey } from '../../../../../common/prompts/_prompt.enum';

import { environment } from '../../../../../../environments/environment';
import { DoormatRewriteExamples } from '../../../../../common/prompts/examples-doormat-rewrite';
import { PagePrompts } from '../../../../../common/prompts/page.prompts';
import { CraTerminologyEntries } from '../../../../../common/prompts/terminology.prompt';
import { selectDoormatExamples } from './doormat-example-selector';
import { cleanAllDoormatTrailingPunctuation, cleanDoormatElementTrailingPunctuation } from './doormat-punctuation';

export interface DoormatRewriteResult {
  formattedHtml: string;
  frozenBrokenLinkIndexes: number[];
  unchangedRequiredIndexes: number[];
  model?: string;
}

interface FeatureRewriteTarget {
  href: string;
  linkText: string;
  destination: Record<string, unknown> | null;
}

const LOCAL_ONLY_ISSUES = new Set(['description-trailing-punctuation', 'broken-link', 'redirected-link']);
const MANUAL_REVIEW_ISSUES = new Set(['missing-needed-doormat', 'unnecessary-doormat', 'too-many-doormats-in-section']);
const LINK_TEXT_ISSUES = new Set([
  'link-name-too-long',
  'link-name-trailing-punctuation',
  'link-name-lacks-clarity',
  'link-name-not-unique',
  'link-name-too-different-from-destination-title',
  'mixed-link-name-styles-in-section',
  'inconsistent-link-name-style',
]);

@Injectable({ providedIn: 'root' })
export class DoormatRewriteOrchestratorService {
  private readonly analysis = inject(DoormatAnalysisService);
  private readonly doormats = inject(DoormatService);
  private readonly htmlNormalization = inject(HtmlNormalizationService);
  private readonly openRouter = inject(OpenRouterService);
  private readonly templateNormalizer = inject(DoormatTemplateNormalizerService);
  private readonly translate = inject(TranslateService);

  async generatePairedRepairs(
    drafts: Record<'en' | 'fr', { html: string; plan: Pick<TopicPagePlan, 'rootUrl' | 'sections'>; issues: DoormatIssueData[] }>,
    preferredModel?: string,
  ): Promise<{ en: string; fr: string; unresolved: number }> {
    const prepare = async (language: 'en' | 'fr') => {
      const draft = drafts[language];
      const summaries = this.doormats.analyze(draft.html)?.summaries ?? [];
      const issues = draft.issues.filter((issue) => issue.include && issue.severity !== 'OK');
      const redirects = this.getRedirectReplacements(issues, summaries);
      const html = issues.length
        ? (
            await this.generateRecommendations({
              html: draft.html,
              issues: draft.issues,
              preferredModel,
              pageUrl: draft.plan.rootUrl,
              sourceVersion: 'live',
              featurePlaceholderHrefs: new Set(),
            })
          ).formattedHtml
        : draft.html;
      const original = this.parse(draft.html);
      const proposal = this.parse(html);
      const originalItems = this.getItemsByHref(original.body);
      const proposedItems = this.getItemsByHref(proposal.body);
      const normalize = (href: string) => {
        try {
          const url = new URL(href, draft.plan.rootUrl);
          return url.origin + url.pathname + url.hash;
        } catch {
          return '';
        }
      };
      const items = summaries.flatMap((summary) => {
        const before = originalItems.get(summary.href);
        const redirect = redirects.get(summary.index);
        const after = proposedItems.get(redirect ? this.formatVerifiedRedirectHref(summary.href, redirect) : summary.href);
        if (!before || !after) return [];
        const url = normalize(summary.href);
        const planned = draft.plan.sections.find((section) => section.key === 'doormats')?.items.find((item) => [item.url, item.finalUrl].some((href) => href && normalize(href) === url));
        const aliases = [url, planned?.url, planned?.finalUrl].filter((href): href is string => !!href).map(normalize);
        const itemIssues = issues.filter((issue) => this.getAffectedIndexes([issue], summaries).has(summary.index));
        if (!itemIssues.length && before.outerHTML !== after.outerHTML) {
          const restored = before.cloneNode(true) as Element;
          after.replaceWith(restored);
          return [{ summary, before, after: restored, aliases, alternate: planned?.alternateLanguageUrl, issues: itemIssues }];
        }
        return [{ summary, before, after, aliases, alternate: planned?.alternateLanguageUrl, issues: itemIssues }];
      });
      return { draft, proposal, items, normalize };
    };
    const [en, fr] = await Promise.all([prepare('en'), prepare('fr')]);
    type Item = (typeof en.items)[number];
    const changed = (item: Item) => item.before.outerHTML !== item.after.outerHTML;
    for (const side of [en, fr]) {
      for (const item of side.items) {
        if (item.alternate || !changed(item)) continue;
        const context = await this.analysis.buildDestinationRewriteContext(item.summary.href, side.draft.plan.rootUrl, 'live');
        const alternate = context?.['alternateLanguageUrl'];
        if (typeof alternate === 'string') item.alternate = alternate;
      }
    }
    const matches = (english: Item, french: Item) =>
      (!!english.alternate && french.aliases.includes(fr.normalize(english.alternate))) || (!!french.alternate && english.aliases.includes(en.normalize(french.alternate)));
    const text = (element: Element) => {
      const paragraph = element.querySelector('p');
      return paragraph ? this.getDescriptionTextWithoutFieldflow(paragraph) : '';
    };
    const restore = (item: Item) => item.after.replaceWith(item.before.cloneNode(true));
    const matchedFrench = new Set<Item>();
    let unresolved = 0;
    for (const english of en.items) {
      const candidates = fr.items.filter((french) => matches(english, french));
      const french = candidates.length === 1 ? candidates[0] : undefined;
      if (!french || en.items.filter((item) => matches(item, french)).length !== 1) {
        if (changed(english)) {
          restore(english);
          unresolved++;
        }
        continue;
      }
      matchedFrench.add(french);
      if (text(english.before) === text(english.after) && text(french.before) === text(french.after)) continue;
      const proposal = await this.reconcilePairedDescriptions(english, french, en.draft.plan.rootUrl, fr.draft.plan.rootUrl, preferredModel);
      if (!proposal) {
        restore(english);
        restore(french);
        unresolved++;
        continue;
      }
      for (const [item, description] of [
        [english, proposal.en],
        [french, proposal.fr],
      ] as const) {
        if (description === text(item.after)) continue;
        const revised = item.after.cloneNode(true) as Element;
        const paragraph = revised.querySelector('p') ?? revised.appendChild(revised.ownerDocument.createElement('p'));
        paragraph.textContent = description;
        const link = revised.querySelector('h2 a[href], h3 a[href]');
        const href = link?.getAttribute('href');
        if (href) this.patchItem(item.after.ownerDocument, item.after, revised, href);
      }
    }
    for (const french of fr.items) {
      if (!matchedFrench.has(french) && changed(french)) {
        restore(french);
        unresolved++;
      }
    }
    this.debugLog('Bilingual doormat repair results', { paired: matchedFrench.size, unresolved });
    return {
      en: this.serializeLikeInput(en.draft.html, en.proposal),
      fr: this.serializeLikeInput(fr.draft.html, fr.proposal),
      unresolved,
    };
  }

  private async reconcilePairedDescriptions(
    en: { before: Element; after: Element; summary: DoormatSummary; issues: DoormatIssueData[] },
    fr: { before: Element; after: Element; summary: DoormatSummary; issues: DoormatIssueData[] },
    enUrl: string,
    frUrl: string,
    preferredModel?: string,
  ): Promise<{ en: string; fr: string } | null> {
    const evidence = async (item: typeof en, url: string) => {
      const paragraph = item.after.querySelector('p');
      const context = await this.analysis.buildDestinationRewriteContext(item.summary.href, url, 'live');
      if (!context || context['status'] !== 'available') return null;
      const section = item.after.closest('.gc-srvinfo');
      const siblings = Array.from(section?.querySelectorAll('p') ?? [])
        .filter((sibling) => sibling !== paragraph && !sibling.hasAttribute(MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE))
        .map((sibling) => this.getDescriptionTextWithoutFieldflow(sibling))
        .filter(Boolean)
        .slice(0, 3);
      return {
        original: item.summary.description,
        proposed: paragraph ? this.getDescriptionTextWithoutFieldflow(paragraph) : '',
        heading: item.summary.sectionTitle,
        siblings,
        issues: item.issues.map((issue) => this.toIssuePayload(issue)),
        destination: context,
      };
    };
    const [english, french] = await Promise.all([evidence(en, enUrl), evidence(fr, frUrl)]);
    if (!english || !french) return null;
    const request = async (fullEvidence: boolean) =>
      this.openRouter.sendMessages(
        [
          {
            role: 'system',
            content: [
              'Reconcile two proposed Canada.ca doormat description repairs. Use English as the reference for shared meaning and preserve useful additions required by either report.',
              'For length, grammar or wording repairs that preserve meaning, keep the other language unchanged. Match each section’s sibling style and each destination’s terminology.',
              'Both destinations must support the shared meaning.',
              fullEvidence
                ? 'This request contains the fuller destination evidence. If it still does not support a safe repair, return {"supported":false}.'
                : 'This request contains abbreviated destination evidence. If you need more context to verify a claim, terminology, or whether the destinations actually differ, return {"needsFullEvidence":true}. Only return {"supported":false} if the evidence establishes a material conflict or an unsafe repair.',
              'Otherwise return only JSON {"supported":true,"en":"English description","fr":"Canadian French description"}. Use plain text, at most 120 characters each, without trailing punctuation or introductory filler.',
            ].join(' '),
          },
          {
            role: 'user',
            content: JSON.stringify({
              english: fullEvidence ? english : { ...english, destination: this.compactDestinationEvidence(english.destination) },
              french: fullEvidence ? french : { ...french, destination: this.compactDestinationEvidence(french.destination) },
            }),
          },
        ],
        preferredModel,
        0,
        'paid',
        `bilingual doormat repair reconciliation / ${fullEvidence ? 'full evidence / retry' : 'compact evidence'}`,
      );
    const parse = (response: Awaited<ReturnType<typeof request>>): Record<string, unknown> | null => {
      try {
        const raw = (response.choices?.[0]?.message?.content ?? '').trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
        return JSON.parse(raw) as Record<string, unknown> | null;
      } catch {
        return null;
      }
    };
    let result = parse(await request(false));
    if (result?.['needsFullEvidence'] === true) {
      this.debugLog('Bilingual doormat reconciliation retry with fuller evidence', { en: en.summary.href, fr: fr.summary.href });
      result = parse(await request(true));
    }
    const valid = (value: unknown): value is string =>
      typeof value === 'string' &&
      !!value.trim() &&
      value.trim().length <= 120 &&
      !/[<>\r\n]|[.!?;:]$/.test(value.trim()) &&
      !/^(?:learn how|learn (?:more )?about|find out|apprenez comment|découvrez comment|en savoir plus)\b/i.test(value.trim());
    return result?.['supported'] === true && valid(result['en']) && valid(result['fr']) ? { en: result['en'].trim(), fr: result['fr'].trim() } : null;
  }

  private compactDestinationEvidence(context: Record<string, unknown>) {
    const excerpt = (value: unknown, count: number): unknown[] => (Array.isArray(value) ? value.slice(0, count) : []);
    return {
      pageTitle: context['pageTitle'],
      pageHeading: context['pageHeading'],
      introParagraphs: excerpt(context['introParagraphs'], 3).map((text) => String(text).slice(0, 400)),
      sectionHeadings: excerpt(context['sectionHeadings'], 10).map((text) => String(text).slice(0, 160)),
      navigationItems: excerpt(context['navigationItems'], 5),
    };
  }

  async generatePairedPlaceholders(
    en: { html: string; plan: Pick<TopicPagePlan, 'rootUrl' | 'sections'> },
    fr: { html: string; plan: Pick<TopicPagePlan, 'rootUrl' | 'sections'> },
    preferredModel?: string,
  ): Promise<{ en: string; fr: string; unresolved: number } | null> {
    const docs = { en: this.parse(en.html), fr: this.parse(fr.html) };
    const featureTexts = docs.en.querySelector('.gc-features p') || docs.fr.querySelector('.gc-features p') ? await this.featurePlaceholderTexts() : new Set<string>();
    const normalize = (href: string, base: string): string => {
      try {
        const url = new URL(href, base);
        return url.origin + url.pathname + url.hash;
      } catch {
        return '';
      }
    };
    const findTargets = (doc: Document, plan: typeof en.plan) => {
      interface Section {
        heading: string;
        items: { title: string; href: string; description: string | null }[];
      }
      const sections = new Map<number | Element, Section>();
      const targets: {
        href: string;
        title: string;
        paragraph: Element;
        kind: 'doormats' | 'features';
        section: Section;
      }[] = [];
      const add = (key: number | Element, heading: string, kind: 'doormats' | 'features', href: string, title: string, paragraph: Element | null | undefined) => {
        const section = sections.get(key) ?? { heading, items: [] };
        sections.set(key, section);
        const marker = paragraph?.getAttribute(MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE);
        const placeholder = paragraph && (kind === 'features' ? this.isFeaturePlaceholder(paragraph, featureTexts) : marker === MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_VALUE);
        section.items.push({ title, href, description: paragraph && !placeholder && !marker ? this.getDescriptionTextWithoutFieldflow(paragraph) : null });
        if (paragraph && placeholder) {
          targets.push({ href, title, paragraph, kind, section });
        }
      };
      const doormatItems = this.getItemsByHref(doc.body);
      for (const summary of this.doormats.extractSummaries(doc)) {
        add(summary.sectionIndex, summary.sectionTitle, 'doormats', summary.href, summary.linkText, doormatItems.get(summary.href)?.querySelector('p'));
      }
      for (const link of doc.querySelectorAll<HTMLAnchorElement>('.gc-features h2 a[href], .gc-features h3 a[href]')) {
        const section = link.closest('.gc-features');
        const href = link.getAttribute('href')?.trim();
        if (section && href) {
          add(section, this.cleanText(section.querySelector('h2')?.textContent), 'features', href, this.cleanText(link.textContent), this.featureDescriptionForLink(link, featureTexts));
        }
      }
      return targets.map((target) => {
        const url = normalize(target.href, plan.rootUrl);
        const planned = plan.sections.find((section) => section.key === target.kind)?.items.find((item) => [item.url, item.finalUrl].some((href) => href && normalize(href, plan.rootUrl) === url));
        return { ...target, url, planned };
      });
    };
    const englishTargets = findTargets(docs.en, en.plan);
    const frenchTargets = findTargets(docs.fr, fr.plan);
    const countByKind = (targets: typeof englishTargets) => {
      const features = targets.filter(({ kind }) => kind === 'features').length;
      return { doormats: targets.length - features, features };
    };
    this.debugLog('Bilingual placeholder detection', { en: countByKind(englishTargets), fr: countByKind(frenchTargets) });
    if (!englishTargets.length && !frenchTargets.length) return null;

    const addEvidence = async (targets: typeof englishTargets, base: string) =>
      Promise.all(
        targets.map(async (target) => {
          const evidence = await this.analysis.buildDestinationRewriteContext(target.href, base, 'live');
          const finalUrl = typeof evidence?.['finalUrl'] === 'string' ? evidence['finalUrl'] : undefined;
          const alternateUrl = evidence?.['alternateLanguageUrl'];
          const alternate = target.planned?.alternateLanguageUrl ?? (typeof alternateUrl === 'string' ? alternateUrl : '');
          return {
            ...target,
            aliases: new Set(
              [target.url, target.planned?.url, target.planned?.finalUrl, finalUrl]
                .filter((href): href is string => !!href)
                .map((href) => normalize(href, base))
                .filter(Boolean),
            ),
            alternate,
            destination: evidence?.['status'] === 'available' ? this.compactDestinationEvidence(evidence) : null,
          };
        }),
      );
    const [english, french] = await Promise.all([addEvidence(englishTargets, en.plan.rootUrl), addEvidence(frenchTargets, fr.plan.rootUrl)]);
    const matches = (source: (typeof english)[number], target: (typeof french)[number]) =>
      source.kind === target.kind &&
      ((!!source.alternate && target.aliases.has(normalize(source.alternate, fr.plan.rootUrl))) || (!!target.alternate && source.aliases.has(normalize(target.alternate, en.plan.rootUrl))));
    const pairs = english.flatMap((source, index) => {
      const candidates = french.filter((target) => matches(source, target));
      if (candidates.length !== 1 || english.filter((item) => matches(item, candidates[0])).length !== 1) return [];
      return [{ id: String(index + 1), source, target: candidates[0] }];
    });
    this.debugLog('Bilingual placeholder pairing', { english: english.length, french: french.length, matched: pairs.length });

    const translationUsage = { calls: 0, retries: 0, inputTokens: 0, outputTokens: 0, callsWithMissingUsage: 0, failedCalls: 0 };
    const descriptions = { en: new Map<string, string>(), fr: new Map<string, string>() };
    const writingRules = this.placeholderWritingRules();
    const write = async (language: 'en' | 'fr', eligible: typeof pairs) => {
      const groups = new Map<(typeof english)[number]['section'], typeof pairs>();
      for (const pair of eligible) {
        const section = (language === 'en' ? pair.source : pair.target).section;
        const group = groups.get(section) ?? [];
        group.push(pair);
        groups.set(section, group);
      }
      for (const [section, group] of groups) {
        const kind = group[0].source.kind === 'features' ? 'feature' : 'doormat';
        let pending = group;
        for (let attempt = 0; attempt < 2 && pending.length; attempt++) {
          const retry = attempt > 0;
          const stage = `${kind} placeholder batch / ${language} / compact evidence${retry ? ' / retry' : ''}`;
          const prompt = [
            language === 'en'
              ? `Write an English Canada.ca ${kind} description for each target using its own destination evidence. Keep the H2 section style and avoid introductory filler. ${writingRules}`
              : 'Translate each English description into natural Canadian French. Preserve its meaning and use the French destination’s terminology where supplied. Translate the full meaning, even if the French is longer.',
            'Use plain text without trailing punctuation. Siblings with a null description are placeholders and are not writing examples. Return only JSON {"descriptions":[{"id":"1","description":"..."}]}. Copy each supplied ID exactly. Omit a target if it cannot be completed.',
            retry ? 'Retry only the supplied targets that did not produce usable plain text.' : '',
          ]
            .filter(Boolean)
            .join('\n');
          if (language === 'fr') {
            translationUsage.calls++;
            if (retry) translationUsage.retries++;
          }
          try {
            const response = await this.openRouter.sendMessages(
              [
                { role: 'system', content: prompt },
                {
                  role: 'user',
                  content: JSON.stringify({
                    section,
                    targets: pending.map(({ id, source, target }) => {
                      const item = language === 'en' ? source : target;
                      return {
                        id,
                        title: item.title,
                        href: item.href,
                        destination: item.destination,
                        ...(language === 'fr' ? { englishDescription: descriptions.en.get(id) } : {}),
                      };
                    }),
                  }),
                },
              ],
              preferredModel,
              0,
              'paid',
              stage,
            );
            if (language === 'fr') {
              const input = response.usage?.prompt_tokens;
              const output = response.usage?.completion_tokens;
              if (input == null || output == null) translationUsage.callsWithMissingUsage++;
              translationUsage.inputTokens += input ?? 0;
              translationUsage.outputTokens += output ?? 0;
            }
            const returned = this.parsePlaceholderBatch(response.choices?.[0]?.message?.content ?? '', new Set(pending.map(({ id }) => id)));
            for (const [id, description] of returned) descriptions[language].set(id, description);
            pending = pending.filter(({ id }) => !returned.has(id));
          } catch (error) {
            if (language === 'fr') translationUsage.failedCalls++;
            throw error;
          }
        }
        this.debugLog('Bilingual placeholder batch results', { language, kind, heading: section.heading, targets: group.length, unresolved: pending.map(({ id }) => id) });
      }
    };

    try {
      await write(
        'en',
        pairs.filter(({ source }) => !!source.destination),
      );
      await write(
        'fr',
        pairs.filter(({ id }) => descriptions.en.has(id)),
      );
    } finally {
      this.debugLog('French description translation summary', {
        ...translationUsage,
        totalTokens: translationUsage.inputTokens + translationUsage.outputTokens,
      });
    }

    let written = 0;
    for (const { id, source, target } of pairs) {
      const englishDescription = descriptions.en.get(id);
      const frenchDescription = descriptions.fr.get(id);
      if (!englishDescription || !frenchDescription) continue;
      this.replacePlaceholderText(source.paragraph, englishDescription);
      this.replacePlaceholderText(target.paragraph, frenchDescription);
      written++;
    }
    const unresolved = english.length + french.length - pairs.length - written;
    this.debugLog('Bilingual doormat results', { written, unresolved });
    return {
      en: written ? await this.htmlNormalization.formatHtml(this.serializeLikeInput(en.html, docs.en)) : en.html,
      fr: written ? await this.htmlNormalization.formatHtml(this.serializeLikeInput(fr.html, docs.fr)) : fr.html,
      unresolved,
    };
  }

  private placeholderWritingRules(): string {
    const task = getPromptTaskText(PagePrompts[PagePromptKey.Doormats].task);
    const marker = '## Authoritative rewrite rules';
    const start = task.indexOf(marker);
    try {
      const config = JSON.parse(task.slice(start + marker.length)) as { rules: { id: string; text: string }[] };
      const relevant = new Set(['sentence-case', 'description-purpose', 'description-intent', 'preserve-human-framing', 'description-length', 'description-style', 'description-quality']);
      return config.rules
        .filter(({ id }) => relevant.has(id))
        .map(({ text }) => text)
        .join('\n');
    } catch {
      return 'Use sentence case and aim for 120 characters. Add useful scope beyond the link title and choose wording that reflects whether the destination explains a task or lets users do it.';
    }
  }

  private parsePlaceholderBatch(raw: string, requested: Set<string>): Map<string, string> {
    const descriptions = new Map<string, string>();
    const seen = new Set<string>();
    try {
      const parsed = JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi, '')) as { descriptions?: unknown[] };
      if (!Array.isArray(parsed?.descriptions)) return descriptions;
      for (const entry of parsed.descriptions) {
        if (!entry || typeof entry !== 'object') continue;
        const { id, description } = entry as Record<string, unknown>;
        if (typeof id !== 'string' || !requested.has(id)) continue;
        if (seen.has(id)) {
          descriptions.delete(id);
          continue;
        }
        seen.add(id);
        if (typeof description !== 'string' || /[<>\r\n\x60]/.test(description)) continue;
        const text = description
          .trim()
          .replace(/[.!?;:,…]+$/u, '')
          .trimEnd();
        if (text) descriptions.set(id, text);
      }
    } catch {
      // A malformed response leaves the requested placeholders eligible for a retry.
    }
    return descriptions;
  }

  private replacePlaceholderText(paragraph: Element, description: string): void {
    const fieldflow = paragraph.querySelector('.wb-fieldflow');
    if (fieldflow) {
      const container = Array.from(paragraph.children).find((child) => child.contains(fieldflow)) ?? fieldflow;
      paragraph.replaceChildren(description + ' ', container);
    } else {
      paragraph.textContent = description;
    }
    paragraph.removeAttribute(MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE);
  }

  async generateRecommendations(params: {
    html: string;
    issues: DoormatIssueData[];
    preferredModel?: string;
    pageUrl?: string;
    sourceVersion?: SourceVersion;
    includeExamples?: boolean;
    featurePlaceholderHrefs?: ReadonlySet<string>;
  }): Promise<DoormatRewriteResult> {
    const normalized = this.templateNormalizer.normalizeLegacyDoormats(params.html);
    const sourceHtml = normalized.html;
    const selectedIssues = params.issues.filter((issue) => issue.include && issue.severity !== 'OK');
    const featureTargets = params.featurePlaceholderHrefs?.size === 0 ? [] : await this.buildFeatureRewriteTargets(sourceHtml, params.pageUrl, params.sourceVersion, params.featurePlaceholderHrefs);
    const context = selectedIssues.length || !featureTargets.length ? await this.analysis.buildRewriteContext(sourceHtml, params.pageUrl, params.sourceVersion) : null;
    if (!context?.summaries.length && !featureTargets.length) throw new Error('No topic doormats were found in the current page.');
    if (selectedIssues.length && !this.hasCurrentTemplate(sourceHtml)) throw new Error('The topic doormat markup could not be normalized for rewriting.');
    if (!selectedIssues.length && !featureTargets.length) throw new Error('No included topic doormat issues or missing feature descriptions are available to rewrite.');
    const language = context?.language ?? (params.pageUrl?.includes('/fr/') ? 'fr' : 'en');

    const sourceSummaries = context?.summaries ?? [];
    const redirectReplacements = this.getRedirectReplacements(selectedIssues, sourceSummaries);
    const redirectedHtml = this.applyVerifiedRedirects(sourceHtml, sourceSummaries, redirectReplacements);
    const summaries = sourceSummaries.map((summary) => ({
      ...summary,
      href: redirectReplacements.has(summary.index) ? this.formatVerifiedRedirectHref(summary.href, redirectReplacements.get(summary.index)!) : summary.href,
    }));
    const punctuationIndexes = this.getAffectedIndexes(
      selectedIssues.filter((issue) => issue.issueId === 'description-trailing-punctuation'),
      summaries,
    );
    const htmlForRewrite = this.cleanSelectedDescriptionPunctuation(redirectedHtml, summaries, punctuationIndexes);
    const brokenIndexes = new Set(params.issues.filter((issue) => issue.issueId === 'broken-link' && typeof issue.doormatIndex === 'number').map((issue) => issue.doormatIndex!));
    const modelIssues = this.excludeIndexes(
      selectedIssues.filter((issue) => !LOCAL_ONLY_ISSUES.has(issue.issueId) && !MANUAL_REVIEW_ISSUES.has(issue.issueId)),
      brokenIndexes,
      summaries,
    );

    if (!modelIssues.length && !featureTargets.length) {
      const locallyCleaned = this.cleanAllPunctuation(htmlForRewrite);
      return {
        formattedHtml: await this.htmlNormalization.formatHtml(locallyCleaned),
        frozenBrokenLinkIndexes: Array.from(brokenIndexes).sort((a, b) => a - b),
        unchangedRequiredIndexes: [],
      };
    }

    const affectedIndexes = this.getAffectedIndexes(modelIssues, summaries);
    const requiredAcronymIntroductions = this.getRequiredAcronymIntroductions(htmlForRewrite, summaries, affectedIndexes);
    const linkTextAllowedIndexes = this.getAffectedIndexes(
      modelIssues.filter((issue) => LINK_TEXT_ISSUES.has(issue.issueId)),
      summaries,
    );
    const requiredIndexes = this.getRequiredChangeIndexes(modelIssues, summaries);
    const acronymLengthExceptionIndexes = this.getAcronymLengthExceptionIndexes(modelIssues, summaries, requiredIndexes, requiredAcronymIntroductions);
    acronymLengthExceptionIndexes.forEach((index) => requiredIndexes.delete(index));
    await this.ensureTerminologyTranslationsLoaded(language);
    const terminologyEntries = resolveCraTerminologyEntries(language, (key) => String(this.translate.instant(key, undefined, language)));
    const affectedSourceText = summaries
      .filter((summary) => affectedIndexes.has(summary.index))
      .map((summary) => `${summary.linkText} ${summary.description}`)
      .join(' ');
    const protectedTerminology = getMatchedCraTerminology(affectedSourceText, terminologyEntries);
    const promptConfig = PagePrompts[PagePromptKey.Doormats];
    const pipeline = promptConfig.pipeline!;
    const terminologyInstruction = protectedTerminology.length ? pipeline.protectedTerminologyInstruction.replace('{{terms}}', protectedTerminology.map((entry) => `"${entry.term}"`).join(', ')) : '';
    const canadaCaStyleRules = `${pipeline.canadaCaStyleHeading}\n${getCanadaCaStylePromptRules().join('\n')}`;
    const prompt = [getPromptTaskText(promptConfig.task), canadaCaStyleRules, terminologyInstruction].filter(Boolean).join('\n\n');
    const examples =
      params.includeExamples === false
        ? []
        : selectDoormatExamples(
            DoormatRewriteExamples,
            language,
            modelIssues.map((issue) => issue.issueId),
            'before-after',
          );
    const destinationByIndex = new Map((context?.doormats ?? []).map((doormat) => [Number(doormat['doormatIndex']), doormat]));

    const response = await this.sendRewriteRequest(
      prompt,
      this.buildUserPayload(htmlForRewrite, modelIssues, summaries, affectedIndexes, destinationByIndex, examples, featureTargets),
      params.preferredModel,
      'initial',
    );
    let patchedHtml = affectedIndexes.size ? this.applyRewriteToPage(htmlForRewrite, response.html, summaries, affectedIndexes) : htmlForRewrite;
    patchedHtml = this.applyFeatureRewriteToPage(patchedHtml, response.html, featureTargets);
    patchedHtml = this.preserveUnauthorizedLinkText(patchedHtml, summaries, linkTextAllowedIndexes);
    patchedHtml = this.restoreRequiredAcronymIntroductions(patchedHtml, htmlForRewrite, summaries, requiredAcronymIntroductions);

    let terminologyViolationIndexes = this.getTerminologyViolationIndexes(htmlForRewrite, patchedHtml, affectedIndexes, summaries, terminologyEntries);
    this.debugLog('Doormat rewrite validation', {
      stage: 'initial',
      terminologyViolationIndexes: [...terminologyViolationIndexes],
    });
    let unchangedSelectedIndexes = this.getUnchangedIndexes(htmlForRewrite, patchedHtml, requiredIndexes, summaries);
    this.debugLog('Doormat rewrite required changes', {
      stage: 'initial',
      requiredIndexes: [...requiredIndexes],
      acronymLengthExceptionIndexes: [...acronymLengthExceptionIndexes],
      unchangedSelectedIndexes: [...unchangedSelectedIndexes],
      terminologyViolationIndexes: [...terminologyViolationIndexes],
    });
    let unchangedRequired = new Set([...unchangedSelectedIndexes, ...terminologyViolationIndexes]);
    let model = response.model;
    if (unchangedRequired.size) {
      const repairIssues = this.limitIssuesToIndexes(modelIssues, unchangedRequired, summaries);
      if (repairIssues.length) {
        const repairExamples =
          params.includeExamples === false
            ? []
            : selectDoormatExamples(
                DoormatRewriteExamples,
                language,
                repairIssues.map((issue) => issue.issueId),
                'before-after',
              );
        const repair = await this.sendRewriteRequest(
          prompt,
          this.buildRepairPayload(patchedHtml, repairIssues, summaries, unchangedRequired, destinationByIndex, repairExamples),
          params.preferredModel,
          'repair',
        );
        patchedHtml = this.applyRewriteToPage(patchedHtml, repair.html, summaries, unchangedRequired);
        patchedHtml = this.preserveUnauthorizedLinkText(patchedHtml, summaries, linkTextAllowedIndexes);
        patchedHtml = this.restoreRequiredAcronymIntroductions(patchedHtml, htmlForRewrite, summaries, requiredAcronymIntroductions);
        model = repair.model;
        terminologyViolationIndexes = this.getTerminologyViolationIndexes(htmlForRewrite, patchedHtml, unchangedRequired, summaries, terminologyEntries);
        this.debugLog('Doormat rewrite validation', {
          stage: 'repair',
          terminologyViolationIndexes: [...terminologyViolationIndexes],
        });
        unchangedSelectedIndexes = this.getUnchangedIndexes(htmlForRewrite, patchedHtml, unchangedRequired, summaries);
        this.debugLog('Doormat rewrite required changes', {
          stage: 'repair',
          requiredIndexes: [...unchangedRequired],
          acronymLengthExceptionIndexes: [...acronymLengthExceptionIndexes],
          unchangedSelectedIndexes: [...unchangedSelectedIndexes],
          terminologyViolationIndexes: [...terminologyViolationIndexes],
        });
        unchangedRequired = new Set([...unchangedSelectedIndexes, ...terminologyViolationIndexes]);
      }
    }

    patchedHtml = this.cleanSelectedDescriptionPunctuation(patchedHtml, summaries, punctuationIndexes);
    patchedHtml = this.cleanAllPunctuation(patchedHtml);
    patchedHtml = this.restoreFrozenDoormats(patchedHtml, htmlForRewrite, summaries, terminologyViolationIndexes);
    patchedHtml = this.restoreFrozenDoormats(patchedHtml, sourceHtml, sourceSummaries, brokenIndexes);

    return {
      formattedHtml: await this.htmlNormalization.formatHtml(patchedHtml),
      frozenBrokenLinkIndexes: Array.from(brokenIndexes).sort((a, b) => a - b),
      unchangedRequiredIndexes: Array.from(unchangedRequired).sort((a, b) => a - b),
      model,
    };
  }

  private async sendRewriteRequest(prompt: string, payload: Record<string, unknown>, preferredModel?: string, stage: 'initial' | 'repair' = 'initial'): Promise<{ html: string; model?: string }> {
    const serializedPayload = JSON.stringify(payload);
    this.debugLog('Doormat rewrite request size', {
      stage,
      systemPromptCharacters: prompt.length,
      payloadCharacters: serializedPayload.length,
    });
    const messages: ChatMessage[] = [
      { role: 'system', content: prompt },
      { role: 'user', content: serializedPayload },
    ];
    const response = await this.openRouter.sendMessages(messages, preferredModel, 0, 'paid', `doormat rewrite / ${stage}`);
    this.debugLog('Doormat rewrite model response', {
      stage,
      model: response.model ?? preferredModel ?? 'unknown',
      promptTokens: response.usage?.prompt_tokens,
      completionTokens: response.usage?.completion_tokens,
      finishReason: response.choices?.[0]?.finish_reason,
    });
    const raw = response.choices?.[0]?.message?.content ?? '';
    const html = this.extractRewriteHtml(raw);
    if (!html || !/<[a-z][\s\S]*>/i.test(html)) {
      throw new Error('The model did not return usable topic doormat HTML.');
    }
    return { html, model: response.model ?? preferredModel };
  }

  private debugLog(message: string, details: Record<string, unknown>): void {
    if (!environment.production) console.debug(message, details);
  }

  private buildUserPayload(
    html: string,
    issues: DoormatIssueData[],
    summaries: DoormatSummary[],
    affectedIndexes: Set<number>,
    destinationByIndex: Map<number, Record<string, unknown>>,
    examples: Record<string, unknown>[],
    featureTargets: FeatureRewriteTarget[],
  ): Record<string, unknown> {
    return {
      page_html: html,
      topic_doormat_issue_analysis: {
        status: 'selected-issues',
        instruction: 'Fix the selected issues where safe. Preserve hrefs, order, Fieldflow controls, unrelated doormats, and unrelated page HTML.',
        selected_issues: issues.map((issue) => this.toIssuePayload(issue)),
      },
      doormats_with_selected_issues: Array.from(affectedIndexes)
        .map((index) =>
          this.toDestinationPayload(
            summaries.find((summary) => summary.index === index),
            destinationByIndex.get(index),
          ),
        )
        .filter((item): item is Record<string, unknown> => !!item),
      ...(featureTargets.length
        ? {
            features_requiring_descriptions: featureTargets.map((feature) => ({
              href: feature.href,
              current_link_text: feature.linkText,
              current_description: '',
              destination: feature.destination,
            })),
            feature_draft_instruction:
              'Replace each generated feature description placeholder with a concise description grounded in its destination evidence. Preserve feature hrefs, link text, images, order, and markup, and do not edit other feature content.',
          }
        : {}),
      ...(examples.length ? { topic_doormat_examples: examples } : {}),
    };
  }

  private buildRepairPayload(
    html: string,
    issues: DoormatIssueData[],
    summaries: DoormatSummary[],
    requiredIndexes: Set<number>,
    destinationByIndex: Map<number, Record<string, unknown>>,
    examples: Record<string, unknown>[],
  ): Record<string, unknown> {
    return {
      page_html: html,
      topic_doormat_repair: {
        status: 'selected-issues-left-unchanged',
        instruction:
          'The previous rewrite left these selected targets unchanged. Rewrite only these doormats and fix their selected issues. Preserve hrefs, order, labels, Fieldflow controls, unrelated doormats, and unrelated page HTML.',
        selected_issues: issues.map((issue) => this.toIssuePayload(issue)),
        affected_doormat_indexes: Array.from(requiredIndexes),
      },
      doormats_requiring_repair: Array.from(requiredIndexes)
        .map((index) =>
          this.toDestinationPayload(
            summaries.find((summary) => summary.index === index),
            destinationByIndex.get(index),
          ),
        )
        .filter((item): item is Record<string, unknown> => !!item),
      ...(examples.length ? { topic_doormat_examples: examples } : {}),
    };
  }

  private toIssuePayload(issue: DoormatIssueData): Record<string, unknown> {
    return {
      row_type: issue.rowType,
      severity: issue.severity,
      issue_id: issue.issueId,
      issue: issue.issue,
      recommendation: issue.recommendation,
      evidence: issue.evidence,
      evidence_params: issue.evidenceParams,
      section_index: issue.sectionIndex,
      section_title: issue.sectionTitle,
      section_item_index: issue.sectionItemIndex,
      doormat_index: issue.doormatIndex,
      affected_doormat_indexes: issue.affectedDoormatIndexes,
    };
  }

  private toDestinationPayload(summary: DoormatSummary | undefined, source: Record<string, unknown> | undefined): Record<string, unknown> | null {
    if (!summary) return null;
    const context = this.asRecord(source?.['destinationContext']);
    const destination = context
      ? {
          url: context['finalUrl'] || context['requestedUrl'],
          requested_url: context['requestedUrl'],
          http_status: context['httpStatus'],
          title: context['pageTitle'],
          h1: context['pageHeading'],
          page_type: context['pageType'],
          intro_paragraphs: context['introParagraphs'] ?? [],
          h2_headings: context['sectionHeadings'] ?? [],
          navigation_items: context['navigationItems'] ?? [],
          label_evidence: context['labelEvidence'] ?? [],
          main_html: context['mainHtml'] ?? '',
          main_html_truncated: context['mainHtmlTruncated'] ?? false,
          context_status: context['status'],
          breadcrumb_parent_url: context['breadcrumbParentUrl'],
        }
      : undefined;
    return {
      index: summary.index,
      section_index: summary.sectionIndex,
      section_title: summary.sectionTitle,
      section_item_index: summary.sectionItemIndex,
      href: summary.href,
      current_link_text: summary.linkText,
      current_description: summary.description,
      labels: summary.labels,
      destination,
    };
  }

  private asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  }

  private getRedirectReplacements(issues: DoormatIssueData[], summaries: DoormatSummary[]): Map<number, string> {
    const indexes = this.getAffectedIndexes(
      issues.filter((issue) => issue.issueId === 'redirected-link'),
      summaries,
    );
    const replacements = new Map<number, string>();
    for (const issue of issues) {
      if (issue.issueId !== 'redirected-link') continue;
      const replacement = String(issue.evidenceParams?.['url'] ?? '').trim();
      if (!replacement) continue;
      for (const index of this.getAffectedIndexes([issue], summaries)) {
        if (indexes.has(index)) replacements.set(index, replacement);
      }
    }
    return replacements;
  }

  private applyVerifiedRedirects(html: string, summaries: DoormatSummary[], replacements: Map<number, string>): string {
    if (!replacements.size) return html;
    const doc = this.parse(html);
    const summaryByHref = new Map(summaries.map((summary) => [summary.href, summary]));
    this.getItemsByHref(doc.body).forEach((item, href) => {
      const summary = summaryByHref.get(href);
      const replacement = summary ? replacements.get(summary.index) : undefined;
      if (!replacement) return;
      this.findHeadingLink(item, href)?.setAttribute('href', this.formatVerifiedRedirectHref(href, replacement));
    });
    return this.serializeLikeInput(html, doc);
  }

  private formatVerifiedRedirectHref(originalHref: string, replacement: string): string {
    if (!originalHref.startsWith('/') || originalHref.startsWith('//')) return replacement;
    try {
      const url = new URL(replacement);
      return `${url.pathname}${url.search}${url.hash}`;
    } catch {
      return replacement;
    }
  }

  private cleanSelectedDescriptionPunctuation(html: string, summaries: DoormatSummary[], indexes: Set<number>): string {
    if (!indexes.size) return html;
    const doc = this.parse(html);
    const summaryByHref = new Map(summaries.filter((summary) => indexes.has(summary.index)).map((summary) => [summary.href, summary]));
    this.getItemsByHref(doc.body).forEach((item, href) => {
      if (!summaryByHref.has(href)) return;
      const description = item.querySelector('p');
      if (description) cleanDoormatElementTrailingPunctuation(description);
    });
    return this.serializeLikeInput(html, doc);
  }

  private cleanAllPunctuation(html: string): string {
    const doc = this.parse(html);
    cleanAllDoormatTrailingPunctuation(doc);
    return this.serializeLikeInput(html, doc);
  }

  private async buildFeatureRewriteTargets(html: string, pageUrl?: string, sourceVersion?: SourceVersion, hrefs?: ReadonlySet<string>): Promise<FeatureRewriteTarget[]> {
    const doc = this.parse(html);
    const paragraphs = Array.from(doc.body.querySelectorAll<HTMLElement>('.gc-features p'));
    if (!paragraphs.length) return [];
    const featureTexts = await this.featurePlaceholderTexts();
    const links = paragraphs
      .filter((description) => this.isFeaturePlaceholder(description, featureTexts))
      .map((description) => this.featureLinkForDescription(description))
      .filter((link): link is HTMLAnchorElement => !!link && (!hrefs || hrefs.has(link.getAttribute('href') ?? '')));
    return Promise.all(
      links.map(async (link) => ({
        href: link.getAttribute('href') ?? '',
        linkText: this.cleanText(link.textContent),
        destination: await this.analysis.buildDestinationRewriteContext(link.getAttribute('href') ?? '', pageUrl, sourceVersion),
      })),
    );
  }

  private applyFeatureRewriteToPage(originalHtml: string, rewriteHtml: string, targets: FeatureRewriteTarget[]): string {
    if (!targets.length) return originalHtml;
    const originalDoc = this.parse(originalHtml);
    const rewriteDoc = this.parse(rewriteHtml);
    for (const target of targets) {
      const originalLink = this.findFeatureLinkByHref(originalDoc, target.href);
      const rewrittenLink = this.findFeatureLinkByHref(rewriteDoc, target.href);
      const originalDescription = originalLink ? this.featureDescriptionForLink(originalLink) : null;
      const rewrittenDescription = rewrittenLink ? this.featureDescriptionForLink(rewrittenLink) : null;
      const originalText = this.cleanText(originalDescription?.textContent);
      const rewrittenText = this.cleanFeatureDescriptionPunctuation(this.cleanText(rewrittenDescription?.textContent), target.href);
      if (!originalDescription || !rewrittenText || rewrittenText === originalText) continue;
      originalDescription.textContent = rewrittenText;
      originalDescription.removeAttribute(MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE);
    }
    return this.serializeLikeInput(originalHtml, originalDoc);
  }

  private cleanFeatureDescriptionPunctuation(description: string, href: string): string {
    const repaired = description.replace(/[.!?;:,…]+$/u, '').trimEnd();
    if (repaired !== description) this.debugLog('Removed trailing feature description punctuation', { href });
    return repaired;
  }

  private featureLinkForDescription(description: Element): HTMLAnchorElement | null {
    return description.closest<HTMLElement>('.well, .col-sm-6, .col-lg-4')?.querySelector<HTMLAnchorElement>('h2 a[href], h3 a[href]') ?? null;
  }

  private async featurePlaceholderTexts(): Promise<Set<string>> {
    const key = MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_KEY;
    const texts = await Promise.all(
      (['en', 'fr'] as const).map(async (language) => {
        const cached = (this.translate.getTranslations(language) as Record<string, unknown> | undefined)?.[key];
        if (typeof cached === 'string') return this.cleanText(cached);
        try {
          const loaded = await firstValueFrom(this.translate.reloadLang(language));
          const value = (loaded as Record<string, unknown>)[key];
          return typeof value === 'string' ? this.cleanText(value) : '';
        } catch {
          return '';
        }
      }),
    );
    return new Set(texts.filter(Boolean));
  }

  private isFeaturePlaceholder(paragraph: Element, texts: ReadonlySet<string>): boolean {
    return paragraph.getAttribute(MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE) === MISSING_FEATURE_DESCRIPTION_PLACEHOLDER_VALUE || texts.has(this.getDescriptionTextWithoutFieldflow(paragraph));
  }

  private featureDescriptionForLink(link: HTMLAnchorElement, placeholderTexts?: ReadonlySet<string>): HTMLElement | null {
    const card = link.closest<HTMLElement>('.well, .col-sm-6, .col-lg-4');
    if (!card) return null;
    const paragraphs = Array.from(card.querySelectorAll<HTMLElement>('p'));
    return (placeholderTexts && paragraphs.find((paragraph) => this.isFeaturePlaceholder(paragraph, placeholderTexts))) ?? paragraphs[0] ?? null;
  }

  private findFeatureLinkByHref(doc: Document, href: string): HTMLAnchorElement | null {
    return Array.from(doc.body.querySelectorAll<HTMLAnchorElement>('.gc-features h2 a[href], .gc-features h3 a[href]')).find((link) => link.getAttribute('href') === href) ?? null;
  }

  private applyRewriteToPage(originalHtml: string, rewriteHtml: string, summaries: DoormatSummary[], authorizedIndexes: Set<number>): string {
    const originalDoc = this.parse(originalHtml);
    const rewriteDoc = this.parse(rewriteHtml);
    const rewrittenItems = this.getItemsByHref(rewriteDoc.body);
    if (!rewrittenItems.size) throw new Error('The model response did not contain recognizable topic doormat items.');
    const summaryByHref = new Map(summaries.map((summary) => [summary.href, summary]));
    this.getItemsByHref(originalDoc.body).forEach((originalItem, href) => {
      const summary = summaryByHref.get(href);
      const rewrittenItem = rewrittenItems.get(href);
      if (!summary || !authorizedIndexes.has(summary.index) || !rewrittenItem) return;
      this.patchItem(originalDoc, originalItem, rewrittenItem, href);
    });
    return this.serializeLikeInput(originalHtml, originalDoc);
  }

  private patchItem(doc: Document, originalItem: Element, rewrittenItem: Element, href: string): void {
    const originalLink = this.findHeadingLink(originalItem, href);
    const rewrittenLink = this.findHeadingLink(rewrittenItem, href);
    if (originalLink && rewrittenLink) originalLink.textContent = this.cleanText(rewrittenLink.textContent);

    const rewrittenDescription = rewrittenItem.querySelector('p');
    if (!rewrittenDescription) return;
    let originalDescription = originalItem.querySelector('p');
    if (!originalDescription) {
      const heading = originalLink?.closest('h2, h3');
      if (!heading) return;
      originalDescription = doc.createElement('p');
      heading.insertAdjacentElement('afterend', originalDescription);
    }
    const fieldflow = originalDescription.querySelector('.wb-fieldflow');
    const rewrittenText = this.getDescriptionTextWithoutFieldflow(rewrittenDescription);
    if (!fieldflow) {
      originalDescription.textContent = rewrittenText;
      originalDescription.removeAttribute(MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE);
      return;
    }
    const fieldflowContainer = Array.from(originalDescription.childNodes).find((node) => node === fieldflow || (node instanceof Element && node.contains(fieldflow)));
    if (!fieldflowContainer) return;
    while (originalDescription.firstChild && originalDescription.firstChild !== fieldflowContainer) {
      originalDescription.firstChild.remove();
    }
    originalDescription.insertBefore(doc.createTextNode(rewrittenText ? `${rewrittenText} ` : ''), fieldflowContainer);
    originalDescription.removeAttribute(MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE);
  }

  private getDescriptionTextWithoutFieldflow(description: Element): string {
    const clone = description.cloneNode(true) as Element;
    clone.querySelectorAll('.wb-fieldflow').forEach((fieldflow) => fieldflow.remove());
    return this.cleanText(clone.textContent);
  }

  private preserveUnauthorizedLinkText(html: string, summaries: DoormatSummary[], allowedIndexes: Set<number>): string {
    const doc = this.parse(html);
    const summaryByHref = new Map(summaries.map((summary) => [summary.href, summary]));
    this.getItemsByHref(doc.body).forEach((item, href) => {
      const summary = summaryByHref.get(href);
      if (!summary || allowedIndexes.has(summary.index)) return;
      const link = this.findHeadingLink(item, href);
      if (link) link.textContent = summary.linkText;
    });
    return this.serializeLikeInput(html, doc);
  }

  private getRequiredAcronymIntroductions(html: string, summaries: DoormatSummary[], affectedIndexes: Set<number>): Map<number, string[]> {
    const snapshots = this.getSnapshots(html, summaries);
    const required = new Map<number, string[]>();
    for (let position = 0; position < summaries.length; position += 1) {
      const summary = summaries[position];
      if (!affectedIndexes.has(summary.index)) continue;
      const snapshot = snapshots.get(summary.index);
      if (!snapshot) continue;
      const introductions = this.extractParentheticalAcronyms(snapshot.linkText);
      const laterText = summaries
        .slice(position + 1)
        .map((laterSummary) => {
          const later = snapshots.get(laterSummary.index);
          return later ? `${later.linkText} ${later.description}` : '';
        })
        .join(' ');
      const dependedOn = introductions.filter((acronym) => this.hasAcronymOnlyUse(laterText, acronym));
      if (dependedOn.length) required.set(summary.index, dependedOn);
    }
    return required;
  }

  private restoreRequiredAcronymIntroductions(html: string, originalHtml: string, summaries: DoormatSummary[], required: Map<number, string[]>): string {
    if (!required.size) return html;
    const doc = this.parse(html);
    const originalDoc = this.parse(originalHtml);
    const currentItems = this.getItemsByHref(doc.body);
    const originalItems = this.getItemsByHref(originalDoc.body);
    const restored: Record<number, string[]> = {};
    for (const summary of summaries) {
      const acronyms = required.get(summary.index);
      if (!acronyms?.length) continue;
      const currentItem = currentItems.get(summary.href);
      const originalItem = originalItems.get(summary.href);
      if (!currentItem || !originalItem) continue;
      const currentLink = this.findHeadingLink(currentItem, summary.href);
      const originalLink = this.findHeadingLink(originalItem, summary.href);
      if (!currentLink || !originalLink) continue;
      for (const acronym of acronyms) {
        if (this.extractParentheticalAcronyms(this.cleanText(currentLink.textContent)).includes(acronym)) continue;
        const originalText = this.cleanText(originalLink.textContent);
        const parenthetical = new RegExp(`\\s*\\(${this.escapeRegExp(acronym)}\\)`, 'u');
        const originalBase = this.cleanText(originalText.replace(parenthetical, ''));
        const currentText = this.cleanText(currentLink.textContent);
        currentLink.textContent = currentText.localeCompare(originalBase, undefined, { sensitivity: 'base' }) === 0 ? `${currentText} (${acronym})` : originalText;
        (restored[summary.index] ??= []).push(acronym);
      }
    }
    if (Object.keys(restored).length) this.debugLog('Doormat rewrite restored required acronym introductions', { restored });
    return this.serializeLikeInput(html, doc);
  }

  private extractParentheticalAcronyms(value: string): string[] {
    return [...value.matchAll(/\(([A-ZÀ-ÖØ-Þ]{2,}(?:[&/][A-ZÀ-ÖØ-Þ]{2,})*)\)/gu)].map((match) => match[1]);
  }

  private hasAcronymOnlyUse(value: string, acronym: string): boolean {
    const escaped = this.escapeRegExp(acronym);
    const withoutIntroductions = value.replace(new RegExp(`\\(\\s*${escaped}\\s*\\)`, 'gu'), '');
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, 'u').test(withoutIntroductions);
  }

  private escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private restoreFrozenDoormats(html: string, originalHtml: string, summaries: DoormatSummary[], frozenIndexes: Set<number>): string {
    if (!frozenIndexes.size) return html;
    const doc = this.parse(html);
    const originalDoc = this.parse(originalHtml);
    const originalItems = this.getItemsByHref(originalDoc.body);
    const frozenHrefs = new Set(summaries.filter((summary) => frozenIndexes.has(summary.index)).map((summary) => summary.href));
    this.getItemsByHref(doc.body).forEach((item, href) => {
      const originalItem = originalItems.get(href);
      if (!frozenHrefs.has(href) || !originalItem) return;
      item.replaceWith(doc.importNode(originalItem, true));
    });
    return this.serializeLikeInput(html, doc);
  }

  private getAcronymLengthExceptionIndexes(issues: DoormatIssueData[], summaries: DoormatSummary[], requiredIndexes: Set<number>, requiredAcronymIntroductions: Map<number, string[]>): Set<number> {
    return new Set(
      Array.from(requiredIndexes).filter((index) => {
        const summary = summaries.find((item) => item.index === index);
        if (!summary || summary.linkTextCharacterCount > 75 || !requiredAcronymIntroductions.has(index)) return false;
        const requiredIssues = issues.filter((issue) => issue.issueId !== 'description-too-long' && this.getAffectedIndexes([issue], summaries).has(index));
        return requiredIssues.length > 0 && requiredIssues.every((issue) => issue.issueId === 'link-name-too-long');
      }),
    );
  }

  private getRequiredChangeIndexes(issues: DoormatIssueData[], summaries: DoormatSummary[]): Set<number> {
    const required = new Set<number>();
    for (const issue of issues) {
      if (issue.issueId === 'description-too-long') continue;
      this.getAffectedIndexes([issue], summaries).forEach((index) => required.add(index));
    }
    return required;
  }

  private getUnchangedIndexes(beforeHtml: string, afterHtml: string, required: Set<number>, summaries: DoormatSummary[]): Set<number> {
    const before = this.getSnapshots(beforeHtml, summaries);
    const after = this.getSnapshots(afterHtml, summaries);
    return new Set(
      Array.from(required).filter((index) => {
        const previous = before.get(index);
        const next = after.get(index);
        return !!previous && !!next && previous.linkText === next.linkText && previous.description === next.description;
      }),
    );
  }

  private getTerminologyViolationIndexes(
    beforeHtml: string,
    afterHtml: string,
    indexes: Set<number>,
    summaries: DoormatSummary[],
    terminologyEntries: ReturnType<typeof resolveCraTerminologyEntries>,
  ): Set<number> {
    const before = this.getSnapshots(beforeHtml, summaries);
    const after = this.getSnapshots(afterHtml, summaries);
    return new Set(
      Array.from(indexes).filter((index) => {
        const previous = before.get(index);
        const next = after.get(index);
        if (!previous || !next) return false;
        const source = `${previous.linkText} ${previous.description}`;
        const output = `${next.linkText} ${next.description}`;
        return findCraTerminologyViolations(source, output, terminologyEntries).length > 0;
      }),
    );
  }

  private async ensureTerminologyTranslationsLoaded(language: Lang): Promise<void> {
    const probeKey = CraTerminologyEntries.find((entry) => entry.language === language)?.termKey;
    if (!probeKey) return;

    const translations = this.translate.getTranslations(language) as Record<string, unknown> | undefined;
    if (translations && Object.prototype.hasOwnProperty.call(translations, probeKey)) return;

    await firstValueFrom(this.translate.reloadLang(language));
  }

  private getSnapshots(html: string, summaries: DoormatSummary[]): Map<number, { linkText: string; description: string }> {
    const doc = this.parse(html);
    const summaryByHref = new Map(summaries.map((summary) => [summary.href, summary]));
    const snapshots = new Map<number, { linkText: string; description: string }>();
    this.getItemsByHref(doc.body).forEach((item, href) => {
      const summary = summaryByHref.get(href);
      if (!summary) return;
      snapshots.set(summary.index, {
        linkText: this.cleanText(this.findHeadingLink(item, href)?.textContent),
        description: this.cleanText(item.querySelector('p')?.textContent),
      });
    });
    return snapshots;
  }

  private limitIssuesToIndexes(issues: DoormatIssueData[], indexes: Set<number>, summaries: DoormatSummary[]): DoormatIssueData[] {
    return issues.flatMap((issue) => {
      const affected = Array.from(this.getAffectedIndexes([issue], summaries)).filter((index) => indexes.has(index));
      if (!affected.length) return [];
      return [{ ...issue, affectedDoormatIndexes: affected }];
    });
  }

  private excludeIndexes(issues: DoormatIssueData[], excluded: Set<number>, summaries: DoormatSummary[]): DoormatIssueData[] {
    if (!excluded.size) return issues;
    return issues.flatMap((issue) => {
      const affected = Array.from(this.getAffectedIndexes([issue], summaries)).filter((index) => !excluded.has(index));
      if (!affected.length) return [];
      return [{ ...issue, doormatIndex: affected.length === 1 ? affected[0] : issue.doormatIndex, affectedDoormatIndexes: affected }];
    });
  }

  private getAffectedIndexes(issues: DoormatIssueData[], summaries: DoormatSummary[]): Set<number> {
    const indexes = new Set<number>();
    for (const issue of issues) {
      if (typeof issue.doormatIndex === 'number') indexes.add(issue.doormatIndex);
      issue.affectedDoormatIndexes.forEach((index) => indexes.add(index));
      if (issue.rowType === 'section' && !issue.affectedDoormatIndexes.length) {
        summaries.filter((summary) => summary.sectionIndex === issue.sectionIndex).forEach((summary) => indexes.add(summary.index));
      }
    }
    return indexes;
  }

  private getItemsByHref(root: ParentNode): Map<string, Element> {
    const items = new Map<string, Element>();
    Array.from(root.querySelectorAll<HTMLAnchorElement>('.gc-srvinfo h2 a[href], .gc-srvinfo h3 a[href]')).forEach((link) => {
      const href = link.getAttribute('href')?.trim();
      if (!href || items.has(href)) return;
      const item = this.findItem(link);
      if (item) items.set(href, item);
    });
    return items;
  }

  private findItem(link: HTMLAnchorElement): Element | null {
    const section = link.closest('.gc-srvinfo');
    if (!section) return null;
    const column = link.closest('.col-lg-4, .col-md-6, .col-sm-6, .col-md-12');
    if (column) return column;
    let current: Element | null = link.parentElement;
    while (current && current !== section) {
      if (current.tagName.toLowerCase() === 'section') return current;
      current = current.parentElement;
    }
    return null;
  }

  private findHeadingLink(item: Element, href: string): HTMLAnchorElement | null {
    return Array.from(item.querySelectorAll<HTMLAnchorElement>('h2 a[href], h3 a[href]')).find((link) => link.getAttribute('href')?.trim() === href) ?? null;
  }

  private extractRewriteHtml(raw: string): string {
    const stripped = raw
      .trim()
      .replace(/^```(?:html|json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    if (stripped.startsWith('<')) return stripped;
    try {
      const parsed = JSON.parse(stripped) as Record<string, unknown>;
      for (const key of ['full_updated_html', 'fullUpdatedHtml', 'rewritten_doormat_set_html', 'rewrittenDoormatSetHtml', 'updated_html', 'updatedHtml']) {
        if (typeof parsed[key] === 'string') return parsed[key] as string;
      }
      if (Array.isArray(parsed['doormats'])) {
        const fragments = parsed['doormats']
          .map((item) => (item && typeof item === 'object' ? ((item as Record<string, unknown>)['updated_html'] ?? (item as Record<string, unknown>)['updatedHtml']) : ''))
          .filter((item): item is string => typeof item === 'string');
        if (fragments.length) return fragments.join('\n');
      }
    } catch {
      return stripped;
    }
    return stripped;
  }

  private hasCurrentTemplate(html: string): boolean {
    return this.parse(html).querySelector('.gc-srvinfo') !== null;
  }

  private parse(html: string): Document {
    return new DOMParser().parseFromString(html, 'text/html');
  }

  private serializeLikeInput(originalHtml: string, doc: Document): string {
    if (/<html[\s>]/i.test(originalHtml)) {
      const doctype = originalHtml.trimStart().toLowerCase().startsWith('<!doctype') ? '<!doctype html>\n' : '';
      return `${doctype}${doc.documentElement.outerHTML}`;
    }
    if (/<body[\s>]/i.test(originalHtml)) return doc.body.outerHTML;
    return doc.body.innerHTML;
  }

  private cleanText(value: string | null | undefined): string {
    return (value ?? '').replace(/\s+/g, ' ').trim();
  }
}
