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

import { AidaLinks } from '../../common/aidaLinks.config';

import { PagePromptKey } from '../../common/prompts/_prompt.enum';

import { PagePrompts } from '../../common/prompts/page.prompts';

export type TargetTense = 'past' | 'present' | 'future';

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

  public async sendToAI() {
    //Snapshot of current before & after version
    const initialBefore = this.compareService.originalHtml();
    const initialAfter = this.compareService.modifiedHtml();
    if (!initialBefore || !initialAfter) return;

    //Set AI job cache
    const pagePath = this.compareService.selectedPage();
    this.projectCache.setAiJobStatus(pagePath, 'pending');

    //Build prompt
    const promptKey = this.compareService.selectedPrompt();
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
      if (promptKey === 'AlertRewrite') {
        // Get response using alert recommendations
        ({ response, fallbackCount } = await this.generateAlertPromptResponse(pagePath, initialAfter));
      } else if (promptKey === 'Doormats') {
        // Get response using doormat recommendations
        ({ response, frozenDoormatIndexes, unchangedDoormatIndexes } = await this.generateDoormatPromptResponse(pagePath, initialAfter));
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
      this.projectCache.updatePageEdit(pagePath, latestBefore, latestAfter, latestBefore, newAfter);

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
        detail: this.translate.instant('aiJob.done.detail', { page: this.getPageLabel(pagePath) }),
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
  private async generateDoormatPromptResponse(pagePath: string, initialAfter: htmlProcessingResult): Promise<{ response: string; frozenDoormatIndexes: number[]; unchangedDoormatIndexes: number[] }> {
    let report = this.doormatAnalysis.getRetainedAnalysis(initialAfter.html, pagePath);
    if (!report?.isCurrent) {
      await this.doormatAnalysis.analyze(initialAfter.html, pagePath, initialAfter.url, this.compareService.selectedModel(), true, initialAfter.version);
      report = this.doormatAnalysis.getRetainedAnalysis(initialAfter.html, pagePath);
    }
    if (!report?.isCurrent) throw new Error('A current topic doormat issue report is required before rewriting.');
    const rewriteResult = await this.doormatRewriteOrchestrator.generateRecommendations({
      html: initialAfter.html,
      issues: report.issues,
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
