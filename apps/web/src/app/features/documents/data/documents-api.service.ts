import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  DocumentChunkRow,
  DocumentDetailResponse,
  DocumentPreviewResponse,
  DocumentRow,
} from '../../../core/models';

@Injectable({ providedIn: 'root' })
export class DocumentsApiService {
  private readonly http = inject(HttpClient);

  list(params: {
    status: string;
    sort: string;
    search?: string;
    category_id?: string;
  }): Promise<{ documents: DocumentRow[] }> {
    const qs = new URLSearchParams({ status: params.status, sort: params.sort });
    if (params.search?.trim()) qs.set('search', params.search.trim());
    if (params.category_id) qs.set('category_id', params.category_id);
    return firstValueFrom(this.http.get<{ documents: DocumentRow[] }>(`/api/documents?${qs.toString()}`));
  }

  getDetail(id: string): Promise<DocumentDetailResponse> {
    return firstValueFrom(this.http.get<DocumentDetailResponse>(`/api/documents/${id}`));
  }

  upload(form: FormData): Promise<unknown> {
    return firstValueFrom(this.http.post('/api/documents/upload', form));
  }

  retry(id: string): Promise<unknown> {
    return firstValueFrom(this.http.post(`/api/documents/${id}/retry`, {}));
  }

  update(id: string, body: { title?: string; category_id?: string; is_active?: boolean }): Promise<unknown> {
    return firstValueFrom(this.http.patch(`/api/documents/${id}`, body));
  }

  purge(id: string): Promise<unknown> {
    return firstValueFrom(this.http.delete(`/api/documents/${id}`));
  }

  getPreview(docId: string, versionId: string): Promise<DocumentPreviewResponse> {
    return firstValueFrom(
      this.http.get<DocumentPreviewResponse>(`/api/documents/${docId}/versions/${versionId}/preview`),
    );
  }

  getChunks(docId: string, versionId: string): Promise<{ chunks: DocumentChunkRow[] }> {
    return firstValueFrom(
      this.http.get<{ chunks: DocumentChunkRow[] }>(`/api/documents/${docId}/versions/${versionId}/chunks`),
    );
  }

  getFileBlob(docId: string, versionId: string, download = false): Promise<Blob> {
    const suffix = download ? '?download=1' : '';
    return firstValueFrom(
      this.http.get(`/api/documents/${docId}/versions/${versionId}/file${suffix}`, {
        responseType: 'blob',
      }),
    );
  }
}
