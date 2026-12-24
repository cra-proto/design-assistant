import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ConfirmationService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { MessageModule } from 'primeng/message';
import { ProgressSpinnerModule } from 'primeng/progressspinner';
import { TableModule } from 'primeng/table';

import { DoormatAnalysisService } from './doormat-analysis.service';
import { DoormatService } from './doormat.service';

import { DOORMAT_SEVERITY_RANK, DoormatFinding, DoormatGuidanceState, getDoormatEvidenceI18nKey, getDoormatIssueI18nKey, getDoormatRecommendationI18nKey } from './doormat.config';

import { SourceVersion } from '../../../../../common/data.model';

interface DoormatReportSection {
  sectionIndex: number;
  sectionTitle: string;
  doormatCount: number;
  sectionFindings: DoormatFinding[];
  doormatFindings: DoormatFinding[];
}

@Component({
  selector: 'aida-doormat-problems',
  imports: [CommonModule, FormsModule, TranslatePipe, ButtonModule, CheckboxModule, MessageModule, ProgressSpinnerModule, TableModule],
  templateUrl: './doormats.component.html',
  styleUrl: './doormats.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DoormatsComponent {
  private readonly doormatService = inject(DoormatService);
  private readonly doormatAnalysisService = inject(DoormatAnalysisService);
  private readonly translate = inject(TranslateService);
  private readonly confirmation = inject(ConfirmationService);
  private readonly destroyRef = inject(DestroyRef);

  readonly sourceHtml = input('');
  readonly analysisTrigger = input(0);
  readonly pagePath = input.required<string>();
  readonly pageUrl = input<string>();
  readonly sourceVersion = input<SourceVersion>();
  readonly preferredModel = input<string>();
  readonly stateChange = output<DoormatGuidanceState>();
  readonly resultsCleared = output<void>();

  protected readonly analysis = computed(() => this.doormatService.analyze(this.sourceHtml()));
  protected readonly issues = signal<DoormatFinding[]>([]);
  protected readonly loading = signal(false);
  protected readonly clearingResults = signal(false);
  protected readonly savingIncludes = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly hasAnalysis = signal(false);
  protected readonly analysisCurrent = signal(false);
  protected readonly reviewPending = signal(false);
  protected readonly usedLocalFallback = signal(false);
  protected readonly failedModelSectionIndexes = signal<number[]>([]);
  private readonly modelIssueCount = signal(0);
  private readonly frenchReportComplete = signal(false);
  private handledAnalysisTrigger = 0;
  protected readonly isFrench = computed(() => (this.translate.currentLang() ?? 'en').toLowerCase().startsWith('fr'));
  protected readonly translationStatus = computed(() => this.doormatAnalysisService.getFrenchTranslationStatus(this.pagePath()));
  protected readonly waitingForFrench = computed(() => this.isFrench() && this.modelIssueCount() > 0 && !this.frenchReportComplete() && this.translationStatus() === 'pending');
  protected readonly translationUnavailable = computed(
    () => this.isFrench() && this.modelIssueCount() > 0 && !this.frenchReportComplete() && !this.loading() && ['idle', 'failed'].includes(this.translationStatus()),
  );
  protected readonly displayLoading = computed(() => this.loading() || this.waitingForFrench());
  protected readonly hasHiddenFrenchIssues = computed(() => this.isFrench() && this.modelIssueCount() > 0 && !this.frenchReportComplete());
  protected readonly findings = computed(() =>
    [...this.issues()].sort((left, right) => {
      const severityDifference = DOORMAT_SEVERITY_RANK[right.severity] - DOORMAT_SEVERITY_RANK[left.severity];
      if (severityDifference) return severityDifference;
      if (left.sectionIndex !== right.sectionIndex) return left.sectionIndex - right.sectionIndex;
      return (left.doormatIndex ?? 0) - (right.doormatIndex ?? 0);
    }),
  );
  protected readonly reportSections = computed<DoormatReportSection[]>(() => {
    const sections = new Map<number, DoormatReportSection>();
    for (const summary of this.analysis()?.summaries ?? []) {
      const section = sections.get(summary.sectionIndex) ?? {
        sectionIndex: summary.sectionIndex,
        sectionTitle: summary.sectionTitle,
        doormatCount: 0,
        sectionFindings: [],
        doormatFindings: [],
      };
      section.doormatCount += 1;
      sections.set(summary.sectionIndex, section);
    }
    for (const finding of this.findings()) {
      const section = sections.get(finding.sectionIndex) ?? {
        sectionIndex: finding.sectionIndex,
        sectionTitle: finding.sectionTitle,
        doormatCount: 0,
        sectionFindings: [],
        doormatFindings: [],
      };
      if (finding.rowType === 'section') section.sectionFindings.push(finding);
      else section.doormatFindings.push(finding);
      sections.set(finding.sectionIndex, section);
    }
    return [...sections.values()].sort((left, right) => left.sectionIndex - right.sectionIndex);
  });

  constructor() {
    effect(() => {
      const html = this.sourceHtml();
      const pagePath = this.pagePath();
      const analysisTrigger = this.analysisTrigger();
      const currentLanguage = this.translate.currentLang();
      const cached = pagePath ? this.doormatAnalysisService.getRetainedAnalysis(html, pagePath) : null;
      const frenchComplete = !!cached && this.doormatAnalysisService.hasCompleteFrenchTranslation(cached);
      this.modelIssueCount.set(cached?.issues.filter((issue) => issue.source !== 'deterministic').length ?? 0);
      this.frenchReportComplete.set(frenchComplete);
      this.issues.set(cached && (!this.isFrench() || frenchComplete) ? this.doormatAnalysisService.getIssuesForDisplay(cached, currentLanguage) : []);
      this.hasAnalysis.set(cached !== null);
      this.analysisCurrent.set(cached?.isCurrent ?? false);
      this.reviewPending.set(cached?.reviewPending ?? false);
      this.usedLocalFallback.set(cached?.usedLocalFallback ?? false);
      this.failedModelSectionIndexes.set(cached?.failedModelSectionIndexes ?? []);
      this.error.set(null);
      untracked(() => this.emitState());
      if (analysisTrigger > this.handledAnalysisTrigger) {
        this.handledAnalysisTrigger = analysisTrigger;
        if (html && !cached?.isCurrent && !cached?.reviewPending && this.analysis()?.summaries.length) untracked(() => void this.analyze());
      }
    });
    effect(() => {
      this.displayLoading();
      untracked(() => this.emitState());
    });
  }

  protected async analyze(): Promise<void> {
    if (!this.sourceHtml() || !this.analysis()?.summaries.length || this.loading() || this.reviewPending()) return;
    this.loading.set(true);
    this.error.set(null);
    this.emitState();
    try {
      const findings = await this.doormatAnalysisService.analyze(this.sourceHtml(), this.pagePath(), this.pageUrl(), this.preferredModel(), true, this.sourceVersion());
      if (!this.isFrench()) this.issues.set(findings);
      this.hasAnalysis.set(true);
      this.analysisCurrent.set(true);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : this.translate.instant('problems.doormats.analysisError'));
    } finally {
      this.loading.set(false);
      this.emitState();
    }
  }

  protected confirmClearResults(): void {
    if (!this.hasAnalysis() || this.displayLoading() || this.clearingResults() || this.savingIncludes()) return;
    const pagePath = this.pagePath();
    this.confirmation.confirm({
      header: this.translate.instant('problems.clearResults'),
      message: this.translate.instant(this.doormatAnalysisService.hasPairedPage(pagePath)
        ? 'problems.doormats.clearPairedConfirm' : 'problems.doormats.clearConfirm'),
      acceptLabel: this.translate.instant('problems.clearResults'),
      rejectLabel: this.translate.instant('common.cancel'),
      defaultFocus: 'reject',
      accept: () => void this.clearResults(pagePath),
    });
  }

  private async clearResults(pagePath: string): Promise<void> {
    if (this.pagePath() !== pagePath || !this.hasAnalysis() || this.displayLoading() || this.clearingResults() || this.savingIncludes()) return;
    this.resultsCleared.emit();
    this.clearingResults.set(true);
    this.error.set(null);
    try {
      await this.doormatAnalysisService.clearAnalysis(pagePath);
      if (this.pagePath() !== pagePath) return;
      this.issues.set([]);
      this.hasAnalysis.set(false);
      this.analysisCurrent.set(false);
      this.usedLocalFallback.set(false);
      this.failedModelSectionIndexes.set([]);
      this.modelIssueCount.set(0);
      this.frenchReportComplete.set(false);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : this.translate.instant('problems.doormats.clearError'));
    } finally {
      this.clearingResults.set(false);
      this.emitState();
    }
  }

  protected async onIncludeToggle(finding: DoormatFinding, include: boolean): Promise<void> {
    if (finding.severity === 'OK' || this.savingIncludes()) return;
    const previousIssues = this.issues();
    const updatedIssues = previousIssues.map((issue) => (issue === finding || (!!finding.translationId && issue.translationId === finding.translationId) ? { ...issue, include } : issue));
    this.issues.set(updatedIssues);
    this.savingIncludes.set(true);
    this.error.set(null);
    this.emitState();
    try {
      await this.doormatAnalysisService.updateIssues(this.pagePath(), updatedIssues);
    } catch (error) {
      this.issues.set(previousIssues);
      this.error.set(error instanceof Error ? error.message : this.translate.instant('problems.doormats.saveError'));
    } finally {
      this.savingIncludes.set(false);
      this.emitState();
    }
  }

  protected issueLabel(finding: DoormatFinding): string {
    const key = getDoormatIssueI18nKey(finding.issueId);
    return key ? this.translate.instant(key) : finding.issue || finding.issueId;
  }

  protected severityI18nKey(severity: string): string {
    return `problems.doormats.severity.${severity.toLowerCase()}`;
  }

  protected severityClass(severity: string): string {
    if (severity === 'High') return 'chip-severe';
    if (severity === 'Medium') return 'chip-med';
    if (severity === 'OK') return 'chip-ok';
    return 'chip-minor';
  }

  protected location(finding: DoormatFinding): string {
    if (finding.rowType === 'section') return finding.sectionTitle;
    const summary = this.analysis()?.summaries.find((item) => item.index === finding.doormatIndex);
    return summary?.linkText || summary?.href || finding.sectionTitle;
  }

  protected doormatNumber(finding: DoormatFinding): number | null {
    if (finding.rowType !== 'doormat') return null;
    if (finding.sectionItemIndex) return finding.sectionItemIndex;
    return this.analysis()?.summaries.find((item) => item.index === finding.doormatIndex)?.sectionItemIndex ?? null;
  }

  protected destinationMeta(finding: DoormatFinding): string {
    if (finding.rowType !== 'doormat') return '';
    const parts: string[] = [];
    if (finding.destinationIsChild) parts.push(this.translate.instant('problems.doormats.destinationMeta.child'));
    parts.push(
      finding.destinationVisits !== undefined
        ? this.translate.instant('problems.doormats.destinationMeta.visits', {
            count: new Intl.NumberFormat(this.translate.currentLang() || 'en-CA').format(finding.destinationVisits),
          })
        : this.translate.instant('problems.doormats.destinationMeta.noViews'),
    );
    return parts.join(', ');
  }

  protected evidence(finding: DoormatFinding): string {
    if (finding.evidence) return finding.evidence;
    const key = getDoormatEvidenceI18nKey(finding.issueId);
    if (!key) return this.translate.instant('problems.doormats.notAvailable');
    const summary = this.analysis()?.summaries.find((item) => item.index === finding.doormatIndex);
    const sectionCount = this.analysis()?.summaries.filter((item) => item.sectionIndex === finding.sectionIndex).length ?? 0;
    const punctuationSource = finding.issueId === 'link-name-trailing-punctuation' ? summary?.linkText : summary?.description;
    return this.translate.instant(key, {
      count: finding.affectedDoormatIndexes.length,
      linkCount: summary?.itemLinkCount ?? 0,
      headingLinkCount: summary?.headingLinkCount ?? 0,
      punctuation: punctuationSource?.trim().slice(-1) ?? '',
      sectionCount,
      ...(finding.evidenceParams ?? {}),
    });
  }

  protected recommendation(finding: DoormatFinding): string {
    if (finding.recommendation) return finding.recommendation;
    const key = getDoormatRecommendationI18nKey(finding.issueId);
    return key ? this.translate.instant(key) : this.translate.instant('problems.doormats.notAvailable');
  }

  private emitState(): void {
    if (this.destroyRef.destroyed) return;
    this.stateChange.emit({
      findings: this.findings(),
      loading: this.displayLoading(),
      error: this.error() !== null,
      hasAnalysis: this.hasAnalysis(),
      isCurrent: this.analysisCurrent(),
    });
  }
}
