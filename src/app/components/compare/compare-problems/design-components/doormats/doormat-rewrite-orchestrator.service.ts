import { inject, Injectable } from '@angular/core';

import { TranslateService } from '@ngx-translate/core';

import { firstValueFrom } from 'rxjs';

import { OpenRouterService } from '../../../../../services/ai/openrouter.service';
import { ChatMessage } from '../../../../../services/ai/prompt.service';
import { HtmlNormalizationService } from '../../../../../services/html-normalization.service';
import { DoormatAnalysisService } from './doormat-analysis.service';
import { DoormatTemplateNormalizerService } from './doormat-template-normalizer.service';

import { findCraTerminologyViolations, getCanadaCaStylePromptRules, getMatchedCraTerminology, getPromptTaskText, resolveCraTerminologyEntries } from '../../../../../common/prompts/_prompt.util';

import { MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE, MISSING_FEATURE_DESCRIPTION_PLACEHOLDER_VALUE } from '../../../../../common/doormat-placeholder.config';
import { DoormatSummary } from './doormat.config';

import { DoormatIssueData, Lang, SourceVersion } from '../../../../../common/data.model';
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
  private readonly htmlNormalization = inject(HtmlNormalizationService);
  private readonly openRouter = inject(OpenRouterService);
  private readonly templateNormalizer = inject(DoormatTemplateNormalizerService);
  private readonly translate = inject(TranslateService);

  async generateRecommendations(params: {
    html: string;
    issues: DoormatIssueData[];
    preferredModel?: string;
    pageUrl?: string;
    sourceVersion?: SourceVersion;
    includeExamples?: boolean;
  }): Promise<DoormatRewriteResult> {
    const normalized = this.templateNormalizer.normalizeLegacyDoormats(params.html);
    const sourceHtml = normalized.html;
    const context = await this.analysis.buildRewriteContext(sourceHtml, params.pageUrl, params.sourceVersion);
    if (!context?.summaries.length) throw new Error('No topic doormats were found in the current page.');
    if (!this.hasCurrentTemplate(sourceHtml)) throw new Error('The topic doormat markup could not be normalized for rewriting.');

    const selectedIssues = params.issues.filter((issue) => issue.include && issue.severity !== 'OK');
    const featureTargets = await this.buildFeatureRewriteTargets(sourceHtml, params.pageUrl, params.sourceVersion);
    if (!selectedIssues.length && !featureTargets.length) throw new Error('No included topic doormat issues or missing feature descriptions are available to rewrite.');

    const redirectReplacements = this.getRedirectReplacements(selectedIssues, context.summaries);
    const redirectedHtml = this.applyVerifiedRedirects(sourceHtml, context.summaries, redirectReplacements);
    const summaries = context.summaries.map((summary) => ({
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
    await this.ensureTerminologyTranslationsLoaded(context.language);
    const terminologyEntries = resolveCraTerminologyEntries(context.language, (key) => String(this.translate.instant(key, undefined, context.language)));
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
            context.language,
            modelIssues.map((issue) => issue.issueId),
            'before-after',
          );
    const destinationByIndex = new Map(context.doormats.map((doormat) => [Number(doormat['doormatIndex']), doormat]));

    const response = await this.sendRewriteRequest(
      prompt,
      this.buildUserPayload(htmlForRewrite, modelIssues, summaries, affectedIndexes, destinationByIndex, examples, featureTargets),
      params.preferredModel,
      'initial',
    );
    let patchedHtml = this.applyRewriteToPage(htmlForRewrite, response.html, summaries, affectedIndexes);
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
                context.language,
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
    patchedHtml = this.restoreFrozenDoormats(patchedHtml, sourceHtml, context.summaries, brokenIndexes);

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
    const response = await this.openRouter.sendMessages(messages, preferredModel, 0);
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

  private async buildFeatureRewriteTargets(html: string, pageUrl?: string, sourceVersion?: SourceVersion): Promise<FeatureRewriteTarget[]> {
    const doc = this.parse(html);
    const links = Array.from(doc.body.querySelectorAll<HTMLElement>(`.gc-features p[${MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE}="${MISSING_FEATURE_DESCRIPTION_PLACEHOLDER_VALUE}"]`))
      .map((description) => this.featureLinkForDescription(description))
      .filter((link): link is HTMLAnchorElement => !!link);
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
      const rewrittenText = this.cleanText(rewrittenDescription?.textContent);
      if (!originalDescription || !rewrittenText || rewrittenText === originalText) continue;
      originalDescription.textContent = rewrittenText;
      originalDescription.removeAttribute(MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE);
    }
    return this.serializeLikeInput(originalHtml, originalDoc);
  }

  private featureLinkForDescription(description: Element): HTMLAnchorElement | null {
    return description.closest<HTMLElement>('.well, .col-sm-6, .col-lg-4')?.querySelector<HTMLAnchorElement>('h2 a[href], h3 a[href]') ?? null;
  }

  private featureDescriptionForLink(link: HTMLAnchorElement): HTMLElement | null {
    return link.closest<HTMLElement>('.well, .col-sm-6, .col-lg-4')?.querySelector<HTMLElement>('p') ?? null;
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
