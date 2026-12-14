import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

interface AirtableSecret {
  token: string;
  baseId: string;
  tableId: string;
}

export interface AirtableRecord {
  id: string;
  fields: {
    'Unique ID'?: number;
    Task?: string;
    'Task FR'?: string;
    'Main URL'?: string;
    'Url (from Pages)'?: string[];
  };
}

const secrets = new SecretsManagerClient({});
const SECRET_NAME = process.env.SECRET_NAME ?? 'prod/design-assistant/api-keys';

export async function getAirtableCredentials(): Promise<AirtableSecret> {
  const res = await secrets.send(new GetSecretValueCommand({ SecretId: SECRET_NAME }));
  if (!res.SecretString) throw new Error('Secret not found');
  return (JSON.parse(res.SecretString) as { airtable: AirtableSecret }).airtable;
}

/** Every record in the table, following Airtable's pagination */
export async function fetchAllRecords({ token, baseId, tableId }: AirtableSecret): Promise<AirtableRecord[]> {
  const records: AirtableRecord[] = [];
  let offset: string | undefined;
  do {
    const url = new URL(`https://api.airtable.com/v0/${baseId}/${tableId}`);
    if (offset) url.searchParams.set('offset', offset);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Airtable ${res.status}: ${await res.text()}`);
    const page = (await res.json()) as { records: AirtableRecord[]; offset?: string };
    records.push(...page.records);
    offset = page.offset;
  } while (offset);
  return records;
}

/** URLs from a comma-separated string or an array */
export function extractUrls(source?: string | string[]): string[] {
  const list = Array.isArray(source) ? source : (source ?? '').split(',');
  return list.map((u) => u.trim()).filter(Boolean);
}