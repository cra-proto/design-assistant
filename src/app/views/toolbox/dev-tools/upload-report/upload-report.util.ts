import JSZip from 'jszip';

import { getUrlLang, normalizeUrl } from '../../../../utilities/html/link.util';

/********************************
 ***** TYPES AND INTERFACES *****
 ********************************/

export type ReportType = 'noindex' | 'visits' | 'vanities';

export type LiveStatus = 'live' | 'unknown' | 'unpublished';

export interface NoindexPage {
  url: string;
  lang: 'en' | 'fr' | null;
  status: LiveStatus;
  lastModified?: string;
}

export interface VisitEntry {
  url: string;
  title: string;
  visits: number;
}

export interface VanityEntry {
  destination: string;
  vanity: string[];
}

/********************************
 ***** REPORT CONFIGURATION *****
 ********************************/

/** Columns required for detecting report types. If these change, make sure you update extraction fxn too! */
const REQUIRED_COLUMNS: Record<ReportType, string[]> = {
  noindex: ['Template', 'No index', 'Public path', 'Last Published date', 'Last Unpublished date'],
  visits: ['Title', 'Page status', 'URL', 'Visits'],
  vanities: ['Vanity URL', 'Destination link (Final)'],
};

/** Internal test and training sections that should NOT be crawled */
export const EXCLUDED_SECTIONS = ['/dev-tax-training-do-not-publish', '/dev-impot-formation-do-not-publish', '/web-services-test', '/test-services-web'];

/** CRA path prefixes */
export const CRA_PATHS = ['/en/revenue-agency', '/fr/agence-revenu', '/en/services/taxes', '/fr/services/impots'];

/********************************
 ***** READ THE CSV         *****
 ********************************/

/** Parses CSV text into one object per row, keyed by header.
 *  Handles quoted fields, doubled quotes ("") inside them, line breaks inside quotes, CRLF line endings, a leading BOM, and blank lines.
 */
export function parseCsv(text: string): Record<string, string>[] {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const endRow = () => {
    row.push(field);
    field = '';
    if (row.some((value) => value !== '')) rows.push(row);
    row = [];
  };

  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (inQuotes) {
      if (c === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        inQuotes = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && input[i + 1] === '\n') i++;
      endRow();
    } else {
      field += c;
    }
  }
  endRow();

  const [header = [], ...body] = rows;
  const keys = header.map((h) => h.trim());
  return body.map((values) => Object.fromEntries(keys.map((key, i) => [key, values[i] ?? ''])));
}

/********************************
 ***** READ THE XLSX        *****
 ********************************/

