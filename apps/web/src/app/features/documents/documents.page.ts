import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { apiErrorMessage, formatBytes } from '../../core/api-error';
import { CategoriesService } from '../../core/categories/categories.service';
import { DocumentRow } from '../../core/models';
import { CurrentUserService } from '../../core/user/current-user.service';
import { DocumentsApiService } from './data/documents-api.service';

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

@Component({
  selector: 'app-documents-page',
  imports: [FormsModule, RouterLink],
  templateUrl: './documents.page.html',
  styleUrl: './documents.page.scss',
})
export class DocumentsPage implements OnInit, OnDestroy {
  private readonly api = inject(DocumentsApiService);
  private readonly userService = inject(CurrentUserService);
  readonly catService = inject(CategoriesService);

  readonly documents = signal<DocumentRow[]>([]);
  readonly showUpload = signal(false);
  readonly uploading = signal(false);
  readonly errorMsg = signal<string | null>(null);
  readonly successMsg = signal<string | null>(null);

  readonly statuses = ['all', 'active', 'processing', 'failed', 'inactive'] as const;
  statusFilter: (typeof this.statuses)[number] = 'all';
  categoryFilter = '';
  sortOrder: 'newest' | 'oldest' | 'title' | 'size' = 'newest';
  search = '';

  selectedFile: File | null = null;
  uploadCategoryId = '';
  uploadTitle = '';
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  async ngOnInit(): Promise<void> {
    const cats = await this.catService.load();
    const def = cats.find((c) => c.is_default);
    if (def) this.uploadCategoryId = def.id;
    await this.load();
    this.pollTimer = setInterval(() => {
      if (this.documents().some((d) => d.latest_status === 'processing')) {
        void this.load();
      }
    }, 3000);
  }

  ngOnDestroy(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
  }

  fmtBytes(b: number): string {
    return formatBytes(b);
  }

  async load(): Promise<void> {
    try {
      const res = await this.api.list({
        status: this.statusFilter,
        sort: this.sortOrder,
        search: this.search,
        category_id: this.categoryFilter || undefined,
      });
      this.documents.set(res.documents);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to load documents.'));
    }
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.selectedFile = input.files?.[0] || null;
  }

  async upload(): Promise<void> {
    if (!this.selectedFile) return;
    this.errorMsg.set(null);
    this.successMsg.set(null);

    if (this.selectedFile.size > MAX_UPLOAD_BYTES) {
      this.errorMsg.set('File exceeds the 50 MB upload limit.');
      return;
    }

    const form = new FormData();
    if (this.uploadCategoryId) form.append('category_id', this.uploadCategoryId);
    if (this.uploadTitle.trim()) form.append('title', this.uploadTitle.trim());
    form.append('file', this.selectedFile);

    this.uploading.set(true);
    try {
      await this.api.upload(form);
      this.successMsg.set(`Queued "${this.selectedFile.name}" for background indexing.`);
      this.selectedFile = null;
      this.uploadTitle = '';
      this.showUpload.set(false);
      await Promise.all([this.load(), this.userService.load(), this.catService.load()]);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Upload failed.'));
    } finally {
      this.uploading.set(false);
    }
  }

  async retry(doc: DocumentRow): Promise<void> {
    try {
      await this.api.retry(doc.id);
      await this.load();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Retry failed.'));
    }
  }

  async toggleActive(doc: DocumentRow): Promise<void> {
    try {
      await this.api.update(doc.id, { is_active: !doc.is_active });
      await this.load();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to update document status.'));
    }
  }

  async purge(doc: DocumentRow): Promise<void> {
    if (!confirm(`Permanently delete "${doc.title}" and all its versions/chunks?`)) return;
    try {
      await this.api.purge(doc.id);
      this.successMsg.set(`Deleted "${doc.title}".`);
      await Promise.all([this.load(), this.userService.load(), this.catService.load()]);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to delete document.'));
    }
  }
}
