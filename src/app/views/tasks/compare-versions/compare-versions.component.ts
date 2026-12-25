import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { marker } from '@colsen1991/ngx-translate-extract-marker';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ConfirmationService, MessageService, TreeNode } from 'primeng/api';
import { TabsModule } from 'primeng/tabs';

import { CompareProblemsComponent } from '../../../components/compare/compare-problems/compare-problems.component';
import { CompareRenderedComponent } from '../../../components/compare/compare-rendered/compare-rendered.component';
import { CompareSelectComponent } from '../../../components/compare/compare-select/compare-select.component';
import { CompareSourceComponent } from '../../../components/compare/compare-source/compare-source.component';
import { CompareTemplatesComponent } from '../../../components/compare/compare-templates/compare-templates.component';
import { TopicDraftRequest } from '../../../components/compare/compare-templates/topic-ia/topic-ia.component';
import { CompareToolsComponent } from '../../../components/compare/compare-tools/compare-tools.component';
import { EditNodeComponent } from '../../../components/edit-node/edit-node.component';

import { HtmlNormalizationService, htmlProcessingResult } from '../../../services/html-normalization.service';
import { ProjectCacheService } from '../../../services/project-cache.service';
import { ProjectStateService } from '../../../services/project-state.service';
import { StyleCardService } from '../../../services/style-card.service';
import { TopicPageGeneratorService } from '../../../services/topic-page-generator.service';
import { CompareService } from './compare-versions.service';

import { generateUrl, getUrlLang } from '../../../utilities/html/link.util';

import { environment } from '../../../../environments/environment';

