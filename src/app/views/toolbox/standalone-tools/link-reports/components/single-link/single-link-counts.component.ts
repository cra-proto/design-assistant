import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { marker } from '@colsen1991/ngx-translate-extract-marker';
import { TranslatePipe } from '@ngx-translate/core';

import { ButtonModule } from 'primeng/button';
import { IftaLabelModule } from 'primeng/iftalabel';
import { InputGroupModule } from 'primeng/inputgroup';
import { InputGroupAddonModule } from 'primeng/inputgroupaddon';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { TableModule } from 'primeng/table';
import { TabsModule } from 'primeng/tabs';

import { LinksService } from '../../../../../../services/data-sources/links.service';
import { StyleCardService } from '../../../../../../services/style-card.service';

import { generateUrl, getUrlLang, isValidUrl, normalizePath, normalizeUrl } from '../../../../../../utilities/html/link.util';

import { Lang } from '../../../../../../common/data.model';

interface CountRow {
  label: string;
  en: number | null;
  fr: number | null;
}

/** Link counts for a single page */
@Component({
  selector: 'aida-single-link-counts',
  imports: [FormsModule, TranslatePipe, ButtonModule, IftaLabelModule, InputGroupAddonModule, InputGroupModule, InputTextModule, MessageModule, TableModule, TabsModule],
  templateUrl: './single-link-counts.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SingleLinkCountsComponent {
  protected readonly styleCardService = inject(StyleCardService);
  private readonly linksService = inject(LinksService);

  protected pageUrl = '';

  /**********************************************************
   ********** START OF SIGNALS AND OTHER VARIABLES **********
   **********************************************************/

  /** Outputs */
  public readonly urlEn = output<string>();
  public readonly urlFr = output<string>();
  public readonly selectedLang = output<Lang>();
  public readonly isValid = output<boolean>();

  /** EN/FR URLs */
  protected readonly enUrl = signal<string>('');
  protected readonly frUrl = signal<string>('');

  /** Link counts, error, & loading signals */
  protected readonly countRows = signal<CountRow[]>([]);
  protected readonly hasCountError = signal<boolean>(false);
  protected readonly loadingCount = signal<boolean>(false);

  private resetSignals() {
    this.enUrl.set('');
    this.frUrl.set('');
    /** Link counts, error, & loading signals */
    this.countRows.set([]);
    this.hasCountError.set(false);
    this.loadingCount.set(true);
  }

  /********** END OF SIGNALS AND OTHER VARIABLES **********/

  /**************************************************
   ********** START OF LINK COUNT FUNCTION **********
   **************************************************/

  async getLinkCounts(path: string) {
    this.resetSignals();
    try {
      const lang = getUrlLang(path);
      const url = normalizeUrl(path);
      if (!lang || !isValidUrl(url)) throw new Error('Invalid URL');
      const oppUrl = await this.linksService.getPair(url);
      const enUrl = lang === 'en' ? url : generateUrl(normalizePath((await this.linksService.getPair(url)) ?? '').slice(1));
      const frUrl = lang === 'fr' ? url : oppUrl ? generateUrl(normalizePath(oppUrl.slice(1))) : '';
      this.selectedLang.emit(lang);
      this.urlEn.emit(enUrl);
      this.urlFr.emit(frUrl);
      this.isValid.emit(true);
      this.enUrl.set(enUrl);
      this.frUrl.set(frUrl);
      const [en, fr] = await Promise.all([enUrl ? this.linksService.getCounts(enUrl) : null, frUrl ? this.linksService.getCounts(frUrl) : null]);
      const countTypes = [
        { key: 'referrers', label: marker('linkReports.data.option.mainRefLinks') },
        { key: 'breadcrumb', label: marker('linkReports.data.option.bcRefLinks') },
        { key: 'children', label: marker('linkReports.data.option.childPaths') },
        { key: 'outgoing', label: marker('linkReports.data.option.outLinks') },
      ] as const;
      this.countRows.set(
        countTypes.map(({ key, label }) => ({
          label,
          en: en?.[key] ?? null,
          fr: fr?.[key] ?? null,
        })),
      );
    } catch {
      this.hasCountError.set(true);
    } finally {
      this.loadingCount.set(false);
    }
  }

  /********** END OF LINK COUNT FUNCTION **********/
}
