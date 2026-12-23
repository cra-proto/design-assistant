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
import { TagModule } from 'primeng/tag';
import { ToggleButtonModule } from 'primeng/togglebutton';

import { LinksService, OutgoingLink, Paged, PageItem, Referrer, splitByAnchor } from '../../../../services/data-sources/links.service';
import { FetchService } from '../../../../services/fetch.service';
import { StyleCardService } from '../../../../services/style-card.service';
import { LinkReportToCsvService } from './services/link-reports-to-csv.service';
import { AiVerdict, LinkTextCheckerService } from './services/link-text-checker.service';

import { LinkContext } from '../../../../utilities/html/extract-content.util';
import { generateUrl, getUrlLang, isValidUrl, normalizePath, normalizeUrl } from '../../../../utilities/html/link.util';
import { normalizeText } from '../../../../utilities/html/normalizer.util';

import { environment } from '../../../../../environments/environment';

type ReportOption = MenuItem & { devOnly?: boolean };

interface CountRow {
  label: string;
  en: number | null;
  fr: number | null;
}

type TableRow = Referrer | PageItem | OutgoingLink | OutgoingText | H1ImpactRow | AnchorImpactRow;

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

type CellType = 'text' | 'boolean' | 'list' | 'date' | 'status' | 'linkContext' | 'textProblem' | 'aiVerdict' | 'linkAndTextList';

type Verdict = AiVerdict | 'pending' | 'loading' | null;

interface ColumnConfig {
  header: string;
  field: string;
  type: CellType;
}

interface TableOption {
  title: string;
  description?: string;
  toggle?: WritableSignal<boolean>;
  button?: { text: string; action: () => void; icon?: string; loading?: Signal<boolean> };
  emptyMessage: string;
  columns: ColumnConfig[];
  data: Signal<Paged<TableRow> | null | undefined>;
  loading?: Signal<boolean>;
}

/** Anchor impact table rows */
export interface AnchorImpactRow {
  anchor: string; // "#section-id"
  context: { title: string | null; missingAnchor: boolean }; // what the anchor points to on this page
  refs: { path: string; text: string }[]; // each referring page with the link text it uses
  texts: string[]; // unique link texts
}

/** H1 impact table rows */
export interface H1ImpactRow {
  refText: string; // link text used for the page
  verdict: Verdict;
  paths: string[]; // pages using this text
}

/** Outgoing link text QA rows */
export type OutgoingText = OutgoingLink & {
  hash?: string;
  dest: string;
  context: LinkContext | null;
  problem: LinkTextProblem | null;
  verdict: Verdict;
};

/** Outgoing link text QA problem cell */
export interface LinkTextProblem {
  sharedWith: string[]; // other destination paths using the same text
  multipleTexts: boolean;
  anchorMissing: boolean;
  notFound: boolean;
  redirectedTo: string | null;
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
    TagModule,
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
  private readonly fetchService = inject(FetchService);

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
  protected readonly h1ImpactReport = signal<Paged<H1ImpactRow> | null>(null);
  protected readonly anchorImpactReport = signal<Paged<AnchorImpactRow> | null>(null);

  protected readonly currentH1Context = signal<LinkContext | null>(null);
  protected readonly plannedH1Context = signal<LinkContext | null>(null);

  /** QA report signals  */
  protected readonly refTextReport = signal<Paged<Referrer> | null>(null);
  protected readonly refEnFrReport = signal<Paged<Referrer> | null>(null);
  protected readonly outTextReport = signal<Paged<OutgoingText> | null>(null);
  protected readonly outEnFrReport = signal<Paged<OutgoingLink> | null>(null);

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

  /** Latest AI run per report */
  private readonly aiRuns = new Map<WritableSignal<unknown>, number>();

  /** Show all rows or just problems */
  protected readonly showProblems = signal<boolean>(true);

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
    this.h1ImpactReport.set(null);
    this.anchorImpactReport.set(null);

