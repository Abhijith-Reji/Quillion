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

  getAdminConfig(): Promise<{ config: AdminAiConfig; stats: { current_users: number } }> {
    return firstValueFrom(
      this.http.get<{ config: AdminAiConfig; stats: { current_users: number } }>('/api/admin/config'),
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
}
