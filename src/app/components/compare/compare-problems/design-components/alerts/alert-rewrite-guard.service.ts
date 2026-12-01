/* eslint-disable @typescript-eslint/prefer-nullish-coalescing */
import { inject, Injectable } from '@angular/core';

import { TranslateService } from '@ngx-translate/core';

import { AlertRewriteIssueInput, AlertRewritePlan, AlertRewriteRepairCandidate, AlertRewriteResult, AlertRewriteService } from './alert-rewrite.service';

import { AlertRewriteExample } from '../../../../../common/prompts/prompt.model';

import { removeAlertRewritePlacementReviewNotices } from '../../../../../common/alert-rewrite-status.utils';
import { getExpectedAlertHeadingTag } from './alert-heading-hierarchy.utils';
import { coerceInteractiveResultLeadIns, getReportableAlerts } from './alert-reportable.utils';

export interface AlertHtmlRewrite {
  alert_index: number;
  rewritten_alert_html: string;
}

export type AlertLinkLeadInIssue = 'fullSentenceLinksNeedLeadIn' | 'linkLeadInNotStandalone';

@Injectable({ providedIn: 'root' })
export class AlertRewriteGuardService {
  private alertRewrite = inject(AlertRewriteService);
  private translate = inject(TranslateService);

  // Extracts the alert body text used by planning and copy-detection logic.
  getAlertTextForRewrite(alertElement: Element): string {
    const firstParagraph = alertElement.querySelector('p');
    const paragraphText = firstParagraph?.textContent?.trim() || '';
    if (paragraphText) return paragraphText;
    return (alertElement.textContent || '').trim();
  }

  // Pulls the alert heading so rewrite prompts and diagnostics can preserve it.
  getAlertHeadingForRewrite(alertElement: Element): string {
    const headingEl = alertElement.querySelector<HTMLElement>('h1, h2, h3, h4, h5, h6');
    return (headingEl?.textContent || '').trim();
  }

  // Keeps per-alert issues aligned with the alert being rewritten while still
  // preserving any global issues that apply to every alert.
  getIssuesForAlertIndex(issues: AlertRewriteIssueInput[], alertIndex: number): AlertRewriteIssueInput[] {
    const hasIndexedIssues = issues.some((issue) => Number.isFinite(issue.alertIndex));
    const globalIssues = issues.filter((issue) => !Number.isFinite(issue.alertIndex));
    const specificIssues = issues.filter((issue) => issue.alertIndex === alertIndex);

    if (!hasIndexedIssues) {
      return issues;
    }
    if (specificIssues.length) {
      return [...globalIssues, ...specificIssues];
    }
    return globalIssues;
  }

  // Alerts must expose a semantic heading for screen reader navigation.
  hasSemanticHeading(alertHtml: string): boolean {
    try {
      const doc = new DOMParser().parseFromString(alertHtml, 'text/html');
      return !!doc.body.querySelector('h1, h2, h3, h4, h5, h6');
    } catch {
      return false;
    }
  }

  getExpectedAlertHeadingTag(alertElement: Element): string {
    return getExpectedAlertHeadingTag(alertElement);
  }

  hasAlertHeadingHierarchy(alertHtml: string, expectedTag: string): boolean {
    try {
      const doc = new DOMParser().parseFromString(alertHtml, 'text/html');
      const heading = doc.body.querySelector<HTMLElement>('h1, h2, h3, h4, h5, h6');
      if (!heading || heading.tagName.toLowerCase() !== expectedTag.toLowerCase()) return false;

      if (expectedTag.toLowerCase() === 'h2') return heading.className.trim() === 'h3';

      const semanticLevel = Number(expectedTag.slice(1));
      return Array.from(heading.classList).every((className) => {
        const headingSizeClass = className.match(/^h([1-6])$/i);
        return !headingSizeClass || Number(headingSizeClass[1]) > semanticLevel;
      });
    } catch {
      return false;
    }
  }

  ensureAlertHeadingHierarchy(alertHtml: string, expectedTag: string, headingText: string): string {
    try {
      if (!/^h[1-6]$/i.test(expectedTag)) return alertHtml;
      const doc = new DOMParser().parseFromString(alertHtml, 'text/html');
      const root = doc.body.firstElementChild as HTMLElement | null;
      if (!root) return alertHtml;

      let heading = root.querySelector<HTMLElement>('h1, h2, h3, h4, h5, h6');
      if (!heading) {
        const normalizedHeading = (headingText || '').trim();
        if (!normalizedHeading) return root.outerHTML.trim();
        heading = doc.createElement(expectedTag.toLowerCase());
        heading.textContent = normalizedHeading;
        root.insertBefore(heading, root.firstChild);
      } else if (heading.tagName.toLowerCase() !== expectedTag.toLowerCase()) {
        const replacement = doc.createElement(expectedTag.toLowerCase());
        Array.from(heading.attributes).forEach((attribute) => replacement.setAttribute(attribute.name, attribute.value));
        replacement.append(...Array.from(heading.childNodes));
        heading.replaceWith(replacement);
        heading = replacement;
      }

      if (expectedTag.toLowerCase() === 'h2') {
        heading.setAttribute('class', 'h3');
      } else {
        const semanticLevel = Number(expectedTag.slice(1));
        Array.from(heading.classList).forEach((className) => {
          const headingSizeClass = className.match(/^h([1-6])$/i);
          if (headingSizeClass && Number(headingSizeClass[1]) <= semanticLevel) {
            heading.classList.remove(className);
          }
        });
        if (!heading.className.trim()) heading.removeAttribute('class');
      }
      return root.outerHTML.trim();
    } catch {
      return alertHtml;
    }
  }

