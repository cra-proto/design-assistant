import { inject, Injectable } from '@angular/core';

import { LinksService } from '../../../../services/data-sources/links.service';

import { getLinkData, LinkData } from '../../../../utilities/html/extract-content.util';
import { getUrlLang } from '../../../../utilities/html/link.util';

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
  expectedEn?: string; // from link index
  expectedFr?: string; // from link index
}

@Injectable({ providedIn: 'root' })
export class CompareLinksService {
  private linksService = inject(LinksService);

  async getLinkRows(htmlEN: Document, htmlFR: Document): Promise<LinkRow[]> {
    const enLinks = getLinkData(htmlEN) ?? [];
    const frLinks = getLinkData(htmlFR) ?? [];

    const allUrls = [...new Set([...enLinks, ...frLinks].map((link) => link.url))];

    return this.mapLinks(enLinks, frLinks, await this.linksService.getPairs(allUrls));
  }

  /**
   * Lines up the English and French links and checks that they go to the same destination.
   *  1. Match each English link to the French equivalent in the link index
   *     Fallback alignment: identical destination (i.e. wrong lang links) and duplicates are then matched in page order
   *  2. Leftover links are shown side-by-side if possible or alone if one lang has more links
   */
  private mapLinks(en: LinkData[], fr: LinkData[], pairs: ReadonlyMap<string, { path: string; oppPath: string | null }> = new Map()): LinkRow[] {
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
      const row = this.buildRow(enEntry, frEntry, isMatch);
      rows.push(row);
      if (frEntry) rowOfFr.set(frEntry.index, row);
    }

    // Put French links with no English equivalent after the row of the closest preceding French link
    for (const frEntry of leftFr.filter((frEntry) => !rowOfFr.has(frEntry.index))) {
      const row = this.buildRow(undefined, frEntry, false);
      let prevRow: LinkRow | undefined;
      for (let prev = frEntry.index - 1; prev >= 0 && !prevRow; prev--) prevRow = rowOfFr.get(prev);
      rows.splice(prevRow ? rows.indexOf(prevRow) + 1 : 0, 0, row);
      rowOfFr.set(frEntry.index, row);
    }
    return rows;
  }

  private buildRow(a: LinkEntry | undefined, b: LinkEntry | undefined, isMatch: boolean): LinkRow {
    const enLang = a && getUrlLang(a.linkData.url);
    const frLang = b && getUrlLang(b.linkData.url);
    const wrongLanguage = enLang === 'fr' || frLang === 'en';

    const status = wrongLanguage ? 'wrongLanguage' : isMatch ? 'match' : a?.oppPath || b?.oppPath ? 'mismatch' : 'unknown';
    const row: LinkRow = { en: a?.linkData, fr: b?.linkData, status };

    if (status === 'mismatch' || status === 'wrongLanguage') {
      const frPath = enLang === 'en' ? a?.oppPath : frLang === 'en' ? b?.oppPath : undefined;
      const enPath = frLang === 'fr' ? b?.oppPath : enLang === 'fr' ? a?.oppPath : undefined;
      if (frPath) row.expectedFr = frPath;
      if (enPath) row.expectedEn = enPath;
    }
    return row;
  }
}
