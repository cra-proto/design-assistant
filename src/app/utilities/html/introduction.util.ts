const INTRODUCTION_BOUNDARY_SELECTOR = ['h2', '.gc-most-requested', 'section.gc-srvinfo', '.gc-features', 'nav.gc-subway'].join(', ');

const INTRODUCTION_EXCLUSION_SELECTOR = [
  'nav',
  'header',
  'footer',
  'aside',
  'details',
  '.alert',
  '[role="alert"]',
  '[hidden]',
  '[aria-hidden="true"]',
  '.breadcrumb',
  '.gc-most-requested',
  'section.gc-srvinfo',
  '.gc-features',
  '.pagedetails',
  '.gc-subway',
  '.gc-contextual',
].join(', ');

const HEADING_BOUNDARY_EXCLUSION_SELECTOR = ['nav', 'header', 'footer', 'aside', 'details', '.alert', '[role="alert"]', '[hidden]', '[aria-hidden="true"]'].join(', ');

const RESCUE_LINK_LABEL = /^(?:you may be looking for|vous cherchez peut[-\s]+(?:\u00eatre|etre))\s*:?$/i;
const FORMER_NAME_LABEL = /^(?:formerly known as|pr(?:\u00e9|e)c(?:\u00e9|e)demment connu(?:e)? sous le nom de)\s*:/i;
const SUPPLEMENTARY_LINK_LABEL =
  /^(?:for (?:more|additional) information|to learn more|pour (?:en savoir plus|plus de renseignements|obtenir plus de renseignements)|pour en apprendre davantage)\b/i;

/**
 * Returns the page's introductory prose in document order.
 *
 * Introductory paragraphs appear after the page heading and before the first
 * primary content component. Known ancillary blocks are ignored without
 * preventing a genuine introduction later in the introductory region.
 */
export function extractIntroductionParagraphs(doc: Document): HTMLElement[] {
  const root = doc.querySelector<HTMLElement>('main') ?? doc.body;
  if (!root) return [];

  const hgroup = root.querySelector<HTMLElement>('hgroup#wb-cont');
  const hgroupHeading = hgroup?.querySelector('h1');
  const h1 = hgroupHeading && !hgroupHeading.closest('nav') ? hgroupHeading : Array.from(root.querySelectorAll<HTMLElement>('h1')).find((candidate) => !candidate.closest('nav'));
  const heading = hgroup ?? h1;
  const boundary = Array.from(root.querySelectorAll<HTMLElement>(INTRODUCTION_BOUNDARY_SELECTOR)).find(
    (candidate) =>
      (!heading || !!(heading.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING)) &&
      (candidate.tagName !== 'H2' || !candidate.closest(HEADING_BOUNDARY_EXCLUSION_SELECTOR)),
  );

  return Array.from(root.querySelectorAll<HTMLElement>('p')).filter((paragraph) => {
    const text = paragraph.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    if (!text || paragraph.closest(INTRODUCTION_EXCLUSION_SELECTOR)) return false;
    if (heading && !(heading.compareDocumentPosition(paragraph) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
    if (boundary && !(paragraph.compareDocumentPosition(boundary) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
    if (RESCUE_LINK_LABEL.test(text) || FORMER_NAME_LABEL.test(text)) return false;
    if (paragraph.querySelector('a[href]') && SUPPLEMENTARY_LINK_LABEL.test(text)) return false;
    return true;
  });
}
