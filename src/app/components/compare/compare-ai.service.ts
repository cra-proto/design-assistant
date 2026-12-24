import { inject, Injectable, signal } from '@angular/core';
import { isActive, Router } from '@angular/router';

import { TranslateService } from '@ngx-translate/core';

import { MessageService } from 'primeng/api';

import { OpenRouterService } from '../../services/ai/openrouter.service';
import { htmlProcessingResult } from '../../services/html-normalization.service';
import { ProjectCacheService } from '../../services/project-cache.service';
import { ProjectStateService } from '../../services/project-state.service';
import { CompareService } from '../../views/tasks/compare-versions/compare-versions.service';
import { AlertRewriteOrchestratorService } from './compare-problems/design-components/alerts/alert-rewrite-orchestrator.service';
import { AlertService } from './compare-problems/design-components/alerts/alert.service';
import { DoormatAnalysisService } from './compare-problems/design-components/doormats/doormat-analysis.service';
import { DoormatRewriteOrchestratorService } from './compare-problems/design-components/doormats/doormat-rewrite-orchestrator.service';

import { getPromptTaskText } from '../../common/prompts/_prompt.util';
import { hashString } from '../../utilities/html/hash.util';
import { generateUrl } from '../../utilities/html/link.util';

import { AidaLinks } from '../../common/aidaLinks.config';

import { DoormatIssueData } from '../../common/data.model';
import { PagePromptKey } from '../../common/prompts/_prompt.enum';

import { PagePrompts } from '../../common/prompts/page.prompts';

export type TargetTense = 'past' | 'present' | 'future';
type StaleDoormatChoice = 'selected' | 'refresh';

@Injectable({
  providedIn: 'root',
})
export class CompareAiService {
  private readonly router = inject(Router);
  private readonly messageService = inject(MessageService);
  private readonly translate = inject(TranslateService);
  private readonly projectState = inject(ProjectStateService);
  private readonly projectCache = inject(ProjectCacheService);
  private readonly compareService = inject(CompareService);
  private readonly openRouterService = inject(OpenRouterService);
  private readonly alertService = inject(AlertService);
  private readonly alertRewriteOrchestrator = inject(AlertRewriteOrchestratorService);
  private readonly doormatAnalysis = inject(DoormatAnalysisService);
  private readonly doormatRewriteOrchestrator = inject(DoormatRewriteOrchestratorService);

  public readonly userDefinedPrompt = signal<string>('');
  private readonly staleDoormatRequest = signal<{ path: string; canUseSelections: boolean; drafts: { path: string; html: string }[] } | null>(null);
  public readonly staleDoormatWarning = this.staleDoormatRequest.asReadonly();

  public dismissStaleDoormatWarning(): void {
    this.staleDoormatRequest.set(null);
  }

  public async continueDoormatRewrite(choice: StaleDoormatChoice): Promise<void> {
    const request = this.staleDoormatWarning();
    this.dismissStaleDoormatWarning();
    if (
      !request ||
      request.path !== this.compareService.selectedPage() ||
      this.compareService.selectedPrompt() !== 'Doormats' ||
      this.compareService.hasChanges() ||
      (choice === 'selected' && !request.canUseSelections)
    )
      return;
    const sameDrafts = request.drafts.every(({ path, html }) => (path === request.path ? this.compareService.modifiedHtml()?.html : this.projectCache.getPageEdit(path)?.modifiedHtml.html) === html);
    await this.sendToAI(sameDrafts ? choice : undefined);
  }

