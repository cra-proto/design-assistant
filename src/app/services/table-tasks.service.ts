import { inject, Injectable, signal } from '@angular/core';

import { TreeNode } from 'primeng/api';

import { TaskPage, TasksService } from './data-sources/tasks.service';
import { LabelItem } from './style-table.service';

import { generatePath, normalizeUrl, ORIGIN } from '../utilities/html/link.util';

import { TreeNodeData } from '../common/data.model';

export interface FlattenedTasks {
  taskId: string;
  label: Record<'en' | 'fr', string>;
  includedPages: Record<'en' | 'fr', LabelItem>[];
  missingPages?: Record<'en' | 'fr', LabelItem>[];
  ratio?: number;
}

/** One comparison key for project paths (en/foo.html) and task index paths (/en/foo) */
const pageKey = (path: string): string => normalizeUrl(`${ORIGIN}/${path.replace(/^\/+/, '')}`);

/**
 * Reviewed: 2026-10-17 (ng21)
 *
 * Flattened version of tasks
 */
@Injectable({ providedIn: 'root' })
export class TableTasksService {
  private readonly tasksService = inject(TasksService);

  public readonly tasksWithFewMissing = signal<number | null>(null);

  public flattenTasks(tree: TreeNode<TreeNodeData>[]): FlattenedTasks[] {
    const byTask = new Map<string, FlattenedTasks>();
    const outOfScope: { taskIds: string[]; page: Record<'en' | 'fr', LabelItem> }[] = [];

    const toPage = (data: TreeNodeData): Record<'en' | 'fr', LabelItem> => ({
      en: { h1: data.prototype?.en.h1 ?? '', doubleH1: data.prototype?.en.doubleH1 ?? '', path: data.path.en },
      fr: { h1: data.prototype?.fr.h1 ?? '', doubleH1: data.prototype?.fr.doubleH1 ?? '', path: data.path.fr },
    });

    const walk = (nodes: TreeNode<TreeNodeData>[]) => {
      for (const node of nodes) {
        const data = node.data;
        if (!data) continue;

        if (data.tasks?.length) {
          const page = toPage(data);

          if (data.status?.inScope === false) {
            outOfScope.push({ taskIds: data.tasks.map((task) => task.taskId), page });
          } else {
            for (const task of data.tasks) {
              let entry = byTask.get(task.taskId);
              if (!entry) {
                entry = { taskId: task.taskId, label: { en: task.nameEN, fr: task.nameFR }, includedPages: [] };
                byTask.set(task.taskId, entry);
              }
              entry.includedPages.push(page);
            }
          }
        }

        if (node.children?.length) walk(node.children);
      }
    };

    walk(tree);

    for (const { taskIds, page } of outOfScope) {
      for (const id of taskIds) byTask.get(id)?.includedPages.push(page);
    }

    return [...byTask.values()];
  }

  /** Merge missing pages into the table with labels */
  public async mergeMissingPages(rows: FlattenedTasks[]): Promise<FlattenedTasks[]> {
    const merged: FlattenedTasks[] = [];
    for (let i = 0; i < rows.length; i += 10) {
      merged.push(...(await Promise.all(rows.slice(i, i + 10).map((row) => this.mergeRow(row)))));
    }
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
    let pages: TaskPage[];
    try {
      pages = await this.tasksService.getAllTaskPages(row.taskId);
    } catch {
      return row; // leaves ratio undefined, so the cell shows a dash
    }
    if (!pages.length) return row;

    console.log(pages);

    const byPath = new Map(pages.map((p) => [p.path, p]));
    const included = new Set(row.includedPages.flatMap((p) => [pageKey(p.en.path), pageKey(p.fr.path)]));

    // English pages first, so each pair is keyed by its English page when the task has one
    const sorted = [...pages].sort((a, b) => (a.lang === 'en' ? 0 : 1) - (b.lang === 'en' ? 0 : 1));
    const seen = new Set<string>();
    const missingPages: Record<'en' | 'fr', LabelItem>[] = [];
    let found = 0;

    for (const p of sorted) {
      const enPath = p.lang === 'en' ? p.path : (p.oppPath ?? '');
      const frPath = p.lang === 'fr' ? p.path : (p.oppPath ?? '');
      if ((enPath && seen.has(enPath)) || (frPath && seen.has(frPath))) continue;
      seen.add(enPath);
      seen.add(frPath);

      if ((enPath && included.has(pageKey(enPath))) || (frPath && included.has(pageKey(frPath)))) {
        found++;
        continue;
      }

      const en = byPath.get(enPath);
      const fr = byPath.get(frPath);
      missingPages.push({
        en: { h1: en?.h1 ?? '', doubleH1: en?.doubleH1 ?? '', path: enPath ? generatePath(pageKey(enPath)) : '' },
        fr: { h1: fr?.h1 ?? '', doubleH1: fr?.doubleH1 ?? '', path: frPath ? generatePath(pageKey(frPath)) : '' },
      });
    }

    const total = found + missingPages.length;
    return { ...row, missingPages, ratio: total ? found / total : undefined };
  }
}
