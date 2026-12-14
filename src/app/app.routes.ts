import { inject } from '@angular/core';
import { Router, Routes } from '@angular/router';
import { AuthPage, Cabinet, signedInAs } from './app';

export const routes: Routes = [
  { path: 'login', component: AuthPage },
  { path: 'tasks', component: Cabinet, canActivate: [signedInAs('user')] },
  {
    path: 'admin',
    component: Cabinet,
    data: { administrator: true },
    canActivate: [signedInAs('admin')],
  },
  { path: 'register', pathMatch: 'full', redirectTo: '/login?register=1' },
  {
    path: 'tasks/:id',
    pathMatch: 'full',
    redirectTo: ({ params }) =>
      inject(Router).createUrlTree(['/tasks'], { queryParams: { task: params['id'] } }),
  },
  { path: '', pathMatch: 'full', redirectTo: 'tasks' },
  { path: '**', redirectTo: 'tasks' },
];
