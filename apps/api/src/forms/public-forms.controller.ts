import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { PublicFormsService } from './public-forms.service';
import { CreatePublicLinkDto, PublicSubmitDto } from './dto/public-form.dto';
import { CurrentUser, AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { Public } from '../auth/decorators/public.decorator';

/** Authenticated administration of public links. They live under versions/:versionId so PermissionsGuard resolves the organization. */
@Controller('forms')
export class PublicFormLinksController {
  constructor(private readonly publicForms: PublicFormsService) {}

  @RequirePermissions('forms.publish')
  @Post('versions/:versionId/public-links')
  create(@Param('versionId', new ParseUUIDPipe()) versionId: string, @Body() dto: CreatePublicLinkDto, @CurrentUser() user: AuthenticatedUser) {
    return this.publicForms.createLink(versionId, dto, user.tenantId, user.sub);
  }

  @RequirePermissions('forms.read')
  @Get('versions/:versionId/public-links')
  list(@Param('versionId', new ParseUUIDPipe()) versionId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.publicForms.listLinks(versionId, user.tenantId);
  }

  @RequirePermissions('forms.publish')
  @Delete('versions/:versionId/public-links/:linkId')
  revoke(@Param('versionId', new ParseUUIDPipe()) versionId: string, @Param('linkId', new ParseUUIDPipe()) linkId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.publicForms.revokeLink(versionId, linkId, user.tenantId);
  }

  @RequirePermissions('forms.read')
  @Get('versions/:versionId/public-links/:linkId/submissions')
  submissions(
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
    @Param('linkId', new ParseUUIDPipe()) linkId: string,
    @Query('limit') limit: string | undefined,
    @Query('offset') offset: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.publicForms.listLinkSubmissions(versionId, linkId, user.tenantId, Number(limit ?? 50), Number(offset ?? 0));
  }
}

/** Anonymous endpoints, reachable with the link token only. Rate limited per IP in main.ts and per link/IP in the service. */
@Controller('public/forms')
export class PublicFormsController {
  constructor(private readonly publicForms: PublicFormsService) {}

  @Public()
  @Get(':token')
  show(@Param('token') token: string) {
    return this.publicForms.getPublicForm(token);
  }

  @Public()
  @Post(':token/submissions')
  submit(@Param('token') token: string, @Body() dto: PublicSubmitDto, @Req() request: { ip?: string }) {
    return this.publicForms.submit(token, dto.data, dto.website, request.ip);
  }
}
