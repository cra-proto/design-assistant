import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';

import { marker } from '@colsen1991/ngx-translate-extract-marker';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ButtonModule } from 'primeng/button';
import { ChipModule } from 'primeng/chip';
import { MessageModule } from 'primeng/message';
import { TableModule } from 'primeng/table';

import { AlertsComponent } from './alerts/alerts.component';
import { DoormatsComponent } from './doormats/doormats.component';

import { htmlProcessingResult } from '../../../../services/html-normalization.service';
import { CompareService } from '../../../../views/tasks/compare-versions/compare-versions.service';
import { AlertService } from './alerts/alert.service';
import { DoormatAnalysisService } from './doormats/doormat-analysis.service';
import { DoormatService } from './doormats/doormat.service';

import { generateUrl } from '../../../../utilities/html/link.util';

import { ALERT_SEVERITY_RANK, AlertGuidanceState, computeAlertCategories, computeAlertMaxSeverity, getAlertCategoryI18nKey } from './alerts/alert.config';
import { computeDoormatMaxSeverity, DOORMAT_SEVERITY_RANK, DoormatFinding, DoormatGuidanceState, getDoormatIssueI18nKey } from './doormats/doormat.config';

import { coerceInteractiveResultLeadIns, getReportableAlertsFromHtml } from './alerts/alert-reportable.utils';

interface GuidanceRow {
  id: 'alerts' | 'doormats';
  order: number;
  componentKey: string;
  guidanceUrl: string;
}

