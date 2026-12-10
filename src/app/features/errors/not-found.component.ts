// ============================================================
// TPMS — 404 Not Found
// Shown when a signed-in user reaches a route their role does
// does not exist at all.
// ============================================================

import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { TranslationService } from '../../core/services/translation.service';

@Component({
  selector: 'app-not-found',
  standalone: true,
  imports: [CommonModule, RouterModule, MatIconModule],
  template: `
    <div class="error-page tpms-dir" [attr.dir]="translation.dir()">
      <div class="error-page__card">
        <mat-icon class="error-page__icon">pin_off</mat-icon>
        <h1 class="error-page__code">404</h1>
        <h2 class="error-page__title">{{ translation.translate('errors.notFound.title') }}</h2>
        <p class="error-page__body">{{ translation.translate('errors.notFound.body') }}</p>
        <a class="error-page__action" routerLink="/dashboard">
          {{ translation.translate('errors.backToDashboard') }}
        </a>
      </div>
    </div>
  `,
  styles: [`
    .error-page {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: var(--space-8) var(--space-4);
      min-height: 60vh;
    }
    .error-page__card {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--space-3);
      max-width: 420px;
      padding: var(--space-8);
      background: var(--surface);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-lg);
      text-align: center;
    }
    .error-page__icon {
      font-size: 40px;
      width: 40px;
      height: 40px;
      color: var(--accent);
    }
    .error-page__code {
      margin: 0;
      font-size: var(--text-3xl, 2rem);
      font-weight: var(--weight-bold, 700);
      color: var(--text-primary);
    }
    .error-page__title {
      margin: 0;
      font-size: var(--text-lg);
      font-weight: var(--weight-semibold);
      color: var(--text-primary);
    }
    .error-page__body {
      margin: 0;
      color: var(--text-secondary);
      font-size: var(--text-sm);
      line-height: 1.6;
    }
    .error-page__action {
      margin-top: var(--space-3);
      padding: var(--space-2) var(--space-5);
      border-radius: var(--radius-md);
      background: var(--primary);
      color: var(--on-primary, #fff);
      text-decoration: none;
      font-size: var(--text-sm);
      font-weight: var(--weight-medium);
    }
  `],
})
export class NotFoundComponent {
  readonly translation = inject(TranslationService);
}
