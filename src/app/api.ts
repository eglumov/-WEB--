import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type WithId<T> = T & { id: number };
export interface Step { text: string; done: boolean }
export interface TaskDraft {
  title: string;
  subject: string;
  due: string;
  done: boolean;
  steps: Step[];
}
export type Task = WithId<TaskDraft>;
export type Role = 'user' | 'admin';
export type Account = { email: string; role: Role };
export type AdminAccount = Account & { id: string; blocked: boolean; taskCount: number };
export type AdminOverview = { users: AdminAccount[] };
type Credentials = { email: string; password: string };

export function errorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0 || error.status >= 500) {
      return 'Сервер недоступен. Проверь, что запущен node api.cjs, и повтори попытку.';
    }
    if (typeof error.error?.message === 'string') return error.error.message;
  }
  return 'Не удалось выполнить запрос. Попробуй ещё раз.';
}

@Injectable({ providedIn: 'root' })
export class PlannerApi {
  private readonly http = inject(HttpClient);
  readonly account = signal<Account | null>(null);

  async restoreSession() {
    this.account.set(await firstValueFrom(this.http.get<Account | null>('/api/session')));
    return this.account();
  }

  async signIn(credentials: Credentials, register: boolean) {
    const url = register ? '/api/register' : '/api/login';
    const account = await firstValueFrom(this.http.post<Account>(url, credentials));
    this.account.set(account);
    return account;
  }

  async logout() {
    await firstValueFrom(this.http.post('/api/logout', {}));
    this.account.set(null);
  }

  adminOverview() {
    return firstValueFrom(this.http.get<AdminOverview>('/api/admin/overview'));
  }

  setAccountBlocked(id: string, blocked: boolean) {
    return firstValueFrom(this.http.patch<Pick<AdminAccount, 'id' | 'blocked'>>(
      '/api/admin/users/' + encodeURIComponent(id),
      { blocked },
    ));
  }

  list() {
    return firstValueFrom(this.http.get<Task[]>('/api/tasks'));
  }

  get(id: number) {
    return firstValueFrom(this.http.get<Task>('/api/tasks/' + id));
  }

  save(task: TaskDraft, id: number | null) {
    return firstValueFrom(id === null
      ? this.http.post<Task>('/api/tasks', task)
      : this.http.put<Task>('/api/tasks/' + id, task));
  }

  remove(id: number) {
    return firstValueFrom(this.http.delete('/api/tasks/' + id));
  }
}
