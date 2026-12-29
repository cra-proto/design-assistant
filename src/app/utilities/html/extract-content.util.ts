import { generateSHA } from './hash.util';
import { generatePath, normalizePath, normalizeUrl } from './link.util';
import { normalizeText } from './normalizer.util';
import { getHTMLReadability } from './readability.util';

import { isPortalDomain, isSignInLink } from '../../common/portal-domains.config';

import { PageTemplate } from '../../common/data.model';

export interface JsonMetadata {
  owner?: string; // jrc:content.json gcContributor
  email?: string; // jrc:content.json gcBranch
  lastPublished?: string; // jrc:content.json gcLastPublished
  lastModified?: string; // jrc:content.json cq:lastModified
  isFreestyle?: boolean; // jrc:content.json cq:template
}

export interface PageMetadata {
  oppUrl: string;
  h1?: string;
  doubleH1?: string;
  //Content
  contentHash?: string; // Hash of normalized page HTML at last crawl
  lastChecked?: string; // ISO string of fetch date
  //Metadata
  title?: string; // metadata title
  description?: string; // metadata description
  keywords?: string; // metadata keywords
  //Status
  noindex?: boolean; // True if page is not indexed for search
  isArchived: boolean; // True if page has archive banner
  linksToPortal: boolean; // True if page links to a portal
  linksToSignIn: boolean; // True if page links to the CRA sign-in page
  hasChatbot: boolean; // True if page has chatbot
  hasFieldflow: boolean; // True if page has fieldflow
  //Data
  parentPath?: string; // For page move detection
  wordCount?: number; // Count of words on page
  linkCount?: number; // Count of links on page
  template?: PageTemplate; // Determined based on page content & url pattern
  links?: string[];
  fleschKincaid: number;
  gunningFog: number;
  phoneNumbers: string[];
}

export interface BreadcrumbNode {
  label: string; // link text
  url: string; // link
  inScope?: boolean; // true = user-added page, false = page added from breadcrumb for context
  iaOrphan?: boolean; // true = IA orphan, false = link found on parent
  icon?: string; // represents status of link from parent to child
  iconTooltip?: string; // explanation for icon
  linkTooltip?: string; // explanation for color/boldness of label
  styleClass?: string; // for the label (used to set color and/or bold)
}

export interface LinkData {
  label: string;
  url: string;
  anchor?: string;
  query?: string;
}

export interface LinkContext {
  source: 'canada' | 'anchor' | 'external';
  title: string | null; // H1 or section heading or <title>
  intro: string | null; // "lead" / first meaningful paragraph / meta description
  contentText?: string | null; // optional fuller text (externals)
  titleSource?: 'main>h1' | 'document h1' | 'h1' | 'title' | 'anchorHeading' | 'anchorSummary' | 'anchorChildHeading' | 'anchorPrecedingHeading' | 'anchorText' | '2ndH1' | null;
  introSource?: 'gc-lead' | 'lead' | 'pagetagline' | 'p.lead' | 'firstMeaningfulPBeforeH2' | 'firstMeaningfulP' | 'metaDescription' | 'firstParas' | 'anchorSectionP' | 'anchorText' | null;
  anchorMeta?: { id?: string; headingTag?: string };
  anchorMissing?: true;
  httpStatus?: number;
  notFound?: true;
  redirectedTo?: string;
}

