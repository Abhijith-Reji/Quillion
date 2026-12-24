import { withTenantTx } from '../../db/pool.js';
import { ApiError } from '../../lib/errors.js';
import type { AuthContext } from '../../lib/jwt.js';

export async function listConversations(auth: AuthContext, search?: string) {
  return withTenantTx(auth, async (client) => {
    const params: unknown[] = [auth.tenantId, auth.userId];
    let whereExtra = '';
    if (search) {
      params.push(`%${search}%`);
      whereExtra = `AND c.title ILIKE $3`;
    }
    const res = await client.query(
      `SELECT c.id, c.title, c.scope_json, c.is_pinned, c.created_at, c.updated_at,
              COUNT(m.id)::int AS message_count
       FROM conversations c
       LEFT JOIN messages m ON m.conversation_id = c.id
       WHERE c.tenant_id = $1 AND c.user_id = $2 ${whereExtra}
       GROUP BY c.id
       ORDER BY c.is_pinned DESC, c.updated_at DESC
       LIMIT 100`,
      params,
    );
    return { conversations: res.rows };
  });
}

export async function exportConversations(auth: AuthContext, format: 'json' | 'md') {
  const payload = await withTenantTx(auth, async (client) => {
    const convRes = await client.query<{
      id: string;
      title: string;
      is_pinned: boolean;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, title, is_pinned, created_at, updated_at
       FROM conversations WHERE tenant_id = $1 AND user_id = $2 ORDER BY updated_at DESC`,
      [auth.tenantId, auth.userId],
    );

    const msgRes = await client.query<{
      id: string;
      conversation_id: string;
      role: string;
      content: string;
      citations_json: Array<{ title?: string; page?: number; heading?: string }>;
      created_at: string;
    }>(
      `SELECT id, conversation_id, role, content, citations_json, created_at
       FROM messages WHERE tenant_id = $1 AND user_id = $2 ORDER BY created_at ASC`,
      [auth.tenantId, auth.userId],
    );

    const byConv = new Map<string, typeof msgRes.rows>();
    for (const m of msgRes.rows) {
      const list = byConv.get(m.conversation_id) || [];
      list.push(m);
      byConv.set(m.conversation_id, list);
    }

    return {
      exported_at: new Date().toISOString(),
      conversation_count: convRes.rows.length,
      conversations: convRes.rows.map((c) => ({ ...c, messages: byConv.get(c.id) || [] })),
    };
  });

  if (format === 'md') {
    const lines: string[] = [
      '# Quillion — Chat History Export',
      '',
      `Exported: ${payload.exported_at}  `,
      `Conversations: ${payload.conversation_count}`,
      '',
      '---',
      '',
    ];
    for (const conv of payload.conversations) {
      lines.push(`## ${conv.title}${conv.is_pinned ? ' (Pinned)' : ''}`);
      lines.push(`*Updated: ${conv.updated_at}*`, '');
      for (const msg of conv.messages) {
        lines.push(`### ${msg.role === 'user' ? 'You' : 'Quillion'}`);
        lines.push(msg.content);
        if (msg.citations_json?.length) {
          const cites = msg.citations_json
            .map((s) => `${s.title || 'Document'}${s.page ? ` (p. ${s.page})` : s.heading ? ` (${s.heading})` : ''}`)
            .join('; ');
          lines.push('', `> Sources: ${cites}`);
        }
        lines.push('');
      }
      lines.push('---', '');
    }
    return {
      contentType: 'text/markdown; charset=utf-8',
      filename: 'quillion-chat-history.md',
      body: lines.join('\n'),
    };
  }

  return {
    contentType: 'application/json; charset=utf-8',
    filename: 'quillion-chat-history.json',
    body: JSON.stringify(payload, null, 2),
  };
}

export async function getConversationById(auth: AuthContext, id: string) {
  return withTenantTx(auth, async (client) => {
    const convRes = await client.query(
      `SELECT id, title, scope_json, is_pinned, created_at, updated_at
       FROM conversations WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
      [id, auth.tenantId, auth.userId],
    );
    if (convRes.rowCount === 0) throw new ApiError(404, 'Conversation not found');

    const msgRes = await client.query(
      `SELECT id, role, content, citations_json, created_at
       FROM messages WHERE conversation_id = $1 AND tenant_id = $2 AND user_id = $3
       ORDER BY created_at ASC`,
      [id, auth.tenantId, auth.userId],
    );
    return { conversation: convRes.rows[0], messages: msgRes.rows };
  });
}

export async function updateConversation(
  auth: AuthContext,
  id: string,
  input: { title?: string; is_pinned?: boolean },
) {
  return withTenantTx(auth, async (client) => {
    const res = await client.query(
      `UPDATE conversations
       SET title = COALESCE($2, title), is_pinned = COALESCE($3, is_pinned), updated_at = now()
       WHERE id = $1 AND tenant_id = $4 AND user_id = $5
       RETURNING id, title, scope_json, is_pinned, created_at, updated_at`,
      [id, input.title ?? null, input.is_pinned ?? null, auth.tenantId, auth.userId],
    );
    if (res.rowCount === 0) throw new ApiError(404, 'Conversation not found');
    return { conversation: res.rows[0] };
  });
}

export async function deleteConversation(auth: AuthContext, id: string) {
  return withTenantTx(auth, async (client) => {
    const res = await client.query(
      `DELETE FROM conversations WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
      [id, auth.tenantId, auth.userId],
    );
    if (res.rowCount === 0) throw new ApiError(404, 'Conversation not found');
    return { ok: true };
  });
}
