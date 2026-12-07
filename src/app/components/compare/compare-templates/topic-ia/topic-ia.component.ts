import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { TranslatePipe } from '@ngx-translate/core';

import { MenuItem, TreeDragDropService, TreeNode } from 'primeng/api';
import { BreadcrumbModule } from 'primeng/breadcrumb';
import { ButtonModule } from 'primeng/button';
import { InputNumberModule } from 'primeng/inputnumber';
import { MessageModule } from 'primeng/message';
import { ProgressBarModule } from 'primeng/progressbar';
import { TableModule } from 'primeng/table';
import { TreeModule, TreeNodeDropEvent } from 'primeng/tree';

import { TopicIaNodeData, TopicIaResult, TopicIaService, TopicIaSuggestedSectionKey } from '../../../../services/topic-ia.service';
import { TopicPageCurrentLink, TopicPageSectionExtractorService } from '../../../../services/topic-page-section-extractor.service';
import { ProjectStateService } from '../../../../services/project-state.service';

import { TopicPageDetectedNode, TopicPagePlan, TopicPagePlanItem, TopicPagePlanSection } from '../../../../common/data.model';

import { generateUrl } from '../../../../utilities/html/link.util';

@Component({
  selector: 'aida-topic-ia',
  imports: [FormsModule, TranslatePipe, BreadcrumbModule, ButtonModule, InputNumberModule, MessageModule, ProgressBarModule, TableModule, TreeModule],
  providers: [TreeDragDropService],
  templateUrl: './topic-ia.component.html',
  styleUrl: './topic-ia.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TopicIaComponent {
  private readonly topicIaService = inject(TopicIaService);
  private readonly sectionExtractor = inject(TopicPageSectionExtractorService);
  private readonly projectState = inject(ProjectStateService);
  private currentSections = new Map<string, TopicPageCurrentLink>();
  private loadedPagePath = '';

  readonly sourceHtml = input('');
  readonly pagePath = input.required<string>();

  protected depth = 3;
  protected readonly loading = signal(false);
  protected readonly progress = signal(0);
  protected readonly result = signal<TopicIaResult | null>(null);
  protected readonly suggestionTree = signal<TreeNode<TopicIaEditorNodeData>[]>([]);
  protected readonly existingTopicPage = signal(false);
  protected readonly parentLinkFound = signal<boolean | null>(null);
  protected readonly error = signal(false);
  protected readonly canonicalUrl = computed(() => {
    const path = this.pagePath();
    return path ? generateUrl(path, 'live') : '';
  });
  protected readonly breadcrumb = computed<MenuItem[]>(() =>
    (this.result()?.breadcrumb ?? []).map((item) => ({
      label: item.label,
      url: item.url,
      target: '_blank',
    })),
  );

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
    if (!rootUrl || this.loading()) return;
    this.loading.set(true);
    this.progress.set(0);
    this.error.set(false);
    this.parentLinkFound.set(null);

    try {
      const result = await this.topicIaService.buildIaTree(rootUrl, this.depth, {
        onStart: () => this.progress.set(5),
        onProgress: (processed, total) => this.progress.set(total ? Math.max(5, Math.round((processed / total) * 100)) : 5),
        onDone: () => this.progress.set(100),
      });
      const parentLinkFound = await this.topicIaService.isLinkedFromBreadcrumbParent(result.breadcrumb, rootUrl);
      this.result.set(result);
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
      this.applySuggestionStates(suggestionTree);
      this.suggestionTree.set(suggestionTree);
      this.parentLinkFound.set(parentLinkFound);
      this.saveTopicPagePlan();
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
    return visits === undefined ? null : new Intl.NumberFormat('en-CA').format(visits);
  }

  protected sectionLabelKey(node: TreeNode<TopicIaEditorNodeData>): string {
    return `editPages.templates.topicIa.suggested.${node.data?.sectionKey}`;
  }

  protected handleSuggestionDrop(event: TreeNodeDropEvent): void {
    const dragNode = event.dragNode as TreeNode<TopicIaEditorNodeData> | undefined;
    const dropNode = event.dropNode as TreeNode<TopicIaEditorNodeData> | undefined;
    if (!dragNode || !dropNode || dragNode.data?.isCategory) return;

    const dropOnCategory = dropNode.data?.isCategory === true;
    const dropWithinCategory = (dropNode.parent as TreeNode<TopicIaEditorNodeData> | undefined)?.data?.isCategory === true;
    if (!dropOnCategory && !dropWithinCategory) return;

    const dropRow = event.originalEvent?.currentTarget;
    if (dropOnCategory && dropRow instanceof HTMLElement && event.originalEvent) {
      const bounds = dropRow.getBoundingClientRect();
      const pointerY = event.originalEvent.clientY - bounds.top;
      const droppedBeforeOrAfter = pointerY < bounds.height * 0.25 || pointerY > bounds.height * 0.75;
      if (droppedBeforeOrAfter) return;
    }

    event.accept?.();
    const category = dropOnCategory ? dropNode : (dropNode.parent as TreeNode<TopicIaEditorNodeData>);
    category.expanded = true;
    this.applySuggestionStates(this.suggestionTree());
    this.suggestionTree.set([...this.suggestionTree()]);
    this.saveTopicPagePlan();
  }

  protected previousSectionLabelKey(node: TreeNode<TopicIaEditorNodeData>): string {
    return `editPages.templates.topicIa.suggested.${node.data?.currentSection}`;
  }

  private addCurrentLinksMissingFromIa(tree: TreeNode<TopicIaEditorNodeData>[]): void {
    if (!this.existingTopicPage()) return;
    const existingUrls = new Set(
      tree.flatMap((category) => category.children ?? []).map((node) => this.sectionExtractor.normalizeUrl(node.data?.url ?? '')).filter(Boolean),
    );

    for (const [url, current] of this.currentSections) {
      if (existingUrls.has(url)) continue;
      const category = tree.find((node) => node.data?.sectionKey === current.section);
      if (!category) continue;
      category.children ??= [];
      category.children.push({
        label: current.label,
        data: {
          h1: current.label,
          url,
          visits: this.topicIaService.getVisitsForUrl(url) ?? undefined,
          description: current.description,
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
      category.styleClass = targetSection === 'mostRequested' ? 'topic-suggestion-category topic-suggestion-most-requested' : 'topic-suggestion-category';
      for (const node of category.children ?? []) {
        const current = this.currentSections.get(this.sectionExtractor.normalizeUrl(node.data?.url ?? ''));
        if (node.data) {
          node.data.currentSection = current?.section;
          node.data.description ??= current?.description;
          node.data.diffState = !this.existingTopicPage()
            ? 'suggested'
            : node.data.missingFromIa
              ? current?.section === targetSection
                ? 'missingIaMatch'
                : 'missingIaMove'
              : !current
                ? 'new'
                : targetSection === 'notSuggested'
                  ? 'remove'
                  : current.section === targetSection
                    ? 'match'
                    : 'move';
          node.styleClass = `topic-suggestion-page topic-suggestion-${node.data.diffState}`;
        }
      }
    }
    this.groupNotSuggestedPillRows(tree);
  }

  private groupNotSuggestedPillRows(tree: TreeNode<TopicIaEditorNodeData>[]): void {
    const notSuggested = tree.find((node) => node.data?.sectionKey === 'notSuggested');
    if (!notSuggested?.children?.length) return;
    const hasPill = (node: TreeNode<TopicIaEditorNodeData>): boolean =>
      node.data?.missingFromIa === true ||
      (!!node.data?.currentSection && ['move', 'remove', 'missingIaMove'].includes(node.data.diffState ?? ''));
    notSuggested.children = [
      ...notSuggested.children.filter(hasPill),
      ...notSuggested.children.filter((node) => !hasPill(node)),
    ];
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
          isCategory: false,
        },
        draggable: true,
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
    };
  }

  private saveTopicPagePlan(): void {
    const result = this.result();
    const path = this.pagePath();
    if (!result || !path) return;
    const plan: TopicPagePlan = {
      schemaVersion: 1,
      rootUrl: result.rootUrl,
      depth: result.depth,
      crawledAt: result.crawledAt,
      sourceLanguage: /(^|\/)fr(\/|$)/i.test(path) ? 'fr' : 'en',
      existingTopicPage: this.existingTopicPage(),
      visitsLoaded: result.visitsLoaded,
      breadcrumb: result.breadcrumb.map((item) => ({ ...item })),
      parentLinkFound: this.parentLinkFound(),
      brokenLinks: result.brokenLinks.map((item) => ({ ...item })),
      detectedIa: result.tree.map((node) => this.storeDetectedNode(node)),
      sections: this.suggestionTree().map((category) => ({
        key: category.data!.sectionKey!,
        items: (category.children ?? []).map((node) => this.planItemFromNode(node)),
      })),
    };
    this.projectState.setTopicPagePlan(path, plan);
  }

  private loadSavedPlan(path: string): void {
    const plan = path ? this.projectState.getTopicPagePlan(path) : null;
    if (!plan) {
      this.result.set(null);
      this.suggestionTree.set([]);
      this.currentSections = new Map();
      this.existingTopicPage.set(false);
      this.parentLinkFound.set(null);
      return;
    }

    this.depth = plan.depth;
    this.currentSections = new Map();
    for (const section of plan.sections) {
      for (const item of section.items) {
        if (!item.currentSection) continue;
        this.currentSections.set(this.sectionExtractor.normalizeUrl(item.url), {
          section: item.currentSection,
          label: item.label,
          description: item.description,
        });
      }
    }

    const suggestionTree = this.buildSuggestionTree(plan.sections);
    this.existingTopicPage.set(plan.existingTopicPage);
    this.applySuggestionStates(suggestionTree);
    this.suggestionTree.set(suggestionTree);
    this.parentLinkFound.set(plan.parentLinkFound);
    this.result.set({
      rootUrl: plan.rootUrl,
      depth: plan.depth,
      tree: plan.detectedIa.map((node) => this.restoreDetectedNode(node)),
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
          },
          children: [],
        })),
      })),
      visitsLoaded: plan.visitsLoaded,
      crawledAt: plan.crawledAt,
    });
  }

  private storeDetectedNode(node: TreeNode<TopicIaNodeData>): TopicPageDetectedNode {
    return {
      label: String(node.label ?? node.data?.h1 ?? node.data?.url ?? ''),
      url: node.data?.url ?? '',
      visits: node.data?.visits,
      originalParent: node.data?.originalParent,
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
      },
      expanded: true,
      children: node.children.map((child) => this.restoreDetectedNode(child)),
    };
  }
}

interface TopicIaEditorNodeData extends TopicIaNodeData {
  isCategory?: boolean;
  sectionKey?: TopicIaSuggestedSectionKey;
  currentSection?: Exclude<TopicIaSuggestedSectionKey, 'notSuggested'>;
  description?: string;
  missingFromIa?: boolean;
  diffState?: 'suggested' | 'new' | 'match' | 'move' | 'remove' | 'missingIaMatch' | 'missingIaMove';
}
