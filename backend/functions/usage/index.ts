import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand, GetCommand, ScanCommand, UpdateCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";
import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import * as crypto from 'crypto';

const client = new DynamoDBClient({ region: process.env.AWS_REGION || "ca-central-1" });
const docClient = DynamoDBDocumentClient.from(client, {
    marshallOptions: { removeUndefinedValues: true }
});

const USAGE_TABLE = process.env.USAGE_TABLE_NAME || "design-assistant-usage";
const PROMPTS_TABLE = process.env.PROMPTS_TABLE_NAME || "design-assistant-prompts";

function getCorsHeaders(): Record<string, string> {
    return { 'Content-Type': 'application/json' };
}

// Track route visits
async function trackVisit(body: any): Promise<APIGatewayProxyResult> {
    const corsHeaders = getCorsHeaders();
    const { sessionId, userId, route, projectId, orgId, storageType } = body;

    if (!sessionId || !route) {
        return {
            statusCode: 400,
            headers: corsHeaders,
            body: JSON.stringify({ error: 'sessionId and route are required' })
        };
    }

    const timestamp = new Date().toISOString();

    await docClient.send(new PutCommand({
        TableName: USAGE_TABLE,
        Item: {
            pk: `visit#${sessionId}`,
            sk: timestamp,
            feature: 'visit',            
            sessionId,
            userId: userId ?? 'anonymous',
            route,
            projectId,
            orgId: orgId ?? 'DEFAULT',
            storageType,
            lastUpdated: timestamp
        }
    }));

    return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ message: 'Visit tracked successfully' })
    };
}

// Get or create a prompt version from its config
async function getOrCreatePromptVersion(promptConfig: object): Promise<number> {
    const promptHash = crypto
        .createHash('sha256')
        .update(JSON.stringify(promptConfig))
        .digest('hex')
        .substring(0, 16);

    // Check if this prompt hash already exists
    const existing = await docClient.send(new GetCommand({
        TableName: PROMPTS_TABLE,
        Key: { promptHash }
    }));

    if (existing.Item) {
        return existing.Item.version as number;
    }

    // Get current max version
    const all = await docClient.send(new ScanCommand({
        TableName: PROMPTS_TABLE,
        ProjectionExpression: '#v',
        ExpressionAttributeNames: { '#v': 'version' }
    }));

    const maxVersion = all.Items?.reduce((max, item) =>
        Math.max(max, item.version as number), 0) ?? 0;
    const newVersion = maxVersion + 1;

    // Save new prompt
    await docClient.send(new PutCommand({
        TableName: PROMPTS_TABLE,
        Item: {
            promptHash,
            version: newVersion,
            prompt: JSON.stringify(promptConfig),
            firstSeenAt: new Date().toISOString()
        }
    }));

    return newVersion;
}

