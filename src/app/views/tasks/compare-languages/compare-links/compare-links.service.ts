import { inject, Injectable } from '@angular/core';

import { LinksService } from '../../../../services/data-sources/links.service';
import { FetchService } from '../../../../services/fetch.service';

import { getLinkData, LinkData } from '../../../../utilities/html/extract-content.util';
import { generateUrl, getUrlLang, normalizePath } from '../../../../utilities/html/link.util';

interface LinkEntry {
  linkData: LinkData;
  index: number;
  path: string; // from link index
  oppPath?: string; // from link index
}

export interface LinkRow {
  en?: LinkData;
  fr?: LinkData;
  status: 'match' | 'mismatch' | 'unknown' | 'wrongLanguage';
  linkStatusEn?: '404' | 'redirect' | 'ok'; // status of actual link on page
  linkStatusFr?: '404' | 'redirect' | 'ok'; // status of actual link on page
  expectedEn?: string; // from link index
  expectedFr?: string; // from link index
  highlightedEn?: string; // has <mark> to highlight diffs
  highlightedFr?: string; // has <mark> to highlight diffs
}

@Injectable({ providedIn: 'root' })
export class CompareLinksService {
  private linksService = inject(LinksService);
  private fetchService = inject(FetchService);

  async getLinkRows(htmlEN: Document, htmlFR: Document): Promise<LinkRow[]> {
    const enLinks = getLinkData(htmlEN) ?? [];
    const frLinks = getLinkData(htmlFR) ?? [];

    const allUrls = [...new Set([...enLinks, ...frLinks].map((link) => link.url))];

    return await this.mapLinks(enLinks, frLinks, await this.linksService.getPairs(allUrls));
  }

  /**
   * Lines up the English and French links and checks that they go to the same destination.
   *  1. Match each English link to the French equivalent in the link index
   *     Fallback alignment: identical destination (i.e. wrong lang links) and duplicates are then matched in page order
   *  2. Leftover links are shown side-by-side if possible or alone if one lang has more links
   */
  private async mapLinks(en: LinkData[], fr: LinkData[], pairs: ReadonlyMap<string, { path: string; oppPath: string | null }> = new Map()): Promise<LinkRow[]> {
    const toEntries = (links: LinkData[]): LinkEntry[] =>
      links.map((linkData, index) => {
        const info = pairs.get(linkData.url);
        return { linkData, index, path: info?.path ?? linkData.url, oppPath: info?.oppPath ?? undefined };
      });
    const enEntries = toEntries(en);
    const frEntries = toEntries(fr);

    // French links by path and opposite language path (so English links can find match without scanning)
    const frByPath = new Map<string, number[]>();
    const frByOppPath = new Map<string, number[]>();
    const add = (map: Map<string, number[]>, key: string, i: number) => map.set(key, [...(map.get(key) ?? []), i]);
    frEntries.forEach((frEntry) => {
      add(frByPath, frEntry.path, frEntry.index);
      if (frEntry.oppPath) add(frByOppPath, frEntry.oppPath, frEntry.index);
    });

    const frUsed = new Set<number>();
    const firstUnused = (indexes: number[]) => indexes.filter((i) => !frUsed.has(i)).sort((x, y) => x - y)[0];

    // Step 1: Match EN/FR equivalents first
    const matched = new Map<number, number>(); // English index -> French index
    for (const enEntry of enEntries) {
      const counterparts = [...(enEntry.oppPath ? (frByPath.get(enEntry.oppPath) ?? []) : []), ...(frByOppPath.get(enEntry.path) ?? [])];
      const frIndex = firstUnused(counterparts) ?? firstUnused(frByPath.get(enEntry.path) ?? []);
      if (frIndex !== undefined) {
        matched.set(enEntry.index, frIndex);
        frUsed.add(frIndex);
      }
    }

    // Step 2: Match leftover links (side-by-side when there are an equal # of links)
    const leftEn = enEntries.filter((enEntry) => !matched.has(enEntry.index));
    const leftFr = frEntries.filter((frEntry) => !frUsed.has(frEntry.index));
    const zipped = new Map<number, number>();
    if (leftEn.length === leftFr.length) leftEn.forEach((enEntry, i) => zipped.set(enEntry.index, leftFr[i].index));

    const rows: LinkRow[] = [];
    const rowOfFr = new Map<number, LinkRow>();
    for (const enEntry of enEntries) {
      const isMatch = matched.has(enEntry.index);
      const frIndex = matched.get(enEntry.index) ?? zipped.get(enEntry.index);
      const frEntry = frIndex === undefined ? undefined : frEntries[frIndex];
      const row = await this.buildRow(enEntry, frEntry, isMatch);
      rows.push(row);
      if (frEntry) rowOfFr.set(frEntry.index, row);
    }

    // Put French links with no English equivalent after the row of the closest preceding French link
    for (const frEntry of leftFr.filter((frEntry) => !rowOfFr.has(frEntry.index))) {
      const row = await this.buildRow(undefined, frEntry, false);
      let prevRow: LinkRow | undefined;
      for (let prev = frEntry.index - 1; prev >= 0 && !prevRow; prev--) prevRow = rowOfFr.get(prev);
      rows.splice(prevRow ? rows.indexOf(prevRow) + 1 : 0, 0, row);
      rowOfFr.set(frEntry.index, row);
    }
    return rows;
  }