@Component({
  selector: 'aida-compare-versions',
  imports: [
    FormsModule,
    TranslatePipe,
    TabsModule,
    CompareProblemsComponent,
    CompareRenderedComponent,
    CompareSelectComponent,
    CompareSourceComponent,
    CompareTemplatesComponent,
    CompareToolsComponent,
    EditNodeComponent,
  ],
  templateUrl: './compare-versions.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompareComponent {
  protected readonly styleCardService = inject(StyleCardService);
  private projectState = inject(ProjectStateService);
  private readonly projectCache = inject(ProjectCacheService);
  private readonly htmlNormalization = inject(HtmlNormalizationService);
  private readonly topicPageGenerator = inject(TopicPageGeneratorService);
  protected readonly applyingTopicDraft = signal(false);
  private readonly messageService = inject(MessageService);
  private readonly confirmation = inject(ConfirmationService);
  private readonly discardingEdits = signal(false);
  private readonly translate = inject(TranslateService);
  public compareService = inject(CompareService);

  protected readonly production = environment.production;

  public readonly mode = input.required<'compare' | 'ai'>();
  protected readonly showAiTools = computed(() => this.mode() === 'ai');
  protected readonly showAfterVersion = computed(() => this.mode() === 'compare');

  protected readonly selectedNode = signal<TreeNode | undefined>(undefined);
  protected editNode = false; // Tracks if currently making dialog edits

  constructor() {
    effect(() => {
      this.editNode = false;
      const tree = this.projectState.getProjectTree();
      const page = this.compareService.selectedPage();
      const node = this.projectState.findNodeByPath(tree, page, this.projectState.detectPrimaryLanguage());
      if (node) {
        this.selectedNode.set(node);
        this.editNode = true;
      }
    });
  }
  markForTranslation() {
    marker('compare.view.linebyline');
    marker('compare.view.sidebyside');
  }

  // Handle accept/reject changes
  onContentChanged(event: { beforeContent: htmlProcessingResult; afterContent: htmlProcessingResult }): void {
    // Push old content to undo stack mapped to this path
    const path = this.compareService.selectedPage();
    const previousBefore = this.compareService.originalHtml();
    const previousAfter = this.compareService.modifiedHtml();
    if (previousBefore && previousAfter) {
      this.projectCache.updatePageEdit(path, previousBefore, previousAfter, event.beforeContent, event.afterContent);
    }
    // Update signals with new content
    this.compareService.originalHtml.set(event.beforeContent);
    this.compareService.modifiedHtml.set(event.afterContent);
  }

  async onGeneratedTopicHtml({ path, html, counterpart }: TopicDraftRequest): Promise<void> {
    const before = this.compareService.originalHtml();
    const currentAfter = this.compareService.modifiedHtml() ?? before;
    if (this.applyingTopicDraft() || path !== this.compareService.selectedPage() || !before || !currentAfter) return;

    this.applyingTopicDraft.set(true);
    try {
      const [generatedAfter, paired] = await Promise.all([this.normalizeTopicDraft(html, currentAfter), counterpart ? this.preparePairedTopicDraft(counterpart) : Promise.resolve(null)]);
      if (path !== this.compareService.selectedPage() || before !== this.compareService.originalHtml() || currentAfter !== (this.compareService.modifiedHtml() ?? before)) return;

      if (paired && counterpart) {
        this.projectCache.updatePageEdit(counterpart.path, paired.before, paired.current, paired.before, paired.generated, null);
      }
      this.projectCache.updatePageEdit(path, before, currentAfter, before, generatedAfter, null);
      this.compareService.modifiedHtml.set(generatedAfter);
      this.compareService.selectedView.set('diff');
      this.messageService.add({
        severity: 'success',
        summary: this.translate.instant('editPages.templates.topicIa.generatedSummary'),
        detail: this.translate.instant(paired ? 'editPages.templates.topicIa.generatedPairedDetail' : 'editPages.templates.topicIa.generatedDetail'),
        life: 5000,
      });
    } catch {
      this.messageService.add({ severity: 'error', summary: this.translate.instant('editPages.templates.topicIa.pairedDraftFailed') });
    } finally {
      this.applyingTopicDraft.set(false);
    }
  }

  private async preparePairedTopicDraft({ path, plan, introduction }: NonNullable<TopicDraftRequest['counterpart']>) {
    const cached = this.projectCache.getPageEdit(path);
    const source = cached?.originalHtml ?? (await this.htmlNormalization.normalizeHTML(plan.rootUrl, 'url'));
    if (!source?.html) throw new Error('Missing counterpart page source');
    const before: htmlProcessingResult = cached?.originalHtml ?? { ...source, version: 'live' };
    const current = cached?.modifiedHtml ?? before;
    const html = this.topicPageGenerator.generate(current.html, plan, introduction);
    return { before, current, generated: await this.normalizeTopicDraft(html, current) };
  }

  private async normalizeTopicDraft(html: string, currentAfter: htmlProcessingResult): Promise<htmlProcessingResult> {
    const normalized = await this.htmlNormalization.normalizeHTML(html, 'string');
    return {
      ...currentAfter,
      ...normalized,
      html: normalized?.html ?? (await this.htmlNormalization.formatHtml(html)),
      url: currentAfter.url,
      version: currentAfter.version,
      edited: true,
    };
  }

  onHasChanges(event: boolean): void {
    this.compareService.hasChanges.set(event);
  }

  protected onRenderedReviewCompleted({ beforeHtml, afterHtml }: { beforeHtml: string; afterHtml: string }): void {
    if (this.mode() !== 'ai' || this.compareService.originalHtml()?.html !== beforeHtml || this.compareService.modifiedHtml()?.html !== afterHtml) return;
    this.projectCache.completeDoormatReview(this.compareService.selectedPage(), beforeHtml, afterHtml);
  }

  protected get canDiscardEdits(): boolean {
    const path = this.compareService.selectedPage();
    return this.showAiTools() && !!path && !!this.projectCache.getPageEdit(path);
  }

  protected get discardEditsBusy(): boolean {
    return this.discardingEdits() || this.aiJobPending || this.applyingTopicDraft() || this.compareService.loading() || this.compareService.loadingSource();
  }

  protected confirmDiscardEdits(): void {
    if (!this.canDiscardEdits || this.discardEditsBusy) return;
    const path = this.compareService.selectedPage();
    const language = getUrlLang(path);
    const locale = this.translate.currentLang() || 'en';
    const languageName = language ? new Intl.DisplayNames([locale], { type: 'language' }).of(language) : '';
    this.confirmation.confirm({
      header: this.translate.instant('compare.button.discardEdits'),
      message: this.translate.instant('compare.discardEdits.confirm', { path, language: languageName }),
      acceptLabel: this.translate.instant('compare.button.discardEdits'),
      rejectLabel: this.translate.instant('common.cancel'),
      defaultFocus: 'reject',
      accept: () => void this.discardEdits(path),
    });
  }

  private async discardEdits(path: string): Promise<void> {
    if (path !== this.compareService.selectedPage() || !this.canDiscardEdits || this.discardEditsBusy) return;
    const before = this.compareService.originalHtml();
    const after = this.compareService.modifiedHtml();
    const version = before?.version ?? this.compareService.selectedSource();
    const { owner, repo } = this.projectState.getProject().github;
    const url = generateUrl(path, version, owner, repo);
    this.discardingEdits.set(true);
    try {
      const source = this.projectCache.getCachedHtml(url) ?? (await this.htmlNormalization.normalizeHTML(url, version === 'preview' || version.endsWith('UT') ? 'proxy' : 'url'));
      if (!source?.html) throw new Error('Missing unedited page source');
      if (
        path !== this.compareService.selectedPage() ||
        before !== this.compareService.originalHtml() ||
        after !== this.compareService.modifiedHtml() ||
        this.aiJobPending ||
        this.applyingTopicDraft()
      )
        return;
      this.projectCache.discardPageEdit(path);
      const original = { ...source, version, edited: false };
      this.compareService.selectedSource.set(version);
      this.compareService.originalHtml.set(original);
      this.compareService.modifiedHtml.set(original);
    } catch {
      this.messageService.add({ severity: 'error', summary: this.translate.instant('compare.discardEdits.error') });
    } finally {
      this.discardingEdits.set(false);
    }
  }

  onUndo(): void {
    const restored = this.projectCache.undoPageEdit(this.compareService.selectedPage());
    if (!restored) return;
    this.compareService.originalHtml.set(restored.originalHtml);
    this.compareService.modifiedHtml.set(restored.modifiedHtml);
  }

  protected get canUndo(): boolean {
    return this.projectCache.getPageUndoStack(this.compareService.selectedPage())?.canUndo() ?? false;
  }

  protected get aiJobPending(): boolean {
    return this.projectCache.getAiJobStatus(this.compareService.selectedPage()) === 'pending';
  }
}
