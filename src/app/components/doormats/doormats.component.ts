import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';

import { marker } from '@colsen1991/ngx-translate-extract-marker';
import { TranslatePipe } from '@ngx-translate/core';

import { DialogMode, MenuProjectComponent } from '../menu-project/menu-project.component';

import { MailtoService } from '../../services/mailto.service';
import { StyleCardService } from '../../services/style-card.service';
import { UserSettingsService } from '../../services/user-settings.service';

import { AidaLinks } from '../../common/aidaLinks.config';

import { environment } from '../../../environments/environment';

export interface DoormatItem {
  path?: string;
  titleKey: string;
  descriptionKey: string;
  icon?: string;
  notOutlined?: boolean;
  function?: string;
  isExternal?: boolean;
  hideInProd?: boolean;
}

// Complete doormat list (so we only have to maintain 1 source)
export const DOORMATS = {
  //Top level paths
  newProject: { path: AidaLinks.NewProject, titleKey: 'project._nav.new', descriptionKey: 'project.new.description', icon: 'add' },
  switchProject: { path: AidaLinks.AllProjects, titleKey: 'switch._title', descriptionKey: 'switch.description', icon: 'folder_open' },
  //Active project
  dashboard: { path: AidaLinks.ProjectDashboard, titleKey: 'dashboard._title', descriptionKey: 'dashboard.description', icon: 'view_quilt' },
  search: { path: undefined, titleKey: 'search._nav', descriptionKey: 'search.description', icon: 'manage_search', hideInProd: true },
  problems: { path: undefined, titleKey: 'problems._nav', descriptionKey: 'problems.project.description', icon: 'troubleshoot', hideInProd: true },
  iaDiagram: { path: AidaLinks.ProjectDiagram, titleKey: 'iaDiagram._title', descriptionKey: 'iaDiagram.description', icon: 'lan' },
  inventory: { path: AidaLinks.ProjectInventory, titleKey: 'inventory._title', descriptionKey: 'inventory.description', icon: 'checklist_rtl' },
  metadata: { path: AidaLinks.ProjectMetadata, titleKey: 'metadata._nav', descriptionKey: 'metadata.description', icon: 'source' },
  tasks: { path: AidaLinks.ProjectTasks, titleKey: 'tasks._nav', descriptionKey: 'tasks.description', icon: 'task', hideInProd: true },
  exportPages: { path: AidaLinks.ProjectExport, titleKey: 'exportPages._title', descriptionKey: 'exportPages.description', icon: 'drive_folder_upload' },
  editPages: { path: AidaLinks.ProjectEdit, titleKey: 'editPages._title', descriptionKey: 'editPages.description', icon: 'auto_fix_high' },
  compare: { path: AidaLinks.ProjectCompare, titleKey: 'compare._title', descriptionKey: 'compare.description', icon: 'library_books' },
  languages: { path: AidaLinks.ProjectLanguages, titleKey: 'languages._title', descriptionKey: 'languages.description', icon: 'language' },
  //Page Settings
  setupProject: { path: AidaLinks.ProjectSettings, titleKey: 'project._nav.edit', descriptionKey: 'project.edit.description', icon: 'settings' },
  addPages: { path: AidaLinks.ProjectAdd, titleKey: 'findPages._title', descriptionKey: 'addPages.description', icon: 'note_add' },
  //Popup Settings
  popSetupProject: { path: AidaLinks.ProjectSettings, titleKey: 'project.setup._title', descriptionKey: 'project.setup.description', icon: 'settings' },
  popSetupRepo: { path: AidaLinks.ProjectSettings, titleKey: 'project.repo._title', descriptionKey: 'project.repo.description', icon: 'folder_zip' },
  popAddCollabs: { path: AidaLinks.ProjectSettings, titleKey: 'collaborators._title', descriptionKey: 'collaborators.description', icon: 'group_add' },
  popAddPages: { path: AidaLinks.ProjectAdd, titleKey: 'findPages._title', descriptionKey: 'addPages.description', icon: 'note_add' },
  //Help
  help: { path: AidaLinks.Help, titleKey: 'help._title', descriptionKey: 'help.description', icon: 'help_outline', hideInProd: true },
  contact: { path: AidaLinks.Contact, titleKey: 'feedback._title', descriptionKey: 'feedback.description', icon: 'feedback', function: 'mailTo' },
  //Standalone
  standaloneCompare: { path: AidaLinks.StandaloneCompare, titleKey: 'compare._title', descriptionKey: 'compare.description' },
  scratchPad: { path: AidaLinks.StandaloneScratchPad, titleKey: 'scratchPad._title', descriptionKey: 'scratchPad.description' },
  refLinks: { path: AidaLinks.StandaloneLinkReports, titleKey: 'linkReports._title', descriptionKey: 'linkReports.description', hideInProd: true },
  //Dev
  monitoring: { path: AidaLinks.DevMonitoring, titleKey: 'dev.monitoring._title', descriptionKey: 'dev.monitoring.description' },
  upload: { path: AidaLinks.DevUpload, titleKey: 'dev.uploadReport._title', descriptionKey: 'dev.uploadReport.description' },
  colors: { path: AidaLinks.DevColours, titleKey: 'dev.colors._title', descriptionKey: 'dev.colors.description' },
  patterns: { path: AidaLinks.DevPatterns, titleKey: 'dev.patterns._title', descriptionKey: 'dev.patterns.description' },
  prompts: { path: AidaLinks.DevPrompts, titleKey: 'dev.prompts._title', descriptionKey: 'dev.prompts.description', hideInProd: true },
  promptsBackup: { path: AidaLinks.DevPromptsBackup, titleKey: 'dev.prompts._title.backup', descriptionKey: 'dev.prompts.description' },
  //External
  ucdgDiscover: { path: 'ucdg.discover.link', titleKey: 'ucdg.discover.title', descriptionKey: 'ucdg.discover.description', isExternal: true },
} as const satisfies Record<string, DoormatItem>;

