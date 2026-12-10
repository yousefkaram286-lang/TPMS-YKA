import { TestBed } from '@angular/core/testing';

import { DataErrorComponent } from './data-error.component';
import { TranslationService } from '../../../core/services/translation.service';

describe('DataErrorComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DataErrorComponent],
      providers: [{ provide: TranslationService, useValue: { translate: (key: string) => `t:${key}` } }],
    }).compileComponents();
  });

  it('states that the read failed instead of showing an empty list', () => {
    const fixture = TestBed.createComponent(DataErrorComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    expect(el.querySelector('.data-error__title')?.textContent).toContain('t:common.loadFailed.title');
    expect(el.querySelector('.data-error__body')?.textContent).toContain('t:common.loadFailed.body');
    expect(el.getAttribute('role')).toBeNull(); // role lives on the inner alert region
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('offers a retry that the page can act on', () => {
    const fixture = TestBed.createComponent(DataErrorComponent);
    fixture.detectChanges();
    let retries = 0;
    fixture.componentInstance.retry.subscribe(() => retries++);

    (fixture.nativeElement.querySelector('.data-error__retry') as HTMLButtonElement).click();

    expect(retries).toBe(1);
  });

  it('uses the caller keys when a page names its own wording', () => {
    const fixture = TestBed.createComponent(DataErrorComponent);
    fixture.componentInstance.title = 'materials.history.failed.title';
    fixture.componentInstance.description = 'materials.history.failed.body';
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.data-error__title')?.textContent).toContain('t:materials.history.failed.title');
    expect(el.querySelector('.data-error__body')?.textContent).toContain('t:materials.history.failed.body');
  });
});