@Component({
  selector: 'aida-design-components',
  imports: [CommonModule, TranslatePipe, ButtonModule, ChipModule, MessageModule, TableModule, AlertsComponent, DoormatsComponent],
  templateUrl: './design-components.component.html',
  styleUrl: './design-components.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DesignComponentsComponent {
  protected readonly compareService = inject(CompareService);
  private readonly translate = inject(TranslateService);
  private readonly alertService = inject(AlertService);
  private readonly doormatService = inject(DoormatService);
  private readonly doormatAnalysisService = inject(DoormatAnalysisService);
  readonly beforeContent = input<htmlProcessingResult>();
  readonly afterContent = input<htmlProcessingResult>();

  protected readonly sourceHtml = computed(() => (this.afterContent() ?? this.beforeContent())?.html ?? '');
  protected readonly sourceVersion = computed(() => (this.afterContent() ?? this.beforeContent())?.version);
  protected readonly destinationBaseUrl = computed(() => {
    const pagePath = this.compareService.selectedPage();
    return pagePath ? generateUrl(pagePath, 'live') : '';
  });
  protected readonly doormatAnalysis = computed(() => this.doormatService.analyze(this.sourceHtml()));
  protected readonly doormatCategories = computed(() => {
    const bestSeverity = new Map<DoormatFinding['issueId'], DoormatFinding['severity']>();
    for (const finding of this.doormatState().findings) {
      if (!finding.include) continue;
      const current = bestSeverity.get(finding.issueId);
      if (!current || DOORMAT_SEVERITY_RANK[finding.severity] > DOORMAT_SEVERITY_RANK[current]) bestSeverity.set(finding.issueId, finding.severity);
    }
    return Array.from(bestSeverity, ([issueId, severity]) => ({ issueId, severity })).sort((left, right) => DOORMAT_SEVERITY_RANK[right.severity] - DOORMAT_SEVERITY_RANK[left.severity]);
  });
  protected readonly rows = computed<GuidanceRow[]>(() => {
    const html = this.sourceHtml();
    const pagePath = this.compareService.selectedPage();
    const retainedDoormats = pagePath ? this.doormatAnalysisService.getRetainedAnalysis(html, pagePath) : null;
    if (!html && !retainedDoormats) return [];
    const rows: GuidanceRow[] = [];
    const alertCount = getReportableAlertsFromHtml(html, {
      interactiveResultLeadIns: coerceInteractiveResultLeadIns(this.translate.instant('problems.alerts.interactiveResultLeadIns')),
    }).length;
    if (alertCount) {
      rows.push({
        id: 'alerts',
        order: 1,
        componentKey: 'problems.components.alerts.title',
        guidanceUrl: 'https://design.cra-arc.alpha.canada.ca/en/design-systems/gcweb/alerts/index.html',
      });
    }
    if (this.doormatAnalysis()?.summaries.length || retainedDoormats) {
      rows.push({
        id: 'doormats',
        order: rows.length + 1,
        componentKey: 'problems.components.doormats.title',
        guidanceUrl: 'https://wet-boew.github.io/GCWeb/templates/topic/topic-en.html',
      });
    }
    return rows;
  });

  protected selectedRows: GuidanceRow[] = [];
  protected expandedRows: Record<string, boolean> = {};
  protected alertSelectAll = true;
  protected readonly alertState = signal<AlertGuidanceState>({ categories: [], maxSeverity: null, loading: false, error: false, hasAnalysis: false });
  protected readonly doormatState = signal<DoormatGuidanceState>({ findings: [], loading: false, error: false, hasAnalysis: false, isCurrent: false });
  protected readonly analysisTriggers = signal<Record<GuidanceRow['id'], number>>({ alerts: 0, doormats: 0 });
  protected readonly analysisSuppressed = signal<Record<GuidanceRow['id'], boolean>>({ alerts: false, doormats: false });
  protected readonly effectiveAnalysisTriggers = computed<Record<GuidanceRow['id'], number>>(() => {
    const triggers = this.analysisTriggers();
    const suppressed = this.analysisSuppressed();
    return {
      alerts: suppressed.alerts ? 0 : triggers.alerts,
      doormats: suppressed.doormats ? 0 : triggers.doormats,
    };
  });
  private previouslyHadAlertIssues = false;
  private autoExpandedReportKey = '';
  private autoExpandedDoormatReportKey = '';
  private selectionSourceHtml = '';
  private doormatStateSourceKey = '';

  constructor() {
    effect(() => {
      const rows = this.rows();
      const sourceHtml = this.sourceHtml();
      const pagePath = this.compareService.selectedPage();
      const doormatStateSourceKey = `${pagePath}\u0000${sourceHtml}`;
      const cachedDoormats = pagePath ? this.doormatAnalysisService.getRetainedAnalysis(sourceHtml, pagePath) : null;
      if (this.doormatStateSourceKey !== doormatStateSourceKey) {
        this.doormatStateSourceKey = doormatStateSourceKey;
        this.doormatState.set({
          findings: cachedDoormats?.issues ?? [],
          loading: false,
          error: false,
          hasAnalysis: cachedDoormats !== null,
          isCurrent: cachedDoormats?.isCurrent ?? false,
        });
      }
      if (cachedDoormats) {
        const reportKey = `${pagePath}\u0000${cachedDoormats.analyzedAt}`;
        if (rows.some((row) => row.id === 'doormats') && reportKey !== this.autoExpandedDoormatReportKey) {
          this.autoExpandedDoormatReportKey = reportKey;
          this.expandedRows = { ...this.expandedRows, doormats: true };
        }
      } else {
        this.autoExpandedDoormatReportKey = '';
      }
      const cachedAnalysis = sourceHtml && pagePath ? this.alertService.getRetainedAnalysis(sourceHtml, pagePath) : null;
      if (cachedAnalysis) {
        const reportKey = `${pagePath}\u0000${cachedAnalysis.analyzedAt}`;
        if (rows.some((row) => row.id === 'alerts') && reportKey !== this.autoExpandedReportKey) {
          this.autoExpandedReportKey = reportKey;
          this.expandedRows = { ...this.expandedRows, alerts: true };
        }
      } else {
        this.autoExpandedReportKey = '';
      }
      const categories = computeAlertCategories(cachedAnalysis?.issues ?? []);
      this.alertState.set({
        categories,
        maxSeverity: computeAlertMaxSeverity(cachedAnalysis?.issues ?? []),
        loading: false,
        error: false,
        hasAnalysis: cachedAnalysis !== null,
      });
      this.previouslyHadAlertIssues = categories.length > 0;
      if (!rows.length) {
        this.selectedRows = [];
        this.expandedRows = {};
        return;
      }
      if (this.selectionSourceHtml !== sourceHtml) {
        this.selectionSourceHtml = sourceHtml;
        this.selectedRows = [...rows];
      } else {
        const selectedIds = new Set(this.selectedRows.map((row) => row.id));
        this.selectedRows = rows.filter((row) => selectedIds.has(row.id));
      }
      this.alertSelectAll = this.selectedRows.some((row) => row.id === 'alerts');
    });
  }

  protected onSelectionChange(rows: GuidanceRow[]): void {
    this.selectedRows = rows;
    this.alertSelectAll = rows.some((row) => row.id === 'alerts');
  }

  protected onAlertStateChange(state: AlertGuidanceState): void {
    const sortedCategories = [...state.categories].sort((left, right) => (ALERT_SEVERITY_RANK[right.severity.toLowerCase()] ?? -1) - (ALERT_SEVERITY_RANK[left.severity.toLowerCase()] ?? -1));
    const nextState = { ...state, categories: sortedCategories };
    const hasIssues = sortedCategories.length > 0;
    if (!this.previouslyHadAlertIssues && hasIssues && !this.selectedRows.some((row) => row.id === 'alerts')) {
      this.selectedRows = [...this.rows()];
      this.alertSelectAll = true;
    }
    this.previouslyHadAlertIssues = hasIssues;
    this.alertState.set(nextState);
  }

  protected onDoormatStateChange(state: DoormatGuidanceState): void {
    this.doormatState.set(state);
  }

  protected onRowExpand(event: { data?: GuidanceRow }): void {
    if (event.data) this.triggerAnalysis(event.data.id);
  }

  protected onResultsCleared(reportId: GuidanceRow['id']): void {
    this.analysisSuppressed.update((suppressed) => ({ ...suppressed, [reportId]: true }));
  }

  protected expandAll(): void {
    const rows = this.rows();
    this.expandedRows = Object.fromEntries(rows.map((row) => [row.id, true]));
    rows.forEach((row) => this.triggerAnalysis(row.id));
  }

  protected collapseAll(): void {
    this.expandedRows = {};
  }

  private triggerAnalysis(reportId: GuidanceRow['id']): void {
    this.analysisSuppressed.update((suppressed) => ({ ...suppressed, [reportId]: false }));
    this.analysisTriggers.update((triggers) => ({ ...triggers, [reportId]: triggers[reportId] + 1 }));
  }

  protected healthLabel(row: GuidanceRow): string {
    return this.translate.instant(`problems.components.health.${this.healthStatus(row)}`);
  }

  protected healthIcon(row: GuidanceRow): string {
    const status = this.healthStatus(row);
    if (status === 'high') return 'pi pi-exclamation-triangle';
    if (status === 'medium') return 'pi pi-exclamation-circle';
    if (status === 'low') return 'pi pi-times-circle';
    if (status === 'ok') return 'pi pi-check-circle';
    return 'pi pi-question-circle';
  }

  protected healthStatus(row: GuidanceRow): string {
    if (row.id === 'doormats') {
      if (!this.doormatState().hasAnalysis || this.doormatState().error) return 'unknown';
      const maximum = computeDoormatMaxSeverity(this.doormatState().findings);
      return maximum?.toLowerCase() ?? 'ok';
    }
    const state = this.alertState();
    if (!state.hasAnalysis || state.error) return 'unknown';
    if (!state.categories.length) return 'ok';
    return state.maxSeverity?.toLowerCase() ?? 'unknown';
  }

  protected severityChip(severity: string | null): string {
    const normalized = (severity ?? '').toLowerCase();
    if (normalized === 'high') return 'chip-severe';
    if (normalized === 'medium') return 'chip-med';
    if (normalized === 'low') return 'chip-minor';
    if (normalized === 'ok') return 'chip-ok';
    return 'chip-unk';
  }

  protected categoryI18nKey(category: string): string {
    return getAlertCategoryI18nKey(category);
  }

  protected doormatIssueLabel(issueId: DoormatFinding['issueId']): string {
    const i18nKey = getDoormatIssueI18nKey(issueId);
    if (i18nKey) return this.translate.instant(i18nKey);
    return this.doormatState().findings.find((finding) => finding.issueId === issueId)?.issue || issueId;
  }

  markForTranslation() {
    marker('problems.components.alerts.title');
    marker('problems.components.doormats.title');
    marker('problems.components.health.unknown');
    marker('problems.components.health.high');
    marker('problems.components.health.medium');
    marker('problems.components.health.low');
    marker('problems.components.health.ok');
    marker('problems.alerts.categoryValue.misuse');
    marker('problems.alerts.categoryValue.tooWordy');
    marker('problems.alerts.categoryValue.genericTitles');
    marker('problems.alerts.categoryValue.unclearImpact');
    marker('problems.alerts.categoryValue.outdated');
    marker('problems.alerts.categoryValue.missingHeading');
    marker('problems.alerts.categoryValue.wrongType');
    marker('problems.alerts.categoryValue.hiddenContent');
    marker('problems.alerts.categoryValue.wrongComponent');
    marker('problems.alerts.categoryValue.tooManyLinks');
    marker('problems.alerts.categoryValue.wrongPlacement');
    marker('problems.alerts.categoryValue.alertOverload');
    marker('problems.alerts.categoryValue.lowRelevance');
    marker('problems.alerts.categoryValue.incorrectHierarchy');
    marker('problems.alerts.categoryValue.nothingActionable');
    marker('problems.alerts.categoryValue.focusOrder');
    marker('problems.alerts.categoryValue.contentClarity');
    marker('problems.alerts.categoryValue.nonTextContent');
    marker('problems.alerts.categoryValue.missingAlertSemantics');
    marker('problems.alerts.recommendation.missingAlertSemantics');
    marker('problems.alerts.categoryValue.accessibilityCode');
    marker('problems.alerts.categoryValue.noIssues');
    marker('problems.alerts.severityValue.high');
    marker('problems.alerts.severityValue.medium');
    marker('problems.alerts.severityValue.low');
    marker('problems.alerts.severityValue.notApplicable');
    marker('problems.alerts.severityValue.unknown');
  }
}
