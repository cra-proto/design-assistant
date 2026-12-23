import { Lang } from '../data.model';
import { SkillPromptKey } from './_prompt.enum';
import { CraTerminologyViolation, ResolvedCraTerminologyEntry } from './_prompt.model';

import { SkillPrompts } from './skills.prompts';
import { CraTerminologyEntries } from './terminology.prompt';

export function getPromptTaskText(task: string | { sections: { key: string; label: string; content: string }[] }): string {
  return typeof task === 'string' ? task : task.sections.map((section) => section.content).join('\n\n');
}

/********** CRA TERMINOLOGY **********/

export function containsCraTerm(value: string, term: string): boolean {
  if (!value || !term) return false;
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, 'iu').test(value);
}

export function resolveCraTerminologyEntries(language: Lang, translate: (key: string) => string): ResolvedCraTerminologyEntry[] {
  return CraTerminologyEntries.filter((entry) => entry.language === language)
    .map((entry) => ({
      ...entry,
      term: translate(entry.termKey).trim(),
      disallowedShortForms: entry.disallowedShortFormKeys.map((key) => translate(key).trim()).filter((value) => !!value),
    }))
    .filter((entry) => !!entry.term);
}

export function getMatchedCraTerminology(source: string, entries: ResolvedCraTerminologyEntry[]): ResolvedCraTerminologyEntry[] {
  return entries.filter((entry) => containsCraTerm(source, entry.term));
}

export function findCraTerminologyViolations(source: string, output: string, entries: ResolvedCraTerminologyEntry[]): CraTerminologyViolation[] {
  const violations: CraTerminologyViolation[] = [];

  for (const entry of entries) {
    const sourceHasTerm = containsCraTerm(source, entry.term);
    const outputHasTerm = containsCraTerm(output, entry.term);

    if (entry.introduction === 'source-only' && !sourceHasTerm && outputHasTerm) {
      violations.push({ type: 'introduced', entry });
      continue;
    }

    if (sourceHasTerm && !outputHasTerm && entry.disallowedShortForms.some((shortForm) => containsCraTerm(output, shortForm))) {
      violations.push({ type: 'shortened', entry });
    }
  }

  return violations;
}

/********** SKILLS **********/

export function getCanadaCaStylePromptRules(): string[] {
  return SkillPrompts[SkillPromptKey.CanadaCaStyle].groups.common?.map((rule) => `[Canada.ca style ${rule.id} ${rule.severity}] ${rule.text}`) ?? [];
}

export function getLinkWritingPromptRules(options: { hasTooManyLinksIssue: boolean }): string[] {
  const groups = SkillPrompts[SkillPromptKey.LinkWriting].groups;
  const conditionalRules = options.hasTooManyLinksIssue ? groups.tooManyLinks : groups.preserveLinks;
  return [...groups.common, ...conditionalRules].map((rule) => rule.text);
}