  public async sendToAI(staleChoice?: StaleDoormatChoice) {
    //Snapshot of current before & after version
    const initialBefore = this.compareService.originalHtml();
    const initialAfter = this.compareService.modifiedHtml();
    if (!initialBefore || !initialAfter) return;

    //Set AI job cache
    const pagePath = this.compareService.selectedPage();
    const previousStatus = this.projectCache.getAiJobStatus(pagePath);
    if (!pagePath || previousStatus === 'pending' || this.staleDoormatWarning()) return;
    const promptKey = this.compareService.selectedPrompt();
    if (promptKey === 'Doormats' && this.projectCache.getPageEdit(pagePath)?.doormatReviewSourceHash) {
      this.messageService.add({ severity: 'warn', summary: this.translate.instant('doormatRewrite.finishReview') });
      return;
    }
    this.projectCache.setAiJobStatus(pagePath, 'pending');

    //Build prompt
    const selectedTense = this.compareService.selectedTense();
    const basePrompt = PagePrompts[PagePromptKey[promptKey]];
    const prompt =
      promptKey === 'Tense'
        ? {
            ...basePrompt,
            task: getPromptTaskText(basePrompt.task).replace('{{TARGET_TENSE}}', selectedTense),
          }
        : promptKey === 'User'
          ? {
              ...basePrompt,
              task: this.userDefinedPrompt(),
            }
          : basePrompt;

    // Call OpenRouter
    try {
      let response: string;
      let fallbackCount = 0;
      let frozenDoormatIndexes: number[] = [];
      let unchangedDoormatIndexes: number[] = [];
      let filledPairedPlaceholders = false;
      let doormatReviewSourceHash: string | null = null;
      if (promptKey === 'AlertRewrite') {
        // Get response using alert recommendations
        ({ response, fallbackCount } = await this.generateAlertPromptResponse(pagePath, initialAfter));
      } else if (promptKey === 'Doormats') {
        const paired = await this.generatePairedDoormatResponse(pagePath, initialAfter, staleChoice);
        if (paired === undefined) {
          this.restoreJobStatus(pagePath, previousStatus);
          return;
        }
        if (paired) {
          response = paired.response;
          filledPairedPlaceholders = paired.placeholdersFilled;
          doormatReviewSourceHash = paired.reviewSourceHash;
        } else {
          const single = await this.generateDoormatPromptResponse(pagePath, initialAfter, staleChoice);
          if (!single) {
            this.restoreJobStatus(pagePath, previousStatus);
            return;
          }
          ({ response, frozenDoormatIndexes, unchangedDoormatIndexes } = single);
          if (response !== initialAfter.html) doormatReviewSourceHash = hashString(initialAfter.html);
        }
      } else {
        // Get response
        response = await this.openRouterService.getTextFromAI(prompt, JSON.stringify(initialAfter.html), this.compareService.selectedModel()); // note: this can take up to 5 min
      }

      // Cached versions (or snapshot if no cached version available)
      const cached = this.projectCache.getPageEdit(pagePath);
      const latestBefore = cached?.originalHtml ?? initialBefore;
      const latestAfter = cached?.modifiedHtml ?? initialAfter;

      // Set cache with latest before version and AI response merged into after version
      const newAfter = { ...latestAfter, html: response, edited: true };
      this.projectCache.updatePageEdit(pagePath, latestBefore, latestAfter, latestBefore, newAfter, doormatReviewSourceHash);

      const isEditActive = isActive(AidaLinks.ProjectEdit, this.router);

      // Update the diff if the user is still on the same page AND on the AI edit version
      if (this.compareService.selectedPage() === pagePath && isEditActive()) {
        const updated = this.projectCache.getPageEdit(pagePath);
        if (updated) {
          this.compareService.originalHtml.set(updated.originalHtml);
          this.compareService.modifiedHtml.set(updated.modifiedHtml);
        }
      }
      this.projectCache.setAiJobStatus(pagePath, 'done');
      this.messageService.add({
        severity: 'success',
        summary: this.translate.instant('aiJob.done.summary'),
        detail: filledPairedPlaceholders ? this.translate.instant('doormatRewrite.pairedPlaceholdersFilled') : this.translate.instant('aiJob.done.detail', { page: this.getPageLabel(pagePath) }),
        life: 5000,
      });
      this.setAdditionalMessages(fallbackCount, frozenDoormatIndexes, unchangedDoormatIndexes);
    } catch (error) {
      console.warn(`AI call failed`, error);
      this.projectCache.setAiJobStatus(pagePath, 'error');
      this.messageService.add({
        severity: 'error',
        summary: this.translate.instant('aiJob.error.summary'),
        detail: this.translate.instant('aiJob.error.detail', { page: this.getPageLabel(pagePath) }),
        sticky: true,
      });
      return;
    }
  }

  private restoreJobStatus(path: string, status: ReturnType<ProjectCacheService['getAiJobStatus']>): void {
    if (status) this.projectCache.setAiJobStatus(path, status);
    else this.projectCache.clearAiJobStatus(path);
  }

