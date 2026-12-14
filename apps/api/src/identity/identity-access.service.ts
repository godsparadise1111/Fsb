import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Role } from './entities/role.entity';
import { Organization } from '../organization/entities/organization.entity';
import { recordSecurityEvent } from '../auth/security-events';
import type { AuditContext } from './identity.service';

/**
 * Organization-scoped read/revoke operations that tenant administrators need to manage access from the web UI.
 * Every method verifies that the organization belongs to the caller's active tenant first.
 */
@Injectable()
export class IdentityAccessService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Role) private readonly roles: Repository<Role>,
    @InjectRepository(Organization) private readonly organizations: Repository<Organization>,
  ) {}

  private async requireOrganization(organizationId: string, tenantId?: string | null) {
    if (!tenantId) throw new ForbiddenException('An active tenant context is required');
    const organization = await this.organizations.findOne({ where: { id: organizationId, tenantId, isActive: true } });
    if (!organization) throw new NotFoundException('Organization not found');
    return organization;
  }

  /** Roles that may be granted inside an organization (ORGANIZATION scope only), with their permission codes. */
  async listAssignableRoles(organizationId: string, tenantId?: string | null) {
    await this.requireOrganization(organizationId, tenantId);
    const roles = await this.roles.find({ where: { isActive: true, scope: 'ORGANIZATION' }, relations: { permissions: true }, order: { name: 'ASC' } });
    return roles.map(role => ({
      id: role.id,
      code: role.code,
      name: role.name,
      description: role.description ?? null,
      permissions: (role.permissions ?? []).map(permission => permission.code).sort(),
    }));
  }

  /** Active role assignments inside one organization, limited to active members of the caller's tenant. */
  async listOrganizationRoleAssignments(organizationId: string, tenantId?: string | null) {
    await this.requireOrganization(organizationId, tenantId);
    return this.dataSource.query(
      `SELECT ur.id, ur."userId", ur."roleId", r.code AS "roleCode", r.name AS "roleName",
              u."firstName", u."lastName", u.username
         FROM user_roles ur
         JOIN roles r ON r.id = ur."roleId" AND r."isActive" = true AND r.scope = 'ORGANIZATION'
         JOIN users u ON u.id = ur."userId" AND u."isActive" = true
         JOIN tenant_memberships tm ON tm."userId" = u.id AND tm."tenantId" = $2 AND tm."isActive" = true
        WHERE ur."organizationId" = $1 AND ur."isActive" = true
        ORDER BY u."lastName", u."firstName", r.name`,
      [organizationId, tenantId],
    );
  }

  /** Deactivates one role assignment of the given organization. The organization is part of the lookup, so an id from another organization never matches. */
  async revokeRole(assignmentId: string, organizationId: string, tenantId: string | null | undefined, audit: AuditContext = {}) {
    await this.requireOrganization(organizationId, tenantId);
    const [assignment] = await this.dataSource.query(
      `SELECT ur.id, ur."userId", ur."roleId", r.code AS "roleCode"
         FROM user_roles ur JOIN roles r ON r.id = ur."roleId"
        WHERE ur.id = $1 AND ur."organizationId" = $2 AND ur."isActive" = true`,
      [assignmentId, organizationId],
    );
    if (!assignment) throw new NotFoundException('Role assignment not found');
    await this.dataSource.query('UPDATE user_roles SET "isActive" = false WHERE id = $1', [assignmentId]);
    await recordSecurityEvent(this.dataSource.manager, {
      type: 'ROLE_REVOKED', userId: assignment.userId, ip: audit.ip, userAgent: audit.userAgent,
      metadata: { actorUserId: audit.actorUserId, roleId: assignment.roleId, roleCode: assignment.roleCode, organizationId },
    });
    return { id: assignmentId, revoked: true };
  }
}
