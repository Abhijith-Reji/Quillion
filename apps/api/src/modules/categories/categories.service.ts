import { withTenantTx } from '../../db/pool.js';
import { ApiError } from '../../lib/errors.js';
import type { AuthContext } from '../../lib/jwt.js';

export async function listCategories(auth: AuthContext) {
  return withTenantTx(auth, async (client) => {
    const res = await client.query(
      `SELECT c.id, c.name, c.is_default, c.is_active, c.created_at, c.updated_at,
              COUNT(d.id)::int AS document_count
       FROM categories c
       LEFT JOIN documents d ON d.category_id = c.id
       WHERE c.tenant_id = $1 AND c.user_id = $2
       GROUP BY c.id
       ORDER BY c.is_default DESC, LOWER(c.name) ASC`,
      [auth.tenantId, auth.userId],
    );
    return { categories: res.rows };
  });
}

export async function createCategory(auth: AuthContext, name: string) {
  return withTenantTx(auth, async (client) => {
    const dup = await client.query(
      `SELECT 1 FROM categories WHERE tenant_id = $1 AND user_id = $2 AND LOWER(name) = LOWER($3)`,
      [auth.tenantId, auth.userId, name],
    );
    if (dup.rowCount && dup.rowCount > 0) {
      throw new ApiError(409, 'A category with that name already exists');
    }
    const res = await client.query(
      `INSERT INTO categories (tenant_id, user_id, name, is_default, is_active)
       VALUES ($1, $2, $3, false, true)
       RETURNING id, name, is_default, is_active, created_at, updated_at`,
      [auth.tenantId, auth.userId, name],
    );
    return { category: { ...res.rows[0], document_count: 0 } };
  });
}

export async function updateCategory(
  auth: AuthContext,
  id: string,
  input: { name?: string; is_active?: boolean },
) {
  return withTenantTx(auth, async (client) => {
    const existing = await client.query<{ id: string; is_default: boolean; name: string }>(
      `SELECT id, is_default, name FROM categories WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
      [id, auth.tenantId, auth.userId],
    );
    if (existing.rowCount === 0) throw new ApiError(404, 'Category not found');
    const cat = existing.rows[0]!;
    if (cat.is_default) {
      throw new ApiError(400, 'The default General category cannot be renamed or deactivated');
    }

    if (input.name && input.name.toLowerCase() !== cat.name.toLowerCase()) {
      const dup = await client.query(
        `SELECT 1 FROM categories WHERE tenant_id = $1 AND user_id = $2 AND LOWER(name) = LOWER($3) AND id <> $4`,
        [auth.tenantId, auth.userId, input.name, id],
      );
      if (dup.rowCount && dup.rowCount > 0) {
        throw new ApiError(409, 'A category with that name already exists');
      }
    }

    const updated = await client.query(
      `UPDATE categories
       SET name = COALESCE($2, name), is_active = COALESCE($3, is_active), updated_at = now()
       WHERE id = $1 AND tenant_id = $4 AND user_id = $5
       RETURNING id, name, is_default, is_active, created_at, updated_at`,
      [id, input.name ?? null, input.is_active ?? null, auth.tenantId, auth.userId],
    );
    return { category: updated.rows[0] };
  });
}

export async function deleteCategory(auth: AuthContext, id: string) {
  return withTenantTx(auth, async (client) => {
    const existing = await client.query<{ id: string; is_default: boolean }>(
      `SELECT id, is_default FROM categories WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
      [id, auth.tenantId, auth.userId],
    );
    if (existing.rowCount === 0) throw new ApiError(404, 'Category not found');
    if (existing.rows[0]!.is_default) {
      throw new ApiError(400, 'The default General category cannot be deleted');
    }
    const docCount = await client.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM documents WHERE category_id = $1 AND tenant_id = $2 AND user_id = $3`,
      [id, auth.tenantId, auth.userId],
    );
    if (Number(docCount.rows[0]?.cnt ?? '0') > 0) {
      throw new ApiError(400, 'Move or delete documents in this category before deleting it');
    }
    await client.query(`DELETE FROM categories WHERE id = $1 AND tenant_id = $2 AND user_id = $3`, [
      id,
      auth.tenantId,
      auth.userId,
    ]);
    return { ok: true };
  });
}
