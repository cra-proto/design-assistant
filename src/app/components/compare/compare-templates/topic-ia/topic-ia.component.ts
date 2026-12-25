import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { marker } from '@colsen1991/ngx-translate-extract-marker';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { MessageService, TreeDragDropService, TreeNode } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { InputNumberModule } from 'primeng/inputnumber';
import { MessageModule } from 'primeng/message';
import { PopoverModule } from 'primeng/popover';
import { ProgressBarModule } from 'primeng/progressbar';
import { TreeModule, TreeNodeDropEvent } from 'primeng/tree';

import { FetchService } from '../../../../services/fetch.service';
import { ProjectStateService } from '../../../../services/project-state.service';
import { StyleTreeNodeService } from '../../../../services/style-treenode.service';
import { TableMetadataService } from '../../../../services/table-metadata.service';
import { TopicIaNodeData, TopicIaResult, TopicIaService, TopicIaSuggestedSectionKey } from '../../../../services/topic-ia.service';
import { TopicPageGeneratorService } from '../../../../services/topic-page-generator.service';
import { TopicPageCurrentLink, TopicPageSectionExtractorService } from '../../../../services/topic-page-section-extractor.service';
import { UserSettingsService } from '../../../../services/user-settings.service';

import { generateUrl, getUrlLang } from '../../../../utilities/html/link.util';

import { TOPIC_PAGE_SECTION_LIMITS } from '../../../../common/topic-page.config';

import { TopicPageDetectedNode, TopicPagePlan, TopicPagePlanItem, TopicPagePlanSection } from '../../../../common/data.model';

