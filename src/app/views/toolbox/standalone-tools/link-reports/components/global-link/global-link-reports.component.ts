import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { marker } from '@colsen1991/ngx-translate-extract-marker';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { MenuItem } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { IftaLabelModule } from 'primeng/iftalabel';
import { InputGroupModule } from 'primeng/inputgroup';
import { InputGroupAddonModule } from 'primeng/inputgroupaddon';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { RadioButtonModule } from 'primeng/radiobutton';
import { SelectModule } from 'primeng/select';
import { TableModule } from 'primeng/table';

import { LinksService, LinkTextHit, PageItem, TextCount, TextMatch } from '../../../../../../services/data-sources/links.service';
import { ProjectCacheService } from '../../../../../../services/project-cache.service';
import { StyleCardService } from '../../../../../../services/style-card.service';

import { generateUrl } from '../../../../../../utilities/html/link.util';

import { environment } from '../../../../../../../environments/environment';

type ReportOption = MenuItem & { devOnly?: boolean };

type ParentReportOptions = 'problem' | 'orphan' | 'linkText' | 'unpublished' | null;

type ProblemOptions = 'notFound' | 'redirected' | 'unexpected' | null;
type OrphanOptions = 'trueOrphaned' | 'iaOrphaned' | null;
type TextOptions = 'userQuery' | 'mostCommon' | 'leastCommon' | null;

interface ColumnConfig {
  header: string;
  field: keyof PageItem | keyof LinkTextHit | keyof TextCount;
  type: 'url' | 'number' | 'date' | 'status' | 'text';
}

interface ReportConfig {
  header: string;
  description: string;
  columns: ColumnConfig[];
}

const REPORTS: Record<Exclude<ProblemOptions, null> | Exclude<OrphanOptions, null> | Exclude<TextOptions, null> | 'unpublished', ReportConfig> = {
  //Problems
  notFound: {
    header: marker('linkReports.sitewide.problem.notFound'),
    description: marker('linkReports.sitewide.problem.notFound.description'),
    columns: [
      { header: marker('common.path'), field: 'path', type: 'url' },
      { header: marker('common.status'), field: 'status', type: 'status' },
      { header: marker('linkReports.th.referrerCount'), field: 'referrerCount', type: 'number' },
      { header: marker('linkReports.th.lastChecked'), field: 'lastChecked', type: 'date' },
    ],
  },
  redirected: {
    header: marker('linkReports.sitewide.problem.redirected'),
    description: marker('linkReports.sitewide.problem.redirected.description'),
    columns: [
      { header: marker('common.path'), field: 'path', type: 'url' },
      { header: marker('common.status'), field: 'status', type: 'status' },
      { header: marker('linkReports.th.redirectsTo'), field: 'redirectTo', type: 'url' },
      { header: marker('linkReports.th.referrerCount'), field: 'referrerCount', type: 'number' },
      { header: marker('linkReports.th.lastChecked'), field: 'lastChecked', type: 'date' },
    ],
  },
  unexpected: {
    header: marker('linkReports.sitewide.problem.unexpected'),
    description: marker('linkReports.sitewide.problem.unexpected.description'),
    columns: [
      { header: marker('common.path'), field: 'path', type: 'url' },
      { header: marker('common.status'), field: 'status', type: 'status' },
      { header: marker('linkReports.th.referrerCount'), field: 'referrerCount', type: 'number' },
      { header: marker('linkReports.th.lastChecked'), field: 'lastChecked', type: 'date' },
    ],
  },
  //Orphans
  trueOrphaned: {
    header: marker('linkReports.sitewide.orphan.trueOrphaned'),
    description: marker('linkReports.sitewide.orphan.trueOrphaned.description'),
    columns: [
      { header: marker('common.path'), field: 'path', type: 'url' },
      { header: marker('linkReports.th.h1'), field: 'h1', type: 'text' },
      { header: marker('linkReports.th.referrerCount'), field: 'mainReferrerCount', type: 'number' },
      { header: marker('common.modified'), field: 'lastmod', type: 'date' },
    ],
  },
  iaOrphaned: {
    header: marker('linkReports.sitewide.orphan.iaOrphaned'),
    description: marker('linkReports.sitewide.orphan.iaOrphaned.description'),
    columns: [
      { header: marker('common.path'), field: 'path', type: 'url' },
      { header: marker('linkReports.th.h1'), field: 'h1', type: 'text' },
      { header: marker('linkReports.th.referrerCount'), field: 'mainReferrerCount', type: 'number' },
      { header: marker('common.modified'), field: 'lastmod', type: 'date' },
      { header: marker('linkReports.th.parent'), field: 'parentPath', type: 'url' },
    ],
  },
  //Link text
  userQuery: {
    header: marker('linkReports.sitewide.linkText.userQuery'),
    description: marker('linkReports.sitewide.linkText.userQuery.description'),
    columns: [
      { header: marker('linkReports.th.referencedFrom'), field: 'fromPath', type: 'url' },
      { header: marker('linkReports.th.linkText'), field: 'text', type: 'text' },
      { header: marker('linkReports.th.linksTo'), field: 'dest', type: 'url' },
    ],
  },
  mostCommon: {
    header: marker('linkReports.sitewide.linkText.mostCommon'),
    description: marker('linkReports.sitewide.linkText.mostCommon.description'),
    columns: [
      { header: marker('linkReports.th.linkText'), field: 'text', type: 'text' },
      { header: marker('linkReports.th.count'), field: 'count', type: 'number' },
    ],
  },
  leastCommon: {
    header: marker('linkReports.sitewide.linkText.leastCommon'),
    description: marker('linkReports.sitewide.linkText.leastCommon.description'),
    columns: [
      { header: marker('linkReports.th.linkText'), field: 'text', type: 'text' },
      { header: marker('linkReports.th.count'), field: 'count', type: 'number' },
    ],
  },
  //Unpublished
  unpublished: {
    header: marker('linkReports.sitewide.option.unpublished'),
    description: marker('linkReports.sitewide.option.unpublished.description'),
    columns: [
      { header: marker('common.path'), field: 'path', type: 'url' },
      { header: marker('linkReports.th.h1'), field: 'h1', type: 'text' },
      { header: marker('common.status'), field: 'status', type: 'status' },
      { header: marker('linkReports.th.unpublishedAt'), field: 'unpublishedAt', type: 'date' },
    ],
  },
};

