import { marker } from '@colsen1991/ngx-translate-extract-marker';

import { DoormatIssueData } from '../../../../../common/data.model';

export type DoormatPageLanguage = 'en' | 'fr';

export type DoormatTemplate = 'current' | 'legacy';

export type DoormatSeverity = 'High' | 'Medium' | 'Low' | 'OK';

export interface DoormatSummary {
  index: number;
  linkText: string;
  href: string;
  labels: string[];
  description: string;
  hasGeneratedDescriptionPlaceholder: boolean;
  headingLevel: number | null;
  itemLinkCount: number;
  fieldflowLinkCount: number;
  fieldflowPrompt: string;
  headingLinkCount: number;
  descriptionLinkCount: number;
  hasSplitHeadingLink: boolean;
  hasFieldflow: boolean;
  hasDescriptionLink: boolean;
  hasDescriptionIconOrImage: boolean;
  hasDescriptionSpecialFormatting: boolean;
  rawItemText: string;
  linkTextCharacterCount: number;
  descriptionCharacterCount: number;
  sectionIndex: number;
  sectionTitle: string;
  sectionItemIndex: number;
  sectionDoormatCount: number;
  template: DoormatTemplate;
  oppositeLanguage?: DoormatPageLanguage;
  oppositeLanguageLinkTextCharacterCount?: number;
  oppositeLanguageDescriptionCharacterCount?: number;
}

export type DoormatFinding = DoormatIssueData;

export type DoormatDeterministicIssueId =
  | 'valid-dropdown-enhancement'
  | 'outdated-topic-page-template'
  | 'split-heading-link'
  | 'multiple-links'
  | 'description-contains-link'
  | 'missing-description'
  | 'link-name-trailing-punctuation'
  | 'description-trailing-punctuation'
  | 'too-many-doormats-in-section'
  | 'link-name-too-long'
  | 'description-too-long'
  | 'description-uses-first-or-second-person'
  | 'unintroduced-acronym'
  | 'duplicate-link-in-most-requested'
  | 'repeated-description-opening'
  | 'broken-link'
  | 'redirected-link'
  | 'missing-needed-doormat'
  | 'unnecessary-doormat'
  | 'mixed-link-name-styles-in-section'
  | 'inconsistent-link-name-style'
  | 'description-missing-needed-information'
  | 'link-name-too-different-from-destination-title';

export interface DoormatAnalysis {
  language: DoormatPageLanguage;
  summaries: DoormatSummary[];
  findings: DoormatFinding[];
  hasLegacyTemplate: boolean;
}

export interface DoormatGuidanceState {
  findings: DoormatFinding[];
  loading: boolean;
  error: boolean;
  hasAnalysis: boolean;
  isCurrent: boolean;
}

export const DOORMAT_SELECTORS = {
  currentSection: '.gc-srvinfo',
  legacyContainer: '.mwsdoormat-links-container',
  legacyItem: '.gc-drmt',
  label: '.label, .badge, [class*="label-"], [class*="badge-"]',
} as const;

export const DOORMAT_LIMITS = {
  maximumItemsPerSection: 9,
} as const;

export const DOORMAT_SEVERITY_RANK: Record<DoormatSeverity, number> = {
  High: 3,
  Medium: 2,
  Low: 1,
  OK: 0,
};

