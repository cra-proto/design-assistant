import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';

import { TranslateService } from '@ngx-translate/core';

import { firstValueFrom } from 'rxjs';

import { OpenRouterService } from '../../../../../services/ai/openrouter.service';
import { FetchService } from '../../../../../services/fetch.service';
import { ProjectStateService } from '../../../../../services/project-state.service';
import { UpdService } from '../../../../../services/data-sources/upd.service';
import { DoormatService } from './doormat.service';

import { hashString } from '../../../../../utilities/html/hash.util';

import { AI_ALERT_TRANSLATION_MODEL } from '../../../../../common/ai-models.config';
import { DoormatIssuesReport, DoormatIssueTranslationData } from '../../../../../common/data.model';
import { ProblemPrompts } from '../../../../../common/prompts/problems.prompts';
import { ChatMessage, ProblemPromptKey } from '../../../../../common/prompts/prompt.model';
import { DoormatAnalysis, DoormatFinding, DoormatSeverity, DoormatSummary, getDoormatEvidenceI18nKey, getDoormatIssueI18nKey, getDoormatRecommendationI18nKey } from './doormat.config';

interface DoormatTaxonomyCategory {
  id?: unknown;
  label?: unknown;
  severity?: unknown;
  recommendation?: unknown;
}

interface DoormatTaxonomy {
  issue_categories?: DoormatTaxonomyCategory[];
  required_per_doormat_issue_decisions?: {
    issue_ids?: unknown;
  };
}

interface LoadedDoormatIssueAssets {
  taxonomy: DoormatTaxonomy;
}

interface DestinationContext {
  status: 'available' | 'insufficient' | 'failed';
  requestedUrl?: string;
  finalUrl?: string;
  httpStatus?: number;
  breadcrumbParentUrl?: string;
  pageType: 'content' | 'topic' | 'subway';
  pageTitle: string;
  pageHeading: string;
  introParagraphs: string[];
  sectionHeadings: string[];
  navigationItems: { linkText: string; description: string; sectionTitle?: string; source: 'topic-doormat' | 'subway-doormat' }[];
  labelEvidence: string[];
  mainHtml: string;
  mainHtmlTruncated: boolean;
  elements: { id: string; type: 'intro' | 'h2' | 'doormat'; text: string; source?: 'topic-doormat' | 'subway-doormat' }[];
}

export interface DoormatRewriteContext {
  language: DoormatAnalysis['language'];
  summaries: DoormatSummary[];
  doormats: Record<string, unknown>[];
}

interface DoormatResponseValidation {
  valid: boolean;
  errors: string[];
}

export type DoormatFrenchTranslationStatus = 'idle' | 'pending' | 'complete' | 'failed';

const DOORMAT_ANALYSIS_VERSION = 8;
const DESTINATION_MAIN_HTML_CHARACTER_LIMIT = 12000;
const DESTINATION_CONTEXT_ELEMENT_LIMIT = 20;
const DESTINATION_CONTEXT_TEXT_LIMIT = 300;
const LOCALLY_DERIVED_ISSUE_IDS = new Set([
  'outdated-topic-page-template',
  'broken-link',
  'redirected-link',
  'split-heading-link',
  'multiple-links',
  'description-contains-link',
  'description-missing-needed-information',
  'missing-description',
  'link-name-too-long',
  'description-too-long',
  'link-name-trailing-punctuation',
  'description-trailing-punctuation',
  'description-uses-first-or-second-person',
  'duplicate-link-in-most-requested',
  'repeated-description-opening',
  'missing-needed-doormat',
  'unnecessary-doormat',
  'too-many-doormats-in-section',
  'mixed-link-name-styles-in-section',
  'inconsistent-link-name-style',
  'link-name-too-different-from-destination-title',
]);

@Injectable({ providedIn: 'root' })
export class DoormatAnalysisService {
  private readonly http = inject(HttpClient);
  private readonly openRouter = inject(OpenRouterService);
  private readonly fetchService = inject(FetchService);
  private readonly projectState = inject(ProjectStateService);
  private readonly updService = inject(UpdService);
  private readonly doormatService = inject(DoormatService);
  private readonly translate = inject(TranslateService);
  private assetsPromise?: Promise<LoadedDoormatIssueAssets>;
  private readonly destinationContextCache = new Map<string, Promise<DestinationContext>>();
  private readonly translationRunIds = new Map<string, number>();
  private readonly frenchTranslationStates = signal<Record<string, { runId: number; status: DoormatFrenchTranslationStatus }>>({});
  private readonly destinationStopWords = new Set([
    'and',
    'or',
    'the',
    'a',
    'an',
    'for',
    'to',
    'of',
    'in',
    'on',
    'with',
    'your',
    'you',
    'individuals',
    'families',
    'benefit',
    'benefits',
    'credit',
    'credits',
    'tax',
    'le',
    'la',
    'les',
    'un',
    'une',
    'des',
    'du',
    'de',
    'd',
    'pour',
    'aux',
    'avec',
    'dans',
    'sur',
    'vous',
    'votre',
    'vos',
    'particuliers',
    'familles',
    'prestation',
    'prestations',
    'impot',
    'impots',
  ]);
  private readonly destinationConceptPatterns: Record<string, RegExp> = {
    eligibility: /\b(?:eligibility|eligible|qualify|qualifies|admissibilite|admissible|admissibles|admissibilites)\b/,
    application: /\b(?:apply|application|register|registration|claim|request|demande|demandes|inscription|inscrire|presenter une demande|faire une demande)\b/,
    payment: /\b(?:payment|payments|pay|paid|quarterly|monthly|versement|versements|paiement|paiements|trimestriel|trimestriels|mensuel|mensuels)\b/,
    amount: /\b(?:amount|amounts|rate|rates|maximum|minimum|montant|montants|taux)\b/,
    deadline: /\b(?:deadline|due date|before|after|date limite|echeance|avant|apres)\b/,
    document: /\b(?:document|documents|form|forms|proof|attestation|formulaire|formulaires|preuve|pieces justificatives)\b/,
    audience:
      /\b(?:individual|individuals|family|families|child|children|person|people|resident|residents|particulier|particuliers|famille|familles|enfant|enfants|personne|personnes|menage|menages)\b/,
    program: /\b(?:program|programs|benefit|benefits|credit|credits|rebate|allowance|relief|programme|programmes|prestation|prestations|remise|allocation|aide)\b/,
    age: /\b(?:age|aged|under|over|younger|older|less than|more than|moins de|plus de|ans|years old)\b/,
    disability: /\b(?:disability|disabled|impairment|severe|grave|handicap|handicape|handicapes|deficience|invalidite)\b/,
    income: /\b(?:income|low income|middle income|revenu|faible revenu|revenu faible|revenu moyen)\b/,
    'family-status': /\b(?:care|caring|support|supporting|s occupe|occupent|subvenir|subviennent|charge|soins)\b/,
  };
  private readonly lifecycleStatusElementPatterns = [
    /^status (?:closed|archived|inactive|expired|ended)\b/,
    /^(?:closed|archived|inactive|expired|ended)$/,
    /\b(?:closed|archived|inactive|expired|ended|stopped|replaced|formerly|no longer available|not available|new|updated|temporary|provisional|final payment|no further payments)\b/,
    /\b(?:ferme|fermee|archive|expire|termine|terminee|fin|remplace|remplacee|anciennement|plus disponible|n est plus disponible|ne sont plus disponibles|temporaire|provisoire|dernier versement|plus aucun versement|autres versements|nouveau|nouvelle|mis a jour|mise a jour)\b/,
  ];
  private readonly lifecycleStatusTextPatterns = [
    /\b(?:status )?(?:closed|archived|inactive|expired|ended|stopped|replaced|formerly|no longer available|not available|new|updated|temporary|provisional|final payment|no further payments)\b/,
    /\b(?:ferme|fermee|archive|expire|termine|terminee|fin|remplace|remplacee|anciennement|plus disponible|n est plus disponible|ne sont plus disponibles|temporaire|provisoire|dernier versement|plus aucun versement|autres versements|nouveau|nouvelle|mis a jour|mise a jour)\b/,
  ];

