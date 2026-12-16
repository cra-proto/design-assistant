import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';

import { firstValueFrom } from 'rxjs';

import { Paged } from './links.service';

import { environment } from '../../../environments/environment';

export interface TaskSummary {
  taskId: string;
  nameEN: string;
  nameFR: string;
  countEN: number;
  countFR: number;
}

export interface TaskPage {
  path: string;
  lang: string;
  oppPath?: string;
  h1?: string;
  doubleH1?: string;
}

export interface PageTask {
  taskId: string;
  nameEN: string;
  nameFR: string;
}

export interface BatchPageTasks {
  tasks: Map<string, PageTask[]>; // keyed by the input path or URL
  invalid: string[]; // inputs that weren't Canada.ca paths or URLs
}

const BATCH_SIZE = 100; // the API's per-request limit

/** Lookups against the task DB (synced daily from Airtable, published pages only). Every `path` can be a path or a full Canada.ca URL. Errors are thrown for the caller to handle.
 *  INDEXING OF H1 DATA IS NOT COMPLETE. WAIT UNTIL DEC 21, 2026 TO PUSH INTEGRATIONS LIVE
 */
@Injectable({ providedIn: 'root' })
export class TasksService {
  private readonly http = inject(HttpClient);

  private readonly FUNCTION_URL = environment.linksFunctionUrl;

  /** Session caches (the index only changes once a day) */
  private taskList?: Promise<TaskSummary[]>;
  private readonly taskPages = new Map<string, Promise<TaskPage[]>>();

  /** Builds a query string for task lookups */
  private get<T>(lookup: string, extra: Record<string, string | undefined> = {}): Promise<T> {
    let params = new HttpParams({ fromObject: { lookup } });
    for (const [key, value] of Object.entries(extra)) {
      if (value !== undefined) params = params.set(key, value);
    }
    return firstValueFrom(this.http.get<T>(this.FUNCTION_URL, { params }));
  }

  /** Get all pages (fetched consecutively using cursor from the previous response) */
  private async loadAll<T>(getPage: (cursor?: string) => Promise<Paged<T>>, cursor?: string): Promise<T[]> {
    const items: T[] = [];
    do {
      const page = await getPage(cursor);
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return items;
  }

  /** Gets the first 2000 tasks with their page counts */
  private getTasks(cursor?: string): Promise<Paged<TaskSummary>> {
    return this.get('tasks', { cursor });
  }

  /** Gets every task with their page counts. (cached for the session)
   *
   *  Use to populate the task dropdown menu
   */
  public getAllTasks(refresh = false): Promise<TaskSummary[]> {
    if (refresh || !this.taskList) {
      const request = this.loadAll((next) => this.getTasks(next));
      this.taskList = request;
      request.catch(() => {
        if (this.taskList === request) this.taskList = undefined;
      });
    }
    return this.taskList;
  }

  /** Gets the first 2000 live pages associated to a task (including H1 and opp lang path) */
  private getTaskPages(taskId: string, cursor?: string): Promise<Paged<TaskPage>> {
    return this.get('taskPages', { taskId, cursor });
  }

  /** Gets all live pages associated with a task (including H1 and opp lang path)
   *
   *  Results are cached per task for the session to prevent duplicate lookups (data only changes overnight)
   * */
  public getAllTaskPages(taskId: string, refresh = false): Promise<TaskPage[]> {
    let request = this.taskPages.get(taskId);
    if (refresh || !request) {
      request = this.loadAll((next) => this.getTaskPages(taskId, next));
      this.taskPages.set(taskId, request);
      const current = request;
      current.catch(() => {
        if (this.taskPages.get(taskId) === current) this.taskPages.delete(taskId);
      });
    }
    return request;
  }

  /** Gets tasks for a single page
   *
   *  Accepts a path or a full Canada.ca URL
   */
  public async getPageTasks(path: string): Promise<PageTask[]> {
    const result = await this.get<{ path: string; items: PageTask[] }>('pageTasks', { path });
    return result.items;
  }

  /** Gets tasks for an array of pages (sent in batches of 100)
   *
   *  Use to map tasks to pages when adding pages to a project
   */
  public async getPageTasksBatch(paths: string[]): Promise<BatchPageTasks> {
    const unique = [...new Set(paths)];
    const batches: string[][] = [];
    for (let i = 0; i < unique.length; i += BATCH_SIZE) batches.push(unique.slice(i, i + BATCH_SIZE));

    const responses = await Promise.all(
      batches.map((batch) =>
        firstValueFrom(
          this.http.post<{ items: { input: string; path: string; tasks: PageTask[] }[]; invalid: string[] }>(this.FUNCTION_URL, {
            lookup: 'pageTasks',
            paths: batch,
          }),
        ),
      ),
    );

    const result: BatchPageTasks = { tasks: new Map(), invalid: [] };
    for (const { items, invalid } of responses) {
      for (const { input, tasks } of items) result.tasks.set(input, tasks);
      result.invalid.push(...invalid);
    }
    return result;
  }

  /** Gets tasks for each English/French page pair (paths or URLs), merged across both languages and de-duplicated by ID */
  public async getTasksForPairs(pairs: { en?: string; fr?: string }[]): Promise<PageTask[][]> {
    const urls = pairs.flatMap(({ en, fr }) => [en, fr]).filter((url): url is string => !!url);
    if (!urls.length) return pairs.map(() => []);
    const { tasks } = await this.getPageTasksBatch(urls);
    return pairs.map(({ en, fr }) => {
      const byId = new Map<string, PageTask>();
      for (const task of [...(tasks.get(en ?? '') ?? []), ...(tasks.get(fr ?? '') ?? [])]) byId.set(task.taskId, task);
      return [...byId.values()];
    });
  }
}