  // Final heading insertion keeps the wrapper valid if retries and local repair
  // still return body-only content.
  ensureSemanticHeading(alertHtml: string, headingText: string): string {
    try {
      const doc = new DOMParser().parseFromString(alertHtml, 'text/html');
      if (doc.body.childElementCount !== 1) return doc.body.innerHTML.trim();
      const root = doc.body.firstElementChild as HTMLElement | null;
      if (!root) return alertHtml;
      if (root.querySelector('h1, h2, h3, h4, h5, h6')) return root.outerHTML.trim();

      const normalizedHeading = (headingText || '').trim();
      if (!normalizedHeading) return root.outerHTML.trim();

      const headingEl = doc.createElement('h3');
      headingEl.textContent = normalizedHeading;
      root.insertBefore(headingEl, root.firstChild);
      return root.outerHTML.trim();
    } catch {
      return alertHtml;
    }
  }

  // Keeps the source alert type unless a selected issue authorizes changing it.
  preserveOriginalAlertType(rewrittenHtml: string, originalHtml: string): string {
    try {
      const typeClasses = ['alert-info', 'alert-warning', 'alert-danger', 'alert-error', 'alert-success'];
      const originalDoc = new DOMParser().parseFromString(originalHtml || '', 'text/html');
      const rewrittenDoc = new DOMParser().parseFromString(rewrittenHtml || '', 'text/html');
      const originalAlert = originalDoc.body.querySelector<HTMLElement>('.alert');
      const rewrittenAlert = rewrittenDoc.body.querySelector<HTMLElement>('.alert');
      if (!originalAlert || !rewrittenAlert) return rewrittenHtml;

      const originalTypeClasses = typeClasses.filter((className) => originalAlert.classList.contains(className));
      typeClasses.forEach((className) => rewrittenAlert.classList.remove(className));
      originalTypeClasses.forEach((className) => rewrittenAlert.classList.add(className));
      return rewrittenAlert.outerHTML.trim();
    } catch {
      return rewrittenHtml;
    }
  }

  // Rejects outputs where link-direction text is malformed:
  // link-only sentences, embedded lead-ins, or lead-ins in the wrong paragraph shape.
  hasFullSentenceLinkWithoutAllowedLeadIn(alertHtml: string): boolean {
    return this.getFullSentenceLinkLeadInIssue(alertHtml) !== null;
  }

