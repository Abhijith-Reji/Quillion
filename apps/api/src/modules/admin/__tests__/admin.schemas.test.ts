import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { adminResetPasswordSchema, adminUpdateUserSchema } from '../admin.schemas.js';

describe('admin user management schemas', () => {
  it('accepts valid status and quota updates', () => {
    assert.deepEqual(adminUpdateUserSchema.parse({ status: 'suspended' }), { status: 'suspended' });
    assert.deepEqual(adminUpdateUserSchema.parse({ storage_quota_bytes: 5 * 1024 * 1024 * 1024 }), {
      storage_quota_bytes: 5 * 1024 * 1024 * 1024,
    });
  });

  it('rejects empty update payload, negative quotas, and invalid status', () => {
    assert.equal(adminUpdateUserSchema.safeParse({}).success, false);
    assert.equal(adminUpdateUserSchema.safeParse({ storage_quota_bytes: -10 }).success, false);
    assert.equal(adminUpdateUserSchema.safeParse({ status: 'deleted' }).success, false);
  });

  it('validates admin password reset bounds (8–72 chars)', () => {
    assert.equal(adminResetPasswordSchema.safeParse({ new_password: 'short' }).success, false);
    assert.equal(adminResetPasswordSchema.safeParse({ new_password: 'a'.repeat(73) }).success, false);
    assert.equal(adminResetPasswordSchema.safeParse({ new_password: 'StrongPassword123!' }).success, true);
  });
});