export function markDoormatDynamicTranslations(): void {
  marker('problems.doormats.issue.validDropdownEnhancement');
  marker('problems.doormats.issue.outdatedTemplate');
  marker('problems.doormats.issue.splitHeadingLink');
  marker('problems.doormats.issue.multipleLinks');
  marker('problems.doormats.issue.descriptionContainsLink');
  marker('problems.doormats.issue.missingDescription');
  marker('problems.doormats.issue.linkTrailingPunctuation');
  marker('problems.doormats.issue.descriptionTrailingPunctuation');
  marker('problems.doormats.issue.tooManyDoormats');
  marker('problems.doormats.issue.linkNameTooLong');
  marker('problems.doormats.issue.descriptionTooLong');
  marker('problems.doormats.issue.descriptionPerson');
  marker('problems.doormats.issue.unintroducedAcronym');
  marker('problems.doormats.issue.duplicateMostRequested');
  marker('problems.doormats.issue.repeatedDescriptionOpening');
  marker('problems.doormats.issue.brokenLink');
  marker('problems.doormats.issue.redirectedLink');
  marker('problems.doormats.issue.missingNeededDoormat');
  marker('problems.doormats.issue.unnecessaryDoormat');
  marker('problems.doormats.issue.mixedLinkStyles');
  marker('problems.doormats.issue.inconsistentLinkStyle');
  marker('problems.doormats.issue.contentGap');
  marker('problems.doormats.issue.destinationMismatch');

  marker('problems.doormats.evidence.validDropdownEnhancement');
  marker('problems.doormats.evidence.outdatedTemplate');
  marker('problems.doormats.evidence.splitHeadingLink');
  marker('problems.doormats.evidence.multipleLinks');
  marker('problems.doormats.evidence.descriptionContainsLink');
  marker('problems.doormats.evidence.missingDescription');
  marker('problems.doormats.evidence.linkTrailingPunctuation');
  marker('problems.doormats.evidence.descriptionTrailingPunctuation');
  marker('problems.doormats.evidence.tooManyDoormats');
  marker('problems.doormats.evidence.linkNameTooLong');
  marker('problems.doormats.evidence.descriptionTooLong');
  marker('problems.doormats.evidence.descriptionPerson');
  marker('problems.doormats.evidence.unintroducedAcronym');
  marker('problems.doormats.evidence.duplicateMostRequested');
  marker('problems.doormats.evidence.repeatedDescriptionOpening');
  marker('problems.doormats.evidence.brokenLink');
  marker('problems.doormats.evidence.redirectedLink');
  marker('problems.doormats.evidence.missingNeededDoormat');
  marker('problems.doormats.evidence.unnecessaryDoormat');
  marker('problems.doormats.evidence.mixedLinkStyles');
  marker('problems.doormats.evidence.inconsistentLinkStyle');
  marker('problems.doormats.evidence.contentGap');
  marker('problems.doormats.evidence.destinationMismatch');

  marker('problems.doormats.recommendation.validDropdownEnhancement');
  marker('problems.doormats.recommendation.outdatedTemplate');
  marker('problems.doormats.recommendation.splitHeadingLink');
  marker('problems.doormats.recommendation.multipleLinks');
  marker('problems.doormats.recommendation.descriptionContainsLink');
  marker('problems.doormats.recommendation.missingDescription');
  marker('problems.doormats.recommendation.linkTrailingPunctuation');
  marker('problems.doormats.recommendation.descriptionTrailingPunctuation');
  marker('problems.doormats.recommendation.tooManyDoormats');
  marker('problems.doormats.recommendation.linkNameTooLong');
  marker('problems.doormats.recommendation.descriptionTooLong');
  marker('problems.doormats.recommendation.descriptionPerson');
  marker('problems.doormats.recommendation.unintroducedAcronym');
  marker('problems.doormats.recommendation.duplicateMostRequested');
  marker('problems.doormats.recommendation.repeatedDescriptionOpening');
  marker('problems.doormats.recommendation.brokenLink');
  marker('problems.doormats.recommendation.redirectedLink');
  marker('problems.doormats.recommendation.missingNeededDoormat');
  marker('problems.doormats.recommendation.unnecessaryDoormat');
  marker('problems.doormats.recommendation.mixedLinkStyles');
  marker('problems.doormats.recommendation.inconsistentLinkStyle');
  marker('problems.doormats.recommendation.contentGap');
  marker('problems.doormats.recommendation.destinationMismatch');

  marker('problems.doormats.severity.high');
  marker('problems.doormats.severity.medium');
  marker('problems.doormats.severity.low');
  marker('problems.doormats.severity.ok');
}

const DOORMAT_ISSUE_I18N_KEYS: Record<DoormatDeterministicIssueId, string> = {
  'valid-dropdown-enhancement': 'problems.doormats.issue.validDropdownEnhancement',
  'outdated-topic-page-template': 'problems.doormats.issue.outdatedTemplate',
  'split-heading-link': 'problems.doormats.issue.splitHeadingLink',
  'multiple-links': 'problems.doormats.issue.multipleLinks',
  'description-contains-link': 'problems.doormats.issue.descriptionContainsLink',
  'missing-description': 'problems.doormats.issue.missingDescription',
  'link-name-trailing-punctuation': 'problems.doormats.issue.linkTrailingPunctuation',
  'description-trailing-punctuation': 'problems.doormats.issue.descriptionTrailingPunctuation',
  'too-many-doormats-in-section': 'problems.doormats.issue.tooManyDoormats',
  'link-name-too-long': 'problems.doormats.issue.linkNameTooLong',
  'description-too-long': 'problems.doormats.issue.descriptionTooLong',
  'description-uses-first-or-second-person': 'problems.doormats.issue.descriptionPerson',
  'unintroduced-acronym': 'problems.doormats.issue.unintroducedAcronym',
  'duplicate-link-in-most-requested': 'problems.doormats.issue.duplicateMostRequested',
  'repeated-description-opening': 'problems.doormats.issue.repeatedDescriptionOpening',
  'broken-link': 'problems.doormats.issue.brokenLink',
  'redirected-link': 'problems.doormats.issue.redirectedLink',
  'missing-needed-doormat': 'problems.doormats.issue.missingNeededDoormat',
  'unnecessary-doormat': 'problems.doormats.issue.unnecessaryDoormat',
  'mixed-link-name-styles-in-section': 'problems.doormats.issue.mixedLinkStyles',
  'inconsistent-link-name-style': 'problems.doormats.issue.inconsistentLinkStyle',
  'description-missing-needed-information': 'problems.doormats.issue.contentGap',
  'link-name-too-different-from-destination-title': 'problems.doormats.issue.destinationMismatch',
};