  getFullSentenceLinkLeadInIssue(alertHtml: string): AlertLinkLeadInIssue | null {
    try {
      const doc = new DOMParser().parseFromString(alertHtml, 'text/html');
      const root = doc.body.firstElementChild as HTMLElement | null;
      if (!root) return null;

      const blocks = this.getLeadInCheckBlocks(root, doc);
      for (const block of blocks) {
        const anchors = Array.from(block.querySelectorAll('a'));
        if (!anchors.length) continue;

        const markerPrefix = '[[link:';
        const markerSuffix = ']]';
        const paragraphWithMarkers = this.normalizeLeadInText(
          Array.from(block.childNodes)
            .map((node) => {
              if (node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName.toLowerCase() === 'a') {
                const anchorText = this.normalizeLeadInText(node.textContent || '');
                return `${markerPrefix}${anchorText}${markerSuffix}`;
              }
              return node.textContent || '';
            })
            .join(' '),
        );
        if (!paragraphWithMarkers) continue;

        const sentences =
          paragraphWithMarkers
            .match(/[^.!?]+[.!?]?/g)
            ?.map((sentence) => sentence.trim())
            .filter((sentence) => !!sentence) ?? [];
        if (!sentences.length) continue;

        for (const sentence of sentences) {
          if (!sentence.includes(markerPrefix)) continue;

          const sentenceWithoutLinks = this.normalizeLeadInText(sentence.replace(/\[\[link:[^\]]+\]\]/g, ' '));
          const leadInText = sentenceWithoutLinks.replace(/[.!?]\s*$/g, '').trim();
          const hasAllowedLeadIn = this.isValidStandaloneLinkLeadIn(leadInText);
          const hasDirectionalLeadIn = this.hasDirectionalLinkLeadIn(leadInText);
          const nonLinkText = sentenceWithoutLinks.replace(/[:;,.!?()\-\u2013\u2014]/g, '').trim();
          const linkSentenceOnly = !nonLinkText;

          if ((hasAllowedLeadIn || hasDirectionalLeadIn) && sentences.length > 1) {
            return 'linkLeadInNotStandalone';
          }

          if (hasAllowedLeadIn) {
            continue;
          }

          if (hasDirectionalLeadIn) {
            return 'fullSentenceLinksNeedLeadIn';
          }
          if (linkSentenceOnly && this.hasStandaloneActionVerbLinkText(sentence, markerPrefix, markerSuffix)) {
            if (sentences.length > 1) return 'linkLeadInNotStandalone';
            continue;
          }

          if (linkSentenceOnly) return 'fullSentenceLinksNeedLeadIn';
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  repairEmbeddedStandaloneLeadInParagraphs(alertHtml: string, contentLanguage: 'en' | 'fr' = 'en'): string {
    try {
      const doc = new DOMParser().parseFromString(alertHtml || '', 'text/html');
      const root = doc.body.firstElementChild as HTMLElement | null;
      if (!root) return alertHtml;

      Array.from(root.querySelectorAll('p')).forEach((paragraph) => {
        const anchors = Array.from(paragraph.querySelectorAll('a')).filter((anchor) => anchor.parentElement === paragraph);
        if (!anchors.length) return;

        const anchor = anchors[anchors.length - 1];

        const childNodes = Array.from(paragraph.childNodes);
        const anchorIndex = childNodes.indexOf(anchor);
        if (anchorIndex === 0) {
          const afterNodes = childNodes.slice(1);
          if (anchors.length !== 1 || afterNodes.some((node) => node.nodeType !== Node.TEXT_NODE)) return;
          const afterText = afterNodes.map((node) => node.textContent || '').join('');
          if (afterText.replace(/[:;,.!?\s]/g, '')) return;

          paragraph.insertBefore(doc.createTextNode(`${this.getDefaultStandaloneLinkLeadIn(contentLanguage)} `), anchor);
          afterNodes.forEach((node) => node.remove());
          return;
        }
        if (anchorIndex < 1) return;

        const beforeNode = childNodes[anchorIndex - 1];
        if (beforeNode.nodeType !== Node.TEXT_NODE) return;
        const afterNodes = childNodes.slice(anchorIndex + 1);
        if (afterNodes.some((node) => node.nodeType !== Node.TEXT_NODE)) return;

        const beforeText = beforeNode.textContent || '';
        const afterText = afterNodes.map((node) => node.textContent || '').join('');
        if (afterText.replace(/[:;,.!?\s]/g, '')) return;

        if (/[.!?]\s*$/.test(beforeText) && this.containsActionVerbLinkText(anchor.textContent || '')) {
          beforeNode.textContent = beforeText.trimEnd();
          const linkParagraph = doc.createElement('p');
          linkParagraph.appendChild(anchor);
          afterNodes.forEach((node) => node.remove());
          paragraph.insertAdjacentElement('afterend', linkParagraph);
          return;
        }

        const split = beforeText.match(/^([\s\S]*[.!?])\s+([^.!?]+)$/);
        if (split) {
          const explanatoryText = (split[1] || '').trim();
          const leadInText = (split[2] || '').trim();
          const repairedLeadInText = this.getRepairedStandaloneLinkLeadIn(leadInText);
          if (!explanatoryText || !repairedLeadInText) {
            return;
          }

          beforeNode.textContent = explanatoryText;
          const repairedAnchor = anchor.cloneNode(true);
          anchor.remove();
          afterNodes.forEach((node) => node.remove());

          const linkParagraph = doc.createElement('p');
          linkParagraph.appendChild(doc.createTextNode(`${repairedLeadInText} `));
          linkParagraph.appendChild(repairedAnchor);

          paragraph.insertAdjacentElement('afterend', linkParagraph);
          return;
        }

        const repairedLeadInText = this.getRepairedStandaloneLinkLeadIn(beforeText.trim());
        if (!repairedLeadInText) return;

        const hasEarlierContent = childNodes.slice(0, anchorIndex - 1).some((node) => node.nodeType === Node.ELEMENT_NODE || !!(node.textContent || '').trim());
        if (hasEarlierContent) {
          const repairedAnchor = anchor.cloneNode(true);
          beforeNode.remove();
          anchor.remove();
          afterNodes.forEach((node) => node.remove());

          const linkParagraph = doc.createElement('p');
          linkParagraph.appendChild(doc.createTextNode(`${repairedLeadInText} `));
          linkParagraph.appendChild(repairedAnchor);
          paragraph.insertAdjacentElement('afterend', linkParagraph);
          return;
        }

        beforeNode.textContent = `${repairedLeadInText} `;
        afterNodes.forEach((node) => node.remove());
      });

      return root.outerHTML.trim();
    } catch {
      return alertHtml;
    }
  }

  // Local repair is the last deterministic cleanup pass after model retries are exhausted.
  // It fixes wrapper/link issues without making another network call.
  tryLocalAlertRewriteRepair(params: {
    result: AlertRewriteRepairCandidate;
    originalAlertHtml: string;
    originalHeading?: string;
    originalAlertText: string;
    plan: AlertRewritePlan;
    selectedExamples: AlertRewriteExample[];
    allowLinkRemoval: boolean;
    contentLanguage?: 'en' | 'fr';
    expectedHeadingTag: string;
  }): AlertRewriteResult | null {
    const originalHasAnchor = /<a\b/i.test(params.originalAlertHtml);

    const initialCandidate = this.alertRewrite.parseAlertRewriteResponse(
      JSON.stringify({
        rewrittenAlertHtml: this.stripLinkPlaceholders(params.result.rewrittenAlertHtml || ''),
        rewrittenHeading: this.stripLinkPlaceholders(params.result.rewrittenHeading || ''),
        rewrittenAlert: this.stripLinkPlaceholders(params.result.rewrittenAlert || ''),
        appliedDirectives: params.result.appliedDirectives,
        exampleIdsUsed: params.result.exampleIdsUsed,
      }),
      params.plan,
      params.selectedExamples,
    );

    const wrapperFallbackHtml =
      this.buildAlertWrapperFromOriginal({
        originalAlertHtml: params.originalAlertHtml,
        heading: this.stripLinkPlaceholders(params.result.rewrittenHeading || '') || params.originalHeading || '',
        text: this.stripLinkPlaceholders(params.result.rewrittenAlert || '') || params.originalAlertText,
      }) || '';

    let candidate = initialCandidate;
    if (!candidate?.rewrittenAlertHtml && wrapperFallbackHtml) {
      candidate = this.alertRewrite.parseAlertRewriteResponse(
        JSON.stringify({
          rewrittenAlertHtml: wrapperFallbackHtml,
          rewrittenHeading: this.stripLinkPlaceholders(params.result.rewrittenHeading || '') || params.originalHeading || '',
          rewrittenAlert: this.stripLinkPlaceholders(params.result.rewrittenAlert || '') || params.originalAlertText,
          appliedDirectives: params.result.appliedDirectives,
          exampleIdsUsed: params.result.exampleIdsUsed,
        }),
        params.plan,
        params.selectedExamples,
      );
    }

    if (!candidate?.rewrittenAlertHtml) return null;

    let repairedHtml = candidate.rewrittenAlertHtml;
    if (!originalHasAnchor) {
      repairedHtml = this.removeAnchorsPreservingText(repairedHtml);
    } else if (!/<a\b/i.test(repairedHtml)) {
      repairedHtml = this.ensureAtLeastOneOriginalLink(repairedHtml, params.originalAlertHtml, params.contentLanguage ?? 'en');
    }
    if (!this.hasSemanticHeading(repairedHtml)) {
      repairedHtml = this.ensureSemanticHeading(repairedHtml, candidate.rewrittenHeading || params.originalHeading || '');
    }
    repairedHtml = this.ensureAlertHeadingHierarchy(repairedHtml, params.expectedHeadingTag, candidate.rewrittenHeading || params.originalHeading || '');
    repairedHtml = this.moveAddedLearnAboutLeadInOutsideLink(repairedHtml, params.originalAlertHtml);
    repairedHtml = this.repairEmbeddedStandaloneLeadInParagraphs(repairedHtml, params.contentLanguage ?? 'en');
    repairedHtml = this.stripRedundantLeadInsBeforeActionLinks(repairedHtml);
    repairedHtml = this.stripStandaloneLinkTerminalPunctuation(repairedHtml);

    const repaired = this.alertRewrite.parseAlertRewriteResponse(
      JSON.stringify({
        rewrittenAlertHtml: repairedHtml,
        rewrittenHeading: candidate.rewrittenHeading,
        rewrittenAlert: candidate.rewrittenAlert,
        appliedDirectives: candidate.appliedDirectives,
        exampleIdsUsed: candidate.exampleIdsUsed,
      }),
      params.plan,
      params.selectedExamples,
    );
    if (!repaired?.rewrittenAlertHtml) return null;

    const repairedHasAnchor = /<a\b/i.test(repaired.rewrittenAlertHtml);
    if (!this.hasSemanticHeading(repaired.rewrittenAlertHtml)) return null;
    if (!this.hasAlertHeadingHierarchy(repaired.rewrittenAlertHtml, params.expectedHeadingTag)) return null;
    if (!originalHasAnchor && repairedHasAnchor) return null;
    if (originalHasAnchor && !repairedHasAnchor) {
      return null;
    }
    if (originalHasAnchor && !params.allowLinkRemoval && this.getMissingOriginalLinkHrefs(params.originalAlertHtml, repaired.rewrittenAlertHtml).length) {
      return null;
    }
    if (repairedHasAnchor && this.hasFullSentenceLinkWithoutAllowedLeadIn(repaired.rewrittenAlertHtml)) {
      return null;
    }

    const copyCheck = this.alertRewrite.detectExampleCopy({
      result: repaired,
      selectedExamples: params.selectedExamples,
      originalHeading: params.originalHeading,
      originalAlertText: params.originalAlertText,
    });
    if (copyCheck.isCopy) return null;

    return repaired;
  }

  // The rewrite may only drop links when the issue list or plan explicitly supports it.
  shouldAllowAlertLinkRemoval(issues: AlertRewriteIssueInput[], plan: AlertRewritePlan): boolean {
    const hasTooManyLinksIssue = issues.some((issue) => (issue.category || '').toLowerCase().includes('too many links'));
    return hasTooManyLinksIssue || plan.criteriaMatched.includes('C3_too_many_links') || plan.directives.some((directive) => directive.op === 'limit_links');
  }

  getMissingOriginalLinkHrefs(originalAlertHtml: string, rewrittenAlertHtml: string): string[] {
    try {
      const originalDoc = new DOMParser().parseFromString(originalAlertHtml || '', 'text/html');
      const rewrittenDoc = new DOMParser().parseFromString(rewrittenAlertHtml || '', 'text/html');
      const originalHrefs = Array.from(originalDoc.body.querySelectorAll('a[href]'))
        .map((anchor) => (anchor.getAttribute('href') || '').trim())
        .filter((href) => !!href);
      const rewrittenHrefs = new Set(
        Array.from(rewrittenDoc.body.querySelectorAll('a[href]'))
          .map((anchor) => (anchor.getAttribute('href') || '').trim())
          .filter((href) => !!href),
      );
      return Array.from(new Set(originalHrefs.filter((href) => !rewrittenHrefs.has(href))));
    } catch {
      return [];
    }
  }

  // Applies the successful per-alert rewrites back onto the original document.
  applyAlertHtmlRewrites(originalHtml: string, rewrites: AlertHtmlRewrite[]): string | null {
    if (!rewrites.length) return null;

    const parser = new DOMParser();
    const doc = parser.parseFromString(originalHtml, 'text/html');
    removeAlertRewritePlacementReviewNotices(doc);
    const alerts = getReportableAlerts(doc, {
      interactiveResultLeadIns: this.getInteractiveResultLeadIns(),
    });
    if (!alerts.length) return null;

    for (const rewrite of rewrites) {
      const target = alerts[rewrite.alert_index - 1];
      if (!target) continue;
      const updatedDoc = parser.parseFromString(rewrite.rewritten_alert_html, 'text/html');
      const replacementNodes = Array.from(updatedDoc.body.childNodes).filter((node) => {
        if (node.nodeType !== Node.TEXT_NODE) return true;
        return !!(node.textContent || '').trim();
      });
      const replacementAlerts = replacementNodes.filter((node): node is HTMLElement => node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).classList.contains('alert'));
      if (!replacementNodes.length || !replacementAlerts.length) continue;

      const rewrittenAlert = replacementAlerts[replacementAlerts.length - 1];
      if (!rewrittenAlert) continue;
      if (rewrittenAlert.tagName !== target.tagName) {
        const normalizedAlert = updatedDoc.createElement(target.tagName.toLowerCase());
        Array.from(rewrittenAlert.attributes).forEach((attribute) => {
          normalizedAlert.setAttribute(attribute.name, attribute.value);
        });
        normalizedAlert.append(...Array.from(rewrittenAlert.childNodes));
        const rewrittenAlertIndex = replacementNodes.indexOf(rewrittenAlert);
        rewrittenAlert.replaceWith(normalizedAlert);
        if (rewrittenAlertIndex >= 0) {
          replacementNodes[rewrittenAlertIndex] = normalizedAlert;
        }
      }

      const importedNodes = replacementNodes.map((node) => doc.importNode(node, true));
      target.replaceWith(...importedNodes);
    }

    return doc.body.outerHTML;
  }

  removeRedundantLeadInsBeforeActionLinks(alertHtml: string): string {
    return this.stripRedundantLeadInsBeforeActionLinks(alertHtml);
  }

  removeStandaloneLinkTerminalPunctuation(alertHtml: string): string {
    return this.stripStandaloneLinkTerminalPunctuation(alertHtml);
  }

  preserveOriginalStandaloneLinkLeadIns(rewrittenHtml: string, originalAlertHtml: string): string {
    try {
      const originalDoc = new DOMParser().parseFromString(originalAlertHtml || '', 'text/html');
      const originalLeadInsByHref = new Map<string, string>();
      const originalLeadInsByNormalizedHref = new Map<string, string>();
      const originalLeadInsByLinkText = new Map<string, string>();
      originalDoc.body.querySelectorAll('a[href]').forEach((anchor) => {
        const href = anchor.getAttribute('href') || '';
        if (!href || originalLeadInsByHref.has(href)) return;
        const leadIn = this.getOriginalStandaloneLinkLeadIn(anchor);
        if (!leadIn) return;

        originalLeadInsByHref.set(href, leadIn);
        this.setUniqueLeadIn(originalLeadInsByNormalizedHref, this.normalizeHrefForLeadInMatch(href), leadIn);
        this.setUniqueLeadIn(originalLeadInsByLinkText, this.normalizeLinkTextForLeadInMatch(anchor.textContent || ''), leadIn);
      });
      if (!originalLeadInsByHref.size && !originalLeadInsByNormalizedHref.size && !originalLeadInsByLinkText.size) {
        return rewrittenHtml;
      }

      const rewrittenDoc = new DOMParser().parseFromString(rewrittenHtml || '', 'text/html');
      const root = rewrittenDoc.body.firstElementChild as HTMLElement | null;
      if (!root) return rewrittenHtml;

      root.querySelectorAll('a[href]').forEach((anchor) => {
        const href = anchor.getAttribute('href') || '';
        const originalLeadIn =
          originalLeadInsByHref.get(href) ||
          originalLeadInsByNormalizedHref.get(this.normalizeHrefForLeadInMatch(href)) ||
          originalLeadInsByLinkText.get(this.normalizeLinkTextForLeadInMatch(anchor.textContent || ''));
        if (!originalLeadIn) return;
        this.restoreInlineStandaloneLeadIn(anchor, originalLeadIn);
        this.restorePreviousStandaloneLeadIn(anchor, originalLeadIn);
      });

      return root.outerHTML.trim();
    } catch {
      return rewrittenHtml;
    }
  }

  moveAddedLearnAboutLeadInOutsideLink(rewrittenHtml: string, originalAlertHtml: string): string {
    try {
      const originalDoc = new DOMParser().parseFromString(originalAlertHtml || '', 'text/html');
      const originalTextByHref = new Map<string, string>();
      const originalTextByNormalizedHref = new Map<string, string>();
      originalDoc.body.querySelectorAll('a[href]').forEach((anchor) => {
        const href = anchor.getAttribute('href') || '';
        const text = (anchor.textContent || '').replace(/\s+/g, ' ').trim();
        if (!href || !text) return;
        originalTextByHref.set(href, text);
        originalTextByNormalizedHref.set(this.normalizeHrefForLeadInMatch(href), text);
      });
      if (!originalTextByHref.size) return rewrittenHtml;

      const rewrittenDoc = new DOMParser().parseFromString(rewrittenHtml || '', 'text/html');
      const root = rewrittenDoc.body.firstElementChild as HTMLElement | null;
      if (!root) return rewrittenHtml;

      root.querySelectorAll('a[href]').forEach((anchor) => {
        const href = anchor.getAttribute('href') || '';
        const originalText = originalTextByHref.get(href) || originalTextByNormalizedHref.get(this.normalizeHrefForLeadInMatch(href));
        if (!originalText) return;

        const rewrittenText = (anchor.textContent || '').replace(/\s+/g, ' ').trim();
        const match = rewrittenText.match(/^learn about(\s+the)?\s+(.+)$/i);
        if (!match) return;
        const destinationText = (match[2] || '').trim();
        if (this.normalizeLinkTextForLeadInMatch(destinationText) !== this.normalizeLinkTextForLeadInMatch(originalText)) return;

        const paragraph = anchor.closest('p');
        if (!paragraph || anchor.parentElement !== paragraph) return;
        const beforeRange = rewrittenDoc.createRange();
        beforeRange.setStart(paragraph, 0);
        beforeRange.setEndBefore(anchor);
        const beforeText = beforeRange.toString().trim();
        beforeRange.detach();

        const afterRange = rewrittenDoc.createRange();
        afterRange.setStartAfter(anchor);
        afterRange.setEnd(paragraph, paragraph.childNodes.length);
        const afterText = afterRange.toString();
        afterRange.detach();
        if (afterText.replace(/[.!?\s]/g, '')) return;

        anchor.textContent = originalText;
        const leadIn = match[1] ? 'Learn about the' : 'Learn about';
        if (!beforeText) {
          paragraph.insertBefore(rewrittenDoc.createTextNode(`${leadIn} `), anchor);
          this.removeTextAfterNode(anchor);
          return;
        }
        if (!/[.!?]$/.test(beforeText)) return;

        const linkParagraph = rewrittenDoc.createElement('p');
        linkParagraph.appendChild(rewrittenDoc.createTextNode(`${leadIn} `));
        this.removeTextAfterNode(anchor);
        linkParagraph.appendChild(anchor);
        const finalTextNode = Array.from(paragraph.childNodes)
          .reverse()
          .find((node) => node.nodeType === Node.TEXT_NODE);
        if (finalTextNode) finalTextNode.textContent = (finalTextNode.textContent || '').trimEnd();
        paragraph.insertAdjacentElement('afterend', linkParagraph);
      });

      return root.outerHTML.trim();
    } catch {
      return rewrittenHtml;
    }
  }

  // The remaining helpers support the guard logic above and stay private so the
  // orchestration layer only depends on the high-level validation/repair API.
  private normalizeLeadInText(value: string): string {
    return (value || '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  // Reuses paragraph validation when present, and falls back to direct alert-body
  // nodes when the model omits paragraph wrappers entirely.
  private getLeadInCheckBlocks(root: HTMLElement, doc: Document): HTMLElement[] {
    const blocks = Array.from(root.querySelectorAll('p'));
    const fallback = doc.createElement('div');

    Array.from(root.childNodes).forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        if ((node.textContent || '').trim()) {
          fallback.appendChild(node.cloneNode(true));
        }
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const element = node as HTMLElement;
      const tagName = element.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tagName) || tagName === 'p') return;
      fallback.appendChild(element.cloneNode(true));
    });

    if (fallback.querySelector('a')) {
      blocks.push(fallback);
    }

    return blocks;
  }

