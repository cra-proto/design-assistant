import { inject, Injectable } from '@angular/core';

import { OpenRouterService } from '../../../../services/ai/openrouter.service';
import { FetchService } from '../../../../services/fetch.service';

import { getCanadaLinkContext, LinkContext } from '../../../../utilities/html/extract-content.util';

import { ToolsPromptKey } from '../../../../common/prompts/prompt.model';

import { ToolsPrompts } from '../../../../common/prompts/tools.prompts';

export interface AiVerdict {
  verdict: 'match' | 'mismatch' | 'uncertain';
  confidence: number; // 0..1
  rationale?: string;
  matchedFields?: ('h1' | 'title' | 'ogTitle' | 'metaDescription' | 'headings' | 'bodyPreview')[];
}

export type SourceKind = 'canada' | 'anchor' | 'external';

@Injectable({
  providedIn: 'root',
})
export class LinkTextCheckerService {
  private readonly fetchService = inject(FetchService);
  private readonly openRouterService = inject(OpenRouterService);

  /** Step 1: Fetch & extract link context from a Canada.ca page (H1 + intro)
   * @Returns {@link LinkContext} or null
   */
  async extractLinkContext(url: string): Promise<LinkContext | null> {
    try {
      const doc = await this.fetchService.fetchContent(url);
      return getCanadaLinkContext(doc);
    } catch {
      return null;
    }
  }

  /**
   * Step 2a: Check if link label is an exact match for the destination page content
   * @Returns {@link AiVerdict} or null
   */
  public judgeExactMatch(sourceLinkText: string, destContext: LinkContext): AiVerdict | null {
    const norm = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
    return sourceLinkText && norm(sourceLinkText) === norm(destContext.title)
      ? { verdict: 'match', confidence: 1, matchedFields: ['h1'], rationale: 'Link text exactly matches the destination h1.' }
      : null;
  }

  /**
   * Step 2: Ask the AI model whether a link label matches the destination page content
   * @Returns {@link AiVerdict} or null
   */
  public async judgeLinkText(sourceLinkText: string, destContext: LinkContext): Promise<AiVerdict | null> {
    const userPayload = {
      sourceLinkText,
      destination: {
        destContext,
      },
    };

    console.log(userPayload);
    const text = await this.openRouterService.getTextFromAI(ToolsPrompts[ToolsPromptKey.LinkText], JSON.stringify(userPayload));

    const verdict = this.toLinkTextVerdict(text);
    if (verdict) return verdict;
    else return null;
  }

  /** Step 3: Validate AI result & coerce to AiVerdict
   * @Returns {@link AiVerdict} or null
   */
  private toLinkTextVerdict(judged: unknown): AiVerdict | null {
    if (typeof judged === 'string') {
      try {
        judged = JSON.parse(judged);
      } catch {
        return null;
      }
    }
    if (!judged || typeof judged !== 'object') return null;
    const obj = judged as Record<string, unknown>;

    const verdict = obj['verdict'];
    if (verdict !== 'match' && verdict !== 'mismatch' && verdict !== 'uncertain') return null;

    let confidence = Number(obj['confidence']);
    if (!Number.isFinite(confidence)) confidence = 0;
    confidence = Math.max(0, Math.min(1, confidence));

    let matchedFields: AiVerdict['matchedFields'] | undefined;
    if (Array.isArray(obj['matchedFields'])) {
      const arr = obj['matchedFields'] as unknown[];
      const allowed = new Set(['h1', 'title', 'ogTitle', 'metaDescription', 'headings', 'bodyPreview']);
      matchedFields = arr
        .filter((x): x is NonNullable<AiVerdict['matchedFields']>[number] => {
          return typeof x === 'string' && allowed.has(x);
        })
        .slice(); // copy
    }

    const out: AiVerdict = { verdict, confidence };
    if (typeof obj['rationale'] === 'string') out.rationale = obj['rationale'];
    if (matchedFields?.length) out.matchedFields = matchedFields;
    return out;
  }
}
