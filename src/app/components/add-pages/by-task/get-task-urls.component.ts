import { ChangeDetectionStrategy, Component, computed, effect, inject, linkedSignal, OnInit, resource, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { TranslatePipe } from '@ngx-translate/core';

import { AutoCompleteCompleteEvent, AutoCompleteModule, AutoCompleteSelectEvent, AutoCompleteUnselectEvent } from 'primeng/autocomplete';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { IftaLabelModule } from 'primeng/iftalabel';
import { ProgressSpinnerModule } from 'primeng/progressspinner';
import { TagModule } from 'primeng/tag';

import { TasksService } from '../../../services/data-sources/tasks.service';
import { ProjectCacheService } from '../../../services/project-cache.service';
import { ProjectStateService } from '../../../services/project-state.service';
import { AddUrlsService } from '../by-url/add-urls.service';

import { normalizeUrl, ORIGIN } from '../../../utilities/html/link.util';

export interface TaskOption {
  id: number;
  label: string;
  urlCount: number;
}

@Component({
  selector: 'aida-get-task-urls',
  standalone: true,
  imports: [FormsModule, TranslatePipe, AutoCompleteModule, ButtonModule, CheckboxModule, IftaLabelModule, ProgressSpinnerModule, TagModule],
  templateUrl: './get-task-urls.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GetTaskUrlsComponent implements OnInit {
  // Services
  private readonly projectState = inject(ProjectStateService);
  private readonly projectCache = inject(ProjectCacheService);
  private readonly addUrlsService = inject(AddUrlsService);
  private readonly tasksService = inject(TasksService);

  // Signals
  protected readonly filteredTasks = signal<TaskOption[]>([]);
  protected readonly selectedTasks = signal<TaskOption[]>([]);
  protected readonly selectedTaskIds = signal<number[]>([]);

  /** Loads task list on first interaction */
  private readonly loadRequested = signal(false);

  constructor() {
    // Keep selected chips in sync with the UI language
    effect(() => {
      const ids = this.selectedTaskIds();
      const options = this.taskOptions();
      this.selectedTasks.set(ids.map((id) => options.find((opt) => opt.id === id)).filter((opt): opt is TaskOption => !!opt));
    });
  }

  ngOnInit() {
    this.onAutocompleteInteraction(); //disable this if we want to wait for user interaction before loading data
  }

  /** Sets load requested signal to true */
  protected onAutocompleteInteraction() {
    this.loadRequested.set(true);
  }

  /** All tasks with their page count */
  protected readonly tasks = resource({
    params: () => this.loadRequested() || undefined,
    loader: () => this.tasksService.getAllTasks(),
  });

  /** All tasks in the UI language, sorted for that language */
  protected readonly taskOptions = computed<TaskOption[]>(() => {
    const lang = this.projectCache.uiLang();
    return (this.tasks.value() ?? [])
      .map((t) => ({
        id: Number(t.taskId),
        label: lang === 'en' ? t.nameEN : t.nameFR,
        urlCount: lang === 'en' ? t.countEN : t.countFR,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, lang));
  });

  /** Pages for every selected task, loaded (and cached) per task */
  private readonly selectedPages = resource({
    params: () => {
      const ids = this.selectedTaskIds();
      return ids.length ? ids : undefined;
    },
    loader: ({ params }) => Promise.all(params.map((id) => this.tasksService.getAllTaskPages(String(id)))),
  });

  /** URLs in the UI language that aren't already in scope; resets whenever the selection or language changes */
  protected readonly taskUrls = linkedSignal(() => {
    const lang = this.projectCache.uiLang();
    const inScope = new Set(this.projectState.getAllPages(lang, 'live', 'inScope').map((page) => normalizeUrl(page.url)));
    const urls = (this.selectedPages.value() ?? [])
      .flat()
      .filter((p) => p.lang === lang)
      .map((p) => normalizeUrl(`${ORIGIN}${p.path}`));
    return [...new Set(urls)].map((url) => ({ url, inScope: inScope.has(url), selected: !inScope.has(url) })).sort((a, b) => Number(a.inScope) - Number(b.inScope));
  });

  protected readonly taskUrlsLoading = computed(() => this.selectedPages.isLoading());

  protected filterTasks(event: AutoCompleteCompleteEvent) {
    const query = event.query.trim().toLowerCase();
    this.filteredTasks.set(this.taskOptions().filter((t) => !query || t.label.toLowerCase().includes(query)));
  }

  /** Add selected task id to signal @selectedTaskIds */
  protected onTaskSelect(event: AutoCompleteSelectEvent) {
    const taskOption = event.value as TaskOption;
    this.selectedTaskIds.update((ids) => [...ids, taskOption.id]);
  }

  /** Remove unselected task id from signal @selectedTaskIds */
  protected onTaskUnselect(event: AutoCompleteUnselectEvent) {
    const taskOption = event.value as TaskOption;
    this.selectedTaskIds.update((ids) => ids.filter((id) => id !== taskOption.id));
  }

  /** Toggle if a task URL checkbox is selected */
  protected toggleTaskUrl(index: number, selected: boolean) {
    this.taskUrls.update((urls) => {
      const updated = [...urls];
      updated[index] = { ...updated[index], selected };
      return updated;
    });
  }

  /** Count selected task URL checkboxes */
  protected readonly selectedTaskUrlsCount = computed(() => this.taskUrls().filter((task) => task.selected).length);

  /** Append selected URL checkboxes to add pages input and reset signals */
  protected addUrlsToProject() {
    const selectedUrls = this.taskUrls()
      .filter((item) => item.selected)
      .map((item) => item.url);
    this.addUrlsService.appendUrlsToInput(selectedUrls);
    // Clear selection after adding
    this.selectedTaskIds.set([]);
    this.selectedTasks.set([]);
    this.taskUrls.set([]);
  }
}
