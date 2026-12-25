import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  AdminAiConfig,
  AdminUserStorageRow,
  InstanceAiSummary,
  WorkspaceAiSettings,
} from '../../../core/models';

@Injectable({ providedIn: 'root' })
export class SettingsApiService {
  private readonly http = inject(HttpClient);

  getWorkspace(): Promise<{ workspace: WorkspaceAiSettings; instance_summary: InstanceAiSummary }> {
    return firstValueFrom(
      this.http.get<{ workspace: WorkspaceAiSettings; instance_summary: InstanceAiSummary }>('/api/settings'),
    );
  }

  saveWorkspace(payload: WorkspaceAiSettings): Promise<{ workspace: WorkspaceAiSettings }> {
    return firstValueFrom(this.http.put<{ workspace: WorkspaceAiSettings }>('/api/settings', payload));
  }

  getAdminConfig(): Promise<{
    config: AdminAiConfig;
    stats: {
      current_users: number;
      total_documents: number;
      active_documents: number;
      active_chunks: number;
      mismatched_chunks: number;
    };
  }> {
    return firstValueFrom(
      this.http.get<{
        config: AdminAiConfig;
        stats: {
          current_users: number;
          total_documents: number;
          active_documents: number;
          active_chunks: number;
          mismatched_chunks: number;
        };
      }>('/api/admin/config'),
    );
  }

  reindexActiveDocuments(): Promise<{ queued_count: number; active_documents: number }> {
    return firstValueFrom(
      this.http.post<{ queued_count: number; active_documents: number }>('/api/admin/reindex', {}),
    );
  }

  saveAdminConfig(payload: Record<string, unknown>): Promise<{ config: AdminAiConfig }> {
    return firstValueFrom(this.http.put<{ config: AdminAiConfig }>('/api/admin/config', payload));
  }

  testConnection(endpointUrl: string): Promise<{ ok: boolean; latency_ms: number; models: string[] }> {
    return firstValueFrom(
      this.http.post<{ ok: boolean; latency_ms: number; models: string[] }>('/api/admin/test-connection', {
        endpoint_url: endpointUrl,
      }),
    );
  }

  getUsersStorage(): Promise<{
    users: AdminUserStorageRow[];
    totals: { storage_used_bytes: number; storage_quota_bytes: number };
  }> {
    return firstValueFrom(
      this.http.get<{
        users: AdminUserStorageRow[];
        totals: { storage_used_bytes: number; storage_quota_bytes: number };
      }>('/api/admin/users/storage'),
    );
  }

  updateAdminUser(
    userId: string,
    payload: { status?: 'active' | 'suspended'; storage_quota_bytes?: number },
  ): Promise<{ user: { id: string; status: string; storage_quota_bytes: number } }> {
    return firstValueFrom(
      this.http.patch<{ user: { id: string; status: string; storage_quota_bytes: number } }>(
        `/api/admin/users/${userId}`,
        payload,
      ),
    );
  }

  resetAdminUserPassword(userId: string, newPassword: string): Promise<{ ok: boolean }> {
    return firstValueFrom(
      this.http.post<{ ok: boolean }>(`/api/admin/users/${userId}/reset-password`, {
        new_password: newPassword,
      }),
    );
  }
}
