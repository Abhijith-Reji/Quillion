import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { CategoryRow } from '../models';

@Injectable({ providedIn: 'root' })
export class CategoriesService {
  private readonly http = inject(HttpClient);
  readonly categories = signal<CategoryRow[]>([]);

  async load(): Promise<CategoryRow[]> {
    const res = await firstValueFrom(this.http.get<{ categories: CategoryRow[] }>('/api/categories'));
    this.categories.set(res.categories);
    return res.categories;
  }
}