// Track metadata usage
async function trackMetadata(body: any): Promise<APIGatewayProxyResult> {
    const corsHeaders = getCorsHeaders();

    const {
        isUpdate,
        projectId, pageUrl,
        orgId, storageType, repoType, userId,
        model, promptConfig, generatedAt,
        originalDescEN, originalDescFR, originalKeywordsEN, originalKeywordsFR,
        aiDescEN, aiDescFR, aiKeywordsEN, aiKeywordsFR,
        finalDescEN, finalDescFR, finalKeywordsEN, finalKeywordsFR,
        statusDescEN, statusDescFR, statusKeywordsEN, statusKeywordsFR
    } = body;

    if (!projectId || !pageUrl) {
        return {
            statusCode: 400,
            headers: corsHeaders,
            body: JSON.stringify({ error: 'projectId and pageUrl are required' })
        };
    }

    const timestamp = generatedAt ?? new Date().toISOString();

    if (isUpdate) {
        await docClient.send(new UpdateCommand({
            TableName: USAGE_TABLE,
            Key: {
                pk: `metadata#${projectId}`,
                sk: `${pageUrl}#${timestamp}`
            },
            UpdateExpression: `SET 
        orgId = :orgId,
        storageType = :storageType,
        repoType = :repoType,
        statusDescEN = :statusDescEN,
        statusDescFR = :statusDescFR,
        statusKeywordsEN = :statusKeywordsEN,
        statusKeywordsFR = :statusKeywordsFR,
        finalDescEN = :finalDescEN,
        finalDescFR = :finalDescFR,
        finalKeywordsEN = :finalKeywordsEN,
        finalKeywordsFR = :finalKeywordsFR,
        lastUpdated = :lastUpdated`,
            ExpressionAttributeValues: {
                ':orgId': orgId ?? 'DEFAULT',
                ':storageType': storageType ?? 'local',
                ':repoType': repoType ?? 'github',
                ':statusDescEN': statusDescEN,
                ':statusDescFR': statusDescFR,
                ':statusKeywordsEN': statusKeywordsEN,
                ':statusKeywordsFR': statusKeywordsFR,
                ':finalDescEN': finalDescEN,
                ':finalDescFR': finalDescFR,
                ':finalKeywordsEN': finalKeywordsEN,
                ':finalKeywordsFR': finalKeywordsFR,
                ':lastUpdated': new Date().toISOString()
            }
        }));
    } else {
        const promptVersion = promptConfig
            ? await getOrCreatePromptVersion(promptConfig)
            : null;

        await docClient.send(new PutCommand({
            TableName: USAGE_TABLE,
            Item: {
                pk: `metadata#${projectId}`,
                sk: `${pageUrl}#${timestamp}`,
                feature: 'metadata',
                projectId,
                orgId: orgId ?? 'DEFAULT',
                storageType: storageType ?? 'local',
                repoType: repoType ?? 'github',
                userId: userId ?? 'anonymous',
                pageUrl,
                model,
                promptVersion,
                originalDescEN, originalDescFR,
                originalKeywordsEN, originalKeywordsFR,
                aiDescEN, aiDescFR,
                aiKeywordsEN, aiKeywordsFR,
                finalDescEN, finalDescFR,
                finalKeywordsEN, finalKeywordsFR,
                statusDescEN, statusDescFR,
                statusKeywordsEN, statusKeywordsFR,
                lastUpdated: new Date().toISOString()
            }
        }));
    }

    return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ message: 'Usage tracked successfully', projectId })
    };
}

// Track export usage
async function trackExport(body: any): Promise<APIGatewayProxyResult> {
    const corsHeaders = getCorsHeaders();

    const {
        projectId,
        orgId, storageType, repoType, userId,
        repo, exportTarget, exportLanguage,
        pageCountEN, pageCountFR
    } = body;

    if (!projectId || !repo) {
        return {
            statusCode: 400,
            headers: corsHeaders,
            body: JSON.stringify({ error: 'projectId and repo are required' })
        };
    }

    const timestamp = new Date().toISOString();

    await docClient.send(new PutCommand({
        TableName: USAGE_TABLE,
        Item: {
            pk: `export#${projectId}`,
            sk: timestamp,
            feature: 'export',
            projectId,
            orgId: orgId ?? 'DEFAULT',
            storageType: storageType ?? 'local',
            repoType: repoType ?? 'github',
            userId: userId ?? 'anonymous',
            repo,
            exportTarget,
            pageCountEN: pageCountEN ?? 0,
            pageCountFR: pageCountFR ?? 0,
            lastUpdated: timestamp
        }
    }));

    return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ message: 'Export tracked successfully' })
    };
}

// Scan all pages of the usage table
async function scanUsageTable(filter: object = {}, from?: string, to?: string): Promise<any[]> {
    const items: any[] = [];
    let lastKey: Record<string, any> | undefined;
    do {
        const result = await docClient.send(new ScanCommand({
            TableName: USAGE_TABLE,
            ...filter,
            ExclusiveStartKey: lastKey
        }));
        items.push(...(result.Items ?? []));
        lastKey = result.LastEvaluatedKey;
    } while (lastKey);
    return items.filter(i => {
        const created = i.sk.split('#').pop();
        return (!from || created >= from) && (!to || created < to);
    });
}

