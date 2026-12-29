export type AiFreeModelOptions = (typeof AI_FREE_MODELS)[number];
export type AiPaidModelOptions = (typeof AI_PAID_MODELS)[number]['value'];

export type PriceTier = '$' | '$$' | '$$$' | '$$$$';

export const AI_FREE_MODELS = ['nvidia/nemotron-3-ultra-550b-a55b:free', 'openrouter/free', 'nvidia/nemotron-3.5-lightning:free', 'nvidia/nemotron-3.5-super-vl:free'] as const;

export const AI_DEFAULT_MODEL = 'google/gemini-3.1-flash-lite' satisfies AiFreeModelOptions | AiPaidModelOptions;
export const AI_ALERT_TRANSLATION_MODEL = 'openrouter/free' satisfies AiFreeModelOptions;

export const AI_PAID_MODELS = [
  { value: 'openai/gpt-oss-20b', price: '$' },
  { value: 'google/gemini-3.1-flash-lite', price: '$$' },
  { value: '~deepseek/deepseek-flash-latest', price: '$$' },
  { value: 'openai/gpt-6-luna-pro', price: '$$' },
  { value: 'openai/gpt-5-mini', price: '$$' },
  { value: '~openai/gpt-mini-latest', price: '$$$' },
  { value: 'openrouter/auto', price: '$$$$' },
] as const satisfies { value: string; price: PriceTier }[];
