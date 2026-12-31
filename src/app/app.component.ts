import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, effect, inject, OnInit } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, NavigationEnd, Router, RouterModule, RouterOutlet } from '@angular/router';

import { distinctUntilChanged, filter, map } from 'rxjs';

import { PrimeNG } from 'primeng/config';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { ToastModule } from 'primeng/toast';

import { BreadcrumbComponent } from './template/breadcrumb/breadcrumb.component';
import { FooterComponent } from './template/footer/footer.component';
import { HeaderComponent } from './template/header/header.component';
import { SidebarComponent } from './template/sidebar/sidebar.component';

import { CollaboratorService } from './services/github/collaborator.service';
import { SignInService } from './services/github/sign-in.service';
import { ProjectStateService } from './services/project-state.service';
import { CloudStorageService } from './services/storage/cloud-storage.service';
import { ProjectStorageService } from './services/storage/project-storage.service';
import { UsageService } from './services/usage.service';
import { UserSettingsService } from './services/user-settings.service';

import { CustomTitleStrategy } from './common/core/custom-title-strategy';

@Component({
  selector: 'aida-root',
  imports: [CommonModule, RouterModule, RouterOutlet, ConfirmDialogModule, ToastModule, BreadcrumbComponent, FooterComponent, HeaderComponent, SidebarComponent],
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent implements OnInit {
  CustomTitle = inject(CustomTitleStrategy);
  titleService = inject(Title);
  private primeng = inject(PrimeNG);
  router = inject(Router);
  route = inject(ActivatedRoute);
  private projectStorageService = inject(ProjectStorageService);
  private cloudStorageService = inject(CloudStorageService);
  private projectState = inject(ProjectStateService);
  private readonly signInService = inject(SignInService);
  private collaboratorService = inject(CollaboratorService);
  private settingsService = inject(UserSettingsService);
  private usageService = inject(UsageService);

  constructor() {
    // Auto-add current user as collaborator when they sign in
    effect(() => {
      const user = this.signInService.user();
      if (user) {
        const tempUserId = this.settingsService.userId();
        this.settingsService.setUserId(user.id.toString());
        if (tempUserId.startsWith('user_')) {
          this.usageService.updateUserId(tempUserId, user.id.toString());
        }
        this.collaboratorService.addCurrentUserToLocalProjects(user).then((updatedKeys) => {
          const active = this.projectStorageService.getActiveProject('session');
          if (!active || !updatedKeys.includes(active.key)) return;
          const updated = this.collaboratorService.addCollaborators(this.projectState.getProject(), [user]);
          this.projectState.setProject(updated, 'update');
        });
      }
    });
    // Track route visits
    this.router.events
      .pipe(
        filter((e) => e instanceof NavigationEnd),
        map((e) => e.urlAfterRedirects.split(/[?#]/)[0]),
        distinctUntilChanged(),
      )
      .subscribe((route) => {
        const active = this.projectStorageService.getActiveProject('session');
        this.usageService.trackVisit(route, active?.key, this.settingsService.org() ?? 'DEFAULT', active?.storageType);
      });
  }

  async ngOnInit(): Promise<void> {
    this.primeng.ripple.set(true);

    // Update settings from url parameter (if present) then remove the param
    this.route.queryParams.subscribe((params) => {
      const allParams = { ...params };

      // Handle org parameter
      if (params['org'] !== undefined) {
        this.handleStorageParam('myOrg', params['org']);
        this.settingsService.org.set(params['org'].toUpperCase());
        delete allParams['org'];
        this.cloudStorageService.loadProjects();
      }

      // Handle toolbox parameter
      if (params['toolbox'] !== undefined) {
        this.handleStorageParam('myToolbox', params['toolbox']);
        this.settingsService.toolbox.set(params['toolbox'].toUpperCase());
        delete allParams['toolbox'];
        this.settingsService.toolbox.set(localStorage.getItem('myToolbox'));
      }

      // Remove processed parameters
      if (Object.keys(params).length !== Object.keys(allParams).length) {
        this.router.navigate([], {
          queryParams: allParams,
          replaceUrl: true,
        });
      }
    });

    await this.loadProject(); // Loads previously active project
  }

  // Saves/Removes param from local storage
  private handleStorageParam(key: string, value: string): void {
    if (value === '' || value.trim() === '') {
      localStorage.removeItem(key);
    } else {
      const cleanValue = value.replace(/^["']|["']$/g, '').toUpperCase();
      localStorage.setItem(key, cleanValue);
    }
  }

  // Load previously active project
  async loadProject() {
    const active = this.projectStorageService.getActiveProject('session');
    if (!active) return;
    console.log(`Attempting to load active project: ${active.key} from ${active.storageType}`);
    try {
      const project = await this.projectStorageService.loadProject(active.key, active.storageType);
      if (project) {
        await this.projectState.setProject(project, 'load'); // Update the project state
        console.log(`Project loaded successfully: ${active.key}`);
      } else {
        console.error(`Failed to load project: ${active.key}`); // Show error message
        this.projectStorageService.clearActiveProject();
      }
    } catch (error) {
      console.error(`Error loading active project: ${active.key}`, error);
      this.projectStorageService.clearActiveProject();
    }
  }
}
