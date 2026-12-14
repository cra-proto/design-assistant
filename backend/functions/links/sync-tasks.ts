import { ScanCommand, ScanCommandInput } from '@aws-sdk/lib-dynamodb';
import { extractUrls, fetchAllRecords, getAirtableCredentials } from './airtable';
import { batchWrite, db, langOf, normalizePath, PAGES, TASKS } from './shared';

// Abort instead of mass-deleting if a wonky Airtable response would remove more than this ratio of items
const MAX_REMOVE_RATIO = Number(process.env.MAX_REMOVE_RATIO ?? 0.1);

type Item = Record<string, string | number | undefined>;

async function scanAll(input: ScanCommandInput): Promise<Record<string, any>[]> {
  const items: Record<string, any>[] = [];
  let key: Record<string, any> | undefined;
  do {
    const res = await db.send(new ScanCommand({ ...input, ExclusiveStartKey: key }));
    items.push(...(res.Items ?? []));
    key = res.LastEvaluatedKey;
  } while (key);
  return items;
}

const itemKey = (i: Item) => `${i.pk}|${i.sk}`;

/** Attribute-order-independent comparison, ignoring undefined (which isn't stored) */
const canonical = (i: Item) =>
  JSON.stringify(
    Object.entries(i)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

export const handler = async () => {
  const records = await fetchAllRecords(await getAirtableCredentials());
  if (!records.length) throw new Error('Airtable returned no records; aborting');

  const published = new Map(
    (
      await scanAll({
        TableName: PAGES,
        ProjectionExpression: '#p, lang, pairPath, h1, doubleH1',
        FilterExpression: '#s = :pub',
        ExpressionAttributeNames: { '#p': 'path', '#s': 'status' },
        ExpressionAttributeValues: { ':pub': 'published' },
      })
    ).map((p) => [p.path as string, p]),
  );

  // Desired state: one META item per task, one PAGE item per published page in the task
  const desired = new Map<string, Item>();
  let unrecognized = 0;
  for (const { fields } of records) {
    const id = fields['Unique ID'];
    const nameEN = fields.Task?.trim();
    if (id === undefined || !nameEN) continue;

    const taskId = String(id);
    const nameFR = fields['Task FR']?.trim() ?? '';
    const pk = `TASK#${taskId}`;

    const paths = new Set<string>();
    for (const url of [...extractUrls(fields['Main URL']), ...extractUrls(fields['Url (from Pages)'])]) {
      const path = normalizePath(url);
      if (!path) unrecognized++;
      else if (published.has(path)) paths.add(path);
    }

    let countEN = 0;
    let countFR = 0;
    for (const path of paths) {
      const page = published.get(path)!;
      const lang = (page.lang as string | undefined) ?? langOf(path);
      if (lang === 'en') countEN++;
      else if (lang === 'fr') countFR++;

      const item: Item = {
        pk, sk: `PAGE#${path}`, taskId, path, lang,
        pairPath: page.pairPath, h1: page.h1, doubleH1: page.doubleH1, nameEN, nameFR,
      };
      desired.set(itemKey(item), item);
    }

    const meta: Item = { pk, sk: 'META', listPk: 'TASK', taskId, nameEN, nameFR, countEN, countFR };
    desired.set(itemKey(meta), meta);
  }

  // Only write the difference against what's stored
  const existing = new Map((await scanAll({ TableName: TASKS })).map((i) => [itemKey(i), i as Item]));
  const toDelete = [...existing.keys()].filter((k) => !desired.has(k));
  if (existing.size && toDelete.length > existing.size * MAX_REMOVE_RATIO) {
    throw new Error(`Refusing to delete ${toDelete.length} of ${existing.size} task items`);
  }
  const toPut = [...desired]
    .filter(([k, item]) => {
      const old = existing.get(k);
      return !old || canonical(old) !== canonical(item);
    })
    .map(([, item]) => item);

  await batchWrite(TASKS, [
    ...toPut.map((Item) => ({ PutRequest: { Item } })),
    ...toDelete.map((k) => {
      const { pk, sk } = existing.get(k)!;
      return { DeleteRequest: { Key: { pk, sk } } };
    }),
  ]);

  return { records: records.length, items: desired.size, put: toPut.length, deleted: toDelete.length, unrecognized };
};