export type DoormatKey = keyof typeof DOORMATS;

@Component({
  selector: 'aida-doormats',
  imports: [CommonModule, RouterLink, TranslatePipe, MenuProjectComponent],
  templateUrl: './doormats.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DoormatsComponent {
  protected readonly styleCardService = inject(StyleCardService);
  private readonly settingsService = inject(UserSettingsService);
  private readonly mailtoService = inject(MailtoService);

  protected readonly prod = environment.production;
  protected readonly items: Record<DoormatKey, DoormatItem> = DOORMATS;

  public readonly keys = input.required<DoormatKey[]>();
  public readonly headingLevel = input<'h2' | 'h3' | 'h4' | 'h5'>('h3');
  public readonly style = input<'topic' | 'card'>('topic');

  private readonly dialog = viewChild.required(MenuProjectComponent);

  protected iconClasses(notOutlined?: boolean) {
    const baseClasses = 'text-primary text-4xl p-2 border-1 border-round surface-border';
    const materialClass = notOutlined ? 'material-icons' : 'material-icons-outlined';
    const bgClass = this.settingsService.darkMode() ? 'bg-primary-800' : 'bg-primary-50';
    return baseClasses + ' ' + materialClass + ' ' + bgClass;
  }

  protected isHiddenInProd(key: DoormatKey): boolean {
    return !!(this.items[key] as DoormatItem).hideInProd;
  }

  protected isExternal(key: DoormatKey): boolean {
    return !!(this.items[key] as DoormatItem).isExternal;
  }

  protected getOnClick(key: DoormatKey): ((event: Event) => void) | undefined {
    const overrides: Partial<Record<DoormatKey, (event: Event) => void>> = {
      contact: this.mailTo,
      popSetupProject: this.openDialog('setupProject'),
      popSetupRepo: this.openDialog('setupRepo'),
      popAddPages: this.openDialog('addPages'),
      popAddCollabs: this.openDialog('addCollabs'),
    };
    return overrides[key];
  }

  protected readonly mailTo = () => {
    console.log('Opening mailto!');
    this.mailtoService.openMailto(this.mailtoService.generateFeedbackMailto());
  };

  protected readonly openDialog = (mode: DialogMode) => () => {
    this.dialog().showDialog(mode);
  };

  markForTranslation() {
    marker('exportPages._title');
    marker('metadata._nav');
    marker('metadata.description');
    marker('feedback._title');
    marker('feedback.description');
    marker('search._nav');
    marker('search.description');
    marker('problems._nav');
    marker('problems.project.description');
    marker('iaDiagram.description');
    marker('compare.description');
    marker('help.description');
    marker('ucdg.discover.description');
    marker('ucdg.discover.link');
    marker('ucdg.discover.title');
  }
}