export function stringToDoc(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

/** Remove extra white space from a string */
export function removeExtraWhiteSpace(text?: string): string {
  return (text ?? '').replace(/[ \t\r\n\f]+/g, ' ').replace(/^ | $/g, '');
}

/** Extract opposite language URL */
export function getOppUrl(doc: Document, oppLang: string) {
  const hreflangPair = doc.querySelector(`link[rel="alternate"][hreflang="${oppLang}"]`)?.getAttribute('href') || '';
  const togglePair = doc.querySelector('#wb-lng a[lang][href]')?.getAttribute('href') || '';
  return normalizeUrl(hreflangPair || togglePair);
}

/** Extracts data from an HTML document */
export async function extractPageData(doc: Document, url: string): Promise<PageMetadata> {
  //Opposite language url
  const htmlLang = doc.documentElement.getAttribute('lang');
  const metaLang = doc.querySelector('meta[name="dcterms.language"]')?.getAttribute('content');
  const normalizedMetaLang = metaLang === 'eng' ? 'en' : metaLang === 'fra' ? 'fr' : null;
  const urlLang = url.includes('/en/') ? 'en' : url.includes('/fr/') ? 'fr' : null;
  const currentLang = htmlLang || normalizedMetaLang || urlLang || 'en'; // default to en
  const oppLang = currentLang === 'en' ? 'fr' : 'en';
  const oppUrl = getOppUrl(doc, oppLang);

  // Get H1 (or double H1)
  const { h1, doubleH1 } = getH1(doc);

  // Content hash
  const mainContent = doc.querySelector('main')?.innerHTML ?? '';
  const contentHash = await generateSHA(mainContent);
  const lastChecked = new Date().toISOString();

  // Get metadata
  const title = doc.querySelector('meta[name="dcterms.title"]')?.getAttribute('content') || '';
  const description = doc.querySelector('meta[name="description"]')?.getAttribute('content') || '';
  const keywords = doc.querySelector('meta[name="keywords"]')?.getAttribute('content') || doc.querySelector('data[id="pageKeywords"]')?.getAttribute('value') || '';

  //Index status
  const robotsContent = doc.querySelector('meta[name="robots"]')?.getAttribute('content') || '';
  const noindex = robotsContent.includes('noindex');

  // Get archive status
  const isArchived = doc.querySelector('.gc-archv') !== null;

  // Get portal link status
  const linksToPortal = Array.from(doc.querySelectorAll('a')).some((link) => isPortalDomain(link.href));

  //Has ChatBot
  const hasChatbot = !!doc.querySelector('chatbot');

  //Has fieldflow
  const hasFieldflow = !!doc.querySelector('.wb-fieldflow');

  //Parent URL
  const parentUrl = getBreadcrumb(doc, url)?.at(-1)?.url;
  const parentPath = parentUrl ? generatePath(parentUrl) : undefined;

  //Word count
  const text = doc.querySelector('main')?.textContent || '';
  const words = text
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  const wordCount = words.length;

  // Get template
  const hasSubway = doc.querySelector('.gc-subway') !== null;
  const hasOldSubway = doc.querySelector('.gc-navseq') !== null;
  const hasMostRequested = doc.querySelector('.most-requested-bullets') !== null;
  const hasGcSrvinfo = doc.querySelector('.gc-srvinfo') !== null;
  const hasDoormatComponent = doc.querySelector('.mwsdoormat-links-container') !== null;
  const isContactH1 = h1.startsWith('Contact') || h1.startsWith('Contactez');
  const isCampaignUrl = url.includes('/campaigns/') || url.includes('/campagnes/');
  //News
  const isNewsUrl = /\/(news|nouvelles)\/\d{4}\//.test(url);
  const isTaxtip = url.includes('/newsroom/tax-tips/') || url.includes('/salle-presse/conseils-fiscaux/');
  const isTFSMK = url.includes('/tax-tips/tax-filing-season-media-kit') || url.includes('/conseils-fiscaux/trousse-medias-periode-production-declarations-revenus');
  const isEnforcementNotice =
    url.includes('/newsroom/criminal-investigations-actions-charges-convictions') || url.includes('/salle-presse/mesures-relatives-enquetes-criminelles-accusations-condamnations');
  const isMultimedia = url.includes('/news/cra-multimedia-library/') || url.includes('/nouvelles/bibliotheque-multimedia-arc/');
  //Video transcript pages
  const hasVideo = doc.querySelector('video') !== null;
  const hasTranscriptH2 = Array.from(doc.querySelectorAll('h2')).some((h2) => /transcript/i.test(h2.textContent?.trim() ?? ''));
  const isVideoTranscript = hasVideo && hasTranscriptH2 && isMultimedia;
  //Forms & pubs
  const isFormReadme = url.includes('/forms-publications/forms/') || url.includes('/formulaires-publications/formulaires/');
  const isPub = url.includes('/forms-publications/publications/') || url.includes('/formulaires-publications/publications/'); //must check after isPubReadme
  const isPubReadme = /\/(forms-publications\/publications|formulaires-publications\/publications)\/[a-z0-9-]+\.html$/.test(url);
  const is5000g = url.includes('/general-income-tax-benefit-package/5000-g.html') || url.includes('/trousse-generale-impot-prestations/5000-g.html');
  const isT1Readme = /\/(general-income-tax-benefit-package|trousse-generale-impot-prestations)\/([a-z-]+\/)?5\d{3}-[a-z]{1,5}\.html$/.test(url);
  const isT1Pub = /\/(general-income-tax-benefit-package|trousse-generale-impot-prestations)\/([a-z-]+\/)?5\d{3}-[a-z]{1,5}\/[a-z0-9-]+\.html$/.test(url);
  const isTD1Readme = /\/(td1-forms-pay-received-on-january-1-(\d{4}-)?later|formulaires-td1-paies-recues-1er-janvier-(\d{4}-)?apres)\/[a-z0-9-]+\.html$/.test(url);
  const payrollPatterns = [
    't4127-payroll-deductions-formulas',
    't4127-formules-calcul-retenues-paie',
    'payroll-deductions-t4127-payroll-deductions-formulas',
    't4127-formules-calcul-retenues-paie-annees-precedentes',
    't4032-payroll-deductions-tables',
    't4032-tables-retenues-paie',
    't4032-payroll-deductions-tables-previous-years',
    't4032-tables-retenues-paie-documents-annees-anterieures',
    't4008-payroll-deductions-supplementary-tables',
    't4008-tables-supplementaires-retenues-paie',
    't4008-payroll-deductions-supplementary-tables-previous-years',
    't4008-tables-supplementaires-retenues-paie-annees-anterieures',
  ];
  const isPayrollReadme = new RegExp(`\\/(${payrollPatterns.join('|')})\\/[a-z0-9-]+\\.html$`).test(url);
  //Assume old topic page if more than 80% of list-group-items have links
  const listGroupItemCount = doc.querySelectorAll('.list-group-item').length;
  const listGroupLinkCount = doc.querySelectorAll('.list-group-item a').length;
  const isOldTopic = listGroupItemCount > 0 && listGroupLinkCount / listGroupItemCount >= 0.8;
  //Assume navigational page if over 70% of content is link text
  const mainElement = doc.querySelector('main');
  const mainText = mainElement?.innerText.trim() ?? '';
  const mainLinks = mainElement?.querySelectorAll('a') ?? [];
  const linkCount = mainLinks.length;
  const linkText = Array.from(mainLinks)
    .map((a) => a.innerText.trim())
    .join('');
  const isNavigational = mainText.length > 0 && linkText.length / mainText.length >= 0.7;
  // Get sign-in link status
  const linksToSignIn = Array.from(mainLinks).some((link) => isSignInLink(link.href));
  //PDF download pages
  const hasPdfDownloadLink = doc.querySelector('a[href$=".pdf"].btn.stretched-link') !== null;
  const hasThumbnailContainer = doc.querySelector('.thumbnail') !== null;
  const hasPdfMetadata = Array.from(doc.querySelectorAll('small')).some((small) => /PDF,.*(KB|Ko).*page/i.test(small.textContent?.trim() ?? ''));
  const isPdfDownload = hasPdfDownloadLink && (hasThumbnailContainer || hasPdfMetadata);
  //Brochure page
  const isBrochure = doc.querySelector('.panel-heading.bg-primary') !== null;

  let template = PageTemplate.Content; // default
  if (hasSubway) {
    template = PageTemplate.Subway;
  } else if (hasOldSubway) {
    template = PageTemplate.OldSubway;
  } else if (isNewsUrl) {
    template = PageTemplate.Newsroom;
  } else if (isVideoTranscript) {
    template = PageTemplate.VideoTranscript;
  } else if (isCampaignUrl) {
    template = PageTemplate.Campaign;
  } else if (isFormReadme) {
    template = PageTemplate.ReadmeForm;
  } else if (isPubReadme) {
    template = PageTemplate.ReadmeGuide;
  } else if (isPub) {
    template = PageTemplate.Guide;
  } else if (is5000g) {
    template = PageTemplate.GuideT1;
  } else if (isT1Readme) {
    template = PageTemplate.ReadmeT1;
  } else if (isT1Pub) {
    template = PageTemplate.GuideT1;
  } else if (isTD1Readme) {
    template = PageTemplate.ReadmeTD1;
  } else if (isPayrollReadme) {
    template = PageTemplate.ReadmePayroll;
  } else if (isContactH1) {
    template = PageTemplate.Contact;
  } else if (hasMostRequested || hasGcSrvinfo || hasDoormatComponent) {
    template = PageTemplate.Topic;
  } else if (isOldTopic) {
    template = PageTemplate.OldTopic;
  } else if (isNavigational) {
    template = PageTemplate.Navigation;
  } else if (isBrochure) {
    template = PageTemplate.Brochure;
  } else if (isPdfDownload) {
    template = PageTemplate.PdfDownload;
  } else if (isMultimedia) {
    template = PageTemplate.MultimediaGallery;
  } else if (isTaxtip) {
    template = PageTemplate.Taxtip;
  } else if (isTFSMK) {
    template = PageTemplate.TaxFilingSeasonMediaKit;
  } else if (isEnforcementNotice) {
    template = PageTemplate.EnforcementNotice;
  }

  const links = getLinks(doc, url);

  const { fleschKincaid, gunningFog } = getHTMLReadability(doc);

  // Phone numbers
  const phoneRegex = /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/g;
  const phoneNumbers = [...new Set(mainText.match(phoneRegex) ?? [])].map((n) => n.trim());

  return {
    oppUrl,
    h1,
    doubleH1,
    contentHash,
    lastChecked,
    title,
    description,
    keywords,
    noindex,
    isArchived,
    linksToPortal,
    linksToSignIn,
    hasChatbot,
    hasFieldflow,
    parentPath,
    wordCount,
    linkCount,
    template,
    links,
    fleschKincaid,
    gunningFog,
    phoneNumbers,
  };
}

/** Get same-domain links from an HTML doc */
export function getLinks(doc: Document, baseUrl: string): string[] {
  const baseDomain = new URL(baseUrl).origin;
  const links = Array.from(doc.querySelectorAll('main a'))
    .map((a) => a.getAttribute('href'))
    .filter((href): href is string => !!href)
    .map((href) => {
      try {
        const url = new URL(href, baseUrl);
        url.hash = '';
        url.search = '';
        return normalizePath(url.href.replace(/\/content\/canadasite/g, ''));
      } catch {
        return null;
      }
    })
    .filter((href): href is string => !!href)
    .filter((href) => new URL(href).origin === baseDomain);
  return [...new Set(links)];
}

/** Get breadcrumb nodes from and HTML doc */
export function getBreadcrumb(doc: Document, baseUrl: string): BreadcrumbNode[] {
  const breadcrumbItems = doc.querySelectorAll('.breadcrumb li a');
  const breadcrumbArray: BreadcrumbNode[] = [];
  breadcrumbItems.forEach((el) => {
    const rawHref = el.getAttribute('href') || '';
    let absoluteUrl = '';
    try {
      absoluteUrl = new URL(rawHref, baseUrl).href.replace(/\/content\/canadasite/g, ''); // handles both relative + absolute
      absoluteUrl = normalizePath(absoluteUrl);
    } catch {
      console.warn(`Invalid breadcrumb href: ${rawHref}`);
    }
    breadcrumbArray.push({
      label: el.textContent?.trim() || '',
      url: absoluteUrl,
    });
  });
  return breadcrumbArray;
}

/** Gets H1 and double H1 */
export function getH1(doc: Document): { h1: string; doubleH1?: string } {
  const h1Elements = Array.from(doc.querySelectorAll('h1')).filter((h1) => !h1.classList.contains('wb-inv'));
  const h1Texts = h1Elements.map((e) => removeExtraWhiteSpace(e.textContent)).filter(Boolean);

  let doubleH1 = removeExtraWhiteSpace(doc.querySelector('hgroup p:has(+ h1)')?.textContent || doc.querySelector('p.lead:has(+ h1)')?.textContent || '');
  let h1 = '';

  if (h1Texts.length === 1) {
    h1 = h1Texts[0] ?? '';
  } else if (h1Texts.length > 1) {
    doubleH1 = h1Texts[0] ?? '';
    h1 = h1Texts.slice(1).join(' - ');
  }
  return { h1, doubleH1 };
}

/** Gets link text as a screen reader announces it (hidden text included)
 *
 *  Uses image alt text for linked images if there is no link text (unlikely)
 */
export function getLinkText(a: Element): string {
  return normalizeText(a.textContent ?? '') || normalizeText(a.querySelector('img[alt]')?.getAttribute('alt') ?? '');
}

/** Get all links, link text, and anchors or queries from and HTML document */
export function getLinkData(doc: Document, baseUrl?: string): LinkData[] | null {
  const links = Array.from(doc.querySelectorAll('main a'))
    .map((a): LinkData | null => {
      try {
        const text = getLinkText(a);
        const href = (a.getAttribute('href') ?? '').replace(/%23/gi, '#').replace(/%3F/gi, '?');
        const url = new URL(href, baseUrl);
        const anchor = url.hash;
        const query = url.search;
        url.hash = '';
        url.search = '';
        const link = normalizePath(url.href.replace(/\/content\/canadasite/g, ''));
        return { label: text, url: link, anchor, query };
      } catch {
        return null;
      }
    })
    .filter((link): link is LinkData => link !== null);

  return links;
}

/** Gets Canada.ca link context needed for AI link text report */
export function getCanadaLinkContext(doc: Document): LinkContext {
  const main = doc.querySelector('main') ?? doc.body;

  // H1 (with source tag)
  const h1Elements = Array.from(doc.querySelectorAll('h1')).filter((h1) => !h1.classList.contains('wb-inv'));
  h1Elements.forEach((h1) => h1.querySelectorAll('.wb-inv, .wb-invisible, .visually-hidden').forEach((hidden) => hidden.remove()));
  const h1Texts = h1Elements.map((el) => removeExtraWhiteSpace(el.textContent)).filter(Boolean);
  const h1 = h1Texts.length === 1 ? h1Texts[0] : h1Texts.slice(1).join(' - ');
  const titleSource = h1Texts.length === 1 ? 'h1' : '2ndH1';

  // Intro paragraph (with source tag)
  let introEl: Element | null = main.querySelector('.gc-lead, .lead, .pagetagline, p.lead') ?? null;
  let introSource: LinkContext['introSource'] = null;

  if (introEl) {
    const classes = introEl.classList;
    if (classes.contains('gc-lead')) introSource = 'gc-lead';
    else if (classes.contains('pagetagline')) introSource = 'pagetagline';
    else if (classes.contains('lead') && introEl.tagName === 'P') introSource = 'p.lead';
    else introSource = 'lead';
  } else {
    const beforeH2 = firstMeaningfulPBeforeHeading(main, /^H2$/i);
    if (beforeH2) {
      introEl = beforeH2;
      introSource = 'firstMeaningfulPBeforeH2';
    } else {
      const firstP = firstMeaningfulP(main);
      introEl = firstP;
      introSource = firstP ? 'firstMeaningfulP' : null;
    }
  }

  // Cleanup
  const title = cleanText(h1 ?? '');
  const intro = cleanText(introEl?.textContent);

  return { source: 'canada', title, intro, titleSource, introSource };
}

/** Gets Canada.ca link context needed for AI link text report
 *
 *  Sets `anchorMissing` if the page has no such anchor.
 */
export function getAnchorLinkContext(doc: Document, hash: string): LinkContext {
  const id = decodeURIComponent(hash);
  const target = doc.getElementById(id) ?? doc.querySelector(`[name="${CSS.escape(id)}"]`);
  if (!target) return { source: 'anchor', title: null, intro: null, titleSource: undefined, introSource: null, anchorMissing: true };

  // Heading: the target itself, a <details> summary, a heading inside the target, or the closest heading above it
  let heading: Element | null;
  let titleSource: LinkContext['titleSource'];
  if (isHeading(target)) {
    heading = target;
    titleSource = 'anchorHeading';
  } else if (target.tagName === 'DETAILS' && target.querySelector('summary')) {
    heading = target.querySelector('summary');
    titleSource = 'anchorSummary';
  } else if (target.querySelector('h1, h2, h3, h4, h5, h6')) {
    heading = target.querySelector('h1, h2, h3, h4, h5, h6');
    titleSource = 'anchorChildHeading';
  } else {
    heading = precedingHeading(target);
    titleSource = heading ? 'anchorPrecedingHeading' : null;
  }

  // Intro: the paragraph after the heading, or the target's own text when it isn't a heading
  const next = isHeading(heading) ? paragraphAfter(heading) : null;
  const introEl = next ?? (isHeading(target) ? null : target);
  const introSource: LinkContext['introSource'] = next ? 'anchorSectionP' : introEl ? 'anchorText' : null;

  return {
    source: 'anchor',
    title: cleanText(heading ? visibleText(heading) : ''),
    intro: cleanText(introEl ? visibleText(introEl) : ''),
    titleSource,
    introSource,
    anchorMeta: { id, headingTag: heading?.tagName.toLowerCase() },
  };
}

function firstMeaningfulPBeforeHeading(root: Element | Document, stopAt: RegExp): Element | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  while (walker.nextNode()) {
    const el = walker.currentNode as Element;
    if (stopAt.test(el.tagName)) break;
    if (el.tagName === 'P' && isMeaningful(el.textContent || '')) return el;
  }
  return null;
}