  private getInteractiveResultLeadIns(): string[] {
    return coerceInteractiveResultLeadIns(this.translate.instant('page.alerts.interactiveResultLeadIns'));
  }

  private isValidStandaloneLinkLeadIn(leadInText: string): boolean {
    const normalized = this.normalizeLeadInText(leadInText.replace(/[.!?]\s*$/g, ''));
    if (!normalized) return false;

    if (
      normalized === 'refer to:' ||
      normalized === 'for details:' ||
      normalized === 'learn more:' ||
      normalized === 'en savoir plus :' ||
      normalized === 'consultez :' ||
      /^learn about(?: the)?$/.test(normalized) ||
      /^(?:consultez la page|renseignez-vous sur)$/.test(normalized) ||
      /^(?:en savoir plus|renseignez-vous) sur(?: (?:le|la|les|l['’]))?$/.test(normalized)
    ) {
      return true;
    }
    return normalized.startsWith('find out');
  }

  // Broader than the valid-lead-in check: used to catch malformed directional
  // sentences such as "refer to <link>" inside a substantive paragraph.
  private hasDirectionalLinkLeadIn(leadInText: string): boolean {
    const normalized = this.normalizeLeadInText(leadInText.replace(/[.!?]\s*$/g, ''));
    if (!normalized) return false;

    if (normalized === 'apprenez-en' || normalized.startsWith('apprenez-en ')) return true;
    return (
      /\b(?:refer to|for details|learn more|en savoir plus|apprenez-en plus|consultez|renseignez-vous sur)\b/.test(normalized) ||
      /^pour plus d['’](?:informations|information),?\s+consultez la page:?$/.test(normalized) ||
      /^pour plus de renseignements,?\s+consultez la page:?$/.test(normalized)
    );
  }

  private getRepairedStandaloneLinkLeadIn(leadInText: string): string | null {
    const normalized = this.normalizeLeadInText(leadInText.replace(/[.!?]\s*$/g, ''));
    if (/^(?:for details|for more information),?\s+(?:refer to|visit)(?:\s+(?:the|this|that))?:?$/.test(normalized)) {
      return 'For details:';
    }
    if (/^refer to(?:\s+(?:the|this|that))?:?$/.test(normalized)) {
      return 'Refer to:';
    }
    if (
      normalized === 'en savoir plus' ||
      normalized === 'en savoir plus :' ||
      /^pour plus d['’](?:informations|information),?\s+consultez la page:?$/.test(normalized) ||
      /^pour plus de renseignements,?\s+consultez la page:?$/.test(normalized)
    ) {
      return 'En savoir plus :';
    }
    if (normalized === 'apprenez-en' || normalized.startsWith('apprenez-en ')) {
      return 'En savoir plus :';
    }
    if (normalized === 'consultez' || normalized === 'consultez :') {
      return 'Consultez :';
    }
    return this.isValidStandaloneLinkLeadIn(leadInText) ? leadInText.trim() : null;
  }

  private getDefaultStandaloneLinkLeadIn(contentLanguage: 'en' | 'fr'): string {
    return contentLanguage === 'fr' ? 'En savoir plus :' : 'Refer to:';
  }

  private hasStandaloneActionVerbLinkText(sentence: string, markerPrefix: string, markerSuffix: string): boolean {
    const escapedPrefix = markerPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedSuffix = markerSuffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const linkTextPattern = new RegExp(`${escapedPrefix}([^\\]]+)${escapedSuffix}`, 'g');
    const linkTexts = Array.from(sentence.matchAll(linkTextPattern))
      .map((match) => this.normalizeLeadInText(match[1] || ''))
      .filter((text) => !!text);

    return linkTexts.length > 0 && linkTexts.every((text) => this.containsActionVerbLinkText(text));
  }

  private containsActionVerbLinkText(linkText: string): boolean {
    const normalized = this.normalizeLeadInText(linkText);
    if (!normalized || /^learn more\b/.test(normalized)) return false;

    return /^(?:how to\s+)?(?:view|get|apply|register|sign in|sign up|log in|login|file|review|check|submit|download|pay|request|update|manage|start|use|learn|find out|create|cancel|send|confirm)\b/.test(
      normalized,
    );
  }

  private stripRedundantLeadInsBeforeActionLinks(alertHtml: string): string {
    try {
      const doc = new DOMParser().parseFromString(alertHtml || '', 'text/html');
      const root = doc.body.firstElementChild as HTMLElement | null;
      if (!root) return alertHtml;

      Array.from(root.querySelectorAll('p')).forEach((paragraph) => {
        const anchors = Array.from(paragraph.querySelectorAll('a'));
        if (anchors.length !== 1) return;

        const anchor = anchors[0];
        const anchorText = (anchor.textContent || '').trim();
        if (!this.containsActionVerbLinkText(anchorText)) return;

        const beforeRange = doc.createRange();
        beforeRange.setStart(paragraph, 0);
        beforeRange.setEndBefore(anchor);
        const beforeText = this.normalizeLeadInText(beforeRange.toString());
        beforeRange.detach();
        if (beforeText !== 'refer to:' && beforeText !== 'for details:' && beforeText !== 'learn more:') return;

        const afterRange = doc.createRange();
        afterRange.setStartAfter(anchor);
        afterRange.setEnd(paragraph, paragraph.childNodes.length);
        const afterText = afterRange.toString();
        afterRange.detach();
        if (afterText.replace(/[.!?\s]/g, '')) return;

        while (paragraph.firstChild && paragraph.firstChild !== anchor) {
          paragraph.removeChild(paragraph.firstChild);
        }
        this.removeTextAfterNode(anchor);
      });

      return root.outerHTML;
    } catch {
      return alertHtml;
    }
  }

  private stripStandaloneLinkTerminalPunctuation(alertHtml: string): string {
    try {
      const doc = new DOMParser().parseFromString(alertHtml || '', 'text/html');
      const root = doc.body.firstElementChild as HTMLElement | null;
      if (!root) return alertHtml;

      Array.from(root.querySelectorAll('p')).forEach((paragraph) => {
        const anchors = Array.from(paragraph.querySelectorAll('a'));
        if (anchors.length !== 1) return;

        const anchor = anchors[0];
        const beforeRange = doc.createRange();
        beforeRange.setStart(paragraph, 0);
        beforeRange.setEndBefore(anchor);
        const beforeText = this.normalizeLeadInText(beforeRange.toString());
        beforeRange.detach();

        const isStandaloneLink = !beforeText || this.isValidStandaloneLinkLeadIn(beforeText) || this.containsActionVerbLinkText(anchor.textContent || '');
        if (!isStandaloneLink) return;

        const afterRange = doc.createRange();
        afterRange.setStartAfter(anchor);
        afterRange.setEnd(paragraph, paragraph.childNodes.length);
        const afterText = afterRange.toString();
        afterRange.detach();
        if (!/^[\s.!?]+$/.test(afterText)) return;

        this.removeTextAfterNode(anchor);
      });

      return root.outerHTML.trim();
    } catch {
      return alertHtml;
    }
  }

  private removeTextAfterNode(node: Node): void {
    const parent = node.parentNode;
    if (!parent) return;

    while (node.nextSibling) {
      parent.removeChild(node.nextSibling);
    }
  }

  private stripLinkPlaceholders(value: string): string {
    return (value || '').replace(/\[(?:\/?\s*LINK|END\s+LINK)\]/gi, '').trim();
  }

  // Converts unexpected anchors back to plain text when the original alert had no links.
  private removeAnchorsPreservingText(alertHtml: string): string {
    try {
      const doc = new DOMParser().parseFromString(alertHtml, 'text/html');
      const root = doc.body.firstElementChild as HTMLElement | null;
      if (!root) return alertHtml;
      root.querySelectorAll('a').forEach((anchor) => {
        const textNode = doc.createTextNode(anchor.textContent || '');
        anchor.replaceWith(textNode);
      });
      return root.outerHTML.trim();
    } catch {
      return alertHtml;
    }
  }

  // Restores one original link when the rewrite incorrectly removed a required anchor.
  // Keep it in a standalone final paragraph so link-direction validation can pass.
  private ensureAtLeastOneOriginalLink(rewrittenHtml: string, originalAlertHtml: string, contentLanguage: 'en' | 'fr'): string {
    try {
      const sourceDoc = new DOMParser().parseFromString(originalAlertHtml, 'text/html');
      const sourceAnchor = sourceDoc.body.querySelector('a');
      if (!sourceAnchor) return rewrittenHtml;

      const rewrittenDoc = new DOMParser().parseFromString(rewrittenHtml, 'text/html');
      const root = rewrittenDoc.body.firstElementChild as HTMLElement | null;
      if (!root) return rewrittenHtml;
      if (root.querySelector('a')) return root.outerHTML.trim();

      const leadIn = this.getOriginalStandaloneLinkLeadIn(sourceAnchor) || this.getDefaultStandaloneLinkLeadIn(contentLanguage);
      const linkParagraph = rewrittenDoc.createElement('p');
      linkParagraph.insertAdjacentHTML('beforeend', `${leadIn} ${sourceAnchor.outerHTML}`);
      root.appendChild(linkParagraph);
      return root.outerHTML.trim();
    } catch {
      return rewrittenHtml;
    }
  }

  private getOriginalStandaloneLinkLeadIn(sourceAnchor: Element): string | null {
    const inlineParagraph = sourceAnchor.closest('p');
    if (inlineParagraph && inlineParagraph.querySelectorAll('a').length === 1) {
      const ownerDocument = inlineParagraph.ownerDocument;
      const beforeRange = ownerDocument.createRange();
      beforeRange.setStart(inlineParagraph, 0);
      beforeRange.setEndBefore(sourceAnchor);
      const leadIn = this.cleanOriginalLeadIn(beforeRange.toString());
      beforeRange.detach();
      if (leadIn) return leadIn;
    }

    const linkBlock = sourceAnchor.closest('p, ul, ol');
    let previous = linkBlock?.previousElementSibling || null;
    while (previous) {
      const text = (previous.textContent || '').trim();
      if (text) {
        return this.cleanOriginalLeadIn(text);
      }
      previous = previous.previousElementSibling;
    }
    return null;
  }

  private restoreInlineStandaloneLeadIn(anchor: Element, originalLeadIn: string): void {
    const paragraph = anchor.closest('p');
    if (!paragraph || paragraph.querySelectorAll('a').length !== 1) return;

    const ownerDocument = paragraph.ownerDocument;
    const beforeRange = ownerDocument.createRange();
    beforeRange.setStart(paragraph, 0);
    beforeRange.setEndBefore(anchor);
    const currentLeadIn = this.cleanOriginalLeadIn(beforeRange.toString());
    beforeRange.detach();
    if (!currentLeadIn || currentLeadIn === originalLeadIn) return;

    while (paragraph.firstChild && paragraph.firstChild !== anchor) {
      paragraph.removeChild(paragraph.firstChild);
    }
    paragraph.insertBefore(ownerDocument.createTextNode(`${originalLeadIn} `), anchor);
  }

  private restorePreviousStandaloneLeadIn(anchor: Element, originalLeadIn: string): void {
    const linkBlock = anchor.closest('ul, ol');
    if (!linkBlock) return;

    let previous = linkBlock.previousElementSibling;
    while (previous) {
      const currentLeadIn = this.cleanOriginalLeadIn(previous.textContent || '');
      if (currentLeadIn) {
        if (currentLeadIn !== originalLeadIn) {
          previous.textContent = originalLeadIn;
        }
        return;
      }
      if ((previous.textContent || '').trim()) return;
      previous = previous.previousElementSibling;
    }
  }

  private cleanOriginalLeadIn(leadInText: string): string | null {
    const leadIn = leadInText.replace(/[.!?]\s*$/g, '').trim();
    return this.isValidStandaloneLinkLeadIn(leadIn) ? leadIn : null;
  }

  private setUniqueLeadIn(map: Map<string, string>, key: string, leadIn: string): void {
    if (!key) return;
    if (map.has(key) && map.get(key) !== leadIn) {
      map.delete(key);
      return;
    }
    map.set(key, leadIn);
  }

  private normalizeHrefForLeadInMatch(href: string): string {
    const value = (href || '').trim();
    if (!value) return '';
    try {
      const url = new URL(value, 'https://www.canada.ca');
      return `${url.pathname}${url.search}${url.hash}`.toLowerCase();
    } catch {
      return value.toLowerCase();
    }
  }

  private normalizeLinkTextForLeadInMatch(value: string): string {
    return (value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  // Rebuilds a minimal alert wrapper when the model returns usable text but invalid structure.
  private buildAlertWrapperFromOriginal(params: { originalAlertHtml: string; heading: string; text: string }): string | null {
    try {
      const sourceDoc = new DOMParser().parseFromString(params.originalAlertHtml, 'text/html');
      const sourceRoot = sourceDoc.body.firstElementChild as HTMLElement | null;

      const doc = document.implementation.createHTMLDocument('');
      const wrapperTag = sourceRoot?.tagName?.toLowerCase() || 'div';
      const wrapper = doc.createElement(wrapperTag);
      wrapper.setAttribute('class', sourceRoot?.getAttribute('class') || 'alert alert-info');

      const headingText = (params.heading || '').trim();
      if (headingText) {
        const headingEl = doc.createElement('h3');
        headingEl.textContent = headingText;
        wrapper.appendChild(headingEl);
      }

      const bodyText = (params.text || '').trim();
      if (bodyText) {
        const bodyEl = doc.createElement('p');
        bodyEl.textContent = bodyText;
        wrapper.appendChild(bodyEl);
      }

      return wrapper.outerHTML.trim();
    } catch {
      return null;
    }
  }
}