  private async buildRow(enEntry: LinkEntry | undefined, frEntry: LinkEntry | undefined, isMatch: boolean): Promise<LinkRow> {
    const enLang = enEntry && getUrlLang(enEntry.linkData.url);
    const frLang = frEntry && getUrlLang(frEntry.linkData.url);
    const wrongLanguage = enLang === 'fr' || frLang === 'en';

    const status = wrongLanguage ? 'wrongLanguage' : isMatch ? 'match' : enEntry?.oppPath || frEntry?.oppPath ? 'mismatch' : 'unknown';
    const row: LinkRow = { en: enEntry?.linkData, fr: frEntry?.linkData, status };

    if (status === 'mismatch' || status === 'wrongLanguage') {
      const frPath = enLang === 'en' ? enEntry?.oppPath : frLang === 'en' ? frEntry?.oppPath : undefined;
      const enPath = frLang === 'fr' ? frEntry?.oppPath : enLang === 'fr' ? enEntry?.oppPath : undefined;
      if (frPath) row.expectedFr = normalizePath(generateUrl(frPath.slice(1)));
      if (enPath) row.expectedEn = normalizePath(generateUrl(enPath.slice(1)));
      if (row.en && row.expectedEn) row.highlightedEn = this.markDifferences(row.en.url, row.expectedEn);
      if (row.fr && row.expectedFr) row.highlightedFr = this.markDifferences(row.fr.url, row.expectedFr);
    }
    if (status === 'mismatch') {
      try {
        const enUrl = enEntry ? normalizePath(generateUrl(enEntry.path.slice(1))) : undefined;
        const frUrl = frEntry ? normalizePath(generateUrl(frEntry.path.slice(1))) : undefined;
        const enResponse = enUrl ? await this.fetchService.fetchWithRetry(enUrl) : undefined;
        const frResponse = frUrl ? await this.fetchService.fetchWithRetry(frUrl) : undefined;

        // Set status of actual English link on page
        if (!enResponse || (enResponse && (!enResponse.ok || enResponse.url.includes('404.html')))) {
          row.linkStatusEn = '404';
        } else if (enEntry && enResponse.url !== enUrl) {
          row.linkStatusEn = 'redirect';
        } else {
          row.linkStatusEn = 'ok';
        }

        // Set status of actual French link on page
        if (!frResponse || (frResponse && (!frResponse.ok || frResponse.url.includes('404.html')))) {
          row.linkStatusFr = '404';
        } else if (frEntry && frResponse.url !== frUrl) {
          row.linkStatusFr = 'redirect';
        } else {
          row.linkStatusFr = 'ok';
        }
      } catch (error) {
        console.log(error);
        row.linkStatusEn = '404';
        row.linkStatusFr = '404';
      }
    }
    return row;
  }

  /**
   * Returns `expected` as escaped HTML with the parts that differ from `actual` wrapped in `<mark>`.
   *
   * Compares word by word (longest common subsequence), so one changed word in a slug is marked on its own.
   */
  private markDifferences(actual: string, expected: string): string {
    const SEPARATOR_CHARS = '/\\-_.?=&#:';
    const TOKEN = new RegExp(`[^${SEPARATOR_CHARS}]+|[${SEPARATOR_CHARS}]`, 'g');
    const SEPARATOR = new RegExp(`^[${SEPARATOR_CHARS}]$`);

    const tokenize = (url: string): string[] => url.match(TOKEN) ?? [];
    const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const actualTokens = tokenize(actual);
    const expectedTokens = tokenize(expected);

    const lcs = Array.from({ length: actualTokens.length + 1 }, () => new Array<number>(expectedTokens.length + 1).fill(0));
    for (let i = actualTokens.length - 1; i >= 0; i--)
      for (let j = expectedTokens.length - 1; j >= 0; j--) lcs[i][j] = actualTokens[i] === expectedTokens[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);

    const changed = new Array<boolean>(expectedTokens.length).fill(true);
    let i = 0;
    let j = 0;
    while (i < actualTokens.length && j < expectedTokens.length) {
      if (actualTokens[i] === expectedTokens[j]) changed[j++] = (i++, false);
      else if (lcs[i + 1][j] >= lcs[i][j + 1]) i++;
      else j++;
    }
    for (let k = 1; k < expectedTokens.length - 1; k++) if (SEPARATOR.test(expectedTokens[k]) && changed[k - 1] && changed[k + 1]) changed[k] = true;

    let html = '';
    for (let k = 0; k < expectedTokens.length; ) {
      let end = k;
      while (end < expectedTokens.length && changed[end] === changed[k]) end++;
      const text = escapeHtml(expectedTokens.slice(k, end).join(''));
      html += changed[k] ? `<mark>${text}</mark>` : text;
      k = end;
    }
    return html;
  }
}
