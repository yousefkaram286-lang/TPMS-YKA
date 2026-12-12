import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { TranslationService } from '../../core/services/translation.service';
import { PermissionService } from '../../core/permissions/permission.service';
@Component({
  selector: 'app-maintenance-header', standalone: true, imports: [CommonModule, RouterModule],
  template: `<header class="maintenance-heading"><h1>{{ t('title') }}</h1>
    <nav [attr.aria-label]="t('title')">
      <a *ngFor="let link of links" [routerLink]="link.path" routerLinkActive="selected" [routerLinkActiveOptions]="{exact:true}" ariaCurrentWhenActive="page">{{t(link.key)}}</a>
      <a *ngIf="permissions.can('maintenance:create')" routerLink="/maintenance/new" routerLinkActive="selected" ariaCurrentWhenActive="page">{{t('new')}}</a>
    </nav>
    <p *ngIf="!permissions.can('maintenance:create')" class="notice">{{t('readOnly')}}</p>
  </header>`, styleUrl: './maintenance.scss'
})
export class MaintenanceHeaderComponent {
  readonly translation = inject(TranslationService);
  readonly permissions = inject(PermissionService);
  readonly links = [{path:'/maintenance',key:'dashboard'},{path:'/maintenance/records',key:'records'},
    {path:'/maintenance/history',key:'history'},{path:'/maintenance/parts',key:'parts'},{path:'/maintenance/repairers',key:'repairers'}];
  t(key: string): string { return this.translation.t('maintenance.'+key); }
}
