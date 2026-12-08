import { CraTerminologyEntryConfig } from './prompt.model';

export const CraTerminologyInstructions = {
  preserveAtomic: 'If retained, keep these source expressions complete and unchanged; they may be removed with the ideas they name, but do not shorten or replace them: {{terms}}.',
  retryAtomic: 'If the related idea remains, use the complete source expression instead of a shortened form: {{terms}}.',
  retrySourceOnly: 'Do not introduce these source-only expressions because they do not appear in the source: {{terms}}.',
  royalAssentStatus:
    'Do not infer from Royal Assent that legislation is in force or that a related program, rebate, benefit, service, application, or claim process is available. State those statuses only when the source explicitly supports them.',
} as const;

export const CraTerminologyEntries: readonly CraTerminologyEntryConfig[] = [
  {
    id: 'royal-assent-en',
    language: 'en',
    termKey: 'aiPrompt.craTerminology.terms.royalAssent',
    introduction: 'source-only',
    disallowedShortFormKeys: ['aiPrompt.craTerminology.shortForms.royalAssent'],
    additionalInstructions: [CraTerminologyInstructions.royalAssentStatus],
  },
  {
    id: 'sanction-royale-fr',
    language: 'fr',
    termKey: 'aiPrompt.craTerminology.terms.royalAssent',
    introduction: 'source-only',
    disallowedShortFormKeys: ['aiPrompt.craTerminology.shortForms.royalAssent'],
    additionalInstructions: [CraTerminologyInstructions.royalAssentStatus],
  },
  {
    id: 'retenues-sur-la-paie-fr',
    language: 'fr',
    termKey: 'aiPrompt.craTerminology.terms.payrollDeductions',
    introduction: 'allowed',
    disallowedShortFormKeys: ['aiPrompt.craTerminology.shortForms.payrollDeductions'],
  },
];
