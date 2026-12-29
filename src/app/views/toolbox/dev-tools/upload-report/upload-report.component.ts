import { DatePipe, LowerCasePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, resource, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { marker } from '@colsen1991/ngx-translate-extract-marker';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ButtonModule } from 'primeng/button';
import { FileUpload, FileUploadHandlerEvent, FileUploadModule } from 'primeng/fileupload';
import { MessageModule } from 'primeng/message';
import { TableModule } from 'primeng/table';

import { ExportGitHubService } from '../../../../services/github/export-github.service';
import { ProjectCacheService } from '../../../../services/project-cache.service';
import { StyleCardService } from '../../../../services/style-card.service';

import {
  detectReportType,
  extractNoindexPages,
  extractVanities,
  extractVisits,
  NoindexPage,
  parseCsv,
  readExcelRows,
  ReportType,
  sortBy,
  toJsonLines,
  toRecords,
  VanityEntry,
  VisitEntry,
} from './upload-report.util';

/**
 * Parses reports and allows user to open PR to update AIDA
 *
 * gcPageReport is parsed for live noindex pages which aren't in the sitemap to update list used by crawler
 *
 * It Looks for "Public path" with "No index" = TRUE and "Last Unpublished" = undefined or < "Last Published"
 *
 * Visits report from UPD is parsed for annual page visits
 *
 * Vanities report from SharePoint is parsed for vanity URLs
 *
 * TODO:
 ** Consider also grabbing breadcrumb parent, locked by, and content owners from gcPageReport
 */
