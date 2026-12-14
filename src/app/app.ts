import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, CanActivateFn, Router, RouterLink, RouterOutlet } from '@angular/router';
import { PlannerApi, Role, errorMessage } from './api';
import { AdminPage } from './admin';
import { TaskEditor, TaskList } from './planner';

const homeFor = (role: Role) => role === 'admin' ? '/admin' : '/tasks';

export function signedInAs(role: Role): CanActivateFn {
  return async () => {
    const api = inject(PlannerApi);
    const router = inject(Router);
    try {
      const account = await api.restoreSession();
      if (!account) return router.createUrlTree(['/login']);
      return account.role === role ? true : router.createUrlTree([homeFor(account.role)]);
    } catch {
      return router.createUrlTree(['/login'], { queryParams: { offline: 1 } });
    }
  };
}

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: '<router-outlet />',
})
export class App {}

@Component({
  selector: 'app-auth-page',
  imports: [ReactiveFormsModule, RouterLink],
  template: `
    <main class="auth">
      <section class="panel">
        <p class="brand">До сдачи</p>
        <h1>{{ register() ? 'Создать аккаунт' : 'Войти в планировщик' }}</h1>
        <p class="muted">Учебные задания, сроки и этапы в одном месте.</p>

        <form [formGroup]="form" (ngSubmit)="submit()">
          <label>Email
            <input type="email" formControlName="email" autocomplete="email" />
          </label>
          @if (form.controls.email.touched && form.controls.email.invalid) {
            <small class="error">Укажи корректный email.</small>
          }
          <label>Пароль
            <input type="password" formControlName="password"
              [attr.autocomplete]="register() ? 'new-password' : 'current-password'" />
          </label>
          @if (form.controls.password.touched && form.controls.password.invalid) {
            <small class="error">Введи от 6 до 128 символов.</small>
          }
          @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
          <button type="submit" [disabled]="busy()">
            {{ register() ? 'Зарегистрироваться' : 'Войти' }}
          </button>
        </form>

        <a routerLink="/login" [queryParams]="register() ? {} : { register: 1 }"
          (click)="error.set('')">
          {{ register() ? 'У меня уже есть аккаунт' : 'Создать аккаунт' }}
        </a>
      </section>
    </main>
  `,
})
export class AuthPage {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(PlannerApi);
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  readonly register = computed(() => this.params().has('register'));
  readonly busy = signal(false);
  readonly error = signal(this.route.snapshot.queryParamMap.has('offline')
    ? 'Сервер недоступен. Проверь, что запущен node api.cjs.' : '');
  readonly form = inject(FormBuilder).nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(6), Validators.maxLength(128)]],
  });

  async submit() {
    this.form.markAllAsTouched();
    if (this.form.invalid || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const account = await this.api.signIn(this.form.getRawValue(), this.register());
      await this.router.navigate([homeFor(account.role)]);
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}

@Component({
  selector: 'app-cabinet',
  imports: [RouterLink, AdminPage, TaskList, TaskEditor],
  template: `
    <header class="topbar">
      <div class="container toolbar">
        <a class="brand" [routerLink]="administrator ? '/admin' : '/tasks'">До сдачи</a>
        <div class="toolbar">
          <span class="muted account">{{ api.account()?.email }}</span>
          <button type="button" class="secondary" [disabled]="busy()" (click)="logout()">
            Выйти
          </button>
        </div>
      </div>
    </header>
    <main class="container workspace">
      @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
      @if (administrator) {
        <app-admin-page />
      } @else if (editorIds().length) {
        @for (id of editorIds(); track id) {
          <app-task-editor [taskKey]="id" />
        }
      } @else {
        <app-task-list />
      }
    </main>
  `,
})
export class Cabinet {
  readonly api = inject(PlannerApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  readonly administrator = this.route.snapshot.data['administrator'] === true;
  readonly editorIds = computed(() => {
    const task = this.params().get('task');
    return task === 'new' || (task && /^\d+$/.test(task)) ? [task] : [];
  });
  readonly error = signal('');
  readonly busy = signal(false);

  async logout() {
    this.busy.set(true);
    this.error.set('');
    try {
      await this.api.logout();
      await this.router.navigate(['/login']);
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
