import { Component, HostListener, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage } from '../../core/api-error';
import { CategoriesService } from '../../core/categories/categories.service';
import { CategoryRow } from '../../core/models';
import { ConfirmDialogService } from '../../shared/ui/confirm-dialog/confirm-dialog.service';
import { CategoriesApiService } from './data/categories-api.service';

@Component({
  selector: 'app-categories-page',
  imports: [FormsModule],
  templateUrl: './categories.page.html',
  styleUrl: './categories.page.scss',
})
export class CategoriesPage implements OnInit {
  private readonly api = inject(CategoriesApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  readonly catService = inject(CategoriesService);

  newName = '';
  editingName = '';
  readonly creating = signal(false);
  readonly saving = signal(false);
  readonly editingId = signal<string | null>(null);
  readonly errorMsg = signal<string | null>(null);
  readonly dialogError = signal<string | null>(null);

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.creating()) this.cancelCreate();
  }

  async ngOnInit(): Promise<void> {
    await this.catService.load();
  }

  openCreate(): void {
    this.creating.set(true);
    this.newName = '';
    this.dialogError.set(null);
  }

  cancelCreate(): void {
    this.creating.set(false);
    this.newName = '';
    this.dialogError.set(null);
  }

  async create(): Promise<void> {
    const trimmed = this.newName.trim();
    if (!trimmed || this.saving()) return;
    this.saving.set(true);
    this.dialogError.set(null);
    try {
      await this.api.create(trimmed);
      this.newName = '';
      this.creating.set(false);
      await this.catService.load();
    } catch (err) {
      this.dialogError.set(apiErrorMessage(err, 'Failed to create category.'));
    } finally {
      this.saving.set(false);
    }
  }

  startRename(c: CategoryRow): void {
    this.editingId.set(c.id);
    this.editingName = c.name;
  }

  cancelRename(): void {
    this.editingId.set(null);
    this.editingName = '';
  }

  async saveRename(c: CategoryRow): Promise<void> {
    const trimmed = this.editingName.trim();
    if (!trimmed) return;
    this.errorMsg.set(null);
    try {
      await this.api.update(c.id, { name: trimmed });
      this.editingId.set(null);
      await this.catService.load();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Rename failed.'));
    }
  }

  async toggle(c: CategoryRow): Promise<void> {
    this.errorMsg.set(null);
    try {
      await this.api.update(c.id, { is_active: !c.is_active });
      await this.catService.load();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to update category.'));
    }
  }

  async remove(c: CategoryRow): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: 'Delete category?',
      message: `"${c.name}" will be permanently removed. Make sure no documents depend on it.`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    this.errorMsg.set(null);
    try {
      await this.api.remove(c.id);
      await this.catService.load();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Cannot delete category.'));
    }
  }
}
