import { inject, Injectable } from '@angular/core';

import { TranslateService } from '@ngx-translate/core';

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
    if (type === 'linkContext') return (value as { title?: string }).title ?? '';
    if (type === 'textProblem') {
      const { multipleTexts, sharedWith } = value as { multipleTexts: boolean; sharedWith: string[] };
      return [multipleTexts ? 'Multiple link texts' : '', sharedWith.length ? `Also used by: ${sharedWith.join('; ')}` : ''].filter(Boolean).join(' | ');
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
