import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { TranslatePipe } from '@ngx-translate/core';

import { BadgeModule } from 'primeng/badge';
import { ButtonModule, ButtonSeverity } from 'primeng/button';
import { DrawerModule } from 'primeng/drawer';
import { TableModule } from 'primeng/table';
import { TooltipModule } from 'primeng/tooltip';

import { SettingsProjectComponent } from '../settings-project/settings-project.component';

import { ProjectCacheService } from '../../services/project-cache.service';
import { ProjectStateService } from '../../services/project-state.service';
import { TableTasksService } from '../../services/table-tasks.service';
import { IaDiagramService } from '../../views/tasks/ia-diagram/ia-diagram.service';

import { AidaLinks } from '../../common/aidaLinks.config';

@Component({
  selector: 'aida-view-pages',
  imports: [RouterLink, TranslatePipe, BadgeModule, ButtonModule, DrawerModule, TableModule, TooltipModule, SettingsProjectComponent],
  templateUrl: './view-pages.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ViewPagesComponent {
  private readonly projectState = inject(ProjectStateService);
  protected readonly projectCache = inject(ProjectCacheService);
  protected readonly iaDiagram = inject(IaDiagramService);
  private readonly tableTasksService = inject(TableTasksService);
  protected readonly AidaLinks = AidaLinks;

  //Input
  public readonly showInventory = input<boolean>(true);

  //UI elements
  protected readonly inScopePageCount = computed(() => this.projectState.getProject().inScopePages);
  protected readonly outOfScopePageCount = computed(() => this.projectState.getProject().baselinePages - this.projectState.getProject().inScopePages);
  protected showUrls = false;
  protected readonly incompleteTasks = computed<{ badge: string; severity: ButtonSeverity } | undefined>(() => {
    const count = this.tableTasksService.tasksWithFewMissing();
    if (count === null) return { badge: '?', severity: 'info' };
    return count > 0 ? { badge: count.toString(), severity: 'danger' } : undefined;
  });

  //URL drawer - Both languages
  protected readonly pairedPagesForTable = computed(() => this.projectState.getPairedPages(this.projectCache.selectedSource(), this.projectCache.selectedScope()));

  //URL drawer - One language
  protected readonly singlePagesForList = computed(() => {
    const lang = this.projectCache.selectedLang();
    return this.projectState.getAllPages(lang, this.projectCache.selectedSource(), this.projectCache.selectedScope());
  });

  protected readonly singlePageCount = computed(() => {
    return this.singlePagesForList().length;
  });

  //URL drawer - Copy
  protected async copyToClipboard(lang: 'en' | 'fr' | 'both'): Promise<void> {
    const pairs = this.pairedPagesForTable();
    let text;
    if (lang === 'both') {
      text = pairs.map((pair) => `${pair.en.url}\t${pair.fr.url}`).join('\r\n');
    } else {
      text = pairs.map((pair) => `${pair[lang].url}`).join('\r\n');
    }
    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      console.error('Failed to copy to clipboard:', error);
    }
  }
}
