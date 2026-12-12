import { Routes } from '@angular/router';
import { permissionGuard } from '../../core/guards/permission.guard';
export const MAINTENANCE_ROUTES: Routes = [
  ...['dashboard','records','history','parts','repairers'].map(mode => ({
    path: mode==='dashboard'?'':mode,
    loadComponent: () => import('./maintenance-page.component').then(m=>m.MaintenancePageComponent),
    canActivate: [permissionGuard('maintenance:view')], data:{mode}, pathMatch: 'full' as const
  })),
  {path:'new',loadComponent:()=>import('./maintenance-editor.component').then(m=>m.MaintenanceEditorComponent),canActivate:[permissionGuard('maintenance:create')]},
  {path:'records/:id/edit',loadComponent:()=>import('./maintenance-editor.component').then(m=>m.MaintenanceEditorComponent),canActivate:[permissionGuard('maintenance:edit')]},
  {path:'records/:id',loadComponent:()=>import('./maintenance-page.component').then(m=>m.MaintenancePageComponent),canActivate:[permissionGuard('maintenance:view')],data:{mode:'detail'}}
];
