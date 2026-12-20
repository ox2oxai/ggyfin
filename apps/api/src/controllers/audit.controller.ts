import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { AuditRepository } from '../repositories/audit.repo.js';
import { UserRole } from '@nbfc/shared';
import { requireRole } from '../middleware/auth.js';

const auditRepo = new AuditRepository();

export async function auditRoutes(fastify: FastifyInstance) {
  /**
   * Super Admin IT, System Admin (CEO/Executive), & Authorizers: Search Immutable Audit Trail
   */
  fastify.get<{ Querystring: { limit?: string; offset?: string } }>(
    '/logs',
    {
      preHandler: [
        fastify.authenticate,
        requireRole(UserRole.SYSTEM_ADMIN, UserRole.SUPER_ADMIN_IT, UserRole.AUTHORIZER)
      ]
    },
    async (request, reply) => {
      const limit = Math.min(Math.max(1, Math.floor(Number(request.query.limit) || 100)), 500);
      const offset = Math.max(0, Math.floor(Number(request.query.offset) || 0));
      try {
        const logs = await auditRepo.list(limit, offset);
        return reply.status(200).send({
          success: true,
          statusCode: 200,
          data: logs
        });
      } catch {
        return reply.status(200).send({
          success: true,
          statusCode: 200,
          data: []
        });
      }
    }
  );
}
