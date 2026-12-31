import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';

import { firstValueFrom, Observable } from 'rxjs';

import { UserSettingsService } from './user-settings.service';

import { MetadataReview } from '../common/data.model';

import { environment } from '../../environments/environment';

export interface UsageStats {
  uniqueUsersTotal: number;
  uniqueUsersGitHub: number;
  uniqueUsersAnonymous: number;

  totalGenerations: number;
  metadataGenerations: number;
  pageGenerations: number;

  uniqueProjects: number;
  localProjects: number;
  cloudProjects: number;

  uniqueUrls: number;
  enUrls: number;
  frUrls: number;

  exportCountGit: number;
  enPageCountGit: number;
  frPageCountGit: number;

  uniqueReposGit: number;
  prototypeReposGit: number;
  baselineReposGit: number;

  exportCountLocal: number;
  enPageCountLocal: number;
  frPageCountLocal: number;

  uniqueReposLocal: number;
  prototypeReposLocal: number;
  baselineReposLocal: number;

  uniqueOrgCount: number;
}

export interface UsageRecord {
  pk: string;
  sk: string;
  feature: string;
  projectId: string;
  org: string;
  userId: string;
  pageUrl: string;
  model: string;
  promptType?: string;
  promptVersion: number;
  generatedAt: string;
  statusDescEN: string;
  statusDescFR: string;
  statusKeywordsEN: string;
  statusKeywordsFR: string;
  lastUpdated: string;
}

export interface VisitRecord {
  sk: string;
  sessionId: string;
  userId: string;
  route: string;
}

export interface RouteStats {
  route: string;
  visits: number;
  sessions: number;
  users: number;
  reach: number; // 0 to 1
  sessionsPerUser: number;
  visitsPerSession: number;
}

@Injectable({ providedIn: 'root' })
export class UsageService {
  private http = inject(HttpClient);
  private settingsService = inject(UserSettingsService);

  private readonly apiUrl = environment.usageFunctionUrl;
  private readonly sessionId = this.getSessionId();

  /** One session per browser tab, kept on refresh */
  private getSessionId(): string {
    let id = sessionStorage.getItem('usageSessionId');
    if (!id) {
      id = crypto.randomUUID();
      sessionStorage.setItem('usageSessionId', id);
    }
    return id;
  }

  /** Track route visits */
  async trackVisit(route: string, projectId?: string, orgId?: string, storageType?: string): Promise<void> {
    if (!environment.production) return;
    try {
      await firstValueFrom(
        this.http.post(this.apiUrl, {
          feature: 'visit',
          projectId,
          orgId,
          storageType,
          sessionId: this.sessionId,
          userId: this.settingsService.userId(),
          route,
        }),
      );
    } catch (error) {
      console.warn('Visit tracking failed silently:', error);
    }
  }

  /** Track acceptance of generated metadata */
  async trackMetadata(
    projectId: string,
    orgId: string,
    storageType: string,
    pageUrl: string,
    originalDescEN: string | undefined,
    originalDescFR: string | undefined,
    originalKeywordsEN: string[] | undefined,
    originalKeywordsFR: string[] | undefined,
    review: MetadataReview,
    promptConfig: object,
    isUpdate = false,
  ): Promise<void> {
    try {
      await firstValueFrom(
        this.http.post(this.apiUrl, {
          isUpdate,
          feature: 'metadata',
          projectId,
          orgId,
          storageType,
          userId: this.settingsService.userId(),
          pageUrl,
          model: review.model,
          promptConfig,
          generatedAt: new Date(review.generatedAt).toISOString(),
          originalDescEN,
          originalDescFR,
          originalKeywordsEN,
          originalKeywordsFR,
          aiDescEN: review.en.description.ai,
          aiDescFR: review.fr.description.ai,
          aiKeywordsEN: review.en.keywords.ai,
          aiKeywordsFR: review.fr.keywords.ai,
          finalDescEN: review.en.description.edited ?? review.en.description.ai,
          finalDescFR: review.fr.description.edited ?? review.fr.description.ai,
          finalKeywordsEN: review.en.keywords.edited ?? review.en.keywords.ai,
          finalKeywordsFR: review.fr.keywords.edited ?? review.fr.keywords.ai,
          statusDescEN: review.en.description.status,
          statusDescFR: review.fr.description.status,
          statusKeywordsEN: review.en.keywords.status,
          statusKeywordsFR: review.fr.keywords.status,
        }),
      );
    } catch (error) {
      console.warn('Usage tracking failed silently:', error);
    }
  }

  /** Track GitHub and Local file exports */
  async trackExport(projectId: string, orgId: string, storageType: string, repoType: string, repo: string, exportTarget: string, pageCountEN: number, pageCountFR: number): Promise<void> {
    try {
      await firstValueFrom(
        this.http.post(this.apiUrl, {
          feature: 'export',
          projectId,
          orgId,
          storageType,
          repoType,
          userId: this.settingsService.userId(),
          repo,
          exportTarget,
          pageCountEN,
          pageCountFR,
        }),
      );
    } catch (error) {
      console.warn('Export tracking failed silently:', error);
    }
  }

  /** Get global stats */
  async loadGlobal(from = '', to = ''): Promise<UsageStats> {
    return await firstValueFrom(this.http.get<UsageStats>(`${this.apiUrl}?from=${from}&to=${to}`));
  }

  /** Get feature stats */
  async loadFeature(feature: string, from = '', to = ''): Promise<UsageRecord[]> {
    const result = await firstValueFrom(this.http.get<{ items: UsageRecord[] }>(`${this.apiUrl}?feature=${feature}&from=${from}&to=${to}`));
    return result.items;
  }

  /** Get visit stats per route */
  async loadVisitStats(from = '', to = ''): Promise<RouteStats[]> {
    const result = await firstValueFrom(this.http.get<{ items: VisitRecord[] }>(`${this.apiUrl}?feature=visit&from=${from}&to=${to}`));
    const totalUsers = new Set(result.items.map((i) => i.userId)).size;
    const routes = [...new Set(result.items.map((i) => i.route))];

    return routes
      .map((route) => {
        const visits = result.items.filter((i) => i.route === route);
        const sessions = new Set(visits.map((i) => i.sessionId)).size;
        const users = new Set(visits.map((i) => i.userId)).size;
        return { route, visits: visits.length, sessions, users, reach: users / totalUsers, sessionsPerUser: sessions / users, visitsPerSession: visits.length / sessions };
      })
      .sort((a, b) => b.users - a.users);
  }

  /** Update temporary userID's with GitHub userID's when user logs in */
  async updateUserId(tempUserId: string, githubUserId: string): Promise<void> {
    try {
      await firstValueFrom(
        this.http.post(this.apiUrl, {
          feature: 'update-user',
          tempUserId,
          githubUserId,
        }),
      );
    } catch (error) {
      console.warn('User ID update failed silently:', error);
    }
  }

  /** Delete records for a specific user (intended for deleting AIDA developer records) */
  deleteUserRecords(userId: string): Observable<{ message: string; deleted: number }> {
    return this.http.post<{ message: string; deleted: number }>(this.apiUrl, { feature: 'delete-user', userId });
  }
}
