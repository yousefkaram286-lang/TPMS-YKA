import { Routes } from '@angular/router';
import { LoginComponent } from './features/auth/login.component';
import { ForgotPasswordComponent } from './features/auth/forgot-password.component';
import { ShellComponent } from './layout/shell/shell.component';
import { DashboardComponent } from './features/dashboard/dashboard.component';
import { ProductionComponent } from './features/production/production.component';
import { MaterialsComponent } from './features/materials/materials.component';
import { QualityComponent } from './features/quality/quality.component';
import { OutputReleaseComponent } from './features/output-release/output-release.component';
import { ForbiddenComponent } from './features/errors/forbidden.component';
import { NotFoundComponent } from './features/errors/not-found.component';
import { authGuard } from './core/guards/auth.guard';
import { publicGuard } from './core/guards/role.guard';
import { permissionGuard } from './core/guards/permission.guard';

export const routes: Routes = [
  { path: 'login', component: LoginComponent, canActivate: [publicGuard] },
  { path: 'forgot-password', component: ForgotPasswordComponent, canActivate: [publicGuard] },
  {
    path: '',
    component: ShellComponent,
    canActivate: [authGuard],
    children: [
      { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
      { path: 'dashboard', component: DashboardComponent, canActivate: [permissionGuard('dashboard:view')], data: { rtl: true } },
      { path: 'production', component: ProductionComponent, canActivate: [permissionGuard('production:view')], data: { rtl: true } },
      { path: 'output-release', component: OutputReleaseComponent, canActivate: [permissionGuard('outputRelease:view')], data: { rtl: true } },
      { path: 'materials', component: MaterialsComponent, canActivate: [permissionGuard('materials:view')], data: { rtl: true } },
      { path: 'quality', component: QualityComponent, canActivate: [permissionGuard('quality:view')], data: { rtl: true } },
      { path: 'reports', loadComponent: () => import('./features/reports/reports.component').then(m => m.ReportsComponent), canActivate: [permissionGuard('reports:view')], data: { rtl: true } },
      { path: 'maintenance', loadChildren: () => import('./features/maintenance/maintenance.routes').then(m => m.MAINTENANCE_ROUTES), canActivate: [permissionGuard('maintenance:view')] },
      { path: 'profile', loadComponent: () => import('./features/profile/profile.component').then(m => m.ProfileComponent), data: { rtl: true } },
      { path: 'users', loadComponent: () => import('./features/users/user-management.component').then(m => m.UserManagementComponent), canActivate: [permissionGuard('users:view')], data: { rtl: true, permission: 'users:view' } },
      {
        path: 'settings',
        loadChildren: () => import('./features/settings/settings.routes').then(m => m.SETTINGS_ROUTES),
        canActivate: [permissionGuard('settings:view')],
        data: { rtl: true, permission: 'settings:view' }
      },
      { path: 'forbidden', component: ForbiddenComponent, data: { rtl: true } },
      { path: '**', component: NotFoundComponent, data: { rtl: true } }
    ]
  }
];