@Component({
  selector: 'aida-topic-ia',
  imports: [FormsModule, NgTemplateOutlet, TranslatePipe, ButtonModule, CheckboxModule, InputNumberModule, MessageModule, PopoverModule, ProgressBarModule, TreeModule],
  providers: [TreeDragDropService],
  templateUrl: './topic-ia.component.html',
  styleUrl: './topic-ia.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TopicIaComponent {
  private readonly topicIaService = inject(TopicIaService);
  private readonly fetchService = inject(FetchService);
  private readonly sectionExtractor = inject(TopicPageSectionExtractorService);
  private readonly projectState = inject(ProjectStateService);
  private readonly messageService = inject(MessageService);
  private readonly styleTreeNodeService = inject(StyleTreeNodeService);
  private readonly tableMetadata = inject(TableMetadataService);
  private readonly topicPageGenerator = inject(TopicPageGeneratorService);
  private readonly translate = inject(TranslateService);
  private readonly userSettings = inject(UserSettingsService);
  private currentSections = new Map<string, TopicPageCurrentLink>();
  private detectedLevels = new Map<string, number>();
  private loadedPagePath = '';

  private markDynamicTranslations(): void {
    marker('editPages.templates.topicIa.language.en');
    marker('editPages.templates.topicIa.language.fr');
    marker('editPages.templates.topicIa.missingFromCrawl.en');
    marker('editPages.templates.topicIa.missingFromCrawl.fr');
    marker('editPages.templates.topicIa.noAlternateLanguageLink');
    marker('editPages.templates.topicIa.redirectSummary.one');
    marker('editPages.templates.topicIa.redirectSummary.other');
    marker('editPages.templates.topicIa.suggested.doormats');
    marker('editPages.templates.topicIa.suggested.features');
    marker('editPages.templates.topicIa.suggested.focusOn');
    marker('editPages.templates.topicIa.suggested.mostRequested');
    marker('editPages.templates.topicIa.suggested.notSuggested');
  }

  readonly sourceHtml = input('');
  readonly pagePath = input.required<string>();
  readonly applyingDraft = input(false);
  readonly generatedHtml = output<TopicDraftRequest>();
  private readonly detectedIaHeading = viewChild<ElementRef<HTMLElement>>('detectedIaHeading');

  protected depth = 2;
  protected readonly sectionLimits = TOPIC_PAGE_SECTION_LIMITS;
  protected readonly loading = signal(false);
  protected readonly generating = signal(false);
  protected readonly clearing = signal(false);
  protected readonly includeHeroImage = signal(false);
  protected readonly includeSocialMedia = signal(false);
  protected readonly progress = signal(0);
  protected readonly result = signal<TopicIaResult | null>(null);
  protected readonly counterpartResult = signal<TopicIaResult | null>(null);
  protected readonly detectedDisplayTree = computed<TreeNode<TopicIaNodeData>[]>(() => {
    const result = this.result();
    const counterpart = this.counterpartResult();
    const tree = this.bilingualDisplayTree(result, counterpart);
    this.applyDetectedIaListStyles(tree);
    return tree;
  });
  protected readonly counterpartDisplayTree = computed<TreeNode<TopicIaNodeData>[]>(() => {
    const result = this.counterpartResult();
    const counterpart = this.result();
    const tree = this.bilingualDisplayTree(result, counterpart);
    this.applyDetectedIaListStyles(tree);
    return tree;
  });
  protected readonly crawlDiscrepancyCount = computed(() => {
    const active = this.result();
    const counterpart = this.counterpartResult();
    if (!active || !counterpart) return 0;
    return this.countMissingCounterparts(active.tree, counterpart.tree) + this.countMissingCounterparts(counterpart.tree, active.tree);
  });
  protected readonly crawlRedirectCount = computed(() => this.countRedirects(this.result()?.tree ?? []) + this.countRedirects(this.counterpartResult()?.tree ?? []));
  protected readonly suggestionTree = signal<TreeNode<TopicIaEditorNodeData>[]>([]);
  protected readonly suggestionDisplayTree = computed<TreeNode<TopicIaEditorNodeData>[]>(() => {
    const sourceRoot = this.result()?.tree[0];
    if (!sourceRoot) return [];
    const tree: TreeNode<TopicIaEditorNodeData>[] = [
      {
        label: sourceRoot.label,
        data: {
          h1: sourceRoot.data?.h1 ?? String(sourceRoot.label ?? ''),
          url: sourceRoot.data?.url ?? '',
          visits: sourceRoot.data?.visits,
          originalParent: sourceRoot.data?.originalParent,
          isRoot: true,
          isCategory: false,
        },
        draggable: false,
        droppable: false,
        expanded: true,
        children: this.suggestionTree(),
      },
    ];
    this.applyIaListStyles(tree);
    return tree;
  });
  protected readonly existingTopicPage = signal(false);
  protected readonly unmatchedSelected = signal<TopicPagePlanItem[]>([]);
  protected readonly unmatchedSelectedCount = computed(() => this.unmatchedSelected().length);
  protected readonly error = signal(false);
  protected readonly canonicalUrl = computed(() => {
    const path = this.pagePath();
    return path ? generateUrl(path, 'live') : '';
  });
  constructor() {
    effect(() => {
      const path = this.pagePath();
      if (path === this.loadedPagePath) return;
      this.loadedPagePath = path;
      untracked(() => this.loadSavedPlan(path));
    });
  }

  protected async checkIa(): Promise<void> {
    const rootUrl = this.canonicalUrl();
    const path = this.pagePath();
    if (!rootUrl || this.loading() || this.clearing()) return;
    this.loading.set(true);
    this.progress.set(0);
    this.error.set(false);

    try {
      const { counterpartPath } = this.pairedPageContext(this.pagePath());
      const counterpartUrl = counterpartPath ? generateUrl(counterpartPath, 'live') : '';
      let activeProgress = 0;
      let counterpartProgress = counterpartUrl ? 0 : 100;
      const updateProgress = (): void => this.progress.set(Math.round((activeProgress + counterpartProgress) / 2));
      const crawl = (url: string, update: (value: number) => void): Promise<TopicIaResult> =>
        this.topicIaService.buildIaTree(url, this.depth, {
          onStart: () => update(5),
          onProgress: (processed, total) => update(total ? Math.max(5, Math.round((processed / total) * 100)) : 5),
          onDone: () => update(100),
        });
      const [result, counterpart, counterpartSource] = await Promise.all([
        crawl(rootUrl, (value) => {
          activeProgress = value;
          updateProgress();
        }),
        counterpartUrl
          ? crawl(counterpartUrl, (value) => {
              counterpartProgress = value;
              updateProgress();
            })
          : Promise.resolve(null),
        counterpartUrl ? this.fetchService.fetchContentAndStatus(counterpartUrl, 'prod', 1, 'none', true).catch(() => null) : Promise.resolve(null),
      ]);
      if (this.pagePath() !== path) return;
      this.indexDetectedLevels(result.tree);
      this.result.set(result);
      this.counterpartResult.set(counterpart);
      const suggestionTree = this.buildSuggestionTree(
        result.suggestedSections.map((section) => ({
          key: section.key,
          items: section.nodes.map((node) => this.planItemFromNode(node)),
        })),
      );
      const currentPage = this.sectionExtractor.extract(this.sourceHtml(), rootUrl);
      this.existingTopicPage.set(currentPage.isTopicPage);
      this.currentSections = currentPage.sections;
      this.addCurrentLinksMissingFromIa(suggestionTree);
      const liveItems = counterpart ? await this.verifyExistingLinks(suggestionTree, counterpart) : [];
      if (this.pagePath() !== path) return;
      this.sortInitialSuggestions(suggestionTree);
      this.applySuggestionStates(suggestionTree);
      this.suggestionTree.set(suggestionTree);
      if (counterpart && counterpartPath) {
        const current = counterpartSource?.status === 200 ? this.sectionExtractor.extract(counterpartSource.doc.documentElement.outerHTML, counterpartSource.finalUrl || counterpart.rootUrl) : null;
        this.saveCounterpartPlan(counterpartPath, counterpart, liveItems, current);
      }
      this.saveTopicPagePlan();
      this.scrollToDetectedIaIfNeeded();
    } catch {
      this.error.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  protected nodeUrl(node: TreeNode<TopicIaNodeData>): string {
    return node.data?.url ?? '';
  }

  protected nodeVisits(node: TreeNode<TopicIaNodeData>): string | null {
    const visits = node.data?.visits;
    const locale = this.translate.currentLang()?.startsWith('fr') ? 'fr-CA' : 'en-CA';
    return visits === undefined ? null : new Intl.NumberFormat(locale).format(visits);
  }

  protected nodeLevel(node: TreeNode<TopicIaNodeData>): number | null {
    return this.detectedLevels.get(this.sectionExtractor.normalizeUrl(node.data?.url ?? '')) ?? null;
  }

  protected nodePrimaryLabel(node: TreeNode<TopicIaNodeData>): string {
    return String(node.label ?? '').split(' / ', 1)[0];
  }

  protected nodeSecondaryLabel(node: TreeNode<TopicIaNodeData>): string | null {
    const label = String(node.label ?? '');
    const separator = label.indexOf(' / ');
    return separator < 0 ? null : label.slice(separator + 3);
  }

  protected sectionLabelKey(node: TreeNode<TopicIaEditorNodeData>): string {
    return `editPages.templates.topicIa.suggested.${node.data?.sectionKey}`;
  }

  protected handleSuggestionDrop(event: TreeNodeDropEvent): void {
    const dragNode = event.dragNode as TreeNode<TopicIaEditorNodeData> | undefined;
    const dropNode = event.dropNode as TreeNode<TopicIaEditorNodeData> | undefined;
    if (!dragNode || !dropNode || dragNode.data?.isCategory || dragNode.data?.httpStatus !== undefined) return;

    const tree = this.suggestionTree();
    const sourceCategory = tree.find((category) => category.children?.includes(dragNode));
    const targetCategory = dropNode.data?.isCategory ? dropNode : tree.find((category) => category.children?.includes(dropNode));
    if (!sourceCategory || !targetCategory?.data?.isCategory) return;

    const sourceChildren = sourceCategory.children ?? [];
    const sourceIndex = sourceChildren.indexOf(dragNode);
    if (sourceIndex < 0) return;

    let targetIndex = 0;
    if (!dropNode.data?.isCategory) {
      const targetChildren = targetCategory.children ?? [];
      const dropIndex = targetChildren.indexOf(dropNode);
      if (dropIndex < 0) return;
      const dropRow = event.originalEvent?.currentTarget;
      const bounds = dropRow instanceof HTMLElement ? dropRow.getBoundingClientRect() : null;
      const insertAfter = !!bounds && !!event.originalEvent && event.originalEvent.clientY - bounds.top >= bounds.height / 2;
      targetIndex = dropIndex + (insertAfter ? 1 : 0);
    }

    sourceChildren.splice(sourceIndex, 1);
    if (sourceCategory === targetCategory && sourceIndex < targetIndex) targetIndex -= 1;
    targetCategory.children ??= [];
    targetCategory.children.splice(Math.max(0, Math.min(targetIndex, targetCategory.children.length)), 0, dragNode);
    targetCategory.expanded = true;

    this.applySuggestionStates(tree);
    this.suggestionTree.set([...tree]);
    this.saveTopicPagePlan();
  }

  protected generateTopicPage(): void {
    const path = this.pagePath();
    if (!path || !this.sourceHtml() || !this.result() || this.generating() || this.applyingDraft()) return;
    if (this.unmatchedSelectedCount()) {
      this.messageService.add({
        severity: 'warn',
        summary: this.translate.instant('editPages.templates.topicIa.unmatchedSelectionSummary'),
        detail: this.translate.instant('editPages.templates.topicIa.unmatchedSelectionDetail', { count: this.unmatchedSelectedCount() }),
      });
      return;
    }
    this.generating.set(true);
    try {
      this.saveTopicPagePlan();
      const plan = this.projectState.getTopicPagePlan(path);
      if (!plan) return;
      const metadataIntroduction = this.metadataIntroduction(plan.sourceLanguage);
      const usesMetadataIntroduction = this.topicPageGenerator.usesMetadataIntroduction(this.sourceHtml(), metadataIntroduction);
      const { counterpartPath } = this.pairedPageContext(path);
      const counterpartPlan = counterpartPath ? this.projectState.getTopicPagePlan(counterpartPath) : null;
      if ((counterpartPath && !counterpartPlan) || this.unmatchedSelectedCount()) {
        this.messageService.add({ severity: 'warn', summary: this.translate.instant('editPages.templates.topicIa.pairedDraftFailed') });
        return;
      }
      this.generatedHtml.emit({
        path,
        html: this.topicPageGenerator.generate(this.sourceHtml(), plan, metadataIntroduction),
        counterpart: counterpartPlan
          ? {
              path: counterpartPath,
              plan: counterpartPlan,
              introduction: this.metadataIntroduction(counterpartPlan.sourceLanguage, counterpartPath),
            }
          : undefined,
      });
      if (usesMetadataIntroduction) {
        this.messageService.add({
          severity: 'warn',
          summary: this.translate.instant('editPages.templates.topicIa.generatedIntroductionWarningSummary'),
          detail: this.translate.instant('editPages.templates.topicIa.generatedIntroductionWarningDetail'),
          sticky: true,
        });
      }
    } finally {
      this.generating.set(false);
    }
  }

  protected async clearResults(): Promise<void> {
    const path = this.pagePath();
    if (!path || this.loading() || this.generating() || this.applyingDraft() || this.clearing()) return;
    const { paths } = this.pairedPageContext(path);
    const pairedPaths = paths ? [paths.en, paths.fr].filter(Boolean) : [path];
    new Set(pairedPaths).forEach((pairedPath) => this.projectState.clearTopicPagePlan(pairedPath));
    this.error.set(false);
    this.progress.set(0);
    this.loadSavedPlan(path);
    this.clearing.set(true);
    try {
      if (await this.projectState.saveProject().catch(() => false)) return;
    } finally {
      this.clearing.set(false);
    }
    this.messageService.add({
      severity: 'error',
      summary: this.translate.instant('editPages.templates.topicIa.clearSaveError'),
      sticky: true,
    });
  }

  protected updateIncludeHeroImage(value: boolean): void {
    this.includeHeroImage.set(value);
    this.saveTopicPagePlan();
  }

  protected updateIncludeSocialMedia(value: boolean): void {
    this.includeSocialMedia.set(value);
    this.saveTopicPagePlan();
  }

  private metadataIntroduction(language: 'en' | 'fr', path = this.pagePath()): string {
    const node = this.projectState.findNodeByPath(this.projectState.getProject().projectData, path, language);
    const data = node?.data;
    if (!data) return '';

    const acceptedPrototype = this.tableMetadata.approvalStatus(data) ? data.prototype?.[language].description?.trim() : '';
    if (acceptedPrototype) return acceptedPrototype;

    const field = data.metadataReview?.[language].description;
    if (!field || field.status === 'rejected' || field.status === 'noChange') return '';
    return (field.edited ?? field.ai).trim();
  }

  protected previousSectionLabelKey(node: TreeNode<TopicIaEditorNodeData>): string {
    return `editPages.templates.topicIa.suggested.${node.data?.currentSection}`;
  }

  private addCurrentLinksMissingFromIa(tree: TreeNode<TopicIaEditorNodeData>[]): void {
    if (!this.existingTopicPage()) return;
    const existingUrls = new Set(
      tree
        .flatMap((category) => category.children ?? [])
        .flatMap((node) => [node.data?.url, node.data?.finalUrl])
        .map((url) => this.sectionExtractor.normalizeUrl(url ?? ''))
        .filter(Boolean),
    );

    for (const [url, current] of this.currentSections) {
      if (existingUrls.has(url)) continue;
      const targetSection = current.section === 'mostRequested' ? 'notSuggested' : current.section;
      const category = tree.find((node) => node.data?.sectionKey === targetSection);
      if (!category) continue;
      category.children ??= [];
      category.children.push({
        label: current.label,
        data: {
          h1: current.label,
          url,
          visits: this.topicIaService.getVisitsForUrl(url) ?? undefined,
          description: current.description,
          dropdownOptionCount: current.dropdownOptionCount,
          currentSection: current.section,
          isCategory: false,
          missingFromIa: true,
        },
        draggable: true,
        droppable: false,
      });
    }
  }

  private applySuggestionStates(tree: TreeNode<TopicIaEditorNodeData>[]): void {
    for (const category of tree) {
      const targetSection = category.data?.sectionKey;
      if (!targetSection) continue;
      for (const node of category.children ?? []) {
        const current = this.currentLink(node.data);
        if (node.data) {
          node.data.currentSection = current?.section;
          node.data.description ??= current?.description;
          node.data.diffState = !this.existingTopicPage()
            ? targetSection === 'notSuggested'
              ? 'suggested'
              : 'new'
            : targetSection === 'notSuggested'
              ? current
                ? 'remove'
                : 'suggested'
              : node.data.missingFromIa
                ? current?.section === targetSection
                  ? 'missingIaMatch'
                  : 'missingIaMove'
                : !current
                  ? 'new'
                  : current.section === targetSection
                    ? 'match'
                    : 'move';
        }
      }
    }
    this.groupNotSuggestedPillRows(tree);
  }

  private sortInitialSuggestions(tree: TreeNode<TopicIaEditorNodeData>[]): void {
    const byVisits = (left: TreeNode<TopicIaEditorNodeData>, right: TreeNode<TopicIaEditorNodeData>): number => (right.data?.visits ?? -1) - (left.data?.visits ?? -1);
    const liveOrder = (node: TreeNode<TopicIaEditorNodeData>, section: TopicPageCurrentLink['section']): number | null => {
      const current = this.currentLink(node.data);
      return current?.section === section ? current.order : null;
    };

    for (const category of tree) {
      const children = category.children;
      if (!children?.length) continue;
      if (category.data?.sectionKey === 'mostRequested') {
        category.children = [...children].sort(byVisits);
        continue;
      }
      if (category.data?.sectionKey !== 'doormats' && category.data?.sectionKey !== 'features') continue;

      const section = category.data.sectionKey;
      category.children = [...children].sort((left, right) => {
        const leftOrder = liveOrder(left, section);
        const rightOrder = liveOrder(right, section);
        if (leftOrder !== null && rightOrder !== null) return leftOrder - rightOrder;
        if (leftOrder !== null) return -1;
        if (rightOrder !== null) return 1;
        return byVisits(left, right);
      });
    }
  }

  private currentLink(item?: BilingualLinkIdentity): TopicPageCurrentLink | undefined {
    return this.currentSections.get(this.sectionExtractor.normalizeUrl(item?.url ?? '')) ?? this.currentSections.get(this.sectionExtractor.normalizeUrl(item?.finalUrl ?? ''));
  }

  private groupNotSuggestedPillRows(tree: TreeNode<TopicIaEditorNodeData>[]): void {
    const notSuggested = tree.find((node) => node.data?.sectionKey === 'notSuggested');
    if (!notSuggested?.children?.length) return;
    const isBroken = (node: TreeNode<TopicIaEditorNodeData>): boolean => node.data?.httpStatus !== undefined;
    const hasPill = (node: TreeNode<TopicIaEditorNodeData>): boolean =>
      node.data?.missingFromIa === true || (!!node.data?.currentSection && ['move', 'remove', 'missingIaMove'].includes(node.data.diffState ?? ''));
    const hasRedNode = notSuggested.children.some((node) => node.data?.diffState === 'remove');
    const hasBrokenLink = notSuggested.children.some(isBroken);
    notSuggested.children = [
      ...notSuggested.children.filter(isBroken),
      ...notSuggested.children.filter((node) => !isBroken(node) && hasPill(node)),
      ...notSuggested.children.filter((node) => !isBroken(node) && !hasPill(node)),
    ];
    if (hasBrokenLink || hasRedNode) notSuggested.expanded = true;
  }

  private buildSuggestionTree(sections: TopicPagePlanSection[]): TreeNode<TopicIaEditorNodeData>[] {
    return sections.map((section) => ({
      label: section.key,
      data: {
        h1: section.key,
        url: '',
        isCategory: true,
        sectionKey: section.key,
      },
      draggable: false,
      droppable: true,
      expanded: section.key !== 'notSuggested',
      children: section.items.map((item) => ({
        label: item.label,
        data: {
          h1: item.label,
          url: item.url,
          visits: item.visits,
          description: item.description,
          originalParent: item.originalParent,
          currentSection: item.currentSection,
          missingFromIa: item.missingFromIa,
          dropdownOptionCount: item.dropdownOptionCount,
          httpStatus: item.httpStatus,
          alternateLanguageUrl: item.alternateLanguageUrl,
          finalUrl: item.finalUrl,
          isCategory: false,
        },
        draggable: item.httpStatus === undefined,
        droppable: false,
      })),
    }));
  }

  private planItemFromNode(node: TreeNode<TopicIaNodeData | TopicIaEditorNodeData>): TopicPagePlanItem {
    return {
      label: String(node.label ?? node.data?.h1 ?? node.data?.url ?? ''),
      url: node.data?.url ?? '',
      visits: node.data?.visits,
      description: 'description' in (node.data ?? {}) ? (node.data as TopicIaEditorNodeData).description : undefined,
      originalParent: node.data?.originalParent,
      currentSection: 'currentSection' in (node.data ?? {}) ? (node.data as TopicIaEditorNodeData).currentSection : undefined,
      missingFromIa: 'missingFromIa' in (node.data ?? {}) ? (node.data as TopicIaEditorNodeData).missingFromIa : undefined,
      dropdownOptionCount: node.data?.dropdownOptionCount,
      httpStatus: node.data?.httpStatus,
      alternateLanguageUrl: node.data?.alternateLanguageUrl,
      finalUrl: node.data?.finalUrl,
    };
  }

  private saveTopicPagePlan(): void {
    const result = this.result();
    const path = this.pagePath();
    if (!result || !path) return;
    const sections = this.suggestionTree().map((category) => ({
      key: category.data!.sectionKey!,
      items: (category.children ?? []).map((node) => this.planItemFromNode(node)),
    }));
    const plan = this.createPlan(result, getUrlLang(path) ?? 'en', sections, this.existingTopicPage());
    this.projectState.setTopicPagePlan(path, plan);
    this.synchronizeCounterpartPlan(path, plan);
  }

  private async verifyExistingLinks(tree: TreeNode<TopicIaEditorNodeData>[], counterpart: TopicIaResult): Promise<TopicPagePlanItem[]> {
    const language = getUrlLang(counterpart.rootUrl);
    if (!language) return [];
    const items = counterpart.suggestedSections.flatMap((section) => section.nodes.map((node) => this.planItemFromNode(node)));
    const index = this.buildCounterpartIndex(items);
    const existing = tree
      .flatMap((section) => section.children ?? [])
      .map((node) => node.data)
      .filter((item): item is TopicIaEditorNodeData => !!item?.missingFromIa && this.counterpartStatus(item, index) !== 'matched');
    const verified: TopicPagePlanItem[] = [];
    for (const item of existing) {
      const pair = await this.topicIaService.verifyLiveCounterpart(item.url, language);
      if (!pair) continue;
      item.finalUrl = pair.sourceFinalUrl;
      item.alternateLanguageUrl = pair.counterpart.url;
      if (this.counterpartStatus(item, index) === 'matched') continue;
      const target = this.planItemFromNode({ data: pair.counterpart });
      target.missingFromIa = true;
      verified.push(target);
      this.addCounterpartToIndex(index, target);
    }
    return verified;
  }

  private saveCounterpartPlan(path: string, result: TopicIaResult, liveItems: TopicPagePlanItem[], current: ReturnType<TopicPageSectionExtractorService['extract']> | null): void {
    const language = getUrlLang(path) ?? getUrlLang(result.rootUrl) ?? 'en';
    const sections = result.suggestedSections.map((section) => ({
      key: section.key,
      items: section.nodes.map((node) => this.planItemFromNode(node)),
    }));
    sections.find((section) => section.key === 'notSuggested')?.items.push(...liveItems);
    for (const section of sections) {
      for (const item of section.items) {
        const existing = current?.sections.get(this.sectionExtractor.normalizeUrl(item.url)) ?? current?.sections.get(this.sectionExtractor.normalizeUrl(item.finalUrl ?? ''));
        if (!existing) continue;
        item.currentSection = existing.section;
        item.description = existing.description;
      }
    }
    this.projectState.setTopicPagePlan(path, this.createPlan(result, language, sections, current?.isTopicPage ?? false));
  }

  private createPlan(result: TopicIaResult, sourceLanguage: 'en' | 'fr', sections: TopicPagePlanSection[], existingTopicPage: boolean): TopicPagePlan {
    return {
      schemaVersion: 1,
      rootUrl: result.rootUrl,
      depth: result.depth,
      crawledAt: result.crawledAt,
      sourceLanguage,
      includeHeroImage: this.includeHeroImage(),
      includeSocialMedia: this.includeSocialMedia(),
      existingTopicPage,
      visitsLoaded: result.visitsLoaded,
      breadcrumb: result.breadcrumb.map((item) => ({ ...item })),
      parentLinkFound: null,
      brokenLinks: result.brokenLinks.map((item) => ({ ...item })),
      detectedIa: result.tree.map((node) => this.storeDetectedNode(node)),
      sections,
    };
  }

  private synchronizeCounterpartPlan(path: string, sourcePlan: TopicPagePlan): void {
    const { counterpartPath } = this.pairedPageContext(path);
    if (!counterpartPath) return;
    const counterpartPlan = this.projectState.getTopicPagePlan(counterpartPath);
    if (!counterpartPlan) return;

    const available = counterpartPlan.sections.flatMap((section) => section.items.map((item) => ({ item })));
    const used = new Set<TopicPagePlanItem>();
    const sections = sourcePlan.sections.map((section) => ({ key: section.key, items: [] as TopicPagePlanItem[] }));
    const unmatchedSelected: TopicPagePlanItem[] = [];

    for (const sourceSection of sourcePlan.sections) {
      const targetSection = sections.find((section) => section.key === sourceSection.key)!;
      for (const sourceItem of sourceSection.items) {
        const match = available.find(({ item }) => !used.has(item) && this.areCounterparts(sourceItem, item));
        if (match) {
          used.add(match.item);
          targetSection.items.push(match.item);
        } else if (sourceSection.key !== 'notSuggested') {
          unmatchedSelected.push(sourceItem);
        }
      }
    }

    const notSuggested = sections.find((section) => section.key === 'notSuggested')!;
    notSuggested.items.push(...available.filter(({ item }) => !used.has(item)).map(({ item }) => item));
    const synchronized: TopicPagePlan = {
      ...counterpartPlan,
      includeHeroImage: sourcePlan.includeHeroImage,
      includeSocialMedia: sourcePlan.includeSocialMedia,
      sections,
    };
    this.projectState.setTopicPagePlan(counterpartPath, synchronized);
    this.unmatchedSelected.set(unmatchedSelected);
  }

  private findUnmatchedSelected(sourcePlan: TopicPagePlan, counterpartPlan: TopicPagePlan): TopicPagePlanItem[] {
    const counterpartItems = counterpartPlan.sections.flatMap((section) => section.items);
    const counterpartIndex = this.buildCounterpartIndex(counterpartItems);
    return sourcePlan.sections
      .filter((section) => section.key !== 'notSuggested')
      .flatMap((section) => section.items)
      .filter((item) => this.counterpartStatus(item, counterpartIndex) !== 'matched');
  }

  private areCounterparts(left: TopicPagePlanItem, right: TopicPagePlanItem): boolean {
    return this.counterpartStatus(left, this.buildCounterpartIndex([right])) === 'matched';
  }

  private loadSavedPlan(path: string): void {
    const plan = path ? this.projectState.getTopicPagePlan(path) : null;
    if (!plan) {
      this.result.set(null);
      this.counterpartResult.set(null);
      this.suggestionTree.set([]);
      this.currentSections = new Map();
      this.detectedLevels = new Map();
      this.existingTopicPage.set(false);
      this.includeHeroImage.set(false);
      this.includeSocialMedia.set(false);
      this.unmatchedSelected.set([]);
      return;
    }

    this.depth = plan.depth;
    this.includeHeroImage.set(plan.includeHeroImage === true);
    this.includeSocialMedia.set(plan.includeSocialMedia === true);
    const detectedTree = plan.detectedIa.map((node) => this.restoreDetectedNode(node));
    this.indexDetectedLevels(detectedTree);
    this.currentSections = new Map();
    for (const section of plan.sections) {
      for (const item of section.items) {
        if (!item.currentSection) continue;
        this.currentSections.set(this.sectionExtractor.normalizeUrl(item.url), {
          section: item.currentSection,
          label: item.label,
          description: item.description,
          order: 0,
        });
      }
    }

    const suggestionTree = this.buildSuggestionTree(plan.sections);
    this.existingTopicPage.set(plan.existingTopicPage);
    this.applySuggestionStates(suggestionTree);
    this.suggestionTree.set(suggestionTree);
    this.result.set(this.resultFromPlan(plan, detectedTree));
    const { counterpartPath } = this.pairedPageContext(path);
    const counterpartPlan = counterpartPath ? this.projectState.getTopicPagePlan(counterpartPath) : null;
    this.counterpartResult.set(counterpartPlan ? this.resultFromPlan(counterpartPlan) : null);
    this.unmatchedSelected.set(counterpartPlan ? this.findUnmatchedSelected(plan, counterpartPlan) : []);
  }

  private resultFromPlan(plan: TopicPagePlan, detectedTree = plan.detectedIa.map((node) => this.restoreDetectedNode(node))): TopicIaResult {
    return {
      rootUrl: plan.rootUrl,
      depth: plan.depth,
      tree: detectedTree,
      breadcrumb: plan.breadcrumb.map((item) => ({ ...item })),
      brokenLinks: plan.brokenLinks.map((item) => ({ ...item })),
      suggestedSections: plan.sections.map((section) => ({
        key: section.key,
        nodes: section.items.map((item) => ({
          label: item.label,
          data: {
            h1: item.label,
            url: item.url,
            visits: item.visits,
            originalParent: item.originalParent,
            dropdownOptionCount: item.dropdownOptionCount,
            httpStatus: item.httpStatus,
            alternateLanguageUrl: item.alternateLanguageUrl,
            finalUrl: item.finalUrl,
          },
          children: [],
        })),
      })),
      visitsLoaded: plan.visitsLoaded,
      crawledAt: plan.crawledAt,
    };
  }

  protected crawlLanguageKey(result: TopicIaResult): string {
    return `editPages.templates.topicIa.language.${getUrlLang(result.rootUrl) === 'fr' ? 'fr' : 'en'}`;
  }

  protected missingCrawlLabelKey(node: TreeNode<TopicIaNodeData>): string {
    if (node.data?.bilingualIssue === 'unpairable') return 'editPages.templates.topicIa.noAlternateLanguageLink';
    return `editPages.templates.topicIa.missingFromCrawl.${node.data?.missingFromLanguage ?? 'en'}`;
  }

  protected redirectSummaryKey(): string {
    return `editPages.templates.topicIa.redirectSummary.${this.crawlRedirectCount() === 1 ? 'one' : 'other'}`;
  }

  protected isRedirect(node: TreeNode<TopicIaNodeData>): boolean {
    const requested = this.sectionExtractor.normalizeUrl(node.data?.url ?? '');
    const final = this.sectionExtractor.normalizeUrl(node.data?.finalUrl ?? '');
    return !!requested && !!final && requested !== final;
  }

  private pairedPageContext(path: string): { paths: { en: string; fr: string } | null; counterpartPath: string } {
    const paths = this.projectState.getBothPaths(path);
    const language = getUrlLang(path) ?? 'en';
    return { paths, counterpartPath: paths?.[language === 'en' ? 'fr' : 'en'] ?? '' };
  }

  private countMissingCounterparts(source: TreeNode<TopicIaNodeData>[], target: TreeNode<TopicIaNodeData>[]): number {
    const sourceItems = this.flattenDetectedTree(source)
      .map((node) => node.data)
      .filter(isDefined);
    const targetIndex = this.buildDetectedCounterpartIndex(sourceItems, target);
    return sourceItems.filter((item) => this.counterpartStatus(item, targetIndex) !== 'matched').length;
  }

  private countRedirects(nodes: TreeNode<TopicIaNodeData>[]): number {
    let count = 0;
    const walk = (items: TreeNode<TopicIaNodeData>[]): void => {
      for (const node of items) {
        if (this.isRedirect(node)) count += 1;
        walk(node.children ?? []);
      }
    };
    walk(nodes);
    return count;
  }

  private scrollToDetectedIaIfNeeded(): void {
    if (!this.crawlDiscrepancyCount() && !this.crawlRedirectCount()) return;
    requestAnimationFrame(() => {
      const heading = this.detectedIaHeading()?.nativeElement;
      if (!heading) return;
      heading.focus({ preventScroll: true });
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      heading.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    });
  }

  private bilingualDisplayTree(result: TopicIaResult | null, counterpart: TopicIaResult | null): TreeNode<TopicIaNodeData>[] {
    if (!result) return [];
    const sourceItems = this.flattenDetectedTree(result.tree)
      .map((node) => node.data)
      .filter(isDefined);
    const targetIndex = this.buildDetectedCounterpartIndex(sourceItems, counterpart?.tree ?? []);
    const missingLanguage = getUrlLang(counterpart?.rootUrl ?? '') ?? undefined;
    const expandAll = this.crawlDiscrepancyCount() > 0;
    return result.tree.map((node) => this.cloneDetectedNode(node, 1, expandAll, targetIndex, missingLanguage));
  }

  private storeDetectedNode(node: TreeNode<TopicIaNodeData>): TopicPageDetectedNode {
    return {
      label: String(node.label ?? node.data?.h1 ?? node.data?.url ?? ''),
      url: node.data?.url ?? '',
      visits: node.data?.visits,
      originalParent: node.data?.originalParent,
      dropdownOptionCount: node.data?.dropdownOptionCount,
      httpStatus: node.data?.httpStatus,
      alternateLanguageUrl: node.data?.alternateLanguageUrl,
      finalUrl: node.data?.finalUrl,
      children: (node.children ?? []).map((child) => this.storeDetectedNode(child)),
    };
  }

  private restoreDetectedNode(node: TopicPageDetectedNode): TreeNode<TopicIaNodeData> {
    return {
      label: node.label,
      data: {
        h1: node.label,
        url: node.url,
        visits: node.visits,
        originalParent: node.originalParent,
        dropdownOptionCount: node.dropdownOptionCount,
        httpStatus: node.httpStatus,
        alternateLanguageUrl: node.alternateLanguageUrl,
        finalUrl: node.finalUrl,
      },
      expanded: true,
      children: node.children.map((child) => this.restoreDetectedNode(child)),
    };
  }

  private indexDetectedLevels(tree: TreeNode<TopicIaNodeData>[]): void {
    const levels = new Map<string, number>();
    const walk = (nodes: TreeNode<TopicIaNodeData>[], level: number): void => {
      for (const node of nodes) {
        const url = this.sectionExtractor.normalizeUrl(node.data?.url ?? '');
        if (url) levels.set(url, level);
        if (node.children?.length) walk(node.children, level + 1);
      }
    };
    walk(tree, 0);
    this.detectedLevels = levels;
  }

  private applyIaListStyles(nodes: TreeNode<TopicIaEditorNodeData>[], level = 0): void {
    const darkMode = this.userSettings.darkMode();
    const backgrounds = darkMode ? TOPIC_TREE_BACKGROUNDS_DARK : TOPIC_TREE_BACKGROUNDS_LIGHT;
    for (const node of nodes) {
      const stateBackground = this.suggestionBackground(node, darkMode);
      node.styleClass = `border-2 border-green-500 border-round shadow-2 ${stateBackground ?? backgrounds[level % backgrounds.length]}`;
      if (node.children?.length) this.applyIaListStyles(node.children, level + 1);
    }
  }

  private applyDetectedIaListStyles(nodes: TreeNode<TopicIaNodeData>[], level = 0): void {
    const backgrounds = this.styleTreeNodeService.bgColors;
    for (const node of nodes) {
      node.styleClass = `border-2 border-primary border-round shadow-2 ${backgrounds[level % backgrounds.length]}`;
      if (node.children?.length) this.applyDetectedIaListStyles(node.children, level + 1);
    }
  }

  private cloneDetectedNode(
    node: TreeNode<TopicIaNodeData>,
    level = 1,
    expandAll = false,
    targetIndex: CounterpartIndex = { aliases: new Set(), alternateUrls: new Set() },
    missingLanguage?: 'en' | 'fr',
  ): TreeNode<TopicIaNodeData> {
    const status = node.data ? this.counterpartStatus(node.data, targetIndex) : 'matched';
    const hasIssue = !!missingLanguage && status !== 'matched';
    return {
      ...node,
      data: node.data
        ? {
            ...node.data,
            missingFromLanguage: hasIssue ? missingLanguage : undefined,
            bilingualIssue: hasIssue ? status : undefined,
          }
        : undefined,
      expanded: expandAll || level === 1,
      children: (node.children ?? []).map((child) => this.cloneDetectedNode(child, level + 1, expandAll, targetIndex, missingLanguage)),
    };
  }

  private flattenDetectedTree(nodes: TreeNode<TopicIaNodeData>[]): TreeNode<TopicIaNodeData>[] {
    return nodes.flatMap((node) => [node, ...this.flattenDetectedTree(node.children ?? [])]);
  }

  private buildCounterpartIndex(items: BilingualLinkIdentity[]): CounterpartIndex {
    const index: CounterpartIndex = { aliases: new Set(), alternateUrls: new Set() };
    for (const item of items) this.addCounterpartToIndex(index, item);
    return index;
  }

  private buildDetectedCounterpartIndex(source: TopicIaNodeData[], target: TreeNode<TopicIaNodeData>[]): CounterpartIndex {
    const targetItems = this.flattenDetectedTree(target)
      .map((node) => node.data)
      .filter(isDefined);
    const index = this.buildCounterpartIndex(targetItems);
    const collectPublications = (items: TopicIaNodeData[]) => {
      const publications = new Map<string, TopicIaNodeData[]>();
      for (const item of items) {
        const identity = this.brokenPublicationIdentity(item);
        if (!identity) continue;
        const samePublication = publications.get(identity) ?? [];
        samePublication.push(item);
        publications.set(identity, samePublication);
      }
      return publications;
    };
    const targetPublications = collectPublications(targetItems);
    index.pairedBrokenPublications = new Set();
    for (const [identity, items] of collectPublications(source)) {
      const oppositeIdentity = identity.startsWith('en:') ? 'fr:' + identity.slice(3) : 'en:' + identity.slice(3);
      if (items.length === 1 && targetPublications.get(oppositeIdentity)?.length === 1) {
        index.pairedBrokenPublications.add(items[0]);
      }
    }
    return index;
  }

  private brokenPublicationIdentity(item: TopicIaNodeData): string | undefined {
    if (item.httpStatus !== 404 || !item.url) return undefined;
    const match =
      /^https:\/\/(?:www\.)?canada\.ca\/(?:en\/revenue-agency\/services\/forms-publications|fr\/agence-revenu\/services\/formulaires-publications)\/publications\/([a-z]{1,4}\d{2,6})\.html(?:[?#].*)?$/i.exec(
        item.url,
      );
    const language = match && getUrlLang(item.url);
    return language && match ? `${language}:${match[1].toLowerCase()}` : undefined;
  }

  private addCounterpartToIndex(index: CounterpartIndex, item: BilingualLinkIdentity): void {
    for (const candidate of [item.url, item.finalUrl]) {
      const normalized = this.sectionExtractor.normalizeUrl(candidate ?? '');
      if (normalized) index.aliases.add(normalized);
    }
    const alternate = this.sectionExtractor.normalizeUrl(item.alternateLanguageUrl ?? '');
    if (alternate) index.alternateUrls.add(alternate);
  }

  private counterpartStatus(item: BilingualLinkIdentity, counterpart: CounterpartIndex): BilingualMatchStatus {
    const aliases = [item.url, item.finalUrl].map((candidate) => this.sectionExtractor.normalizeUrl(candidate ?? '')).filter(Boolean);
    const alternate = this.sectionExtractor.normalizeUrl(item.alternateLanguageUrl ?? '');
    if ((alternate && counterpart.aliases.has(alternate)) || aliases.some((alias) => counterpart.alternateUrls.has(alias))) return 'matched';
    if (counterpart.pairedBrokenPublications?.has(item)) return 'matched';
    return alternate || item.httpStatus !== undefined ? 'missing' : 'unpairable';
  }

  private suggestionBackground(node: TreeNode<TopicIaEditorNodeData>, darkMode: boolean): string | null {
    switch (node.data?.diffState) {
      case 'new':
        return darkMode ? 'bg-green-800 hover:bg-green-700 text-white' : 'bg-green-100 hover:bg-green-200 text-black';
      case 'move':
      case 'missingIaMove':
        return darkMode ? 'topic-bg-amber-700 topic-hover-amber-600 text-black' : 'topic-bg-amber-100 topic-hover-amber-200 text-black';
      case 'remove':
        return darkMode ? 'bg-red-700 hover:bg-red-600 text-white' : 'bg-red-100 hover:bg-red-200 text-black';
      default:
        return null;
    }
  }
}

export interface TopicDraftRequest {
  path: string;
  html: string;
  counterpart?: { path: string; plan: TopicPagePlan; introduction: string };
}

interface TopicIaEditorNodeData extends TopicIaNodeData {
  isRoot?: boolean;
  isCategory?: boolean;
  sectionKey?: TopicIaSuggestedSectionKey;
  currentSection?: Exclude<TopicIaSuggestedSectionKey, 'notSuggested'>;
  description?: string;
  missingFromIa?: boolean;
  diffState?: 'suggested' | 'new' | 'match' | 'move' | 'remove' | 'missingIaMatch' | 'missingIaMove';
}

interface BilingualLinkIdentity {
  url?: string;
  finalUrl?: string;
  alternateLanguageUrl?: string;
  httpStatus?: number;
}

interface CounterpartIndex {
  pairedBrokenPublications?: Set<BilingualLinkIdentity>;
  aliases: Set<string>;
  alternateUrls: Set<string>;
}

type BilingualMatchStatus = 'matched' | 'missing' | 'unpairable';

function isDefined<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

const TOPIC_TREE_BACKGROUNDS_LIGHT = [
  'surface-0 hover:surface-100',
  'surface-50 hover:surface-200',
  'surface-100 hover:surface-300',
  'surface-200 hover:surface-400',
  'surface-300 hover:surface-500 text-black',
  'surface-400 hover:surface-600 text-white',
];

const TOPIC_TREE_BACKGROUNDS_DARK = [
  'surface-900 hover:surface-800 text-white',
  'surface-800 hover:surface-700 text-white',
  'surface-700 hover:surface-600 text-white',
  'surface-600 hover:surface-500 text-white',
  'surface-500 hover:surface-400 text-black',
  'surface-400 hover:surface-300 text-black',
];
