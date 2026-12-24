import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { apiErrorMessage, formatBytes } from '../../core/api-error';
import { CategoriesService } from '../../core/categories/categories.service';
import {
  DocumentChunkRow,
  DocumentDetailResponse,
  DocumentPreviewResponse,
  DocumentVersionRow,
} from '../../core/models';
import { SafeMarkdownPipe } from '../../core/safe-markdown.pipe';
import { CurrentUserService } from '../../core/user/current-user.service';
import { ConfirmDialogService } from '../../shared/ui/confirm-dialog/confirm-dialog.service';
import { SelectComponent, SelectOption } from '../../shared/ui/select/select.component';
import { DocumentsApiService } from './data/documents-api.service';

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

@Component({
  selector: 'app-document-detail-page',
  imports: [FormsModule, SafeMarkdownPipe, SelectComponent],
  templateUrl: './document-detail.page.html',
  styleUrl: './document-detail.page.scss',
})
export class DocumentDetailPage implements OnInit, OnDestroy {
  private readonly api = inject(DocumentsApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly userService = inject(CurrentUserService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  readonly catService = inject(CategoriesService);

  readonly detail = signal<DocumentDetailResponse | null>(null);
  readonly versions = signal<DocumentVersionRow[]>([]);
  readonly selectedVersionId = signal<string | null>(null);
  readonly preview = signal<DocumentPreviewResponse | null>(null);
  readonly pdfSafeUrl = signal<SafeResourceUrl | null>(null);
  readonly chunks = signal<DocumentChunkRow[]>([]);
  readonly activeTab = signal<'preview' | 'chunks'>('preview');
  readonly previewLoading = signal(false);

  readonly showNewVersion = signal(false);
  readonly uploading = signal(false);
  readonly errorMsg = signal<string | null>(null);
  readonly successMsg = signal<string | null>(null);

  readonly citationPage = signal<number | null>(null);
  readonly citationHeading = signal<string | null>(null);
  readonly citationChunkId = signal<string | null>(null);
  readonly categoryOptions = computed<SelectOption[]>(() =>
    this.catService.categories().map((c) => ({ value: c.id, label: c.name })),
  );

  selectedFile: File | null = null;
  private docId = '';
  private rawBlobUrl: string | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  async ngOnInit(): Promise<void> {
    this.docId = this.route.snapshot.paramMap.get('id') || '';
    const qp = this.route.snapshot.queryParamMap;
    const qpVersion = qp.get('version');
    const qpPage = qp.get('page');
    const qpHeading = qp.get('heading');
    const qpChunk = qp.get('chunk');
    if (qpPage && Number.isFinite(Number(qpPage))) this.citationPage.set(Number(qpPage));
    if (qpHeading) this.citationHeading.set(qpHeading);
    if (qpChunk) this.citationChunkId.set(qpChunk);

    await this.catService.load();
    await this.loadDetail(qpVersion || undefined);

    if (qpChunk) {
      await this.switchToChunks();
      setTimeout(() => {
        document.getElementById(`chunk-${qpChunk}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 150);
    }

    this.pollTimer = setInterval(() => {
      if (this.hasProcessingVersion()) {
        void this.loadDetail(this.selectedVersionId() || undefined, true);
      }
    }, 3000);
  }

  ngOnDestroy(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.rawBlobUrl) URL.revokeObjectURL(this.rawBlobUrl);
  }

  fmtBytes(b: number): string {
    return formatBytes(b);
  }

  selectedVersion(): DocumentVersionRow | undefined {
    return this.versions().find((v) => v.id === this.selectedVersionId());
  }

  hasProcessingVersion(): boolean {
    return this.versions().some((v) => v.status === 'processing');
  }

  latestVersionNumber(): number {
    return this.versions()[0]?.version_number ?? 1;
  }

  activeVersionLabel(): string {
    const active = this.versions().find((v) => v.status === 'active');
    return active ? `v${active.version_number} (${active.chunk_count} chunks)` : 'none';
  }

  private async loadDetail(preferredVersionId?: string, silent = false): Promise<void> {
    try {
      const prevSelected = this.selectedVersion();
      const prevStatus = prevSelected?.status;
      const res = await this.api.getDetail(this.docId);
      this.detail.set(res);
      this.versions.set(res.versions);

      const targetId =
        preferredVersionId && res.versions.some((v) => v.id === preferredVersionId)
          ? preferredVersionId
          : res.document.active_version_id || res.versions[0]?.id;

      if (!targetId) return;
      const target = res.versions.find((v) => v.id === targetId);
      if (!target) return;

      const transitionedFromProcessing =
        silent && prevSelected?.id === target.id && prevStatus === 'processing' && target.status !== 'processing';

      if (!silent || transitionedFromProcessing) {
        await this.selectVersion(target);
      }
    } catch (err) {
      if (!silent) this.errorMsg.set(apiErrorMessage(err, 'Document not found.'));
    }
  }

  async selectVersion(v: DocumentVersionRow): Promise<void> {
    this.selectedVersionId.set(v.id);
    this.previewLoading.set(true);
    this.errorMsg.set(null);
    if (this.rawBlobUrl) {
      URL.revokeObjectURL(this.rawBlobUrl);
      this.rawBlobUrl = null;
      this.pdfSafeUrl.set(null);
    }

    try {
      const prev = await this.api.getPreview(this.docId, v.id);
      this.preview.set(prev);

      if (prev.kind === 'pdf') {
        const rawBlob = await this.api.getFileBlob(this.docId, v.id, false);
        const pdfBlob =
          rawBlob.type === 'application/pdf' ? rawBlob : new Blob([rawBlob], { type: 'application/pdf' });
        const hashParts = ['navpanes=0', 'view=FitH'];
        if (this.citationPage()) hashParts.unshift(`page=${this.citationPage()}`);
        this.rawBlobUrl = URL.createObjectURL(pdfBlob);
        this.pdfSafeUrl.set(
          this.sanitizer.bypassSecurityTrustResourceUrl(`${this.rawBlobUrl}#${hashParts.join('&')}`),
        );
      }

      const chunkRes = await this.api.getChunks(this.docId, v.id);
      this.chunks.set(chunkRes.chunks);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to load document preview.'));
    } finally {
      this.previewLoading.set(false);
    }
  }

  async switchToChunks(): Promise<void> {
    this.activeTab.set('chunks');
    const vid = this.selectedVersionId();
    if (!vid) return;
    try {
      const chunkRes = await this.api.getChunks(this.docId, vid);
      this.chunks.set(chunkRes.chunks);
    } catch {
      // Ignore silent refresh error
    }
  }

  openInNewTab(): void {
    if (!this.rawBlobUrl) return;
    window.open(this.rawBlobUrl, '_blank', 'noopener');
  }

  async downloadVersion(v: DocumentVersionRow): Promise<void> {
    try {
      const blob = await this.api.getFileBlob(this.docId, v.id, true);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = v.original_filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Download failed.'));
    }
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.selectedFile = input.files?.[0] || null;
  }

  async uploadVersion(): Promise<void> {
    if (!this.selectedFile) return;
    if (this.selectedFile.size > MAX_UPLOAD_BYTES) {
      this.errorMsg.set('File exceeds the 50 MB upload limit.');
      return;
    }
    this.uploading.set(true);
    this.errorMsg.set(null);
    this.successMsg.set(null);

    const form = new FormData();
    form.append('document_id', this.docId);
    form.append('file', this.selectedFile);

    try {
      await this.api.upload(form);
      this.successMsg.set('New version queued for background indexing. Current active version remains searchable.');
      this.selectedFile = null;
      this.showNewVersion.set(false);
      await Promise.all([this.loadDetail(), this.userService.load()]);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Version upload failed.'));
    } finally {
      this.uploading.set(false);
    }
  }

  async retryLatest(): Promise<void> {
    try {
      await this.api.retry(this.docId);
      await this.loadDetail();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Retry failed.'));
    }
  }

  async moveCategory(categoryId: string): Promise<void> {
    try {
      await this.api.update(this.docId, { category_id: categoryId });
      this.successMsg.set('Document moved and RAG chunk category index synced.');
      await Promise.all([this.loadDetail(this.selectedVersionId() || undefined, true), this.catService.load()]);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to move category.'));
    }
  }

  async toggleActive(): Promise<void> {
    const d = this.detail();
    if (!d) return;
    try {
      await this.api.update(this.docId, { is_active: !d.document.is_active });
      await this.loadDetail(this.selectedVersionId() || undefined, true);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to update status.'));
    }
  }

  async purgeDocument(): Promise<void> {
    const d = this.detail();
    if (!d) return;
    const ok = await this.confirmDialog.confirm({
      title: 'Purge document?',
      message: `"${d.document.title}" and all of its versions and indexed chunks will be permanently deleted.`,
      confirmLabel: 'Purge',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await this.api.purge(this.docId);
      await Promise.all([this.userService.load(), this.catService.load()]);
      await this.router.navigate(['/documents']);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to purge document.'));
    }
  }
}
