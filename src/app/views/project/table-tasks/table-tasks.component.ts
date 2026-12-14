import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, resource, signal } from '@angular/core';

import { TranslatePipe } from '@ngx-translate/core';

import { TableModule } from 'primeng/table';

import { ProjectCacheService } from '../../../services/project-cache.service';
import { ProjectStateService } from '../../../services/project-state.service';
import { StyleCardService } from '../../../services/style-card.service';
import { rowsPerPageOptions, trackStuck } from '../../../services/style-table.service';
import { TableTasksService } from '../../../services/table-tasks.service';

import { TooltipDirective } from '../../../common/core/tooltip.directive';

@Component({
  selector: 'aida-tasks',
  imports: [CommonModule, TranslatePipe, TableModule, TooltipDirective],
  templateUrl: 'table-tasks.component.html',
  styleUrl: '../../../../sticky.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TableTasksComponent {
  private readonly projectState = inject(ProjectStateService);
  protected readonly projectCache = inject(ProjectCacheService);
  private readonly tableTasks = inject(TableTasksService);
  protected readonly styleCardService = inject(StyleCardService);

  /* Search term for filtering table rows */
  protected readonly searchTerm = signal<string>('');
  /** Tracks if sticky content is currently stuck to X or Y axis*/
  protected readonly stuck = trackStuck();
  /** Count of how many filters are applied */
  protected readonly filterCount = computed(() => (this.searchTerm() ? 1 : 0).toString());
  /** Controls visibility of row and column filter drawer */
  protected showDrawer = false;

  /** All table rows */
  protected readonly rows = computed(() => {
    return this.tableTasks.flattenTasks(this.projectState.getProject().projectData);
  });

  /** Rows with missing pages and ratio merged in (loads after initial rows) */
  protected readonly taskDetails = resource({
    params: () => this.rows(),
    loader: ({ params }) => this.tableTasks.mergeMissingPages(params),
  });

  /** Merged rows once loaded, initial rows until then */
  protected readonly displayRows = computed(() => this.taskDetails.value() ?? this.rows());

  /** Set max rows per page to the total tasks in project */
  protected get rowsPerPageOptions(): number[] {
    return rowsPerPageOptions(this.rows().length);
  }

  /** Filters on task label in the current UI language */
  protected readonly filterFields = computed(() => [`label.${this.projectCache.uiLang()}`]);
}
