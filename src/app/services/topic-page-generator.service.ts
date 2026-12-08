import { Injectable } from '@angular/core';

import { TopicPagePlan, TopicPagePlanItem, TopicPagePlanSectionKey } from '../common/data.model';

@Injectable({ providedIn: 'root' })
export class TopicPageGeneratorService {
  generate(sourceHtml: string, plan: TopicPagePlan): string {
    const source = new DOMParser().parseFromString(sourceHtml, 'text/html');
    const sourceMain = source.querySelector('main');
    const language = plan.sourceLanguage;
    const section = (key: TopicPagePlanSectionKey): TopicPagePlanItem[] => plan.sections.find((item) => item.key === key)?.items ?? [];

    const heading = this.headingHtml(source);
    const intro = this.introHtml(source, heading, section('doormats'));
    const rescueLinks = this.rescueLinksHtml(source);
    const alerts = this.alertsHtml(source);
    const pageDetails = source.querySelector<HTMLElement>('.pagedetails')?.outerHTML ?? '';
    const mostRequested = this.mostRequestedHtml(section('mostRequested').slice(0, 6), language);
    const doormats = this.doormatsHtml(section('doormats').slice(0, 9), language);
    const focusOn = this.focusOnHtml(section('focusOn').slice(0, 6), language);
    const features = this.featuresHtml(section('features').slice(0, 3), language);

    const body = [
      '<div class="container">',
      '  <div class="row">',
      '    <div class="col-md-12">',
      this.indent(heading, 6),
      this.indent(rescueLinks, 6),
      this.indent(alerts, 6),
      '      <div class="gc-srvinfo">',
      this.indent(intro, 8),
      '      </div>',
      '    </div>',
      '  </div>',
      '</div>',
      mostRequested,
      '<div class="container">',
      this.indent(doormats, 2),
      '</div>',
      focusOn,
      features,
      pageDetails,
    ]
      .filter((line) => line.trim())
      .join('\n');

    if (!sourceMain) return body;
    const attributes = Array.from(sourceMain.attributes)
      .map((attribute) => ` ${attribute.name}="${this.escapeAttribute(attribute.value)}"`)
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

  private doormatsHtml(items: TopicPagePlanItem[], language: 'en' | 'fr'): string {
    const cards = items.length
      ? items.map((item) => this.doormatItem(item)).join('\n')
      : this.doormatItem({
          label: language === 'fr' ? '[Aucun service disponible]' : '[No services available]',
          url: '#',
          description: language === 'fr' ? 'Décrivez les renseignements ou les tâches disponibles' : 'Describe the available information or tasks',
        });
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
      `    <h2 class="mrgn-tp-md h3">${language === 'fr' ? 'En vedette' : 'Focus on'}</h2>`,
      '    <ul class="mrgn-tp-md mrgn-bttm-md colcount-md-2 lead">',
      ...items.map((item) => `      ${this.listItem(item)}`),
      '    </ul>',
      '  </div>',
      '</div>',
    ].join('\n');
  }

  private featuresHtml(items: TopicPagePlanItem[], language: 'en' | 'fr'): string {
    if (!items.length) return '';
    const cards = items.map((item) => this.featureItem(item, items.length)).join('\n');
    return [
      '<div class="container mrgn-tp-xl">',
      '  <section class="gc-features">',
      `    <h2${items.length < 3 ? ' class="wb-inv"' : ''}>${language === 'fr' ? 'Caractéristiques' : 'Features'}</h2>`,
      '    <div class="row wb-eqht wb-eqht-grd">',
      this.indent(cards, 6),
      '    </div>',
      '  </section>',
      '</div>',
    ].join('\n');
  }

  private listItem(item: TopicPagePlanItem): string {
    return `<li><a href="${this.escapeAttribute(item.url || '#')}">${this.escapeHtml(this.navigationLabel(item.label))}</a></li>`;
  }

  private doormatItem(item: TopicPagePlanItem): string {
    return [
      '<div class="col-lg-4 col-md-6">',
      `  <h3><a href="${this.escapeAttribute(item.url || '#')}">${this.escapeHtml(this.navigationLabel(item.label))}</a></h3>`,
      `  <p>${this.escapeHtml(item.description?.trim() || '[***Write a concise description from destination-page context.***]')}</p>`,
      '</div>',
    ].join('\n');
  }

  private featureItem(item: TopicPagePlanItem, count: number): string {
    const columnClass = count === 1 ? 'col-md-12' : count === 2 ? 'col-sm-6' : 'col-lg-4 col-sm-6';
    return [
      `<div class="${columnClass}">`,
      '  <div class="well well-sm eqht-trgt">',
      '    <img src="https://dummyimage.com/360x203/000000/FFFFFF.png" alt="">',
      `    <h3><a href="${this.escapeAttribute(item.url || '#')}" class="stretched-link">${this.escapeHtml(this.navigationLabel(item.label))}</a></h3>`,
      `    <p>${this.escapeHtml(item.description?.trim() || '[***Write a concise description from destination-page context.***]')}</p>`,
      '  </div>',
      '</div>',
    ].join('\n');
  }

  private headingHtml(doc: Document): string {
    const hgroup = doc.querySelector('hgroup#wb-cont');
    const hgroupH1 = hgroup?.querySelector('h1');
    const h1 = hgroupH1 && !hgroupH1.closest('nav') ? hgroupH1 : Array.from(doc.querySelectorAll('h1')).find((candidate) => !candidate.closest('nav'));
    return h1?.outerHTML ?? '<h1 id="wb-cont">[***Topic page title***]</h1>';
  }

  private introHtml(doc: Document, headingHtml: string, doormats: TopicPagePlanItem[]): string {
    const hgroup = doc.querySelector('hgroup#wb-cont');
    const h1 = hgroup?.querySelector('h1') ?? Array.from(doc.querySelectorAll('h1')).find((candidate) => !candidate.closest('nav'));
    const heading = hgroup ?? h1;
    const candidates = Array.from(doc.querySelectorAll<HTMLElement>('p')).filter((paragraph) => {
      if (!paragraph.textContent?.trim() || paragraph.getAttribute('aria-hidden') === 'true') return false;
      if (paragraph.closest('nav, header, footer, aside, details, .alert, .gc-most-requested, section.gc-srvinfo, .gc-features, .pagedetails, .gc-subway')) return false;
      if (/you may be looking for|vous cherchez peut-être/i.test(paragraph.textContent)) return false;
      if (!heading) return true;
      return Boolean(paragraph.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_PRECEDING);
    });
    if (candidates.length) return candidates[0].outerHTML;
    const title = new DOMParser().parseFromString(headingHtml, 'text/html').body.textContent?.replace(/\s+/g, ' ').trim();
    const examples = doormats
      .slice(0, 3)
      .map((item) => this.navigationLabel(item.label))
      .filter(Boolean)
      .join(', ');
    return `<p>Find information and services${title ? ` about ${this.escapeHtml(title)}` : ''}${examples ? `, including ${this.escapeHtml(examples)}` : ''}.</p>`;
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
