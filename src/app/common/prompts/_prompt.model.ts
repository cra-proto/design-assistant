import { Lang } from '../data.model';
import { SkillPromptKey } from './_prompt.enum';

/*
interface AlertRewritePipelineConfig {
  styleRulesBase: string[];
  systemPromptWithExamplesLines: string[];
  systemPromptWithoutExamplesLines: string[];
  outputSchemas: {
    withExamples: string;
    withoutExamples: string;
  };
  conditionalInstructions: {
    preserveFinalStandaloneLink: string;
    enforceLinkManifest: string;
  };
  retryInstructions: {
    invalidWrapperHtml: string;
    noLinksAllowed: string;
    mustKeepLink: string;
    mustKeepAllLinks: string;
    mustHaveHeading: string;
    avoidExampleCopy: string;
    fullSentenceLinksNeedLeadIn: readonly string[];
  };
}
interface DoormatAnalysisPipelineConfig {
  compactCategoryKeys: string[];
  modelContract: Record<string, unknown>;
  modelIssueCategories: Record<string, unknown>[];
  contractInstruction: string;
  contractHeading: string;
  outputSchemaHeading: string;
  issueOwnershipHeading: string;
  issueOwnershipInstruction: string;
  reportLanguageHeading: string;
  reportLanguageInstruction: string;
  jsonOnlyInstructions: string[];
}

interface DoormatRewritePipelineConfig {
  canadaCaStyleHeading: string;
  protectedTerminologyInstruction: string;
}
*/

export interface AlertRewriteExample {
  id: string;
  tags: string[];
  purposeTags?: string[];
  criteria: string[];
  egText: string;
  egHeading?: string;
  egHtml?: string;
  egLinks?: AlertRewriteExampleLink[];
  notes?: string;
}

interface AlertRewriteExampleLink {
  id: string;
  text: string;
  href?: string;
}

export interface CraTerminologyEntryConfig {
  id: string;
  language: Lang;
  termKey: string;
  introduction: 'allowed' | 'source-only';
  disallowedShortFormKeys: string[];
  additionalInstructions?: readonly string[];
}

export interface ResolvedCraTerminologyEntry extends CraTerminologyEntryConfig {
  term: string;
  disallowedShortForms: string[];
}

export interface CraTerminologyViolation {
  type: 'introduced' | 'shortened';
  entry: ResolvedCraTerminologyEntry;
}

export interface SkillPromptRule {
  id: string;
  severity?: 'must' | 'should';
  text: string;
}

interface SkillPromptGroupMap {
  [SkillPromptKey.CanadaCaStyle]: 'common';
  [SkillPromptKey.LinkWriting]: 'common' | 'preserveLinks' | 'tooManyLinks';
}

export interface SkillPromptConfig<TGroup extends string = string> {
  groups: Readonly<Record<TGroup, readonly SkillPromptRule[]>>;
}

export type SkillPromptSet = {
  readonly [Key in SkillPromptKey]: SkillPromptConfig<SkillPromptGroupMap[Key]>;
};
