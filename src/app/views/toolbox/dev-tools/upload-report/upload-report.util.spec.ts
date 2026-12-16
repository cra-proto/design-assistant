import { extractNoindexPages, parseCsv } from './upload-report.util';

describe('parseCsv', () => {
  it('handles quoted commas, doubled quotes and line breaks inside quotes', () => {
    const csv = 'Name,Description\r\nA,"one, two"\r\nB,"say ""hi"""\r\nC,"line1\nline2"\r\n';
    expect(parseCsv(csv)).toEqual([
      { Name: 'A', Description: 'one, two' },
      { Name: 'B', Description: 'say "hi"' },
      { Name: 'C', Description: 'line1\nline2' },
    ]);
  });

  it('strips a leading BOM and skips blank lines', () => {
    expect(parseCsv('\uFEFFName\n\nA\n')).toEqual([{ Name: 'A' }]);
  });
});

describe('extractNoindexPages', () => {
  const header = 'Template,No index,Public path,Last Published date,Last Unpublished date,Last Modified date';

  it('keeps noindex generic/freestyle pages, skips excluded sections, and sets status', () => {
    const csv = [
      header,
      'page-generic,true,https://www.canada.ca/en/a.html,2026-01-02T00:00:00Z,2026-01-01T00:00:00Z,', // republished: live
      'freestyle,TRUE,https://www.canada.ca/en/b.html,2026-01-01T00:00:00Z,2026-01-02T00:00:00Z,', // unpublished
      'page-generic,true,https://www.canada.ca/en/c.html,,,', // no publish date: unknown
      'page-generic,false,https://www.canada.ca/en/d.html,2026-01-01T00:00:00Z,,', // indexed: skipped
      'other-template,true,https://www.canada.ca/en/e.html,2026-01-01T00:00:00Z,,', // wrong template: skipped
      'page-generic,true,https://www.canada.ca/en/web-services-test/f.html,2026-01-01T00:00:00Z,,', // excluded section
    ].join('\n');

    expect(extractNoindexPages(parseCsv(csv)).map((p) => [p.url, p.status])).toEqual([
      ['https://www.canada.ca/en/a.html', 'live'],
      ['https://www.canada.ca/en/b.html', 'unpublished'],
      ['https://www.canada.ca/en/c.html', 'unknown'],
    ]);
  });
});
