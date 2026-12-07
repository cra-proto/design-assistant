import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { TranslatePipe } from '@ngx-translate/core';

import { MenuItem, TreeNode } from 'primeng/api';
import { BreadcrumbModule } from 'primeng/breadcrumb';
import { ButtonModule } from 'primeng/button';
import { InputNumberModule } from 'primeng/inputnumber';
import { MessageModule } from 'primeng/message';
import { ProgressBarModule } from 'primeng/progressbar';
import { TableModule } from 'primeng/table';
import { TreeModule } from 'primeng/tree';

import { TopicIaNodeData, TopicIaResult, TopicIaService, TopicIaSuggestedSection } from '../../../../services/topic-ia.service';

import { generateUrl } from '../../../../utilities/html/link.util';

@Component({
  selector: 'aida-topic-ia',
  imports: [FormsModule, TranslatePipe, BreadcrumbModule, ButtonModule, InputNumberModule, MessageModule, ProgressBarModule, TableModule, TreeModule],
  templateUrl: './topic-ia.component.html',
  styleUrl: './topic-ia.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TopicIaComponent {
  private readonly topicIaService = inject(TopicIaService);

  readonly sourceHtml = input('');
  readonly pagePath = input.required<string>();

  protected depth = 3;
  protected readonly loading = signal(false);
  protected readonly progress = signal(0);
  protected readonly result = signal<TopicIaResult | null>(null);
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
      this.parentLinkFound.set(parentLinkFound);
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

  protected sectionLabelKey(section: TopicIaSuggestedSection): string {
    return `editPages.templates.topicIa.suggested.${section.key}`;
  }
}
