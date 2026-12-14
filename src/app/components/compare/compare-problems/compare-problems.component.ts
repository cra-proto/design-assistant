import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, effect, inject, input, TemplateRef, viewChild } from '@angular/core';

import { TranslateService } from '@ngx-translate/core';

import { AccordionModule } from 'primeng/accordion';

import { CompareLanguagesComponent } from '../../../views/tasks/compare-languages/compare-languages.component';
import { ComparePageDataComponent } from './compare-page-data/compare-page-data.component';
import { DesignComponentsComponent } from './design-components/design-components.component';

import { htmlProcessingResult } from '../../../services/html-normalization.service';
import { CompareService } from '../../../views/tasks/compare-versions/compare-versions.service';
import { AlertService } from './design-components/alerts/alert.service';
import { DoormatAnalysisService } from './design-components/doormats/doormat-analysis.service';

import { environment } from '../../../../environments/environment';

@Component({
  selector: 'aida-compare-problems',
  imports: [CommonModule, AccordionModule, CompareLanguagesComponent, ComparePageDataComponent, DesignComponentsComponent],
  templateUrl: './compare-problems.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompareProblemsComponent {
  private readonly translate = inject(TranslateService);
  private readonly alertService = inject(AlertService);
  private readonly doormatAnalysisService = inject(DoormatAnalysisService);
  private readonly compareService = inject(CompareService);
  protected readonly production = environment.production;
  private autoOpenedReportKey = '';

  // Inputs
  public readonly beforeContent = input<htmlProcessingResult | undefined>();
  public readonly afterContent = input<htmlProcessingResult | undefined>();

  // Template references
  protected readonly languageTemplate = viewChild.required<TemplateRef<unknown>>('languages');
  protected readonly dataTemplate = viewChild.required<TemplateRef<unknown>>('data');
  protected readonly componentsTemplate = viewChild.required<TemplateRef<unknown>>('components');
  protected readonly linksTemplate = viewChild.required<TemplateRef<unknown>>('links');

  constructor() {
    effect(() => {
      const html = (this.afterContent() ?? this.beforeContent())?.html ?? '';
      const pagePath = this.compareService.selectedPage();
      const alertReport = html && pagePath ? this.alertService.getRetainedAnalysis(html, pagePath) : null;
      const doormatReport = html && pagePath ? this.doormatAnalysisService.getRetainedAnalysis(html, pagePath) : null;
      if (!alertReport && !doormatReport) {
        this.autoOpenedReportKey = '';
        return;
      }

      const reportKey = `${pagePath}\u0000${alertReport?.analyzedAt ?? ''}\u0000${doormatReport?.analyzedAt ?? ''}`;
      if (reportKey === this.autoOpenedReportKey) return;
      this.autoOpenedReportKey = reportKey;
      this.openPanel('components');
    });
  }

  // Accordion content
  protected get tools(): { key: string; header: string; description: string; template: TemplateRef<unknown>; icon: string; visible: boolean }[] {
    return [
      {
        key: 'languages',
        header: this.translate.instant('languages._title'),
        description: this.translate.instant('languages.description'),
        template: this.languageTemplate(),
        icon: 'language',
        visible: true,
      },
      {
        key: 'data',
        header: this.translate.instant('problems.data.header'),
        description: this.translate.instant('problems.data.description'),
        template: this.dataTemplate(),
        icon: 'analytics',
        visible: false,
      },
      {
        key: 'components',
        header: this.translate.instant('problems.components.header'),
        description: this.translate.instant('problems.components.description'),
        template: this.componentsTemplate(),
        icon: 'draw',
        visible: true,
      },
      {
        key: 'links',
        header: this.translate.instant('problems.links.header'),
        description: this.translate.instant('problems.links.description'),
        template: this.linksTemplate(),
        icon: 'link',
        visible: false,
      },
    ];
  }

  // Track & toggle open accordion panels
  activePanels: string[] = [];
  isPanelOpen(panelKey: string): boolean {
    return this.activePanels.includes(panelKey);
  }
  openPanel(panelKey: string): void {
    if (this.isPanelOpen(panelKey)) return;
    this.activePanels = [...this.activePanels, panelKey];
  }
}
