import { ChangeDetectionStrategy, Component } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { TranslatePipe } from '@ngx-translate/core';

import { RadioButtonModule } from 'primeng/radiobutton';

@Component({
  selector: 'aida-compare-templates',
  imports: [FormsModule, TranslatePipe, RadioButtonModule],
  templateUrl: './compare-templates.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompareTemplatesComponent {
  protected selectedTemplate: 'topic' = 'topic';
}