@Component({
  selector: 'aida-global-link-reports',
  imports: [
    DatePipe,
    DecimalPipe,
    FormsModule,
    TranslatePipe,
    ButtonModule,
    IftaLabelModule,
    InputGroupAddonModule,
    InputGroupModule,
    InputNumberModule,
    InputTextModule,
    MessageModule,
    RadioButtonModule,
    SelectModule,
    TableModule,
  ],
  templateUrl: './global-link-reports.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GlobalLinkReportsComponent {
  private readonly translate = inject(TranslateService);
  private readonly linksService = inject(LinksService);
  protected readonly styleCardService = inject(StyleCardService);
  protected readonly projectCache = inject(ProjectCacheService);

  private readonly prod = environment.production;
  protected generateUrl = generateUrl;

  protected readonly selectedGlobalReport = signal<ParentReportOptions>(null);
  protected readonly problemMode = signal<ProblemOptions>(null);
  protected readonly orphanMode = signal<OrphanOptions>(null);
  protected readonly textMode = signal<TextOptions>('userQuery');
  protected readonly textLimit = signal<number>(25);

  /***************************************************
   ********** START OF REPORT CONFIGURATION **********
   ***************************************************/

  /** Filters devOnly options out of the production build */
  private forEnv(options: ReportOption[]): MenuItem[] {
    return this.prod ? options.filter((option) => !option.devOnly) : options;
  }

  /** All sitewide reports */
  protected get reportTypes(): MenuItem[] {
    return this.forEnv([
      { label: this.translate.instant('linkReports.sitewide.option.problem'), value: 'problem' as ParentReportOptions },
      { label: this.translate.instant('linkReports.sitewide.option.orphan'), value: 'orphan' as ParentReportOptions },
      { label: this.translate.instant('linkReports.sitewide.option.linkText'), value: 'linkText' as ParentReportOptions },
      { label: this.translate.instant('linkReports.sitewide.option.unpublished'), value: 'unpublished' as ParentReportOptions },
    ]);
  }

  /** Problem report options */
  protected get problemOptions(): { label: string; value: ProblemOptions }[] {
    return [
      { label: this.translate.instant('linkReports.sitewide.problem.notFound'), value: 'notFound' },
      { label: this.translate.instant('linkReports.sitewide.problem.redirected'), value: 'redirected' },
      { label: this.translate.instant('linkReports.sitewide.problem.unexpected'), value: 'unexpected' },
    ];
  }

  /** Orphan report options */
  protected get orphanOptions(): { label: string; value: OrphanOptions }[] {
    return [
      { label: this.translate.instant('linkReports.sitewide.orphan.trueOrphaned'), value: 'trueOrphaned' },
      { label: this.translate.instant('linkReports.sitewide.orphan.iaOrphaned'), value: 'iaOrphaned' },
    ];
  }

  /** Link text report options */
  protected get linkTextOptions(): { label: string; value: TextOptions }[] {
    return [
      { label: this.translate.instant('linkReports.sitewide.linkText.userQuery'), value: 'userQuery' },
      { label: this.translate.instant('linkReports.sitewide.linkText.mostCommon'), value: 'mostCommon' },
      { label: this.translate.instant('linkReports.sitewide.linkText.leastCommon'), value: 'leastCommon' },
    ];
  }

  /** Link text match options */
  protected get matchOptions(): { label: string; value: TextMatch }[] {
    return [
      { label: this.translate.instant('common.match.contains'), value: 'contains' },
      { label: this.translate.instant('common.match.startsWith'), value: 'startsWith' },
      { label: this.translate.instant('common.match.endsWith'), value: 'endsWith' },
      { label: this.translate.instant('common.match.exact'), value: 'exact' },
    ];
  }

  /********** END OF REPORT CONFIGURATION **********/

  /** Loaded once per visit */
  private readonly unpublishedPages = signal<PageItem[] | null>(null);
  private readonly problemPages = signal<PageItem[] | null>(null);
  private readonly orphanPages = signal<PageItem[] | null>(null);
  private readonly iaOrphanPages = signal<PageItem[] | null>(null);
  protected readonly loading = signal<boolean>(false);
  protected readonly loadError = signal<boolean>(false);

  /** Link text search */
  protected readonly textQuery = signal<string>('');
  protected readonly textMatch = signal<TextMatch>('contains');
  private readonly textHits = signal<LinkTextHit[] | null>(null);
  protected readonly truncated = signal<boolean>(false);
  protected readonly textCounts = signal<TextCount[] | null>(null);

  protected readonly config = computed(() => {
    const type = this.selectedGlobalReport();
    const report = type === 'problem' ? this.problemMode() : type === 'orphan' ? this.orphanMode() : type === 'linkText' ? this.textMode() : type;
    return report ? REPORTS[report] : null;
  });

  protected readonly rows = computed<(PageItem | LinkTextHit | TextCount)[] | null>(() => {
    const report = this.selectedGlobalReport();
    if (report === 'problem') {
      const mode = this.problemMode();
      if (!mode) return null;
      return this.problemPages()?.filter((page) => page.status === mode) ?? null;
    }
    if (report === 'orphan') {
      const mode = this.orphanMode();
      if (!mode) return null;
      return mode === 'trueOrphaned' ? this.orphanPages() : this.iaOrphanPages();
    }
    if (report === 'linkText') {
      const mode = this.textMode();
      if (mode === 'userQuery') return this.textHits();
      const counts = this.textCounts();
      if (!counts) return null;
      const n = this.textLimit();
      return mode === 'mostCommon' ? counts.slice(0, n) : [...counts].sort((a, b) => a.count - b.count || a.text.localeCompare(b.text)).slice(0, n);
    }
    if (report === 'unpublished') return this.unpublishedPages();
    return null;
  });

  /** Loads the data behind the selected report, if it isn't loaded yet */
  protected async selectReport(report: ParentReportOptions) {
    this.selectedGlobalReport.set(report);
    this.loadError.set(false);
    const needsUnpublished = report === 'unpublished' && !this.unpublishedPages();
    const needsProblems = report === 'problem' && !this.problemPages();
    const needsTrueOrphans = report === 'orphan' && this.orphanMode() === 'trueOrphaned' && !this.orphanPages();
    const needsIaOrphans = report === 'orphan' && this.orphanMode() === 'iaOrphaned' && !this.iaOrphanPages();
    if (!needsUnpublished && !needsProblems && !needsTrueOrphans && !needsIaOrphans) return;
    this.loading.set(true);
    try {
      if (needsUnpublished) this.unpublishedPages.set((await this.linksService.getAllUnpublished()).reverse());
      if (needsProblems) this.problemPages.set(await this.linksService.getAllProblems());
      if (needsTrueOrphans) this.orphanPages.set((await this.linksService.getAllOrphans()).map((page) => ({ ...page, mainReferrerCount: 0 })));
      if (needsIaOrphans) this.iaOrphanPages.set(await this.linksService.getAllIaOrphans());
    } catch {
      this.loadError.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  /** Switches between broken, redirected, and unexpected links, loading the data on first use */
  protected setProblemMode(mode: ProblemOptions) {
    this.problemMode.set(mode);
    void this.selectReport('problem');
  }

  /** Switches between true and IA orphans, loading the data on first use */
  protected setOrphanMode(mode: OrphanOptions) {
    this.orphanMode.set(mode);
    void this.selectReport('orphan');
  }

  /** Switches between search, most common, and least common. Counts load on first use. */
  protected setTextMode(mode: TextOptions) {
    this.textMode.set(mode);
    if (mode !== 'userQuery' && !this.textCounts() && !this.loading()) void this.loadTextCounts();
  }

  /** Every <main> link text with its count (one full scan of the links table) */
  private async loadTextCounts() {
    this.loading.set(true);
    this.loadError.set(false);
    try {
      this.textCounts.set(await this.linksService.getLinkTextCounts());
    } catch {
      this.loadError.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  /** Searches <main> link text. Called with arguments when a common text is clicked. */
  protected async searchText(query = this.textQuery(), match = this.textMatch()) {
    this.textQuery.set(query);
    this.textMatch.set(match);
    if (query.trim().length < 3) return;
    this.loading.set(true);
    this.loadError.set(false);
    try {
      const { items, truncated } = await this.linksService.searchAllLinkText(query, match);
      this.textHits.set(items);
      this.truncated.set(truncated);
    } catch {
      this.loadError.set(true);
    } finally {
      this.loading.set(false);
    }
  }
}
