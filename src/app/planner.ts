import { Component, Directive, OnInit, Pipe, PipeTransform, computed, inject, input, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { PlannerApi, Task, TaskDraft, errorMessage } from './api';

function daysUntil(due: string): number {
  const today = new Date();
  const dayStart = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return (Date.parse(due) - dayStart) / 86_400_000;
}

class TaskProgress {
  static completed(task: TaskDraft): number {
    return task.steps.filter(step => step.done).length;
  }
}

@Pipe({ name: 'deadline' })
export class DeadlinePipe implements PipeTransform {
  private readonly relative = new Intl.RelativeTimeFormat('ru', { numeric: 'auto' });

  transform(due: string): string {
    return this.relative.format(daysUntil(due), 'day');
  }
}

@Directive({
  selector: '[appOverdue]',
  host: { '[class.overdue]': 'isOverdue()' },
})
export class OverdueDirective {
  readonly appOverdue = input.required<Task>();
  readonly isOverdue = computed(() => {
    const task = this.appOverdue();
    return !task.done && daysUntil(task.due) < 0;
  });
}

type Filter = 'all' | 'week' | 'overdue' | 'done';

@Component({
  selector: 'app-task-list',
  imports: [FormsModule, RouterLink, DeadlinePipe, OverdueDirective],
  template: `
    <div class="toolbar page-heading">
      <div>
        <h1>Мои задания</h1>
        <p class="muted">Планируй работу и следи за сроками сдачи.</p>
      </div>
      <a class="button" routerLink="/tasks" [queryParams]="{ task: 'new' }">+ Новое задание</a>
    </div>

    <label class="filter">Показать
      <select [ngModel]="filter()" (ngModelChange)="filter.set($event)">
        <option value="all">Все задания</option>
        <option value="week">Ближайшие 7 дней</option>
        <option value="overdue">Просроченные</option>
        <option value="done">Сданные</option>
      </select>
    </label>

    @if (loading()) {
      <p role="status">Загружаем задания…</p>
    } @else if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
      <button type="button" class="secondary" (click)="load()">Повторить</button>
    } @else {
      <div class="cards">
        @for (task of visible(); track task.id) {
          <article class="panel task" [appOverdue]="task">
            <div class="toolbar">
              <span class="muted">{{ task.subject }}</span>
              <span class="status">{{ task.done ? 'Сдано' : (task.due | deadline) }}</span>
            </div>
            <h2><a routerLink="/tasks" [queryParams]="{ task: task.id }">{{ task.title }}</a></h2>
            <p class="muted">Срок сдачи · <time [attr.datetime]="task.due">{{ task.due }}</time></p>
            @if (task.steps.length) {
              <p>Этапы · {{ completed(task) }} из {{ task.steps.length }}</p>
            }
          </article>
        } @empty {
          <p class="panel muted">{{ filter() === 'all' ? 'Пока нет заданий. Добавь первое.' : 'В этой категории пока пусто.' }}</p>
        }
      </div>
    }
  `,
})
export class TaskList implements OnInit {
  private readonly api = inject(PlannerApi);
  readonly filter = signal<Filter>('all');
  readonly tasks = signal<Task[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly completed = TaskProgress.completed;

  readonly visible = computed(() => {
    const filter = this.filter();
    return this.tasks().filter(task => {
      const days = daysUntil(task.due);
      switch (filter) {
        case 'week': return !task.done && days >= 0 && days < 7;
        case 'overdue': return !task.done && days < 0;
        case 'done': return task.done;
        default: return true;
      }
    }).sort((a, b) => a.due.localeCompare(b.due));
  });

  ngOnInit() { void this.load(); }

  async load() {
    this.error.set('');
    this.loading.set(true);
    try {
      this.tasks.set(await this.api.list());
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }
}

@Component({
  selector: 'app-task-editor',
  imports: [FormsModule, RouterLink],
  template: `
    <a routerLink="/tasks">← К заданиям</a>
    <h1>{{ id === null ? 'Новое задание' : 'Редактировать задание' }}</h1>
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }

    @if (loading()) {
      <p role="status">Загружаем задание…</p>
    } @else if (ready()) {
      <form class="panel editor" #taskForm="ngForm" (ngSubmit)="save(taskForm)">
        <fieldset [disabled]="busy()">
          <label>Название
            <input name="title" [(ngModel)]="draft.title" required maxlength="100" />
          </label>
          <label>Дисциплина
            <input name="subject" [(ngModel)]="draft.subject" required maxlength="80" />
          </label>
          <label>Срок сдачи
            <input type="date" name="due" [(ngModel)]="draft.due" required />
          </label>
          <label class="check">
            <input type="checkbox" name="done" [(ngModel)]="draft.done" />
            Задание сдано
          </label>

          <h2>Этапы</h2>
          <div class="step-input">
            <label>Новый этап
              <input name="newStep" [(ngModel)]="newStep" maxlength="100"
                (keydown.enter)="$event.preventDefault(); addStep()" />
            </label>
            <button type="button" class="secondary" (click)="addStep()"
              [disabled]="!newStep.trim() || draft.steps.length >= 20">Добавить</button>
          </div>
          @for (step of draft.steps; track step; let i = $index) {
            <div class="step">
              <label class="check">
                <input type="checkbox" [name]="'step' + i" [(ngModel)]="step.done" />
                {{ step.text }}
              </label>
              <button type="button" class="secondary" (click)="draft.steps.splice(i, 1)"
                [attr.aria-label]="'Убрать этап ' + step.text">Убрать</button>
            </div>
          }
          @if (taskForm.submitted && taskForm.invalid) {
            <p class="error" role="alert">Заполни название, дисциплину и срок.</p>
          }

          <div class="actions">
            <button type="submit">Сохранить</button>
            @if (id !== null) {
              <button type="button" class="secondary danger" (click)="remove()">Удалить</button>
            }
          </div>
        </fieldset>
      </form>
    }
  `,
})
export class TaskEditor implements OnInit {
  private readonly api = inject(PlannerApi);
  private readonly router = inject(Router);
  readonly taskKey = input.required<string>();
  readonly loading = signal(true);
  readonly ready = signal(false);

  get id(): number | null {
    return this.taskKey() === 'new' ? null : Number(this.taskKey());
  }
  readonly busy = signal(false);
  readonly error = signal('');
  draft: TaskDraft = { title: '', subject: '', due: '', done: false, steps: [] };
  newStep = '';

  async ngOnInit() {
    const id = this.id;
    try {
      if (id !== null) this.draft = await this.api.get(id);
      this.ready.set(true);
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  addStep() {
    const text = this.newStep.trim();
    if (!text || this.draft.steps.length >= 20) return;
    this.draft.steps.push({ text, done: false });
    this.newStep = '';
  }

  async save(form: NgForm) {
    if (form.invalid || this.busy()) return;
    if (!this.draft.title.trim() || !this.draft.subject.trim()) {
      this.error.set('Заполни название и дисциплину.');
      return;
    }
    await this.finish(() => this.api.save(this.draft, this.id));
  }

  async remove() {
    const id = this.id;
    if (id === null || this.busy() || !confirm('Удалить это задание?')) return;
    await this.finish(() => this.api.remove(id));
  }

  private async finish(request: () => Promise<unknown>) {
    this.busy.set(true);
    this.error.set('');
    try {
      await request();
      await this.router.navigate(['/tasks']);
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
