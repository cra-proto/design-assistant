import { Injectable } from '@angular/core';

import { getPromptTaskText } from '../../common/prompts/_prompt.util';

import { PromptConfig, RubricKey } from '../../common/prompts/_prompt.enum';

import { OutputFragment, RoleFragment, RubricFragment } from '../../common/prompts/shared.prompts';

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

@Injectable({ providedIn: 'root' })
export class AiPromptService {
  composeMessages(config: PromptConfig, content: string): ChatMessage[] {
    return [
      { role: 'system', content: this.composePrompt(config) },
      { role: 'user', content },
    ];
  }

  composePrompt(config: PromptConfig): string {
    const task = getPromptTaskText(config.task);
    const parts = [
      config.role ? `### Role\n${RoleFragment[config.role]}` : null,
      task ? `### Task\n${task}` : null,
      this.formatRubric(config.rubric),
      config.output ? `### Output requirements\n${OutputFragment[config.output]}` : null,
      config.jsonSchema ? `### JSON schema\n${config.jsonSchema}` : null,
    ].filter((p) => p);
    return parts.join('\n\n');
  }

  private formatRubric(rubricKeys: RubricKey[]): string | null {
    if (!rubricKeys?.length) return null;
    const criteria = rubricKeys.flatMap((key) => RubricFragment[key]);
    return `### Quality criteria\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}`;
  }
}