  async analyze(sourceHtml: string, pagePath: string, pageUrl?: string, preferredModel?: string, force = false): Promise<DoormatFinding[]> {
    if (!force) {
      const cached = this.getRetainedAnalysis(sourceHtml, pagePath);
      if (cached) return this.cloneFindings(cached.issues);
    }

    const translationRunId = (this.translationRunIds.get(pagePath) ?? 0) + 1;
    this.translationRunIds.set(pagePath, translationRunId);
    this.setFrenchTranslationStatus(pagePath, translationRunId, 'idle');

    const localAnalysis = this.doormatService.analyze(sourceHtml);
    if (!localAnalysis?.summaries.length) {
      const report = this.storeAnalysis(sourceHtml, pagePath, [], preferredModel);
      this.setFrenchTranslationStatus(pagePath, translationRunId, 'complete');
      await this.persistProject();
      return report.issues;
    }

    await this.enrichOppositeLanguageLengths(localAnalysis, sourceHtml, pagePath, pageUrl);
    const sourceDocument = this.doormatService.parseHtmlDocument(sourceHtml);
    localAnalysis.findings = this.doormatService.findDeterministicIssues(localAnalysis.summaries, sourceDocument ?? undefined, localAnalysis.language);

    const assets = await this.loadAssets();
    const payload = await this.buildPayload(localAnalysis, pageUrl);
    const prompt = ProblemPrompts[ProblemPromptKey.DoormatIssues];
    const systemPrompt = [
      prompt.task,
      '## Authoritative issue taxonomy',
      JSON.stringify(assets.taxonomy),
      '## Required output schema',
      prompt.jsonSchema ?? '{}',
      '## Runtime issue ownership',
      `These issues are calculated locally. Do not return them in section_issues or doormat issues: ${[...LOCALLY_DERIVED_ISSUE_IDS].join(', ')}. Continue returning all required classifications and assessments used to derive them.`,
      '## Report language',
      'Return model-authored issue descriptions, evidence, recommendations, classification reasons, and assessment explanations in English. The Canadian French report is created and stored separately.',
    ].join('\n\n');
    let response = await this.openRouter.sendMessages(this.buildMessages(systemPrompt, JSON.stringify(payload)), preferredModel, 0);
    let responseText = this.sanitizeLocallyOwnedIssues(response.choices?.[0]?.message?.content ?? '', assets.taxonomy);
    let validation = this.validateModelResponse(responseText, localAnalysis, assets.taxonomy);

    for (let repairAttempt = 1; !validation.valid && repairAttempt <= 2; repairAttempt += 1) {
      console.warn('[Doormat analysis] Model response failed validation.', { repairAttempt, errors: validation.errors, model: response.model });
      const repairRequest = {
        task: 'Repair the previous topic doormat issue-analysis response. Return one complete replacement JSON object only.',
        requirements: [
          'Preserve the original analysis input and reassess any missing audit decisions.',
          'Include every expected doormat exactly once, even when it has no issues.',
          'Include every required issue decision for every doormat.',
          'Use only issue categories from the supplied taxonomy.',
          'Do not return commentary or a partial patch.',
        ],
        validation_errors: validation.errors,
        original_input: payload,
        previous_response: responseText.slice(0, 60000),
      };
      response = await this.openRouter.sendMessages(this.buildMessages(systemPrompt, JSON.stringify(repairRequest)), preferredModel, 0);
      responseText = this.sanitizeLocallyOwnedIssues(response.choices?.[0]?.message?.content ?? '', assets.taxonomy);
      validation = this.validateModelResponse(responseText, localAnalysis, assets.taxonomy);
    }

    if (!validation.valid) {
      console.error('[Doormat analysis] Model response remained invalid after repair attempts.', { errors: validation.errors, model: response.model });
      const fallbackFindings = await this.applyDestinationMetadata(this.mergeFindings(localAnalysis.findings, [
        ...this.buildTransportFindings(localAnalysis, payload),
        ...this.buildIaFindings(localAnalysis, sourceHtml, pagePath, pageUrl),
      ]), localAnalysis, payload, pagePath, pageUrl);
      const fallbackReport = this.storeAnalysis(sourceHtml, pagePath, fallbackFindings, response.model ?? preferredModel, true);
      this.setFrenchTranslationStatus(pagePath, translationRunId, 'complete');
      await this.persistProject();
      return this.cloneFindings(fallbackReport.issues);
    }
    const destinationAssessmentFindings = this.buildDestinationAssessmentFindings(responseText, localAnalysis, payload);
    const contentGapIndexes = new Set(
      destinationAssessmentFindings
        .filter((finding) => finding.issueId === 'description-missing-needed-information')
        .map((finding) => finding.doormatIndex)
        .filter((index): index is number => !!index),
    );
    const modelFindings = this.parseModelFindings(responseText, localAnalysis, assets.taxonomy, payload, contentGapIndexes);
    const localContextFindings = [
      ...this.buildTransportFindings(localAnalysis, payload),
      ...this.buildIaFindings(localAnalysis, sourceHtml, pagePath, pageUrl),
      ...this.buildLinkStyleFindings(responseText, localAnalysis),
      ...destinationAssessmentFindings,
    ];
    const findings = await this.applyDestinationMetadata(
      this.mergeFindings([...localAnalysis.findings, ...localContextFindings], modelFindings),
      localAnalysis,
      payload,
      pagePath,
      pageUrl,
    );
    const report = this.storeAnalysis(sourceHtml, pagePath, findings, response.model ?? preferredModel);
    this.requestFrenchTranslation(pagePath, report, translationRunId);
    await this.persistProject();
    return this.cloneFindings(report.issues);
  }