    this.currentH1Context.set(null);
    this.plannedH1Context.set(null);
    /**TODO */
    /** QA report signals  */
    this.refTextReport.set(null);
    this.refEnFrReport.set(null);
    this.outTextReport.set(null);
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
    this.showProblems.set(true);
  }

  /********** END OF SIGNALS AND OTHER VARIABLES **********/

  /*********************************************************************
   ********** START OF COMPUTED ROWS (FOR TOGGLEABLE REPORTS) **********
   *********************************************************************/

  /** Impact: H1 change report table - true while any H1 impact row is waiting for an AI verdict */
  protected readonly judgingH1 = computed(() => !!this.h1ImpactReport()?.items.some((row) => row.verdict === 'loading'));

  /** Impact: H1 change report rows - shows all rows or just rows with problems */
  protected readonly h1ImpactRows = computed(() => {
    const allRows = this.h1ImpactReport();
    if (!allRows || !this.showProblems()) return allRows;
    return {
      ...allRows,
      items: allRows.items.filter((row) => {
        const v = row.verdict;
        const badVerdict = typeof v === 'object' && v !== null && (v.verdict === 'mismatch' || v.verdict === 'uncertain');
        return v === 'pending' || v === 'loading' || badVerdict;
      }),
    };
  });

  /** QA: Outgoing text table - true while any outgoing text row is waiting for an AI verdict */
  protected readonly judgingOutText = computed(() => !!this.outTextReport()?.items.some((row) => row.verdict === 'loading'));

  /** QA: Outgoing text report rows - shows all rows or just rows with problems */
  protected readonly outTextRows = computed(() => {
    const allRows = this.outTextReport();
    if (!allRows || !this.showProblems()) return allRows;
    return {
      ...allRows,
      items: allRows.items.filter((row) => {
        const v = row.verdict;
        const badVerdict = typeof v === 'object' && v !== null && (v.verdict === 'mismatch' || v.verdict === 'uncertain');
        return !!row.problem || v === 'pending' || v === 'loading' || badVerdict;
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
      { label: this.translate.instant('linkReports.impact.option.h1'), value: 'h1' as LinkImpactOption },
      { label: this.translate.instant('linkReports.impact.option.anchor'), value: 'anchor' as LinkImpactOption },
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
      title: marker('linkReports.qa.option.refText'),
      emptyMessage: marker('linkReports.noReferringLinks'),
      data: this.refTextReport,
      columns: [
        { header: marker('linkReports.th.referencedFrom'), field: 'fromPath', type: 'text' },
        { header: marker('linkReports.th.linkText'), field: 'texts', type: 'list' },
      ],
    },
    outText: {
      title: marker('linkReports.qa.option.outText'),
      button: { text: marker('linkReports.button.aiLinkText'), action: () => this.generateOutTextReport(), icon: 'pi pi-sparkles', loading: this.judgingOutText },
      toggle: this.showProblems,
      emptyMessage: marker('linkReports.noOutgoingLinks'),
      data: this.outTextRows,
      columns: [
        { header: marker('linkReports.th.linksTo'), field: 'dest', type: 'text' },
        { header: marker('linkReports.th.linkText'), field: 'texts', type: 'list' },
        { header: marker('linkReports.th.destContext'), field: 'context', type: 'linkContext' },
        { header: marker('linkReports.th.linkProblem'), field: 'problem', type: 'textProblem' },
        { header: marker('linkReports.th.aiVerdict'), field: 'verdict', type: 'aiVerdict' },
      ],
      loading: this.loadingOutTextReport,
    },
    //IMPACT TABLES
    h1: {
      title: marker('linkReports.impact.option.h1'),
      toggle: this.showProblems,
      emptyMessage: marker('linkReports.noReferringLinks'),
      data: this.h1ImpactRows,
      columns: [
        { header: marker('linkReports.th.linkText'), field: 'refText', type: 'text' },
        { header: marker('linkReports.th.aiVerdict'), field: 'verdict', type: 'aiVerdict' },
        { header: marker('linkReports.th.referencedFrom'), field: 'paths', type: 'list' },
      ],
    },
    anchor: {
      title: marker('linkReports.impact.option.anchor'),
      emptyMessage: marker('linkReports.noAnchorLinks'),
      data: this.anchorImpactReport,
      columns: [
        { header: marker('linkReports.th.anchor'), field: 'anchor', type: 'text' },
        { header: marker('linkReports.th.anchorContext'), field: 'context', type: 'linkContext' },
        { header: marker('linkReports.th.referencedFrom'), field: 'refs', type: 'linkAndTextList' },
        { header: marker('linkReports.th.uniqueLinkTexts'), field: 'texts', type: 'list' },
      ],
    },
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
    const collator = new Intl.Collator(this.translate.currentLang() ?? 'EN-CA', { sensitivity: 'base' });
    switch (mode) {
      case 'unpublish':
        break;
      case 'move':
        break;
      case 'h1': {
        if (this.mainRefLinksReport() === null) {
          await this.getRawData(path, 'mainRefLinks');
        }
        const refReport = this.mainRefLinksReport();
        if (!refReport) break;

        // Current H1 (null if the page can't be fetched)
        const context = await this.linkTextCheckerService.extractLinkContext(path);
        this.currentH1Context.set(context);
        this.plannedH1Context.set(context);

        // Group links to the page itself (links with an anchor are skipped) by link text
        const byText = new Map<string, { refText: string; paths: Set<string> }>();
        for (const ref of refReport.items) {
          for (const { hash, text } of ref.links) {
            if (hash || !text) continue;
            const key = normalizeText(text);
            const entry = byText.get(key) ?? { refText: text, paths: new Set<string>() };
            entry.paths.add(ref.fromPath);
            byText.set(key, entry);
          }
        }

        this.h1ImpactReport.set({
          items: [...byText.values()]
            .map(({ refText, paths }) => ({
              refText,
              verdict: context ? (this.linkTextCheckerService.judgeExactMatch(refText, context) ?? ('pending' as const)) : null,
              paths: [...paths].sort(collator.compare),
            }))
            .sort((a, b) => b.paths.length - a.paths.length || collator.compare(a.refText, b.refText)),
          nextCursor: refReport.nextCursor,
        });
        break;
      }
      case 'anchor': {
        if (this.mainRefLinksReport() === null) {
          await this.getRawData(path, 'mainRefLinks');
        }
        const refReport = this.mainRefLinksReport();
        if (!refReport) break;

        // Current page, to check each anchor still exists (null if it can't be fetched)
        const doc = await this.fetchService.fetchContent(path).catch(() => null);
        const targetOf = (hash: string): AnchorImpactRow['context'] => {
          if (!doc) return { title: null, missingAnchor: false };
          const id = decodeURIComponent(hash);
          const el = doc.getElementById(id) ?? doc.querySelector(`[name="${CSS.escape(id)}"]`);
          if (!el) return { title: null, missingAnchor: true };
          const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
          return { title: text.length > 50 ? `${text.slice(0, 49)}…` : text, missingAnchor: false };
        };

        // Group referring links by the anchor they point to (links without an anchor are skipped)
        const byAnchor = new Map<string, { refs: Map<string, { path: string; text: string }>; texts: Set<string> }>();
        for (const ref of refReport.items) {
          for (const { hash, text } of ref.links) {
            if (!hash) continue;
            const entry = byAnchor.get(hash) ?? { refs: new Map(), texts: new Set<string>() };
            entry.refs.set(`${ref.fromPath}|${text}`, { path: ref.fromPath, text });
            if (text) entry.texts.add(text);
            byAnchor.set(hash, entry);
          }
        }

        this.anchorImpactReport.set({
          items: [...byAnchor]
            .map(([hash, { refs, texts }]) => ({
              anchor: `#${hash}`,
              context: targetOf(hash),
              refs: [...refs.values()].sort((a, b) => collator.compare(a.path, b.path) || collator.compare(a.text, b.text)),
              texts: [...texts].sort(collator.compare),
            }))
            .sort((a, b) => collator.compare(a.anchor, b.anchor)),
          nextCursor: refReport.nextCursor,
        });
        break;
      }
      case 'ajax':
        break;
    }
  }

  /** H1 impact report: set context for planned H1 change */
  protected setPlannedH1Context(title: string) {
    this.plannedH1Context.update((context) => ({ ...(context ?? { source: 'canada', intro: null }), title }));
  }

  /** H1 impact report: update table for exact matches and set remainder to pending */
  protected updateH1Match(currentH1Context: LinkContext | null, plannedH1Context: LinkContext | null) {
    const report = this.h1ImpactReport();
    if (!plannedH1Context || currentH1Context?.title === plannedH1Context?.title || !report) return;
    this.h1ImpactReport.set({
      ...report,
      items: report.items.map((item) => ({ ...item, verdict: item.refText ? (this.linkTextCheckerService.judgeExactMatch(item.refText, plannedH1Context) ?? ('pending' as const)) : null })),
    });
  }

  // H1 impact: every row is judged against the same (planned) H1
  protected checkAiH1Match(linkContext: LinkContext | null) {
    this.judgeRows(
      this.h1ImpactReport,
      (row) => row.refText,
      () => linkContext,
    );
  }

  /********** END OF IMPACT REPORT FUNCTIONS **********/

  /**************************************************
   ********** START OF QA REPORT FUNCTIONS **********
   **************************************************/

  private outTextInitialRun = 0;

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
        this.linkTextCheckerService.clearCache();
        const run = ++this.outTextInitialRun;
        this.loadingOutTextReport.set(true);
        try {
          if (this.outLinksReport() === null) {
            await this.getRawData(path, 'outLinks');
          }
          const outReport = this.outLinksReport();
          if (!outReport) break;

          const destOf = (row: { toPath: string; hash?: string }) => normalizePath(row.toPath) + (row.hash ? `#${row.hash}` : '');

          const items = outReport.items
            .filter((item) => item.kind !== 'breadcrumb')
            .flatMap(splitByAnchor)
            .flatMap((row) => row.texts.map((text) => ({ ...row, texts: [text] })))
            .sort((a, b) => collator.compare(destOf(a), destOf(b)) || collator.compare(a.texts[0] ?? '', b.texts[0] ?? ''));

          // Manual analysis of links/link text (multiple links using same text or same links using multiple texts)
          const normText = (text: string) => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
          const destsByText = new Map<string, Set<string>>();
          const textsByDest = new Map<string, Set<string>>();
          for (const row of items) {
            const dest = destOf(row);
            for (const text of row.texts) {
              const key = normText(text);
              if (!key) continue;
              let set = destsByText.get(key);
              if (!set) destsByText.set(key, (set = new Set()));
              set.add(dest);
              textsByDest.set(dest, (textsByDest.get(dest) ?? new Set()).add(key));
            }
          }

          // Destination context
          const contexts: (LinkContext | null)[] = [];
          for (const row of items) {
            const destContext = await this.linkTextCheckerService.extractLinkContext(generateUrl(normalizePath(row.toPath)), row.hash);
            contexts.push(destContext ?? null); // keep indexes aligned with items
          }
          this.outTextContexts.set(contexts);

          if (run !== this.outTextInitialRun) break;

          // Set table data
          this.outTextReport.set({
            ...outReport,
            items: items.map((row, i) => {
              const dest = destOf(row);
              const distinctTexts = new Set(row.texts.map(normText).filter(Boolean));
              const textSharedWith = new Set<string>();
              for (const t of distinctTexts) {
                for (const other of destsByText.get(t) ?? []) {
                  if (other !== dest) textSharedWith.add(other);
                }
              }
              const sharedWith = [...textSharedWith];
              const multipleTexts = (textsByDest.get(dest)?.size ?? 0) > 1;
              const anchorMissing = !!contexts[i]?.anchorMissing;
              const notFound = !!contexts[i]?.notFound;
              const redirectedTo = contexts[i]?.redirectedTo ?? null;
              const hasProblem = sharedWith.length || multipleTexts || anchorMissing || notFound || redirectedTo;
              return {
                ...row,
                dest: destOf(row),
                context: contexts[i],
                problem: hasProblem ? { sharedWith, multipleTexts, anchorMissing, notFound, redirectedTo } : null,
                verdict: contexts[i] && !anchorMissing && !notFound ? (this.linkTextCheckerService.judgeExactMatch(row.texts[0], contexts[i]) ?? 'pending') : null,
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

  // outgoing link text: each row has its own destination context
  private generateOutTextReport() {
    this.judgeRows(
      this.outTextReport,
      (row) => row.texts[0],
      (_row, i) => this.outTextContexts()[i],
    );
  }

  /********** END OF QA REPORT FUNCTIONS **********/

  /******************************************************
   ********** START OF SHARED REPORT FUNCTIONS **********
   ******************************************************/

  /** Sends every 'pending' row to the AI and fills in its verdict. Works for any report whose rows have a `verdict` field. */
  private judgeRows<T extends { verdict: Verdict }>(report: WritableSignal<Paged<T> | null>, getText: (row: T) => string, getContext: (row: T, i: number) => LinkContext | null) {
    const items = report()?.items;
    if (!items) return;
    const run = (this.aiRuns.get(report) ?? 0) + 1;
    this.aiRuns.set(report, run);
    try {
      // Mark pending rows as loading
      report.update((r) => r && { ...r, items: r.items.map((row) => (row.verdict === 'pending' ? ({ ...row, verdict: 'loading' } as T) : row)) });

      const setVerdict = (i: number, verdict: AiVerdict | null) => {
        if (run !== this.aiRuns.get(report)) return;
        report.update((r) => r && { ...r, items: r.items.map((item, j) => (j === i ? ({ ...item, verdict } as T) : item)) });
      };
      items.forEach((row, i) => {
        const context = getContext(row, i);
        if (!context || row.verdict !== 'pending') return;
        this.linkTextCheckerService
          .judgeLinkText(getText(row), context)
          .then((verdict) => setVerdict(i, verdict))
          .catch(() => setVerdict(i, null));
      });
    } catch (error) {
      console.log(error);
    }
  }

  /********** END OF SHARED REPORT FUNCTIONS **********/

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