const DOORMAT_EVIDENCE_I18N_KEYS: Record<DoormatDeterministicIssueId, string> = {
  'valid-dropdown-enhancement': 'problems.doormats.evidence.validDropdownEnhancement',
  'outdated-topic-page-template': 'problems.doormats.evidence.outdatedTemplate',
  'split-heading-link': 'problems.doormats.evidence.splitHeadingLink',
  'multiple-links': 'problems.doormats.evidence.multipleLinks',
  'description-contains-link': 'problems.doormats.evidence.descriptionContainsLink',
  'missing-description': 'problems.doormats.evidence.missingDescription',
  'link-name-trailing-punctuation': 'problems.doormats.evidence.linkTrailingPunctuation',
  'description-trailing-punctuation': 'problems.doormats.evidence.descriptionTrailingPunctuation',
  'too-many-doormats-in-section': 'problems.doormats.evidence.tooManyDoormats',
  'link-name-too-long': 'problems.doormats.evidence.linkNameTooLong',
  'description-too-long': 'problems.doormats.evidence.descriptionTooLong',
  'description-uses-first-or-second-person': 'problems.doormats.evidence.descriptionPerson',
  'unintroduced-acronym': 'problems.doormats.evidence.unintroducedAcronym',
  'duplicate-link-in-most-requested': 'problems.doormats.evidence.duplicateMostRequested',
  'repeated-description-opening': 'problems.doormats.evidence.repeatedDescriptionOpening',
  'broken-link': 'problems.doormats.evidence.brokenLink',
  'redirected-link': 'problems.doormats.evidence.redirectedLink',
  'missing-needed-doormat': 'problems.doormats.evidence.missingNeededDoormat',
  'unnecessary-doormat': 'problems.doormats.evidence.unnecessaryDoormat',
  'mixed-link-name-styles-in-section': 'problems.doormats.evidence.mixedLinkStyles',
  'inconsistent-link-name-style': 'problems.doormats.evidence.inconsistentLinkStyle',
  'description-missing-needed-information': 'problems.doormats.evidence.contentGap',
  'link-name-too-different-from-destination-title': 'problems.doormats.evidence.destinationMismatch',
};

const DOORMAT_RECOMMENDATION_I18N_KEYS: Record<DoormatDeterministicIssueId, string> = {
  'valid-dropdown-enhancement': 'problems.doormats.recommendation.validDropdownEnhancement',
  'outdated-topic-page-template': 'problems.doormats.recommendation.outdatedTemplate',
  'split-heading-link': 'problems.doormats.recommendation.splitHeadingLink',
  'multiple-links': 'problems.doormats.recommendation.multipleLinks',
  'description-contains-link': 'problems.doormats.recommendation.descriptionContainsLink',
  'missing-description': 'problems.doormats.recommendation.missingDescription',
  'link-name-trailing-punctuation': 'problems.doormats.recommendation.linkTrailingPunctuation',
  'description-trailing-punctuation': 'problems.doormats.recommendation.descriptionTrailingPunctuation',
  'too-many-doormats-in-section': 'problems.doormats.recommendation.tooManyDoormats',
  'link-name-too-long': 'problems.doormats.recommendation.linkNameTooLong',
  'description-too-long': 'problems.doormats.recommendation.descriptionTooLong',
  'description-uses-first-or-second-person': 'problems.doormats.recommendation.descriptionPerson',
  'unintroduced-acronym': 'problems.doormats.recommendation.unintroducedAcronym',
  'duplicate-link-in-most-requested': 'problems.doormats.recommendation.duplicateMostRequested',
  'repeated-description-opening': 'problems.doormats.recommendation.repeatedDescriptionOpening',
  'broken-link': 'problems.doormats.recommendation.brokenLink',
  'redirected-link': 'problems.doormats.recommendation.redirectedLink',
  'missing-needed-doormat': 'problems.doormats.recommendation.missingNeededDoormat',
  'unnecessary-doormat': 'problems.doormats.recommendation.unnecessaryDoormat',
  'mixed-link-name-styles-in-section': 'problems.doormats.recommendation.mixedLinkStyles',
  'inconsistent-link-name-style': 'problems.doormats.recommendation.inconsistentLinkStyle',
  'description-missing-needed-information': 'problems.doormats.recommendation.contentGap',
  'link-name-too-different-from-destination-title': 'problems.doormats.recommendation.destinationMismatch',
};

export function getDoormatIssueI18nKey(issueId: string): string | null {
  return DOORMAT_ISSUE_I18N_KEYS[issueId as DoormatDeterministicIssueId] ?? null;
}

export function getDoormatEvidenceI18nKey(issueId: string): string | null {
  return DOORMAT_EVIDENCE_I18N_KEYS[issueId as DoormatDeterministicIssueId] ?? null;
}

export function getDoormatRecommendationI18nKey(issueId: string): string | null {
  return DOORMAT_RECOMMENDATION_I18N_KEYS[issueId as DoormatDeterministicIssueId] ?? null;
}

export function computeDoormatMaxSeverity(findings: DoormatFinding[]): DoormatSeverity | null {
  let maximum: DoormatSeverity | null = null;
  let maximumRank = -1;
  for (const finding of findings) {
    const rank = DOORMAT_SEVERITY_RANK[finding.severity];
    if (rank > maximumRank) {
      maximum = finding.severity;
      maximumRank = rank;
    }
  }
  return maximum;
}
