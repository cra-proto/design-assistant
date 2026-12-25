import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { TranslatePipe } from '@ngx-translate/core';

import { RadioButtonModule } from 'primeng/radiobutton';

import { TopicDraftRequest, TopicIaComponent } from './topic-ia/topic-ia.component';

@Component({
  selector: 'aida-compare-templates',
  imports: [FormsModule, TranslatePipe, RadioButtonModule, TopicIaComponent],
  templateUrl: './compare-templates.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompareTemplatesComponent {
  readonly sourceHtml = input('');
  readonly pagePath = input.required<string>();
  readonly applyingDraft = input(false);
  readonly generatedHtml = output<TopicDraftRequest>();

  protected selectedTemplate = 'topic' as const;
}
