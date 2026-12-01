import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { marker } from '@colsen1991/ngx-translate-extract-marker';
import { TranslatePipe } from '@ngx-translate/core';

import { MessageModule } from 'primeng/message';
import { TableModule } from 'primeng/table';
import { ToggleButtonModule } from 'primeng/togglebutton';

import { LinkRow } from './compare-links';

@Component({
  selector: 'aida-compare-links',
  imports: [FormsModule, TranslatePipe, MessageModule, TableModule, ToggleButtonModule],
  templateUrl: './compare-links.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompareLinksComponent {
  /** Input signal with all table rows */
  public readonly linkRows = input<LinkRow[]>([]);
  /** Input to track if selected page is 404 */
  public readonly is404 = input<boolean>(false);
  /** Signal to show link mismatches */
  protected readonly linkDiffsOnly = signal(true);
  /** Shows all or mismatched links in English and French */
  protected readonly visibleRows = computed(() => (this.linkDiffsOnly() ? this.linkRows().filter((row) => row.status !== 'match' && row.status !== 'unknown') : this.linkRows()));

  markForTranslation() {
    marker('languages.links.status.match');
    marker('languages.links.status.mismatch');
    marker('languages.links.status.unknown');
    marker('languages.links.status.wrongLanguage');
  }
}
