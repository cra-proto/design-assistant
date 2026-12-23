import { inject, Injectable } from '@angular/core';

import { TranslateService } from '@ngx-translate/core';

import { extractIntroductionParagraphs } from '../utilities/html/extract-introduction.util';

import {
  MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE,
  MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_KEY,
  MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_VALUE,
  MISSING_FEATURE_DESCRIPTION_PLACEHOLDER_VALUE,
} from '../common/doormat-placeholder.config';
import { MISSING_INTRODUCTION_PLACEHOLDER_ATTRIBUTE, MISSING_INTRODUCTION_PLACEHOLDER_KEY, MISSING_INTRODUCTION_PLACEHOLDER_VALUE } from '../common/intro-placeholder.config';
import { TOPIC_PAGE_SECTION_LIMITS } from '../common/topic-page.config';

import { TopicPagePlan, TopicPagePlanItem, TopicPagePlanSectionKey } from '../common/data.model';

interface TopicPageImage {
  src: string;
  alt: string;
}

@Injectable({ providedIn: 'root' })
export class TopicPageGeneratorService {
  private readonly translate = inject(TranslateService);

  usesMetadataIntroduction(sourceHtml: string, metadataIntroduction: string): boolean {
    if (!metadataIntroduction.trim()) return false;
    const source = new DOMParser().parseFromString(sourceHtml, 'text/html');
    return !extractIntroductionParagraphs(source).length;
  }

  generate(sourceHtml: string, plan: TopicPagePlan, metadataIntroduction = ''): string {
    const source = new DOMParser().parseFromString(sourceHtml, 'text/html');
    const sourceMain = source.querySelector('main');
    const language = plan.sourceLanguage;
    const section = (key: TopicPagePlanSectionKey): TopicPagePlanItem[] => (plan.sections.find((item) => item.key === key)?.items ?? []).filter((item) => item.httpStatus === undefined);

    const heading = this.headingHtml(source);
    const intro = this.introHtml(source, metadataIntroduction);
    const rescueLinks = this.rescueLinksHtml(source);
    const alerts = this.alertsHtml(source);
    const pageDetails = source.querySelector<HTMLElement>('.pagedetails')?.outerHTML ?? '';
    const mostRequested = this.mostRequestedHtml(section('mostRequested').slice(0, TOPIC_PAGE_SECTION_LIMITS.mostRequested), language);
    const doormats = this.doormatsHtml(section('doormats').slice(0, 9), language, this.fieldflowHtmlByUrl(source, plan.rootUrl));
    const focusOn = this.focusOnHtml(section('focusOn').slice(0, 6), language);
    const featureItems = section('features').slice(0, TOPIC_PAGE_SECTION_LIMITS.features);
    const allowSocial = plan.includeSocialMedia === true;
    const allowContributor = this.shouldIncludeContributor(plan);
    const inlineSocial = featureItems.length > 0 && featureItems.length <= 2 && allowSocial;
    const features = this.featuresHtml(featureItems, language, source, inlineSocial, plan.rootUrl);
    const footer = this.topicFooterHtml(language, allowContributor, allowSocial && !inlineSocial);
    const hasAlerts = !!alerts.trim();
    const showHeroImage = plan.includeHeroImage !== false && !hasAlerts;

    const body = [
      '<div class="container">',
      '  <div class="row">',
      `    <div class="${showHeroImage ? 'col-md-6' : 'col-md-12'}">`,
      this.indent(heading, 6),
      this.indent(rescueLinks, 6),
      this.indent(alerts, 6),
      '      <div class="gc-srvinfo">',
      this.indent(intro, 8),
      '      </div>',
      '    </div>',
      showHeroImage ? this.indent(this.heroImageHtml(source), 4) : '',
      '  </div>',
      '</div>',
      mostRequested,
      '<div class="container">',
      this.indent(doormats, 2),
      '</div>',
      focusOn,
      features,
      footer,
      pageDetails,
    ]
      .filter((line) => line.trim())
      .join('\n');

    if (!sourceMain) return body;
    const attributes = Array.from(sourceMain.attributes)
      .map((attribute) => {
        if (attribute.name !== 'class') return ` ${attribute.name}="${this.escapeAttribute(attribute.value)}"`;
        const classes = attribute.value
          .split(/\s+/)
          .filter((className) => className && className !== 'container')
          .join(' ');
        return classes ? ` class="${this.escapeAttribute(classes)}"` : '';
      })
      .join('');
    return `<main${attributes}>\n${this.indent(body, 2)}\n</main>`;
  }

