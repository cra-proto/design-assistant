import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { TranslateService } from '@ngx-translate/core';

import { DesignComponentsComponent } from './design-components.component';

import { CompareService } from '../../../../views/tasks/compare-versions/compare-versions.service';
import { AlertService } from './alerts/alert.service';
import { DoormatAnalysisService } from './doormats/doormat-analysis.service';
import { DoormatService } from './doormats/doormat.service';

describe('DesignComponentsComponent', () => {
  it('uses the canonical Canada.ca page URL as the doormat destination base', () => {
    const selectedPage = signal('en/revenue-agency/services/example.html');

    TestBed.configureTestingModule({
      imports: [DesignComponentsComponent],
      providers: [
        { provide: CompareService, useValue: { selectedPage } },
        { provide: TranslateService, useValue: { currentLang: signal('en'), instant: (key: string) => key } },
        { provide: AlertService, useValue: { getRetainedAnalysis: () => null } },
        { provide: DoormatAnalysisService, useValue: { getRetainedAnalysis: () => null } },
        { provide: DoormatService, useValue: { analyze: () => null } },
      ],
    });

    const fixture = TestBed.createComponent(DesignComponentsComponent);
    fixture.componentRef.setInput('beforeContent', {
      html: '',
      found: { hidden: false, modal: false, dynamic: false },
      version: 'preview',
      url: 'https://canada-preview.adobecqms.net/en/revenue-agency/services/example.html',
    });
    fixture.componentRef.setInput('afterContent', {
      html: '',
      found: { hidden: false, modal: false, dynamic: false },
      version: 'protoGH',
      url: 'https://test.canada.ca/example-project/en/revenue-agency/services/example.html',
    });

    const component = fixture.componentInstance as unknown as { destinationBaseUrl: () => string };
    expect(component.destinationBaseUrl()).toBe('https://www.canada.ca/en/revenue-agency/services/example.html');
  });
});