async function getUsageStats(from?: string, to?: string): Promise<APIGatewayProxyResult> {
    const corsHeaders = getCorsHeaders();

    const items = await scanUsageTable({}, from, to);

    // Users
    const uniqueUsersTotal = new Set(items.map(i => i.userId)).size;
    const uniqueUsersGitHub = new Set(items.filter(i => !i.userId?.startsWith('user_')).map(i => i.userId)).size;
    const uniqueUsersAnonymous = new Set(items.filter(i => i.userId?.startsWith('user_')).map(i => i.userId)).size;

    // Projects
    const uniqueProjects = new Set(items.filter(i => i.projectId).map(i => i.projectId)).size;
    const localProjects = new Set(items.filter(i => i.projectId && i.storageType === 'local').map(i => i.projectId)).size;
    const cloudProjects = new Set(items.filter(i => i.projectId && i.storageType === 'cloud').map(i => i.projectId)).size;

    // URLs with AI assisted edits
    const uniqueUrls = new Set(items.filter(i => i.pageUrl).map(i => i.pageUrl)).size;
    const enUrls = new Set(items.filter(i => i.pageUrl?.includes('/en/')).map(i => i.pageUrl)).size;
    const frUrls = new Set(items.filter(i => i.pageUrl?.includes('/fr/')).map(i => i.pageUrl)).size;

    // Generations by feature
    const totalGenerations = items.filter(i => i.pk?.startsWith('metadata#') || i.pk?.startsWith('page#')).length;
    const metadataGenerations = items.filter(i => i.pk?.startsWith('metadata#')).length;
    const pageGenerations = items.filter(i => i.pk?.startsWith('page#')).length;

    // GitHub exports (repoType is 'github' or undefined for old data)
    const githubExportItems = items.filter(i => i.pk?.startsWith('export#') && i.repoType !== 'local');
    const exportCountGit = githubExportItems.length;
    const enPageCountGit = githubExportItems.reduce((sum, i) => sum + (i.pageCountEN ?? 0), 0);
    const frPageCountGit = githubExportItems.reduce((sum, i) => sum + (i.pageCountFR ?? 0), 0);

    // GitHub Repos
    const uniqueReposGit = new Set(githubExportItems.filter(i => i.repo).map(i => i.repo)).size;
    const prototypeReposGit = new Set(githubExportItems.filter(i => i.exportTarget === 'prototype' && i.repo).map(i => i.repo)).size;
    const baselineReposGit = new Set(githubExportItems.filter(i => i.exportTarget === 'baseline' && i.repo).map(i => i.repo)).size;

    // Local exports
    const localExportItems = items.filter(i => i.pk?.startsWith('export#') && i.repoType === 'local');
    const exportCountLocal = localExportItems.length;
    const enPageCountLocal = localExportItems.reduce((sum, i) => sum + (i.pageCountEN ?? 0), 0);
    const frPageCountLocal = localExportItems.reduce((sum, i) => sum + (i.pageCountFR ?? 0), 0);

    // Local Repos
    const uniqueReposLocal = new Set(localExportItems.filter(i => i.repo).map(i => i.repo)).size;
    const prototypeReposLocal = new Set(localExportItems.filter(i => i.exportTarget === 'prototype' && i.repo).map(i => i.repo)).size;
    const baselineReposLocal = new Set(localExportItems.filter(i => i.exportTarget === 'baseline' && i.repo).map(i => i.repo)).size;

    // Orgs
    const uniqueOrgCount = new Set(items.map(i => i.orgId)).size;

    return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({
            uniqueUsersTotal,
            uniqueUsersGitHub,
            uniqueUsersAnonymous,
            uniqueProjects,
            localProjects,
            cloudProjects,
            uniqueUrls,
            enUrls,
            frUrls,
            totalGenerations,
            metadataGenerations,
            pageGenerations,
            exportCountGit,
            enPageCountGit,
            frPageCountGit,
            uniqueReposGit,
            prototypeReposGit,
            baselineReposGit,
            exportCountLocal,
            enPageCountLocal,
            frPageCountLocal,
            uniqueReposLocal,
            prototypeReposLocal,
            baselineReposLocal,
            uniqueOrgCount,
        })
    };
}

