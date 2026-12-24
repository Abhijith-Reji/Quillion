import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage } from '../../core/api-error';
import { CategoriesService } from '../../core/categories/categories.service';
import { CategoryRow } from '../../core/models';
import { CategoriesApiService } from './data/categories-api.service';

@Component({
  selector: 'app-categories-page',
  imports: [FormsModule],
  templateUrl: './categories.page.html',
  styleUrl: './categories.page.scss',
})
export class CategoriesPage implements OnInit {
  private readonly api = inject(CategoriesApiService);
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
      await this.api.create(this.newName.trim());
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
      await this.api.update(c.id, { name: this.editingName.trim() });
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
    if (!confirm(`Delete category "${c.name}"?`)) return;
    this.errorMsg.set(null);
    try {
      await this.api.remove(c.id);
      await this.catService.load();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Cannot delete category.'));
    }
  }
}
