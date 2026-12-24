import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../../lib/auth-hooks.js';
import { categoryIdSchema, createCategorySchema, patchCategorySchema } from './categories.schemas.js';
import { createCategory, deleteCategory, listCategories, updateCategory } from './categories.service.js';

export async function categoryRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/categories', { preHandler: [requireAuth] }, (req) => listCategories(req.auth!));

  app.post('/api/categories', { preHandler: [requireAuth] }, async (req, reply) => {
    const body = createCategorySchema.parse(req.body);
    const result = await createCategory(req.auth!, body.name);
    reply.code(201);
    return result;
  });

  app.patch('/api/categories/:id', { preHandler: [requireAuth] }, (req) => {
    const { id } = categoryIdSchema.parse(req.params);
    const body = patchCategorySchema.parse(req.body);
    return updateCategory(req.auth!, id, body);
  });

  app.delete('/api/categories/:id', { preHandler: [requireAuth] }, (req) => {
    const { id } = categoryIdSchema.parse(req.params);
    return deleteCategory(req.auth!, id);
  });
}