  private retainedDoormatSelections(activePath: string, drafts: { path: string; html: string; url?: string }[], choice?: StaleDoormatChoice): Map<string, DoormatIssueData[]> | null | undefined {
    const reports = drafts.map((draft) => ({ ...draft, report: this.doormatAnalysis.getRetainedAnalysis(draft.html, draft.path) }));
    if (choice === 'refresh' || reports.some(({ report }) => !report)) return undefined;
    const current = reports.every(({ html, report }, index) => {
      if (reports.length === 1) return report?.isCurrent;
      return report?.analyzedHtmlHash === hashString(html) && report.analyzedCounterpartHtmlHash === hashString(reports[1 - index].html);
    });
    if (current) return new Map(reports.map(({ path, report }) => [path, report!.issues]));

    const selections = reports.map(({ path, html, url, report }) => [path, this.doormatAnalysis.getIssuesForSavedRewrite(html, report!, url)] as const);
    const canUseSelections = selections.every(([, issues]) => issues !== null);
    if (choice === 'selected' && canUseSelections) return new Map(selections.map(([path, issues]) => [path, issues!]));
    this.staleDoormatRequest.set({ path: activePath, canUseSelections, drafts: drafts.map(({ path, html }) => ({ path, html })) });
    return null;
  }

  /** Get page label for toast messages */
  private getPageLabel(path: string): string {
    const lang = this.projectCache.uiLang();
    const tree = this.projectState.getProjectTree();
    const node = this.projectState.findNodeByPath(tree, path, lang);
    return node?.data?.prototype?.[lang]?.h1 || path;
  }

  /** Adjust alert rewrites using results of alert recommendations prompt */
  private async generateAlertPromptResponse(pagePath: string, initialAfter: htmlProcessingResult): Promise<{ response: string; fallbackCount: number }> {
    const selectedPageLanguage = this.projectCache.selectedLang();
    if (this.alertService.getRetainedAnalysis(initialAfter.html, pagePath) === null) {
      await this.alertService.analyze(initialAfter.html, pagePath, this.compareService.selectedModel());
    }
    const selectedAlertIssues = this.alertService.getSelectedIssues(initialAfter.html, pagePath);
    const rewriteResult = await this.alertRewriteOrchestrator.generateRecommendations({
      html: initialAfter.html,
      issues: selectedAlertIssues,
      preferredModel: this.compareService.selectedModel(),
      includeExamples: true,
      useCompactAlertsPageContext: true,
      forceLocalRepairForTesting: false,
      contentLanguage: selectedPageLanguage === 'en' || selectedPageLanguage === 'fr' ? selectedPageLanguage : undefined,
    });
    return { response: rewriteResult.formattedHtml, fallbackCount: rewriteResult.fallbackNotices.length };
  }

  /** Adjust doormat rewrites using results of doormats recommendations prompt */
  private async generatePairedDoormatResponse(
    pagePath: string,
    active: htmlProcessingResult,
    staleChoice?: StaleDoormatChoice,
  ): Promise<{ response: string; placeholdersFilled: boolean; reviewSourceHash: string | null } | null | undefined> {
    const paths = this.projectState.getBothPaths(pagePath);
    if (!paths?.en || !paths.fr || paths.en === paths.fr) return null;
    const english = paths.en === pagePath;
    if (!english && paths.fr !== pagePath) return null;
    const otherPath = english ? paths.fr : paths.en;
    const other = this.projectCache.getPageEdit(otherPath);
    if (other?.doormatReviewSourceHash) {
      this.messageService.add({ severity: 'warn', summary: this.translate.instant('doormatRewrite.finishPairedReview') });
      return undefined;
    }
    const enPlan = this.projectState.getTopicPagePlan(paths.en);
    const frPlan = this.projectState.getTopicPagePlan(paths.fr);
    if (!other?.modifiedHtml.html) return null;
    if (this.projectCache.getAiJobStatus(otherPath) === 'pending') throw new Error('The paired draft already has an AI job in progress.');
    const model = this.compareService.selectedModel();
    const sources = { en: english ? active : other.modifiedHtml, fr: english ? other.modifiedHtml : active };
    const plans = {
      en: enPlan ?? { rootUrl: generateUrl(paths.en, 'live'), sections: [] },
      fr: frPlan ?? { rootUrl: generateUrl(paths.fr, 'live'), sections: [] },
    };
    const previousOtherStatus = this.projectCache.getAiJobStatus(otherPath);
    this.projectCache.setAiJobStatus(otherPath, 'pending');
    try {
      const placeholders = await this.doormatRewriteOrchestrator.generatePairedPlaceholders({ html: sources.en.html, plan: plans.en }, { html: sources.fr.html, plan: plans.fr }, model);
      const snapshot = (language: 'en' | 'fr', html: string) => ({
        path: paths[language],
        html,
        url: sources[language].url ?? plans[language].rootUrl,
        version: sources[language].version,
      });
      let result = placeholders;
      if (!placeholders) {
        const drafts = { en: snapshot('en', sources.en.html), fr: snapshot('fr', sources.fr.html) };
        const retained = this.retainedDoormatSelections(pagePath, [drafts.en, drafts.fr], staleChoice);
        if (retained === null) return undefined;
        const issues = retained ? { en: retained.get(paths.en)!, fr: retained.get(paths.fr)! } : await this.doormatAnalysis.analyzePairedDrafts(drafts, model, staleChoice === 'refresh');
        result = await this.doormatRewriteOrchestrator.generatePairedRepairs(
          {
            en: { html: sources.en.html, plan: plans.en, issues: issues.en },
            fr: { html: sources.fr.html, plan: plans.fr, issues: issues.fr },
          },
          model,
        );
      }
      if (!result) return null;
      const latestOther = this.projectCache.getPageEdit(otherPath);
      const latestActive = this.projectCache.getPageEdit(pagePath);
      if (!latestOther || latestOther.modifiedHtml.html !== other.modifiedHtml.html || (latestActive && latestActive.modifiedHtml.html !== active.html)) {
        throw new Error('A paired draft changed during bilingual doormat processing.');
      }
      const otherHtml = english ? result.fr : result.en;
      if (otherHtml !== other.modifiedHtml.html) {
        this.projectCache.updatePageEdit(
          otherPath,
          other.originalHtml,
          other.modifiedHtml,
          other.originalHtml,
          { ...other.modifiedHtml, html: otherHtml, edited: true },
          placeholders ? null : hashString(other.modifiedHtml.html),
        );
      }
      if (result.unresolved) {
        this.messageService.add({
          severity: 'warn',
          summary: this.translate.instant('doormatRewrite.pairedUnresolvedSummary'),
          detail: this.translate.instant(placeholders ? 'doormatRewrite.pairedUnresolved' : 'doormatRewrite.pairedRepairUnresolved', { count: result.unresolved }),
        });
      }
      const response = english ? result.en : result.fr;
      return {
        response,
        placeholdersFilled: !!placeholders && !placeholders.unresolved,
        reviewSourceHash: !placeholders && response !== active.html ? hashString(active.html) : null,
      };
    } finally {
      this.restoreJobStatus(otherPath, previousOtherStatus);
    }
  }

