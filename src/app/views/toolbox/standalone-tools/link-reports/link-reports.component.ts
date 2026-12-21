import { DatePipe, PercentPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal, Signal, WritableSignal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { marker } from '@colsen1991/ngx-translate-extract-marker';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { MenuItem } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { IftaLabelModule } from 'primeng/iftalabel';
import { InputGroupModule } from 'primeng/inputgroup';
import { InputGroupAddonModule } from 'primeng/inputgroupaddon';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { RadioButtonModule } from 'primeng/radiobutton';
import { TableModule } from 'primeng/table';
import { TabsModule } from 'primeng/tabs';
import { ToggleButtonModule } from 'primeng/togglebutton';

import { LinksService, OutgoingLink, Paged, PageItem, Referrer } from '../../../../services/data-sources/links.service';
import { StyleCardService } from '../../../../services/style-card.service';
import { LinkReportToCsvService } from './link-reports-to-csv.service';
import { AiVerdict, LinkTextCheckerService } from './link-text-checker.service';

import { LinkContext } from '../../../../utilities/html/extract-content.util';
import { generateUrl, getUrlLang, isValidUrl, normalizePath, normalizeUrl } from '../../../../utilities/html/link.util';

import { environment } from '../../../../../environments/environment';

type ReportOption = MenuItem & { devOnly?: boolean };

interface CountRow {
  label: string;
  en: number | null;
  fr: number | null;
}

type TableRow = Referrer | PageItem | OutgoingLink | OutgoingText;

type LinkImpactOption = 'unpublish' | 'move' | 'h1' | 'anchor' | 'ajax';
type LinkQAOption = 'refText' | 'refEnFr' | 'outText' | 'outEnFr';
type LinkDataOption = 'mainRefLinks' | 'bcRefLinks' | 'childPaths' | 'outLinks';

interface TabConfig {
  title: string;
  description: string;
  value: number;
  reportList: MenuItem[];
  reportType: string;
  selectedReport: WritableSignal<LinkImpactOption | LinkQAOption | LinkDataOption | null>;
}

type CellType = 'text' | 'list' | 'date' | 'status' | 'linkContext' | 'textProblem' | 'aiVerdict';

interface ColumnConfig {
  header: string;
  field: string;
  type: CellType;
}

interface TableOption {
  title: string;
  description?: string;
  toggle?: WritableSignal<boolean>;
  button?: { text: string; action: () => void; icon?: string };
  emptyMessage: string;
  columns: ColumnConfig[];
  data: Signal<Paged<TableRow> | null | undefined>;
  loading?: Signal<boolean>;
}

export type OutgoingText = OutgoingLink & {
  context: LinkContext | null;
  problem: LinkTextProblem | null;
  verdict: AiVerdict | null | 'pending' | 'loading';
};

export interface LinkTextProblem {
  sharedWith: string[]; // other destination paths using the same text
  multipleTexts: boolean;
}

/** TODO:
 ** Impact reports: page move, H1 change, anchor change, AJAX change
 ** QA reports: referring link text, outgoing link text
 ** Raw data: referring links (main), referring links (breadcrumb), child paths, outgoing links (main & breadcrumb)
 ** Alternate lookups: all pages; belonging to an author group, with a specific html pattern, with a specific template, with AJAX content, etc.
 ** Note: Add some "Problems" reports to backend (not tied to a URL lookup) - shared opp lang pages, opp lang page doesn't point back, no opp lang page, paired to a same lang page,
 */
@Component({
  selector: 'aida-referring-links',
  imports: [
    DatePipe,
    FormsModule,
    PercentPipe,
    TranslatePipe,
    ButtonModule,
    IftaLabelModule,
    InputGroupAddonModule,
    InputGroupModule,
    InputTextModule,
    MessageModule,
    RadioButtonModule,
    TableModule,
    TabsModule,
    ToggleButtonModule,
  ],
  templateUrl: './link-reports.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LinkReportsComponent {
  private readonly translate = inject(TranslateService);
  protected readonly styleCardService = inject(StyleCardService);
  private readonly linksService = inject(LinksService);
  private readonly linkTextCheckerService = inject(LinkTextCheckerService);
  private readonly linkReportToCsvService = inject(LinkReportToCsvService);

  protected pageUrl = '';
  protected readonly prod = environment.production;

  /**********************************************************
   ********** START OF SIGNALS AND OTHER VARIABLES **********
   **********************************************************/

  /** Selected page URLs */
  protected readonly enUrl = signal<string | null>(null);
  protected readonly frUrl = signal<string | null>(null);

  /** Link counts, error, & loading signals */
  protected readonly countRows = signal<CountRow[]>([]);
  protected readonly hasCountError = signal<boolean>(false);
  protected readonly loadingCount = signal<boolean>(false);

  /** Impact report signals */

  /** QA report signals  */
  protected readonly refTextReport = signal<Paged<Referrer> | null>(null);
  protected readonly refEnFrReport = signal<Paged<Referrer> | null>(null);
  protected readonly outTextReport = signal<Paged<OutgoingText> | null>(null);
  protected readonly outEnFrReport = signal<Paged<OutgoingLink> | null>(null);

  protected readonly showOutTextProblems = signal<boolean>(true);
  protected readonly loadingOutTextReport = signal<boolean>(false);
  protected readonly outTextContexts = signal<(LinkContext | null)[]>([]);

  /** Raw data report signals */
  protected readonly mainRefLinksReport = signal<Paged<Referrer> | null>(null);
  protected readonly bcRefLinksReport = signal<Paged<Referrer> | null>(null);
  protected readonly childPathsReport = signal<Paged<PageItem> | null>(null);
  protected readonly outLinksReport = signal<Paged<OutgoingLink> | null>(null);

  /** Selected report signals */
  public readonly selectedImpactReport = signal<LinkImpactOption | null>(null);
  public readonly selectedQAReport = signal<LinkQAOption | null>(null);
  public readonly selectedDataReport = signal<LinkDataOption | null>(null);
  protected readonly selectedTable = signal<LinkImpactOption | LinkQAOption | LinkDataOption | null>(null);

  /** Reset data signals to default values (leave UI signals alone) */
  private resetSignals() {
    /** Selected page URLs */
    this.enUrl.set(null);
    this.frUrl.set(null);
    /** Link counts, error, & loading signals */
    this.countRows.set([]);
    this.hasCountError.set(false);
    this.loadingCount.set(true);
    /** Impact report signals */
    /**TODO */
    /** QA report signals  */
    this.refTextReport.set(null);
    this.refEnFrReport.set(null);
    this.outTextReport.set(null);
    this.showOutTextProblems.set(true);
    this.loadingOutTextReport.set(false);
    this.outEnFrReport.set(null);
    /** Raw data report signals */
    this.mainRefLinksReport.set(null);
    this.bcRefLinksReport.set(null);
    this.childPathsReport.set(null);
    this.outLinksReport.set(null);
    /** Selected report signals */
    this.selectedImpactReport.set(null);
    this.selectedQAReport.set(null);
    this.selectedDataReport.set(null);
    this.selectedTable.set(null);
  }

  /********** END OF SIGNALS AND OTHER VARIABLES **********/

  /*********************************************************************
   ********** START OF COMPUTED ROWS (FOR TOGGLEABLE REPORTS) **********
   *********************************************************************/

  /** Outgoing text report rows - shows all rows or just rows with problems */
  protected readonly outTextRows = computed(() => {
    const allRows = this.outTextReport();
    if (!allRows || !this.showOutTextProblems()) return allRows;
    return {
      ...allRows,
      items: allRows.items.filter((row) => {
        const v = row.verdict;
        const badVerdict = typeof v === 'object' && v !== null && (v.verdict === 'mismatch' || v.verdict === 'uncertain');
        return (row.problem?.sharedWith?.length ?? 0) > 0 || !!row.problem?.multipleTexts || v === 'pending' || v === 'loading' || badVerdict;
      }),
    };
  });
  /********** END OF COMPUTED ROWS (FOR TOGGLEABLE REPORTS) **********/

  /***************************************************************
   ********** START OF TAB & RADIO BUTTON CONFIGURATION **********
   ***************************************************************/

  /** Tab options: impact reports, qa reports, & raw data reports */
  protected readonly selectedTab = signal<number>(1);
  tabs: TabConfig[] = [
    {
      title: marker('linkReports.impact._title'),
      description: marker('linkReports.impact._description'),
      value: 1,
      reportList: this.impactReports,
      reportType: 'impact',
      selectedReport: this.selectedImpactReport,
    },
    {
      title: marker('linkReports.qa._title'),
      description: marker('linkReports.qa._description'),
      value: 2,
      reportList: this.qaReports,
      reportType: 'qa',
      selectedReport: this.selectedQAReport,
    },
    {
      title: marker('linkReports.data._title'),
      description: marker('linkReports.data._description'),
      value: 3,
      reportList: this.dataReports,
      reportType: 'data',
      selectedReport: this.selectedDataReport,
    },
  ];

  /** Impact report options */
  protected get impactReports(): MenuItem[] {
    return this.forEnv([
      { label: this.translate.instant('linkReports.impact.option.unpublish'), value: 'unpublish' as LinkImpactOption, devOnly: true },
      { label: this.translate.instant('linkReports.impact.option.move'), value: 'move' as LinkImpactOption, devOnly: true },
      { label: this.translate.instant('linkReports.impact.option.h1'), value: 'h1' as LinkImpactOption, devOnly: true },
      { label: this.translate.instant('linkReports.impact.option.anchor'), value: 'anchor' as LinkImpactOption, devOnly: true },
      { label: this.translate.instant('linkReports.impact.option.ajax'), value: 'ajax' as LinkImpactOption, devOnly: true },
    ]);
  }

  /** QA report options */
  protected get qaReports(): MenuItem[] {
    return this.forEnv([
      { label: this.translate.instant('linkReports.qa.option.refText'), value: 'refText' as LinkQAOption, devOnly: true },
      { label: this.translate.instant('linkReports.qa.option.refEnFr'), value: 'refEnFr' as LinkQAOption, devOnly: true },
      { label: this.translate.instant('linkReports.qa.option.outText'), value: 'outText' as LinkQAOption },
      { label: this.translate.instant('linkReports.qa.option.outEnFr'), value: 'outEnFr' as LinkQAOption, devOnly: true },
    ]);
  }

  /** Raw data report options */
  protected get dataReports(): MenuItem[] {
    return this.forEnv([
      { label: this.translate.instant('linkReports.data.option.mainRefLinks'), value: 'mainRefLinks' as LinkDataOption },
      { label: this.translate.instant('linkReports.data.option.bcRefLinks'), value: 'bcRefLinks' as LinkDataOption },
      { label: this.translate.instant('linkReports.data.option.childPaths'), value: 'childPaths' as LinkDataOption },
      { label: this.translate.instant('linkReports.data.option.outLinks'), value: 'outLinks' as LinkDataOption },
    ]);
  }

  /** Filters devOnly options out of the production build */
  private forEnv(options: ReportOption[]): MenuItem[] {
    return this.prod ? options.filter((option) => !option.devOnly) : options;
  }

  /** Generates a report when tab or radio button selection changes */
  generateReport(tab: TabConfig) {
    const enUrl = this.enUrl();
    const selectedReport = tab.selectedReport();
    this.selectedTable.set(selectedReport);
    if (!enUrl || !selectedReport) return;
    switch (tab.reportType) {
      case 'impact':
        this.generateImpactReport(enUrl, selectedReport as LinkImpactOption);
        break;
      case 'qa':
        this.generateQAReport(enUrl, selectedReport as LinkQAOption);
        break;
      case 'data': {
        this.getRawData(enUrl, selectedReport as LinkDataOption);
        break;
      }
    }
  }

  /********** END OF TAB & RADIO BUTTON CONFIGURATION **********/

  /**************************************************
   ********** START OF TABLE CONFIGURATION **********
   **************************************************/

  /** Table data */
  private readonly tableOptions: Record<string, TableOption> = {
    //RAW DATA TABLES
    mainRefLinks: {
      title: marker('linkReports.data.option.mainRefLinks'),
      emptyMessage: marker('linkReports.noReferringLinks'),
      data: this.mainRefLinksReport,
      columns: [
        { header: marker('linkReports.th.referencedFrom'), field: 'fromPath', type: 'text' },
        { header: marker('linkReports.th.linkText'), field: 'texts', type: 'list' },
      ],
    },
    bcRefLinks: {
      title: marker('linkReports.data.option.bcRefLinks'),
      emptyMessage: marker('linkReports.noBreadcrumbLinks'),
      data: this.bcRefLinksReport,
      columns: [
        { header: marker('linkReports.th.referencedFrom'), field: 'fromPath', type: 'text' },
        { header: marker('linkReports.th.linkText'), field: 'texts', type: 'list' },
      ],
    },
    childPaths: {
      title: marker('linkReports.data.option.childPaths'),
      emptyMessage: marker('linkReports.noChildPages'),
      data: this.childPathsReport,
      columns: [
        { header: marker('linkReports.th.childPath'), field: 'path', type: 'text' },
        { header: marker('common.modified'), field: 'lastmod', type: 'date' },
        { header: marker('common.status'), field: 'status', type: 'status' },
      ],
    },
    outLinks: {
      title: marker('linkReports.data.option.outLinks'),
      emptyMessage: marker('linkReports.noOutgoingLinks'),
      data: this.outLinksReport,
      columns: [
        { header: marker('linkReports.th.linksTo'), field: 'toPath', type: 'text' },
        { header: marker('linkReports.th.linkText'), field: 'texts', type: 'list' },
        { header: marker('linkReports.th.linkLoc'), field: 'kind', type: 'status' },
        { header: marker('common.status'), field: 'state', type: 'status' },
      ],
    },
    //QA TABLES
    refText: {
      title: marker('linkReports.data.option.mainRefLinks'),
      emptyMessage: marker('linkReports.noReferringLinks'),
      data: this.refTextReport,
      columns: [
        { header: marker('linkReports.th.referencedFrom'), field: 'fromPath', type: 'text' },
        { header: marker('linkReports.th.linkText'), field: 'texts', type: 'list' },
      ],
    },
    outText: {
      title: marker('linkReports.data.option.outLinks'),
      button: { text: marker('linkReports.data.button.genOutText'), action: () => this.generateOutTextReport(), icon: 'pi pi-sparkles' },
      toggle: this.showOutTextProblems,
      emptyMessage: marker('linkReports.noOutgoingLinks'),
      data: this.outTextRows,
      columns: [
        { header: marker('linkReports.th.linksTo'), field: 'toPath', type: 'text' },
        { header: marker('linkReports.th.linkText'), field: 'texts', type: 'list' },
        { header: marker('linkReports.th.destContext'), field: 'context', type: 'linkContext' },
        { header: marker('linkReports.th.linkProblem'), field: 'problem', type: 'textProblem' },
        { header: marker('linkReports.th.aiVerdict'), field: 'verdict', type: 'aiVerdict' },
      ],
      loading: this.loadingOutTextReport,
    },
    //IMPACT TABLES
  };

  protected readonly activeTable = computed(() => {
    const table = this.selectedTable();
    if (!table) return null;
    const config = this.tableOptions[table];
    return config && (config.data() || config.loading?.()) ? config : null;
  });

  protected exportCsv(key: string | null) {
    if (!key) return;
    const option = this.tableOptions[key];
    if (!option) return;
    const page = this.enUrl() ?? 'unknown'; //TODO: adjust for when we can toggle EN/FR reports
    this.linkReportToCsvService.exportAsCsv(page, key, option.columns, option.data()?.items ?? []);
  }

  /********** END OF TABLE CONFIGURATION **********/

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

  /*************************************************
   ********** START OF RAW DATA FUNCTIONS **********
   *************************************************/

  private async getRawData(path: string, mode: LinkDataOption) {
    const collator = new Intl.Collator(this.translate.currentLang() ?? 'EN-CA', { sensitivity: 'base' });
    switch (mode) {
      case 'mainRefLinks':
        if (this.mainRefLinksReport() === null) {
          const mainRefReport = await this.linksService.getReferrers(path);
          if (mainRefReport) {
            this.mainRefLinksReport.set({
              ...mainRefReport,
              items: [...mainRefReport.items].sort((a, b) => collator.compare(a.fromPath[0] ?? '', b.fromPath[0] ?? '')),
            });
          }
        }
        break;
      case 'bcRefLinks':
        if (this.bcRefLinksReport() === null) {
          const bcRefReport = await this.linksService.getReferrers(path, ['breadcrumb']);
          if (bcRefReport) {
            this.bcRefLinksReport.set({
              ...bcRefReport,
              items: [...bcRefReport.items].sort((a, b) => collator.compare(a.fromPath[0] ?? '', b.fromPath[0] ?? '')),
            });
          }
        }
        break;
      case 'childPaths':
        if (this.childPathsReport() === null) {
          const childReport = await this.linksService.getChildren(path);
          if (childReport) {
            this.childPathsReport.set({
              ...childReport,
              items: [...childReport.items].sort((a, b) => collator.compare(a.path[0] ?? '', b.path[0] ?? '')),
            });
          }
        }
        break;
      case 'outLinks':
        if (this.outLinksReport() === null) {
          const outReport = await this.linksService.getOutgoing(path);
          if (outReport) {
            this.outLinksReport.set({
              ...outReport,
              items: [...outReport.items].sort((a, b) => collator.compare(a.toPath[0] ?? '', b.toPath[0] ?? '')),
            });
          }
        }
        break;
    }
    return;
  }

  /********** END OF RAW DATA FUNCTIONS **********/

  /******************************************************
   ********** START OF IMPACT REPORT FUNCTIONS **********
   ******************************************************/

  private async generateImpactReport(path: string, mode: LinkImpactOption) {
    switch (mode) {
      case 'unpublish':
        break;
      case 'move':
        break;
      case 'h1':
        break;
      case 'anchor':
        break;
      case 'ajax':
        break;
    }
  }

  /********** END OF IMPACT REPORT FUNCTIONS **********/

  /**************************************************
   ********** START OF QA REPORT FUNCTIONS **********
   **************************************************/

  private outTextInitialRun = 0;
  private outTextAiRun = 0;

  private async generateQAReport(path: string, mode: LinkQAOption) {
    const collator = new Intl.Collator(this.translate.currentLang() ?? 'EN-CA', { sensitivity: 'base' });
    switch (mode) {
      case 'refText': {
        if (this.mainRefLinksReport() === null) {
          await this.getRawData(path, 'mainRefLinks');
        }
        const refReport = this.mainRefLinksReport();
        if (refReport) {
          this.refTextReport.set({
            ...refReport,
            items: [...refReport.items].sort((a, b) => collator.compare(a.texts[0] ?? '', b.texts[0] ?? '')),
          });
        }
        break;
      }
      case 'refEnFr': {
        if (this.mainRefLinksReport() === null) {
          await this.getRawData(path, 'mainRefLinks');
        }
        const refReport = this.mainRefLinksReport();
        if (refReport) {
          this.refEnFrReport.set({
            ...refReport,
            items: [...refReport.items].sort((a, b) => collator.compare(a.texts[0] ?? '', b.texts[0] ?? '')),
          });
        }
        break;
      }
      case 'outText': {
        const run = ++this.outTextInitialRun;
        this.loadingOutTextReport.set(true);
        try {
          if (this.outLinksReport() === null) {
            await this.getRawData(path, 'outLinks');
          }
          const outReport = this.outLinksReport();
          if (!outReport) break;

          const items = outReport.items.filter((item) => item.kind !== 'breadcrumb').sort((a, b) => collator.compare(a.texts[0] ?? '', b.texts[0] ?? ''));

          // Manual analysis of links/link text (multiple links using same text or same links using multiple texts)
          const normText = (text: string) => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
          const destsByText = new Map<string, Set<string>>();
          for (const row of items) {
            const dest = normalizePath(row.toPath);
            for (const text of row.texts) {
              const key = normText(text);
              if (!key) continue;
              let set = destsByText.get(key);
              if (!set) destsByText.set(key, (set = new Set()));
              set.add(dest);
            }
          }

          // Destination context
          const contexts: (LinkContext | null)[] = [];
          for (const row of items) {
            const destContext = await this.linkTextCheckerService.extractLinkContext(generateUrl(normalizePath(row.toPath)));
            contexts.push(destContext ?? null); // keep indexes aligned with items
          }
          this.outTextContexts.set(contexts);

          if (run !== this.outTextInitialRun) break;

          // Set table data
          this.outTextReport.set({
            ...outReport,
            items: items.map((row, i) => {
              const dest = normalizePath(row.toPath);
              const distinctTexts = new Set(row.texts.map(normText).filter(Boolean));
              const textSharedWith = new Set<string>();
              for (const t of distinctTexts) {
                for (const other of destsByText.get(t) ?? []) {
                  if (other !== dest) textSharedWith.add(other);
                }
              }
              const sharedWith = [...textSharedWith];
              const multipleTexts = distinctTexts.size > 1;
              return {
                ...row,
                context: contexts[i],
                problem: sharedWith.length || multipleTexts ? { sharedWith, multipleTexts } : null,
                verdict: contexts[i] ? (this.linkTextCheckerService.judgeExactMatch(row.texts[0], contexts[i]) ?? 'pending') : null,
              };
            }),
          });
          this.loadingOutTextReport.set(false);
        } catch (error) {
          console.log(error);
        } finally {
          this.loadingOutTextReport.set(false);
        }
        break;
      }
      case 'outEnFr': {
        if (this.mainRefLinksReport() === null) {
          await this.getRawData(path, 'mainRefLinks');
        }
        const outReport = this.outLinksReport();
        if (outReport) {
          this.outEnFrReport.set({
            ...outReport,
            items: outReport.items.filter((item) => item.kind !== 'breadcrumb').sort((a, b) => collator.compare(a.texts[0] ?? '', b.texts[0] ?? '')),
          });
        }
        break;
      }
    }
  }

  private async generateOutTextReport() {
    this.loadingOutTextReport.set(true);
    const run = ++this.outTextAiRun;
    try {
      const items = this.outTextReport()?.items;
      if (!items) return;

      //Update pending items to loading
      this.outTextReport.set({
        items: items.map((row) => {
          const verdict = row.verdict === 'pending' ? 'loading' : row.verdict;
          return { ...row, verdict };
        }),
      });

      const setVerdict = (i: number, verdict: AiVerdict | null) => {
        if (run !== this.outTextAiRun) return;
        this.outTextReport.update((row) => (row ? { ...row, items: row.items.map((item, j) => (j === i ? { ...item, verdict } : item)) } : row));
      };
      items.forEach((row, i) => {
        const context = this.outTextContexts()[i];
        if (!context) return;
        this.linkTextCheckerService
          .judgeLinkText(row.texts[0], context)
          .then((verd) => setVerdict(i, verd))
          .catch(() => setVerdict(i, null));
      });
    } catch (error) {
      console.log(error);
    } finally {
      this.loadingOutTextReport.set(false);
    }
  }

  /********** END OF QA REPORT FUNCTIONS **********/

  /***********************************************
   ********** START OF TRANSLATION KEYS **********
   ***********************************************/

  markForTranslation() {
    marker('linkReports.status.unpublished');
    marker('linkReports.status.published');
    marker('linkReports.status.notInSitemap');
    marker('linkReports.status.breadcrumb');
    marker('linkReports.status.main');
    marker('linkReports.verdict.match');
    marker('linkReports.verdict.mismatch');
    marker('linkReports.verdict.uncertain');
  }

  /********** END OF TRANSLATION KEYS **********/
}
