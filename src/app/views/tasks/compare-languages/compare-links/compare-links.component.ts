import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { marker } from '@colsen1991/ngx-translate-extract-marker';
import { TranslatePipe } from '@ngx-translate/core';

import { MessageModule } from 'primeng/message';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { ToggleButtonModule } from 'primeng/togglebutton';

import { LinkRow } from './compare-links.service';

import { buildHighlightUrl } from '../../../../utilities/html/link.util';

@Component({
  selector: 'aida-compare-links',
  imports: [FormsModule, TranslatePipe, MessageModule, TableModule, TagModule, ToggleButtonModule],
  templateUrl: './compare-links.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompareLinksComponent {
  /** Input signal with all table rows */
  public readonly linkRows = input<LinkRow[]>([]);
  /** Input to track if selected page is 404 */
  public readonly is404 = input<boolean>(false);
  /** Input to track currently selected page */
  public readonly selectedPage = input<{ en: string; fr: string }>({ en: '', fr: '' });
  /** Signal to show link mismatches */
  protected readonly linkDiffsOnly = signal(true);
  /** Shows all or mismatched links in English and French */
  protected readonly visibleRows = computed(() => (this.linkDiffsOnly() ? this.linkRows().filter((row) => row.status !== 'match' && row.status !== 'unknown') : this.linkRows()));

  protected readonly buildHighlightUrl = buildHighlightUrl;

  markForTranslation() {
    marker('languages.links.status.match');
    marker('languages.links.status.mismatch');
    marker('languages.links.status.unknown');
    marker('languages.links.status.wrongLanguage');
    marker('languages.links.status.404');
    marker('languages.links.status.redirect');
    marker('languages.links.status.ok');
  }
}
