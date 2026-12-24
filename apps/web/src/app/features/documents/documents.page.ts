import { HttpClient } from '@angular/common/http';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage, formatBytes } from '../../core/api-error';
import { CategoriesService } from '../../core/categories/categories.service';
import { DocumentRow } from '../../core/models';
import { CurrentUserService } from '../../core/user/current-user.service';

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

@Component({
  selector: 'app-documents-page',
  imports: [FormsModule],
  template: `
    <div class="page-wrap">
      <header class="page-head">
        <div>
          <h1>Documents Library</h1>
          <p class="muted">Upload PDF (text-layer), DOCX, TXT, or Markdown files (50 MB max per file).</p>
        </div>
        <button type="button" class="btn btn-primary" (click)="showUpload.set(!showUpload())">
          <span class="material-symbols-outlined">upload_file</span>
          <span>{{ showUpload() ? 'Close Upload' : 'Upload Document' }}</span>
        </button>
      </header>

      @if (errorMsg()) {
        <div class="alert-error">
          <span class="material-symbols-outlined">error</span>
          <span>{{ errorMsg() }}</span>
        </div>
      }
      @if (successMsg()) {
        <div class="alert-success">
          <span class="material-symbols-outlined">check_circle</span>
          <span>{{ successMsg() }}</span>
        </div>
      }

      @if (showUpload()) {
        <section class="card upload-card">
          <h3>Upload to your workspace</h3>
          <div class="upload-grid">
            <label class="field-label">
              File (PDF, DOCX, TXT, MD)
              <input class="input" type="file" accept=".pdf,.docx,.txt,.md,.markdown" (change)="onFileSelected($event)" />
            </label>
            <label class="field-label">
              Category
              <select class="select" [(ngModel)]="uploadCategoryId">
                @for (cat of catService.categories(); track cat.id) {
                  @if (cat.is_active) {
                    <option [value]="cat.id">{{ cat.name }}</option>
                  }
                }
              </select>
            </label>
            <label class="field-label">
              Title (optional)
              <input class="input" type="text" [(ngModel)]="uploadTitle" placeholder="Defaults to filename" />
            </label>
          </div>
          <div class="upload-foot">
            <span class="muted mono">
              @if (selectedFile) {
                {{ selectedFile.name }} · {{ fmtBytes(selectedFile.size) }}
              } @else {
                No file selected
              }
            </span>
            <button type="button" class="btn btn-primary" [disabled]="!selectedFile || uploading()" (click)="upload()">
              {{ uploading() ? 'Uploading...' : 'Queue Ingestion' }}
            </button>
          </div>
        </section>
      }

      <div class="toolbar">
        <input
          class="input search-input"
          type="search"
          [(ngModel)]="search"
          (ngModelChange)="load()"
          placeholder="Search title or filename..."
        />
        <div class="chips">
          @for (s of statuses; track s) {
            <button
              type="button"
              class="chip"
              [class.active]="statusFilter === s"
              (click)="statusFilter = s; load()"
            >
              {{ s }}
            </button>
          }
        </div>
      </div>

      <section class="card table-card">
        @if (documents().length === 0) {
          <div class="empty-row muted">No documents match your filter yet.</div>
        } @else {
          <table class="data-table">
            <thead>
              <tr>
                <th>Title</th>
                <th>Category</th>
                <th>Status</th>
                <th>Version</th>
                <th>Chunks</th>
                <th>Size</th>
                <th class="right">Actions</th>
              </tr>
            </thead>
            <tbody>
              @for (doc of documents(); track doc.id) {
                <tr>
                  <td>
                    <div class="doc-title">{{ doc.title }}</div>
                    <div class="muted mono doc-sub">{{ doc.original_filename }}</div>
                  </td>
                  <td><span class="badge badge-neutral">{{ doc.category_name }}</span></td>
                  <td>
                    @if (!doc.is_active) {
                      <span class="badge badge-neutral">Inactive</span>
                    } @else if (doc.latest_status === 'processing') {
                      <span class="badge badge-warning">Processing</span>
                    } @else if (doc.latest_status === 'failed') {
                      <span class="badge badge-error" [title]="doc.latest_error || ''">Failed</span>
                    } @else {
                      <span class="badge badge-primary">Active</span>
                    }
                    @if (doc.latest_status === 'failed' && doc.latest_error) {
                      <div class="err-hint">{{ doc.latest_error }}</div>
                    }
                  </td>
                  <td class="mono">v{{ doc.active_version_number || doc.latest_version_number || 1 }}</td>
                  <td class="mono">{{ doc.active_chunk_count ?? 0 }}</td>
                  <td class="mono">{{ fmtBytes(doc.size_bytes) }}</td>
                  <td class="right actions-cell">
                    @if (doc.latest_status === 'failed') {
                      <button type="button" class="btn btn-warning btn-icon" title="Retry indexing" (click)="retry(doc)">
                        <span class="material-symbols-outlined">refresh</span>
                      </button>
                    }
                    <button
                      type="button"
                      class="btn btn-secondary btn-icon"
                      [title]="doc.is_active ? 'Soft deactivate' : 'Reactivate'"
                      (click)="toggleActive(doc)"
                    >
                      <span class="material-symbols-outlined">{{ doc.is_active ? 'visibility_off' : 'visibility' }}</span>
                    </button>
                    <button type="button" class="btn btn-danger btn-icon" title="Hard purge" (click)="purge(doc)">
                      <span class="material-symbols-outlined">delete_forever</span>
                    </button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        }
      </section>
    </div>
  `,
  styles: `
    .page-wrap { max-width: 1120px; margin: 0 auto; padding: 28px 24px; display: flex; flex-direction: column; gap: 20px; }
    .page-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
    .page-head h1 { font-size: 24px; }
    .page-head p { margin: 4px 0 0; font-size: 13px; }
    .upload-card { padding: 20px; display: flex; flex-direction: column; gap: 14px; }
    .upload-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
    .upload-foot { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
    .toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .search-input { max-width: 340px; }
    .chips { display: flex; gap: 6px; flex-wrap: wrap; }
    .chip {
      text-transform: capitalize;
      padding: 5px 12px;
      border-radius: 9999px;
      border: 1px solid var(--q-border);
      background: var(--q-bg-surface);
      color: var(--q-text-muted);
      cursor: pointer;
      font-size: 12px;
    }
    .chip.active { background: var(--q-primary-container); color: var(--q-on-primary-container); border-color: var(--q-primary); }
    .table-card { overflow-x: auto; }
    .data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .data-table th, .data-table td { padding: 12px 16px; border-bottom: 1px solid var(--q-border); text-align: left; }
    .data-table th { color: var(--q-text-muted); font-size: 12px; font-weight: 500; }
    .data-table tr:last-child td { border-bottom: none; }
    .right { text-align: right !important; }
    .actions-cell { white-space: nowrap; display: flex; gap: 6px; justify-content: flex-end; }
    .doc-title { font-weight: 500; }
    .doc-sub { font-size: 11px; }
    .err-hint { font-size: 11px; color: var(--q-error); max-width: 240px; margin-top: 4px; }
    .empty-row { padding: 36px; text-align: center; }
  `,
})
export class DocumentsPage implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  readonly catService = inject(CategoriesService);
  private readonly userService = inject(CurrentUserService);

  readonly documents = signal<DocumentRow[]>([]);
  readonly showUpload = signal(false);
  readonly uploading = signal(false);
  readonly errorMsg = signal<string | null>(null);
  readonly successMsg = signal<string | null>(null);

  readonly statuses = ['all', 'active', 'processing', 'failed', 'inactive'] as const;
  statusFilter: (typeof this.statuses)[number] = 'all';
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
      const params = new URLSearchParams({ status: this.statusFilter });
      if (this.search.trim()) params.set('search', this.search.trim());
      const res = await firstValueFrom(
        this.http.get<{ documents: DocumentRow[] }>(`/api/documents?${params.toString()}`),
      );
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
      await firstValueFrom(this.http.post('/api/documents/upload', form));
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
      await firstValueFrom(this.http.post(`/api/documents/${doc.id}/retry`, {}));
      await this.load();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Retry failed.'));
    }
  }

  async toggleActive(doc: DocumentRow): Promise<void> {
    try {
      await firstValueFrom(this.http.patch(`/api/documents/${doc.id}`, { is_active: !doc.is_active }));
      await this.load();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to update document status.'));
    }
  }

  async purge(doc: DocumentRow): Promise<void> {
    if (!confirm(`Permanently delete "${doc.title}" and all its versions/chunks?`)) return;
    try {
      await firstValueFrom(this.http.delete(`/api/documents/${doc.id}`));
      this.successMsg.set(`Deleted "${doc.title}".`);
      await Promise.all([this.load(), this.userService.load(), this.catService.load()]);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to delete document.'));
    }
  }
}