async function getFeatureItems(feature: string, from?: string, to?: string): Promise<APIGatewayProxyResult> {
    const corsHeaders = getCorsHeaders();

    const items = await scanUsageTable({
        FilterExpression: 'feature = :feature',
        ExpressionAttributeValues: { ':feature': feature }
    }, from, to);

    return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ items: items ?? [] })
    };
}

async function updateUserId(body: any): Promise<APIGatewayProxyResult> {
    const corsHeaders = getCorsHeaders();
    const { tempUserId, githubUserId } = body;

    if (!tempUserId || !githubUserId) {
        return {
            statusCode: 400,
            headers: corsHeaders,
            body: JSON.stringify({ error: 'tempUserId and githubUserId are required' })
        };
    }

    // Scan for all records with tempUserId
    const items = await scanUsageTable({
        FilterExpression: 'userId = :tempUserId',
        ExpressionAttributeValues: { ':tempUserId': tempUserId }
    });

    if (items.length === 0) {
        return {
            statusCode: 200,
            headers: corsHeaders,
            body: JSON.stringify({ message: 'No records found for this user', updated: 0 })
        };
    }

    // Update each matching record
    await Promise.all(items.map(item =>
        docClient.send(new UpdateCommand({
            TableName: USAGE_TABLE,
            Key: { pk: item.pk, sk: item.sk },
            UpdateExpression: 'SET userId = :githubUserId',
            ExpressionAttributeValues: { ':githubUserId': githubUserId }
        }))
    ));

    return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ message: 'User ID updated successfully', updated: items.length })
    };
}

/** For deleting test data from specific users */
async function deleteUserRecords(body: any): Promise<APIGatewayProxyResult> {
    const corsHeaders = getCorsHeaders();
    const { userId } = body;

    if (!userId) {
        return {
            statusCode: 400,
            headers: corsHeaders,
            body: JSON.stringify({ error: 'userId is required' })
        };
    }

    // Scan for all records belonging to this user
    const items = await scanUsageTable({
        FilterExpression: 'userId = :userId',
        ExpressionAttributeValues: { ':userId': userId }
    });

    if (items.length === 0) {
        return {
            statusCode: 200,
            headers: corsHeaders,
            body: JSON.stringify({ message: 'No records found for this user', deleted: 0 })
        };
    }

    await Promise.all(items.map(item =>
        docClient.send(new DeleteCommand({
            TableName: USAGE_TABLE,
            Key: { pk: item.pk, sk: item.sk }
        }))
    ));

    return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ message: 'User records deleted successfully', deleted: items.length })
    };
}

export const handler = async (event: any): Promise<APIGatewayProxyResult> => {
    const corsHeaders = getCorsHeaders();
    const httpMethod = event.requestContext?.http?.method || event.httpMethod;

    if (httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers: corsHeaders, body: '' };
    }

    if (httpMethod === 'GET') {
        const feature = event.queryStringParameters?.feature;
        const from = event.queryStringParameters?.from;
        const to = event.queryStringParameters?.to;
        if (feature) {
            return getFeatureItems(feature, from, to);
        }
        return getUsageStats(from, to);
    }

    if (httpMethod !== 'POST') {
        return { statusCode: 405, headers: corsHeaders, body: JSON.stringify({ error: 'Method not allowed' }) };
    }

    try {
        let bodyText = event.body;
        if (event.isBase64Encoded && bodyText) {
            bodyText = Buffer.from(bodyText, 'base64').toString('utf-8');
        }
        const body = JSON.parse(bodyText || '{}');
        const feature = body.feature;

        switch (feature) {
            case 'update-user':
                return await updateUserId(body);
            case 'delete-user':
                return await deleteUserRecords(body);
            case 'visit':
                return await trackVisit(body);
            case 'metadata':
                return await trackMetadata(body);
            case 'export':
                return await trackExport(body);
            default:
                return {
                    statusCode: 400,
                    headers: corsHeaders,
                    body: JSON.stringify({ error: `Unknown feature: ${feature}` })
                };
        }
    } catch (error) {
        console.error('Usage tracking error:', error);
        return {
            statusCode: 500,
            headers: corsHeaders,
            body: JSON.stringify({ error: 'Failed to track usage' })
        };
    }
};

