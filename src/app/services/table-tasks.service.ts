import { inject, Injectable, signal } from '@angular/core';

import { TreeNode } from 'primeng/api';

import { AirtableService } from './data-sources/airtable.service';
import { FetchService } from './fetch.service';
import { LabelItem } from './style-table.service';

import { getH1 } from '../utilities/html/extract-content.util';
import { generatePath } from '../utilities/html/link.util';

import { TreeNodeData } from '../common/data.model';

export interface FlattenedTasks {
  label: Record<'en' | 'fr', string>;
  includedPages: Record<'en' | 'fr', LabelItem>[];
  missingPages?: Record<'en' | 'fr', LabelItem>[];
  ratio?: number;
}

/**
 * Reviewed: 2026-10-17 (ng21)
 *
 * Flattened version of tasks
 */
@Injectable({ providedIn: 'root' })
export class TableTasksService {
  private readonly airtableService = inject(AirtableService);
  private readonly fetchService = inject(FetchService);

  public readonly tasksWithFewMissing = signal<number | null>(null);
  private readonly labelCache = new Map<string, Promise<Record<'en' | 'fr', LabelItem> | null>>();

  public flattenTasks(tree: TreeNode<TreeNodeData>[]): FlattenedTasks[] {
    const byTask = new Map<string, FlattenedTasks>();
    const outOfScope: { tasks: string[]; page: Record<'en' | 'fr', LabelItem> }[] = [];

    const toPage = (data: TreeNodeData): Record<'en' | 'fr', LabelItem> => ({
      en: { h1: data.prototype?.en.h1 ?? '', doubleH1: data.prototype?.en.doubleH1 ?? '', path: data.path.en },
      fr: { h1: data.prototype?.fr.h1 ?? '', doubleH1: data.prototype?.fr.doubleH1 ?? '', path: data.path.fr },
    });

    const walk = (nodes: TreeNode<TreeNodeData>[]) => {
      for (const node of nodes) {
        const data = node.data;
        if (!data) continue;

        if (data.task?.en.length) {
          const page = toPage(data);

          if (data.status?.inScope === false) {
            outOfScope.push({ tasks: data.task.en, page });
          } else {
            data.task.en.forEach((en, i) => {
              let entry = byTask.get(en);
              if (!entry) {
                entry = { label: { en, fr: data.task?.fr[i] ?? '' }, includedPages: [] };
                byTask.set(en, entry);
              }
              entry.includedPages.push(page);
            });
          }
        }

        if (node.children?.length) walk(node.children);
      }
    };

    walk(tree);

    for (const { tasks, page } of outOfScope) {
      for (const en of tasks) byTask.get(en)?.includedPages.push(page);
    }

    return [...byTask.values()];
  }

  /** Merge missing pages into the table with labels */
  public async mergeMissingPages(rows: FlattenedTasks[]): Promise<FlattenedTasks[]> {
    await this.airtableService.fetchTasks();
    const merged: FlattenedTasks[] = [];
    for (const row of rows) merged.push(await this.mergeRow(row));
    this.tasksWithFewMissing.set(
      merged.filter((r) => {
        const ratio = r.ratio ?? 0;
        return ratio >= 0.9 && ratio < 1;
      }).length,
    );
    return merged;
  }

  /** Merge 1 row into the table */
  private async mergeRow(row: FlattenedTasks): Promise<FlattenedTasks> {
    const task = this.airtableService.searchTasks(row.label.en, 'en')[0];
    if (!task?.urlsEN.length) return row;

    const included = new Set(row.includedPages.map((p) => generatePath(p.en.path)));
    const missingUrls = task.urlsEN.map((enUrl, i) => ({ enUrl, frUrl: task.urlsFR[i] ?? '' })).filter(({ enUrl }) => !included.has(generatePath(enUrl)));

    const missingPages: Record<'en' | 'fr', LabelItem>[] = [];
    for (const { enUrl, frUrl } of missingUrls) {
      const labels = await this.getLabels(enUrl, frUrl);
      if (labels) {
        if (!included.has(labels.en.path)) {
          missingPages.push(labels);
        }
      }
    }

    const found = task.urlsEN.length - missingUrls.length;
    const total = found + missingPages.length;
    return { ...row, missingPages, ratio: total ? found / total : undefined };
  }

  /** Fetch labels for missing pages from Canada.ca */
  private async fetchLabels(enUrl: string, frUrl: string): Promise<Record<'en' | 'fr', LabelItem> | null> {
    try {
      const enResponse = await this.fetchService.fetchContentAndStatus(enUrl, 'prod', 1);
      if (!enResponse.doc) return null;

      const frResponse = frUrl ? await this.fetchService.fetchContentAndStatus(frUrl, 'prod', 1) : null;
      const en = getH1(enResponse.doc);
      const fr = frResponse ? getH1(frResponse.doc) : { h1: '' };
      return {
        en: { h1: en.h1, doubleH1: en.doubleH1 ?? '', path: generatePath(enResponse.finalUrl ?? enUrl) },
        fr: { h1: fr.h1, doubleH1: fr.doubleH1 ?? '', path: generatePath(frResponse?.finalUrl ?? frUrl) },
      };
    } catch {
      return null;
    }
  }

  /** Get labels from cache if available or fetch from Canada.ca */
  private getLabels(enUrl: string, frUrl: string): Promise<Record<'en' | 'fr', LabelItem> | null> {
    const key = `${enUrl}|${frUrl}`;
    let pending = this.labelCache.get(key);
    if (!pending) {
      pending = this.fetchLabels(enUrl, frUrl).then((labels) => {
        if (!labels) this.labelCache.delete(key); // don't keep failures
        return labels;
      });
      this.labelCache.set(key, pending);
    }
    return pending;
  }

  /** Clear label cache for missing pages */
  public clearLabelCache(): void {
    this.labelCache.clear();
  }
}