  private mostRequestedHtml(items: TopicPagePlanItem[], language: 'en' | 'fr'): string {
    if (!items.length) return '';
    return [
      '<section class="gc-most-requested">',
      '  <div class="container">',
      `    <h2 class="h3">${language === 'fr' ? 'En demande' : 'Most requested'}</h2>`,
      '    <ul>',
      ...items.map((item) => `      ${this.listItem(item)}`),
      '    </ul>',
      '  </div>',
      '</section>',
    ].join('\n');
  }

  private doormatsHtml(items: TopicPagePlanItem[], language: 'en' | 'fr', fieldflowByUrl: Map<string, string>): string {
    const cards = items.length
      ? items.map((item) => this.doormatItem(item, fieldflowByUrl)).join('\n')
      : this.doormatItem(
          {
            label: language === 'fr' ? '[Aucun service disponible]' : '[No services available]',
            url: '#',
            description: language === 'fr' ? 'Décrivez les renseignements ou les tâches disponibles' : 'Describe the available information or tasks',
          },
          fieldflowByUrl,
        );
    return [
      '<section class="gc-srvinfo">',
      `  <h2 class="wb-inv">${language === 'fr' ? 'Services et renseignements' : 'Services and information'}</h2>`,
      '  <div class="row wb-eqht-grd">',
      this.indent(cards, 4),
      '  </div>',
      '</section>',
    ].join('\n');
  }

  private focusOnHtml(items: TopicPagePlanItem[], language: 'en' | 'fr'): string {
    if (!items.length) return '';
    return [
      '<div class="well well-sm brdr-0 brdr-rds-0 mrgn-tp-lg">',
      '  <div class="container">',
      `    <h2 class="mrgn-tp-md h3">${language === 'fr' ? 'En relief' : 'Focus on'}</h2>`,
      '    <ul class="mrgn-tp-md mrgn-bttm-md colcount-md-2 lead">',
      ...items.map((item) => `      ${this.listItem(item)}`),
      '    </ul>',
      '  </div>',
      '</div>',
    ].join('\n');
  }

  private featuresHtml(items: TopicPagePlanItem[], language: 'en' | 'fr', source: Document, inlineSocial: boolean, baseUrl: string): string {
    if (!items.length) return '';
    const heading = language === 'fr' ? 'En vedette' : items.length === 1 ? 'Featured' : 'Features';
    const imageByUrl = this.featureImageMap(source, baseUrl);
    if (items.length === 1) {
      const socialColumn = inlineSocial ? this.socialFeatureColumn(language) : '<div class="col-lg-4 col-sm-6"></div>';
      return [
        '<div class="container">',
        '  <div class="row">',
        '    <section class="gc-features col-lg-8">',
        `      <h2 class="h3">${heading}</h2>`,
        '      <div class="row">',
        this.indent(this.singleFeatureItem(items[0], imageByUrl), 8),
        '      </div>',
        '    </section>',
        this.indent(socialColumn, 4),
        '  </div>',
        '</div>',
      ].join('\n');
    }

    if (items.length === 2) {
      const cards = items.map((item) => this.featureCardItem(item, imageByUrl, 'col-sm-6')).join('\n');
      const socialColumn = inlineSocial ? this.socialFeatureColumn(language) : '<div class="col-lg-4 col-sm-6"></div>';
      return [
        '<div class="container mrgn-tp-xl">',
        '  <div class="row">',
        '    <section class="gc-features col-lg-8">',
        `      <h2 class="h3">${heading}</h2>`,
        '      <div class="wb-eqht row">',
        this.indent(cards, 8),
        '      </div>',
        '    </section>',
        this.indent(socialColumn, 4),
        '  </div>',
        '</div>',
      ].join('\n');
    }

    const cards = items.map((item) => this.featureCardItem(item, imageByUrl)).join('\n');
    return [
      '<div class="container mrgn-tp-xl">',
      '  <section class="gc-features">',
      `    <h2 class="h3">${heading}</h2>`,
      '    <div class="wb-eqht row">',
      this.indent(cards, 6),
      '    </div>',
      '  </section>',
      '</div>',
    ].join('\n');
  }

  private listItem(item: TopicPagePlanItem): string {
    return `<li><a href="${this.escapeAttribute(this.outputUrl(item))}">${this.escapeHtml(this.navigationLabel(item.label))}</a></li>`;
  }