@Component({
  selector: 'aida-upload-report',
  imports: [DatePipe, FormsModule, LowerCasePipe, TranslatePipe, ButtonModule, FileUploadModule, MessageModule, TableModule],
  templateUrl: './upload-report.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UploadReportComponent {
  private readonly translate = inject(TranslateService);
  protected readonly styleCardService = inject(StyleCardService);
  protected readonly projectCache = inject(ProjectCacheService);
  private readonly exportGitHubService = inject(ExportGitHubService);

  /** Report configuration for the accepted ReportTypes */
  REPORTS: Record<ReportType, { path: string; filename: string; accept: string; branchPrefix: string; title: string; labelKey: string; descKey: string; key: string }> = {
    noindex: {
      path: 'backend/functions/links/noindex-pages.json',
      filename: 'noindex-pages.json',
      accept: '.csv',
      branchPrefix: 'noindex/update',
      title: 'Update noindex page list',
      labelKey: marker('dev.uploadReport.noindex.filename'),
      descKey: marker('dev.uploadReport.noindex.description'),
      key: 'url',
    },
    visits: {
      path: 'public/visits-urls.json',
      filename: 'visits-urls.json',
      accept: '.csv',
      branchPrefix: 'visits/update',
      title: 'Update visits data',
      labelKey: marker('dev.uploadReport.visits.filename'),
      descKey: marker('dev.uploadReport.visits.description'),
      key: 'url',
    },
    vanities: {
      path: 'public/vanity-urls.json',
      filename: 'vanity-urls.json',
      accept: '.xlsx',
      branchPrefix: 'vanities/update',
      title: 'Update vanity URLs',
      labelKey: marker('dev.uploadReport.vanities.filename'),
      descKey: marker('dev.uploadReport.vanities.description'),
      key: 'destination',
    },
  };

  /** Files this upload area accepts */
  protected readonly uploadTypes = Object.values(this.REPORTS);

  /** File types for the upload box, for example,  ".csv,.xlsx" */
  protected readonly acceptedTypes = [...new Set(this.uploadTypes.map((r) => r.accept))].join(',');

  /** STATE SIGNALS */
  protected readonly uploadedFileName = signal('');
  protected readonly loading = signal(false);
  protected readonly error = signal('');

  protected readonly reportType = signal<ReportType | null>(null);
  protected readonly noindex = signal<NoindexPage[]>([]);
  protected readonly visits = signal<VisitEntry[]>([]);
  protected readonly vanities = signal<VanityEntry[]>([]);

  protected readonly prUrl = signal('');

  /** COMPUTED VALUES */

  /** Pages to send to the crawler: live, plus unknown (the crawler confirms whether they exist) */
  protected readonly pagesToCrawl = computed(() => this.noindex().filter((p) => p.status !== 'unpublished'));

  /** Page count per status, for a summary */
  protected readonly noindexCounts = computed(() => {
    const counts: Record<NoindexPage['status'], number> = { live: 0, unknown: 0, unpublished: 0 };
    for (const p of this.noindex()) counts[p.status]++;
    return counts;
  });

  protected readonly vanityCount = computed(() => this.vanities().reduce((sum, v) => sum + v.vanity.length, 0));

  /** File contents for the PR: sorted, one entry per line, so the diff shows added and removed pages */
  protected readonly reportFile = computed(() => {
    switch (this.reportType()) {
      case 'noindex':
        return toJsonLines(sortBy(this.pagesToCrawl(), (p) => p.url).map(({ url, lastModified }) => ({ url, lastmod: lastModified ?? '' })));
      case 'visits':
        return toJsonLines(sortBy(this.visits(), (v) => v.url));
      case 'vanities':
        return toJsonLines(sortBy(this.vanities(), (v) => v.destination));
      default:
        return '';
    }
  });

  /** Last change to each file on dev (merged PR's) and main (merged to production) */
  protected readonly fileHistory = resource({
    loader: () =>
      Promise.all(
        this.uploadTypes.map(async (type) => ({
          ...type,
          dev: await this.exportGitHubService.getLastCommit(type.path, 'dev'),
          main: await this.exportGitHubService.getLastCommit(type.path, 'main'),
        })),
      ),
  });

  /** UPLOAD UI */

  /** Reference to file upload component */
  protected readonly fileUploadRef = viewChild.required<FileUpload>('fileUploadRef');

  /** Choose a file on enter or space (for accesibility since we don't have a button) */
  uploadOnKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' || event.key === ' ') {
      this.fileUploadRef()?.choose();
    }
  }

  /** Format filesize for display in UI */
  formatSize(bytes: number): string {
    const k = 1024;
    const dm = 1; //decimal points
    const sizes = this.translate.instant('common.fileSizeTypes') as string[];
    const sizesWarning = this.translate.instant('common.fileSizeTypes.warning');

    //Error handling
    if (!sizes || !Array.isArray(sizes)) {
      console.warn(sizesWarning);
      return `${bytes} B`;
    }
    if (bytes === 0) {
      return `0 ${sizes[0]}`;
    }

    const i = Math.floor(Math.log(bytes) / Math.log(k));
    const formattedSize = parseFloat((bytes / Math.pow(k, i)).toFixed(dm));
    const index = Math.min(i, sizes.length - 1);

    return `${formattedSize} ${sizes[index]}`;
  }

  /** Step 1: Gets content from the CSV */
  async getCSVContent(event: FileUploadHandlerEvent): Promise<void> {
    this.error.set('');

    this.reportType.set(null);
    this.noindex.set([]);
    this.visits.set([]);
    this.vanities.set([]);

    this.prUrl.set('');

    const file: File | undefined = event.files?.[0];
    if (!file) {
      this.error.set(this.translate.instant('dev.uploadReport.error.upload'));
      return;
    }

    this.uploadedFileName.set(file.name);
    this.loading.set(true);

    try {
      let rows: Record<string, string>[];
      if (/\.xlsx$/i.test(file.name)) {
        const raw = await readExcelRows(await file.arrayBuffer());
        rows = [0, 1, 2].map((i) => toRecords(raw, i)).find((r) => detectReportType(r)) ?? toRecords(raw, 0); //uses first 3 rows in case headers are not top row
      } else {
        rows = parseCsv(await file.text());
      }
      const type = detectReportType(rows);
      if (!type) {
        this.error.set(this.translate.instant('dev.uploadReport.error.unrecognized'));
        return;
      }
      if (type === 'noindex') this.noindex.set(extractNoindexPages(rows));
      else if (type === 'visits') this.visits.set(extractVisits(rows));
      else this.vanities.set(extractVanities(rows));

      if (!this.noindex().length && !this.visits().length && !this.vanities().length) {
        this.error.set(this.translate.instant('dev.uploadReport.error.file'));
        return;
      }
      this.reportType.set(type);
    } catch (err: unknown) {
      const tryError = this.translate.instant('dev.uploadReport.error.try');
      this.error.set(err instanceof Error ? `${tryError} ${err.message}` : typeof err === 'string' ? `${tryError} ${err}` : this.translate.instant('dev.uploadReport.error.unknown'));
    } finally {
      this.loading.set(false);
    }
  }

  /** Step 2: Opens a PR to upload the data to AIDA */
  async uploadData(): Promise<void> {
    const type = this.reportType();
    if (!type) return;
    const { path, filename, branchPrefix, title, key } = this.REPORTS[type];

    this.error.set('');
    this.prUrl.set('');
    this.loading.set(true);
    try {
      const content = this.reportFile();
      const current = await this.exportGitHubService.getRepoFileText(path);
      if (current === content) {
        this.error.set(this.translate.instant('dev.uploadReport.noChanges'));
        return;
      }

      // Compare against the current list for the PR summary
      const previous = new Set(((current ? JSON.parse(current) : []) as Record<string, string>[]).map((e) => e[key]));
      const next = new Set((JSON.parse(content) as Record<string, string>[]).map((e) => e[key]));
      const added = [...next].filter((url) => !previous.has(url)).length;
      const removed = [...previous].filter((url) => !next.has(url)).length;
      const { live, unknown, unpublished } = this.noindexCounts();

      const table =
        type === 'noindex'
          ? [`| Live | Unknown | Unpublished (excluded) | In list | Added | Removed |`, `|---|---|---|---|---|---|`, `| ${live} | ${unknown} | ${unpublished} | ${next.size} | ${added} | ${removed} |`]
          : [`| Entries | Added | Removed |`, `|---|---|---|`, `| ${next.size} | ${added} | ${removed} |`];

      const body = [
        `${title} from \`${this.uploadedFileName()}\`, uploaded via Design Assistant.`,
        '',
        ...table,
        ...(type === 'noindex' && previous.size && removed > previous.size * 0.1
          ? ['', `**Warning:** this removes more than 10% of the current list. Confirm the export is complete before merging. The sync will refuse to unpublish that many noindex pages.`]
          : []),
      ].join('\n');

      const { prUrl } = await this.exportGitHubService.createPullRequest(branchPrefix, path, filename, content, title, body);
      this.prUrl.set(prUrl);
    } catch (err: unknown) {
      this.error.set(err instanceof Error ? err.message : this.translate.instant('dev.uploadReport.error.unknown'));
    } finally {
      this.loading.set(false);
    }
  }
}
