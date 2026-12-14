import { Controller, Delete, Get, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import { IdentityAccessService } from './identity-access.service';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { CurrentUser, AuthenticatedUser } from '../auth/decorators/current-user.decorator';

type HttpRequest = { ip?: string; headers: Record<string, string | string[] | undefined> };

@Controller()
export class IdentityAccessController {
  constructor(private readonly access: IdentityAccessService) {}

  // organizationId is passed as a query parameter so that PermissionsGuard resolves the organization scope
  // (tenant administrators and organization administrators with assignments.manage are then allowed).
  @RequirePermissions('assignments.manage')
  @Get('roles/assignable')
  assignable(@Query('organizationId', new ParseUUIDPipe()) organizationId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.access.listAssignableRoles(organizationId, user.tenantId);
  }

  @RequirePermissions('organization.read')
  @Get('organizations/:organizationId/user-roles')
  organizationRoles(@Param('organizationId', new ParseUUIDPipe()) organizationId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.access.listOrganizationRoleAssignments(organizationId, user.tenantId);
  }

  @RequirePermissions('assignments.manage')
  @Delete('user-roles/:id')
  revoke(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('organizationId', new ParseUUIDPipe()) organizationId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: HttpRequest,
  ) {
    const agent = request.headers['user-agent'];
    return this.access.revokeRole(id, organizationId, actor.tenantId, {
      actorUserId: actor.sub, ip: request.ip, userAgent: Array.isArray(agent) ? agent[0] : agent,
    });
  }
}