  private doormatItem(item: TopicPagePlanItem, fieldflowByUrl: Map<string, string>): string {
    const description = item.description?.trim();
    const fieldflow = item.dropdownOptionCount ? (fieldflowByUrl.get(this.normalizeUrl(item.url)) ?? '') : '';
    const descriptionContent = [description ? this.escapeHtml(description) : this.escapeHtml(this.translate.instant(MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_KEY)), fieldflow].filter(Boolean).join(' ');
    const descriptionHtml = description
      ? `<p>${descriptionContent}</p>`
      : `<p ${MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE}="${MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_VALUE}">${descriptionContent}</p>`;
    return [
      '<div class="col-lg-4 col-md-6">',
      `  <h3><a href="${this.escapeAttribute(this.outputUrl(item))}">${this.escapeHtml(this.navigationLabel(item.label))}</a></h3>`,
      `  ${descriptionHtml}`,
      '</div>',
    ].join('\n');
  }

  private fieldflowHtmlByUrl(source: Document, baseUrl: string): Map<string, string> {
    const fieldflows = new Map<string, string>();
    source.querySelectorAll<HTMLElement>('.wb-fieldflow').forEach((fieldflow) => {
      const item = fieldflow.closest<HTMLElement>('.col-lg-4, .col-md-6, li');
      const primaryLink = item?.querySelector<HTMLAnchorElement>('h2 a[href], h3 a[href]');
      const href = primaryLink?.getAttribute('href');
      if (!href) return;
      try {
        const key = this.normalizeUrl(new URL(href, baseUrl).href);
        fieldflows.set(key, [fieldflows.get(key), fieldflow.outerHTML].filter(Boolean).join(' '));
      } catch {
        // Ignore malformed source links.
      }
    });
    return fieldflows;
  }

  private featureCardItem(item: TopicPagePlanItem, imageByUrl: Map<string, TopicPageImage>, columnClass = 'col-lg-4 col-sm-6'): string {
    return [
      `<div class="${columnClass}">`,
      '  <div class="well well-sm eqht-trgt">',
      `    ${this.featureImageHtml(item, imageByUrl, false)}`,
      `    <h3><a href="${this.escapeAttribute(this.outputUrl(item))}" class="stretched-link">${this.escapeHtml(this.navigationLabel(item.label))}</a></h3>`,
      `    ${this.featureDescriptionHtml(item)}`,
      '  </div>',
      '</div>',
    ].join('\n');
  }

  private singleFeatureItem(item: TopicPagePlanItem, imageByUrl: Map<string, TopicPageImage>): string {
    return [
      '<div class="col-sm-6">',
      `  ${this.featureImageHtml(item, imageByUrl, true)}`,
      '</div>',
      '<div class="col-sm-6">',
      `  <h3><a href="${this.escapeAttribute(this.outputUrl(item))}" class="stretched-link">${this.escapeHtml(this.navigationLabel(item.label))}</a></h3>`,
      `  ${this.featureDescriptionHtml(item)}`,
      '</div>',
    ].join('\n');
  }

  private featureDescriptionHtml(item: TopicPagePlanItem): string {
    const description = item.description?.trim();
    if (description) return `<p>${this.escapeHtml(description)}</p>`;
    return `<p ${MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_ATTRIBUTE}="${MISSING_FEATURE_DESCRIPTION_PLACEHOLDER_VALUE}">${this.escapeHtml(
      this.translate.instant(MISSING_DOORMAT_DESCRIPTION_PLACEHOLDER_KEY),
    )}</p>`;
  }

  private outputUrl(item: TopicPagePlanItem): string {
    return item.finalUrl || item.url || '#';
  }

  private featureImageHtml(item: TopicPagePlanItem, imageByUrl: Map<string, TopicPageImage>, thumbnail: boolean): string {
    const existingImage = imageByUrl.get(this.normalizeUrl(item.url));
    const image = existingImage ?? { src: 'https://dummyimage.com/360x203/000000/FFFFFF.png', alt: '' };
    return `<img src="${this.escapeAttribute(image.src)}" alt="${this.escapeAttribute(image.alt)}"${thumbnail ? ' class="thumbnail"' : ''}>`;
  }

