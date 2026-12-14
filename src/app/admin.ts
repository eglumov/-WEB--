import { Component, OnInit, inject, signal } from '@angular/core';
import { AdminAccount, PlannerApi, errorMessage } from './api';

@Component({
  selector: 'app-admin-page',
  styles: `
    .accounts { overflow-x: auto; margin-top: 1rem; }
    table { width: 100%; border-collapse: collapse; }
    caption { text-align: left; font-weight: 650; margin-bottom: .6rem; }
    th, td { padding: .6rem; text-align: left; border-bottom: 1px solid var(--border); }
    td:last-child, th:last-child { text-align: right; }
    .blocked { color: #a42424; }
    td:last-child button { white-space: nowrap; }
  `,
  template: `
    <h1>Панель администратора</h1>
    @if (loading()) {
      <p role="status">Загружаем пользователей…</p>
    } @else if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
      <button type="button" class="secondary" (click)="load()">Повторить</button>
    } @else {
      @if (actionError()) { <p class="error" role="alert">{{ actionError() }}</p> }
      <div class="panel accounts">
        <table>
          <caption>Зарегистрированные пользователи</caption>
          <thead>
            <tr>
              <th scope="col">Email</th>
              <th scope="col">Роль</th>
              <th scope="col">Заданий</th>
              <th scope="col">Статус</th>
              <th scope="col">Действие</th>
            </tr>
          </thead>
          <tbody>
            @for (user of users(); track user.id) {
              <tr>
                <td>{{ user.email }}</td>
                <td>{{ user.role === 'admin' ? 'Администратор' : 'Пользователь' }}</td>
                <td>{{ user.taskCount }}</td>
                <td [class.blocked]="user.blocked">
                  {{ user.blocked ? 'Заблокирован' : 'Активен' }}
                </td>
                <td>
                  @if (user.role === 'user') {
                    <button type="button" class="secondary" [class.danger]="!user.blocked"
                      [disabled]="pending()" (click)="toggleBlocked(user)">
                      {{ user.blocked ? 'Разблокировать' : 'Заблокировать' }}
                    </button>
                  } @else {
                    <span class="muted">—</span>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  `,
})
export class AdminPage implements OnInit {
  private readonly api = inject(PlannerApi);
  readonly users = signal<AdminAccount[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly actionError = signal('');
  readonly pending = signal(false);

  ngOnInit() {
    void this.load();
  }

  async toggleBlocked(account: AdminAccount) {
    if (this.pending()) return;
    this.pending.set(true);
    this.actionError.set('');
    try {
      const updated = await this.api.setAccountBlocked(account.id, !account.blocked);
      this.users.update(users => users.map(user => user.id === updated.id
        ? { ...user, blocked: updated.blocked }
        : user));
    } catch (error) {
      this.actionError.set(errorMessage(error));
    } finally {
      this.pending.set(false);
    }
  }

  async load() {
    this.loading.set(true);
    this.error.set('');
    try {
      this.users.set((await this.api.adminOverview()).users);
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }
}
