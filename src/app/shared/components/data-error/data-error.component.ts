// ============================================================
// TPMS — DataError component
// ------------------------------------------------------------
// The failure surface for a list that could not be read.
//
// It exists so a failed read never looks like an empty table: a
// silent subscribe leaves `loading` false and zero rows, which the
// page then renders as "nothing recorded yet". That is a claim
// about the plant's data that the page has no evidence for, so the
// page says instead that the data did not arrive, states that
// nothing was changed, and offers the retry.
// ============================================================

import { Component, EventEmitter, Input, Output, ChangeDetectionStrategy } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { TranslatePipe } from '../../pipes/translate.pipe';

@Component({
    selector: 'app-data-error',
    imports: [MatIconModule, TranslatePipe],
    template: `
    <div class="data-error" role="alert">
      <div class="data-error__icon-wrap">
        <mat-icon class="data-error__icon">cloud_off</mat-icon>
      </div>
      <h2 class="data-error__title">{{ title | translate }}</h2>
      <p class="data-error__body">{{ description | translate }}</p>
      <button type="button" class="data-error__retry" (click)="retry.emit()">
        <mat-icon>refresh</mat-icon>
        <span>{{ retryLabel | translate }}</span>
      </button>
    </div>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .data-error {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      gap: var(--space-3);
      padding: var(--space-10) var(--space-4);
    }

    .data-error__icon-wrap {
      width: 64px;
      height: 64px;
      border-radius: var(--radius-2xl);
      display: flex;
      align-items: center;
      justify-content: center;
      background: var(--error-light, rgba(179, 38, 30, 0.1));
    }

    .data-error__icon {
      font-size: 32px;
      width: 32px;
      height: 32px;
      color: var(--error);
    }

    .data-error__title {
      margin: 0;
      font-size: var(--text-lg);
      font-weight: var(--weight-medium);
      color: var(--text-primary);
    }

    .data-error__body {
      margin: 0;
      max-width: 460px;
      font-size: var(--text-sm);
      line-height: var(--leading-relaxed);
      color: var(--text-secondary);
    }

    .data-error__retry {
      display: inline-flex;
      align-items: center;
      gap: var(--space-2);
      margin-top: var(--space-2);
      padding: var(--space-2) var(--space-4);
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      background: var(--surface);
      color: var(--text-primary);
      font: inherit;
      font-size: var(--text-sm);
      cursor: pointer;

      &:hover,
      &:focus-visible {
        background: var(--surface-alt);
        outline: none;
      }

      mat-icon {
        font-size: 18px;
        width: 18px;
        height: 18px;
      }
    }
  `]
})
export class DataErrorComponent {
  /** Translation key for the headline. */
  @Input() title = 'common.loadFailed.title';
  /** Translation key for the explanation. */
  @Input() description = 'common.loadFailed.body';
  /** Translation key for the retry button. */
  @Input() retryLabel = 'common.retry';
  @Output() retry = new EventEmitter<void>();
}