function firstMeaningfulP(root: Element | Document): Element | null {
  return Array.from(root.querySelectorAll('p')).find((p) => isMeaningful(p.textContent || '')) ?? null;
}

function isMeaningful(text: string | null | undefined): boolean {
  if (!text) return false;
  const string = text.replace(/\s+/g, ' ').trim();
  return string.length >= 40; // tweak threshold if needed
}

function cleanText(text?: string): string | null {
  if (!text) return null;
  return text
    .replace(/\[\d+\]/g, '') // [1]
    .replace(/(?:^|\s)\(\s*footnote\s*\d+\s*\)/gi, '') // (footnote 3)
    .replace(/[*†‡§¶]+/g, '') // symbols
    .replace(/\s+/g, ' ')
    .trim();
}

const isHeading = (el: Element | null): el is HTMLHeadingElement => !!el && /^H[1-6]$/.test(el.tagName);

/** Element text without screen-reader-only text */
function visibleText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll('.wb-inv, .wb-invisible, .visually-hidden').forEach((hidden) => hidden.remove());
  return clone.textContent ?? '';
}

/** Closest heading before an element, in document order */
function precedingHeading(el: Element): Element | null {
  const headings = Array.from(el.ownerDocument.querySelectorAll('main h1, main h2, main h3, main h4, main h5, main h6'));
  return headings.filter((h) => h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).pop() ?? null;
}

/** First meaningful paragraph after a heading, stopping at the next heading */
function paragraphAfter(heading: Element): Element | null {
  for (let el = heading.nextElementSibling; el; el = el.nextElementSibling) {
    if (isHeading(el)) return null;
    const p = el.tagName === 'P' ? el : el.querySelector('p');
    if (p && isMeaningful(p.textContent)) return p;
  }
  return null;
}
