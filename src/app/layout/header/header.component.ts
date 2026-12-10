// ============================================================
// TPMS — Header Component
// ============================================================
import { Component, EventEmitter, Input, Output, OnInit, inject, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatDividerModule } from '@angular/material/divider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Router, NavigationEnd, RouterModule } from '@angular/router';
import { filter } from 'rxjs/operators';
import { AuthService } from '../../core/services/auth.service';
import { ThemeService } from '../../core/services/theme.service';
import { UserAvatarComponent } from '../../shared/components/user-avatar/user-avatar.component';
import { LanguageSwitcherComponent } from '../../shared/components/language-switcher/language-switcher.component';
import { TranslationService } from '../../core/services/translation.service';
import { NotificationService } from '../../core/notifications/notification.service';
import { AppNotification } from '../../core/notifications/notification.model';

@Component({
    selector: 'app-header',
    imports: [CommonModule, MatIconModule, MatMenuModule, MatDividerModule, MatTooltipModule, UserAvatarComponent, RouterModule, LanguageSwitcherComponent],
    template: `
    <header class="header">
      <div class="header__left">
        <button
          class="header__mobile-menu"
          (click)="toggleSidebar.emit()"
          [attr.aria-label]="translation.translate('header.openMenu')"
        >
          <mat-icon>menu</mat-icon>
        </button>
        
        <div class="header__search" *ngIf="showSearch">
          <mat-icon class="header__search-icon">search</mat-icon>
          <input type="text" [placeholder]="translation.translate('header.search')" class="header__search-input" />
          <div class="header__search-shortcut">{{ translation.translate('header.searchShortcut') }}</div>
        </div>
      </div>

      <div class="header__right">
        <!-- Language Switcher -->
        <app-language-switcher></app-language-switcher>

        <!-- Theme Toggle -->
        <button 
          class="header__action-btn" 
          (click)="toggleTheme()" 
          [matTooltip]="translation.translate(isDarkMode() ? 'header.lightMode' : 'header.darkMode')"
          matTooltipPosition="below"
          [attr.aria-label]="translation.translate(isDarkMode() ? 'header.lightMode' : 'header.darkMode')"
        >
          <mat-icon>{{ isDarkMode() ? 'light_mode' : 'dark_mode' }}</mat-icon>
        </button>

        <!-- Notifications: derived from stored records, never a fixed number -->
        <button
          class="header__action-btn"
          [matMenuTriggerFor]="notificationsMenu"
          [attr.aria-label]="translation.translate('notifications.title')"
          [matTooltip]="translation.translate('notifications.title')"
          matTooltipPosition="below"
        >
          <mat-icon>{{ notifications.unreadCount() > 0 ? 'notifications' : 'notifications_none' }}</mat-icon>
          <span class="header__action-badge" *ngIf="notifications.unreadCount() > 0">{{ notifications.unreadCount() }}</span>
        </button>

        <mat-menu #notificationsMenu="matMenu" class="notifications-menu" xPosition="before">
          <div class="notifications" [attr.dir]="translation.dir()" (click)="$event.stopPropagation()">
            <div class="notifications__head">
              <span class="notifications__title">{{ translation.translate('notifications.title') }}</span>
              <button type="button" class="notifications__mark" *ngIf="notifications.unreadCount() > 0" (click)="markAllRead()">
                {{ translation.translate('notifications.markAllRead') }}
              </button>
            </div>

            <div class="notifications__state" *ngIf="notifications.loading()">
              {{ translation.translate('notifications.loading') }}
            </div>
            <div class="notifications__state" *ngIf="!notifications.loading() && notifications.failed()">
              {{ translation.translate('notifications.failed') }}
              <button type="button" class="notifications__mark" (click)="notifications.refresh()">
                {{ translation.translate('common.retry') }}
              </button>
            </div>
            <div class="notifications__state" *ngIf="!notifications.loading() && !notifications.failed() && notifications.visible().length === 0">
              {{ translation.translate('notifications.empty') }}
            </div>

            <button
              type="button"
              class="notifications__item"
              *ngFor="let item of notifications.visible()"
              [class.notifications__item--unread]="!notifications.isRead(item)"
              (click)="openNotification(item)"
            >
              <mat-icon class="notifications__icon" [class.notifications__icon--error]="item.severity === 'error'">{{ severityIcon(item) }}</mat-icon>
              <span class="notifications__body">
                <span class="notifications__text">{{ translation.translate(item.titleKey) }}</span>
                <span class="notifications__subject">{{ item.subject }}</span>
              </span>
            </button>
          </div>
        </mat-menu>

        <div class="header__divider"></div>

        <!-- User Menu -->
        <button class="header__user-btn" [matMenuTriggerFor]="userMenu">
          <app-user-avatar [user]="currentUser()" size="sm"></app-user-avatar>
          <div class="header__user-text" *ngIf="!isMobile">
            <span class="header__user-name">{{ currentUser()?.displayName }}</span>
            <span class="header__user-role">{{ userRoleTitle() }}</span>
          </div>
          <mat-icon class="header__user-chevron">expand_more</mat-icon>
        </button>

        <mat-menu #userMenu="matMenu" xPosition="before" class="tpms-menu">
          <div class="menu-header">
            <app-user-avatar [user]="currentUser()" size="md"></app-user-avatar>
            <div class="menu-header-info">
              <span class="menu-header-name">{{ currentUser()?.displayName }}</span>
              <span class="menu-header-email">{{ currentUser()?.email }}</span>
            </div>
          </div>
          <mat-divider></mat-divider>
          <button mat-menu-item routerLink="/profile" *ngIf="isAdmin()">
            <mat-icon>person</mat-icon>
            <span>{{ translation.translate('header.myProfile') }}</span>
          </button>
          <button mat-menu-item routerLink="/settings" *ngIf="isAdmin()">
            <mat-icon>settings</mat-icon>
            <span>{{ translation.translate('header.preferences') }}</span>
          </button>
          <mat-divider></mat-divider>
          <button mat-menu-item (click)="logout()" class="text-danger">
            <mat-icon color="warn">logout</mat-icon>
            <span>{{ translation.translate('nav.logout') }}</span>
          </button>
        </mat-menu>
      </div>
    </header>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrls: ['./header.component.scss']
})
export class HeaderComponent implements OnInit {
  @Input() isMobile = false;
  @Output() toggleSidebar = new EventEmitter<void>();

  private auth = inject(AuthService);
  private router = inject(Router);
  readonly notifications = inject(NotificationService);
  private themeService = inject(ThemeService);
  readonly translation = inject(TranslationService);

  readonly currentUser = this.auth.currentUser;
  readonly isAdmin = this.auth.isAdmin;
  
  showSearch = true;

  constructor() {
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd)
    ).subscribe((event: any) => {
      // Hide search on dashboard
      this.showSearch = event.url !== '/dashboard';
    });
  }

  userRoleTitle(): string {
    return this.auth.userRole() === 'Admin'
      ? this.translation.translate('nav.role.admin')
      : this.translation.translate('nav.role.user');
  }

  logout(): void {
    this.auth.logout();
  }

  toggleTheme(): void {
    this.themeService.toggleTheme();
  }

  isDarkMode(): boolean {
    return this.themeService.isDark();
  }
  /** Refresh the alert list whenever the shell is shown. */
  ngOnInit(): void {
    this.notifications.refresh();
  }

  severityIcon(item: AppNotification): string {
    if (item.severity === 'error') return 'error';
    if (item.severity === 'warning') return 'warning';
    return 'info';
  }

  openNotification(item: AppNotification): void {
    this.notifications.markRead(item);
    this.router.navigate([item.route]);
  }

  markAllRead(): void {
    this.notifications.markAllRead();
  }

}