  private featureImageMap(source: Document, baseUrl: string): Map<string, TopicPageImage> {
    const images = new Map<string, TopicPageImage>();
    const features = this.findFeaturesContainer(source);
    if (!features) return images;

    features.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((link) => {
      const container = link.closest<HTMLElement>('div');
      const image = container?.querySelector<HTMLImageElement>('img[src]') ?? link.closest<HTMLElement>('section')?.querySelector<HTMLImageElement>('img[src]');
      const href = link.getAttribute('href');
      const src = image?.getAttribute('src');
      if (!href || !image || !src) return;
      try {
        images.set(this.normalizeUrl(new URL(href, baseUrl).href), { src, alt: image.getAttribute('alt') ?? '' });
      } catch {
        // Ignore malformed source links.
      }
    });
    return images;
  }

  private findFeaturesContainer(source: Document): Element | null {
    const current = source.querySelector('section.gc-features');
    if (current) return current;

    const heading = Array.from(source.querySelectorAll('h2')).find((item) => /^(featured|features|en vedette|caractéristiques)$/i.test(item.textContent?.trim() ?? ''));
    return heading?.closest('section') ?? null;
  }

  private heroImageHtml(source: Document): string {
    const existingImage = source.querySelector<HTMLImageElement>('main .row > .col-md-6.hidden-sm.hidden-xs img[src], main img.img-responsive.pull-right.mrgn-tp-lg[src]');
    const image = existingImage ? { src: existingImage.getAttribute('src') ?? '', alt: existingImage.getAttribute('alt') ?? '' } : { src: 'https://dummyimage.com/520x200/000000/FFFFFF.png', alt: '' };
    return [
      '<div class="col-md-6 hidden-sm hidden-xs">',
      `  <img src="${this.escapeAttribute(image.src)}" alt="${this.escapeAttribute(image.alt)}" class="img-responsive pull-right mrgn-tp-lg">`,
      '</div>',
    ].join('\n');
  }

  private socialFeatureColumn(language: 'en' | 'fr'): string {
    return ['<div class="col-lg-4 col-sm-6">', this.indent(this.inlineSocialMediaHtml(language), 2), '</div>'].join('\n');
  }

  private inlineSocialMediaHtml(language: 'en' | 'fr'): string {
    return [
      '<section class="gc-followus">',
      `  <h2>${language === 'fr' ? 'Dans les médias sociaux' : 'On social media'}</h2>`,
      '  <ul>',
      '    <li><a href="https://www.facebook.com/canrevagency/" rel="external" class="facebook"><span class="wb-inv">Facebook: </span>CanRevAgency</a></li>',
      '    <li><a href="https://twitter.com/CanRevAgency" rel="external" class="x-social"><span class="wb-inv">X: </span>@CanRevAgency</a></li>',
      '    <li><a href="https://www.youtube.com/user/CanRevAgency" rel="external" class="youtube"><span class="wb-inv">YouTube: </span>CanRevAgency</a></li>',
      '    <li><a href="https://www.instagram.com/canrevagency" rel="external" class="instagram"><span class="wb-inv">Instagram: </span>canrevagency</a></li>',
      '    <li><a href="https://www.linkedin.com/company/cra-arc" rel="external" class="linkedin"><span class="wb-inv">LinkedIn: </span>CRA-ARC</a></li>',
      '  </ul>',
      '</section>',
    ].join('\n');
  }

  private topicFooterHtml(language: 'en' | 'fr', includeContributor: boolean, includeSocial: boolean): string {
    if (!includeContributor && !includeSocial) return '';
    const contributor = includeContributor ? this.contributorHtml(language) : '';
    const social = includeSocial ? this.socialMediaHtml(language) : '';
    const contributorClass = includeSocial ? 'col-md-8' : 'col-md-12';
    return [
      '<div class="container mrgn-tp-md">',
      '  <div class="row">',
      contributor ? `    <section class="${contributorClass}">` : '',
      contributor ? this.indent(contributor, 6) : '',
      contributor ? '    </section>' : '',
      social ? '    <section class="col-md-4 mrgn-bttm-sm">' : '',
      social ? this.indent(social, 6) : '',
      social ? '    </section>' : '',
      '  </div>',
      '</div>',
    ]
      .filter(Boolean)
      .join('\n');
  }

  private socialMediaHtml(language: 'en' | 'fr'): string {
    return [
      `<div id="social-media-${language}" class="gc-followus gc-followus-horizontal">`,
      `  <h2>${language === 'fr' ? 'Dans les médias sociaux' : 'On social media'}</h2>`,
      '  <ul class="list-inline">',
      '    <li><a href="https://www.facebook.com/canrevagency/" rel="external" class="social-lnk facebook"><span>Facebook</span></a></li>',
      '    <li><a href="https://twitter.com/CanRevAgency" rel="external" class="x-social"><span>X</span></a></li>',
      '    <li><a href="https://www.youtube.com/user/CanRevAgency" rel="external" class="social-lnk youtube"><span>YouTube</span></a></li>',
      '    <li><a href="https://www.instagram.com/canrevagency" rel="external" class="social-lnk instagram"><span>Instagram</span></a></li>',
      '    <li><a href="https://www.linkedin.com/company/cra-arc" rel="external" class="social-lnk linkedin"><span>LinkedIn</span></a></li>',
      '  </ul>',
      '</div>',
    ].join('\n');
  }