  private async generateDoormatPromptResponse(
    pagePath: string,
    initialAfter: htmlProcessingResult,
    staleChoice?: StaleDoormatChoice,
  ): Promise<{ response: string; frozenDoormatIndexes: number[]; unchangedDoormatIndexes: number[] } | null> {
    const retained = this.retainedDoormatSelections(pagePath, [{ path: pagePath, html: initialAfter.html, url: initialAfter.url }], staleChoice);
    if (retained === null) return null;
    const issues = retained?.get(pagePath) ?? (await this.doormatAnalysis.analyze(initialAfter.html, pagePath, initialAfter.url, this.compareService.selectedModel(), true, initialAfter.version));
    const rewriteResult = await this.doormatRewriteOrchestrator.generateRecommendations({
      html: initialAfter.html,
      issues,
      preferredModel: this.compareService.selectedModel(),
      pageUrl: initialAfter.url,
      sourceVersion: initialAfter.version,
      includeExamples: true,
    });
    return { response: rewriteResult.formattedHtml, frozenDoormatIndexes: rewriteResult.frozenBrokenLinkIndexes, unchangedDoormatIndexes: rewriteResult.unchangedRequiredIndexes };
  }

  /** Set any additional toast messages other that basic success & failure messages */
  private setAdditionalMessages(fallbackCount?: number, frozenDoormatIndexes?: number[], unchangedDoormatIndexes?: number[]) {
    if (fallbackCount) {
      this.messageService.add({
        severity: 'warn',
        summary: this.translate.instant('alertRewrite.fallback.summary'),
        detail: this.translate.instant('alertRewrite.fallback.detail', { count: fallbackCount }),
        life: 8000,
      });
    }
    if (frozenDoormatIndexes?.length) {
      this.messageService.add({
        severity: 'warn',
        summary: this.translate.instant('doormatRewrite.frozen.summary'),
        detail: this.translate.instant('doormatRewrite.frozen.detail', { indexes: frozenDoormatIndexes.join(', ') }),
        life: 8000,
      });
    }
    if (unchangedDoormatIndexes?.length) {
      this.messageService.add({
        severity: 'warn',
        summary: this.translate.instant('doormatRewrite.unchanged.summary'),
        detail: this.translate.instant('doormatRewrite.unchanged.detail', { indexes: unchangedDoormatIndexes.join(', ') }),
        life: 8000,
      });
    }
  }
}
