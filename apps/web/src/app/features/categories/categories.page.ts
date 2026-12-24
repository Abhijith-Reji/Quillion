import { HttpClient } from '@angular/common/http';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage } from '../../core/api-error';
import { CategoriesService } from '../../core/categories/categories.service';
import { CategoryRow } from '../../core/models';

@Component({
  selector: 'app-categories-page',
  imports: [FormsModule],
  template: `
    <div class="page-wrap">
      <header class="page-head">
        <div>
          <h1>Categories</h1>
          <p class="muted">Organize workspace documents for scoped RAG retrieval.</p>
        </div>
      </header>

      @if (errorMsg()) {
        <div class="alert-error">
          <span class="material-symbols-outlined">error</span>
          <span>{{ errorMsg() }}</span>
        </div>
      }

      <form class="card create-bar" (ngSubmit)="create()">
        <input
          class="input"
          type="text"
          name="newName"
          [(ngModel)]="newName"
          maxlength="100"
          placeholder="New category name (max 100 chars)"
          required
        />
        <button type="submit" class="btn btn-primary" [disabled]="!newName.trim()">
          <span class="material-symbols-outlined">add</span>
          <span>Create Category</span>
        </button>
      </form>

      <section class="card table-card">
        <table class="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Documents</th>
              <th>Status</th>
              <th class="right">Actions</th>
            </tr>
          </thead>
          <tbody>
            @for (c of catService.categories(); track c.id) {
              <tr>
                <td>
                  @if (editingId() === c.id) {
                    <input
                      class="input inline-edit"
                      type="text"
                      [(ngModel)]="editingName"
                      maxlength="100"
                      (keydown.enter)="saveRename(c)"
                      (keydown.escape)="editingId.set(null)"
                    />
                  } @else {
                    <span class="cat-name">{{ c.name }}</span>
                    @if (c.is_default) {
                      <span class="badge badge-primary" style="margin-left:8px;">Protected</span>
                    }
                  }
                </td>
                <td class="mono">{{ c.document_count }}</td>
                <td>
                  <span class="badge" [class.badge-primary]="c.is_active" [class.badge-neutral]="!c.is_active">
                    {{ c.is_active ? 'Active' : 'Inactive' }}
                  </span>
                </td>
                <td class="right actions-cell">
                  @if (!c.is_default) {
                    @if (editingId() === c.id) {
                      <button type="button" class="btn btn-primary btn-icon" (click)="saveRename(c)">
                        <span class="material-symbols-outlined">check</span>
                      </button>
                    } @else {
                      <button type="button" class="btn btn-secondary btn-icon" title="Rename" (click)="startRename(c)">
                        <span class="material-symbols-outlined">edit</span>
                      </button>
                    }
                    <button
                      type="button"
                      class="btn btn-secondary btn-icon"
                      [title]="c.is_active ? 'Deactivate' : 'Reactivate'"
                      (click)="toggle(c)"
                    >
                      <span class="material-symbols-outlined">{{ c.is_active ? 'pause_circle' : 'play_circle' }}</span>
                    </button>
                    <button type="button" class="btn btn-danger btn-icon" title="Delete" (click)="remove(c)">
                      <span class="material-symbols-outlined">delete</span>
                    </button>
                  } @else {
                    <span class="muted mono" style="font-size:11px;">Locked</span>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </section>
    </div>
  `,
  styles: `
    .page-wrap { max-width: 960px; margin: 0 auto; padding: 28px 24px; display: flex; flex-direction: column; gap: 20px; }
    .page-head h1 { font-size: 24px; }
    .page-head p { margin: 4px 0 0; font-size: 13px; }
    .create-bar { padding: 16px; display: flex; gap: 10px; }
    .table-card { overflow-x: auto; }
    .data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .data-table th, .data-table td { padding: 12px 16px; border-bottom: 1px solid var(--q-border); text-align: left; }
    .data-table th { color: var(--q-text-muted); font-size: 12px; font-weight: 500; }
    .data-table tr:last-child td { border-bottom: none; }
    .right { text-align: right !important; }
    .actions-cell { display: flex; gap: 6px; justify-content: flex-end; }
    .cat-name { font-weight: 500; }
    .inline-edit { max-width: 240px; padding: 4px 8px; }
  `,
})
export class CategoriesPage implements OnInit {
  private readonly http = inject(HttpClient);
  readonly catService = inject(CategoriesService);

  newName = '';
  editingName = '';
  readonly editingId = signal<string | null>(null);
  readonly errorMsg = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    await this.catService.load();
  }

  async create(): Promise<void> {
    this.errorMsg.set(null);
    try {
      await firstValueFrom(this.http.post('/api/categories', { name: this.newName.trim() }));
      this.newName = '';
      await this.catService.load();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to create category.'));
    }
  }

  startRename(c: CategoryRow): void {
    this.editingId.set(c.id);
    this.editingName = c.name;
  }

  async saveRename(c: CategoryRow): Promise<void> {
    this.errorMsg.set(null);
    try {
      await firstValueFrom(this.http.patch(`/api/categories/${c.id}`, { name: this.editingName.trim() }));
      this.editingId.set(null);
      await this.catService.load();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Rename failed.'));
    }
  }

  async toggle(c: CategoryRow): Promise<void> {
    this.errorMsg.set(null);
    try {
      await firstValueFrom(this.http.patch(`/api/categories/${c.id}`, { is_active: !c.is_active }));
      await this.catService.load();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to update category.'));
    }
  }

  async remove(c: CategoryRow): Promise<void> {
    if (!confirm(`Delete category "${c.name}"?`)) return;
    this.errorMsg.set(null);
    try {
      await firstValueFrom(this.http.delete(`/api/categories/${c.id}`));
      await this.catService.load();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Cannot delete category.'));
    }
  }
}