  private contributorHtml(language: 'en' | 'fr'): string {
    return [
      `<h2 class="wb-inv">${language === 'fr' ? 'Contributeurs' : 'Contributors'}</h2>`,
      '<section class="gc-contributors">',
      `  <h3>${language === 'fr' ? 'De :' : 'From:'}</h3>`,
      '  <ul>',
      `    <li><a href="${language === 'fr' ? 'https://www.canada.ca/fr/agence-revenu.html' : 'https://www.canada.ca/en/revenue-agency.html'}">${
        language === 'fr' ? 'Agence du revenu du Canada' : 'Canada Revenue Agency'
      }</a></li>`,
      '  </ul>',
      '</section>',
    ].join('\n');
  }

  private shouldIncludeContributor(plan: TopicPagePlan): boolean {
    if (plan.breadcrumb.length < 2) return false;
    const first = this.normalizeBreadcrumbLabel(plan.breadcrumb[0]?.label);
    const second = this.normalizeBreadcrumbLabel(plan.breadcrumb[1]?.label);
    return first === 'canada.ca' && (second === 'taxes' || second === 'impots');
  }

  private normalizeBreadcrumbLabel(value: string | undefined): string {
    return (value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
  }

  private normalizeUrl(value: string): string {
    try {
      const url = new URL(value, 'https://www.canada.ca');
      url.hash = '';
      url.search = '';
      return url.toString().replace(/\/$/, '');
    } catch {
      return value
        .trim()
        .replace(/[?#].*$/, '')
        .replace(/\/$/, '');
    }
  }

  private headingHtml(doc: Document): string {
    const hgroup = doc.querySelector('hgroup#wb-cont');
    const hgroupH1 = hgroup?.querySelector('h1');
    const h1 = hgroupH1 && !hgroupH1.closest('nav') ? hgroupH1 : Array.from(doc.querySelectorAll('h1')).find((candidate) => !candidate.closest('nav'));
    return h1?.outerHTML ?? '<h1 id="wb-cont">[***Topic page title***]</h1>';
  }

  private introHtml(doc: Document, metadataIntroduction: string): string {
    const existingIntroduction = extractIntroductionParagraphs(doc);
    if (existingIntroduction.length) return existingIntroduction.map((paragraph) => paragraph.outerHTML).join('\n');
    const metadataDescription = metadataIntroduction.trim();
    if (metadataDescription) return `<p>${this.escapeHtml(metadataDescription)}</p>`;
    return `<p ${MISSING_INTRODUCTION_PLACEHOLDER_ATTRIBUTE}="${MISSING_INTRODUCTION_PLACEHOLDER_VALUE}">${this.escapeHtml(this.translate.instant(MISSING_INTRODUCTION_PLACEHOLDER_KEY))}</p>`;
  }

  private rescueLinksHtml(doc: Document): string {
    const labels = /formerly known as|you may be looking for|anciennement connu|précédemment connu|précédemment connue|vous cherchez peut-être/i;
    const elements = Array.from(doc.querySelectorAll<HTMLElement>('p, ul')).filter((element) => labels.test(element.textContent ?? ''));
    return elements.map((element) => element.outerHTML).join('\n');
  }

  private alertsHtml(doc: Document): string {
    return Array.from(doc.querySelectorAll<HTMLElement>('.alert'))
      .filter((alert) => !alert.closest('.pagedetails'))
      .map((alert) => alert.outerHTML)
      .join('\n');
  }

  private navigationLabel(label: string): string {
    const parts = label
      .split(' / ')
      .map((part) => part.trim())
      .filter(Boolean);
    return parts.at(-1) ?? label.trim();
  }

  private indent(value: string, spaces: number): string {
    if (!value.trim()) return '';
    const prefix = ' '.repeat(spaces);
    return value
      .split('\n')
      .map((line) => `${prefix}${line}`)
      .join('\n');
  }

  private escapeHtml(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  private escapeAttribute(value: string): string {
    return this.escapeHtml(value);
  }
}
