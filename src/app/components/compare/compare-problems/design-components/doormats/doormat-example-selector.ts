import { DoormatRewriteExample, DoormatRewriteExampleItem, DoormatRewriteExampleLanguage } from '../../../../../common/prompts/doormat-rewrite.examples';

export type DoormatExampleFormat = 'final-only' | 'before-after';

interface MatchedItem {
  example: DoormatRewriteExample;
  item: DoormatRewriteExampleItem;
}

const MAX_MATCHED_ITEMS = 2;
const MAX_TOTAL_ITEMS = 3;

export function selectDoormatExamples(
  examples: DoormatRewriteExample[],
  language: DoormatRewriteExampleLanguage,
  issueIds: string[],
  format: DoormatExampleFormat,
): Record<string, unknown>[] {
  const selectedIssueIds = new Set(issueIds.filter(Boolean));
  if (!selectedIssueIds.size) return [];

  const matched: MatchedItem[] = [];
  for (const example of examples) {
    for (const item of getItems(example, language)) {
      if (!item.issueTags?.some((tag) => selectedIssueIds.has(tag))) continue;
      matched.push({ example, item });
      if (matched.length === MAX_MATCHED_ITEMS) break;
    }
    if (matched.length === MAX_MATCHED_ITEMS) break;
  }
  if (!matched.length) return [];

  const selected = [...matched];
  const context = findContextItem(matched, language);
  if (context && selected.length < MAX_TOTAL_ITEMS) selected.push(context);

  const grouped = new Map<DoormatRewriteExample, DoormatRewriteExampleItem[]>();
  for (const selection of selected) {
    const items = grouped.get(selection.example) ?? [];
    if (!items.includes(selection.item)) items.push(selection.item);
    grouped.set(selection.example, items);
  }

  return Array.from(grouped, ([example, items]) => ({
    id: example.id,
    pageTopic: example.pageTopic,
    selectedLanguage: language,
    items: items.map((item) => formatItem(item, format)),
  }));
}

function findContextItem(matched: MatchedItem[], language: DoormatRewriteExampleLanguage): MatchedItem | null {
  for (const selection of matched) {
    const items = getItems(selection.example, language);
    for (const position of selection.item.contextPositions ?? []) {
      const item = items.find((candidate) => candidate.position === position);
      if (item && !matched.some((entry) => entry.item === item)) return { example: selection.example, item };
    }
  }
  for (const selection of matched) {
    const item = getItems(selection.example, language).find((candidate) => candidate.changeType === 'unchanged' && !matched.some((entry) => entry.item === candidate));
    if (item) return { example: selection.example, item };
  }
  return null;
}

function getItems(example: DoormatRewriteExample, language: DoormatRewriteExampleLanguage): DoormatRewriteExampleItem[] {
  return example.sets?.[language]?.items ?? [];
}

function formatItem(item: DoormatRewriteExampleItem, format: DoormatExampleFormat): Record<string, unknown> {
  const value =
    format === 'final-only'
      ? { position: item.position, linkText: item.linkText, description: item.after }
      : {
          position: item.position,
          linkText: item.linkText,
          before: item.before,
          after: item.after,
          issueTags: item.issueTags,
          changeType: item.changeType,
          reason: item.reason,
          destinationEvidence: item.destinationEvidence,
        };
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined));
}