/** Convert excel column letters (ex. "AB" in "AB12") to a zero-based index */
const columnIndex = (ref: string): number => [...ref.replace(/\d+$/, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** Gets cell text from the first worksheet of an .xlsx file, one array per row (empty rows and cells are kept) */
export async function readExcelRows(data: ArrayBuffer): Promise<string[][]> {
  const zip = await JSZip.loadAsync(data);
  const parser = new DOMParser();
  const readXml = async (path: string) => {
    const file = zip.file(path);
    return file ? parser.parseFromString(await file.async('text'), 'application/xml') : null;
  };
  const textOf = (el: Element) => [...el.getElementsByTagName('t')].map((t) => t.textContent ?? '').join('');

  // Shared index list
  const shared = [...((await readXml('xl/sharedStrings.xml'))?.getElementsByTagName('si') ?? [])].map(textOf);

  // First sheet in workbook order
  const workbook = await readXml('xl/workbook.xml');
  const rels = await readXml('xl/_rels/workbook.xml.rels');
  const firstId = workbook?.getElementsByTagName('sheet')[0]?.getAttribute('r:id');
  const target = [...(rels?.getElementsByTagName('Relationship') ?? [])].find((r) => r.getAttribute('Id') === firstId)?.getAttribute('Target');
  const sheet = await readXml(target ? `xl/${target.replace(/^\/?xl\//, '')}` : 'xl/worksheets/sheet1.xml');
  if (!sheet) throw new Error('No worksheet found');

  // Rows
  const rows: string[][] = [];
  for (const row of sheet.getElementsByTagName('row')) {
    const values: string[] = [];
    for (const cell of row.getElementsByTagName('c')) {
      const type = cell.getAttribute('t');
      const v = cell.getElementsByTagName('v')[0]?.textContent ?? '';
      values[columnIndex(cell.getAttribute('r') ?? '')] = type === 's' ? (shared[Number(v)] ?? '') : type === 'inlineStr' ? textOf(cell) : v;
    }
    rows[Number(row.getAttribute('r')) - 1] = Array.from(values, (v) => v ?? '');
  }
  return Array.from(rows, (r) => r ?? []);
}

/** Converts raw rows to one object per row, using the given row as headers */
export function toRecords(rows: string[][], headerIndex: number): Record<string, string>[] {
  const keys = (rows[headerIndex] ?? []).map((h) => h.trim());
  return rows
    .slice(headerIndex + 1)
    .filter((values) => values.some((v) => v !== ''))
    .map((values) => Object.fromEntries(keys.map((key, i) => [key, values[i] ?? ''])));
}

/********************************
 ***** CELL VALUE HELPERS   *****
 ********************************/

/** Checks if cell value is true */
const isTrue = (value?: string) => value?.trim().toLowerCase() === 'true';

/** Converts cell value to time */
const toTime = (value?: string): number | undefined => {
  const time = value ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? undefined : time;
};

/** Last-modified date to the minute, so exports with and without seconds compare equal */
const toLastmod = (value?: string): string | undefined => {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  return match ? `${match[1]} ${match[2]}` : trimmed;
};

/** Checks if a URL belongs to a CRA section of Canada.ca */
const isCraUrl = (url: string): boolean => {
  let path: string;
  try {
    path = new URL(url, 'https://www.canada.ca').pathname.replace(/\/content\/canadasite/g, '').toLowerCase();
  } catch {
    return false;
  }
  return CRA_PATHS.some((prefix) => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}.html`));
};

/********************************
 ***** CONTENT EXTRACTION   *****
 ********************************/

/** Determines which report was uploaded from its header row, or null if it matches none */
export function detectReportType(rows: Record<string, string>[]): ReportType | null {
  const headers = new Set(Object.keys(rows[0] ?? {}));
  return (Object.keys(REQUIRED_COLUMNS) as ReportType[]).find((type) => REQUIRED_COLUMNS[type].every((h) => headers.has(h))) ?? null;
}

/** Noindex generic and freestyle pages from the gcPageReport, de-duplicated by URL */
export function extractNoindexPages(rows: Record<string, string>[]): NoindexPage[] {
  const pages = new Map<string, NoindexPage>();

  for (const row of rows) {
    const template = (row['Template'] ?? '').toLowerCase();
    if (!template.includes('page-generic') && !template.includes('freestyle')) continue;
    if (!isTrue(row['No index'])) continue;

    const publicPath = row['Public path']?.trim();
    if (!publicPath) continue;
    const url = normalizeUrl(publicPath);
    if (EXCLUDED_SECTIONS.some((section) => url.toLowerCase().includes(section))) continue;

    const published = toTime(row['Last Published date']);
    const unpublished = toTime(row['Last Unpublished date']);
    const status: LiveStatus = unpublished !== undefined && (published === undefined || unpublished > published) ? 'unpublished' : published === undefined ? 'unknown' : 'live';

    pages.set(url, { url, lang: getUrlLang(url), status, lastModified: toLastmod(row['Last Published date']) ?? toLastmod(row['Last Modified date']) });
  }

  return [...pages.values()];
}

/** Live pages and their visits (from a UPD export) */
export function extractVisits(rows: Record<string, string>[]): VisitEntry[] {
  const entries: VisitEntry[] = [];
  for (const row of rows) {
    const rawUrl = row['URL']?.trim();
    const url = rawUrl ? normalizeUrl(rawUrl) : '';
    const statuses = (row['Page status'] ?? '').split(',').map((s) => s.trim().toLowerCase());
    if (!url || !statuses.includes('live')) continue;
    const visits = parseInt((row['Visits'] ?? '').replace(/,/g, ''), 10);
    entries.push({ url, title: row['Title']?.trim() ?? '', visits: Number.isNaN(visits) ? 0 : visits });
  }
  return entries;
}

/** Vanity URLs grouped by destination (from a SharePoint export) */
export function extractVanities(rows: Record<string, string>[]): VanityEntry[] {
  const map = new Map<string, string[]>();
  for (const row of rows) {
    const vanity = row['Vanity URL']?.trim();
    const rawDestination = row['Destination link (Final)']?.trim();
    const destination = rawDestination ? normalizeUrl(rawDestination) : '';
    if (!vanity || !destination || !isCraUrl(destination)) continue;
    map.set(destination, [...(map.get(destination) ?? []), vanity]);
  }
  return [...map].map(([destination, vanity]) => ({ destination, vanity: [...new Set(vanity)].sort() }));
}

/********************************
 ***** OUTPUT HELPERS       *****
 ********************************/

/** Sorted by a key, so the PR diff stays stable */
export const sortBy = <T>(entries: T[], key: (entry: T) => string): T[] => [...entries].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));

/** JSON with one entry per line, so the PR diff shows added and removed rows */
export const toJsonLines = (entries: unknown[]): string => `[\n${entries.map((e) => `  ${JSON.stringify(e)}`).join(',\n')}\n]\n`;
