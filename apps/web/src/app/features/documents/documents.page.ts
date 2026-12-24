import { Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { apiErrorMessage, formatBytes } from '../../core/api-error';
import { CategoriesService } from '../../core/categories/categories.service';
import { DocumentRow } from '../../core/models';
import { CurrentUserService } from '../../core/user/current-user.service';
import { ConfirmDialogService } from '../../shared/ui/confirm-dialog/confirm-dialog.service';
import { SelectComponent, SelectOption } from '../../shared/ui/select/select.component';
import { DocumentsApiService } from './data/documents-api.service';

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

@Component({
  selector: 'app-documents-page',
  imports: [FormsModule, RouterLink, SelectComponent],
  templateUrl: './documents.page.html',
  styleUrl: './documents.page.scss',
})
export class DocumentsPage implements OnInit, OnDestroy {
  private readonly api = inject(DocumentsApiService);
  private readonly userService = inject(CurrentUserService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  readonly catService = inject(CategoriesService);

  readonly documents = signal<DocumentRow[]>([]);
  readonly showUpload = signal(false);
  readonly uploading = signal(false);
  readonly dragActive = signal(false);
  readonly errorMsg = signal<string | null>(null);
  readonly dialogError = signal<string | null>(null);
  readonly successMsg = signal<string | null>(null);

  readonly statuses = ['all', 'active', 'processing', 'failed', 'inactive'] as const;
  readonly sortOptions: SelectOption[] = [
    { value: 'newest', label: 'Newest' },
    { value: 'oldest', label: 'Oldest' },
    { value: 'title', label: 'Title (A–Z)' },
    { value: 'size', label: 'Largest' },
  ];
  readonly uploadCategoryOptions = computed<SelectOption[]>(() =>
    this.catService
      .categories()
      .filter((c) => c.is_active)
      .map((c) => ({ value: c.id, label: c.name })),
  );
  readonly filterCategoryOptions = computed<SelectOption[]>(() => [
    { value: '', label: 'All categories' },
    ...this.catService.categories().map((c) => ({ value: c.id, label: c.name })),
  ]);
  statusFilter: (typeof this.statuses)[number] = 'all';
  categoryFilter = '';
  sortOrder: 'newest' | 'oldest' | 'title' | 'size' = 'newest';
  search = '';

  selectedFile: File | null = null;
  uploadCategoryId = '';
  uploadTitle = '';
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.showUpload() && !this.uploading()) this.closeUpload();
  }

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

  openUpload(): void {
    this.selectedFile = null;
    this.uploadTitle = '';
    this.dialogError.set(null);
    this.dragActive.set(false);
    this.showUpload.set(true);
  }

  closeUpload(): void {
    if (this.uploading()) return;
    this.showUpload.set(false);
    this.dragActive.set(false);
    this.dialogError.set(null);
  }

  onSortChange(value: string): void {
    this.sortOrder = value as 'newest' | 'oldest' | 'title' | 'size';
    void this.load();
  }

  onCategoryFilterChange(value: string): void {
    this.categoryFilter = value;
    void this.load();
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
    this.setFile(input.files?.[0] || null);
    input.value = '';
  }

  onDropFile(event: DragEvent): void {
    event.preventDefault();
    this.dragActive.set(false);
    const file = event.dataTransfer?.files?.[0] || null;
    this.setFile(file);
  }

  onDragOverDropzone(event: DragEvent): void {
    event.preventDefault();
    this.dragActive.set(true);
  }

  clearFile(): void {
    this.selectedFile = null;
    this.dialogError.set(null);
  }

  private setFile(file: File | null): void {
    this.dialogError.set(null);
    if (file && file.size > MAX_UPLOAD_BYTES) {
      this.dialogError.set('File exceeds the 50 MB upload limit.');
      this.selectedFile = null;
      return;
    }
    this.selectedFile = file;
  }

  async upload(): Promise<void> {
    if (!this.selectedFile || this.uploading()) return;
    this.dialogError.set(null);
    this.successMsg.set(null);

    const form = new FormData();
    if (this.uploadCategoryId) form.append('category_id', this.uploadCategoryId);
    if (this.uploadTitle.trim()) form.append('title', this.uploadTitle.trim());
    form.append('file', this.selectedFile);

    this.uploading.set(true);
    try {
      await this.api.upload(form);
      this.successMsg.set(`Uploaded "${this.selectedFile.name}". Indexing in the background.`);
      this.selectedFile = null;
      this.uploadTitle = '';
      this.showUpload.set(false);
      await Promise.all([this.load(), this.userService.load(), this.catService.load()]);
    } catch (err) {
      this.dialogError.set(apiErrorMessage(err, 'Upload failed.'));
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
    const ok = await this.confirmDialog.confirm({
      title: 'Delete document?',
      message: `"${doc.title}" and all of its versions and indexed chunks will be permanently deleted.`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await this.api.purge(doc.id);
      this.successMsg.set(`Deleted "${doc.title}".`);
      await Promise.all([this.load(), this.userService.load(), this.catService.load()]);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to delete document.'));
    }
  }
}
