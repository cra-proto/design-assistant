import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { MenuItem } from 'primeng/api';
import { RadioButtonModule } from 'primeng/radiobutton';
import { SelectButtonModule } from 'primeng/selectbutton';

import { GlobalLinkReportsComponent } from './components/global-link/global-link-reports.component';
import { SingleLinkCountsComponent } from './components/single-link/single-link-counts.component';
import { SingleLinkReportsComponent } from './components/single-link/single-link-reports.component';

import { StyleCardService } from '../../../../services/style-card.service';

import { Lang } from '../../../../common/data.model';

import { environment } from '../../../../../environments/environment';

type ReportOption = MenuItem & { devOnly?: boolean };
type LinkReportOption = 'single' | 'multiple' | 'global';

@Component({
  selector: 'aida-link-reports',
  imports: [FormsModule, TranslatePipe, RadioButtonModule, SelectButtonModule, GlobalLinkReportsComponent, SingleLinkCountsComponent, SingleLinkReportsComponent],
  templateUrl: './link-reports.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LinkReportsComponent {
  private readonly translate = inject(TranslateService);
  protected readonly styleCardService = inject(StyleCardService);

  private readonly prod = environment.production;

  protected readonly reportType = signal<LinkReportOption>('single');

  /** Single page report URLs */
  protected readonly enUrl = signal<string>('');
  protected readonly frUrl = signal<string>('');
  protected readonly singleLang = signal<Lang>('en');
  protected readonly singleValid = signal<boolean>(false);

  /** Filters devOnly options out of the production build */
  private forEnv(options: ReportOption[]): MenuItem[] {
    return this.prod ? options.filter((option) => !option.devOnly) : options;
  }

  /***************************************************
   ********** START OF REPORT CONFIGURATION **********
   ***************************************************/

  protected get reportTypes(): MenuItem[] {
    return this.forEnv([
      { label: this.translate.instant('linkReports.reportTypes.option.single'), value: 'single' as LinkReportOption },
      { label: this.translate.instant('linkReports.reportTypes.option.multiple'), value: 'multiple' as LinkReportOption, devOnly: true },
      { label: this.translate.instant('linkReports.reportTypes.option.global'), value: 'global' as LinkReportOption },
    ]);
  }

  protected readonly langOptions = computed(() => [
    { label: this.translate.instant('common.language.english'), value: 'en', disabled: !this.enUrl() },
    { label: this.translate.instant('common.language.french'), value: 'fr', disabled: !this.frUrl() },
  ]);

  /********** END OF REPORT CONFIGURATION **********/
}