  private buildMessages(systemPrompt: string, userContent: string): ChatMessage[] {
    return [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent },
    ];
  }

  getRetainedAnalysis(sourceHtml: string | undefined, pagePath: string): (DoormatIssuesReport & { isCurrent: boolean }) | null {
    const report = this.projectState.getDoormatIssuesReport(pagePath);
    if (!report || report.validationVersion !== DOORMAT_ANALYSIS_VERSION) return null;
    return {
      ...report,
      issues: this.cloneFindings(report.issues),
      isCurrent: !!sourceHtml && report.analyzedHtmlHash === hashString(sourceHtml),
    };
  }

  getSelectedIssues(sourceHtml: string, pagePath: string): DoormatFinding[] {
    const report = this.getRetainedAnalysis(sourceHtml, pagePath);
    if (!report?.isCurrent) return [];
    return this.cloneFindings(report.issues.filter((issue) => issue.include && issue.severity !== 'OK'));
  }

  async buildRewriteContext(sourceHtml: string, pageUrl?: string): Promise<DoormatRewriteContext | null> {
    const analysis = this.doormatService.analyze(sourceHtml);
    if (!analysis?.summaries.length) return null;
    const payload = await this.buildPayload(analysis, pageUrl, true);
    const doormats = Array.isArray(payload['doormats'])
      ? payload['doormats'].filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
      : [];
    return {
      language: analysis.language,
      summaries: analysis.summaries,
      doormats,
    };
  }

  getFrenchTranslationStatus(pagePath: string): DoormatFrenchTranslationStatus {
    return this.frenchTranslationStates()[pagePath]?.status ?? 'idle';
  }

  async clearAnalysis(pagePath: string): Promise<void> {
    const translationRunId = (this.translationRunIds.get(pagePath) ?? 0) + 1;
    this.translationRunIds.set(pagePath, translationRunId);
    this.setFrenchTranslationStatus(pagePath, translationRunId, 'idle');
    if (!this.projectState.clearIssueReport(pagePath, 'doormats')) return;
    if (!(await this.projectState.saveProject())) throw new Error(this.translate.instant('problems.doormats.clearError'));
  }

  async updateIssues(pagePath: string, issues: DoormatFinding[]): Promise<void> {
    const report = this.projectState.getDoormatIssuesReport(pagePath);
    if (!report) throw new Error(this.translate.instant('problems.doormats.saveError'));
    const incomingByTranslationId = new Map(issues.filter((issue) => issue.translationId).map((issue) => [issue.translationId!, issue]));
    const incomingByIdentity = new Map(issues.map((issue) => [this.findingIdentity(issue), issue]));
    const updatedIssues = report.issues.map((issue) => {
      const incoming = (issue.translationId ? incomingByTranslationId.get(issue.translationId) : undefined) ?? incomingByIdentity.get(this.findingIdentity(issue));
      return incoming ? { ...issue, include: issue.severity === 'OK' ? false : incoming.include } : issue;
    });
    if (!this.projectState.setDoormatIssuesReport(pagePath, { ...report, issues: this.cloneFindings(updatedIssues) })) {
      throw new Error(this.translate.instant('problems.doormats.saveError'));
    }
    try {
      await this.persistProject();
    } catch (error) {
      this.projectState.setDoormatIssuesReport(pagePath, report);
      throw error;
    }
  }

  hasCompleteFrenchTranslation(report: DoormatIssuesReport): boolean {
    const translatedIssues = report.issues.filter((issue) => issue.source !== 'deterministic');
    if (!translatedIssues.length) return true;
    const translations = new Map((report.translations?.fr?.issues ?? []).map((translation) => [translation.translationId, translation]));
    return translatedIssues.every((issue) => {
      if (!issue.translationId) return false;
      const translation = translations.get(issue.translationId);
      return !!translation?.issue.trim() && !!translation.evidence.trim() && !!translation.recommendation.trim();
    });
  }

  getIssuesForDisplay(report: DoormatIssuesReport, language: string | null): DoormatFinding[] {
    const issues = this.cloneFindings(report.issues);
    if (!(language ?? 'en').toLowerCase().startsWith('fr')) return issues;
    const translations = new Map((report.translations?.fr?.issues ?? []).map((translation) => [translation.translationId, translation]));
    return issues.map((issue) => {
      if (issue.source === 'deterministic' || !issue.translationId) return issue;
      const translation = translations.get(issue.translationId);
      return translation ? { ...issue, issue: translation.issue, evidence: translation.evidence, recommendation: translation.recommendation } : issue;
    });
  }

  private async loadAssets(): Promise<LoadedDoormatIssueAssets> {
    this.assetsPromise ??= firstValueFrom(this.http.get<DoormatTaxonomy>('skills/topic-doormats/issues/references/issue-taxonomy.json')).then((taxonomy) => ({ taxonomy }));
    return this.assetsPromise;
  }

  private async buildPayload(analysis: DoormatAnalysis, pageUrl?: string, includeRichDestinationContext = false): Promise<Record<string, unknown>> {
    const doormats = await Promise.all(
      analysis.summaries.map(async (summary) => {
        const resolvedUrl = this.resolveDestinationUrl(summary.href, pageUrl);
        let destinationContext: DestinationContext = {
          status: 'failed',
          pageType: 'content',
          pageTitle: '',
          pageHeading: '',
          introParagraphs: [],
          sectionHeadings: [],
          navigationItems: [],
          labelEvidence: [],
          mainHtml: '',
          mainHtmlTruncated: false,
          elements: [],
        };
        if (resolvedUrl) {
          let contextPromise = this.destinationContextCache.get(resolvedUrl);
          if (!contextPromise) {
            contextPromise = this.fetchDestinationContext(resolvedUrl);
            this.destinationContextCache.set(resolvedUrl, contextPromise);
          }
          destinationContext = await contextPromise;
        }
        return {
          doormatIndex: summary.index,
          sectionIndex: summary.sectionIndex,
          sectionTitle: summary.sectionTitle,
          sectionItemIndex: summary.sectionItemIndex,
          sectionDoormatCount: summary.sectionDoormatCount,
          linkText: summary.linkText,
          analysisLinkText: summary.linkText,
          href: summary.href,
          labels: summary.labels,
          description: summary.description,
          analysisDescription: summary.description,
          linkTextCharacterCount: summary.linkTextCharacterCount,
          descriptionCharacterCount: summary.descriptionCharacterCount,
          headingLevel: summary.headingLevel,
          itemLinkCount: summary.itemLinkCount,
          fieldflowLinkCount: summary.fieldflowLinkCount,
          nonFieldflowLinkCount: Math.max(summary.itemLinkCount - summary.fieldflowLinkCount, 0),
          headingLinkCount: summary.headingLinkCount,
          descriptionLinkCount: summary.descriptionLinkCount,
          hasSplitHeadingLink: summary.hasSplitHeadingLink,
          hasFieldflow: summary.hasFieldflow,
          hasDescriptionLink: summary.hasDescriptionLink,
          hasDescriptionIconOrImage: summary.hasDescriptionIconOrImage,
          hasDescriptionSpecialFormatting: summary.hasDescriptionSpecialFormatting,
          destinationPageTitle: destinationContext.pageTitle,
          destinationPageHeading: destinationContext.pageHeading,
          destinationContext: includeRichDestinationContext
            ? destinationContext
            : this.toIssueDestinationContext(destinationContext, summary),
        };
      }),
    );

    return {
      task: 'Analyze topic doormat issues only. Do not rewrite the doormats.',
      pageLanguage: analysis.language,
      descriptionStylePrimaryIssueEnabled: false,
      sections: Array.from(new Set(analysis.summaries.map((summary) => summary.sectionIndex))).map((sectionIndex) => {
        const section = analysis.summaries.filter((summary) => summary.sectionIndex === sectionIndex);
        return {
          sectionIndex,
          sectionTitle: section[0]?.sectionTitle ?? '',
          doormatIndexes: section.map((summary) => summary.index),
          doormatCount: section.length,
        };
      }),
      doormats,
    };
  }

  private async fetchDestinationContext(url: string): Promise<DestinationContext> {
    try {
      const hostname = new URL(url).hostname.toLowerCase();
      const isLegacyRedirect = hostname === 'cra-arc.gc.ca' || hostname === 'www.cra-arc.gc.ca';
      let response: { doc: Document; finalUrl: string; status: number };
      if (isLegacyRedirect) {
        try {
          response = await this.fetchService.fetchLegacyRedirectContentAndStatus(url, 1, 'none');
        } catch (error) {
          const secureUrl = new URL(url);
          if (secureUrl.protocol !== 'http:') throw error;
          secureUrl.protocol = 'https:';
          response = await this.fetchService.fetchLegacyRedirectContentAndStatus(secureUrl.toString(), 1, 'none');
        }
      } else {
        response = await this.fetchService.fetchContentAndStatus(url, 'both', 1, 'none', true);
      }
      const doc = response.doc;
      const main = doc.querySelector<HTMLElement>('main');
      const pageTitle = this.cleanText(doc.querySelector('title')?.textContent).replace(/\s*-\s*Canada\.ca\s*$/i, '');
      const pageHeading = this.cleanText((main ?? doc).querySelector('h1')?.textContent);
      const breadcrumbParentLink = Array.from(doc.querySelectorAll<HTMLAnchorElement>('.breadcrumb a[href]')).at(-1);
      const breadcrumbParentUrl = breadcrumbParentLink ? this.resolveDestinationUrl(breadcrumbParentLink.getAttribute('href') ?? '', response.finalUrl) ?? undefined : undefined;
      const destinationDoormats = this.doormatService.extractSummaries(doc);
      const navigationItems = destinationDoormats.length
        ? destinationDoormats.map((summary) => ({
            linkText: summary.linkText,
            description: summary.description,
            sectionTitle: summary.sectionTitle,
            source: 'topic-doormat' as const,
          }))
        : this.extractSubwayNavigationItems(doc);
      const pageType: DestinationContext['pageType'] = destinationDoormats.length
        ? 'topic'
        : navigationItems.length
          ? 'subway'
          : 'content';
      const sectionHeadingElements = main ? Array.from(main.querySelectorAll<HTMLElement>('h2')) : [];
      const firstSectionHeading = sectionHeadingElements[0] ?? null;
      const heading = (main ?? doc).querySelector<HTMLElement>('h1');
      const introParagraphs = main && heading
        ? Array.from(main.querySelectorAll<HTMLElement>('p'))
            .filter((paragraph) => this.isDestinationIntroParagraph(paragraph, heading, firstSectionHeading))
            .map((paragraph) => this.cleanText(paragraph.textContent))
            .filter(Boolean)
        : [];
      const sectionHeadings = sectionHeadingElements
        .map((sectionHeading) => this.cleanText(sectionHeading.textContent))
        .filter(Boolean);
      const labelEvidence = this.extractDestinationLabelEvidence(doc, main, heading, introParagraphs);
      const mainHtml = this.extractDestinationMainHtml(main);
      const elements = this.buildDestinationContextElements(navigationItems, introParagraphs, sectionHeadings);

      return {
        status: navigationItems.length || introParagraphs.length || sectionHeadings.length ? 'available' : 'insufficient',
        requestedUrl: url,
        finalUrl: response.finalUrl,
        httpStatus: response.status,
        breadcrumbParentUrl,
        pageType,
        pageTitle,
        pageHeading,
        introParagraphs,
        sectionHeadings,
        navigationItems,
        labelEvidence,
        mainHtml: mainHtml.html,
        mainHtmlTruncated: mainHtml.truncated,
        elements,
      };
    } catch {
      return {
        status: 'failed',
        requestedUrl: url,
        pageType: 'content',
        pageTitle: '',
        pageHeading: '',
        introParagraphs: [],
        sectionHeadings: [],
        navigationItems: [],
        labelEvidence: [],
        mainHtml: '',
        mainHtmlTruncated: false,
        elements: [],
      };
    }
  }

  private toIssueDestinationContext(context: DestinationContext, summary: DoormatSummary): Record<string, unknown> {
    return {
      status: context.status,
      requestedUrl: context.requestedUrl,
      finalUrl: context.finalUrl,
      httpStatus: context.httpStatus,
      breadcrumbParentUrl: context.breadcrumbParentUrl,
      pageType: context.pageType,
      pageTitle: context.pageTitle,
      pageHeading: context.pageHeading,
      labelEvidence: summary.labels.length ? context.labelEvidence : [],
      elements: context.elements,
    };
  }

  private extractSubwayNavigationItems(doc: Document): DestinationContext['navigationItems'] {
    const items: DestinationContext['navigationItems'] = [];
    for (const nav of Array.from(doc.querySelectorAll<HTMLElement>('nav.gc-subway'))) {
      for (const term of Array.from(nav.querySelectorAll<HTMLElement>('dl dt'))) {
        const link = term.querySelector<HTMLAnchorElement>('a[href]');
        if (!link) continue;
        let descriptionElement = term.nextElementSibling as HTMLElement | null;
        while (descriptionElement && descriptionElement.tagName !== 'DD') {
          if (descriptionElement.tagName === 'DT') {
            descriptionElement = null;
            break;
          }
          descriptionElement = descriptionElement.nextElementSibling as HTMLElement | null;
        }
        const description = this.cleanText(descriptionElement?.textContent);
        if (!description) continue;
        items.push({
          linkText: this.cleanText(link.textContent),
          description,
          source: 'subway-doormat',
        });
      }
    }
    return items;
  }

  private buildDestinationContextElements(
    navigationItems: DestinationContext['navigationItems'],
    introParagraphs: string[],
    sectionHeadings: string[],
  ): DestinationContext['elements'] {
    const elements: DestinationContext['elements'] = navigationItems.length
      ? navigationItems.map((item, index) => ({
          id: `doormat-${index + 1}`,
          type: 'doormat' as const,
          text: this.cleanText(`${item.linkText}: ${item.description}`),
          source: item.source,
        }))
      : [
          ...introParagraphs.map((text, index) => ({ id: `intro-${index + 1}`, type: 'intro' as const, text })),
          ...sectionHeadings.map((text, index) => ({ id: `h2-${index + 1}`, type: 'h2' as const, text })),
        ];
    return elements
      .filter((element) => !!element.text)
      .slice(0, DESTINATION_CONTEXT_ELEMENT_LIMIT)
      .map((element) => ({ ...element, text: element.text.slice(0, DESTINATION_CONTEXT_TEXT_LIMIT) }));
  }

  private isDestinationIntroParagraph(paragraph: HTMLElement, heading: HTMLElement, firstSectionHeading: HTMLElement | null): boolean {
    if (paragraph.closest('nav, header, footer, aside, details, [hidden], [aria-hidden="true"], .breadcrumb, .gc-most-requested, .pagedetails')) return false;
    if (paragraph.querySelector('a[href]') && /^(?:for (?:more|additional) information|to learn more|pour (?:en savoir plus|plus de renseignements|obtenir plus de renseignements)|pour en apprendre davantage)\b/i.test(this.cleanText(paragraph.textContent).toLowerCase())) return false;
    if (/^you may be looking for:?$/i.test(this.cleanText(paragraph.textContent))) return false;
    const followsHeading = !!(heading.compareDocumentPosition(paragraph) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (!followsHeading) return false;
    return !firstSectionHeading || !!(paragraph.compareDocumentPosition(firstSectionHeading) & Node.DOCUMENT_POSITION_FOLLOWING);
  }

  private extractDestinationLabelEvidence(
    doc: Document,
    main: HTMLElement | null,
    heading: HTMLElement | null,
    introParagraphs: string[],
  ): string[] {
    const evidence = new Set<string>();
    const addEvidence = (value: string | null | undefined): void => {
      const text = this.cleanText(value);
      if (!text) return;
      const hasStatus = /\b(?:new|updated|modified|changed|launched|added|closed|archived|inactive|expired|ended|replaced|no longer available|not available)\b/i.test(text);
      const hasDate = /\b(?:20\d{2}(?:[-/]\d{1,2}){0,2}|(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2},?\s+20\d{2}|(?:jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.?\s+\d{1,2},?\s+20\d{2})\b/i.test(text);
      if (hasStatus || hasDate) evidence.add(text.slice(0, 240));
    };
    [doc.querySelector('title')?.textContent, heading?.textContent, ...introParagraphs].forEach(addEvidence);
    const root = main ?? doc.body;
    Array.from(root.querySelectorAll<HTMLElement>('.alert, [class*="alert"], .label, .badge, [class*="label"], [class*="badge"], time, [datetime]'))
      .forEach((element) => addEvidence(element.getAttribute('datetime') || element.textContent));
    Array.from(doc.querySelectorAll<HTMLMetaElement>('meta[name="dcterms.modified"], meta[name="dcterms.issued"], meta[property="dcterms:modified"], meta[property="article:modified_time"]'))
      .forEach((meta) => addEvidence(meta.content));
    return Array.from(evidence).slice(0, 8);
  }

  private extractDestinationMainHtml(main: HTMLElement | null): { html: string; truncated: boolean } {
    if (!main) return { html: '', truncated: false };
    const clone = main.cloneNode(true) as HTMLElement;
    clone.querySelectorAll([
      'script', 'style', 'noscript', 'svg', 'canvas', 'iframe', 'form', 'nav', 'aside', '[hidden]', '[aria-hidden="true"]',
      '.pagedetails', '.wb-share', '.wb-disable', '.gc-most-requested', '.gc-srvinfo', '.gc-followus', '.gc-contributors',
      '.gc-contextual', '.reportaproblem', '[class*="pagedetails"]', '[class*="feedback"]', '[class*="social"]',
    ].join(', ')).forEach((element) => element.remove());
    const html = clone.innerHTML.replace(/\s+/g, ' ').trim();
    return html.length <= DESTINATION_MAIN_HTML_CHARACTER_LIMIT
      ? { html, truncated: false }
      : { html: html.slice(0, DESTINATION_MAIN_HTML_CHARACTER_LIMIT), truncated: true };
  }

  private async enrichOppositeLanguageLengths(analysis: DoormatAnalysis, sourceHtml: string, pagePath: string, pageUrl?: string): Promise<void> {
    const sourceDocument = this.doormatService.parseHtmlDocument(sourceHtml);
    const oppositeLanguage = analysis.language === 'fr' ? 'en' : 'fr';
    const metadataAlternate = sourceDocument?.querySelector<HTMLLinkElement>(`link[rel="alternate"][hreflang^="${oppositeLanguage}"]`)?.getAttribute('href') ?? '';
    const pairedPath = this.projectState.getBothPaths(pagePath)?.[oppositeLanguage] ?? '';
    const languageSwapUrl = pageUrl?.includes('/en/') ? pageUrl.replace('/en/', '/fr/') : pageUrl?.includes('/fr/') ? pageUrl.replace('/fr/', '/en/') : '';
    const pairedUrl = this.resolveProjectPageUrl(pairedPath, pageUrl);
    const alternateUrl = this.resolveDestinationUrl(metadataAlternate || pairedUrl || languageSwapUrl, pageUrl);
    if (!alternateUrl) return;

    try {
      const oppositeDocument = await this.fetchService.fetchContent(alternateUrl, 'both', 1, 'none', true);
      const oppositeSummaries = this.doormatService.extractSummaries(oppositeDocument);
      if (!oppositeSummaries.length) return;
      const byPosition = new Map(oppositeSummaries.map((summary) => [`${summary.sectionIndex}|${summary.sectionItemIndex}`, summary]));
      const sameGlobalCount = oppositeSummaries.length === analysis.summaries.length;
      for (const summary of analysis.summaries) {
        const opposite = byPosition.get(`${summary.sectionIndex}|${summary.sectionItemIndex}`) ?? (sameGlobalCount ? oppositeSummaries[summary.index - 1] : undefined);
        if (!opposite) continue;
        summary.oppositeLanguage = oppositeLanguage;
        summary.oppositeLanguageLinkTextCharacterCount = opposite.linkTextCharacterCount;
        summary.oppositeLanguageDescriptionCharacterCount = opposite.descriptionCharacterCount;
      }
    } catch {
      // Opposite-language measurements are supplemental; retain current-language checks when unavailable.
    }
  }

  private resolveProjectPageUrl(path: string, pageUrl?: string): string {
    if (!path || !pageUrl) return '';
    try {
      return new URL(path).toString();
    } catch {
      try {
        const normalizedPath = path.replace(/\\/g, '/').replace(/^\/?content(?=\/)/, '');
        return new URL(`/${normalizedPath.replace(/^\/+/, '')}`, pageUrl).toString();
      } catch {
        return '';
      }
    }
  }

  private buildTransportFindings(analysis: DoormatAnalysis, payload: Record<string, unknown>): DoormatFinding[] {
    const findings: DoormatFinding[] = [];
    for (const rawDoormat of this.asArray(payload['doormats'])) {
      const doormat = this.asRecord(rawDoormat);
      const index = this.toPositiveInteger(doormat?.['doormatIndex']);
      const summary = analysis.summaries.find((item) => item.index === index);
      if (!summary) continue;
      const context = this.asRecord(doormat?.['destinationContext']);
      const status = Number(context?.['httpStatus']);
      const requestedUrl = this.cleanString(context?.['requestedUrl']);
      const finalUrl = this.cleanString(context?.['finalUrl']);
      const invalidHref = !summary.href.startsWith('#') && (!this.resolveDestinationUrl(summary.href) || /[\s<>"]/.test(summary.href));

      if (!summary.href.trim() || (Number.isFinite(status) && status >= 400) || invalidHref) {
        findings.push(
          this.localFinding(summary, 'broken-link', 'High', {
            href: summary.href || '(empty)',
            status: Number.isFinite(status) ? status : 'invalid',
          }),
        );
      }

      if (requestedUrl && finalUrl && this.isVerifiedRedirect(requestedUrl, finalUrl)) {
        findings.push(this.localFinding(summary, 'redirected-link', 'Low', { url: finalUrl }));
      }
    }
    return findings;
  }

  private buildIaFindings(analysis: DoormatAnalysis, sourceHtml: string, pagePath: string, pageUrl?: string): DoormatFinding[] {
    const tree = this.projectState.getProjectTree();
    const node = this.projectState.findNodeByPath(tree, pagePath, analysis.language);
    if (!node?.data?.isCrawled || !node.children?.length) return [];

    const childByKey = new Map<string, { label: string; path: string }>();
    for (const child of node.children) {
      const childPath = child.data?.path?.[analysis.language] ?? '';
      const key = this.comparablePageKey(childPath, pageUrl);
      if (key) childByKey.set(key, { label: child.data?.['prototype']?.[analysis.language]?.h1 || child.data?.['baseline']?.[analysis.language]?.h1 || childPath, path: childPath });
    }
    if (!childByKey.size) return [];

    const doormatsByKey = new Map<string, DoormatSummary>();
    for (const summary of analysis.summaries) {
      const key = this.comparablePageKey(summary.href, pageUrl);
      if (key) doormatsByKey.set(key, summary);
    }
    const bodyLinkKeys = this.getBodyContentLinkKeys(sourceHtml, pageUrl);
    const findings: DoormatFinding[] = [];

    for (const [key, child] of childByKey) {
      if (doormatsByKey.has(key) || bodyLinkKeys.has(key)) continue;
      const first = analysis.summaries[0];
      if (!first) continue;
      findings.push({
        issueId: 'missing-needed-doormat',
        severity: 'Medium',
        rowType: 'section',
        affectedDoormatIndexes: [],
        sectionIndex: first.sectionIndex,
        sectionTitle: first.sectionTitle,
        source: 'deterministic',
        include: true,
        evidenceParams: { page: child.label, path: child.path },
      });
    }

    const extrasBySection = new Map<number, DoormatSummary[]>();
    for (const summary of analysis.summaries) {
      const key = this.comparablePageKey(summary.href, pageUrl);
      if (!key || childByKey.has(key)) continue;
      const extras = extrasBySection.get(summary.sectionIndex) ?? [];
      extras.push(summary);
      extrasBySection.set(summary.sectionIndex, extras);
    }
    for (const extras of extrasBySection.values()) {
      const first = extras[0];
      if (!first) continue;
      findings.push({
        issueId: 'unnecessary-doormat',
        severity: 'Low',
        rowType: 'section',
        affectedDoormatIndexes: extras.map((summary) => summary.index),
        sectionIndex: first.sectionIndex,
        sectionTitle: first.sectionTitle,
        source: 'deterministic',
        include: true,
        evidenceParams: { indexes: extras.map((summary) => summary.sectionItemIndex).join(', ') },
      });
    }
    return findings;
  }

  private async applyDestinationMetadata(
    findings: DoormatFinding[],
    analysis: DoormatAnalysis,
    payload: Record<string, unknown>,
    pagePath: string,
    pageUrl?: string,
  ): Promise<DoormatFinding[]> {
    const tree = this.projectState.getProjectTree();
    const node = this.projectState.findNodeByPath(tree, pagePath, analysis.language);
    const childKeys = new Set(
      (node?.children ?? [])
        .map((child) => this.comparablePageKey(child.data?.path?.[analysis.language] ?? '', pageUrl))
        .filter(Boolean),
    );
    const currentPageKey = this.comparablePageKey(pageUrl || pagePath, pageUrl);
    const breadcrumbChildIndexes = new Set<number>();
    for (const rawDoormat of this.asArray(payload['doormats'])) {
      const doormat = this.asRecord(rawDoormat);
      const index = this.toPositiveInteger(doormat?.['doormatIndex']);
      const context = this.asRecord(doormat?.['destinationContext']);
      const breadcrumbParentKey = this.comparablePageKey(this.cleanString(context?.['breadcrumbParentUrl']), pageUrl);
      if (index && currentPageKey && breadcrumbParentKey === currentPageKey) breadcrumbChildIndexes.add(index);
    }

    const visitsByKey = new Map<string, number>();
    const visitData = await this.updService.fetchData();
    for (const entry of visitData) {
      const visitUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(entry.url) || entry.url.startsWith('/') ? entry.url : `https://${entry.url}`;
      const key = this.comparablePageKey(visitUrl, pageUrl);
      if (key && Number.isFinite(entry.visits) && entry.visits >= 0) visitsByKey.set(key, entry.visits);
    }

    const metadataByIndex = new Map<number, { isChild: boolean; visits?: number }>();
    for (const summary of analysis.summaries) {
      const key = this.comparablePageKey(summary.href, pageUrl);
      metadataByIndex.set(summary.index, {
        isChild: breadcrumbChildIndexes.has(summary.index) || (!!key && childKeys.has(key)),
        visits: key ? visitsByKey.get(key) : undefined,
      });
    }

    return findings.map((finding) => {
      if (finding.rowType !== 'doormat' || !finding.doormatIndex) return finding;
      const metadata = metadataByIndex.get(finding.doormatIndex);
      if (!metadata) return finding;
      return {
        ...finding,
        sectionItemIndex: analysis.summaries.find((summary) => summary.index === finding.doormatIndex)?.sectionItemIndex,
        destinationIsChild: metadata.isChild,
        ...(metadata.visits !== undefined ? { destinationVisits: metadata.visits } : {}),
      };
    });
  }

  private buildLinkStyleFindings(responseText: string, analysis: DoormatAnalysis): DoormatFinding[] {
    const root = this.asRecord(this.parseJson(responseText));
    const styles = new Map<number, string>();
    const allowedStyles = new Set(['topic', 'product-or-service', 'action', 'audience-group', 'mixed-or-unclear']);
    for (const rawDoormat of this.asArray(root?.['doormats'])) {
      const doormat = this.asRecord(rawDoormat);
      const index = this.toPositiveInteger(doormat?.['doormat_index']);
      let style = this.cleanString(doormat?.['detected_link_text_style']).toLowerCase();
      if (style === 'action' && this.isInformationalTaskLink(this.cleanString(doormat?.['link_text']))) style = 'topic';
      if (index && allowedStyles.has(style)) styles.set(index, style);
    }

    const findings: DoormatFinding[] = [];
    const sectionIndexes = [...new Set(analysis.summaries.map((summary) => summary.sectionIndex))];
    for (const sectionIndex of sectionIndexes) {
      const summaries = analysis.summaries.filter((summary) => summary.sectionIndex === sectionIndex);
      if (summaries.length < 3) continue;
      const classified = summaries.map((summary) => ({ summary, style: styles.get(summary.index) ?? 'mixed-or-unclear' }));
      if (classified.some((item) => item.style === 'mixed-or-unclear')) continue;
      const counts = new Map<string, number>();
      classified.forEach((item) => counts.set(item.style, (counts.get(item.style) ?? 0) + 1));
      const ranked = [...counts].sort((left, right) => right[1] - left[1]);
      if (ranked.length < 2) continue;
      const secondCount = ranked[1]?.[1] ?? 0;
      const first = summaries[0];
      if (!first) continue;
      if (secondCount >= 2 || summaries.length <= 4) {
        const groups = ranked
          .map(
            ([style]) =>
              `${style}: ${classified
                .filter((item) => item.style === style)
                .map((item) => item.summary.sectionItemIndex)
                .join(', ')}`,
          )
          .join('; ');
        findings.push({
          issueId: 'mixed-link-name-styles-in-section',
          severity: 'Low',
          rowType: 'section',
          affectedDoormatIndexes: summaries.map((summary) => summary.index),
          sectionIndex,
          sectionTitle: first.sectionTitle,
          source: 'deterministic',
          include: true,
          evidenceParams: { groups },
        });
        continue;
      }
      if (ranked[0]?.[1] === secondCount) continue;
      const dominantStyle = ranked[0]?.[0] ?? '';
      const outliers = classified.filter((item) => item.style !== dominantStyle);
      if (outliers.length > 2) continue;
      outliers.forEach(({ summary, style }) => findings.push(this.localFinding(summary, 'inconsistent-link-name-style', 'Low', { dominantStyle, style })));
    }
    return findings;
  }

  private localFinding(summary: DoormatSummary, issueId: string, severity: DoormatSeverity, evidenceParams: Record<string, string | number>): DoormatFinding {
    return {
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
    };
  }

  private isVerifiedRedirect(requestedUrl: string, finalUrl: string): boolean {
    try {
      const requested = new URL(requestedUrl);
      const resolved = new URL(finalUrl);
      requested.hash = '';
      requested.search = '';
      resolved.hash = '';
      resolved.search = '';
      const approvedHost = resolved.hostname.toLowerCase() === 'www.canada.ca';
      return resolved.protocol === 'https:' && approvedHost && requested.toString() !== resolved.toString();
    } catch {
      return false;
    }
  }

  private comparablePageKey(rawPath: string, baseUrl?: string): string {
    if (!rawPath || rawPath.startsWith('#')) return '';
    try {
      const resolved = new URL(rawPath, baseUrl || 'https://www.canada.ca');
      return resolved.pathname
        .replace(/^\/content(?=\/)/, '')
        .replace(/\/index\.html$/i, '')
        .replace(/\.html$/i, '')
        .replace(/\/+$/, '')
        .toLowerCase();
    } catch {
      const normalized = rawPath
        .replace(/\\/g, '/')
        .replace(/^\/?content(?=\/)/, '')
        .replace(/\/index\.html$/i, '')
        .replace(/\.html$/i, '')
        .replace(/\/+$/, '');
      return normalized ? `/${normalized.replace(/^\/+/, '')}`.toLowerCase() : '';
    }
  }

  private getBodyContentLinkKeys(sourceHtml: string, pageUrl?: string): Set<string> {
    const document = this.doormatService.parseHtmlDocument(sourceHtml);
    const root = document?.querySelector('main');
    if (!root) return new Set();
    const clone = root.cloneNode(true) as HTMLElement;
    clone
      .querySelectorAll(
        '.gc-srvinfo, .gc-drmt, .mwsdoormat-links-container, .breadcrumb, .pagedetails, #wb-info, #wb-bc, #wb-lng, #wb-srch, #wb-sm, #wb-sec, .gc-followus, .followus, .social-media, .social-links',
      )
      .forEach((element) => element.remove());
    return new Set(
      Array.from(clone.querySelectorAll<HTMLAnchorElement>('a[href]'))
        .map((anchor) => this.comparablePageKey(anchor.getAttribute('href') ?? '', pageUrl))
        .filter(Boolean),
    );
  }

  private isInformationalTaskLink(text: string): boolean {
    if (/^(?:how|who|what|when|where|why)\b/i.test(text) || /\bhow to\b/i.test(text)) return true;
    const firstWord = text.match(/^[A-Za-z][A-Za-z'-]*/)?.[0] ?? '';
    return !!firstWord && /ing$/i.test(firstWord) && !new Set(['bring', 'swing']).has(firstWord.toLowerCase());
  }

  private buildDestinationAssessmentFindings(responseText: string, analysis: DoormatAnalysis, payload: Record<string, unknown>): DoormatFinding[] {
    const root = this.asRecord(this.parseJson(responseText));
    if (!root) return [];
    const modelDoormats = new Map<number, Record<string, unknown>>();
    for (const rawDoormat of this.asArray(root['doormats'])) {
      const doormat = this.asRecord(rawDoormat);
      const index = this.toPositiveInteger(doormat?.['doormat_index']);
      if (doormat && index) modelDoormats.set(index, doormat);
    }
    const payloadDoormats = new Map<number, Record<string, unknown>>();
    for (const rawDoormat of this.asArray(payload['doormats'])) {
      const doormat = this.asRecord(rawDoormat);
      const index = this.toPositiveInteger(doormat?.['doormatIndex']);
      if (doormat && index) payloadDoormats.set(index, doormat);
    }

    const findings: DoormatFinding[] = [];
    for (const summary of analysis.summaries) {
      const modelDoormat = modelDoormats.get(summary.index);
      const payloadDoormat = payloadDoormats.get(summary.index);
      const context = this.asRecord(payloadDoormat?.['destinationContext']);
      if (!modelDoormat || !context) continue;

      const relationship = this.cleanString(modelDoormat['destination_link_relationship']).toLowerCase();
      const relationshipBasis = this.cleanString(modelDoormat['destination_link_relationship_basis']).toLowerCase();
      const relationshipReason = this.cleanString(modelDoormat['destination_link_relationship_reason']);
      const destinationHeading = this.cleanString(context['pageHeading']);
      const destinationTitle = this.cleanString(context['pageTitle']);
      if (
        relationship === 'materially-different' &&
        relationshipBasis === 'conflicting-core-concept' &&
        relationshipReason &&
        (destinationHeading || destinationTitle) &&
        !this.hasEquivalentDestinationSurface(summary, destinationHeading, destinationTitle)
      ) {
        findings.push(
          this.materializeModelDerivedFinding(
            this.localFinding(summary, 'link-name-too-different-from-destination-title', 'Medium', {
              linkText: summary.linkText,
              destination: destinationHeading || destinationTitle,
              reason: relationshipReason,
            }),
          ),
        );
      }

      if (context['status'] !== 'available') continue;
      const assessment = this.asRecord(modelDoormat['destination_content_assessment']);
      if (!assessment) continue;
      const elements = this.asArray(context['elements'])
        .map((value) => this.asRecord(value))
        .filter((value): value is Record<string, unknown> => value !== null);
      const elementsById = new Map<string, Record<string, unknown>>();
      elements.forEach((element) => {
        const id = this.cleanString(element['id']);
        if (id) elementsById.set(id, element);
      });
      const importantIds = new Set(
        this.asArray(assessment['important_element_ids'])
          .map((value) => this.cleanString(value))
          .filter((id) => elementsById.has(id)),
      );
      const coveredIds = new Set(
        this.asArray(assessment['covered_element_ids'])
          .map((value) => this.cleanString(value))
          .filter((id) => elementsById.has(id)),
      );
      const missingElements = this.asArray(assessment['missing_important_element_ids'])
        .map((value) => this.cleanString(value))
        .filter((id, index, ids) => !!id && ids.indexOf(id) === index && importantIds.has(id) && !coveredIds.has(id))
        .map((id) => elementsById.get(id))
        .filter((element): element is Record<string, unknown> => !!element)
        .filter((element) => !this.isDestinationContentGapNoise(summary, element));
      if (!missingElements.length) continue;
      const evidence = missingElements
        .slice(0, 3)
        .map((element) => {
          const id = this.cleanString(element['id']);
          const text = this.cleanText(element['text']);
          const excerpt = text.length > 140 ? `${text.slice(0, 137).trimEnd()}...` : text;
          return `${id}: ${excerpt}`;
        })
        .join('; ');
      findings.push(this.materializeModelDerivedFinding(this.localFinding(summary, 'description-missing-needed-information', 'Medium', { elements: evidence })));
    }
    return findings;
  }

  private hasEquivalentDestinationSurface(summary: DoormatSummary, heading: string, title: string): boolean {
    const linkText = this.normalizeDestinationText(this.removeDoormatLabels(summary.linkText, summary.labels));
    if (!linkText) return false;
    return [heading, title]
      .map((value) => this.normalizeDestinationText(value))
      .filter(Boolean)
      .some((destination) => this.hasSubstantiveDestinationMatch(linkText, destination));
  }

  private hasSubstantiveDestinationMatch(linkText: string, destinationText: string): boolean {
    if (linkText === destinationText || ` ${destinationText} `.includes(` ${linkText} `) || ` ${linkText} `.includes(` ${destinationText} `)) return true;
    const linkTokens = this.meaningfulDestinationTokens(linkText);
    const destinationTokens = this.meaningfulDestinationTokens(destinationText);
    if (linkTokens.length < 2 || destinationTokens.length < 2) return false;
    const destinationSet = new Set(destinationTokens);
    const matchingCount = linkTokens.filter((token) => destinationSet.has(token)).length;
    return matchingCount >= 2 && matchingCount / Math.min(linkTokens.length, destinationTokens.length) >= 0.6;
  }

  private isDestinationContentGapNoise(summary: DoormatSummary, element: Record<string, unknown>): boolean {
    const type = this.cleanString(element['type']);
    const text = this.cleanText(element['text']);
    if (!text) return true;
    if (this.isLifecycleStatusAlreadyCovered(summary, text)) return true;
    if (this.isDestinationElementCovered(summary, type, text)) return true;
    if (type === 'intro' && this.isLifecycleStatusElement(text) && !this.hasDecisionCriticalText(text)) return true;
    if (type === 'h2') return this.isLifecycleStatusElement(text) || !this.hasDecisionCriticalText(text);
    if (type === 'doormat') return !this.hasDecisionCriticalText(text);
    return false;
  }

  private isDestinationElementCovered(summary: DoormatSummary, type: string, text: string): boolean {
    const doormatText = this.normalizeDestinationText([summary.linkText, summary.description, summary.rawItemText, ...summary.labels].join(' '));
    const elementText = this.normalizeDestinationText(text);
    if (!doormatText || !elementText) return false;
    if (type === 'h2') return this.isConceptCovered(elementText, doormatText) || this.isGenericEligibilityCovered(elementText, doormatText);
    if (type === 'doormat') return this.hasMeaningfulTokenCoverage(elementText, doormatText);
    return this.isIntroConceptCovered(elementText, doormatText) || this.hasMeaningfulTokenCoverage(elementText, doormatText);
  }

  private isIntroConceptCovered(elementText: string, doormatText: string): boolean {
    const coveredGroups = this.getCoveredConceptGroupCount(elementText, doormatText);
    return coveredGroups >= 2 || (coveredGroups >= 1 && this.hasConcept(elementText, 'program') && this.hasConcept(doormatText, 'program'));
  }

  private isConceptCovered(elementText: string, doormatText: string): boolean {
    return this.getCoveredConceptGroupCount(elementText, doormatText) > 0;
  }

  private isGenericEligibilityCovered(elementText: string, doormatText: string): boolean {
    if (!this.hasConcept(elementText, 'eligibility')) return false;
    const criteria = ['audience', 'age', 'disability', 'income', 'family-status'];
    return criteria.filter((group) => this.hasConcept(doormatText, group)).length >= 2;
  }

  private getCoveredConceptGroupCount(elementText: string, doormatText: string): number {
    const groups = ['eligibility', 'application', 'payment', 'amount', 'deadline', 'document', 'audience', 'program'];
    return groups.filter((group) => this.hasConcept(elementText, group) && this.hasConcept(doormatText, group)).length;
  }

  private hasConcept(value: string, group: string): boolean {
    return this.destinationConceptPatterns[group]?.test(value) ?? false;
  }

  private isLifecycleStatusAlreadyCovered(summary: DoormatSummary, elementText: string): boolean {
    return this.hasLifecycleStatusText(elementText) && this.hasLifecycleStatusText([summary.linkText, summary.description, summary.rawItemText, ...summary.labels].join(' '));
  }

  private isLifecycleStatusElement(value: string): boolean {
    const normalized = this.normalizeDestinationText(value);
    return this.lifecycleStatusElementPatterns.some((pattern) => pattern.test(normalized));
  }

  private hasLifecycleStatusText(value: string): boolean {
    const normalized = this.normalizeDestinationText(value);
    return this.lifecycleStatusTextPatterns.some((pattern) => pattern.test(normalized));
  }

  private hasDecisionCriticalText(value: string): boolean {
    const normalized = this.normalizeDestinationText(value);
    return /\b(?:eligibility|eligible|qualify|who can|who is eligible|apply|application|register|deadline|due date|required document|documents required|amount|payment amount|rates|before you start|admissibilite|admissible|qui peut|faire une demande|presenter une demande|demande|inscription|date limite|echeance|document requis|documents requis|montant|montant du paiement|taux|avant de commencer)\b/.test(
      normalized,
    );
  }

  private hasMeaningfulTokenCoverage(elementText: string, doormatText: string): boolean {
    const elementTokens = this.meaningfulDestinationTokens(elementText);
    if (elementTokens.length < 4) return false;
    const doormatTokens = new Set(this.meaningfulDestinationTokens(doormatText));
    const covered = elementTokens.filter((token) => doormatTokens.has(token)).length;
    return covered >= 3 && covered / elementTokens.length >= 0.3;
  }

  private meaningfulDestinationTokens(value: string): string[] {
    return [...new Set(value.split(/\s+/).filter((token) => token.length > 2 && !this.destinationStopWords.has(token)))];
  }

  private normalizeDestinationText(value: string): string {
    return value
      .replace(/\s*(?:[-|]\s*)?canada\.ca\s*$/i, '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[\u2018\u2019\u201b\u2032]/g, "'")
      .replace(/[^a-z0-9]+/gi, ' ')
      .trim()
      .toLowerCase();
  }

  private removeDoormatLabels(value: string, labels: string[]): string {
    let result = value;
    for (const label of labels) {
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      result = result.replace(new RegExp(escaped, 'gi'), ' ');
    }
    return result
      .replace(/\bstatus\s*:\s*[^.;|]+/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private materializeModelDerivedFinding(finding: DoormatFinding): DoormatFinding {
    const issueKey = getDoormatIssueI18nKey(finding.issueId);
    const evidenceKey = getDoormatEvidenceI18nKey(finding.issueId);
    const recommendationKey = getDoormatRecommendationI18nKey(finding.issueId);
    return {
      ...finding,
      issue: issueKey ? this.translate.instant(issueKey, undefined, 'en') : finding.issue,
      evidence: evidenceKey ? this.translate.instant(evidenceKey, finding.evidenceParams, 'en') : finding.evidence,
      recommendation: recommendationKey ? this.translate.instant(recommendationKey, undefined, 'en') : finding.recommendation,
      source: 'model-derived',
    };
  }

  private parseModelFindings(responseText: string, analysis: DoormatAnalysis, taxonomy: DoormatTaxonomy, payload: Record<string, unknown>, contentGapIndexes: Set<number>): DoormatFinding[] {
    const parsed = this.parseJson(responseText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    const root = parsed as Record<string, unknown>;
    const taxonomyById = new Map((taxonomy.issue_categories ?? []).map((category) => [this.cleanString(category.id), category] as const).filter(([id]) => !!id));
    const findings: DoormatFinding[] = [];
    const destinationElements = this.getDestinationElements(payload);
    const destinationSurfaces = this.getDestinationSurfaces(payload);

    for (const rawIssue of this.asArray(root['section_issues'])) {
      const issue = this.asRecord(rawIssue);
      if (!issue) continue;
      const sectionIndex = this.toPositiveInteger(issue['section_index']);
      if (!sectionIndex) continue;
      const sectionSummaries = analysis.summaries.filter((summary) => summary.sectionIndex === sectionIndex);
      const finding = this.toFinding(
        issue,
        taxonomyById,
        sectionSummaries[0],
        undefined,
        sectionSummaries.map((summary) => summary.index),
        destinationElements,
        destinationSurfaces,
      );
      if (finding) findings.push(finding);
    }

    for (const rawDoormat of this.asArray(root['doormats'])) {
      const doormat = this.asRecord(rawDoormat);
      if (!doormat) continue;
      const doormatIndex = this.toPositiveInteger(doormat['doormat_index']);
      const summary = analysis.summaries.find((item) => item.index === doormatIndex);
      if (!summary) continue;
      for (const rawIssue of this.asArray(doormat['issues'])) {
        const issue = this.asRecord(rawIssue);
        if (!issue) continue;
        if (this.cleanString(issue['issue_category']) === 'description-lacks-clarity' && contentGapIndexes.has(summary.index)) continue;
        const finding = this.toFinding(issue, taxonomyById, summary, summary.index, [summary.index], destinationElements, destinationSurfaces);
        if (finding) findings.push(finding);
      }
    }
    return findings;
  }

  private validateModelResponse(responseText: string, analysis: DoormatAnalysis, taxonomy: DoormatTaxonomy): DoormatResponseValidation {
    const errors: string[] = [];
    const parsed = this.parseJson(responseText);
    const root = this.asRecord(parsed);
    if (!root) return { valid: false, errors: ['The response is not a JSON object.'] };
    if (!Array.isArray(root['section_issues'])) errors.push('section_issues must be an array.');
    if (!Array.isArray(root['doormats'])) errors.push('doormats must be an array.');
    if (errors.length) return { valid: false, errors };

    const taxonomyIds = new Set((taxonomy.issue_categories ?? []).map((category) => this.cleanString(category.id)).filter(Boolean));
    const requiredDecisionIds = this.getRequiredDecisionIds(taxonomy);
    const allowedDecisionIds = new Set([...requiredDecisionIds, 'description-incorrect-style', 'inconsistent-description-style']);
    const allowedLinkStyles = new Set(['topic', 'product-or-service', 'action', 'audience-group', 'mixed-or-unclear']);
    const allowedRelationships = new Set(['equivalent', 'narrower-but-accurate', 'broader-but-accurate', 'materially-different', 'unavailable']);
    const allowedRelationshipBases = new Set([
      'literal-match',
      'phrase-containment',
      'grammatical-variant',
      'synonym-or-paraphrase',
      'acronym-or-program-term',
      'compatible-scope',
      'conflicting-core-concept',
      'unavailable',
    ]);
    const expectedIndexes = new Set(analysis.summaries.map((summary) => summary.index));
    const seenIndexes = new Set<number>();

    for (const rawDoormat of this.asArray(root['doormats'])) {
      const doormat = this.asRecord(rawDoormat);
      if (!doormat) {
        errors.push('Every doormats item must be an object.');
        continue;
      }
      const doormatIndex = this.toPositiveInteger(doormat['doormat_index']);
      if (!doormatIndex || !expectedIndexes.has(doormatIndex)) {
        errors.push(`Unexpected or missing doormat_index: ${String(doormat['doormat_index'] ?? '')}.`);
        continue;
      }
      if (seenIndexes.has(doormatIndex)) errors.push(`Doormat ${doormatIndex} appears more than once.`);
      seenIndexes.add(doormatIndex);
      const expectedSummary = analysis.summaries.find((summary) => summary.index === doormatIndex);

      for (const field of [
        'link_text',
        'href',
        'description',
        'detected_link_text_style',
        'destination_link_relationship',
        'destination_link_relationship_basis',
        'destination_link_relationship_reason',
      ]) {
        if (typeof doormat[field] !== 'string') errors.push(`Doormat ${doormatIndex} is missing ${field}.`);
      }
      if (expectedSummary) {
        if (doormat['link_text'] !== expectedSummary.linkText) errors.push(`Doormat ${doormatIndex} changed link_text.`);
        if (doormat['href'] !== expectedSummary.href) errors.push(`Doormat ${doormatIndex} changed href.`);
        if (doormat['description'] !== expectedSummary.description) errors.push(`Doormat ${doormatIndex} changed description.`);
      }
      if (!allowedLinkStyles.has(this.cleanString(doormat['detected_link_text_style']).toLowerCase())) errors.push(`Doormat ${doormatIndex} has an invalid detected_link_text_style.`);
      if (!allowedRelationships.has(this.cleanString(doormat['destination_link_relationship']).toLowerCase())) errors.push(`Doormat ${doormatIndex} has an invalid destination_link_relationship.`);
      if (!allowedRelationshipBases.has(this.cleanString(doormat['destination_link_relationship_basis']).toLowerCase()))
        errors.push(`Doormat ${doormatIndex} has an invalid destination_link_relationship_basis.`);
      if (typeof doormat['description_rewrite_guidance'] !== 'string' && typeof doormat['detected_description_style'] !== 'string') {
        errors.push(`Doormat ${doormatIndex} is missing description rewrite guidance or description style.`);
      }
      const contentAssessment = this.asRecord(doormat['destination_content_assessment']);
      if (!contentAssessment) {
        errors.push(`Doormat ${doormatIndex} is missing destination_content_assessment.`);
      } else {
        for (const field of ['important_element_ids', 'covered_element_ids', 'missing_important_element_ids']) {
          if (!Array.isArray(contentAssessment[field])) errors.push(`Doormat ${doormatIndex} destination_content_assessment is missing ${field}.`);
        }
        const importantIds = new Set(
          this.asArray(contentAssessment['important_element_ids'])
            .map((value) => this.cleanString(value))
            .filter(Boolean),
        );
        const coveredIds = new Set(
          this.asArray(contentAssessment['covered_element_ids'])
            .map((value) => this.cleanString(value))
            .filter(Boolean),
        );
        for (const id of this.asArray(contentAssessment['missing_important_element_ids'])
          .map((value) => this.cleanString(value))
          .filter(Boolean)) {
          if (!importantIds.has(id) || coveredIds.has(id)) errors.push(`Doormat ${doormatIndex} has an invalid missing destination element: ${id}.`);
        }
      }

      const decisions = this.asArray(doormat['issue_decisions']);
      const decisionIds = new Set<string>();
      for (const rawDecision of decisions) {
        const decision = this.asRecord(rawDecision);
        if (!decision) {
          errors.push(`Doormat ${doormatIndex} contains an invalid issue decision.`);
          continue;
        }
        const issueId = this.cleanString(decision['issue_id']);
        if (!allowedDecisionIds.has(issueId)) errors.push(`Doormat ${doormatIndex} contains an unknown issue decision: ${issueId || '(empty)'}.`);
        if (decisionIds.has(issueId)) errors.push(`Doormat ${doormatIndex} contains duplicate ${issueId} issue decisions.`);
        decisionIds.add(issueId);
        if (!new Set(['applies', 'does_not_apply', 'not_applicable']).has(this.cleanString(decision['decision']))) errors.push(`Doormat ${doormatIndex} has an invalid ${issueId} decision value.`);
        if (!this.cleanString(decision['reason'])) errors.push(`Doormat ${doormatIndex} has no reason for the ${issueId} decision.`);
      }
      for (const requiredId of requiredDecisionIds) {
        if (!decisionIds.has(requiredId)) errors.push(`Doormat ${doormatIndex} is missing the ${requiredId} issue decision.`);
      }
      if (!Array.isArray(doormat['issues'])) {
        errors.push(`Doormat ${doormatIndex} issues must be an array.`);
      } else {
        this.validateIssues(this.asArray(doormat['issues']), taxonomyIds, `Doormat ${doormatIndex}`, errors);
      }
    }

    for (const expectedIndex of expectedIndexes) {
      if (!seenIndexes.has(expectedIndex)) errors.push(`Doormat ${expectedIndex} is missing from the response.`);
    }

    for (const rawIssue of this.asArray(root['section_issues'])) {
      const issue = this.asRecord(rawIssue);
      if (!issue) {
        errors.push('Every section_issues item must be an object.');
        continue;
      }
      const sectionIndex = this.toPositiveInteger(issue['section_index']);
      if (!sectionIndex || !analysis.summaries.some((summary) => summary.sectionIndex === sectionIndex)) errors.push(`Invalid section_index: ${String(issue['section_index'] ?? '')}.`);
    }
    this.validateIssues(this.asArray(root['section_issues']), taxonomyIds, 'Section issue', errors);

    return { valid: errors.length === 0, errors: [...new Set(errors)].slice(0, 80) };
  }

  private sanitizeLocallyOwnedIssues(responseText: string, taxonomy: DoormatTaxonomy): string {
    const root = this.asRecord(this.parseJson(responseText));
    if (!root) return responseText;

    const locallyOwnedAliases = new Set<string>();
    for (const issueId of LOCALLY_DERIVED_ISSUE_IDS) locallyOwnedAliases.add(this.normalizeIssueCategoryKey(issueId));
    for (const category of taxonomy.issue_categories ?? []) {
      const issueId = this.cleanString(category.id);
      if (!LOCALLY_DERIVED_ISSUE_IDS.has(issueId)) continue;
      locallyOwnedAliases.add(this.normalizeIssueCategoryKey(issueId));
      locallyOwnedAliases.add(this.normalizeIssueCategoryKey(category.label));
    }

    let removedCount = 0;
    const retainModelOwnedIssues = (issues: unknown[]): unknown[] =>
      issues.filter((rawIssue) => {
        const issue = this.asRecord(rawIssue);
        if (!issue) return true;
        const categoryKey = this.normalizeIssueCategoryKey(issue['issue_category']);
        const remove = !!categoryKey && locallyOwnedAliases.has(categoryKey);
        if (remove) removedCount += 1;
        return !remove;
      });

    if (Array.isArray(root['section_issues'])) {
      root['section_issues'] = retainModelOwnedIssues(root['section_issues']);
    }
    if (Array.isArray(root['doormats'])) {
      for (const rawDoormat of root['doormats']) {
        const doormat = this.asRecord(rawDoormat);
        if (doormat && Array.isArray(doormat['issues'])) {
          doormat['issues'] = retainModelOwnedIssues(doormat['issues']);
        }
      }
    }

    if (!removedCount) return responseText;
    console.info('[Doormat analysis] Ignored model-returned issues owned by deterministic analysis.', { removedCount });
    return JSON.stringify(root);
  }

  private normalizeIssueCategoryKey(value: unknown): string {
    return this.cleanString(value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '');
  }

  private validateIssues(issues: unknown[], taxonomyIds: Set<string>, location: string, errors: string[]): void {
    for (const rawIssue of issues) {
      const issue = this.asRecord(rawIssue);
      if (!issue) {
        errors.push(`${location} contains a non-object issue.`);
        continue;
      }
      const issueId = this.cleanString(issue['issue_category']);
      if (!issueId || !taxonomyIds.has(issueId)) errors.push(`${location} uses an unknown issue category: ${issueId || '(empty)'}.`);
      if (!this.cleanString(issue['description'])) errors.push(`${location} ${issueId || 'issue'} is missing a description.`);
      if (!this.cleanString(issue['evidence'])) errors.push(`${location} ${issueId || 'issue'} is missing evidence.`);
      if (!this.cleanString(issue['recommendation'])) errors.push(`${location} ${issueId || 'issue'} is missing a recommendation.`);
      if (!this.normalizeSeverity(issue['severity'])) errors.push(`${location} ${issueId || 'issue'} has an invalid severity.`);
    }
  }

  private getRequiredDecisionIds(taxonomy: DoormatTaxonomy): string[] {
    return this.asArray(taxonomy.required_per_doormat_issue_decisions?.issue_ids)
      .map((value) => this.cleanString(value))
      .filter(Boolean);
  }

  private toFinding(
    issue: Record<string, unknown>,
    taxonomyById: Map<string, DoormatTaxonomyCategory>,
    summary: DoormatSummary | undefined,
    doormatIndex: number | undefined,
    affectedDoormatIndexes: number[],
    destinationElements: Map<number, Map<string, string>>,
    destinationSurfaces: Map<number, { title: string; heading: string }>,
  ): DoormatFinding | null {
    const issueId = this.cleanString(issue['issue_category']);
    const taxonomy = taxonomyById.get(issueId);
    if (!issueId || !taxonomy || LOCALLY_DERIVED_ISSUE_IDS.has(issueId) || !this.isReportableModelIssue(issueId, issue, summary, destinationSurfaces.get(doormatIndex ?? 0))) return null;
    const severity = this.normalizeSeverity(issue['severity'] ?? taxonomy.severity);
    if (!severity) return null;
    return {
      issueId,
      severity,
      rowType: doormatIndex ? 'doormat' : 'section',
      doormatIndex,
      affectedDoormatIndexes,
      sectionIndex: summary?.sectionIndex ?? 0,
      sectionTitle: summary?.sectionTitle ?? '',
      issue: this.cleanString(taxonomy.label) || issueId,
      evidence: this.expandDestinationEvidence(this.cleanString(issue['evidence']) || this.cleanString(issue['description']), doormatIndex, destinationElements),
      recommendation: this.cleanString(issue['recommendation']) || this.cleanString(taxonomy.recommendation),
      source: 'model',
      include: typeof issue['include'] === 'boolean' ? issue['include'] : true,
    };
  }

  private getDestinationElements(payload: Record<string, unknown>): Map<number, Map<string, string>> {
    const result = new Map<number, Map<string, string>>();
    for (const rawDoormat of this.asArray(payload['doormats'])) {
      const doormat = this.asRecord(rawDoormat);
      const index = this.toPositiveInteger(doormat?.['doormatIndex']);
      const context = this.asRecord(doormat?.['destinationContext']);
      if (!index || !context) continue;
      const elements = new Map<string, string>();
      for (const rawElement of this.asArray(context['elements'])) {
        const element = this.asRecord(rawElement);
        const id = this.cleanString(element?.['id']);
        const text = this.cleanString(element?.['text']);
        if (id && text) elements.set(id, text);
      }
      result.set(index, elements);
    }
    return result;
  }

  private getDestinationSurfaces(payload: Record<string, unknown>): Map<number, { title: string; heading: string }> {
    const result = new Map<number, { title: string; heading: string }>();
    for (const rawDoormat of this.asArray(payload['doormats'])) {
      const doormat = this.asRecord(rawDoormat);
      const index = this.toPositiveInteger(doormat?.['doormatIndex']);
      if (!index) continue;
      result.set(index, {
        title: this.cleanString(doormat?.['destinationPageTitle']),
        heading: this.cleanString(doormat?.['destinationPageHeading']),
      });
    }
    return result;
  }

  private isReportableModelIssue(issueId: string, issue: Record<string, unknown>, summary: DoormatSummary | undefined, destination?: { title: string; heading: string }): boolean {
    const details = this.asRecord(issue['evidence_details']);
    if (issueId === 'description-lacks-clarity') {
      const phrase = this.cleanText(details?.['unclear_phrase']);
      const explanation = this.cleanText(details?.['ambiguity_explanation']);
      return !!summary?.description && !!phrase && !!explanation && summary.description.toLowerCase().includes(phrase.toLowerCase());
    }
    if (issueId === 'description-list-punctuation-ambiguity') {
      const span = this.cleanText(details?.['ambiguous_span']);
      const firstReading = this.cleanText(details?.['first_possible_reading']);
      const secondReading = this.cleanText(details?.['second_possible_reading']);
      return (
        !!summary?.description &&
        !!span &&
        !!firstReading &&
        !!secondReading &&
        firstReading.toLowerCase() !== secondReading.toLowerCase() &&
        summary.description.toLowerCase().includes(span.toLowerCase())
      );
    }
    if (issueId === 'misdirected-link' && summary && destination && this.hasEquivalentDestinationSurface(summary, destination.heading, destination.title)) return false;
    if ((issueId === 'enhancement-label-not-needed' || issueId === 'description-lacks-clarity') && summary) {
      const visible = [summary.linkText, summary.description, summary.rawItemText, ...summary.labels].join(' ');
      const issueText = [issue['description'], issue['evidence'], issue['recommendation'], JSON.stringify(details ?? {})].join(' ');
      const lifecycle =
        /\b(?:closed|archived|inactive|expired|ended|replaced|formerly|no longer available|new|updated|ferme|archive|expire|termine|remplace|anciennement|plus disponible|nouveau|nouvelle|mis a jour)\b/i;
      if (lifecycle.test(visible) && lifecycle.test(issueText) && /\b(?:destination|title|h1|heading|label|status)\b/i.test(issueText)) return false;
    }
    return true;
  }

  private expandDestinationEvidence(evidence: string, doormatIndex: number | undefined, destinationElements: Map<number, Map<string, string>>): string {
    if (!evidence || !doormatIndex) return evidence;
    const elements = destinationElements.get(doormatIndex);
    if (!elements?.size) return evidence;
    return evidence.replace(/\b(?:intro|h2|doormat)-[1-9][0-9]*\b/g, (id) => {
      const text = elements.get(id);
      if (!text) return id;
      const excerpt = text.length > 160 ? `${text.slice(0, 157)}…` : text;
      return `${id} (“${excerpt}”)`;
    });
  }

  private mergeFindings(deterministic: DoormatFinding[], model: DoormatFinding[]): DoormatFinding[] {
    const merged = [...deterministic];
    const identities = new Set(merged.map((finding) => this.findingIdentity(finding)));
    for (const finding of model) {
      const identity = this.findingIdentity(finding);
      if (identities.has(identity)) continue;
      identities.add(identity);
      merged.push(finding);
    }
    return merged;
  }

  private findingIdentity(finding: DoormatFinding): string {
    return `${finding.rowType}|${finding.sectionIndex}|${finding.doormatIndex ?? ''}|${finding.issueId}`;
  }

  private resolveDestinationUrl(href: string, pageUrl?: string): string | null {
    if (!href || href.startsWith('#')) return null;
    try {
      const resolved = new URL(href, pageUrl || 'https://www.canada.ca');
      return resolved.protocol === 'https:' || resolved.protocol === 'http:' ? resolved.toString() : null;
    } catch {
      return null;
    }
  }

  private storeAnalysis(sourceHtml: string, pagePath: string, issues: DoormatFinding[], model?: string, usedLocalFallback = false): DoormatIssuesReport {
    const report: DoormatIssuesReport = {
      validationVersion: DOORMAT_ANALYSIS_VERSION,
      usedLocalFallback,
      analyzedHtmlHash: hashString(sourceHtml),
      analyzedAt: new Date().toISOString(),
      model,
      issues: this.cloneFindings(issues).map((issue, index) => ({ ...issue, translationId: String(index + 1) })),
    };
    if (!this.projectState.setDoormatIssuesReport(pagePath, report)) throw new Error(this.translate.instant('problems.doormats.saveError'));
    return report;
  }

  private async persistProject(): Promise<void> {
    if (!(await this.projectState.saveProject())) {
      throw new Error(this.translate.instant('problems.doormats.saveError'));
    }
  }

  private requestFrenchTranslation(pagePath: string, report: DoormatIssuesReport, translationRunId: number): void {
    const items = report.issues
      .filter((issue) => issue.source !== 'deterministic' && !!issue.translationId)
      .map((issue) => ({
        translation_id: issue.translationId!,
        issue: this.cleanString(issue.issue),
        evidence: this.cleanString(issue.evidence),
        recommendation: this.cleanString(issue.recommendation),
      }));
    if (!items.length) {
      this.setFrenchTranslationStatus(pagePath, translationRunId, 'complete');
      return;
    }

    this.setFrenchTranslationStatus(pagePath, translationRunId, 'pending');
    void this.translateFrenchIssues(pagePath, report, items, translationRunId).catch((error: unknown) => {
      console.warn('Unable to translate doormat issues into French.', error);
      this.setFrenchTranslationStatus(pagePath, translationRunId, 'failed');
    });
  }

  private async translateFrenchIssues(
    pagePath: string,
    report: DoormatIssuesReport,
    items: { translation_id: string; issue: string; evidence: string; recommendation: string }[],
    translationRunId: number,
  ): Promise<void> {
    const translationPrompt = [
      'Translate only the issue, evidence, and recommendation values in the supplied JSON from English into Canadian French.',
      'Return only valid JSON with this exact shape: {"items":[{"translation_id":"1","issue":"...","evidence":"...","recommendation":"..."}]}.',
      'Preserve every translation_id exactly. Do not add, remove, combine, split, or reorder items.',
      'Preserve HTML, URLs, code, placeholders, CSS classes, ARIA attributes, identifiers, and quoted source text exactly.',
    ].join(' ');
    const response = await this.openRouter.sendMessages(this.buildMessages(translationPrompt, JSON.stringify({ target_language: 'fr-CA', items })), AI_ALERT_TRANSLATION_MODEL, 0);
    const translatedIssues = this.parseFrenchTranslations(response.choices?.[0]?.message?.content ?? '', items);
    if (translatedIssues.length !== items.length || this.translationRunIds.get(pagePath) !== translationRunId) {
      this.setFrenchTranslationStatus(pagePath, translationRunId, 'failed');
      return;
    }

    const current = this.projectState.getDoormatIssuesReport(pagePath);
    if (!current || current.analyzedAt !== report.analyzedAt || current.analyzedHtmlHash !== report.analyzedHtmlHash) {
      this.setFrenchTranslationStatus(pagePath, translationRunId, 'failed');
      return;
    }
    this.projectState.setDoormatIssuesReport(pagePath, {
      ...current,
      translations: {
        ...current.translations,
        fr: {
          translatedAt: new Date().toISOString(),
          model: response.model ?? AI_ALERT_TRANSLATION_MODEL,
          issues: translatedIssues,
        },
      },
    });
    await this.persistProject();
    this.setFrenchTranslationStatus(pagePath, translationRunId, 'complete');
  }

  private parseFrenchTranslations(responseText: string, expectedItems: { translation_id: string; issue: string; evidence: string; recommendation: string }[]): DoormatIssueTranslationData[] {
    const root = this.asRecord(this.parseJson(responseText));
    const expectedById = new Map(expectedItems.map((item) => [item.translation_id, item]));
    const seen = new Set<string>();
    const translations: DoormatIssueTranslationData[] = [];
    for (const rawItem of this.asArray(root?.['items'])) {
      const item = this.asRecord(rawItem);
      const translationId = this.cleanString(item?.['translation_id']);
      const expected = expectedById.get(translationId);
      if (!item || !expected || seen.has(translationId)) continue;
      const issue = this.cleanString(item['issue']);
      const evidence = this.cleanString(item['evidence']);
      const recommendation = this.cleanString(item['recommendation']);
      if (!issue || !evidence || !recommendation) continue;
      if (
        !this.preservesProtectedTokens(expected.issue, issue) ||
        !this.preservesProtectedTokens(expected.evidence, evidence) ||
        !this.preservesProtectedTokens(expected.recommendation, recommendation)
      )
        continue;
      seen.add(translationId);
      translations.push({ translationId, issue, evidence, recommendation });
    }
    return translations;
  }

  private setFrenchTranslationStatus(pagePath: string, runId: number, status: DoormatFrenchTranslationStatus): void {
    if (this.translationRunIds.get(pagePath) !== runId) return;
    this.frenchTranslationStates.update((states) => ({ ...states, [pagePath]: { runId, status } }));
  }

  private preservesProtectedTokens(source: string, translation: string): boolean {
    const protectedTokens = source.match(/<\/?[^>]+>|https?:\/\/[^\s"'<>]+|\{\{[^}]+\}\}|`[^`]+`|\b(?:aria|wb)-[a-z0-9_-]+\b|\b(?:intro|h2|doormat)-[1-9][0-9]*\b/gi) ?? [];
    return protectedTokens.every((token) => translation.includes(token));
  }

  private parseJson(value: string): unknown | null {
    const stripped = value
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    try {
      return JSON.parse(stripped);
    } catch {
      const objectMatch = stripped.match(/\{[\s\S]*\}/);
      if (!objectMatch) return null;
      try {
        return JSON.parse(objectMatch[0]);
      } catch {
        return null;
      }
    }
  }

  private normalizeSeverity(value: unknown): DoormatSeverity | null {
    const normalized = this.cleanString(value).toLowerCase();
    if (normalized === 'high') return 'High';
    if (normalized === 'medium') return 'Medium';
    if (normalized === 'low') return 'Low';
    return null;
  }

  private asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  }

  private asArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
  }

  private toPositiveInteger(value: unknown): number | null {
    const number = Number(value);
    return Number.isInteger(number) && number > 0 ? number : null;
  }

  private cleanString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
  }

  private cleanText(value: unknown): string {
    return this.cleanString(value).replace(/\s+/g, ' ');
  }

  private cloneFindings(findings: DoormatFinding[]): DoormatFinding[] {
    return findings.map((finding) => ({
      ...finding,
      affectedDoormatIndexes: [...finding.affectedDoormatIndexes],
      evidenceItems: finding.evidenceItems?.map((item) => ({ ...item, metricParts: item.metricParts.map((part) => ({ ...part })) })),
    }));
  }
}
