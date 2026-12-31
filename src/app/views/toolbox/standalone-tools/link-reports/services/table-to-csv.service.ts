import { inject, Injectable } from '@angular/core';

import { TranslateService } from '@ngx-translate/core';

import { LinkTextProblem } from '../components/single-link/single-link-reports.component';

export interface CsvColumn {
  header: string; // translation key!
  field: string;
  type: string;
}

@Injectable({
  providedIn: 'root',
})
export class LinkReportToCsvService {
  private readonly translate = inject(TranslateService);

  public exportAsCsv(page: string, name: string, columns: CsvColumn[], items: object[]): void {
    const header = columns.map((col) => this.escape(this.translate.instant(col.header)));
    const body = items.map((item) => columns.map((col) => this.escape(this.format((item as Record<string, unknown>)[col.field], col.type))).join(','));
    const rows = [header.join(','), ...body];

    const BOM = '\uFEFF';
    const blob = new Blob([BOM + rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const filePrefix = page.split('/').pop()?.replace('.html', '') || 'page';
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filePrefix}-${name}.csv`;
    a.click();

    URL.revokeObjectURL(url);
  }

  /** Cell value as text, by column type */
  private format(value: unknown, type: string): string {
    if (value == null) return '';
    if (type === 'list' && Array.isArray(value)) return value.join('; ');
    if (type === 'date') {
      const date = new Date(value as string);
      return Number.isNaN(date.getTime()) ? String(value) : date.toISOString().slice(0, 10);
    }
    if (type === 'status') return this.translate.instant(`linkReports.status.${value}`);
    if (type === 'boolean') return this.translate.instant(value ? 'common.yes' : 'common.no');
    if (type === 'linkContext') {
      const { title, missingAnchor } = value as { title: string | null; missingAnchor: boolean };
      return missingAnchor ? this.translate.instant('linkReports.problem.anchorMissing') : (title ?? '');
    }
    if (type === 'linkAndTextList') return (value as { path: string; text: string }[]).map((r) => `${r.path} (${r.text})`).join('; ');
    if (type === 'textProblem') {
      const { multipleTexts, sharedWith, anchorMissing, notFound, redirectedTo } = value as LinkTextProblem;
      return [
        notFound ? this.translate.instant(`linkReports.problem.notFound`) : '',
        redirectedTo ? `${this.translate.instant(`linkReports.problem.redirectsTo`)} ${redirectedTo}` : '',
        anchorMissing ? this.translate.instant('linkReports.problem.anchorMissing') : '',
        multipleTexts ? this.translate.instant('linkReports.problem.multipleTextsForLink') : '',
        sharedWith.length ? `${this.translate.instant('linkReports.problem.multipleLinksForTextLeadin')} ${sharedWith.join('; ')}` : '',
      ]
        .filter(Boolean)
        .join(' | ');
    }
    if (type === 'aiVerdict') {
      if (typeof value === 'string') return value; // pending / loading
      const { verdict, confidence } = value as { verdict: string; confidence: number };
      return `${this.translate.instant(`linkReports.verdict.${verdict}`)} (${Math.round(confidence * 100)}%)`;
    }
    return String(value);
  }

  /** Quotes fields that need it (stops Excel from treating a value as a formula) */
  private escape(text: string): string {
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  }
}
