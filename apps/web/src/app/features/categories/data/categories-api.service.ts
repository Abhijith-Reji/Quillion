import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class CategoriesApiService {
  private readonly http = inject(HttpClient);

  create(name: string): Promise<unknown> {
    return firstValueFrom(this.http.post('/api/categories', { name }));
  }

  update(id: string, body: { name?: string; is_active?: boolean }): Promise<unknown> {
    return firstValueFrom(this.http.patch(`/api/categories/${id}`, body));
  }

  remove(id: string): Promise<unknown> {
    return firstValueFrom(this.http.delete(`/api/categories/${id}`));
  }
}
